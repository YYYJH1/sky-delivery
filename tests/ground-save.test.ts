// 车在路上时存档读档：回到原来的路段和位置，之后与不存档时逐步一致，订单的承运、费用和结算只算一次。
import { describe, expect, it } from 'vitest';
import { OrderStatus, VehicleState, attachGround, hashState, step, vehiclePoint } from '../src/core/index.ts';
import type { FlightRestriction, SimState } from '../src/core/index.ts';
import { SAVE_VERSION, parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, quietState } from './campaign-helpers.ts';
import { RECT, groundState, orderOn, run, runTo } from './ground-helpers.ts';
import { WALL } from './save-helpers.ts';

/** 存档再读档。 */
function resume(state: SimState): SimState {
  const saved = serializeSave(state, WALL);
  if (!saved.ok) throw new Error(`save failed: ${saved.reason.message}`);
  const parsed = parseSave(saved.text);
  if (!parsed.ok) throw new Error(`load failed: ${parsed.reason.message}`);
  return parsed.state;
}

/** 两张订单合着送的车，只有车一个承运。 */
function pooled(): SimState {
  const state = groundState();
  orderOn(state, { building: 0 });
  orderOn(state, { building: 1 });
  return state;
}

/** 从第 from 步起，两个状态再走 steps 步，每一步的哈希必须相同。 */
function expectSameFuture(a: SimState, b: SimState, steps: number): void {
  for (let i = 0; i < steps; i++) {
    step(a);
    step(b);
    expect(hashState(a), `step ${a.step}`).toBe(hashState(b));
  }
  expect(b).toEqual(a);
}

describe('车在路上时存档读档', () => {
  // 覆盖：路上、等出餐、取餐、送达、回站、合单的各个阶段，路段中间和节点上
  const MOMENTS = [1, 2, 31, 59, 60, 61, 71, 72, 73, 100, 111, 112, 120, 135, 136, 137, 170, 207, 208, 209, 260, 300];

  it.each(MOMENTS)('第 %i 步存档读档：车的位置、路线和订单原样回来，之后逐步一致', (moment) => {
    const original = pooled();
    runTo(original, moment);
    const restored = resume(original);
    expect(restored).toEqual(original);
    expect(hashState(restored)).toBe(hashState(original));
    const a = original.ground!.vehicles[0]!;
    const b = restored.ground!.vehicles[0]!;
    expect({ at: b.at, offset: b.offset, path: b.path, state: b.state, route: b.route, onboard: b.onboard, tEnd: b.tEnd })
      .toEqual({ at: a.at, offset: a.offset, path: a.path, state: a.state, route: a.route, onboard: a.onboard, tEnd: a.tEnd });
    expect(vehiclePoint(restored.ground!.network, b)).toEqual(vehiclePoint(original.ground!.network, a));
    expectSameFuture(original, restored, Math.max(100, 300 - moment));
    expect(original.orders.every((order) => order.status === OrderStatus.Delivered)).toBe(true);
  });

  it('路段中间的位置精确恢复：走了 31 步，在第一段路上 170.5 处', () => {
    const state = pooled();
    runTo(state, 31);
    const restored = resume(state);
    const vehicle = restored.ground!.vehicles[0]!;
    expect(vehicle).toMatchObject({ state: VehicleState.ToShop, at: 0, offset: 170.5, path: [1] });
    expect(vehiclePoint(restored.ground!.network, vehicle)).toEqual({ x: 170.5, y: 0 });
  });

  it('连着存档读档很多次，也与不存档时逐步一致', () => {
    const plain = pooled();
    let hopped = pooled();
    for (let i = 0; i < 300; i++) {
      step(plain);
      step(hopped);
      if (i % 7 === 0) hopped = resume(hopped);
      expect(hashState(hopped)).toBe(hashState(plain));
    }
    expect(hopped).toEqual(plain);
  });

  it('限飞期间车和无人机同时在途：读档之后车照常走、无人机照常绕飞', () => {
    const plaza: FlightRestriction = { x0: 280, y0: 170, x1: 380, y1: 270, start: 100, end: 700 };
    const make = (): SimState => {
      const state = groundState({ drone: 'near', restriction: plaza, pool: 'single' });
      Object.assign(state.world.merchants[1]!, { x: 150, y: 220 });
      Object.assign(state.world.buildings[1]!, { x: 500, y: 220 });
      runTo(state, 100);
      orderOn(state, { merchant: 0, building: 0 });
      orderOn(state, { merchant: 1, building: 1 });
      return state;
    };
    for (const moment of [105, 130, 160, 190, 230, 300]) {
      const original = make();
      runTo(original, moment);
      expect(original.config.flightRestriction).toEqual(plaza);
      const restored = resume(original);
      expect(restored).toEqual(original);
      expectSameFuture(original, restored, 200);
      expect(original.orders.every((order) => order.status === OrderStatus.Delivered)).toBe(true);
    }
  });
});

describe('订单的承运、费用和结算只算一次', () => {
  /** 经营模式的状态，无人机没有电，只有车能接单。 */
  function campaign(): SimState {
    const state = quietState();
    for (const drone of state.drones) drone.battery = 0;
    attachGround(state, { network: RECT, stations: [0], vehicles: [{ station: 0 }] });
    return state;
  }

  it('车在路上、送达前后读档：进账、送达总数和日收入只加一次', () => {
    const reference = campaign();
    const order = orderOn(reference, { building: 0 });
    runTo(reference, 130);
    expect(order).toMatchObject({ status: OrderStatus.Delivered, tDeliver: 124, vehicle: 0, drone: -1 });
    const earned = order.rev;
    expect(earned).toBeGreaterThan(0);
    const moneyAtStart = campaignOf(campaign()).money;
    expect(campaignOf(reference).money).toBeCloseTo(moneyAtStart + earned, 9);
    expect(campaignOf(reference).delivered).toBe(1);

    for (const moment of [1, 59, 72, 100, 123, 124, 125, 130, 200]) {
      const original = campaign();
      orderOn(original, { building: 0 });
      runTo(original, moment);
      const restored = resume(original);
      const before = { money: campaignOf(restored).money, delivered: campaignOf(restored).delivered };
      expect(before).toEqual({ money: campaignOf(original).money, delivered: campaignOf(original).delivered });
      expect(restored.orders[0]!.vehicle).toBe(0);
      expectSameFuture(original, restored, 400 - moment);
      for (const state of [original, restored]) {
        expect(campaignOf(state).delivered).toBe(1);
        expect(campaignOf(state).money).toBeCloseTo(moneyAtStart + earned, 9);
        expect(campaignOf(state).income[0]).toBeCloseTo(earned, 9);
        expect(state.orders[0]!.rev).toBe(earned);
        expect(state.orders[0]!.tDeliver).toBe(124);
      }
    }
  });
});

describe('存档格式', () => {
  it('没有车的状态存档里没有地面配送的字段，订单里也没有 vehicle，读回时不经过迁移', () => {
    const state = groundState({ drone: 'near' });
    delete state.ground;
    orderOn(state);
    run(state, 150);
    const saved = serializeSave(state, WALL);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.text).not.toContain('"ground"');
    expect(saved.text).not.toContain('"vehicle"');
    expect(JSON.parse(saved.text)).toMatchObject({ version: SAVE_VERSION });
    const parsed = parseSave(saved.text);
    expect(parsed.ok && parsed.state.ground).toBeUndefined();
    expect(parsed.ok && parsed.migratedFrom).toBeNull();
  });

  it('有车的状态存档带 ground 和订单的 vehicle，格式版本照旧，读回来逐字段相同', () => {
    const state = pooled();
    run(state, 150);
    const saved = serializeSave(state, WALL);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const data = JSON.parse(saved.text) as { version: number; state: { ground: { vehicles: unknown[] }; orders: { vehicle?: number }[] } };
    expect(data.version).toBe(SAVE_VERSION);
    expect(data.state.ground.vehicles).toHaveLength(1);
    expect(data.state.orders.map((order) => order.vehicle)).toEqual([0, 0]);
    const parsed = parseSave(saved.text);
    expect(parsed.ok && parsed.state).toEqual(state);
  });

  it('地面配送加在状态上之前的存档照常读：读进来没有车，哈希与原来相同', () => {
    const state = groundState({ drone: 'near' });
    delete state.ground;
    orderOn(state);
    run(state, 100);
    const hash = hashState(state);
    const saved = serializeSave(state, WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    const parsed = parseSave(saved.text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(hashState(parsed.state)).toBe(hash);
    expect('ground' in parsed.state).toBe(false);
  });
});

describe('存档校验：坏的地面配送数据被拒绝，不等车动起来才出错', () => {
  type Json = Record<string, any>;

  /** 取一份走了 30 步的存档（车在第一段路上），改坏之后的文本。 */
  function broken(mutate: (state: Json) => void, moment = 30): string {
    const state = pooled();
    runTo(state, moment);
    const saved = serializeSave(state, WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    const data = JSON.parse(saved.text) as Json;
    mutate(data.state);
    return JSON.stringify(data);
  }

  const CASES: [string, (state: Json) => void, number?][] = [
    ['路径上的两个节点之间没有路', (state) => (state.ground.vehicles[0].path = [2])],
    ['路径上的节点不存在', (state) => (state.ground.vehicles[0].path = [99])],
    ['车所在的节点不存在', (state) => (state.ground.vehicles[0].at = 99)],
    ['车归属的地面站不存在', (state) => (state.ground.vehicles[0].home = 5)],
    ['车的编号与位置不符', (state) => (state.ground.vehicles[0].id = 3)],
    ['车的状态不认识', (state) => (state.ground.vehicles[0].state = 42)],
    ['车的载量不是正数', (state) => (state.ground.vehicles[0].capacity = 0)],
    ['在路段上已经走过的距离超过路段长度', (state) => (state.ground.vehicles[0].offset = 1e9)],
    ['在路段上已经走过的距离是负数', (state) => (state.ground.vehicles[0].offset = -1)],
    ['车在路上却没有前方的路', (state) => (state.ground.vehicles[0].path = [])],
    ['空着的车有路线', (state) => {
      Object.assign(state.ground.vehicles[0], { state: 0, path: [], offset: 0 });
    }],
    ['路线上的点不是取餐或送达', (state) => (state.ground.vehicles[0].route[0].kind = 5)],
    ['派单方式不认识', (state) => (state.ground.mode = 'nearest')],
    ['路段连着不存在的节点', (state) => (state.ground.network.edges[0].b = 99)],
    ['路段两端的次序反了', (state) => Object.assign(state.ground.network.edges[0], { a: 1, b: 0 })],
    ['路网没有节点', (state) => (state.ground.network.nodes = [])],
    ['同一家店挨着两个节点', (state) => {
      state.ground.network.nodes[0].shops = [0];
    }],
    ['地面站不在路网上', (state) => (state.ground.stations[0].node = 9)],
    ['没有路网', (state) => delete state.ground.network],
    ['订单的承运车编号是负数', (state) => (state.orders[0].vehicle = -1)],
    ['订单的承运车编号不是数', (state) => (state.orders[0].vehicle = 'a')],
  ];

  it.each(CASES)('%s', (_name, mutate, moment) => {
    const result = parseSave(broken(mutate, moment ?? 30));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason.code).toBe('schema');
  });

  it('没有改坏的存档能读', () => {
    expect(parseSave(broken(() => undefined)).ok).toBe(true);
  });

  it('内存里的状态是坏的，也不会写出一份读不回来的存档', () => {
    const state = pooled();
    runTo(state, 30);
    state.ground!.vehicles[0]!.path = [2];
    const saved = serializeSave(state, WALL);
    expect(saved.ok).toBe(false);
  });
});
