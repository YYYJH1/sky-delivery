// 飞机：状态机。每趟送完回自己的站，回到停机位之后才能再接单。
import {
  DAY_STEPS,
  DROP_STEPS,
  DroneState,
  EMPTY_SPEED_FACTOR,
  HOVER_COST,
  OrderStatus,
  PICK_STEPS,
  RANGE,
  STEPS_PER_SECOND,
  StopKind,
} from '../constants.ts';
import { fleetActionSteps, fleetBatteryCapacity, fleetStepDistance } from '../equipment.ts';
import { flightExitPoint, flightSegmentAllowed, insideFlightRestriction, planFlightLeg } from '../flight-path.ts';
import type { FlightPoint } from '../flight-path.ts';
import { tickVehicles } from '../ground/vehicles.ts';
import { orderById } from './orders.ts';
import { creditOrder, deliverOrder } from './settlement.ts';
import { hasFreeBay, nearestFreeStation, restrictedReturn } from './stations.ts';
import type { Drone, Order, RouteStop, SimState, Station } from '../types.ts';
import { dist } from '../world.ts';
import type { StationPlan } from '../world.ts';

/** 开局的飞机：各站的飞机停在自己的站上，满电。编号按站的顺序排。 */
export function createDrones(plans: readonly StationPlan[]): Drone[] {
  const drones: Drone[] = [];
  plans.forEach((plan, station) => {
    for (let i = 0; i < plan.drones; i++) {
      drones.push({
        id: drones.length,
        x: plan.x,
        y: plan.y,
        battery: RANGE,
        home: station,
        state: DroneState.Dock,
        station,
        route: [],
        onboard: [],
        load: 0,
        tx: 0,
        ty: 0,
        tEnd: 0,
        returning: false,
        target: -1,
        queuedAt: 0,
        stranded: false,
        departed: -1,
        removed: false,
      });
    }
  });
  return drones;
}

/** 可以接新单的飞机：停在停机位上，手上没有任务。在空中、盘旋等降落的都不能接，已退回的也不能接。 */
export function isAvailable(d: Drone): boolean {
  return !d.removed && d.state === DroneState.Dock && d.route.length === 0;
}

function orderOf(state: SimState, id: number): Order {
  return orderById(state, id) as Order;
}

/** 把一张待派订单交给一架停在停机位上的飞机：它进入起降口队列等起飞。 */
export function assignToDockedDrone(state: SimState, d: Drone, order: Order): void {
  if (!isAvailable(d)) throw new Error('orders can only be assigned to a drone docked on a bay');
  const station = state.stations[d.station] as Station;
  order.units = Math.min(order.portion, state.capacity);
  order.status = OrderStatus.Assigned;
  order.tAssign = state.step;
  order.drone = d.id;
  order.departed = d.station;
  state.pending.splice(state.pending.indexOf(order.id), 1);
  d.route = [
    { kind: StopKind.Pickup, order: order.id },
    { kind: StopKind.Drop, order: order.id },
  ];
  d.departed = d.station;
  d.state = DroneState.TakeoffQueue;
  d.queuedAt = state.step;
  station.queue.push(d.id);
}

/**
 * 把一张待派订单插进一架已有任务的飞机的路线。新路线 route 由派单算好，沿用原有的路线点，只加入这张订单的取点和送点。
 * 飞机正在飞往路线上的第一个点时，立刻朝新的第一个点转向。
 */
export function insertIntoRoute(state: SimState, d: Drone, order: Order, route: RouteStop[]): void {
  if (d.route.length === 0) throw new Error('orders can only be inserted into the route of a drone that has a task');
  order.units = Math.min(order.portion, state.capacity);
  order.status = OrderStatus.Assigned;
  order.tAssign = state.step;
  order.drone = d.id;
  order.departed = d.departed;
  state.pending.splice(state.pending.indexOf(order.id), 1);
  d.route = route;
  if (d.state === DroneState.Fly) startLeg(state, d, state.step);
}

// ---- 状态机 ----

/**
 * 飞回哪座站。默认回自己的站，买了就近降落并且开着时去最近的、停机位没满的站。
 * 关掉就近降落之后，归属站没有空位（占用数加预约数不小于停机位数）时也改去最近的有空位的站，都满了才回归属站：
 * 就近降落开着时飞机落在哪座站，归属站就改成哪座，一座站归属的飞机可以多于它的停机位。关掉之后这些飞机回来，
 * 归属站的停机位已经被别的飞机占着，在上空盘旋要耗电，电量会耗尽。
 * 从没买过就近降落的局面里，每座站归属的飞机不多于停机位，飞机在外面时它占的不算，归属站总有空位，所以这个分支不会触发。
 */
function returnStation(state: SimState, d: Drone): number {
  if (state.returnRule === 'nearest') return nearestFreeStation(state, d);
  return hasFreeBay(state, state.stations[d.home] as Station) ? d.home : nearestFreeStation(state, d);
}

function hover(d: Drone): void {
  const b = d.battery - HOVER_COST;
  d.battery = b > 0 ? b : 0;
}

/** 这一步飞过的距离计入当天的飞行距离，载货飞行的另记一份。 */
function recordFlight(state: SimState, moved: number, loaded: boolean): void {
  const { flightTotal, flightLoaded } = state.stats;
  const day = Math.floor(state.step / DAY_STEPS);
  while (flightTotal.length <= day) {
    flightTotal.push(0);
    flightLoaded.push(0);
  }
  flightTotal[day] = (flightTotal[day] as number) + moved;
  if (loaded) flightLoaded[day] = (flightLoaded[day] as number) + moved;
}

export function finalFlightTarget(state: SimState, d: Drone): FlightPoint | undefined {
  const stop = d.route[0];
  if (stop === undefined) return d.returning ? state.stations[d.target] : undefined;
  const order = orderOf(state, stop.order);
  return stop.kind === StopKind.Pickup ? state.world.merchants[order.merchant] : state.world.buildings[order.building];
}

function aimFlight(state: SimState, d: Drone, target: FlightPoint, now: number): void {
  const next = planFlightLeg(state, d, target, now)?.points[0] ?? d;
  d.tx = next.x;
  d.ty = next.y;
}

/** 朝目标飞一步。电量耗尽后速度降到两成，并记一次耗尽。 */
function move(state: SimState, d: Drone): void {
  const distance = fleetStepDistance(state);
  const reach = d.battery > 0 ? distance : distance * EMPTY_SPEED_FACTOR;
  const restriction = state.config.flightRestriction;
  const target = restriction === undefined ? undefined : finalFlightTarget(state, d);
  if (restriction !== undefined && target !== undefined) {
    const now = state.step;
    const active = now >= restriction.start && now < restriction.end;
    if (active && insideFlightRestriction(restriction, d)) {
      const exit = flightExitPoint(restriction, d);
      d.tx = exit.x;
      d.ty = exit.y;
    } else if (d.x === d.tx && d.y === d.ty && (d.x !== target.x || d.y !== target.y)) {
      aimFlight(state, d, target, now);
    } else if (now >= restriction.start - 1 && now < restriction.end) {
      const length = dist(d.x, d.y, d.tx, d.ty);
      const portion = length === 0 ? 1 : Math.min(1, reach / length);
      const next = { x: d.x + (d.tx - d.x) * portion, y: d.y + (d.ty - d.y) * portion };
      if (!flightSegmentAllowed(restriction, d, next, now, Math.min(1, length / reach))) aimFlight(state, d, target, now);
    }
    if (d.x === d.tx && d.y === d.ty && (d.x !== target.x || d.y !== target.y)) {
      hover(d);
      return;
    }
  }
  const dx = d.tx - d.x;
  const dy = d.ty - d.y;
  const remaining = Math.sqrt(dx * dx + dy * dy);
  let moved: number;
  let arrived: boolean;
  if (remaining <= reach) {
    moved = remaining;
    d.x = d.tx;
    d.y = d.ty;
    arrived = true;
  } else {
    const f = reach / remaining;
    d.x += dx * f;
    d.y += dy * f;
    moved = reach;
    arrived = false;
  }
  let b = d.battery - moved;
  if (b <= 0) {
    b = 0;
    if (!d.stranded) {
      d.stranded = true;
      state.stats.stranded += 1;
    }
  }
  d.battery = b;
  recordFlight(state, moved, d.load > 0);
  if (arrived) {
    const time = state.step + 1;
    if (target !== undefined && (d.x !== target.x || d.y !== target.y)) aimFlight(state, d, target, time);
    else onArrive(state, d, time);
  }
}

/** 到达当前目标。t 是到达的时刻（本步结束时即下一步）。 */
function onArrive(state: SimState, d: Drone, t: number): void {
  const stop = d.route[0];
  if (stop) {
    const order = orderOf(state, stop.order);
    if (stop.kind === StopKind.Pickup) {
      order.tArrive = t;
      if (t >= order.prepDone) beginPick(state, d, order, t);
      else d.state = DroneState.Prep;
    } else {
      d.state = DroneState.Drop;
      d.tEnd = t + fleetActionSteps(state, DROP_STEPS);
    }
  } else if (d.returning) {
    // 回到站点上空，进入起降口队列盘旋等待
    d.state = DroneState.LandQueue;
    d.station = d.target;
    d.queuedAt = t;
    (state.stations[d.target] as Station).queue.push(d.id);
  } else {
    throw new Error(`drone ${d.id} arrived without a target`);
  }
}

function beginPick(state: SimState, d: Drone, order: Order, t: number): void {
  d.state = DroneState.Pick;
  d.tEnd = t + fleetActionSteps(state, PICK_STEPS);
  order.tPick = t;
  order.status = OrderStatus.Picked;
}

/** 朝路线上的下一个点飞。距离为零则当场到达。 */
function startLeg(state: SimState, d: Drone, now: number): void {
  const stop = d.route[0] as RouteStop;
  const order = orderOf(state, stop.order);
  const target =
    stop.kind === StopKind.Pickup ? state.world.merchants[order.merchant] : state.world.buildings[order.building];
  if (!target) throw new Error('order refers to a missing merchant or building');
  if (state.config.flightRestriction === undefined) {
    d.tx = target.x;
    d.ty = target.y;
  } else aimFlight(state, d, target, now);
  d.state = DroneState.Fly;
  if (d.x === target.x && d.y === target.y) onArrive(state, d, now);
}

/** 手上的任务做完：回站，途中不接单。 */
function finishMission(state: SimState, d: Drone, now: number): void {
  const path = state.config.flightRestriction === undefined ? null : restrictedReturn(state, d, d, now, true);
  const target = path?.station.id ?? returnStation(state, d);
  const s = state.stations[target] as Station;
  d.target = target;
  d.returning = true;
  if (state.config.flightRestriction === undefined) {
    d.tx = s.x;
    d.ty = s.y;
  } else aimFlight(state, d, s, now);
  d.state = DroneState.Fly;
  if (d.x === s.x && d.y === s.y) onArrive(state, d, now);
}

function afterTakeoff(state: SimState, d: Drone, now: number): void {
  (state.stations[d.station] as Station).occupied -= 1;
  d.station = -1;
  if (d.route.length > 0) startLeg(state, d, now);
  else finishMission(state, d, now);
}

function afterPick(state: SimState, d: Drone, now: number): void {
  const stop = d.route.shift() as RouteStop;
  const order = orderOf(state, stop.order);
  d.onboard.push(order.id);
  d.load += order.units;
  if (d.onboard.length >= 2) {
    for (const id of d.onboard) orderOf(state, id).shared = true; // 机上同时有两张订单：同乘
  }
  startLeg(state, d, now);
}

function afterDrop(state: SimState, d: Drone, now: number): void {
  const stop = d.route.shift() as RouteStop;
  const order = orderOf(state, stop.order);
  d.onboard.splice(d.onboard.indexOf(order.id), 1);
  d.load -= order.units;
  deliverOrder(order, now);
  creditOrder(state, order);
  if (d.route.length > 0) startLeg(state, d, now);
  else finishMission(state, d, now);
}

function afterLand(d: Drone): void {
  d.state = DroneState.Dock;
  d.stranded = false;
  d.departed = -1;
  // 落在哪座站，归属站就改成哪座，价格和停机位按新的归属站算。落在归属站时没有变化。
  // 开着就近降落时飞机落在别的站，关掉之后还在飞往别的站的、以及归属站没有空位改落别的站的飞机也一样，否则它停在这座站里，却算在原来的站名下
  d.home = d.station;
}

/** 一架飞机推进一步。动作做完后立刻进入下一个状态，同一步内可以连续转换。 */
function tickDrone(state: SimState, d: Drone): void {
  const now = state.step;
  for (;;) {
    switch (d.state) {
      case DroneState.Fly:
        move(state, d);
        return;
      case DroneState.Dock:
      case DroneState.TakeoffQueue: {
        // 停在机位上充电，包括等起飞的时候。换大电池不影响机位的充电功率。
        const capacity = fleetBatteryCapacity(state);
        if (d.battery < capacity) {
          const b = d.battery + RANGE / (state.config.chargeTime * STEPS_PER_SECOND);
          d.battery = b > capacity ? capacity : b;
        }
        return;
      }
      case DroneState.Prep: {
        const order = orderOf(state, (d.route[0] as RouteStop).order);
        if (now >= order.prepDone) {
          beginPick(state, d, order, now);
          continue;
        }
        hover(d);
        return;
      }
      case DroneState.Pick:
        if (now >= d.tEnd) {
          afterPick(state, d, now);
          continue;
        }
        return;
      case DroneState.Drop:
        if (now >= d.tEnd) {
          afterDrop(state, d, now);
          continue;
        }
        return;
      case DroneState.Takeoff:
        if (now >= d.tEnd) {
          afterTakeoff(state, d, now);
          continue;
        }
        return;
      case DroneState.Land:
        if (now >= d.tEnd) {
          afterLand(d);
          continue;
        }
        return;
      case DroneState.LandQueue:
        hover(d);
        return;
      default:
        throw new Error(`unknown drone state ${d.state}`);
    }
  }
}

/** 飞机阶段：按编号逐架推进，已退回的飞机不动。有地面配送车时，车在飞机之后按编号推进。 */
export function tickDrones(state: SimState): void {
  for (const d of state.drones) {
    if (!d.removed) tickDrone(state, d);
  }
  if (state.ground !== undefined) tickVehicles(state);
}

/**
 * 订单在取走之前被取消：把它的取点和送点从路线上拿掉。
 * 没有别的任务时，排队等起飞的回到停机位，正在飞的转为回站。
 */
export function dropFromRoute(state: SimState, d: Drone, orderId: number, now: number): void {
  const first = d.route[0];
  d.route = d.route.filter((stop) => stop.order !== orderId);
  if (d.route.length === 0) {
    if (d.state === DroneState.TakeoffQueue) {
      const queue = (state.stations[d.station] as Station).queue;
      queue.splice(queue.indexOf(d.id), 1);
      d.state = DroneState.Dock;
      d.departed = -1;
    } else if (d.state === DroneState.Fly || d.state === DroneState.Prep) {
      finishMission(state, d, now);
    }
  } else if (d.route[0] !== first && (d.state === DroneState.Fly || d.state === DroneState.Prep)) {
    startLeg(state, d, now);
  }
}
