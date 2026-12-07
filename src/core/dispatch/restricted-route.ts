// 有限飞区时的路线预测：每一段飞行都按合法的路线算（直飞、绕飞，或先飞出限飞区），沿路线预测到达、取送、回站和电量。
// 派单、合单插入、起降口放行前的复核和订单原因都用它，是派单里最重的计算。
// 做法是逐段取 planFlightLeg 的结果。限飞时段还没开始，或者这一段线段碰不到限飞区时，planFlightLeg 一定给出直飞，
// 这些情形直接按直飞的公式算（flyLeg），不调用它也不分配对象，到达步和距离与 planFlightLeg 逐位相同。其余情形仍交给 planFlightLeg。
// tests/dispatch-insertion-timed.test.ts 里有逐段调用 planFlightLeg、沿整条路线预测的参照实现，预测、合单插入和整轮派单都与它逐位对照。
import { restrictionAt } from '../airspace.ts';
import { DAY_STEPS, DROP_STEPS, DroneState, HOVER_COST, HOVER_MARGIN, PICK_STEPS, StopKind, TAKEOFF_STEPS } from '../constants.ts';
import { fleetActionSteps } from '../equipment.ts';
import { bayUnits, droneCapacity, droneReserve, droneStepDistance } from '../fleet-kinds.ts';
import { detourAround, flightSegmentAllowed, insideFlightRestriction, planFlightLeg, segmentTouchesRestriction } from '../flight-path.ts';
import type { Detour, FlightPoint } from '../flight-path.ts';
import { orderById } from '../systems/orders.ts';
import { committedBays, ownHold } from '../systems/stations.ts';
import { hasTransfers, returnOption, routeNeedsTransfer } from '../transfer/plan.ts';
import type { Drone, FlightRestriction, Order, RouteStop, SimState, Station } from '../types.ts';
import { dist } from '../world.ts';

/** Earliest expected gate release. Actual release is checked again in runGates. */
function estimatedRelease(state: SimState, drone: Drone, now: number): number {
  const station = state.stations[drone.station];
  if (station === undefined) return now;
  const index = station.queue.indexOf(drone.id);
  const ahead = index < 0 ? station.queue.length : index;
  return Math.max(now, station.gateFree) + ahead * station.gateInterval;
}

export function lockedFlightStops(drone: Drone): number {
  return drone.state === DroneState.Prep || drone.state === DroneState.Pick || drone.state === DroneState.Drop ? 1 : 0;
}

export function stopsForOrder(order: Order): [RouteStop, RouteStop] {
  return [{ kind: StopKind.Pickup, order: order.id }, { kind: StopKind.Drop, order: order.id }];
}

interface RestrictedRoute {
  readonly firstArrival: number;
  readonly finish: number;
  readonly backArrival: number;
  readonly energy: number;
  readonly deliveries: ReadonlyMap<number, number>;
}

// ---- 一次预测里不变的量 ----

/**
 * 同一个状态、同一个现在的步之内，预测用到的不变的量：现在要考虑的限飞时段，三种动作取整后的步数，各站占着或预约了的停机位数，
 * 以及算过的绕飞路线。一轮派单里状态不变，所以整轮可以共用一份。状态改了之后要重新取。
 */
export interface TimedContext {
  readonly state: SimState;
  readonly now: number;
  /** restrictionAt(state, now)。一次性的限飞已经结束时为 undefined，之后所有的飞行都直飞，和没有限飞一样。每天定时的限飞取的是第一个还没结束的时段，不会是 undefined */
  readonly zone: FlightRestriction | undefined;
  /** 每天定时的限飞：zone 结束之后要考虑的时段，即第二天的。一次性的限飞为 undefined */
  readonly next: FlightRestriction | undefined;
  /** 限飞时段的开始步和结束步，没有限飞时都是 Infinity。到达和做完动作都不晚于开始步的路线，限飞对它没有影响 */
  readonly start: number;
  readonly end: number;
  readonly takeoffSteps: number;
  readonly pickSteps: number;
  readonly dropSteps: number;
  /** 状态里有没有没退回的中转站（hasTransfers）。有的话回站的一段还要看能不能经中转站补电 */
  readonly transfers: boolean;
  /** 各站现在占着或预约了的停机位数（committedBays），第一次用到时才算 */
  taken: readonly number[] | undefined;
  /** 绕飞的路线，按速度、出发点、终点取：绕飞只与这三样有关，同样的两端在一轮派单里反复出现。第一次用到时才建 */
  detours: Map<number, Map<FlightPoint, Map<FlightPoint, Detour | null>>> | undefined;
}

export function timedContext(state: SimState, now: number): TimedContext {
  let zone = restrictionAt(state, now);
  if (zone !== undefined && now >= zone.end) zone = undefined;
  const daily = state.config.dailyRestriction !== undefined;
  return {
    state,
    now,
    zone,
    next: zone !== undefined && daily ? { x0: zone.x0, y0: zone.y0, x1: zone.x1, y1: zone.y1, start: zone.start + DAY_STEPS, end: zone.end + DAY_STEPS } : undefined,
    start: zone === undefined ? Infinity : zone.start,
    end: zone === undefined ? Infinity : zone.end,
    takeoffSteps: Math.ceil(fleetActionSteps(state, TAKEOFF_STEPS)),
    pickSteps: Math.ceil(fleetActionSteps(state, PICK_STEPS)),
    dropSteps: Math.ceil(fleetActionSteps(state, DROP_STEPS)),
    transfers: hasTransfers(state),
    taken: undefined,
    detours: undefined,
  };
}

/** 一段飞行的结果：飞行距离和到达的步。 */
export interface LegOut {
  distance: number;
  arrival: number;
}

/** 交给 planFlightLeg 的一段飞行。 */
function plannedLeg(ctx: TimedContext, from: FlightPoint, to: FlightPoint, depart: number, speed: number, out: LegOut): boolean {
  const planned = planFlightLeg(ctx.state, from, to, depart, speed);
  if (planned === null) return false;
  out.distance = planned.distance;
  out.arrival = planned.arrival;
  return true;
}

function detourOf(ctx: TimedContext, zone: FlightRestriction, from: FlightPoint, to: FlightPoint, speed: number): Detour | null {
  const detours = ctx.detours ?? (ctx.detours = new Map());
  let bySpeed = detours.get(speed);
  if (bySpeed === undefined) detours.set(speed, (bySpeed = new Map()));
  let byFrom = bySpeed.get(from);
  if (byFrom === undefined) bySpeed.set(from, (byFrom = new Map()));
  let detour = byFrom.get(to);
  if (detour === undefined) byFrom.set(to, (detour = detourAround(zone, from, to, speed)));
  return detour;
}

/**
 * 出发的步早于限飞时段结束，线段碰到了限飞区的矩形，到达的步又不早于时段开始：飞行与限飞时段在时间上重叠，要按 planFlightLeg 的办法判断。
 * 每一支都与 planFlightLeg 里同一处相同：线段在这段时间里穿不过限飞区就直飞，已经在限飞区里的飞机先飞出去（交给 planFlightLeg），否则绕飞。
 */
function crossLeg(
  ctx: TimedContext, zone: FlightRestriction, from: FlightPoint, to: FlightPoint, depart: number, step: number, distance: number, duration: number, speed: number, out: LegOut,
): boolean {
  if (flightSegmentAllowed(zone, from, to, step, duration)) {
    out.distance = distance;
    out.arrival = step + Math.ceil(duration);
    return true;
  }
  if (step >= zone.start && step < zone.end && insideFlightRestriction(zone, from)) return plannedLeg(ctx, from, to, depart, speed, out);
  const detour = detourOf(ctx, zone, from, to, speed);
  if (detour === null) return false;
  out.distance = detour.distance;
  out.arrival = step + detour.time;
  return true;
}

/**
 * 从 from 在 depart 步出发飞向 to，结果放进 out，不能飞（planFlightLeg 返回 null）时返回 false。到达步和距离与 planFlightLeg 的逐位相同。
 * planFlightLeg 按出发的步取限飞时段：出发的步不早于现在时，早于 zone 结束的取 zone，不早于 zone 结束又早于 next 结束的取 next。
 * 取到的时段里，下面两种情形 planFlightLeg 一定给出直飞，这里直接按直飞的公式算：
 * - 到达的步早于时段开始。飞行的时间不晚于到达的步，flightSegmentAllowed 的第一个条件成立。
 * - 线段碰不到限飞区的矩形。flightSegmentAllowed 的交点检查是 null，不看时间也成立。
 * 出发的步不早于限飞结束时，一次性的限飞已经结束，同样直飞。其余情形（有限飞区的飞行和限飞时间重叠，或者时段太远）按 planFlightLeg 的办法算。
 */
function flyLeg(ctx: TimedContext, from: FlightPoint, to: FlightPoint, depart: number, speed: number, out: LegOut): boolean {
  const step = Math.ceil(depart);
  const distance = dist(from.x, from.y, to.x, to.y);
  const duration = distance / speed;
  const arrival = step + Math.ceil(duration);
  const zone = ctx.zone;
  if (zone !== undefined) {
    if (step < ctx.end) {
      if (arrival >= ctx.start && segmentTouchesRestriction(zone, from, to)) return crossLeg(ctx, zone, from, to, depart, step, distance, duration, speed, out);
    } else if (ctx.next !== undefined) {
      const next = ctx.next;
      if (step >= next.end || (arrival >= next.start && segmentTouchesRestriction(next, from, to))) return plannedLeg(ctx, from, to, depart, speed, out);
    }
  }
  out.distance = distance;
  out.arrival = arrival;
  return true;
}

/**
 * 走到一个点、做完动作之后，这个点落在限飞时段里的限飞区内。只在做完动作的步晚于现在要考虑的时段开始时才会成立，调用的一方先比较。
 * 到达的步早于 zone 结束时，restrictionAt 取到的就是 zone。
 */
function blocksStop(ctx: TimedContext, reached: number, time: number, target: FlightPoint): boolean {
  const restriction = reached < ctx.end ? ctx.zone : restrictionAt(ctx.state, reached);
  return restriction !== undefined && reached < restriction.end && time > restriction.start && insideFlightRestriction(restriction, target);
}

// ---- 沿路线走 ----

/** 沿路线走到某一点时的量。reached 是这一点飞到的步（取餐前的等待和动作还没算）。 */
export interface Walker {
  time: number;
  energy: number;
  load: number;
  at: FlightPoint;
  reached: number;
}

const flown: LegOut = { distance: 0, arrival: 0 };

/** 做完这个点的动作：取餐点先等出餐完成，悬停耗电，再取餐，送达点只送达。 */
function act(ctx: TimedContext, w: Walker, taking: boolean, prepDone: number): void {
  if (taking) {
    const waiting = Math.max(0, prepDone - w.time);
    w.energy += waiting * HOVER_COST;
    w.time += waiting + ctx.pickSteps;
  } else {
    w.time += ctx.dropSteps;
  }
}

/** 动作做完之后：这个点不能落在限飞时段里的限飞区内，机上份量不能超过载量。通过时飞机停在这个点上。 */
function settle(ctx: TimedContext, w: Walker, capacity: number, target: FlightPoint, taking: boolean, units: number): boolean {
  if (w.time > ctx.start && blocksStop(ctx, w.reached, w.time, target)) return false;
  w.load += taking ? units : -units;
  if (w.load > capacity) return false;
  w.at = target;
  return true;
}

/**
 * 走一个点：从 w.at 飞到 target，再取餐或送达。路线不可行（飞不过去、点落在限飞区里、超载）时返回 false。
 * units 是这个点的订单的机上份量，prepDone 是取餐点的订单出餐完成的步（送达点不用）。
 */
export function visitStop(ctx: TimedContext, w: Walker, speed: number, capacity: number, target: FlightPoint, taking: boolean, prepDone: number, units: number): boolean {
  if (!flyLeg(ctx, w.at, target, w.time, speed, flown)) return false;
  w.time = flown.arrival;
  w.energy += flown.distance;
  w.reached = w.time;
  act(ctx, w, taking, prepDone);
  return settle(ctx, w, capacity, target, taking, units);
}

/** walkRemaining 的结果：路线不可行，走完了，或者有一段飞行要按 flyLeg 的一般办法算、这里不处理。 */
export const TAIL_FAIL = 0;
export const TAIL_DONE = 1;
export const TAIL_GENERIC = 2;

/**
 * 从第 j 个点起沿原路线剩下的点走完，w 是做完前一个点（合单插入里是新订单的送达点）之后的量。每个点的运算和 visitStop 完全相同，
 * 只是相邻两点之间的距离和步数取预测表里算好的，量用局部变量。再多加三种提前结束的条件，沿路线走的时刻和耗电只增不减，所以对结果没有影响：
 * 已有订单推迟超过 pushLimit，时刻比路线完成的时刻多出的增加量已经不小于 bound，耗电加上悬停余量和保留电量已经超过电池。
 * 走完时（TAIL_DONE）把结果写回 w。遇到限飞时段里要特别算的一段飞行（见 flyLeg）就返回 TAIL_GENERIC，w 不变，由调用的一方逐点按 visitStop 走。
 */
export function walkRemaining(ctx: TimedContext, table: TimedTable, j: number, w: Walker, pushLimit: number, bound: number, reserve: number, battery: number): number {
  const { length, speed, capacity } = table;
  const { zone, start, end, next, pickSteps, dropSteps } = ctx;
  let time = w.time;
  let energy = w.energy;
  let load = w.load;
  let from = w.at;
  for (let k = j; k < length; k++) {
    const to = table.target[k] as FlightPoint;
    const taking = table.taking[k] as boolean;
    let distance: number;
    let steps: number;
    if (k === j) {
      distance = dist(from.x, from.y, to.x, to.y);
      steps = Math.ceil(distance / speed);
    } else {
      distance = table.leg[k] as number;
      steps = table.legSteps[k] as number;
    }
    const departure = Math.ceil(time);
    const arrival = departure + steps;
    if (zone !== undefined) {
      if (departure < end) {
        if (arrival >= start && segmentTouchesRestriction(zone, from, to)) return TAIL_GENERIC;
      } else if (next !== undefined && (departure >= next.end || (arrival >= next.start && segmentTouchesRestriction(next, from, to)))) {
        return TAIL_GENERIC;
      }
    }
    time = arrival;
    energy += distance;
    const reached = time;
    if (taking) {
      const waiting = Math.max(0, (table.prep[k] as number) - time);
      energy += waiting * HOVER_COST;
      time += waiting + pickSteps;
    } else {
      time += dropSteps;
    }
    if (time > start && blocksStop(ctx, reached, time, to)) return TAIL_FAIL;
    const units = table.units[k] as number;
    load += taking ? units : -units;
    if (load > capacity) return TAIL_FAIL;
    if (!taking && time > (table.done[k] as number) + pushLimit) return TAIL_FAIL;
    if (time - table.finish >= bound || energy + HOVER_MARGIN + reserve > battery) return TAIL_FAIL;
    from = to;
  }
  w.time = time;
  w.energy = energy;
  w.load = load;
  w.at = from;
  return TAIL_DONE;
}

/**
 * 送完最后一个点之后回站：不降落时选出的站和飞行与 restrictedReturn 逐位相同，飞行的距离和到达的步放进 out，返回选中的站，没有站可去时返回 null。
 * 回原站的规则下直接回原站（飞得过去时）。否则在原站和停机位有空位的站里取飞行距离最短的，距离相同取编号小的。
 */
export function returnLeg(ctx: TimedContext, drone: Drone, from: FlightPoint, time: number, out: LegOut): Station | null {
  const { state } = ctx;
  const speed = droneStepDistance(state, drone);
  const home = state.stations[drone.home];
  if (state.returnRule === 'home' && home !== undefined && !home.removed && flyLeg(ctx, from, home, time, speed, out)) return home;
  const taken = ctx.taken ?? (ctx.taken = committedBays(state));
  const units = bayUnits(drone);
  let found: Station | null = null;
  let distance = 0;
  let arrival = 0;
  for (const station of state.stations) {
    if (station.id !== drone.home && (taken[station.id] as number) - ownHold(drone, station.id) + units > station.bays) continue;
    if (station.removed || !flyLeg(ctx, from, station, time, speed, out)) continue;
    if (found === null || out.distance < distance) {
      found = station;
      distance = out.distance;
      arrival = out.arrival;
    }
  }
  out.distance = distance;
  out.arrival = arrival;
  return found;
}

/**
 * 一条路线的预测表：走到每个点之前的时刻、已耗的电量、机上份量和位置（下标 k 从 0 到路线上的点数 L，最后一项是整条路线走完之后），
 * 以及每个点自己的量。合单插入沿新路线预测时，插入点之前的部分与原路线相同，直接取这张表。
 */
export interface TimedTable {
  readonly length: number;
  /** 路线开头已经锁定的点数：正在等出餐、取餐或送达的那一个 */
  readonly locked: number;
  readonly speed: number;
  readonly capacity: number;
  readonly time: number[];
  readonly energy: number[];
  readonly load: number[];
  readonly at: FlightPoint[];
  /** 走到第 k 个点之前机上有几张订单 */
  readonly aboard: number[];
  /** 第 k 个点及以后第一个取餐点的编号，没有时等于 L */
  readonly nextPick: number[];
  readonly target: FlightPoint[];
  readonly taking: boolean[];
  readonly prep: number[];
  readonly units: number[];
  /** 从第 k - 1 个点飞到第 k 个点的距离，和这段飞行的步数（距离除以每步飞行距离，向上取整）。第 0 个点没有 */
  readonly leg: number[];
  readonly legSteps: number[];
  /** 送达点的预计送达步，取餐点为 NaN */
  readonly done: number[];
  /** 路线完成的时刻：最后一个点做完动作，还没有回站 */
  finish: number;
  /** 这条路线可以借中转站：有中转站，并且飞机这一趟已经是远途，或者路线上有满电也直接回不了站的订单 */
  far: boolean;
}

function emptyTable(speed: number, capacity: number, locked: number, length: number): TimedTable {
  return {
    length, locked, speed, capacity, time: [], energy: [], load: [], at: [], aboard: [], nextPick: [], target: [], taking: [], prep: [], units: [], leg: [], legSteps: [], done: [], finish: 0, far: false,
  };
}

/**
 * 沿路线预测，predictRestrictedRoute 和 routeTable 是同一份计算。
 * table 不为空时顺带记下每个点之前的量。
 */
function walkRoute(ctx: TimedContext, drone: Drone, route: readonly RouteStop[], gateRelease: number | undefined, table: TimedTable | null): RestrictedRoute | null {
  const { state, now } = ctx;
  const speed = droneStepDistance(state, drone);
  const capacity = droneCapacity(state, drone);
  const locked = lockedFlightStops(drone);
  const w: Walker = { time: now, energy: 0, load: drone.load, at: drone, reached: now };
  if (drone.state === DroneState.Dock || drone.state === DroneState.TakeoffQueue) {
    w.time = (gateRelease ?? estimatedRelease(state, drone, now)) + ctx.takeoffSteps;
  } else if (drone.state === DroneState.Takeoff) {
    w.time = Math.max(now, Math.ceil(drone.tEnd));
  }
  let firstArrival = Infinity;
  const deliveries = new Map<number, number>();
  let aboard = drone.onboard.length;
  for (let i = 0; i < route.length; i++) {
    const stop = route[i]!;
    const order = orderById(state, stop.order);
    if (order === undefined) return null;
    const taking = stop.kind === StopKind.Pickup;
    const target = taking ? state.world.merchants[order.merchant] : state.world.buildings[order.building];
    if (target === undefined) return null;
    const units = Math.min(order.portion, capacity);
    if (table !== null) {
      table.time.push(w.time);
      table.energy.push(w.energy);
      table.load.push(w.load);
      table.at.push(w.at);
      table.aboard.push(aboard);
      table.target.push(target);
      table.taking.push(taking);
      table.prep.push(order.prepDone);
      table.units.push(units);
      const between = i === 0 ? 0 : dist((table.target[i - 1] as FlightPoint).x, (table.target[i - 1] as FlightPoint).y, target.x, target.y);
      table.leg.push(between);
      table.legSteps.push(Math.ceil(between / speed));
      table.done.push(Number.NaN);
      aboard += taking ? 1 : -1;
    }
    if (i >= locked) {
      if (!flyLeg(ctx, w.at, target, w.time, speed, flown)) return null;
      w.time = flown.arrival;
      w.energy += flown.distance;
      w.reached = w.time;
      if (i === 0) firstArrival = w.time;
      act(ctx, w, taking, order.prepDone);
    } else {
      w.reached = w.time;
      if (drone.state !== DroneState.Prep) w.time = Math.max(now, Math.ceil(drone.tEnd));
      else act(ctx, w, taking, order.prepDone);
    }
    if (!settle(ctx, w, capacity, target, taking, units)) return null;
    if (!taking) {
      deliveries.set(order.id, w.time);
      if (table !== null) table.done[i] = w.time;
    }
  }
  if (table !== null) {
    table.time.push(w.time);
    table.energy.push(w.energy);
    table.load.push(w.load);
    table.at.push(w.at);
    table.aboard.push(aboard);
    table.finish = w.time;
    let next = route.length;
    table.nextPick[route.length] = next;
    for (let k = route.length - 1; k >= 0; k--) {
      if (table.taking[k]) next = k;
      table.nextPick[k] = next;
    }
  }
  const back = returnLeg(ctx, drone, w.at, w.time, flown);
  if (back === null) return null;
  // 回站的一段：直接飞回站。有中转站，路线可以借中转站（飞机这一趟已经是远途，或者路线上有满电也直接回不了站的订单），
  // 并且送完最后一站剩下的电不够直接飞回站时，先飞到中转站补电再回站（与 systems/drones.ts 的 finishMission 是同一套办法），
  // 需要的电量只算到中转站，回站的时刻加上补电的时间。做预测表时只要知道路线走不走得通，不用算这一段
  let tail = flown.distance;
  let backArrival = flown.arrival;
  if (ctx.transfers && table === null) {
    const option = returnOption(state, drone, w.at, back, drone.battery - w.energy - HOVER_MARGIN, w.time);
    if (option !== null && option.transfer >= 0 && (drone.farTrip === true || routeNeedsTransfer(state, drone, route))) {
      tail = option.first;
      backArrival = option.arrival;
    }
  }
  return { firstArrival, finish: w.time, backArrival, energy: w.energy + tail + HOVER_MARGIN + droneReserve(state, drone), deliveries };
}

/** ctx 是为这个状态和这一步取的就用它，否则现取一份。 */
export function contextFor(state: SimState, now: number, ctx: TimedContext | undefined): TimedContext {
  return ctx !== undefined && ctx.state === state && ctx.now === now ? ctx : timedContext(state, now);
}

/**
 * 沿路线预测：一路上每一段飞行都按合法的路线算，返回第一个点的到达步、完成的步、回站到达的步、总耗电和每张订单的送达步，路线走不通时返回 null。
 * 一轮派单里反复预测时，调用的一方传同一份 ctx（用同一个状态和同一步取的），省得每次重取。
 */
export function predictRestrictedRoute(
  state: SimState, drone: Drone, route: readonly RouteStop[], now: number, gateRelease?: number, ctx?: TimedContext,
): RestrictedRoute | null {
  return walkRoute(contextFor(state, now, ctx), drone, route, gateRelease, null);
}

/** 一条路线的预测表，路线走不通（predictRestrictedRoute 会返回 null）时返回 null。 */
export function timedTable(ctx: TimedContext, drone: Drone, route: readonly RouteStop[]): TimedTable | null {
  const table = emptyTable(droneStepDistance(ctx.state, drone), droneCapacity(ctx.state, drone), lockedFlightStops(drone), route.length);
  if (walkRoute(ctx, drone, route, undefined, table) === null) return null;
  table.far = ctx.transfers && (drone.farTrip === true || routeNeedsTransfer(ctx.state, drone, route));
  return table;
}
