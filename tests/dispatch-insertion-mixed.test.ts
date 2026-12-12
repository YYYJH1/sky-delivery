// 混编机队的合单插入：bestInsertion 与逐个位置生成新路线、沿路线预测的参照实现，选中的飞机、路线、预计送达时刻和增加量逐位相同。
// 参照实现与 dispatch-insertion.test.ts 里的一样，只把三个与机型有关的量改成每架飞机各自的：飞行速度（货运无人机乘 0.8）、载量（货运无人机取 3 和货箱改装里较大的）、
// 派单前保留的电量（基础航程的一成，基础航程乘城市续航系数和货运无人机的航程倍数）。这三个量在这里按内容表的数重新推一遍，不调用核心里的取值函数。
// 对照沿真实的运行取状态：一个游戏日里每一轮派单，按真实的排序逐张订单调用两种实现，两边的选择相同时按 planRound 的规则采纳。
import { describe, expect, it } from 'vitest';
import { CARGO_V1 } from '../src/content/cargo_v1.ts';
import { DROP_STEPS, DroneState, HOVER_MARGIN, PICK_STEPS, RANGE, SPEED, STEP_DIST, StopKind, TAKEOFF_STEPS, createState, droneBatteryCapacity, makeConfig, orderById, step } from '../src/core/index.ts';
import type { ConfigOverrides, Drone, Order, RouteStop, SimState } from '../src/core/index.ts';
import { buildRound, canPool, planRound, roundSequence } from '../src/core/dispatch/run.ts';
import type { PlanItem, Round } from '../src/core/dispatch/run.ts';
import { bestInsertion, draftAssign, draftInsert, makeDrafts, predictIdle, ridesWithOthers } from '../src/core/dispatch/insert.ts';
import type { DraftDrone, InsertionChoice } from '../src/core/dispatch/insert.ts';
import { getPoolRule, getSelectRule, getZoneRule } from '../src/core/dispatch/registry.ts';
import type { PoolRule, ZoneRule } from '../src/core/dispatch/types.ts';
import { backDistance } from '../src/core/systems/stations.ts';
import { dist } from '../src/core/world.ts';
import { CITY } from './helpers.ts';

// ---- 每架飞机各自的三个量（按内容表重新推）----

const isCargo = (d: Pick<Drone, 'kind'>): boolean => d.kind === 'cargo';
function stepOf(state: SimState, d: Drone): number {
  return STEP_DIST * state.equipment.speedFactor * (isCargo(d) ? CARGO_V1.speedFactor : 1);
}
function speedOf(state: SimState, d: Drone): number {
  return SPEED * state.equipment.speedFactor * (isCargo(d) ? CARGO_V1.speedFactor : 1);
}
function capacityOf(state: SimState, d: Drone): number {
  return isCargo(d) ? Math.max(CARGO_V1.capacity, state.capacity) : state.capacity;
}
function reserveOf(state: SimState, d: Drone): number {
  return 0.1 * RANGE * (state.config.rangeFactor ?? 1) * (isCargo(d) ? CARGO_V1.rangeFactor : 1);
}
function unitsOf(state: SimState, order: Order, d: Drone): number {
  return Math.min(order.portion, capacityOf(state, d));
}

// ---- 参照实现 ----

interface RefForecast {
  finish: number;
  orders: number[];
  times: number[];
}

function routeStart(state: SimState, d: Drone, route: readonly RouteStop[], now: number): { t0: number; locked: number } {
  switch (d.state) {
    case DroneState.Dock:
    case DroneState.TakeoffQueue:
      return { t0: now + TAKEOFF_STEPS * state.equipment.handlingFactor, locked: 0 };
    case DroneState.Takeoff:
      return { t0: d.tEnd, locked: 0 };
    case DroneState.Prep: {
      const order = orderById(state, (route[0] as RouteStop).order) as Order;
      return { t0: Math.max(now, order.prepDone) + PICK_STEPS * state.equipment.handlingFactor, locked: 1 };
    }
    case DroneState.Pick:
    case DroneState.Drop:
      return { t0: d.tEnd, locked: 1 };
    default:
      return { t0: now, locked: 0 };
  }
}

function forecastRoute(state: SimState, d: Drone, route: readonly RouteStop[], t0: number, locked: number): RefForecast {
  const { merchants, buildings } = state.world;
  let x = d.x;
  let y = d.y;
  let t = t0;
  const orders: number[] = [];
  const times: number[] = [];
  for (let idx = 0; idx < route.length; idx++) {
    const stop = route[idx] as RouteStop;
    const order = orderById(state, stop.order) as Order;
    const pickup = stop.kind === StopKind.Pickup;
    const place = pickup ? (merchants[order.merchant] as { x: number; y: number }) : (buildings[order.building] as { x: number; y: number });
    if (idx >= locked) {
      t += dist(x, y, place.x, place.y) / stepOf(state, d);
      if (pickup) {
        if (t < order.prepDone) t = order.prepDone;
        t += PICK_STEPS * state.equipment.handlingFactor;
      } else {
        t += DROP_STEPS * state.equipment.handlingFactor;
      }
      x = place.x;
      y = place.y;
    }
    if (!pickup) {
      orders.push(order.id);
      times.push(t);
    }
  }
  return { finish: t, orders, times };
}

function checkRoute(
  state: SimState,
  d: Drone,
  route: readonly RouteStop[],
  t0: number,
  locked: number,
  base: RefForecast,
  newId: number,
  pushLimit: number,
): { finish: number; arrival: number } | null {
  const { merchants, buildings } = state.world;
  const capacity = capacityOf(state, d);
  let x = d.x;
  let y = d.y;
  let t = t0;
  let load = d.load;
  let travel = 0;
  let arrival = Number.NaN;
  let lastDrop: Order | null = null;
  for (let idx = 0; idx < route.length; idx++) {
    const stop = route[idx] as RouteStop;
    const order = orderById(state, stop.order) as Order;
    const pickup = stop.kind === StopKind.Pickup;
    const place = pickup ? (merchants[order.merchant] as { x: number; y: number }) : (buildings[order.building] as { x: number; y: number });
    if (idx >= locked) {
      const leg = dist(x, y, place.x, place.y);
      travel += leg;
      t += leg / stepOf(state, d);
      if (pickup) {
        if (t < order.prepDone) t = order.prepDone;
        t += PICK_STEPS * state.equipment.handlingFactor;
      } else {
        t += DROP_STEPS * state.equipment.handlingFactor;
      }
      x = place.x;
      y = place.y;
    }
    if (pickup) {
      load += unitsOf(state, order, d);
      if (load > capacity) return null;
    } else {
      load -= unitsOf(state, order, d);
      lastDrop = order;
      if (order.id === newId) arrival = t;
      const known = base.orders.indexOf(order.id);
      if (known >= 0 && t - (base.times[known] as number) > pushLimit) return null;
    }
  }
  const end = state.world.buildings[(lastDrop as Order).building] as { x: number; y: number };
  if (travel + backDistance(state, d, end.x, end.y) + HOVER_MARGIN + reserveOf(state, d) > d.battery) return null;
  return { finish: t, arrival };
}

function referenceBlocked(state: SimState, draft: DraftDrone, order: Order, now: number, pool: PoolRule, zone: ZoneRule): boolean {
  const route = draft.route;
  if (!route.some((stop) => stop.kind === StopKind.Pickup)) return true;
  if (!pool.accepts(state, route, order)) return true;
  return !zone.allows(state, now, draft.from, order);
}

function referenceInsertion(state: SimState, drafts: readonly DraftDrone[], order: Order, now: number, pool: PoolRule, zone: ZoneRule): InsertionChoice | null {
  const pickup: RouteStop = { kind: StopKind.Pickup, order: order.id };
  const drop: RouteStop = { kind: StopKind.Drop, order: order.id };
  let best: InsertionChoice | null = null;
  let bestIncrease = Infinity;
  for (const draft of drafts) {
    const route = draft.route;
    if (route.length === 0 || referenceBlocked(state, draft, order, now, pool, zone)) continue;
    const d = draft.drone;
    const { t0, locked } = routeStart(state, d, route, now);
    const base = forecastRoute(state, d, route, t0, locked);
    for (let i = locked; i <= route.length; i++) {
      for (let j = i; j <= route.length; j++) {
        const next = [...route.slice(0, i), pickup, ...route.slice(i, j), drop, ...route.slice(j)];
        if (!ridesWithOthers(d, next, order.id)) continue;
        const checked = checkRoute(state, d, next, t0, locked, base, order.id, pool.pushLimit);
        if (checked === null) continue;
        const increase = checked.finish - base.finish;
        if (best === null || increase < bestIncrease) {
          best = { droneId: d.id, route: next, arrival: checked.arrival, increase };
          bestIncrease = increase;
        }
      }
    }
  }
  return best;
}

// ---- 对照 ----

function assertSame(a: InsertionChoice | null, b: InsertionChoice | null, where: string): void {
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
  calls: number;
  found: number;
  adopted: number;
  longest: number;
  cargoRoutes: number;
}

function planWithBoth(round: Round, sequence: readonly number[], tally: Tally): PlanItem[] {
  const { ctx, free, orders, fly, ok, available } = round;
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
        const t = (fly[i * nw + k] as number) / speedOf(state, free[i] as Drone);
        if (t < bestTime) {
          bestTime = t;
          best = i;
        }
      }
    }
    if (pooling) {
      const bound = best >= 0 ? predictIdle(state, free[best] as Drone, order, now) : Infinity;
      const choice = bestInsertion(state, drafts, order, now, pool, zone);
      const expected = referenceInsertion(state, refDrafts, order, now, pool, zone);
      assertSame(choice, expected, `第 ${state.step} 步，订单 ${order.id}`);
      tally.calls += 1;
      if (choice !== null && expected !== null) {
        tally.found += 1;
        tally.longest = Math.max(tally.longest, choice.route.length);
        if (isCargo(state.drones[choice.droneId] as Drone)) tally.cargoRoutes += 1;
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

function checkRound(state: SimState, tally: Tally): void {
  if (state.pending.length === 0) return;
  const round = buildRound(state);
  if (round.orders.length === 0) return;
  const sequence = roundSequence(round, getSelectRule(state.rules.select));
  const both = planWithBoth(round, sequence, tally);
  const real = planRound(round, sequence);
  expect(real, `第 ${state.step} 步的方案`).toEqual(both);
  tally.rounds += 1;
}

function emptyTally(): Tally {
  return { rounds: 0, calls: 0, found: 0, adopted: 0, longest: 0, cargoRoutes: 0 };
}

/** 把指定编号的飞机换成货运无人机：机型、满电的电量，所在站多放 1 个停机位给它多占的那 1 个。 */
function withCargo(state: SimState, ids: readonly number[]): void {
  for (const id of ids) {
    const d = state.drones[id] as Drone;
    d.kind = 'cargo';
    d.battery = droneBatteryCapacity(state, d);
    const s = state.stations[d.home]!;
    s.bays += 1;
    s.occupied += 1;
  }
}

/** 沙盒，续航系数 0.6 或不加，每个站里每三架里有一架是货运无人机。载量、合单策略、协同策略、调度策略、回站规则各取几种。 */
const MIXED: { config: ConfigOverrides; cargo: number[] }[] = [
  { config: { ...CITY, capacity: 2, rangeFactor: 0.6, rules: { select: 'deadline', zone: 'global', pool: 'any' } }, cargo: [2, 5, 8, 11, 14] },
  { config: { ...CITY, capacity: 1, rules: { select: 'fifo', zone: 'global', pool: 'any' } }, cargo: [1, 4, 7, 10, 13] },
  { config: { ...CITY, capacity: 3, drones: 8, peakRate: 90, rangeFactor: 0.7, rules: { select: 'roundtrip', zone: 'global', pool: 'any' } }, cargo: [0, 3, 6] },
  { config: { ...CITY, capacity: 2, drones: 12, peakRate: 68, rangeFactor: 0.6, returnRule: 'nearest', rules: { select: 'deadline', zone: 'global', pool: 'any' } }, cargo: [1, 5, 9] },
  { config: { ...CITY, capacity: 2, drones: 10, peakRate: 80, rangeFactor: 0.8, rules: { select: 'deadline', zone: 'hybrid', pool: 'same' } }, cargo: [0, 4, 8] },
];

describe('混编机队：bestInsertion 与逐个位置枚举的参照实现', () => {
  it('参照实现里的三个量与核心的取值一致：满电航程按基础电池乘城市系数和货运无人机的倍数', () => {
    const state = createState(makeConfig({ ...CITY, rangeFactor: 0.6 }));
    withCargo(state, [0]);
    const [cargo, normal] = [state.drones[0] as Drone, state.drones[1] as Drone];
    expect(reserveOf(state, normal)).toBeCloseTo(420, 9);
    expect(reserveOf(state, cargo)).toBeCloseTo(672, 9);
    expect(cargo.battery).toBeCloseTo(6720, 9);
    expect(stepOf(state, cargo) / stepOf(state, normal)).toBeCloseTo(0.8, 12);
    expect(speedOf(state, cargo) / speedOf(state, normal)).toBeCloseTo(0.8, 12);
  });

  it.each(MIXED.map((entry, i) => ({ ...entry, i })))('混编配置 $i：一个游戏日里每一轮派单，逐张订单的选择、整轮的方案都与参照实现逐位相同', ({ config, cargo }) => {
    const state = createState(config);
    withCargo(state, cargo);
    const tally = emptyTally();
    for (let s = 0; s < 3600; s++) {
      if (state.step % 5 === 0) checkRound(state, tally);
      step(state);
    }
    expect(tally.rounds).toBeGreaterThan(100);
    expect(canPool(state)).toBe(true);
    expect(tally.calls).toBeGreaterThan(0);
    expect(tally.found).toBeGreaterThan(0);
  }, 180_000);

  it('载量大、飞机少、订单多的混编配置里，插入确实被采纳，货运无人机的路线长到四个点以上', () => {
    const state = createState({ ...CITY, capacity: 1, drones: 6, peakRate: 90, rangeFactor: 0.8, rules: { select: 'deadline', zone: 'global', pool: 'any' } });
    withCargo(state, [0, 2, 4]);
    const tally = emptyTally();
    for (let s = 0; s < 3600; s++) {
      if (state.step % 5 === 0) checkRound(state, tally);
      step(state);
    }
    // 载量 1 的普通无人机插不进订单，被采纳的插入都落在货运无人机的路线上
    expect(tally.found).toBeGreaterThan(20);
    expect(tally.adopted).toBeGreaterThan(5);
    expect(tally.longest).toBeGreaterThanOrEqual(4);
    expect(tally.cargoRoutes).toBe(tally.found);
  }, 180_000);
});
