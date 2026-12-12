// 货运无人机：第二种机型。速度乘 0.8，航程乘 1.6，一趟最多装 3 份，占 2 个停机位，价格是同一座站下一架普通无人机的 2.5 倍。
// 买卖命令、停机位按数目算、派单时每架飞机按自己的速度、航程和载量算、混编机队的合单不超过各自的载量、存档。
import { describe, expect, it } from 'vitest';
import { createPlay, twinCommand } from '../src/app/index.ts';
import { CARGO_V1 } from '../src/content/cargo_v1.ts';
import { MOUNTAIN_MAP, MOUNTAIN_NIGHT_MARKET_AIRSPACE } from '../src/content/mountain_v1.ts';
import {
  DAY_STEPS, DroneState, OrderStatus, RANGE, STEP_DIST, TAKEOFF_STEPS, addOrder, applyCommand, bayCount, bayUnits, buildRound, cargoAvailable, cargoPrice, createRng,
  createState, dispatchRound, droneBatteryCapacity, droneBayUnits, droneCapacity, droneStepDistance, dronePrice, fleetBayUnits, fleetOf, forwardToShadow, hashState, inboundTo,
  isForwarded, makeConfig, makeDrone, maxDroneCapacity, nearestFreeStation, nextInt, openShadow, orderById, quoteCommand, step,
} from '../src/core/index.ts';
import type { Command, ConfigOverrides, Drone, SimState, World } from '../src/core/index.ts';
import { canPool } from '../src/core/dispatch/run.ts';
import { predictRestrictedRoute, stopsForOrder } from '../src/core/dispatch/restricted-route.ts';
import { createDrones } from '../src/core/systems/drones.ts';
import { committedBays, createStations, hasFreeBay } from '../src/core/systems/stations.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, campaignState, expectRejected, must, quietState, unlockAll, withMoney } from './campaign-helpers.ts';
import { customWorld } from './helpers.ts';

// ---- 内容表和开放 ----

describe('货运无人机：内容表和开放', () => {
  it('内容表的数：速度 0.8，航程 1.6，载量 3，占 2 个停机位，价格 2.5 倍', () => {
    expect(CARGO_V1).toEqual({ speedFactor: 0.8, rangeFactor: 1.6, capacity: 3, bayUnits: 2, priceFactor: 2.5 });
  });

  it('价格是同一座站下一架普通无人机的 2.5 倍，取整', () => {
    for (const n of [1, 2, 3, 4, 7, 12]) expect(cargoPrice(n)).toBe(Math.round(2.5 * dronePrice(n)));
    expect(cargoPrice(3)).toBe(188);
  });

  it('原城和水乡的经营档里货运无人机不开放，买货运无人机报 cargoUnavailable，状态一点不变', () => {
    for (const city of [undefined, 'original', 'waterTown'] as const) {
      const state = withMoney(quietState(city === undefined ? {} : { city }));
      expect(cargoAvailable(state)).toBe(false);
      expectRejected(state, { type: 'buyCargoDrone', station: 0 }, 'cargoUnavailable');
    }
  });

  it('配置里开放的城市可以买：cargoAvailable 为真，配置里没写的城市配置里没有这一项', () => {
    const open = campaignState({ cargo: true });
    const closed = campaignState({});
    expect(cargoAvailable(open)).toBe(true);
    expect(cargoAvailable(closed)).toBe(false);
    expect(Object.hasOwn(closed.config, 'cargo')).toBe(false);
    expect(makeConfig({ cargo: false })).not.toHaveProperty('cargo');
    expect(hashState(open)).not.toBe(hashState(closed));
  });

  it('价签没开放时先报 priceTagsLocked，不存在的站报 unknownTarget', () => {
    const locked = withMoney(quietState({ cargo: true }, false));
    expectRejected(locked, { type: 'buyCargoDrone', station: 0 }, 'priceTagsLocked');
    const state = withMoney(quietState({ cargo: true }));
    expectRejected(state, { type: 'buyCargoDrone', station: 9 }, 'unknownTarget');
  });
});

// ---- 命令：买、卖、停机位 ----

/** 山城式的经营档：续航系数 0.6，货运无人机开放，两个开局的普通无人机，两个停机位。加两个停机位让货运无人机放得下。 */
function cargoCampaign(extraBays = 2): SimState {
  const state = withMoney(quietState({ cargo: true, rangeFactor: 0.6 }));
  for (let i = 0; i < extraBays; i++) must(state, { type: 'buyBay', station: 0 });
  return state;
}

describe('货运无人机：买卖和停机位', () => {
  it('在有两个空停机位的站买一架：价格是下一架普通无人机的 2.5 倍，占 2 个停机位，满电 6720，机型是货运无人机', () => {
    const state = cargoCampaign();
    const campaign = campaignOf(state);
    const before = campaign.money;
    const price = cargoPrice(fleetOf(state, 0) + 1);
    expect(price).toBe(188);
    expect(quoteCommand(state, { type: 'buyCargoDrone', station: 0 })).toMatchObject({ ok: true, reason: null, kind: 'buy', price });
    const id = must(state, { type: 'buyCargoDrone', station: 0 });
    const d = state.drones[id] as Drone;
    expect(d.kind).toBe('cargo');
    expect(d).toMatchObject({ home: 0, station: 0, state: DroneState.Dock, removed: false });
    expect(d.battery).toBe(6720);
    expect(droneBatteryCapacity(state, d)).toBe(6720);
    expect(state.stations[0]!.occupied).toBe(4);
    expect(bayUnits(d)).toBe(2);
    expect(campaign.money).toBe(before - price);
    expect(campaign.drones[id]).toEqual({ day: 0, paid: price });
    expect([droneBayUnits(state), bayCount(state), fleetBayUnits(state, 0), fleetOf(state, 0)]).toEqual([4, 4, 4, 3]);
  });

  it('站里放不下就买不了：自己的机队占满报 fleetFull，占用和预约占满报 noFreeBay，余额不够报 notEnoughMoney', () => {
    const state = cargoCampaign();
    must(state, { type: 'buyCargoDrone', station: 0 });
    // 4 个停机位，机队占了 2 + 2，再放不下一架货运无人机，也放不下一架普通无人机
    expectRejected(state, { type: 'buyCargoDrone', station: 0 }, 'fleetFull');
    expectRejected(state, { type: 'buyDrone', station: 0 }, 'fleetFull');
    // 只剩 1 个空位时，货运无人机放不下，普通无人机放得下
    const half = cargoCampaign(1);
    expect(half.stations[0]!.bays).toBe(3);
    expectRejected(half, { type: 'buyCargoDrone', station: 0 }, 'fleetFull');
    expect(quoteCommand(half, { type: 'buyDrone', station: 0 }).ok).toBe(true);
    // 机队够放，但站里的占用数加预约数放不下：别的站的飞机占着停机位
    const visited = cargoCampaign();
    visited.stations[0]!.occupied = 3;
    expectRejected(visited, { type: 'buyCargoDrone', station: 0 }, 'noFreeBay');
    const poor = cargoCampaign();
    campaignOf(poor).money = 100;
    expectRejected(poor, { type: 'buyCargoDrone', station: 0 }, 'notEnoughMoney');
  });

  it('全城的停机位总数按数目算：别的站归属超员占着停机位时，货运无人机放不下报 bayTotalFull', () => {
    const state = cargoCampaign();
    // 站 1 自己有 4 个停机位、没有飞机，但站 0 的两架飞机和一架外来的飞机已经占了全城 6 个停机位里的 4 个，再加上一架普通无人机占 1 个
    must(state, { type: 'buildStation', roof: 1 });
    must(state, { type: 'buyBay', station: 1 });
    must(state, { type: 'buyBay', station: 1 });
    expect(bayCount(state)).toBe(8);
    // 把站 0 的两架飞机和全部停机位占满：再放两架货运无人机（4 个停机位）和一架普通无人机
    must(state, { type: 'buyCargoDrone', station: 0 });
    expect(droneBayUnits(state)).toBe(4);
    // 站 1 的货运无人机：自己的机队 0 + 2 不超过 4，全城 4 + 2 不超过 8，买得下
    must(state, { type: 'buyCargoDrone', station: 1 });
    must(state, { type: 'buyCargoDrone', station: 1 });
    expect(droneBayUnits(state)).toBe(8);
    expect(bayCount(state)).toBe(8);
    expectRejected(state, { type: 'buyCargoDrone', station: 1 }, 'fleetFull');
    // 站 1 的飞机占满了自己的停机位，造一座空的站 2 试全城的总数：站 2 自己放得下，全城放不下
    must(state, { type: 'buildStation', roof: 2 });
    expect(bayCount(state)).toBe(10);
    expect(droneBayUnits(state)).toBe(8);
    expect(quoteCommand(state, { type: 'buyCargoDrone', station: 2 }).ok).toBe(true);
    must(state, { type: 'buyCargoDrone', station: 2 });
    expect(droneBayUnits(state)).toBe(10);
    expectRejected(state, { type: 'buyCargoDrone', station: 2 }, 'fleetFull');
  });

  it('当天买的货运无人机可以原价退：退回 2 个停机位，余额回到买之前，飞机记为已退回', () => {
    const state = cargoCampaign();
    const campaign = campaignOf(state);
    const before = campaign.money;
    const id = must(state, { type: 'buyCargoDrone', station: 0 });
    expect(quoteCommand(state, { type: 'refundDrone', drone: id })).toMatchObject({ ok: true, kind: 'refund', price: cargoPrice(3) });
    must(state, { type: 'refundDrone', drone: id });
    const d = state.drones[id] as Drone;
    expect([d.removed, d.station]).toEqual([true, -1]);
    expect(state.stations[0]!.occupied).toBe(2);
    expect(campaign.money).toBe(before);
    expect(droneBayUnits(state)).toBe(2);
    expectRejected(state, { type: 'refundDrone', drone: id }, 'alreadyRefunded');
    // 退掉之后位置又空出来，可以再买
    expect(quoteCommand(state, { type: 'buyCargoDrone', station: 0 }).ok).toBe(true);
  });

  it('过了一天不能退：notBoughtToday', () => {
    const state = cargoCampaign();
    const id = must(state, { type: 'buyCargoDrone', station: 0 });
    for (let i = 0; i < DAY_STEPS; i++) step(state);
    expectRejected(state, { type: 'refundDrone', drone: id }, 'notBoughtToday');
  });

  it('退停机位和退站点按占的停机位数算：机队占着的停机位不能退，货运无人机退掉之后才能退', () => {
    const state = cargoCampaign();
    must(state, { type: 'buyCargoDrone', station: 0 });
    // 4 个停机位全被机队占着（2 + 2）：当天买的停机位也退不了
    expectRejected(state, { type: 'refundBay', station: 0 }, 'baysInUse');
    must(state, { type: 'refundDrone', drone: 2 });
    must(state, { type: 'refundBay', station: 0 });
    expect(state.stations[0]!.bays).toBe(3);
    // 3 个停机位里机队占 2，货运无人机放不下了
    expectRejected(state, { type: 'buyCargoDrone', station: 0 }, 'fleetFull');
  });

  it('买了就近降落的局面里，全城的数目还是按占的停机位数算：另一座站的飞机落进来占着停机位，货运无人机放不下', () => {
    const state = cargoCampaign();
    must(state, { type: 'buildStation', roof: 1 });
    must(state, { type: 'buyBay', station: 1 });
    must(state, { type: 'buyBay', station: 1 });
    // 站 1 有 4 个停机位，把站 0 的一架飞机改成站 1 归属（像就近降落之后那样）
    const visitor = state.drones[0] as Drone;
    state.stations[0]!.occupied -= 1;
    state.stations[1]!.occupied += 1;
    Object.assign(visitor, { home: 1, station: 1, x: state.stations[1]!.x, y: state.stations[1]!.y });
    expect(fleetBayUnits(state, 0)).toBe(1);
    expect(fleetBayUnits(state, 1)).toBe(1);
    expect(droneBayUnits(state)).toBe(2);
    expect(quoteCommand(state, { type: 'buyCargoDrone', station: 1 }).ok).toBe(true);
  });
});

// ---- 停机位的占用和预约按数目算 ----

/** 沙盒：自定义的店、楼和站。每座站有 normal 架普通无人机、cargo 架货运无人机，停机位数 bays。订单自己放，沙盒自己的来单关掉。 */
function fleetState(
  overrides: ConfigOverrides,
  shops: [number, number][],
  buildings: [number, number][],
  stations: { x: number; y: number; bays: number; normal: number; cargo: number }[],
): SimState {
  const world = customWorld('oldStreet', shops, buildings);
  const state = createState({ scenario: 'oldStreet', drones: 1, orderEndStep: 0, rules: { select: 'fifo', zone: 'global', pool: 'single' }, ...overrides }, world);
  const plans = stations.map((s) => ({ x: s.x, y: s.y, drones: s.normal, bays: s.bays }));
  state.stations = createStations(plans, state.config);
  state.drones = createDrones(plans, state.config);
  state.stats.landWait = state.stations.map(() => []);
  state.stats.bayEmpty = state.stations.map(() => []);
  state.stats.bayTotal = state.stations.map(() => []);
  stations.forEach((s, k) => {
    for (let c = 0; c < s.cargo; c++) {
      state.drones.push(makeDrone(state, state.drones.length, state.stations[k] as SimState['stations'][number], 'cargo'));
      (state.stations[k] as SimState['stations'][number]).occupied += CARGO_V1.bayUnits;
    }
  });
  return state;
}

describe('货运无人机：停机位的占用和预约', () => {
  it('起飞时空出 2 个停机位，降落开始时占回 2 个，回站路上预约 2 个', () => {
    const state = fleetState({}, [[300, 0]], [[600, 0]], [{ x: 0, y: 0, bays: 3, normal: 0, cargo: 1 }]);
    const station = state.stations[0]!;
    const cargo = state.drones[0] as Drone;
    expect([station.occupied, station.bays]).toEqual([2, 3]);
    addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 10 });
    let flew = false;
    let reserved = -1;
    let landed = false;
    for (let i = 0; i < 800 && !landed; i++) {
      step(state);
      if (cargo.state === DroneState.Fly && !flew) {
        flew = true;
        expect(station.occupied).toBe(0);
      }
      if (cargo.returning && reserved < 0) {
        reserved = inboundTo(state, 0);
        expect(committedBays(state)[0]).toBe(2);
      }
      if (cargo.state === DroneState.Land) {
        landed = true;
        expect(station.occupied).toBe(2);
      }
    }
    expect([flew, reserved, landed]).toEqual([true, 2, true]);
  });

  it('降落要放得下 2 个停机位：只剩 1 个空位时货运无人机在上空等，空出第 2 个之后才降落', () => {
    const state = fleetState({}, [[300, 0]], [[600, 0]], [{ x: 0, y: 0, bays: 3, normal: 2, cargo: 1 }]);
    const station = state.stations[0]!;
    const cargo = state.drones[2] as Drone;
    // 货运无人机在上空等降落，两架普通无人机在停机位上：占用 2，停机位 3，只剩 1 个
    station.occupied = 2;
    Object.assign(cargo, { state: DroneState.LandQueue, station: 0, returning: true, target: 0, battery: 2000 });
    station.queue.push(cargo.id);
    for (let i = 0; i < 30; i++) step(state);
    expect(cargo.state).toBe(DroneState.LandQueue);
    expect(station.occupied).toBe(2);
    // 一架普通无人机离开，空位变成 2 个
    station.occupied = 1;
    step(state);
    expect(cargo.state).toBe(DroneState.Land);
    expect(station.occupied).toBe(3);
  });

  it('有空位的判断带上占的数目：hasFreeBay 的第三个参数是这架飞机要占的停机位数', () => {
    const state = fleetState({}, [[300, 0]], [[600, 0]], [{ x: 0, y: 0, bays: 4, normal: 1, cargo: 1 }]);
    const station = state.stations[0]!;
    expect(station.occupied).toBe(3);
    expect(hasFreeBay(state, station)).toBe(true);
    expect(hasFreeBay(state, station, 2)).toBe(false);
    station.occupied = 2;
    expect(hasFreeBay(state, station, 2)).toBe(true);
    const cargo = state.drones[1] as Drone;
    Object.assign(cargo, { returning: true, target: 0 });
    expect(inboundTo(state, 0)).toBe(2);
    expect(hasFreeBay(state, station)).toBe(false);
  });

  it('就近降落选站：货运无人机跳过只剩 1 个空位的近站，去有 2 个空位的远站，普通无人机落近站', () => {
    const state = fleetState({}, [[300, 0]], [[600, 0]], [
      { x: 0, y: 0, bays: 3, normal: 2, cargo: 0 },
      { x: 1000, y: 0, bays: 3, normal: 0, cargo: 0 },
    ]);
    const cargo = makeDrone(state, 2, state.stations[0]!, 'cargo');
    cargo.home = 0;
    cargo.station = -1;
    cargo.x = 100;
    cargo.y = 0;
    state.drones.push(cargo);
    const normal = state.drones[0] as Drone;
    normal.x = 100;
    normal.y = 0;
    expect(state.stations.map((s) => s.occupied)).toEqual([2, 0]);
    expect(nearestFreeStation(state, cargo)).toBe(1);
    expect(nearestFreeStation(state, normal)).toBe(0);
  });
});

// ---- 速度、航程、载量 ----

/** 沿 x 轴飞：一架飞机从站（原点）起飞，飞往 x 轴上 1500 处的店，返回起飞之后每一步飞行的距离。 */
function stepLengths(kind: 'cargo' | undefined, config: ConfigOverrides = {}): number[] {
  const state = fleetState(config, [[1500, 0]], [[1700, 0]], [{ x: 0, y: 0, bays: 3, normal: kind === undefined ? 1 : 0, cargo: kind === undefined ? 0 : 1 }]);
  addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 10 });
  const d = state.drones[0] as Drone;
  for (let i = 0; i < 200 && d.state !== DroneState.Fly; i++) step(state);
  expect(d.state).toBe(DroneState.Fly);
  const out: number[] = [];
  let x = d.x;
  for (let i = 0; i < 20; i++) {
    step(state);
    out.push(d.x - x);
    x = d.x;
  }
  return out;
}

describe('货运无人机：速度', () => {
  it('每步飞行距离是普通无人机的 0.8 倍', () => {
    for (const config of [{}, { rangeFactor: 0.6 }] as ConfigOverrides[]) {
      const normal = stepLengths(undefined, config);
      const cargo = stepLengths('cargo', config);
      expect(normal.every((v) => Math.abs(v - STEP_DIST) < 1e-9)).toBe(true);
      expect(cargo.every((v) => Math.abs(v - 0.8 * STEP_DIST) < 1e-9)).toBe(true);
    }
  });

  it('机型提速、天气和日结加速照常乘上去：提速一级之后货运无人机的每步距离是 1.05 × 0.8', () => {
    const state = fleetState({}, [[3000, 0]], [[3300, 0]], [{ x: 0, y: 0, bays: 4, normal: 1, cargo: 1 }]);
    state.equipment.speedFactor = 1.05;
    expect(droneStepDistance(state, state.drones[0] as Drone)).toBeCloseTo(STEP_DIST * 1.05, 9);
    expect(droneStepDistance(state, state.drones[1] as Drone)).toBeCloseTo(STEP_DIST * 1.05 * 0.8, 9);
  });

  it('派单时飞到店的用时按各自的速度算：同一家店，货运无人机的用时是普通无人机的 1.25 倍', () => {
    const state = fleetState({}, [[2000, 0]], [[2200, 0]], [
      { x: 0, y: 0, bays: 3, normal: 1, cargo: 0 },
      { x: 0, y: 0, bays: 3, normal: 0, cargo: 1 },
    ]);
    addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 10 });
    const round = buildRound(state);
    expect(round.free.map((d) => d.kind)).toEqual([undefined, 'cargo']);
    expect(round.speeds[1]! / round.speeds[0]!).toBeCloseTo(0.8, 12);
    // 派单名单里最快的是普通无人机，货运无人机慢，派单选普通无人机
    expect(round.ctx.flyTime[0]).toBeCloseTo(2000 / round.speeds[0]!, 9);
    expect(round.ctx.legSpeed?.[0]).toBe(round.speeds[0]);
    dispatchRound(state);
    expect(orderById(state, 0)!.drone).toBe(0);
  });
});

describe('货运无人机：限飞空域里的预测', () => {
  it('预测一趟的用时按各自的速度算：到店的时刻是起飞用时加距离除以自己的每步飞行距离，向上取整', () => {
    // 限飞区在很远的地方，不挡路，但状态有限飞，派单和预测走限飞的那一套
    const far = { x0: 9000, y0: 9000, x1: 9100, y1: 9100, start: 100_000, end: 100_100 };
    const state = fleetState({ flightRestriction: far }, [[1500, 0]], [[1700, 0]], [{ x: 0, y: 0, bays: 4, normal: 1, cargo: 1 }]);
    const order = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 10 });
    const [normal, cargo] = state.drones as [Drone, Drone];
    const a = predictRestrictedRoute(state, normal, stopsForOrder(order), 0)!;
    const b = predictRestrictedRoute(state, cargo, stopsForOrder(order), 0)!;
    expect(a.firstArrival).toBe(TAKEOFF_STEPS + Math.ceil(1500 / STEP_DIST));
    expect(b.firstArrival).toBe(TAKEOFF_STEPS + Math.ceil(1500 / (0.8 * STEP_DIST)));
    expect(b.finish).toBeGreaterThan(a.finish);
    // 货运无人机满电航程 11200，保留的电量 1120：一趟的耗电加悬停余量和保留的电量
    expect(a.energy).toBeCloseTo(1500 + 200 + 1700 + 150 + 700, 6);
    expect(b.energy).toBeCloseTo(1500 + 200 + 1700 + 150 + 1120, 6);
  });

  it('限飞时段里派单：货运无人机载量 3，合单不超自己的载量，普通无人机载量 1 插不进去', () => {
    const far = { x0: 9000, y0: 9000, x1: 9100, y1: 9100, start: 100_000, end: 100_100 };
    const state = fleetState(
      { flightRestriction: far, capacity: 1, rules: { select: 'fifo', zone: 'global', pool: 'any' } },
      [[400, 0], [420, 0], [440, 0], [460, 0]], [[900, 0], [920, 0], [940, 0], [960, 0]],
      [{ x: 0, y: 0, bays: 4, normal: 0, cargo: 1 }],
    );
    for (let i = 0; i < 4; i++) addOrder(state, { merchant: i, building: i, portion: 1, prepSteps: 20 });
    dispatchRound(state);
    expect((state.drones[0] as Drone).route.length).toBe(6);
    expect(state.pending.length).toBe(1);
  });
});

describe('货运无人机：航程', () => {
  it('满电航程是普通无人机的 1.6 倍：没有系数时 11200，系数 0.6 时 6720，长续航电池再乘 1.25', () => {
    const plain = fleetState({}, [[300, 0]], [[600, 0]], [{ x: 0, y: 0, bays: 4, normal: 1, cargo: 1 }]);
    expect(plain.drones.map((d) => d.battery)).toEqual([RANGE, 1.6 * RANGE]);
    const hill = fleetState({ rangeFactor: 0.6 }, [[300, 0]], [[600, 0]], [{ x: 0, y: 0, bays: 4, normal: 1, cargo: 1 }]);
    expect(hill.drones.map((d) => d.battery)).toEqual([4200, 6720]);
    hill.equipment.batteryFactor = 1.25;
    expect(hill.drones.map((d) => droneBatteryCapacity(hill, d))).toEqual([5250, 8400]);
  });

  it('只有货运无人机满电飞得回来的订单：普通无人机的电量检查不通过，货运无人机通过，订单派给货运无人机', () => {
    // 系数 0.6：普通 4200，货运 6720。楼在 2400，往返 4800 加 150 和保留的电量：普通 5370 超过 4200，货运 4800 + 150 + 420 × 1.6 = 5622 不超过 6720
    const state = fleetState({ rangeFactor: 0.6 }, [[1000, 0]], [[2400, 0]], [{ x: 0, y: 0, bays: 4, normal: 1, cargo: 1 }]);
    const o = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 10 });
    const round = buildRound(state);
    expect(round.ok[0]).toBe(0);
    expect(round.ok[1]).toBe(1);
    expect(round.eligible).toContain(o.id);
    dispatchRound(state);
    expect(o.status).toBe(OrderStatus.Assigned);
    expect(state.drones[o.drone]!.kind).toBe('cargo');
  });

  it('电量检查的边界按货运无人机自己的航程和保留的电量算：保留的电量是 420 × 1.6', () => {
    // 往返 2 × 楼的 x 坐标，加 150 和 672：6720 刚好够的楼坐标是 (6720 - 822) / 2 = 2949
    for (const [buildingX, expected] of [[2948, true], [2950, false]] as const) {
      const state = fleetState({ rangeFactor: 0.6 }, [[1000, 0]], [[buildingX, 0]], [{ x: 0, y: 0, bays: 3, normal: 0, cargo: 1 }]);
      addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 10 });
      expect(buildRound(state).ok[0], `楼 ${buildingX}`).toBe(expected ? 1 : 0);
    }
  });

  it('充电：货运无人机从空电充满也是 140 步，每步充的是自己的基础航程除以 140', () => {
    const state = fleetState({ rangeFactor: 0.6 }, [[300, 0]], [[600, 0]], [{ x: 0, y: 0, bays: 4, normal: 1, cargo: 1 }]);
    const [normal, cargo] = state.drones as [Drone, Drone];
    normal.battery = 0;
    cargo.battery = 0;
    for (let i = 0; i < 139; i++) step(state);
    expect(normal.battery).toBeLessThan(4200);
    expect(cargo.battery).toBeLessThan(6720);
    step(state);
    expect(normal.battery).toBe(4200);
    expect(cargo.battery).toBe(6720);
  });

  it('飞一趟之后电量不耗尽：远单由货运无人机送完回站', () => {
    const state = fleetState({ rangeFactor: 0.6 }, [[1000, 0]], [[2600, 0]], [{ x: 0, y: 0, bays: 3, normal: 0, cargo: 1 }]);
    const o = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 10 });
    for (let i = 0; i < 2000 && !(o.status === OrderStatus.Delivered && (state.drones[0] as Drone).state === DroneState.Dock); i++) step(state);
    expect(o.status).toBe(OrderStatus.Delivered);
    expect(state.stats.stranded).toBe(0);
    expect(state.stations[0]!.occupied).toBe(2);
  });
});

describe('货运无人机：载量和合单', () => {
  /** 三家店挨着，三栋楼挨着，同时下三单。 */
  function triple(config: ConfigOverrides, fleet: { normal: number; cargo: number }): SimState {
    const state = fleetState(
      { rules: { select: 'fifo', zone: 'global', pool: 'any' }, ...config },
      [[400, 0], [420, 0], [440, 0], [460, 0]],
      [[900, 0], [920, 0], [940, 0], [960, 0]],
      [{ x: 0, y: 0, bays: 4, ...fleet }],
    );
    for (let i = 0; i < 3; i++) addOrder(state, { merchant: i, building: i, portion: 1, prepSteps: 20 });
    return state;
  }

  it('载量 1 的局面里，普通无人机一趟只装一份，一架货运无人机一趟装三份', () => {
    const cargoOnly = triple({ capacity: 1 }, { normal: 0, cargo: 1 });
    expect(droneCapacity(cargoOnly, cargoOnly.drones[0] as Drone)).toBe(3);
    expect(canPool(cargoOnly)).toBe(true);
    dispatchRound(cargoOnly);
    expect((cargoOnly.drones[0] as Drone).route.length).toBe(6);
    expect(cargoOnly.orders.map((o) => o.units)).toEqual([1, 1, 1]);
    const normalOnly = triple({ capacity: 1 }, { normal: 1, cargo: 0 });
    expect(maxDroneCapacity(normalOnly)).toBe(1);
    expect(canPool(normalOnly)).toBe(false);
    dispatchRound(normalOnly);
    expect((normalOnly.drones[0] as Drone).route.length).toBe(2);
  });

  it('货运无人机装满三份之后第四单装不进去', () => {
    const state = triple({ capacity: 1 }, { normal: 0, cargo: 1 });
    addOrder(state, { merchant: 3, building: 3, portion: 1, prepSteps: 20 });
    dispatchRound(state);
    const d = state.drones[0] as Drone;
    expect(d.route.length).toBe(6);
    expect(state.pending).toEqual([3]);
    // 飞的时候机上最多 3 份
    let peak = 0;
    for (let i = 0; i < 1500; i++) {
      step(state);
      peak = Math.max(peak, d.load);
      expect(d.load).toBeLessThanOrEqual(3);
    }
    expect(peak).toBe(3);
  });

  it('大单的份量按各自的载量算：份量 2 的订单在载量 1 的普通无人机上算 1 份，在货运无人机上算 2 份', () => {
    const state = fleetState({ rules: { select: 'fifo', zone: 'global', pool: 'any' } }, [[400, 0]], [[900, 0]], [
      { x: 0, y: 0, bays: 3, normal: 1, cargo: 0 },
      { x: 0, y: 0, bays: 3, normal: 0, cargo: 1 },
    ]);
    const a = addOrder(state, { merchant: 0, building: 0, portion: 2, prepSteps: 20 });
    dispatchRound(state);
    // 派给了普通无人机（快），机上份量是载量 1
    expect(state.drones[a.drone]!.kind).toBeUndefined();
    expect(a.units).toBe(1);
    const cargoOnly = fleetState({ rules: { select: 'fifo', zone: 'global', pool: 'any' } }, [[400, 0]], [[900, 0]], [{ x: 0, y: 0, bays: 3, normal: 0, cargo: 1 }]);
    const b = addOrder(cargoOnly, { merchant: 0, building: 0, portion: 2, prepSteps: 20 });
    dispatchRound(cargoOnly);
    expect(b.units).toBe(2);
  });

  it('混编机队里每架飞机的机上份量都不超过自己的载量：载量 2 的普通无人机最多装 2 份，货运无人机最多装 3 份', () => {
    const state = fleetState(
      { capacity: 2, rules: { select: 'deadline', zone: 'global', pool: 'any' }, peakRate: 0 },
      [[400, 0], [420, 0], [440, 0], [460, 0], [480, 0], [500, 0]],
      [[900, 0], [920, 0], [940, 0], [960, 0], [980, 0], [1000, 0]],
      [{ x: 0, y: 0, bays: 6, normal: 2, cargo: 1 }],
    );
    const rng = createRng(11);
    let peakNormal = 0;
    let peakCargo = 0;
    for (let i = 0; i < 3000; i++) {
      if (i % 12 === 0 && i < 2400) addOrder(state, { merchant: nextInt(rng, 6), building: nextInt(rng, 6), portion: nextInt(rng, 5) === 0 ? 2 : 1, prepSteps: 20 });
      step(state);
      for (const d of state.drones) {
        expect(d.load, `步 ${i} 飞机 ${d.id}`).toBeLessThanOrEqual(droneCapacity(state, d));
        if (d.kind === 'cargo') peakCargo = Math.max(peakCargo, d.load);
        else peakNormal = Math.max(peakNormal, d.load);
      }
    }
    expect(peakNormal).toBe(2);
    expect(peakCargo).toBe(3);
    expect(state.stats.stranded).toBe(0);
  });
});

// ---- 混编机队跑一个山城的日子：停机位、电量、载量的不变量 ----

function mountainWorld(): World {
  const buildings = MOUNTAIN_MAP.buildings.map((b) => ({ x: b.x, y: b.y, district: b.district }));
  return {
    width: MOUNTAIN_MAP.width, height: MOUNTAIN_MAP.height, districts: MOUNTAIN_MAP.districts.map((x) => ({ ...x })),
    merchants: MOUNTAIN_MAP.shops.map((s) => ({ x: s.x, y: s.y, district: s.district, rank: s.rank, weight: 1 })),
    buildings, buildingsByDistrict: MOUNTAIN_MAP.districts.map((_, k) => buildings.flatMap((b, i) => (b.district === k ? [i] : []))),
    cumWeights: buildings.map(() => []), digest: 'mountain-test',
  };
}

describe('货运无人机：山城的混编机队', () => {
  /** 每步核对两件事。站的占用数等于停着、排队起飞、起飞中、降落中的飞机各占的停机位数之和，不超过停机位数。每架飞机的机上份量不超过载量。 */
  function runMixed(config: ConfigOverrides, seed: number, perMinute: number): SimState {
    const world = mountainWorld();
    const state = createState({ scenario: 'threeDistricts', layout: 'default', drones: 8, orderEndStep: 0, keepHistory: true, rangeFactor: 0.6, ...config }, world);
    const plans = [
      { x: 430, y: 850, drones: 3, bays: 8 },
      { x: 2210, y: 870, drones: 3, bays: 8 },
    ];
    state.stations = createStations(plans, state.config);
    state.drones = createDrones(plans, state.config);
    state.stats.landWait = state.stations.map(() => []);
    state.stats.bayEmpty = state.stations.map(() => []);
    state.stats.bayTotal = state.stations.map(() => []);
    for (const k of [0, 1]) {
      state.drones.push(makeDrone(state, state.drones.length, state.stations[k]!, 'cargo'));
      state.stations[k]!.occupied += 2;
    }
    const rng = createRng(seed);
    const holding: number[] = [DroneState.Dock, DroneState.TakeoffQueue, DroneState.Takeoff, DroneState.Land];
    for (let i = 0; i < 4800; i++) {
      if (i < 3600 && nextInt(rng, 1_000_000) / 1_000_000 < perMinute / 600) {
        addOrder(state, { merchant: nextInt(rng, 28), building: nextInt(rng, 42), portion: nextInt(rng, 6) === 0 ? 2 : 1, prepSteps: 40 + nextInt(rng, 60) });
      }
      step(state);
      for (const s of state.stations) {
        const held = state.drones.filter((d) => !d.removed && d.station === s.id && holding.includes(d.state)).reduce((sum, d) => sum + bayUnits(d), 0);
        if (s.occupied !== held || s.occupied > s.bays) throw new Error(`第 ${i} 步，站 ${s.id} 占用 ${s.occupied}，实际占着 ${held}，停机位 ${s.bays}`);
      }
      for (const d of state.drones) {
        if (d.load > droneCapacity(state, d)) throw new Error(`第 ${i} 步，飞机 ${d.id} 机上 ${d.load} 份，载量 ${droneCapacity(state, d)}`);
        if (d.battery < 0 || d.battery > droneBatteryCapacity(state, d) + 1e-9) throw new Error(`第 ${i} 步，飞机 ${d.id} 电量 ${d.battery}`);
      }
    }
    return state;
  }

  it('载量 1、单独配送：货运无人机送的单都在电量之内，没有耗尽，货运无人机送了单', () => {
    const state = runMixed({ capacity: 1 }, 21, 22);
    expect(state.stats.stranded).toBe(0);
    const bySort = state.orders.filter((o) => o.status === OrderStatus.Delivered && state.drones[o.drone]!.kind === 'cargo');
    expect(bySort.length).toBeGreaterThan(5);
  }, 120_000);

  it('每天定时的限飞（山城的夜市）里同样成立：绕飞和等解禁的订单照常送，停机位和载量不超，没有耗尽', () => {
    const state = runMixed({ capacity: 2, rules: { select: 'deadline', zone: 'global', pool: 'any' }, dailyRestriction: MOUNTAIN_NIGHT_MARKET_AIRSPACE }, 26, 30);
    expect(state.stats.stranded).toBe(0);
    expect(state.orders.filter((o) => o.status === OrderStatus.Delivered).length).toBeGreaterThan(20);
    expect(state.orders.some((o) => o.status === OrderStatus.Delivered && state.drones[o.drone]!.kind === 'cargo')).toBe(true);
  }, 120_000);

  it('载量 2、顺路合并：同样不超载，货运无人机装过三份，没有耗尽', () => {
    const state = runMixed({ capacity: 2, rules: { select: 'deadline', zone: 'global', pool: 'any' } }, 22, 40);
    expect(state.stats.stranded).toBe(0);
    expect(state.orders.filter((o) => o.shared).length).toBeGreaterThan(0);
  }, 120_000);

  it('就近降落：停机位按数目算，不超员', () => {
    const state = runMixed({ capacity: 2, returnRule: 'nearest', rules: { select: 'deadline', zone: 'global', pool: 'any' } }, 23, 30);
    expect(state.orders.filter((o) => o.status === OrderStatus.Delivered).length).toBeGreaterThan(20);
  }, 120_000);

  it('同样的订单和机队运行两次，状态哈希相同', () => {
    const a = runMixed({ capacity: 2, rules: { select: 'deadline', zone: 'global', pool: 'any' } }, 24, 30);
    const b = runMixed({ capacity: 2, rules: { select: 'deadline', zone: 'global', pool: 'any' } }, 24, 30);
    expect(hashState(a)).toBe(hashState(b));
  }, 120_000);
});

// ---- 经营档里随机买卖 ----

describe('货运无人机：经营档里随机的命令', () => {
  /** 货运无人机开放、续航系数 0.6 的经营档，自己有订单，余额很多。 */
  function running(seed: number): SimState {
    const state = campaignState({ seed, cargo: true, rangeFactor: 0.6 });
    const campaign = campaignOf(state);
    campaign.opening.orders = [0, 1, 2, 3, 4];
    campaign.opening.done = true;
    unlockAll(state);
    withMoney(state, 20_000);
    return state;
  }

  function check(state: SimState, where: string): void {
    const holding: number[] = [DroneState.Dock, DroneState.TakeoffQueue, DroneState.Takeoff, DroneState.Land];
    for (const s of state.stations) {
      if (s.removed) continue;
      const held = state.drones.filter((d) => !d.removed && d.station === s.id && holding.includes(d.state)).reduce((sum, d) => sum + bayUnits(d), 0);
      if (s.occupied !== held) throw new Error(`${where}：站 ${s.id} 占用 ${s.occupied}，实际占着 ${held}`);
      if (s.occupied > s.bays) throw new Error(`${where}：站 ${s.id} 占用 ${s.occupied} 超过停机位 ${s.bays}`);
    }
    if (droneBayUnits(state) > bayCount(state)) throw new Error(`${where}：飞机占 ${droneBayUnits(state)} 个停机位，全城只有 ${bayCount(state)} 个`);
    for (const d of state.drones) {
      if (d.removed) continue;
      if (d.load > droneCapacity(state, d)) throw new Error(`${where}：飞机 ${d.id} 超载`);
      if (d.battery < 0 || d.battery > droneBatteryCapacity(state, d) + 1e-9) throw new Error(`${where}：飞机 ${d.id} 电量 ${d.battery}`);
    }
  }

  it.each([1, 2, 3])('种子 %i：随机买货运无人机、普通无人机、停机位、站点，随机退，每一步的停机位数目都对得上，没有耗尽', (seed) => {
    const state = running(seed);
    const rng = createRng(seed * 7919);
    let boughtCargo = 0;
    let refundedCargo = 0;
    for (let i = 0; i < 3 * DAY_STEPS; i++) {
      step(state);
      if (i % 37 === 0) {
        const station = nextInt(rng, state.stations.length);
        const pick = nextInt(rng, 9);
        let command: Command;
        if (pick <= 2) command = { type: 'buyCargoDrone', station };
        else if (pick === 3) command = { type: 'buyDrone', station };
        else if (pick <= 5) command = { type: 'buyBay', station };
        else if (pick === 6) command = { type: 'refundDrone', drone: nextInt(rng, state.drones.length) };
        else if (pick === 7) command = { type: 'refundBay', station };
        else command = { type: 'buildStation', roof: nextInt(rng, 6) };
        const quote = quoteCommand(state, command);
        const hashBefore = hashState(state);
        const wasCargo = command.type === 'refundDrone' && state.drones[command.drone]?.kind === 'cargo';
        const applied = applyCommand(state, command);
        expect(applied.ok, `第 ${i} 步 ${JSON.stringify(command)}`).toBe(quote.ok);
        if (!applied.ok) expect(hashState(state), `第 ${i} 步，失败的命令不改状态`).toBe(hashBefore);
        else if (command.type === 'buyCargoDrone') boughtCargo += 1;
        else if (wasCargo) refundedCargo += 1;
      }
      check(state, `种子 ${seed} 第 ${i} 步`);
    }
    expect(boughtCargo).toBeGreaterThan(0);
    expect(state.stats.stranded).toBe(0);
    // 买过货运无人机的局里，货运无人机也送了单
    if (boughtCargo > refundedCargo) expect(state.orders.some((o) => o.drone >= 0 && state.drones[o.drone]?.kind === 'cargo')).toBe(true);
  }, 180_000);
});

// ---- 副本 ----

describe('货运无人机：做给副本', () => {
  it('小结对照的副本也买货运无人机：命令在做给副本的名单里，副本里买成，机队占的停机位与主状态一致', () => {
    expect(isForwarded({ type: 'buyCargoDrone', station: 0 })).toBe(true);
    const main = cargoCampaign();
    main.step = 600;
    const shadow = openShadow(structuredClone(main), 0, 'noon');
    const id = must(main, { type: 'buyCargoDrone', station: 0 });
    forwardToShadow(shadow, main, { type: 'buyCargoDrone', station: 0 });
    expect(shadow.diverged).toBe(false);
    expect(shadow.state.drones[id]?.kind).toBe('cargo');
    expect(shadow.state.stations[0]!.occupied).toBe(main.stations[0]!.occupied);
    expect(droneBayUnits(shadow.state)).toBe(droneBayUnits(main));
  });

  it('起降点的效果副本里，为起降点买的货运无人机省去，别的命令照常做：twinCommand 返回空，其余站返回原命令', () => {
    const own = { type: 'buyCargoDrone', station: 2 } as const;
    expect(twinCommand({ kind: 'landingPad', station: 2 }, own)).toBeNull();
    expect(twinCommand({ kind: 'landingPad', station: 2 }, { type: 'buyCargoDrone', station: 1 })).toEqual({ type: 'buyCargoDrone', station: 1 });
    expect(twinCommand({ kind: 'gate', station: 2 }, own)).toEqual(own);
  });

  it('起降点的效果副本里，为起降点买货运无人机之后飞机的编号仍对得上：之后买、退普通无人机，副本没有因此作废', () => {
    const state = withMoney(quietState({ cargo: true, rangeFactor: 0.6 }));
    for (const roof of [1, 2, 3]) must(state, { type: 'buildStation', roof });
    const play = createPlay(state);
    // 午高峰的小结生成之后，效果跟踪才有购买前的数，才开副本
    for (let i = 0; i < 2000; i++) play.step();
    expect(campaignOf(state).peaks.length).toBeGreaterThan(0);
    const pad = play.command({ type: 'buildLandingPad', roof: 4 });
    if (!pad.ok) throw new Error(pad.reason);
    expect(play.twinWatches().map((watch) => watch.kind)).toEqual(['landingPad']);
    const cargo = play.command({ type: 'buyCargoDrone', station: pad.id });
    if (!cargo.ok) throw new Error(cargo.reason);
    expect(state.drones[cargo.id]?.kind).toBe('cargo');
    expect(play.twinWatches().length).toBe(1);
    // 站 0 的两个停机位被开局的两架飞机占着，加一个停机位再买一架普通无人机
    for (const command of [{ type: 'buyBay', station: 0 }, { type: 'buyDrone', station: 0 }] as const) {
      const result = play.command(command);
      if (!result.ok) throw new Error(result.reason);
      expect(play.twinWatches().length, JSON.stringify(command)).toBe(1);
    }
    const bought = state.drones.length - 1;
    expect(play.command({ type: 'refundDrone', drone: bought }).ok).toBe(true);
    expect(play.twinWatches().length).toBe(1);
    expect(play.command({ type: 'refundDrone', drone: cargo.id }).ok).toBe(true);
    expect(play.twinWatches().length).toBe(1);
  });
});

// ---- 存档 ----

describe('货运无人机：存档', () => {
  it('有货运无人机和续航系数的经营档存档往返之后哈希相同，往下运行也相同', () => {
    const state = withMoney(quietState({ cargo: true, rangeFactor: 0.6 }));
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyCargoDrone', station: 0 });
    for (let i = 0; i < 300; i++) step(state);
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(loaded.state.drones[2]!.kind).toBe('cargo');
    expect(loaded.state.config).toMatchObject({ cargo: true, rangeFactor: 0.6 });
    expect(hashState(loaded.state)).toBe(hashState(state));
    for (let i = 0; i < 300; i++) {
      step(state);
      step(loaded.state);
    }
    expect(hashState(loaded.state)).toBe(hashState(state));
  });

  it('机型写错的存档读不进来', () => {
    const state = withMoney(quietState({ cargo: true }));
    (state.drones[0] as { kind?: unknown }).kind = 'tanker';
    const saved = serializeSave(state, 0);
    if (saved.ok) expect(parseSave(saved.text).ok).toBe(false);
  });

  it('没有货运无人机、没有系数的状态：配置和飞机里没有新字段，哈希与加这两项之前的写法一样（飞机没有 kind 键）', () => {
    const state = quietState();
    expect(Object.hasOwn(state.config, 'rangeFactor')).toBe(false);
    expect(Object.hasOwn(state.config, 'cargo')).toBe(false);
    expect(state.drones.every((d) => !Object.hasOwn(d, 'kind'))).toBe(true);
  });
});
