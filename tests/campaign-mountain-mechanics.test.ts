// 山城经营里接上的机制：城市续航系数、货运无人机、车库和车、每天的夜市限飞。
// 新开一局山城档，这些都在配置和状态里，读档之后原样回来。原城和水乡的经营状态里没有它们。
import { describe, expect, it } from 'vitest';
import { CARGO_V1 } from '../src/content/cargo_v1.ts';
import {
  MOUNTAIN_GROUND_RULES, MOUNTAIN_MAP, MOUNTAIN_NIGHT_MARKET_AIRSPACE, MOUNTAIN_RANGE_FACTOR, MOUNTAIN_VALLEY_ROADS,
} from '../src/content/mountain_v1.ts';
import {
  DAY_STEPS, OrderStatus, RANGE, VehicleState, addOrder, cargoAvailable, cityConfigDefaults, createState, droneBaseRange, droneBatteryCapacity,
  droneCapacity, groundForCity, groundRulesOf, groundStationAt, groundStationCount, hashState, makeConfig, orderReason, refreshShops, restrictionAt,
  step, vehiclesOf,
} from '../src/core/index.ts';
import type { Order, SimState } from '../src/core/index.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, expectRejected, must, quietState, withMoney } from './campaign-helpers.ts';
import { WALL } from './save-helpers.ts';

const VALLEY = 1;
const AREA = MOUNTAIN_NIGHT_MARKET_AIRSPACE;
const inArea = (p: { x: number; y: number }): boolean => p.x >= AREA.x0 && p.x <= AREA.x1 && p.y >= AREA.y0 && p.y <= AREA.y1;
const MARKET_SHOPS = MOUNTAIN_MAP.shops.flatMap((s, i) => (inArea(s) ? [i] : []));
const MARKET_BUILDINGS = MOUNTAIN_MAP.buildings.flatMap((b, i) => (inArea(b) ? [i] : []));
/** 夜市外面的谷地的一家店和一栋楼：限飞时无人机照常能飞。 */
const OUTSIDE_SHOP = MOUNTAIN_MAP.shops.findIndex((s) => s.district === VALLEY && !inArea(s));
const OUTSIDE_BUILDING = MOUNTAIN_MAP.buildings.findIndex((b) => b.district === VALLEY && !inArea(b));

/** 一天里第 tick 步，第 day 天从 0 数起。 */
const at = (day: number, tick: number): number => day * DAY_STEPS + tick;

function runTo(state: SimState, target: number): void {
  while (state.step < target) step(state);
}

/** 新开的山城档，不产生订单，开局已经结束，各项开放全部打开，谷地已开通，钱很多。 */
function valleyState(seed = 7): SimState {
  const state = quietState({ city: 'mountain', seed });
  withMoney(state);
  campaignOf(state).districts[VALLEY]!.open = true;
  refreshShops(state);
  return state;
}

/** 在 0 号路口建一座车库，买一辆车。 */
function withVehicle(seed = 7): SimState {
  const state = valleyState(seed);
  must(state, { type: 'buildGroundStation', node: 0 });
  must(state, { type: 'buyVehicle', station: 0 });
  return state;
}

function marketOrder(state: SimState): Order {
  return addOrder(state, { merchant: MARKET_SHOPS[0]!, building: MARKET_BUILDINGS[0]!, portion: 1, prepSteps: 0 });
}

function resume(state: SimState): SimState {
  const saved = serializeSave(state, WALL);
  if (!saved.ok) throw new Error(`save failed: ${saved.reason.message}`);
  const parsed = parseSave(saved.text);
  if (!parsed.ok) throw new Error(`load failed: ${parsed.reason.message}`);
  return parsed.state;
}

describe('新开山城经营：配置里自带续航系数、货运无人机开放和每天的夜市限飞', () => {
  it('续航系数是内容表的 0.6，货运无人机开放，夜市限飞区来自山城的地面配送内容表，没有一次性的限飞', () => {
    const state = createState({ mode: 'campaign', seed: 3, city: 'mountain' });
    expect(MOUNTAIN_RANGE_FACTOR).toBe(0.6);
    expect(state.config.rangeFactor).toBe(MOUNTAIN_RANGE_FACTOR);
    expect(state.config.cargo).toBe(true);
    expect(state.config.dailyRestriction).toEqual(MOUNTAIN_NIGHT_MARKET_AIRSPACE);
    expect(state.config.dailyRestriction).not.toBe(MOUNTAIN_NIGHT_MARKET_AIRSPACE);
    expect(state.config.flightRestriction).toBeUndefined();
    expect(cargoAvailable(state)).toBe(true);
    expect(cityConfigDefaults('mountain')).toEqual({ rangeFactor: 0.6, cargo: true });
  });

  it('原城和水乡的配置里没有这几项，也没有路网：与加这些机制之前相同', () => {
    for (const city of [undefined, 'original', 'waterTown'] as const) {
      const state = createState({ mode: 'campaign', seed: 3, ...(city === undefined ? {} : { city }) });
      expect(state.config).not.toHaveProperty('rangeFactor');
      expect(state.config).not.toHaveProperty('cargo');
      expect(state.config).not.toHaveProperty('dailyRestriction');
      expect(state.ground).toBeUndefined();
      expect(cargoAvailable(state)).toBe(false);
      expect(cityConfigDefaults(city)).toEqual({});
      expect(state.drones.every((d) => d.battery === RANGE)).toBe(true);
    }
  });

  it('调用方给了的项照给的算：山城里明说 rangeFactor 是 1 或 cargo 是 false，配置里就没有这一项', () => {
    const plain = createState({ mode: 'campaign', seed: 3, city: 'mountain', rangeFactor: 1, cargo: false });
    expect(plain.config).not.toHaveProperty('rangeFactor');
    expect(plain.config).not.toHaveProperty('cargo');
    expect(createState({ mode: 'campaign', seed: 3, city: 'mountain', rangeFactor: 0.8 }).config.rangeFactor).toBe(0.8);
    expect(makeConfig({ mode: 'campaign', city: 'mountain' }).rangeFactor).toBe(0.6);
  });

  it('开局的两架飞机满电是基础电池的 0.6 倍，买来的飞机也一样，充电、保留电量和降落优先线都按它', () => {
    const state = valleyState();
    const full = RANGE * MOUNTAIN_RANGE_FACTOR;
    expect(state.drones.map((d) => d.battery)).toEqual([full, full]);
    expect(droneBatteryCapacity(state, state.drones[0]!)).toBe(full);
    expect(droneBaseRange(state, state.drones[0]!)).toBe(full);
    must(state, { type: 'buyBay', station: 0 });
    const id = must(state, { type: 'buyDrone', station: 0 });
    expect(state.drones[id]!.battery).toBe(full);
    expect(state.drones[id]!.kind).toBeUndefined();
  });
});

describe('新开山城经营：路网、规则和夜市限飞区在状态里', () => {
  it('山城的地图表带着地面配送内容表，经营状态里有环路路网、建站和买车的规则，没有车库，没有车，派单方式按预计送达', () => {
    const table = groundForCity('mountain');
    expect(table).toBe(MOUNTAIN_MAP.ground);
    const state = createState({ mode: 'campaign', seed: 3, city: 'mountain' });
    const ground = state.ground!;
    expect(ground.network.nodes.length).toBe(MOUNTAIN_VALLEY_ROADS.nodes.length);
    expect(ground.network.nodes.length).toBe(12);
    expect(groundRulesOf(state)).toEqual(MOUNTAIN_GROUND_RULES);
    expect(ground.rules).not.toBe(MOUNTAIN_GROUND_RULES);
    expect(ground.stations).toEqual([]);
    expect(ground.vehicles).toEqual([]);
    expect(ground.mode).toBe('eta');
  });

  it('每天的夜市限飞：第 0、1、2 天的第 2500 到 2800 步里生效，时段之前和之后不生效', () => {
    const state = createState({ mode: 'campaign', seed: 3, city: 'mountain' });
    for (const day of [0, 1, 2, 5]) {
      const inside = restrictionAt(state, at(day, 2600));
      expect(inside).toEqual({ x0: 1150, y0: 800, x1: 1450, y1: 1040, start: at(day, 2500), end: at(day, 2800) });
      expect(restrictionAt(state, at(day, 2499))!.start).toBe(at(day, 2500));
      expect(restrictionAt(state, at(day, 2800))!.start).toBe(at(day + 1, 2500));
    }
    expect(MARKET_SHOPS.length).toBe(3);
    expect(MARKET_BUILDINGS.length).toBe(3);
  });
});

describe('新开山城经营：建车库、买车、买货运无人机', () => {
  it('建车库：谷地开通之后，环路的 8 个路口都能建，价格取内容表，最多 2 座，路口上能查到', () => {
    const state = valleyState();
    const before = campaignOf(state).money;
    expect(must(state, { type: 'buildGroundStation', node: 0 })).toBe(0);
    expect(must(state, { type: 'buildGroundStation', node: 5 })).toBe(1);
    expect(campaignOf(state).money).toBe(before - 2 * MOUNTAIN_GROUND_RULES.stationPrice);
    expect(groundStationCount(state.ground!)).toBe(2);
    expect(groundStationAt(state.ground!, 5)).toBe(1);
    expectRejected(state, { type: 'buildGroundStation', node: 3 }, 'groundStationLimit');
    expectRejected(state, { type: 'buildGroundStation', node: 8 }, 'unknownTarget');
    expectRejected(state, { type: 'buildGroundStation', node: 0 }, 'groundNodeTaken');
  });

  it('谷地没开通时建不了车库，价签没开放时也建不了', () => {
    const closed = quietState({ city: 'mountain', seed: 7 });
    withMoney(closed);
    expectRejected(closed, { type: 'buildGroundStation', node: 0 }, 'districtClosed');
    const locked = quietState({ city: 'mountain', seed: 7 }, false);
    withMoney(locked);
    campaignOf(locked).districts[VALLEY]!.open = true;
    expectRejected(locked, { type: 'buildGroundStation', node: 0 }, 'priceTagsLocked');
  });

  it('买车：按内容表的价格扣钱，一座站放 2 辆，第三辆被拒', () => {
    const state = valleyState();
    must(state, { type: 'buildGroundStation', node: 0 });
    const before = campaignOf(state).money;
    expect(must(state, { type: 'buyVehicle', station: 0 })).toBe(0);
    expect(must(state, { type: 'buyVehicle', station: 0 })).toBe(1);
    expect(campaignOf(state).money).toBe(before - 2 * MOUNTAIN_GROUND_RULES.vehiclePrice);
    expect(vehiclesOf(state.ground!, 0)).toBe(2);
    expect(state.ground!.vehicles.every((v) => v.capacity === MOUNTAIN_GROUND_RULES.vehicleCapacity && v.state === VehicleState.Idle)).toBe(true);
    expectRejected(state, { type: 'buyVehicle', station: 0 }, 'vehicleSlotsFull');
  });

  it('买货运无人机：站里要有两个空的停机位，货运无人机占 2 个，满电是普通无人机的 1.6 倍，载量取货运无人机的', () => {
    const state = valleyState();
    expectRejected(state, { type: 'buyCargoDrone', station: 0 }, 'fleetFull');
    must(state, { type: 'buyBay', station: 0 });
    expectRejected(state, { type: 'buyCargoDrone', station: 0 }, 'fleetFull');
    must(state, { type: 'buyBay', station: 0 });
    const id = must(state, { type: 'buyCargoDrone', station: 0 });
    const cargo = state.drones[id]!;
    expect(cargo.kind).toBe('cargo');
    expect(cargo.battery).toBe(RANGE * MOUNTAIN_RANGE_FACTOR * CARGO_V1.rangeFactor);
    expect(droneBatteryCapacity(state, cargo)).toBe(cargo.battery);
    expect(droneCapacity(state, cargo)).toBe(CARGO_V1.capacity);
    expect(droneCapacity(state, state.drones[0]!)).toBe(state.capacity);
    expect(state.stations[0]!.occupied).toBe(2 + CARGO_V1.bayUnits);
  });

  it('原城和水乡买不了货运无人机，建不了车库', () => {
    for (const city of [undefined, 'waterTown'] as const) {
      const state = quietState(city === undefined ? { seed: 7 } : { seed: 7, city });
      withMoney(state);
      expectRejected(state, { type: 'buyCargoDrone', station: 0 }, 'cargoUnavailable');
      expectRejected(state, { type: 'buildGroundStation', node: 0 }, 'unknownTarget');
    }
  });
});

describe('山城的夜市限飞：限飞时段里夜市里的订单只有车送得进去', () => {
  it.each([0, 1, 2])('第 %i 天：没有车时夜市里的订单等解禁，有车时马上派给车', (day) => {
    const noCar = valleyState();
    const withCar = withVehicle();
    runTo(noCar, at(day, 2510));
    runTo(withCar, at(day, 2510));
    const a = marketOrder(noCar);
    const b = marketOrder(withCar);
    runTo(noCar, at(day, 2570));
    runTo(withCar, at(day, 2570));
    expect(a.status).toBe(OrderStatus.Pending);
    expect(orderReason(noCar, a.id)).toBe('waitingForLift');
    expect(b.status).not.toBe(OrderStatus.Pending);
    expect(b.vehicle).toBe(0);
    expect(orderReason(withCar, b.id)).toBe('ground');
  });

  it('夜市外面的订单限飞时照常给无人机：飞得到，续航按 0.6 算也够', () => {
    const state = valleyState();
    runTo(state, at(0, 2510));
    const order = addOrder(state, { merchant: OUTSIDE_SHOP, building: OUTSIDE_BUILDING, portion: 1, prepSteps: 0 });
    runTo(state, at(0, 3400));
    expect(order.status).toBe(OrderStatus.Delivered);
    expect(order.vehicle).toBeUndefined();
  });

  it('没有车的夜市订单由无人机送完：取餐和送达都在限飞结束之后，不是车送的', () => {
    const state = valleyState();
    runTo(state, at(0, 2510));
    const order = marketOrder(state);
    runTo(state, at(0, 3500));
    expect(order.status).toBe(OrderStatus.Delivered);
    expect(order.vehicle).toBeUndefined();
    expect(order.tDeliver).toBeGreaterThanOrEqual(at(0, 2800));
  });
});

describe('读档之后山城的机制都还在', () => {
  it('新档存档读档：续航系数、货运无人机开放、限飞区、路网和规则原样回来，哈希相同', () => {
    const state = createState({ mode: 'campaign', seed: 11, city: 'mountain' });
    const restored = resume(state);
    expect(restored).toEqual(state);
    expect(hashState(restored)).toBe(hashState(state));
    expect(restored.config.rangeFactor).toBe(MOUNTAIN_RANGE_FACTOR);
    expect(restored.config.cargo).toBe(true);
    expect(restored.config.dailyRestriction).toEqual(MOUNTAIN_NIGHT_MARKET_AIRSPACE);
    expect(restored.ground!.network.nodes.length).toBe(12);
    expect(restored.ground!.rules).toEqual(MOUNTAIN_GROUND_RULES);
    expect(restored.drones.map((d) => d.battery)).toEqual([4200, 4200]);
  });

  it('有车库、车和货运无人机的存档，在夜市限飞里读档：车继续送，之后逐步一致，读档之后还能建站买车买货运无人机', () => {
    const make = (): SimState => {
      const state = withVehicle();
      must(state, { type: 'buyBay', station: 0 });
      must(state, { type: 'buyBay', station: 0 });
      must(state, { type: 'buyCargoDrone', station: 0 });
      runTo(state, at(1, 2510));
      marketOrder(state);
      return state;
    };
    const original = make();
    runTo(original, at(1, 2570));
    expect(original.ground!.vehicles[0]!.state).not.toBe(VehicleState.Idle);
    const restored = resume(original);
    expect(restored).toEqual(original);
    expect(restored.drones[2]!.kind).toBe('cargo');
    expect(restored.drones[2]!.battery).toBeCloseTo(RANGE * MOUNTAIN_RANGE_FACTOR * CARGO_V1.rangeFactor, 9);
    expect(restored.config.rangeFactor).toBe(MOUNTAIN_RANGE_FACTOR);
    expect(restored.config.dailyRestriction).toEqual(MOUNTAIN_NIGHT_MARKET_AIRSPACE);
    for (let i = 0; i < 400; i++) {
      step(original);
      step(restored);
      expect(hashState(restored), `step ${original.step}`).toBe(hashState(original));
    }
    expect(original.orders[0]!.status).toBe(OrderStatus.Delivered);
    expect(original.orders[0]!.vehicle).toBe(0);
    expect(must(restored, { type: 'buyVehicle', station: 0 })).toBe(must(original, { type: 'buyVehicle', station: 0 }));
    expect(must(restored, { type: 'buildGroundStation', node: 4 })).toBe(must(original, { type: 'buildGroundStation', node: 4 }));
    expect(hashState(restored)).toBe(hashState(original));
  });
});

describe('山城的地图和续航：整局状态与哈希', () => {
  it('同一局重复开，状态哈希相同；换种子不同；与同种子的原城、水乡不同', () => {
    const a = createState({ mode: 'campaign', seed: 9, city: 'mountain' });
    const b = createState({ mode: 'campaign', seed: 9, city: 'mountain' });
    expect(hashState(a)).toBe(hashState(b));
    expect(hashState(a)).not.toBe(hashState(createState({ mode: 'campaign', seed: 10, city: 'mountain' })));
    expect(hashState(a)).not.toBe(hashState(createState({ mode: 'campaign', seed: 9 })));
    expect(hashState(a)).not.toBe(hashState(createState({ mode: 'campaign', seed: 9, city: 'waterTown' })));
  });

  it('续航系数进状态哈希：去掉它之后哈希不同', () => {
    const plain = createState({ mode: 'campaign', seed: 9, city: 'mountain', rangeFactor: 1, cargo: false });
    expect(hashState(plain)).not.toBe(hashState(createState({ mode: 'campaign', seed: 9, city: 'mountain' })));
  });
});
