// 有限飞区时的路线预测和合单插入：与逐段调用 planFlightLeg、沿整条路线预测、逐个位置生成新路线的做法逐位相同。
// 参照实现是 predictRestrictedRoute 和 restrictedInsertion 原来的做法（提交 de6a363，下面的 referenceRoute、referenceInsertion 照抄那一版）：
// 每一段飞行都调 planFlightLeg，每个插入位置生成整条新路线再沿路线预测，同乘、载量、已有订单的推迟、电量都在预测之后检查。
// 现在的做法：直飞的常见情形按公式算，插入位置共用预测表，沿路线往后走时发现不可行就不再往下试。三处比较：
// 1. 随机的飞机、路线和现在的步：预测的每一个数逐位相同，时间点特意涵盖时段开始前后、结束前后和第二天。
// 2. 随机的试算路线：bestInsertion 选中的飞机、路线、预计送达和增加量逐位相同。
// 3. 沿真实的运行取状态：山城的自动玩家，以及带一次性限飞和每天定时限飞的沙盒，每一轮派单逐张订单对照，整轮的方案与真实的 planRound 逐项相同。
import { describe, expect, it } from 'vitest';
import { MOUNTAIN_NIGHT_MARKET_AIRSPACE } from '../src/content/mountain_v1.ts';
import {
  DAY_STEPS, DROP_STEPS, DT, DroneState, HOVER_COST, HOVER_MARGIN, PICK_STEPS, StopKind, TAKEOFF_STEPS, attachTransfers, createState, hasTransfers, orderById, restrictionAt,
  returnOption, routeNeedsTransfer, step,
} from '../src/core/index.ts';
import type { ConfigOverrides, Drone, FlightRestriction, Order, RouteStop, SimState } from '../src/core/index.ts';
import { buildRound, canPool, planRound, roundSequence } from '../src/core/dispatch/run.ts';
import type { PlanItem, Round } from '../src/core/dispatch/run.ts';
import { bestInsertion, draftAssign, draftInsert, makeDrafts, predictIdle, ridesWithOthers } from '../src/core/dispatch/insert.ts';
import type { DraftDrone, InsertionChoice } from '../src/core/dispatch/insert.ts';
import { getPoolRule, getSelectRule, getZoneRule } from '../src/core/dispatch/registry.ts';
import { lockedFlightStops, predictRestrictedRoute, stopsForOrder } from '../src/core/dispatch/restricted-route.ts';
import type { PoolRule, ZoneRule } from '../src/core/dispatch/types.ts';
import { fleetActionSteps } from '../src/core/equipment.ts';
import { droneCapacity, droneReserve, droneStepDistance } from '../src/core/fleet-kinds.ts';
import { insideFlightRestriction, planFlightLeg } from '../src/core/flight-path.ts';
import type { FlightPoint } from '../src/core/flight-path.ts';
import { restrictedReturn } from '../src/core/systems/stations.ts';
import { playGame } from '../tools/autoplay-lib.ts';
import { CITY } from './helpers.ts';

// ---- 参照实现：原来的 predictRestrictedRoute 和 restrictedInsertion ----

interface ReferenceRoute {
  firstArrival: number;
  finish: number;
  backArrival: number;
  energy: number;
  deliveries: Map<number, number>;
}

function referenceRelease(state: SimState, drone: Drone, now: number): number {
  const station = state.stations[drone.station];
  if (station === undefined) return now;
  const index = station.queue.indexOf(drone.id);
  const ahead = index < 0 ? station.queue.length : index;
  return Math.max(now, station.gateFree) + ahead * station.gateInterval;
}

function referenceRoute(state: SimState, drone: Drone, route: readonly RouteStop[], now: number, gateRelease?: number): ReferenceRoute | null {
  const action = (base: number) => Math.ceil(fleetActionSteps(state, base));
  const stepDistance = droneStepDistance(state, drone);
  const capacity = droneCapacity(state, drone);
  const locked = lockedFlightStops(drone);
  let time = now;
  if (drone.state === DroneState.Dock || drone.state === DroneState.TakeoffQueue) {
    time = (gateRelease ?? referenceRelease(state, drone, now)) + action(TAKEOFF_STEPS);
  } else if (drone.state === DroneState.Takeoff) {
    time = Math.max(now, Math.ceil(drone.tEnd));
  }
  let position: FlightPoint = drone;
  let firstArrival = Infinity;
  let energy = 0;
  let load = drone.load;
  const deliveries = new Map<number, number>();
  for (let i = 0; i < route.length; i++) {
    const stop = route[i]!;
    const order = orderById(state, stop.order);
    if (order === undefined) return null;
    const taking = stop.kind === StopKind.Pickup;
    const target = taking ? state.world.merchants[order.merchant] : state.world.buildings[order.building];
    if (target === undefined) return null;
    if (i >= locked) {
      const leg = planFlightLeg(state, position, target, time, stepDistance);
      if (leg === null) return null;
      time = leg.arrival;
      energy += leg.distance;
      if (i === 0) firstArrival = time;
    }
    const reached = time;
    if (i < locked && drone.state !== DroneState.Prep) {
      time = Math.max(now, Math.ceil(drone.tEnd));
    } else if (taking) {
      const waiting = Math.max(0, order.prepDone - time);
      energy += waiting * HOVER_COST;
      time += waiting + action(PICK_STEPS);
    } else {
      time += action(DROP_STEPS);
    }
    const restriction = restrictionAt(state, reached);
    if (restriction !== undefined && reached < restriction.end && time > restriction.start &&
      insideFlightRestriction(restriction, target)) return null;
    const units = Math.min(order.portion, capacity);
    load += taking ? units : -units;
    if (load > capacity) return null;
    if (!taking) deliveries.set(order.id, time);
    position = target;
  }
  const back = restrictedReturn(state, drone, position, time);
  if (back === null) return null;
  // 有中转站，路线可以借中转站，并且送完最后一站剩下的电不够直接飞回站时，先飞到中转站补电再回站，需要的电量只算到中转站
  let tail = back.leg.distance;
  let backArrival = back.leg.arrival;
  if (hasTransfers(state)) {
    const option = returnOption(state, drone, position, back.station, drone.battery - energy - HOVER_MARGIN, time);
    if (option !== null && option.transfer >= 0 && (drone.farTrip === true || routeNeedsTransfer(state, drone, route))) {
      tail = option.first;
      backArrival = option.arrival;
    }
  }
  return { firstArrival, finish: time, backArrival, energy: energy + tail + HOVER_MARGIN + droneReserve(state, drone), deliveries };
}

function referenceBlocked(state: SimState, draft: DraftDrone, order: Order, now: number, pool: PoolRule, zone: ZoneRule): boolean {
  const route = draft.route;
  if (!route.some((stop) => stop.kind === StopKind.Pickup)) return true;
  if (!pool.accepts(state, route, order)) return true;
  return !zone.allows(state, now, draft.from, order);
}

function referenceInsertion(state: SimState, drafts: readonly DraftDrone[], order: Order, now: number, pool: PoolRule, zone: ZoneRule): InsertionChoice | null {
  const [pickup, drop] = stopsForOrder(order);
  let best: InsertionChoice | null = null;
  for (const draft of drafts) {
    const { drone, route } = draft;
    if (route.length === 0 || referenceBlocked(state, draft, order, now, pool, zone)) continue;
    const base = referenceRoute(state, drone, route, now);
    if (base === null) continue;
    for (let i = lockedFlightStops(drone); i <= route.length; i++) {
      for (let j = i; j <= route.length; j++) {
        const next = [...route.slice(0, i), pickup, ...route.slice(i, j), drop, ...route.slice(j)];
        if (!ridesWithOthers(drone, next, order.id)) continue;
        const candidate = referenceRoute(state, drone, next, now);
        if (candidate === null || candidate.energy > drone.battery) continue;
        let delaysExisting = false;
        for (const [id, baseline] of base.deliveries) {
          if (candidate.deliveries.get(id)! > baseline + pool.pushLimit) {
            delaysExisting = true;
            break;
          }
        }
        if (delaysExisting) continue;
        const increase = candidate.finish - base.finish;
        if (best === null || increase < best.increase) {
          best = { droneId: drone.id, route: next, arrival: candidate.deliveries.get(order.id)!, increase };
        }
      }
    }
  }
  return best;
}

// ---- 对照 ----

function assertSameRoute(a: ReturnType<typeof predictRestrictedRoute>, b: ReferenceRoute | null, where: string): void {
  if (a === null || b === null) {
    if (a !== b) throw new Error(`${where}：一边走不通，另一边走得通：${JSON.stringify(a)} 对 ${JSON.stringify(b)}`);
    return;
  }
  const same = Object.is(a.firstArrival, b.firstArrival) && Object.is(a.finish, b.finish) && Object.is(a.backArrival, b.backArrival) && Object.is(a.energy, b.energy) &&
    a.deliveries.size === b.deliveries.size && [...b.deliveries].every(([id, t]) => Object.is(a.deliveries.get(id), t));
  if (!same) throw new Error(`${where}：预测不同：${JSON.stringify({ ...a, deliveries: [...a.deliveries] })} 对 ${JSON.stringify({ ...b, deliveries: [...b.deliveries] })}`);
}

function assertSameChoice(a: InsertionChoice | null, b: InsertionChoice | null, where: string): void {
  if (a === null || b === null) {
    if (a !== b) throw new Error(`${where}：一边没有可行的插入，另一边有：${JSON.stringify(a)} 对 ${JSON.stringify(b)}`);
    return;
  }
  const sameRoute = a.route.length === b.route.length && a.route.every((stop, k) => stop.kind === (b.route[k] as RouteStop).kind && stop.order === (b.route[k] as RouteStop).order);
  if (a.droneId !== b.droneId || !sameRoute || !Object.is(a.arrival, b.arrival) || !Object.is(a.increase, b.increase)) {
    throw new Error(`${where}：选择不同：${JSON.stringify(a)} 对 ${JSON.stringify(b)}`);
  }
}

interface Tally {
  rounds: number;
  routes: number;
  nullRoutes: number;
  calls: number;
  found: number;
  adopted: number;
  longest: number;
}

function emptyTally(): Tally {
  return { rounds: 0, routes: 0, nullRoutes: 0, calls: 0, found: 0, adopted: 0, longest: 0 };
}

/** 这一轮派单里每架可用飞机对每张待派订单的预测，buildRound 里的各项与参照实现逐位相同。 */
function checkBuildRound(round: Round, tally: Tally): void {
  const { ctx, free, orders, ok } = round;
  const { state, now } = ctx;
  const zone = getZoneRule(state.rules.zone);
  const nf = free.length;
  const nw = orders.length;
  const flyTime = new Array<number>(nw).fill(Infinity);
  const deliveryStep = new Array<number>(nw).fill(Infinity);
  const tripTime = new Array<number>(nw).fill(Infinity);
  for (let k = 0; k < nw; k++) {
    const order = orders[k] as Order;
    for (let i = 0; i < nf; i++) {
      const drone = free[i] as Drone;
      const idx = i * nw + k;
      const route = zone.allows(state, now, drone, order) ? referenceRoute(state, drone, stopsForOrder(order), now) : null;
      const usable = route !== null && !(route.energy > drone.battery);
      tally.routes += 1;
      if (route === null) tally.nullRoutes += 1;
      if (ok[idx] !== (usable ? 1 : 0)) throw new Error(`第 ${state.step} 步，飞机 ${drone.id} 订单 ${order.id}：能不能接不同`);
      if (!usable) continue;
      if (!Object.is(round.timedDeliveries![idx], route.finish)) throw new Error(`第 ${state.step} 步，飞机 ${drone.id} 订单 ${order.id}：预计送达不同`);
      flyTime[k] = Math.min(flyTime[k]!, (route.firstArrival - now) * DT);
      deliveryStep[k] = Math.min(deliveryStep[k]!, route.finish);
      tripTime[k] = Math.min(tripTime[k]!, (route.backArrival - now) * DT);
      assertSameRoute(predictRestrictedRoute(state, drone, stopsForOrder(order), now), route, `第 ${state.step} 步，飞机 ${drone.id} 订单 ${order.id}`);
      expect(Object.is(predictIdle(state, drone, order, now, round.timed), route.finish)).toBe(true);
    }
  }
  expect(ctx.flyTime.map((v) => v)).toEqual(flyTime);
  expect([...(ctx.deliveryStep ?? [])]).toEqual(deliveryStep);
  expect([...ctx.tripTime()]).toEqual(tripTime);
}

/**
 * 与 run.ts 的 planRound 做同样的事，但每张订单的插入同时用两种实现算，在两套各自演变的试算上逐位对照。
 * 返回方案，调用方再与真实的 planRound 逐项比较。没有地面配送车和活动专班的局面里两者应该相同。
 */
function planWithBoth(round: Round, sequence: readonly number[], tally: Tally): PlanItem[] {
  const { ctx, free, orders, ok, available, timed } = round;
  const { state, now } = ctx;
  const nf = free.length;
  const nw = orders.length;
  const pooling = canPool(state);
  const pool = getPoolRule(state.rules.pool);
  const zone = getZoneRule(state.rules.zone);
  const drafts = pooling ? makeDrafts(state) : [];
  const refDrafts = pooling ? makeDrafts(state) : [];
  const selected = new Uint8Array(nw);
  let picked = 0;
  for (const k of sequence) {
    if (picked >= available) break;
    if (ctx.flyTime[k] !== Infinity) {
      selected[k] = 1;
      picked++;
    }
  }
  const used = new Uint8Array(nf);
  const plan: PlanItem[] = [];
  for (const k of sequence) {
    if (!pooling && !selected[k]) continue;
    const order = orders[k] as Order;
    let best = -1;
    if (selected[k]) {
      let bestTime = Infinity;
      for (let i = 0; i < nf; i++) {
        if (!ok[i * nw + k] || used[i]) continue;
        const t = round.timedDeliveries![i * nw + k] as number;
        if (t < bestTime) {
          bestTime = t;
          best = i;
        }
      }
    }
    if (pooling) {
      const bound = best >= 0 ? predictIdle(state, free[best] as Drone, order, now, timed) : Infinity;
      const choice = bestInsertion(state, drafts, order, now, pool, zone, timed);
      const expected = referenceInsertion(state, refDrafts, order, now, pool, zone);
      assertSameChoice(choice, expected, `第 ${state.step} 步，订单 ${order.id}`);
      tally.calls += 1;
      if (choice !== null && expected !== null) {
        tally.found += 1;
        tally.longest = Math.max(tally.longest, choice.route.length);
        if (choice.arrival < bound) {
          tally.adopted += 1;
          plan.push({ k, droneId: choice.droneId, route: choice.route });
          draftInsert(drafts[choice.droneId] as DraftDrone, choice.route);
          draftInsert(refDrafts[expected.droneId] as DraftDrone, expected.route);
          continue;
        }
      }
    }
    if (best >= 0) {
      used[best] = 1;
      plan.push({ k, drone: best });
      if (pooling) {
        draftAssign(drafts[(free[best] as Drone).id] as DraftDrone, order);
        draftAssign(refDrafts[(free[best] as Drone).id] as DraftDrone, order);
      }
    }
  }
  return plan;
}

/** 这一刻做一轮派单：预测、插入逐张订单对照，整轮的方案与真实的 planRound 相同，起降口放行前的复核也对照。状态不被修改。 */
function checkRound(state: SimState, tally: Tally): void {
  for (const d of state.drones) {
    if (d.removed || d.state !== DroneState.TakeoffQueue) continue;
    assertSameRoute(predictRestrictedRoute(state, d, d.route, state.step, state.step), referenceRoute(state, d, d.route, state.step, state.step), `第 ${state.step} 步，飞机 ${d.id} 的复核`);
  }
  if (state.pending.length === 0) return;
  const round = buildRound(state);
  if (round.orders.length === 0) return;
  checkBuildRound(round, tally);
  const sequence = roundSequence(round, getSelectRule(state.rules.select));
  const both = planWithBoth(round, sequence, tally);
  const real = planRound(round, sequence);
  expect(real, `第 ${state.step} 步的方案`).toEqual(both);
  tally.rounds += 1;
}

// ---- 1 和 2：随机的飞机、路线和现在的步 ----

/** 种子固定的随机数。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const AREA = { x0: 900, y0: 600, x1: 1300, y1: 1000 };
const DAILY: FlightRestriction = { ...AREA, start: 700, end: 1000 };
const ONCE: FlightRestriction = { ...AREA, start: 1200, end: 1700 };
const BUSY_CITY: ConfigOverrides = { ...CITY, capacity: 3, drones: 10, peakRate: 90, rules: { select: 'deadline', zone: 'global', pool: 'any' } };

/** 有订单、飞机在各处的状态：沙盒里跑一阵，让订单和飞机都散开。 */
function scatteredState(config: ConfigOverrides, steps: number, setup?: (state: SimState) => void): SimState {
  const state = createState(config);
  setup?.(state);
  for (let i = 0; i < steps; i++) step(state);
  return state;
}

/** 三座中转站：续航系数 0.4（满电航程 2800）的飞机，沙盒里不少订单满电也直接回不了站，要借中转站。 */
function withTransfers(state: SimState): void {
  attachTransfers(state, { stations: [{ x: 600, y: 400 }, { x: 1700, y: 1350 }, { x: 1100, y: 300 }] });
}

/** 随机路线：从现有订单里挑几张（不含 except 那一张），取点在送点之前，次序随机交错。 */
function randomRoute(state: SimState, random: () => number, except = -1): RouteStop[] {
  const orders = state.orders.filter((o) => o.status <= 2 && o.id !== except);
  const count = 1 + Math.floor(random() * 3);
  const route: RouteStop[] = [];
  for (let n = 0; n < count && orders.length > 0; n++) {
    const order = orders[Math.floor(random() * orders.length)] as Order;
    if (route.some((stop) => stop.order === order.id)) continue;
    const at = Math.floor(random() * (route.length + 1));
    route.splice(at, 0, { kind: StopKind.Pickup, order: order.id });
    const drop = at + 1 + Math.floor(random() * (route.length - at));
    route.splice(drop, 0, { kind: StopKind.Drop, order: order.id });
  }
  return route;
}

/** 让现在的步落在限飞时段开始之前、期间、结束之后和第二天的各种位置，包括边界两侧。 */
function randomNow(random: () => number, restriction: FlightRestriction, daily: boolean): number {
  const anchors = [restriction.start, restriction.end, restriction.start - 1, restriction.end - 1, restriction.start + 1, restriction.end + 1];
  const pick = random();
  if (pick < 0.4) return (anchors[Math.floor(random() * anchors.length)] as number) + Math.floor(random() * 40) - 20 + (daily && random() < 0.4 ? DAY_STEPS : 0);
  return Math.floor(random() * (daily ? 2.5 * DAY_STEPS : 2400));
}

/** 把一架飞机的状态、位置、电量和载货随机改一改：停机位上、起降口排队、起飞、飞行、等出餐、取餐、送达、等降落各种都有，位置有一半落在限飞区里。 */
function shuffleDrone(drone: Drone, random: () => number): Drone {
  const states = [DroneState.Dock, DroneState.TakeoffQueue, DroneState.Takeoff, DroneState.Fly, DroneState.Prep, DroneState.Pick, DroneState.Drop, DroneState.LandQueue];
  drone.state = states[Math.floor(random() * states.length)] as number;
  drone.tEnd = Math.floor(random() * 3000);
  drone.load = random() < 0.7 ? 0 : 1;
  if (random() < 0.5) {
    drone.x = AREA.x0 + random() * (AREA.x1 - AREA.x0);
    drone.y = AREA.y0 + random() * (AREA.y1 - AREA.y0);
  } else if (random() < 0.5) {
    drone.x = 100 + random() * 2200;
    drone.y = 150 + random() * 1550;
  }
  drone.battery = 400 + random() * 6600;
  drone.farTrip = random() < 0.25 ? true : undefined;
  return drone;
}

function randomDrone(state: SimState, random: () => number): Drone {
  const live = state.drones.filter((d) => !d.removed);
  return shuffleDrone({ ...(live[Math.floor(random() * live.length)] as Drone) }, random);
}

interface Case {
  name: string;
  config: ConfigOverrides;
  setup?: (state: SimState) => void;
}

const RANDOM_CASES: Case[] = [
  { name: '每天定时的限飞', config: { ...BUSY_CITY, dailyRestriction: DAILY } },
  { name: '一次性的限飞', config: { ...BUSY_CITY, flightRestriction: ONCE } },
  { name: '每天定时的限飞，就近降落，货箱载量 2', config: { ...BUSY_CITY, capacity: 2, returnRule: 'nearest', dailyRestriction: { ...AREA, start: 300, end: 1100 } } },
  { name: '每天定时的限飞，续航系数 0.4，三座中转站', config: { ...BUSY_CITY, rangeFactor: 0.4, dailyRestriction: { ...AREA, start: 400, end: 1200 } }, setup: withTransfers },
  { name: '每天定时的限飞，续航系数 0.4，就近降落，三座中转站', config: { ...BUSY_CITY, rangeFactor: 0.4, returnRule: 'nearest', dailyRestriction: { ...AREA, start: 400, end: 1200 } }, setup: withTransfers },
];

describe('有限飞区时的预测：随机的飞机、路线和现在的步，与参照实现逐位相同', () => {
  it.each(RANDOM_CASES)('$name', ({ config, setup }) => {
    const state = scatteredState(config, 900, setup);
    const restriction = restrictionAt(state, 0) as FlightRestriction;
    const daily = config.dailyRestriction !== undefined;
    const random = lcg(7);
    let routes = 0;
    let nulls = 0;
    let crossing = 0;
    for (let n = 0; n < 3000; n++) {
      const drone = randomDrone(state, random);
      const route = randomRoute(state, random);
      if (route.length === 0) continue;
      const now = randomNow(random, restriction, daily);
      const release = random() < 0.2 ? now + Math.floor(random() * 30) : undefined;
      const expected = referenceRoute(state, drone, route, now, release);
      const actual = predictRestrictedRoute(state, drone, route, now, release);
      assertSameRoute(actual, expected, `随机用例 ${n}`);
      routes += 1;
      if (expected === null) nulls += 1;
      else if (expected.finish > restriction.start && expected.finish < restriction.end + (daily ? DAY_STEPS : 0)) crossing += 1;
    }
    expect(routes).toBeGreaterThan(2500);
    expect(nulls).toBeGreaterThan(50);
    expect(nulls).toBeLessThan(routes - 500);
    expect(crossing).toBeGreaterThan(100);
  }, 120_000);

  it.each(RANDOM_CASES)('$name：合单插入', ({ config, setup }) => {
    const state = scatteredState(config, 900, setup);
    const restriction = restrictionAt(state, 0) as FlightRestriction;
    const daily = config.dailyRestriction !== undefined;
    const random = lcg(11);
    const pool = getPoolRule('any');
    const zone = getZoneRule('global');
    // 插进去的订单要是还没派出的，不能已经在哪架飞机真实的路线里
    const orders = state.pending.map((id) => orderById(state, id) as Order);
    expect(orders.length).toBeGreaterThan(3);
    let calls = 0;
    let found = 0;
    for (let n = 0; n < 120; n++) {
      const now = randomNow(random, restriction, daily);
      const drafts = makeDrafts(state);
      const refDrafts = makeDrafts(state);
      // 每架飞机随机改状态和位置，再随机放一条路线。两套试算用的是同一批飞机
      for (const draft of drafts) shuffleDrone(draft.drone, random);
      const order = orders[Math.floor(random() * orders.length)] as Order;
      for (let i = 0; i < drafts.length; i++) {
        if (random() < 0.3) continue;
        const route = randomRoute(state, random, order.id);
        draftInsert(drafts[i] as DraftDrone, route);
        draftInsert(refDrafts[i] as DraftDrone, route);
      }
      const choice = bestInsertion(state, drafts, order, now, pool, zone);
      const expected = referenceInsertion(state, refDrafts, order, now, pool, zone);
      assertSameChoice(choice, expected, `随机插入 ${n}`);
      calls += 1;
      if (choice !== null) found += 1;
    }
    expect(calls).toBe(120);
    expect(found).toBeGreaterThan(5);
  }, 120_000);
});

// ---- 3：沿真实的运行 ----

const SANDBOX: Case[] = [
  { name: '每天定时的限飞，一个游戏日里每一轮', config: { ...BUSY_CITY, dailyRestriction: { ...AREA, start: 500, end: 1100 } } },
  { name: '一次性的限飞', config: { ...BUSY_CITY, flightRestriction: { ...AREA, start: 600, end: 1500 } } },
  { name: '每天定时的限飞，就近降落，载量 2，同店合并', config: { ...CITY, capacity: 2, returnRule: 'nearest', drones: 12, peakRate: 80, rules: { select: 'roundtrip', zone: 'hybrid', pool: 'same' }, dailyRestriction: { ...AREA, start: 900, end: 1400 } } },
  { name: '每天定时的限飞，续航系数 0.4，三座中转站，载量 3', config: { ...BUSY_CITY, rangeFactor: 0.4, drones: 14, dailyRestriction: { ...AREA, start: 700, end: 1300 } }, setup: withTransfers },
];

describe('有限飞区时的派单：沙盒里沿真实的运行，每一轮的预测、插入和整轮方案与参照实现逐位相同', () => {
  it.each(SANDBOX)('$name', ({ config, setup }) => {
    const state = createState(config);
    setup?.(state);
    const tally = emptyTally();
    for (let s = 0; s < 2200; s++) {
      if (state.step % 5 === 0) checkRound(state, tally);
      step(state);
    }
    expect(tally.rounds).toBeGreaterThan(60);
    expect(tally.routes).toBeGreaterThan(500);
    expect(tally.nullRoutes).toBeGreaterThan(0);
    expect(tally.calls).toBeGreaterThan(30);
  }, 180_000);

  it('山城：自动玩家（开局多给一笔钱，早早买到双层货箱）打到第三天，夜市限飞前后每一轮的预测、插入和整轮方案逐位相同', () => {
    const tally = emptyTally();
    const window = MOUNTAIN_NIGHT_MARKET_AIRSPACE;
    // 参照实现只算无人机，所以用不建第二座站的玩法：它不买地面站和车，订单不会派给车
    playGame('singleStation', 42, {
      city: 'mountain', days: 3, newCareer: true, startMoney: 30000,
      onStep(state) {
        const tick = state.step % DAY_STEPS;
        // 限飞开始前一阵、限飞期间、结束之后各取一段，其余时间隔一阵取一轮
        const near = tick >= window.start - 450 && tick < window.end + 150;
        if (state.step % 5 === 0 && (near || state.step % 40 === 0)) checkRound(state, tally);
      },
    });
    expect(tally.rounds).toBeGreaterThan(40);
    expect(tally.routes).toBeGreaterThan(200);
  }, 180_000);
});
