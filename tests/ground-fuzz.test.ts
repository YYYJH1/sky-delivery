// 地面配送的随机测试：随机的路网、随机的订单、随机的退单和读档，每一步检查车和订单之间的各项一致性，
// 并核对「预计送达」和实际送达一致。种子固定，结果可以重现。
import { describe, expect, it } from 'vitest';
import {
  DroneState, OrderStatus, StopKind, VehicleState, addOrder, attachGround, createRng, createRoadNetwork, createState, hashState, nextFloat, nextInt,
  predictVehicleRoute, step,
} from '../src/core/index.ts';
import type { FlightRestriction, GroundDispatchMode, RngState, RoadEdgeSpec, SimState } from '../src/core/index.ts';
import { cancelOrder } from '../src/core/systems/expiry.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { WALL } from './save-helpers.ts';

interface Scenario {
  seed: number;
  state: SimState;
  /** 下单的步，从小到大。 */
  arrivals: { tick: number; merchant: number; building: number; portion: number; prep: number }[];
  /** 退单的步和第几张订单（按下单的先后）。 */
  cancels: { tick: number; nth: number }[];
}

function between(rng: RngState, lo: number, hi: number): number {
  return lo + nextFloat(rng) * (hi - lo);
}

function pickOne<T>(rng: RngState, items: readonly T[]): T {
  return items[nextInt(rng, items.length)] as T;
}

function makeScenario(seed: number): Scenario {
  const rng = createRng(seed);
  const n = 5 + nextInt(rng, 8);
  const nodes: { x: number; y: number; shops: number[]; buildings: number[] }[] = Array.from({ length: n }, () => ({
    x: Math.round(between(rng, 0, 900) * 8) / 8, y: Math.round(between(rng, 0, 700) * 8) / 8, shops: [], buildings: [],
  }));
  const used = new Set<string>();
  const edges: RoadEdgeSpec[] = [];
  const addEdge = (a: number, b: number): void => {
    const key = `${Math.min(a, b)},${Math.max(a, b)}`;
    const p = nodes[a]!;
    const q = nodes[b]!;
    if (a === b || used.has(key) || (p.x === q.x && p.y === q.y)) return;
    used.add(key);
    edges.push({ a, b, modes: nextInt(rng, 10) === 0 ? ['foot'] : ['vehicle', 'foot'] });
  };
  for (let i = 1; i < n; i++) addEdge(i, nextInt(rng, i));
  for (let k = 0; k < n; k++) addEdge(nextInt(rng, n), nextInt(rng, n));
  const shopCount = 3;
  const buildingCount = 5;
  const shopNode: number[] = [];
  const buildingNode: number[] = [];
  for (let s = 0; s < shopCount; s++) {
    shopNode.push(nextInt(rng, n));
    nodes[shopNode[s]!]!.shops.push(s);
  }
  for (let b = 0; b < buildingCount; b++) {
    buildingNode.push(nextInt(rng, n));
    nodes[buildingNode[b]!]!.buildings.push(b);
  }
  const restriction: FlightRestriction | undefined = nextInt(rng, 2) === 0 ? undefined : {
    x0: 300, y0: 200, x1: 300 + between(rng, 80, 250), y1: 200 + between(rng, 80, 250), start: 100 + nextInt(rng, 300), end: 700 + nextInt(rng, 600),
  };
  const state = createState({
    drones: 1 + nextInt(rng, 2), orderEndStep: 0, keepHistory: true, capacity: 2,
    rules: { select: pickOne(rng, ['fifo', 'deadline', 'roundtrip']), zone: 'global', pool: pickOne(rng, ['single', 'same', 'any']) },
    ...(restriction === undefined ? {} : { flightRestriction: restriction }),
  });
  state.world.merchants.slice(0, shopCount).forEach((shop, s) => Object.assign(shop, { x: nodes[shopNode[s]!]!.x + between(rng, -30, 30), y: nodes[shopNode[s]!]!.y + between(rng, -30, 30) }));
  state.world.buildings.slice(0, buildingCount).forEach((building, b) => Object.assign(building, { x: nodes[buildingNode[b]!]!.x + between(rng, -30, 30), y: nodes[buildingNode[b]!]!.y + between(rng, -30, 30) }));
  const station = nextInt(rng, n);
  if (nextInt(rng, 3) === 0) for (const drone of state.drones) drone.removed = true;
  const stationAt = nodes[station]!;
  Object.assign(state.stations[0]!, { x: stationAt.x, y: stationAt.y });
  for (const drone of state.drones) Object.assign(drone, { x: stationAt.x, y: stationAt.y });
  const mode: GroundDispatchMode = pickOne(rng, ['eta', 'reserveDuringRestriction'] as const);
  const vehicleCount = nextInt(rng, 3);
  attachGround(state, {
    network: createRoadNetwork({ nodes, edges }),
    stations: [station],
    vehicles: Array.from({ length: vehicleCount }, () => ({ station: 0, capacity: 1 + nextInt(rng, 2) })),
    mode,
  });
  const arrivals: Scenario['arrivals'] = [];
  const total = 6 + nextInt(rng, 14);
  for (let i = 0; i < total; i++) {
    arrivals.push({
      tick: nextInt(rng, 1400), merchant: nextInt(rng, shopCount), building: nextInt(rng, buildingCount),
      portion: nextInt(rng, 5) === 0 ? 2 : 1, prep: nextInt(rng, 160),
    });
  }
  arrivals.sort((p, q) => p.tick - q.tick);
  const cancels = Array.from({ length: nextInt(rng, 4) }, () => ({ tick: 50 + nextInt(rng, 1500), nth: nextInt(rng, total) })).sort((p, q) => p.tick - q.tick);
  return { seed, state, arrivals, cancels };
}

/** 车和订单之间应该时时成立的关系。 */
function checkInvariants(state: SimState): void {
  const ground = state.ground!;
  const routed = new Map<number, number>();
  for (const vehicle of ground.vehicles) {
    expect(vehicle.load).toBeLessThanOrEqual(vehicle.capacity);
    expect(vehicle.load).toBeGreaterThanOrEqual(0);
    let load = 0;
    for (const id of vehicle.onboard) {
      const order = state.orders[id - state.orderBase]!;
      expect(order.status).toBe(OrderStatus.Picked);
      expect(order.vehicle).toBe(vehicle.id);
      load += order.units;
    }
    expect(vehicle.load).toBe(load);
    for (const stop of vehicle.route) {
      const order = state.orders[stop.order - state.orderBase]!;
      expect(order.vehicle).toBe(vehicle.id);
      expect([OrderStatus.Assigned, OrderStatus.Picked]).toContain(order.status);
      if (stop.kind === StopKind.Pickup) {
        // 取餐动作一开始，订单就记为已取走，但要等动作做完才上车、才从路线上拿掉取点
        const picking = vehicle.state === VehicleState.Pick && stop === vehicle.route[0];
        expect(order.status).toBe(picking ? OrderStatus.Picked : OrderStatus.Assigned);
        expect(vehicle.onboard).not.toContain(order.id);
        routed.set(order.id, (routed.get(order.id) ?? 0) + 1);
      } else {
        // 送达点：订单已经在车上，或者它的取点还在前面的路线里，二者有且只有一个
        const waitingToBePicked = vehicle.route.some((other) => other.kind === StopKind.Pickup && other.order === order.id);
        expect(vehicle.onboard.includes(order.id) !== waitingToBePicked).toBe(true);
      }
    }
    const busy = vehicle.state !== VehicleState.Idle && vehicle.state !== VehicleState.Return;
    expect(busy).toBe(vehicle.route.length > 0);
    if (vehicle.state === VehicleState.Idle) expect(vehicle).toMatchObject({ path: [], offset: 0, load: 0, onboard: [] });
  }
  for (const order of state.orders) {
    if (order.vehicle === undefined) continue;
    expect(order.drone).toBe(-1);
    if (order.status === OrderStatus.Assigned || routed.has(order.id)) expect(routed.get(order.id)).toBe(1);
    expect(state.pending).not.toContain(order.id);
  }
  for (const id of state.pending) expect(state.orders[id - state.orderBase]!.status).toBe(OrderStatus.Pending);
}

/** 各个随机局面合计的覆盖情况，最后一个测试核对它们都不为零。 */
const covered = { carried: 0, shared: 0, cancelledOnVehicle: 0, redirected: 0, resumes: 0, restrictedCarried: 0, droneCarried: 0, modes: new Set<string>() };

describe('地面配送的随机测试', () => {
  const SEEDS = Array.from({ length: 40 }, (_, i) => 9000 + i);

  it.each(SEEDS)('种子 %i：每一步各项关系成立，退单、读档之后与不读档的逐步一致，车和订单都有结局', (seed) => {
    const plain = makeScenario(seed);
    const hopped = makeScenario(seed);
    let resumed = hopped.state;
    const rng = createRng(seed + 1);
    const feed = (scenario: Scenario, state: SimState): void => {
      for (const arrival of scenario.arrivals) {
        if (arrival.tick === state.step) addOrder(state, { merchant: arrival.merchant, building: arrival.building, portion: arrival.portion, prepSteps: arrival.prep });
      }
      for (const cancel of scenario.cancels) {
        if (cancel.tick !== state.step) continue;
        const order = state.orders[cancel.nth];
        if (order !== undefined && order.status < OrderStatus.Picked) {
          if (state === plain.state && order.vehicle !== undefined) covered.cancelledOnVehicle++;
          cancelOrder(state, order, state.step);
        }
      }
      // 隔一阵退掉一张已经派给车、还没取的订单：只由步数和状态决定，两个状态上做的事相同
      if (((state.step * 40503 + scenario.seed * 7919) >>> 0) % 521 === 0) {
        const order = state.orders.find((candidate) => candidate.vehicle !== undefined && candidate.status === OrderStatus.Assigned);
        if (order !== undefined) {
          if (state === plain.state) covered.cancelledOnVehicle++;
          cancelOrder(state, order, state.step);
        }
      }
    };
    for (let i = 0; i < 2300; i++) {
      feed(plain, plain.state);
      feed(hopped, resumed);
      const wasReturning = plain.state.ground!.vehicles.map((vehicle) => vehicle.state === VehicleState.Return);
      step(plain.state);
      step(resumed);
      checkInvariants(plain.state);
      plain.state.ground!.vehicles.forEach((vehicle, index) => {
        if (wasReturning[index] && vehicle.state === VehicleState.ToShop) covered.redirected++;
      });
      if (nextInt(rng, 97) === 0) {
        const saved = serializeSave(resumed, WALL);
        if (!saved.ok) throw new Error(`step ${resumed.step}: ${saved.reason.message}`);
        const parsed = parseSave(saved.text);
        if (!parsed.ok) throw new Error(`step ${resumed.step}: ${parsed.reason.message}`);
        resumed = parsed.state;
        covered.resumes++;
      }
      if (i % 13 === 0) expect(hashState(resumed), `step ${plain.state.step}`).toBe(hashState(plain.state));
    }
    // 不再有新订单和退单，继续推进到全部订单都有了结局、车和飞机都回到站里
    const settled = (state: SimState): boolean =>
      state.orders.every((order) => order.status === OrderStatus.Delivered || order.status === OrderStatus.Cancelled) &&
      state.ground!.vehicles.every((vehicle) => vehicle.state === VehicleState.Idle) && state.drones.every((drone) => drone.removed || drone.state === DroneState.Dock);
    for (let i = 0; i < 4000 && !settled(plain.state); i++) {
      step(plain.state);
      step(resumed);
    }
    expect(hashState(resumed)).toBe(hashState(plain.state));
    expect(resumed).toEqual(plain.state);
    expect(settled(plain.state)).toBe(true);
    const carried = plain.state.orders.filter((order) => order.vehicle !== undefined);
    covered.carried += carried.length;
    covered.shared += carried.filter((order) => order.shared).length;
    covered.droneCarried += plain.state.orders.filter((order) => order.drone >= 0).length;
    if (plain.state.config.flightRestriction !== undefined) covered.restrictedCarried += carried.length;
    if (carried.length > 0) covered.modes.add(plain.state.ground!.mode);
    for (const order of plain.state.orders) expect([OrderStatus.Delivered, OrderStatus.Cancelled]).toContain(order.status);
  });

  it('这些随机局面覆盖了：车接单、合单、退单、回站改道、限飞、读档、两种派单方式，也有无人机承运的订单', () => {
    expect(covered.carried).toBeGreaterThan(50);
    expect(covered.shared).toBeGreaterThan(5);
    expect(covered.cancelledOnVehicle).toBeGreaterThan(10);
    expect(covered.redirected).toBeGreaterThan(5);
    expect(covered.resumes).toBeGreaterThan(200);
    expect(covered.restrictedCarried).toBeGreaterThan(10);
    expect(covered.droneCarried).toBeGreaterThan(20);
    expect([...covered.modes].sort()).toEqual(['eta', 'reserveDuringRestriction']);
  });

  it('车手上的订单，预计的送达时刻和实际的送达时刻一致', () => {
    let checked = 0;
    for (const seed of SEEDS.slice(0, 20)) {
      const scenario = makeScenario(seed);
      const { state } = scenario;
      for (let i = 0; i < 1800; i++) {
        for (const arrival of scenario.arrivals) {
          if (arrival.tick === state.step) addOrder(state, { merchant: arrival.merchant, building: arrival.building, portion: arrival.portion, prepSteps: arrival.prep });
        }
        step(state);
        if (state.step % 41 !== 0) continue;
        // 在这一刻复制状态，不再让新订单进来、也不再退单，让每辆车把手上的订单送完，看预计的时刻对不对
        const copy = structuredClone(state);
        const predicted = new Map<number, number>();
        for (const vehicle of copy.ground!.vehicles) {
          if (vehicle.route.length === 0) continue;
          const forecast = predictVehicleRoute(copy, vehicle, vehicle.route, copy.step);
          expect(forecast, `seed ${seed} step ${state.step}`).not.toBeNull();
          for (const [id, at] of forecast!.deliveries) predicted.set(id, at);
        }
        if (predicted.size === 0) continue;
        copy.pending = [];
        copy.openQueue = [];
        for (let j = 0; j < 1500; j++) step(copy);
        for (const [id, at] of predicted) {
          expect(copy.orders[id - copy.orderBase]!.tDeliver, `seed ${seed} order ${id} predicted at step ${state.step}`).toBe(at);
          checked++;
        }
      }
    }
    // 随机局面里确实有车在路上、手上有订单的时刻，没有白跑
    expect(checked).toBeGreaterThan(100);
  }, 120_000);
});
