// 充电站：建站和退回，路线和充电（补的电刚好够回站加保留电量和悬停余量），排队不耗电，派单前的电量检查和实际飞行用同一套办法，
// 只有满电也直接回不了站的订单才借充电站（电量低、但满电能直接回站的飞机不借），存档往返和各阶段恢复，
// 和货运无人机、就近降落、返程接单、限飞、借来的无人机的配合，没有用到充电站时与没有这项内容逐步相同。
// 几何用一条线：站在原点，店和楼在 x 轴上。续航系数 0.6：满电航程 4200，保留的电量 420，悬停余量 150，每步充 30。
import { describe, expect, it } from 'vitest';
import {
  MOUNTAIN_MAP, MOUNTAIN_NIGHT_MARKET_AIRSPACE, MOUNTAIN_RANGE_FACTOR, MOUNTAIN_TRANSFER, MOUNTAIN_TRANSFER_SPOTS,
} from '../src/content/mountain_v1.ts';
import { twinCommand } from '../src/app/index.ts';
import {
  DAY_STEPS, DT, DroneState, HOVER_MARGIN, OrderStatus, addOrder, attachCampaignTransfer, attachTransfers, backReach, bayCount, buildRound, chargeTarget, chargingAt, createRng, createState,
  dispatchRound, droneBatteryCapacity, droneBayUnits, droneChargePerStep, droneReserve, droneStepDistance, hasTransfers, hashState, inboundTo, isForwarded, makeDrone,
  nextInt, orderById, orderNeedsTransfer, quoteCommand, refreshShops, returnOption, routeNeedsTransfer, step, transferForCity, transferReach, transferStationAt, transferStationCount, transferUsers, tripNeedsTransfer,
} from '../src/core/index.ts';
import type { ConfigOverrides, Drone, SimState, StepObserver, TransferRules, World } from '../src/core/index.ts';
import { bestInsertion, makeDrafts } from '../src/core/dispatch/insert.ts';
import { getPoolRule, getZoneRule } from '../src/core/dispatch/registry.ts';
import { predictRestrictedRoute, stopsForOrder } from '../src/core/dispatch/restricted-route.ts';
import { planFlightLeg } from '../src/core/flight-path.ts';
import { dropFromRoute, isAirFree, landingPlan } from '../src/core/systems/drones.ts';
import { dist } from '../src/core/world.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, expectRejected, must, quietState, unlockAll, withMoney } from './campaign-helpers.ts';
import { customWorld, placeStations } from './helpers.ts';
import { WALL } from './save-helpers.ts';

interface Point {
  x: number;
  y: number;
}

/** 两点的距离。 */
function distance(a: Point, b: Point): number {
  return dist(a.x, a.y, b.x, b.y);
}

// ---- 沙盒里的一条线 ----

/** 站在原点，一家店在 (shopX, 0)，一栋楼在 (buildingX, 0)，一架飞机。续航系数 0.6，调度策略先到先送，单独配送。transfers 是充电站的位置。 */
function lineState(shopX: number, buildingX: number, transfers: readonly (Point & { slots?: number })[] = [], overrides: ConfigOverrides = {}): SimState {
  const world = customWorld('oldStreet', [[shopX, 0]], [[buildingX, 0]]);
  const state = createState({
    scenario: 'oldStreet', drones: 1, extraBays: 1, orderEndStep: 0, keepHistory: true, rangeFactor: MOUNTAIN_RANGE_FACTOR,
    rules: { select: 'fifo', zone: 'global', pool: 'single' }, ...overrides,
  }, world);
  placeStations(state, [[0, 0]]);
  if (transfers.length > 0) attachTransfers(state, { stations: transfers });
  return state;
}

/** 推进到条件成立（最多 limit 步），返回推进了多少步。 */
function runUntil(state: SimState, done: () => boolean, limit = 3000): number {
  let steps = 0;
  while (!done() && steps < limit) {
    step(state);
    steps += 1;
  }
  return steps;
}

/** 线上放一张订单：店和楼都是世界里的第 0 个。 */
function addTrip(state: SimState, prepSteps = 20): ReturnType<typeof addOrder> {
  return addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps });
}

/** 店 1000，楼 2200：直接回站要 1000 + 1200 + 570 + 2200 = 4970，超过满电航程 4200。经 T0 充电：1000 + 1200 + 570 + 1005 = 3775，够。 */
const SHOP = 1000;
const FAR = 2200;
const T0: Point = { x: 1200, y: 100 };

function viaState(transfers: readonly Point[] = [T0], overrides: ConfigOverrides = {}): SimState {
  return lineState(SHOP, FAR, transfers, overrides);
}

// ---- 内容表 ----

describe('山城的充电站内容表', () => {
  const MARKET_6_0 = { x0: 1150, y0: 800, x1: 1450, y1: 1040 };
  const inRect = (p: Point, r: { x0: number; y0: number; x1: number; y1: number }): boolean => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;

  it('候选位置是谷地四个角上的 4 处，在谷地里，在 6-0 的夜市矩形（离边至少 25）和现在的限飞区之外，彼此相距不小于 60', () => {
    expect(MOUNTAIN_TRANSFER_SPOTS).toHaveLength(4);
    const valley = MOUNTAIN_MAP.districts[1]!;
    for (const spot of MOUNTAIN_TRANSFER_SPOTS) {
      expect(inRect(spot, valley)).toBe(true);
      expect(inRect(spot, MARKET_6_0)).toBe(false);
      expect(inRect(spot, MOUNTAIN_NIGHT_MARKET_AIRSPACE)).toBe(false);
      expect(spot.x < MARKET_6_0.x0 - 25 || spot.x > MARKET_6_0.x1 + 25 || spot.y < MARKET_6_0.y0 - 25 || spot.y > MARKET_6_0.y1 + 25).toBe(true);
    }
    // 四个角：东北、东南、西北、西南
    expect(MOUNTAIN_TRANSFER_SPOTS.map((p) => [p.x > 1300, p.y > 920])).toEqual([[true, false], [true, true], [false, false], [false, true]]);
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) expect(distance(MOUNTAIN_TRANSFER_SPOTS[i]!, MOUNTAIN_TRANSFER_SPOTS[j]!)).toBeGreaterThanOrEqual(60);
  });

  it('规则：谷地片区，每座 2 个充电位，最多 4 座，候选位置就是 MOUNTAIN_TRANSFER_SPOTS', () => {
    expect(MOUNTAIN_TRANSFER).toEqual({ district: 1, spots: MOUNTAIN_TRANSFER_SPOTS, price: 150, slots: 2, maxStations: 4 });
    expect(MOUNTAIN_MAP.transfer).toBe(MOUNTAIN_TRANSFER);
  });

  it('原城和水乡没有充电站的内容表，经营状态里没有 transfer 字段', () => {
    for (const city of ['original', 'waterTown'] as const) {
      expect(transferForCity(city)).toBeUndefined();
      expect(createState({ mode: 'campaign', city }).transfer).toBeUndefined();
    }
    expect(transferForCity()).toBeUndefined();
    expect(createState({ mode: 'campaign' }).transfer).toBeUndefined();
  });
});

// ---- 命令 ----

/** 小的充电站内容表：开局的片区 0 里三个候选位置，价格 70，每座 3 个充电位，最多 2 座。 */
const TABLE: TransferRules = { district: 0, spots: [{ x: 1200, y: 100 }, { x: 1300, y: 400 }, { x: 1400, y: 700 }], price: 70, slots: 3, maxStations: 2 };

/** 原城的经营状态，接上 TABLE。 */
function transferCampaign(rules: TransferRules = TABLE, options: { unlocked?: boolean; money?: number } = {}): SimState {
  const state = quietState({}, options.unlocked ?? true);
  withMoney(state, options.money ?? 1000);
  attachCampaignTransfer(state, rules);
  return state;
}

describe('命令：建充电站', () => {
  it('在候选位置建一座：按价格扣款，记下建在哪里、哪天建的、实付多少，充电位数取规则里的，队列是空的', () => {
    const state = transferCampaign();
    const campaign = campaignOf(state);
    expect(quoteCommand(state, { type: 'buildTransferStation', spot: 1 })).toEqual({ ok: true, reason: null, kind: 'buy', price: 70 });
    const id = must(state, { type: 'buildTransferStation', spot: 1 });
    expect(id).toBe(0);
    expect(state.transfer!.stations).toEqual([{ id: 0, x: 1300, y: 400, slots: 3, queue: [], spot: 1, built: { day: 0, paid: 70 } }]);
    expect(campaign.money).toBe(930);
    expect(campaign.spent).toBe(70);
    expect(hasTransfers(state)).toBe(true);
    expect(transferStationAt(state.transfer!, 1)).toBe(0);
    expect(transferStationAt(state.transfer!, 0)).toBe(-1);
    expect(transferStationCount(state.transfer!)).toBe(1);
  });

  it('充电站不停飞机，不算停机位：停机位总数、飞机占的停机位数、站的占用数都不变', () => {
    const state = transferCampaign();
    const before = [bayCount(state), droneBayUnits(state), state.stations[0]!.bays, state.stations[0]!.occupied];
    must(state, { type: 'buildTransferStation', spot: 0 });
    must(state, { type: 'buildTransferStation', spot: 2 });
    expect([bayCount(state), droneBayUnits(state), state.stations[0]!.bays, state.stations[0]!.occupied]).toEqual(before);
  });

  it('条件不满足时不执行，状态一点不变，返回对应的原因', () => {
    // 没有充电站的内容表，或候选位置不存在
    expectRejected(quietState({}), { type: 'buildTransferStation', spot: 0 }, 'unknownTarget');
    const state = transferCampaign();
    for (const spot of [-1, 3, 0.5, Number.NaN]) expectRejected(state, { type: 'buildTransferStation', spot }, 'unknownTarget');
    // 价签没开放
    expectRejected(transferCampaign(TABLE, { unlocked: false }), { type: 'buildTransferStation', spot: 0 }, 'priceTagsLocked');
    // 片区没开通
    expectRejected(transferCampaign({ ...TABLE, district: 1 }), { type: 'buildTransferStation', spot: 0 }, 'districtClosed');
    // 余额不够，价签里仍然给出价格
    const poor = transferCampaign(TABLE, { money: 69 });
    expectRejected(poor, { type: 'buildTransferStation', spot: 0 }, 'notEnoughMoney');
    expect(quoteCommand(poor, { type: 'buildTransferStation', spot: 0 }).price).toBe(70);
    // 候选位置上已经有站，站数到上限
    const full = transferCampaign();
    must(full, { type: 'buildTransferStation', spot: 0 });
    expectRejected(full, { type: 'buildTransferStation', spot: 0 }, 'transferSpotTaken');
    must(full, { type: 'buildTransferStation', spot: 1 });
    expectRejected(full, { type: 'buildTransferStation', spot: 2 }, 'transferStationLimit');
  });

  it('当天建的站可以原价退回：余额回到建站之前，位置空出来可以再建，编号不回收，退回的站不占站数', () => {
    const state = transferCampaign();
    const campaign = campaignOf(state);
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    expect(quoteCommand(state, { type: 'refundTransferStation', station: id })).toEqual({ ok: true, reason: null, kind: 'refund', price: 70 });
    must(state, { type: 'refundTransferStation', station: id });
    expect(campaign.money).toBe(1000);
    expect(campaign.refunded).toBe(70);
    expect(state.transfer!.stations[0]!.removed).toBe(true);
    expect(hasTransfers(state)).toBe(false);
    expect(transferStationCount(state.transfer!)).toBe(0);
    expectRejected(state, { type: 'refundTransferStation', station: id }, 'alreadyRefunded');
    expect(must(state, { type: 'buildTransferStation', spot: 0 })).toBe(1);
    expect(transferStationAt(state.transfer!, 0)).toBe(1);
    must(state, { type: 'buildTransferStation', spot: 1 });
    expectRejected(state, { type: 'buildTransferStation', spot: 2 }, 'transferStationLimit');
  });

  it('不是当天建的站不能退，不存在的站退不了', () => {
    const state = transferCampaign();
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    state.step = DAY_STEPS;
    expectRejected(state, { type: 'refundTransferStation', station: id }, 'notBoughtToday');
    for (const station of [5, -1, 0.5]) expectRejected(state, { type: 'refundTransferStation', station }, 'unknownTarget');
    expectRejected(quietState({}), { type: 'refundTransferStation', station: 0 }, 'unknownTarget');
  });

  it('有飞机正飞来、在旁边排队或正在充电时退不了，飞机都走了才能退', () => {
    const state = transferCampaign();
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    const d = state.drones[0]!;
    for (const droneState of [DroneState.Fly, DroneState.TransferQueue, DroneState.Charge]) {
      Object.assign(d, { state: droneState, transfer: id, returning: true, target: 0 });
      expect(transferUsers(state, id)).toBe(1);
      expectRejected(state, { type: 'refundTransferStation', station: id }, 'transferBusy');
    }
    delete d.transfer;
    d.state = DroneState.Dock;
    d.returning = false;
    expect(transferUsers(state, id)).toBe(0);
    must(state, { type: 'refundTransferStation', station: id });
  });

  it('两条命令都做给小结的对照和效果记录里不购买的副本', () => {
    for (const command of [{ type: 'buildTransferStation', spot: 0 }, { type: 'refundTransferStation', station: 0 }] as const) {
      expect(isForwarded(command)).toBe(true);
      expect(twinCommand({ kind: 'gate', station: 0 }, command)).toBe(command);
    }
  });
});

describe('充电站接在状态上', () => {
  it('规则和候选位置进状态，没有站，状态里是内容表的副本', () => {
    const state = transferCampaign();
    expect(state.transfer!.stations).toEqual([]);
    expect(state.transfer!.rules).toEqual(TABLE);
    expect(state.transfer!.rules).not.toBe(TABLE);
    expect(state.transfer!.rules!.spots).not.toBe(TABLE.spots);
    expect(hasTransfers(state)).toBe(false);
  });

  it('规则不对时抛错（价格、充电位数、站数上限、候选位置、片区），重复接上也抛错', () => {
    for (const bad of [{ ...TABLE, price: -1 }, { ...TABLE, slots: 0 }, { ...TABLE, maxStations: 0 }, { ...TABLE, spots: [] }, { ...TABLE, district: -1 }, { ...TABLE, spots: [{ x: Number.NaN, y: 1 }] }]) {
      expect(() => attachCampaignTransfer(quietState({}), bad)).toThrow(RangeError);
    }
    const state = quietState({});
    attachCampaignTransfer(state, TABLE);
    expect(() => attachCampaignTransfer(state, TABLE)).toThrow(/already/);
    expect(() => attachTransfers(createState({}), { stations: [{ x: 0, y: 0, slots: 0 }] })).toThrow(RangeError);
    expect(() => attachCampaignTransfer(createState({}), TABLE)).toThrow(/campaign/);
  });

  it('有规则但没有建过站的状态，哈希与没有这个字段时逐步相同，建了站就不同了', () => {
    const plain = quietState({});
    const withRules = quietState({});
    attachCampaignTransfer(withRules, TABLE);
    withMoney(withRules);
    withMoney(plain);
    for (let i = 0; i < 400; i++) {
      step(plain);
      step(withRules);
      if (i % 40 === 0) expect(hashState(withRules)).toBe(hashState(plain));
    }
    expect(hashState(withRules)).toBe(hashState(plain));
    must(withRules, { type: 'buildTransferStation', spot: 0 });
    expect(hashState(withRules)).not.toBe(hashState(plain));
  });
});

// ---- 路线和充电 ----

describe('路线和充电：送达，飞充电站，充电，回站', () => {
  it('直接回站不够电、经充电站够：送完最后一单飞向充电站，充电补到刚好够飞回站加保留电量和悬停余量，再飞回站，到站上空时电量正好是保留电量加悬停余量', () => {
    const state = viaState();
    const d = state.drones[0]!;
    const order = addTrip(state);
    expect(buildRound(state).eligible).toEqual([order.id]);
    const reserve = droneReserve(state, d);
    const rate = droneChargePerStep(state, d);
    expect([reserve, rate, droneBatteryCapacity(state, d)]).toEqual([420, 30, 4200]);
    const target = distance(T0, { x: 0, y: 0 }) + reserve + HOVER_MARGIN;

    // 送达之后，当场转向充电站：回站的预约照旧占着，不在站里
    runUntil(state, () => order.status === OrderStatus.Delivered);
    expect(order.status).toBe(OrderStatus.Delivered);
    expect(d.state).toBe(DroneState.Fly);
    expect(d.transfer).toBe(0);
    expect([d.returning, d.target, d.route.length]).toEqual([true, 0, 0]);
    expect([d.tx, d.ty]).toEqual([T0.x, T0.y]);
    // 送达的这一步里已经朝充电站飞出了一步
    expect(d.battery + distance(d, { x: FAR, y: 0 })).toBeCloseTo(4200 - FAR, 6);
    expect(state.stations[0]!.occupied).toBe(0);
    expect(inboundTo(state, 0)).toBe(1);

    // 到了充电站：占充电位充电，每步充一档，不多充
    runUntil(state, () => d.state === DroneState.Charge);
    expect([d.x, d.y]).toEqual([T0.x, T0.y]);
    const arrival = d.battery;
    expect(arrival).toBeCloseTo(4200 - FAR - distance({ x: FAR, y: 0 }, T0), 6);
    expect(arrival).toBeLessThan(target);
    expect(chargingAt(state, 0)).toBe(1);
    const expectedSteps = Math.ceil((target - arrival) / rate);
    let chargeSteps = 0;
    let previous = d.battery;
    for (;;) {
      step(state);
      if (d.state !== DroneState.Charge) break;
      expect(d.battery - previous).toBeCloseTo(rate, 9);
      previous = d.battery;
      chargeSteps += 1;
    }
    // 最后一步补够了，当场起飞，同一步里已经飞出一段：补的电加上飞走的这一段，正好是目标
    expect(chargeSteps + 1).toBe(expectedSteps);
    expect(d.transfer).toBeUndefined();
    expect(d.state).toBe(DroneState.Fly);
    expect([d.returning, d.target]).toEqual([true, 0]);
    expect(chargingAt(state, 0)).toBe(0);
    expect(d.battery + distance(d, T0)).toBeCloseTo(target, 6);

    // 回站：到站上空时电量正好是保留电量加悬停余量，然后降落
    runUntil(state, () => d.state === DroneState.LandQueue);
    expect(d.battery).toBeCloseTo(reserve + HOVER_MARGIN, 6);
    runUntil(state, () => d.state === DroneState.Dock);
    expect(d.state).toBe(DroneState.Dock);
    expect(state.stats.stranded).toBe(0);
    expect(state.stations[0]!.occupied).toBe(1);
  });

  it('充电的目标是飞回站的路程加保留的电量和悬停余量，补满也不够时只补到满电航程', () => {
    const state = viaState([T0, { x: 3900, y: 0 }]);
    const d = state.drones[0]!;
    Object.assign(d, { state: DroneState.Charge, returning: true, target: 0, transfer: 0, station: -1 });
    expect(chargeTarget(state, d)).toBeCloseTo(distance(T0, { x: 0, y: 0 }) + 420 + HOVER_MARGIN, 9);
    d.transfer = 1;
    expect(chargeTarget(state, d)).toBe(4200);
  });

  it('充电用的步数是 ceil((目标 - 到站时的电量) / 每步充的电)', () => {
    const state = viaState();
    const d = state.drones[0]!;
    addTrip(state);
    const target = distance(T0, { x: 0, y: 0 }) + 420 + HOVER_MARGIN;
    runUntil(state, () => d.state === DroneState.Charge);
    const atArrival = d.battery;
    const begin = state.step;
    runUntil(state, () => d.state !== DroneState.Charge);
    expect(state.step - begin).toBe(Math.ceil((target - atArrival) / 30));
  });

  it('电量够飞回站并留出保留的电量时，不去充电站：有充电站和没有充电站的运行逐步相同', () => {
    for (const buildingX of [900, 1500, 1800]) {
      const withTransfer = lineState(500, buildingX, [T0, { x: 400, y: -300 }]);
      const plain = lineState(500, buildingX);
      for (const state of [withTransfer, plain]) addTrip(state);
      for (let i = 0; i < 1200; i++) {
        step(withTransfer);
        step(plain);
        expect(JSON.stringify([withTransfer.drones, withTransfer.orders, withTransfer.stations, withTransfer.stats])).toBe(JSON.stringify([plain.drones, plain.orders, plain.stations, plain.stats]));
      }
      expect(plain.orders[0]!.status).toBe(OrderStatus.Delivered);
      expect(withTransfer.drones[0]!.transfer).toBeUndefined();
    }
  });

  it('选多绕的路最少的一座：直线上的那座多绕 0，偏一点的多绕一点，编号小的不一定先选', () => {
    const state = viaState([{ x: 1200, y: 100 }, { x: 1200, y: 300 }, { x: 1200, y: 0 }]);
    const d = state.drones[0]!;
    addTrip(state);
    runUntil(state, () => d.transfer !== undefined);
    expect(d.transfer).toBe(2);
    expect([d.tx, d.ty]).toEqual([1200, 0]);
    runUntil(state, () => d.state === DroneState.Dock);
    expect(state.stats.stranded).toBe(0);
  });

  it('多绕的路相同取编号小的', () => {
    const state = viaState([{ x: 1200, y: 100 }, { x: 1200, y: -100 }]);
    const d = state.drones[0]!;
    addTrip(state);
    runUntil(state, () => d.transfer !== undefined);
    expect(d.transfer).toBe(0);
  });

  it('电量飞不到的充电站不选：选飞得到的那座，即使它多绕一些', () => {
    // 送完单时电量 2000。编号 0 离楼 2150，飞不到。编号 1 离楼 1005，飞得到
    const state = viaState([{ x: 2200, y: 2150 }, T0]);
    const d = state.drones[0]!;
    addTrip(state);
    runUntil(state, () => d.transfer !== undefined);
    expect(d.transfer).toBe(1);
  });

  it('补满电也飞不回站的充电站不选：离站太远，补满之后的电量减去保留的电量不够飞回站', () => {
    // 充电站 (3800, 0) 离站 3800，补满只剩 4200 - 3800 = 400，不到保留的电量 420
    const far: Point = { x: 3800, y: 0 };
    const only = viaState([far]);
    const d = only.drones[0]!;
    const station = only.stations[0]!;
    // 电量 2100：飞得到这座充电站（离楼 1600，加保留的电量 2020），直接回站不够（2620），补满也回不了站
    expect(returnOption(only, d, { x: FAR, y: 0 }, station, 2100, 0)).toBeNull();
    expect(transferReach(only, d, FAR, 0)).toBe(Infinity);
    const both = viaState([far, T0]);
    expect(returnOption(both, both.drones[0]!, { x: FAR, y: 0 }, both.stations[0]!, 2100, 0)?.transfer).toBe(1);
    expect(transferReach(both, both.drones[0]!, FAR, 0)).toBeCloseTo(distance({ x: FAR, y: 0 }, T0), 9);
  });

  it('没有一座充电站飞得到时：派单前就不接这张单，订单留在待派队列里', () => {
    const state = viaState([{ x: 2200, y: 2150 }]);
    const order = addTrip(state);
    expect(buildRound(state).eligible).toEqual([]);
    dispatchRound(state);
    expect(order.status).toBe(OrderStatus.Pending);
  });

  it('飞机上写着去的是哪座充电站，补完去掉。去充电站的路上、排队和充电时没有任务，回站的预约一直占着', () => {
    const state = viaState();
    const d = state.drones[0]!;
    const order = addTrip(state);
    let seen = 0;
    while (state.step < 1500 && !(d.state === DroneState.Dock && order.status === OrderStatus.Delivered)) {
      step(state);
      if (d.transfer !== undefined) {
        seen += 1;
        expect(d.returning).toBe(true);
        expect(d.route).toEqual([]);
        expect([DroneState.Fly, DroneState.Charge, DroneState.TransferQueue]).toContain(d.state);
        expect(inboundTo(state, 0)).toBe(1);
        expect(state.stations[0]!.occupied).toBe(0);
      } else {
        expect([DroneState.Charge, DroneState.TransferQueue]).not.toContain(d.state);
      }
    }
    expect(seen).toBeGreaterThan(100);
    expect(d.state).toBe(DroneState.Dock);
  });
});

describe('路线和充电：等出餐的悬停比派单时留的余量多耗了一点', () => {
  it('飞到充电站只要飞得到就行：派单时算得通的路线，悬停多耗到保留电量里，也照样去充电站，不电量耗尽', () => {
    // 店在 300：飞机 35 步就到，出餐要 100 步，要悬停 65 步，耗电 195，比悬停余量 150 多
    let buildingX = 2000;
    while (buildingX + 570 + distance({ x: buildingX, y: 0 }, T0) < 4200 - 12) buildingX += 1;
    const state = lineState(300, buildingX, [T0]);
    const order = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 100 });
    expect(buildRound(state).eligible).toEqual([order.id]);
    const d = state.drones[0]!;
    runUntil(state, () => order.status === OrderStatus.Delivered);
    // 路上悬停耗的电比悬停余量多，剩下的电飞得到充电站，但不到「离充电站的路程加保留的电量」（送达的这一步里已经朝充电站飞出了一步）
    const reach = distance(d, T0);
    expect(d.battery + distance(d, { x: buildingX, y: 0 })).toBeLessThan(4200 - buildingX - HOVER_MARGIN);
    expect(d.battery).toBeGreaterThan(reach);
    expect(d.battery).toBeLessThan(reach + droneReserve(state, d));
    expect(d.transfer).toBe(0);
    runUntil(state, () => d.state === DroneState.Dock);
    expect(d.state).toBe(DroneState.Dock);
    expect(state.stats.stranded).toBe(0);
  });
});

// ---- 排队 ----

describe('排队：充电位满了在旁边落地，排队不耗电', () => {
  /** 三架飞机都在飞往充电站（在 (800, 0)），离充电站的远近不同，到的先后是编号 2、0、1，电量都很低。 */
  function convoy(slots: number): SimState {
    const world = customWorld('oldStreet', [[500, 0]], [[1000, 0]]);
    const state = createState({
      scenario: 'oldStreet', drones: 3, extraBays: 0, orderEndStep: 0, rangeFactor: MOUNTAIN_RANGE_FACTOR, keepHistory: true,
      rules: { select: 'fifo', zone: 'global', pool: 'single' },
    }, world);
    placeStations(state, [[0, 0]]);
    attachTransfers(state, { stations: [{ x: 800, y: 0, slots }] });
    const starts = [{ x: 815, y: 0 }, { x: 830, y: 0 }, { x: 805, y: 0 }];
    state.drones.forEach((d, i) => {
      Object.assign(d, { x: starts[i]!.x, y: starts[i]!.y, tx: 800, ty: 0, state: DroneState.Fly, station: -1, returning: true, target: 0, transfer: 0, battery: 100 + 10 * i });
    });
    state.stations[0]!.occupied = 0;
    return state;
  }

  it('一个充电位：先到的占位，后到的在旁边落地排队，按到的先后放行，充电的飞机从不多于充电位', () => {
    const state = convoy(1);
    const seenQueue: string[] = [];
    const order: number[] = [];
    for (let i = 0; i < 400 && !state.drones.every((d) => d.state === DroneState.Dock); i++) {
      step(state);
      expect(chargingAt(state, 0)).toBeLessThanOrEqual(1);
      seenQueue.push(state.transfer!.stations[0]!.queue.join());
      for (const d of state.drones) if (d.state === DroneState.Charge && !order.includes(d.id)) order.push(d.id);
    }
    expect(order).toEqual([2, 0, 1]);
    expect(seenQueue).toContain('0,1');
    expect(seenQueue).toContain('1');
    expect(state.drones.every((d) => d.state === DroneState.Dock)).toBe(true);
    expect(state.stats.stranded).toBe(0);
  });

  it('排队的飞机电量一点不变，充电位空出来之后的下一步开始充电', () => {
    const state = convoy(1);
    const [a, b, c] = state.drones as [Drone, Drone, Drone];
    runUntil(state, () => a.state === DroneState.TransferQueue && b.state === DroneState.TransferQueue);
    expect(c.state).toBe(DroneState.Charge);
    expect(state.transfer!.stations[0]!.queue).toEqual([0, 1]);
    const waiting = [a.battery, b.battery];
    for (let i = 0; i < 5; i++) {
      step(state);
      expect([a.battery, b.battery]).toEqual(waiting);
      expect([a.state, b.state]).toEqual([DroneState.TransferQueue, DroneState.TransferQueue]);
    }
    runUntil(state, () => c.state !== DroneState.Charge);
    expect(a.state).toBe(DroneState.TransferQueue);
    step(state);
    expect(a.state).toBe(DroneState.Charge);
    expect(a.battery).toBeCloseTo(waiting[0]! + droneChargePerStep(state, a), 9);
    expect(state.transfer!.stations[0]!.queue).toEqual([1]);
    expect(b.battery).toBe(waiting[1]);
  });

  it('两个充电位：前两架同时充电，第三架排队', () => {
    const state = convoy(2);
    runUntil(state, () => state.drones.every((d) => d.state === DroneState.Charge || d.state === DroneState.TransferQueue));
    const states = state.drones.map((d) => d.state);
    expect(states.filter((s) => s === DroneState.Charge)).toHaveLength(2);
    expect(states.filter((s) => s === DroneState.TransferQueue)).toHaveLength(1);
    expect(chargingAt(state, 0)).toBe(2);
    runUntil(state, () => state.drones.every((d) => d.state === DroneState.Dock));
    expect(state.stats.stranded).toBe(0);
  });

  it('在旁边落地的飞机不占停机位，也不进起降口的队列：station 是 -1', () => {
    const state = convoy(1);
    runUntil(state, () => state.drones.some((d) => d.state === DroneState.TransferQueue));
    for (const d of state.drones) if (d.state === DroneState.TransferQueue || d.state === DroneState.Charge) expect(d.station).toBe(-1);
    expect(state.stations[0]!.queue).toEqual([]);
    expect(state.stations[0]!.occupied).toBe(0);
  });
});

// ---- 派单前的电量检查 ----

/** 直接回站够不够，和经过充电站够不够，用公式独立算：飞机在站里满电 4200，保留 420，悬停余量 150。 */
function expectedEligible(buildingX: number, withTransfer: boolean, transfers: readonly Point[] = [T0]): boolean {
  if (SHOP + (buildingX - SHOP) + HOVER_MARGIN + 420 + buildingX <= 4200) return true;
  if (!withTransfer) return false;
  return transfers.some((t) => SHOP + (buildingX - SHOP) + HOVER_MARGIN + 420 + distance({ x: buildingX, y: 0 }, t) <= 4200 && distance(t, { x: 0, y: 0 }) + 420 <= 4200);
}

describe('派单前的电量检查：满电也直接回不了站的订单，直接回站不够、经充电站够，就算能接', () => {
  it('把楼从近到远一路试：没有充电站时只有直接回站够的能接，有充电站时再加上经充电站够的，每一处都与公式一致', () => {
    const rows: { x: number; plain: boolean; via: boolean }[] = [];
    for (let buildingX = 1500; buildingX <= 3400; buildingX += 20) {
      const plain = lineState(SHOP, buildingX);
      const via = lineState(SHOP, buildingX, [T0]);
      addTrip(plain);
      addTrip(via);
      rows.push({ x: buildingX, plain: buildRound(plain).eligible.length === 1, via: buildRound(via).eligible.length === 1 });
    }
    for (const r of rows) {
      expect(r.plain, `楼 ${r.x}，没有充电站`).toBe(expectedEligible(r.x, false));
      expect(r.via, `楼 ${r.x}，有充电站`).toBe(expectedEligible(r.x, true));
      if (r.plain) expect(r.via).toBe(true);
    }
    expect(rows.some((r) => r.via && !r.plain)).toBe(true);
    expect(rows.some((r) => !r.via)).toBe(true);
  });

  it('边界：刚好够的楼能接，远 1 个距离单位就接不了', () => {
    let lo = 2000;
    let hi = 3000;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (mid + 570 + distance({ x: mid, y: 0 }, T0) <= 4200) lo = mid;
      else hi = mid;
    }
    for (const [buildingX, expected] of [[lo - 0.01, true], [lo + 1, false]] as const) {
      const state = lineState(SHOP, buildingX, [T0]);
      addTrip(state);
      expect(buildRound(state).eligible.length === 1, `楼 ${buildingX}`).toBe(expected);
    }
  });

  it('backReach 是直接回站和飞得到的最近的充电站里较近的一个，没有充电站时就是回站的距离', () => {
    const state = viaState();
    const d = state.drones[0]!;
    expect(backReach(state, d, FAR, 0)).toBeCloseTo(distance({ x: FAR, y: 0 }, T0), 9);
    expect(backReach(state, d, 100, 0)).toBe(100);
    const plain = viaState([]);
    expect(backReach(plain, plain.drones[0]!, FAR, 0)).toBe(FAR);
    expect(hasTransfers(plain)).toBe(false);
  });

  it('已退回的充电站不算', () => {
    const state = viaState();
    state.transfer!.stations[0]!.removed = true;
    expect(hasTransfers(state)).toBe(false);
    addTrip(state);
    expect(buildRound(state).eligible).toEqual([]);
    expect(transferReach(state, state.drones[0]!, FAR, 0)).toBe(Infinity);
  });

  it('派单的预计送达时刻不受充电站影响，什么时候再能接单（整趟用时）把绕路和充电算进去', () => {
    const state = viaState();
    const d = state.drones[0]!;
    const order = addTrip(state);
    const round = buildRound(state);
    // 飞到店的用时，与电量够、没有充电站的同一张订单相同
    const rich = lineState(SHOP, FAR);
    rich.drones[0]!.battery = 99999;
    addTrip(rich);
    const base = buildRound(rich);
    expect(round.ctx.flyTime).toEqual(base.ctx.flyTime);
    // 整趟用时：站到店，店到楼，楼到充电站，充电站到站，加充电的时间
    const toT = distance({ x: FAR, y: 0 }, T0);
    const out = distance(T0, { x: 0, y: 0 });
    const charge = Math.max(0, out + 420 + HOVER_MARGIN - (4200 - SHOP - order.dMB - toT));
    const expected = (SHOP + order.dMB + toT + out) / 110 + (charge / droneChargePerStep(state, d)) * DT;
    expect(charge).toBeGreaterThan(500);
    expect(round.ctx.tripTime()[0]).toBeCloseTo(expected, 9);
    expect(round.ctx.tripTime()[0]).toBeGreaterThan((SHOP + order.dMB + FAR) / 110 + 1);
    expect(base.ctx.tripTime()[0]).toBeCloseTo((SHOP + order.dMB + FAR) / 110, 9);
  });

  it('派单照常：这张单交给这架飞机，飞机送完充电回站，订单送达，没有耗尽', () => {
    const state = viaState();
    const order = addTrip(state);
    expect(dispatchRound(state).dispatched).toEqual([order.id]);
    runUntil(state, () => state.drones[0]!.state === DroneState.Dock && order.status === OrderStatus.Delivered);
    expect(order.status).toBe(OrderStatus.Delivered);
    expect(state.stats.stranded).toBe(0);
  });
});

describe('派单前的电量检查和实际飞行：派单前算得通的单，飞机都回得了站', () => {
  it('在一条线上随机放店、楼和充电站：凡是派单前算得通的单，送完都回得了站，没有一次耗尽', () => {
    const rng = createRng(20261206);
    let viaCount = 0;
    let checked = 0;
    for (let k = 0; k < 160; k++) {
      const shopX = 100 + nextInt(rng, 1500);
      const buildingX = 800 + nextInt(rng, 2400);
      const transfers: Point[] = Array.from({ length: 1 + nextInt(rng, 3) }, () => ({ x: nextInt(rng, 3500), y: nextInt(rng, 1500) - 750 }));
      const state = lineState(shopX, buildingX, transfers);
      const d = state.drones[0]!;
      const order = addTrip(state);
      if (!buildRound(state).eligible.includes(order.id)) continue;
      checked += 1;
      dispatchRound(state);
      runUntil(state, () => order.status === OrderStatus.Delivered && d.state === DroneState.Dock, 4000);
      expect(order.status, `店 ${shopX} 楼 ${buildingX}`).toBe(OrderStatus.Delivered);
      expect(d.state).toBe(DroneState.Dock);
      expect(state.stats.stranded, `店 ${shopX} 楼 ${buildingX} ${JSON.stringify(transfers)}`).toBe(0);
      if (shopX + (buildingX - shopX) + HOVER_MARGIN + 420 + buildingX > 4200) viaCount += 1;
    }
    expect(checked).toBeGreaterThan(60);
    expect(viaCount).toBeGreaterThan(8);
  });

  it('经充电站的那一趟：到站上空时电量是保留的电量加悬停余量，不多不少（充电补到刚好）', () => {
    const rng = createRng(77);
    let n = 0;
    for (let k = 0; k < 120 && n < 12; k++) {
      const buildingX = 2000 + nextInt(rng, 700);
      const state = lineState(SHOP, buildingX, [{ x: 600 + nextInt(rng, 1800), y: nextInt(rng, 800) - 400 }]);
      const d = state.drones[0]!;
      const order = addTrip(state);
      if (!buildRound(state).eligible.includes(order.id)) continue;
      let charged = false;
      let landing = Number.NaN;
      for (let i = 0; i < 4000 && !(d.state === DroneState.Dock && order.status === OrderStatus.Delivered); i++) {
        step(state);
        if (d.state === DroneState.Charge) charged = true;
        if (d.state === DroneState.LandQueue && Number.isNaN(landing)) landing = d.battery;
      }
      if (!charged) continue;
      n += 1;
      expect(landing).toBeCloseTo(420 + HOVER_MARGIN, 6);
    }
    expect(n).toBeGreaterThanOrEqual(8);
  });
});

// ---- 严格规则：只有满电也直接回不了站的订单才借充电站 ----

/** 楼在 1500：满电直接回站要 1000 + 500 + 570 + 1500 = 3570，不超过满电航程 4200。这张订单对满电的飞机不是远途，电量低的飞机也不借充电站。 */
const NEAR = 1500;

describe('满电也直接回不了站（orderNeedsTransfer）：按这种飞机满电的航程、从任一座站出发、它要回的站算', () => {
  it('边界：站到店 + 店到楼 + 悬停余量 + 保留的电量 + 楼回站，正好等于满电航程时不算，多 1 个距离单位就算', () => {
    // 店 1000，楼在 x：1000 + (x - 1000) + 570 + x = 2x + 570 = 4200，x = 1815
    const near = lineState(SHOP, 1815);
    const far = lineState(SHOP, 1816);
    expect(orderNeedsTransfer(near, near.drones[0]!, addTrip(near))).toBe(false);
    expect(orderNeedsTransfer(far, far.drones[0]!, addTrip(far))).toBe(true);
  });

  it('路线上有一张远途订单，这条路线就可以借充电站（routeNeedsTransfer）：只看送达点，取餐点已经过了的也算，空路线不算', () => {
    const world = customWorld('oldStreet', [[SHOP, 0], [SHOP + 50, 0]], [[FAR, 0], [NEAR, 0]]);
    const state = createState({
      scenario: 'oldStreet', drones: 1, extraBays: 1, orderEndStep: 0, rangeFactor: MOUNTAIN_RANGE_FACTOR, capacity: 2,
      rules: { select: 'fifo', zone: 'global', pool: 'any' },
    }, world);
    placeStations(state, [[0, 0]]);
    const far = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 20 });
    const near = addOrder(state, { merchant: 1, building: 1, portion: 1, prepSteps: 20 });
    const d = state.drones[0]!;
    const pick = (o: { id: number }) => ({ kind: 0, order: o.id });
    const drop = (o: { id: number }) => ({ kind: 1, order: o.id });
    expect(orderNeedsTransfer(state, d, far)).toBe(true);
    expect(orderNeedsTransfer(state, d, near)).toBe(false);
    expect(routeNeedsTransfer(state, d, [])).toBe(false);
    expect(routeNeedsTransfer(state, d, [pick(near), drop(near)])).toBe(false);
    expect(routeNeedsTransfer(state, d, [pick(far), drop(far)])).toBe(true);
    expect(routeNeedsTransfer(state, d, [pick(near), pick(far), drop(near), drop(far)])).toBe(true);
    expect(routeNeedsTransfer(state, d, [drop(far)])).toBe(true);
    // 按店和楼的位置算（tripNeedsTransfer）与按订单算（orderNeedsTransfer）一致
    for (const o of [far, near]) {
      expect(tripNeedsTransfer(state, d, state.world.merchants[o.merchant]!, state.world.buildings[o.building]!, o.dMB)).toBe(orderNeedsTransfer(state, d, o));
    }
  });

  it('只看满电的航程：飞机现在电量低不影响，电量多少和这个判断无关', () => {
    const state = lineState(SHOP, NEAR, [T0]);
    const d = state.drones[0]!;
    const order = addTrip(state);
    for (const battery of [4200, 3000, 1500, 100]) {
      d.battery = battery;
      expect(orderNeedsTransfer(state, d, order)).toBe(false);
    }
    const far = viaState();
    far.drones[0]!.battery = 99999;
    expect(orderNeedsTransfer(far, far.drones[0]!, addTrip(far))).toBe(true);
  });

  it('按这架飞机自己的航程：货运无人机（满电 6720，保留 672）直接回得了站的订单，普通无人机要借充电站', () => {
    // 楼在 2200：普通无人机 1000 + 1200 + 570 + 2200 = 4970 > 4200，货运无人机 1000 + 1200 + 150 + 672 + 2200 = 5222 <= 6720
    const state = viaState();
    const normal = state.drones[0]!;
    const cargo = makeDrone(state, 1, state.stations[0]!, 'cargo');
    const order = addTrip(state);
    expect(orderNeedsTransfer(state, normal, order)).toBe(true);
    expect(orderNeedsTransfer(state, cargo, order)).toBe(false);
    // 长续航电池让满电航程变长：满电 4200 乘 1.5 = 6300，普通无人机也直接回得了站
    state.equipment.batteryFactor = 1.5;
    expect(droneBatteryCapacity(state, normal)).toBe(6300);
    expect(orderNeedsTransfer(state, normal, order)).toBe(false);
  });

  it('从哪座站出发都不行才算：只要有一座站的满电飞机直接回得了站，订单就不是远途，哪座站的飞机都不借充电站', () => {
    // 西站 (0, 0)，东站 (4000, 0)，店 3200，楼 3900。西站出发 3200 + 700 + 570 + 3900 = 8370 不行，东站出发 800 + 700 + 570 + 100 = 2170，行
    const make = (stations: [number, number][], shopX: number, buildingX: number): SimState => {
      const world = customWorld('oldStreet', [[shopX, 0]], [[buildingX, 0]]);
      const state = createState({
        scenario: 'threeDistricts', layout: 'default', drones: stations.length, extraBays: 1, orderEndStep: 0, rangeFactor: MOUNTAIN_RANGE_FACTOR, keepHistory: true,
        rules: { select: 'fifo', zone: 'global', pool: 'single' },
      }, world);
      placeStations(state, stations);
      return state;
    };
    const state = make([[0, 0], [4000, 0]], 3200, 3900);
    const order = addTrip(state);
    expect(orderNeedsTransfer(state, state.drones[0]!, order)).toBe(false);
    expect(orderNeedsTransfer(state, state.drones[1]!, order)).toBe(false);
    // 两座站相距 6000，店和楼在中间：哪座站出发都是 3000 + 0 + 570 + 3000 = 6570，都不行，是远途
    const both = make([[0, 0], [6000, 0]], 3000, 3000);
    const bothOrder = addTrip(both);
    expect(orderNeedsTransfer(both, both.drones[0]!, bothOrder)).toBe(true);
    expect(orderNeedsTransfer(both, both.drones[1]!, bothOrder)).toBe(true);
    // 站被退回之后不算：只剩西站，上面那张订单就是远途
    state.stations[1]!.removed = true;
    expect(orderNeedsTransfer(state, state.drones[0]!, order)).toBe(true);
  });

  it('回站的路程按回站规则：回原站是回出发的那座站，就近降落是回它能选的站里最近的一座', () => {
    // 西站 (0, 0)，东站 (3000, 0)，店 500，楼 2800。回原站：西站出发 500 + 2300 + 570 + 2800 = 6170，东站出发 2500 + 2300 + 570 + 200 = 5570，都不行，是远途。
    // 就近降落：西站出发，飞到店 500，飞到楼 2300，回最近的东站（离楼 200）：500 + 2300 + 570 + 200 = 3570，行，不是远途
    const make = (rule: 'home' | 'nearest'): SimState => {
      const world = customWorld('oldStreet', [[500, 0]], [[2800, 0]]);
      const state = createState({
        scenario: 'threeDistricts', layout: 'default', drones: 2, extraBays: 1, orderEndStep: 0, rangeFactor: MOUNTAIN_RANGE_FACTOR, keepHistory: true,
        returnRule: rule, rules: { select: 'fifo', zone: 'global', pool: 'single' },
      }, world);
      placeStations(state, [[0, 0], [3000, 0]]);
      return state;
    };
    const home = make('home');
    const homeOrder = addTrip(home);
    expect(orderNeedsTransfer(home, home.drones[0]!, homeOrder)).toBe(true);
    expect(orderNeedsTransfer(home, home.drones[1]!, homeOrder)).toBe(true);
    const nearest = make('nearest');
    const nearestOrder = addTrip(nearest);
    expect(orderNeedsTransfer(nearest, nearest.drones[0]!, nearestOrder)).toBe(false);
    expect(orderNeedsTransfer(nearest, nearest.drones[1]!, nearestOrder)).toBe(false);
  });
});

describe('电量低、但满电直接回得了站的订单，不借充电站', () => {
  it('派单前：电量低的飞机不能接这张订单，没有充电站时一样，订单留在待派队列里', () => {
    for (const transfers of [[T0], []]) {
      const state = lineState(SHOP, NEAR, transfers);
      const d = state.drones[0]!;
      const order = addTrip(state);
      // 电量 2600：直接回站要 1000 + 500 + 570 + 1500 = 3570，不够。经 T0（离楼 316）只要 2386，够。按没有限飞的老规则，这张订单能接
      d.battery = 2600;
      expect(1000 + 500 + 570 + distance({ x: NEAR, y: 0 }, T0)).toBeLessThanOrEqual(2600);
      expect(buildRound(state).eligible).toEqual([]);
      expect(dispatchRound(state).dispatched).toEqual([]);
      expect(order.status).toBe(OrderStatus.Pending);
    }
  });

  it('飞机在站里充电，电量够直接回站了才接，送完直接回站，从头到尾不去充电站', () => {
    const state = lineState(SHOP, NEAR, [T0]);
    const d = state.drones[0]!;
    const order = addTrip(state);
    d.battery = 2600;
    let dispatchedAt = -1;
    for (let i = 0; i < 3000 && !(order.status === OrderStatus.Delivered && d.state === DroneState.Dock); i++) {
      step(state);
      if (dispatchedAt < 0 && order.status === OrderStatus.Assigned) dispatchedAt = state.step;
      expect(d.transfer, `第 ${state.step} 步`).toBeUndefined();
      expect(d.farTrip).toBeUndefined();
    }
    expect(order.status).toBe(OrderStatus.Delivered);
    // 充到 3570 才派：从 2600 每步充 30，约 33 步
    expect(dispatchedAt).toBeGreaterThanOrEqual(Math.ceil((3570 - 2600) / 30));
    expect(state.stats.stranded).toBe(0);
    expect(state.transfer!.stations[0]!.queue).toEqual([]);
  });

  it('同样电量低的飞机，远途的订单能接：电量够飞到充电站就行', () => {
    const state = viaState();
    const d = state.drones[0]!;
    const order = addTrip(state);
    // 楼在 2200：满电直接回站 4970 > 4200，是远途。电量 3800：1000 + 1200 + 570 + 1005 = 3775，够
    d.battery = 3800;
    expect(buildRound(state).eligible).toEqual([order.id]);
    d.battery = 3700;
    expect(buildRound(state).eligible).toEqual([]);
  });

  it('飞机的 farTrip：派单时记下远途，送完单清掉，近途不记', () => {
    const far = viaState();
    const near = lineState(SHOP, NEAR, [T0]);
    const farDrone = far.drones[0]!;
    const nearDrone = near.drones[0]!;
    const farOrder = addTrip(far);
    const nearOrder = addTrip(near);
    dispatchRound(far);
    dispatchRound(near);
    expect(farOrder.status).toBe(OrderStatus.Assigned);
    expect(nearOrder.status).toBe(OrderStatus.Assigned);
    expect(farDrone.farTrip).toBe(true);
    expect(nearDrone.farTrip).toBeUndefined();
    runUntil(far, () => farOrder.status === OrderStatus.Delivered);
    expect(farDrone.farTrip).toBeUndefined();
    expect(farDrone.transfer).toBe(0);
    runUntil(far, () => farDrone.state === DroneState.Dock);
    expect(farDrone.farTrip).toBeUndefined();
  });

  it('远途订单在起飞前被取消：路线空了，飞机回到停机位，farTrip 一起清掉', () => {
    const state = viaState();
    const d = state.drones[0]!;
    const order = addTrip(state);
    dispatchRound(state);
    expect(d.farTrip).toBe(true);
    expect(d.state).toBe(DroneState.TakeoffQueue);
    dropFromRoute(state, d, order.id, state.step);
    expect(d.route).toEqual([]);
    expect(d.state).toBe(DroneState.Dock);
    expect(d.farTrip).toBeUndefined();
  });

  it('送完单直接回站：近途的一趟等出餐多悬停了，剩下的电不到「回站的路程加保留的电量」，也直接回站，不借充电站', () => {
    // 店在 300，出餐要 100 步，飞机 35 步就到，悬停 65 步耗电 195，比悬停余量 150 多。楼在 x：派单前 300 + (x - 300) + 570 + x <= 4200
    let hit = 0;
    for (let buildingX = 1760; buildingX <= 1815; buildingX += 5) {
      const state = lineState(300, buildingX, [T0]);
      const order = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 100 });
      const d = state.drones[0]!;
      expect(buildRound(state).eligible).toEqual([order.id]);
      runUntil(state, () => order.status === OrderStatus.Delivered);
      expect(d.farTrip).toBeUndefined();
      const short = d.battery + distance(d, { x: buildingX, y: 0 }) < buildingX + 420 + 1;
      // 送达那一步里已经朝站飞出了一步，所以拿「电量加飞出的路」比较
      expect(d.transfer).toBeUndefined();
      runUntil(state, () => d.state === DroneState.Dock);
      expect(d.transfer).toBeUndefined();
      expect(d.state).toBe(DroneState.Dock);
      expect(state.stats.stranded).toBe(0);
      if (short) hit += 1;
    }
    // 至少有几处楼的位置，剩下的电确实比「回站的路程加保留的电量」少，直接回站动了保留的电量，没有耗尽
    expect(hit).toBeGreaterThanOrEqual(3);
  });

  it('限飞区里一样：电量低的飞机，近途的订单预测的电量按直接回站算，接不了。远途的订单按经充电站算，接得了', () => {
    const BLOCK = { x0: 9000, y0: 9000, x1: 9100, y1: 9100, start: 0, end: 3600 };
    const make = (buildingX: number): SimState => {
      const world = customWorld('oldStreet', [[SHOP, 0]], [[buildingX, 0]]);
      const state = createState({
        scenario: 'oldStreet', drones: 1, extraBays: 1, orderEndStep: 0, rangeFactor: MOUNTAIN_RANGE_FACTOR, keepHistory: true,
        rules: { select: 'fifo', zone: 'global', pool: 'single' }, dailyRestriction: { ...BLOCK },
      }, world);
      placeStations(state, [[0, 0]]);
      attachTransfers(state, { stations: [T0] });
      return state;
    };
    const nearState = make(NEAR);
    const farState = make(FAR);
    const nearOrder = addTrip(nearState);
    const farOrder = addTrip(farState);
    nearState.drones[0]!.battery = 2600;
    farState.drones[0]!.battery = 3800;
    const nearRoute = predictRestrictedRoute(nearState, nearState.drones[0]!, stopsForOrder(nearOrder), 0)!;
    const farRoute = predictRestrictedRoute(farState, farState.drones[0]!, stopsForOrder(farOrder), 0)!;
    // 近途：整趟耗电是直接回站的 3570，电量 2600 不够。远途：经充电站的 3775，电量 3800 够
    expect(nearRoute.energy).toBeCloseTo(1000 + 500 + 150 + 1500 + 420, 6);
    expect(nearRoute.energy).toBeGreaterThan(2600);
    expect(farRoute.energy).toBeCloseTo(1000 + 1200 + distance({ x: FAR, y: 0 }, T0) + HOVER_MARGIN + 420, 6);
    expect(farRoute.energy).toBeLessThanOrEqual(3800);
    expect(buildRound(nearState).eligible).toEqual([]);
    expect(buildRound(farState).eligible).toEqual([farOrder.id]);
  });

  it('就近降落：电量低、够不着任何一座站的飞机，近途的订单派不了，远途的能派（不预约）', () => {
    const make = (shopX: number, buildingX: number): SimState => {
      const world = customWorld('oldStreet', [[shopX, 0]], [[buildingX, 0]]);
      const state = createState({
        scenario: 'threeDistricts', layout: 'default', drones: 2, extraBays: 1, orderEndStep: 0, rangeFactor: MOUNTAIN_RANGE_FACTOR, keepHistory: true,
        returnRule: 'nearest', rules: { select: 'fifo', zone: 'global', pool: 'single' },
      }, world);
      placeStations(state, [[0, 0], [4000, 0]]);
      attachTransfers(state, { stations: [{ x: 1500, y: 50 }] });
      return state;
    };
    // 近途：店 500，楼 1800，西站出发 500 + 1300 + 570 + 1800（最近的站是西站）= 4170 <= 4200。电量 3000，送完剩下 3000 - 1800 - 570 = 630，离最近的站 1800，飞不到，经充电站（离楼 304）够
    const near = make(500, 1800);
    const nearOrder = addTrip(near);
    near.drones[0]!.battery = 3000;
    const nearRoute = [{ kind: 0, order: nearOrder.id }, { kind: 1, order: nearOrder.id }];
    expect(orderNeedsTransfer(near, near.drones[0]!, nearOrder)).toBe(false);
    expect(landingPlan(near, near.drones[0]!, nearRoute)).toBeNull();
    expect(dispatchRound(near).dispatched).toEqual([]);
    // 远途：店 500，楼 2500（离最近的东站 1500），西站出发 500 + 2000 + 570 + 1500 = 4570 > 4200
    const far = make(500, 2500);
    const farOrder = addTrip(far);
    expect(orderNeedsTransfer(far, far.drones[0]!, farOrder)).toBe(true);
    expect(landingPlan(far, far.drones[0]!, [{ kind: 0, order: farOrder.id }, { kind: 1, order: farOrder.id }])).toEqual({ reserve: null });
    expect(dispatchRound(far).dispatched).toEqual([farOrder.id]);
    expect(far.drones[0]!.farTrip).toBe(true);
  });
});

describe('合单：路线上有一张满电也直接回不了站的订单，别的订单顺路一起送，直接回站不够电也能插', () => {
  /** 载量 2，顺路合并，两家店 (1000, 0)、(1050, 0)，两栋楼在 b1、b2。 */
  function pooled(b1: number, b2: number, transfers: readonly Point[] = [T0]): SimState {
    const world = customWorld('oldStreet', [[SHOP, 0], [SHOP + 50, 0]], [[b1, 0], [b2, 0]]);
    const state = createState({
      scenario: 'oldStreet', drones: 1, extraBays: 1, orderEndStep: 0, rangeFactor: MOUNTAIN_RANGE_FACTOR, capacity: 2,
      rules: { select: 'fifo', zone: 'global', pool: 'any' },
    }, world);
    placeStations(state, [[0, 0]]);
    if (transfers.length > 0) attachTransfers(state, { stations: transfers });
    return state;
  }
  const insert = (state: SimState, order: ReturnType<typeof addOrder>) => bestInsertion(state, makeDrafts(state), order, state.step, getPoolRule('any'), getZoneRule('global'));

  it('路线上有远途订单：近途的订单插进去，直接回站不够电，经充电站够，能插', () => {
    // 第一张订单楼在 2200，是远途。第二张楼在 1700，满电直接回站 1050 + 650 + 570 + 1700 = 3970，近途
    const state = pooled(FAR, 1700);
    const first = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 20 });
    expect(dispatchRound(state).dispatched).toEqual([first.id]);
    expect(state.drones[0]!.farTrip).toBe(true);
    const second = addOrder(state, { merchant: 1, building: 1, portion: 1, prepSteps: 20 });
    expect(orderNeedsTransfer(state, state.drones[0]!, second)).toBe(false);
    const choice = insert(state, second);
    expect(choice).not.toBeNull();
    // 路线要的电量：总路程加最后一个送达点到充电站的路程，直接回站放不下
    const battery = state.drones[0]!.battery;
    let x = state.drones[0]!.x;
    let total = 0;
    const shopsX = [SHOP, SHOP + 50];
    const buildingsX = [FAR, 1700];
    for (const stop of choice!.route) {
      const order = orderById(state, stop.order)!;
      const px = stop.kind === 0 ? shopsX[order.merchant]! : buildingsX[order.building]!;
      total += Math.abs(px - x);
      x = px;
    }
    expect(total + x + HOVER_MARGIN + 420).toBeGreaterThan(battery);
    expect(total + distance({ x, y: 0 }, T0) + HOVER_MARGIN + 420).toBeLessThanOrEqual(battery);
  });

  it('路线上都是近途订单：电量低的飞机，插进去直接回站不够电，不借充电站，插不了。电量够直接回站时能插', () => {
    // 两张订单楼在 1500 和 1700，满电直接回站都够（3570、3970）
    const state = pooled(NEAR, 1700);
    const first = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 20 });
    expect(dispatchRound(state).dispatched).toEqual([first.id]);
    const d = state.drones[0]!;
    expect(d.farTrip).toBeUndefined();
    const second = addOrder(state, { merchant: 1, building: 1, portion: 1, prepSteps: 20 });
    expect(insert(state, second)).not.toBeNull();
    // 电量低：整条路线 1000 + 50 + 450 + 200 = 1700，直接回站要 1700 + 150 + 420 + 1700 = 3970，经 T0（离楼 1700 约 510）要 2780
    d.battery = 3300;
    expect(insert(state, second)).toBeNull();
    // 同样的路线、同样的电量，如果飞机这一趟已经是远途，经充电站够就能插：规则看的是路线，不看电量
    d.farTrip = true;
    expect(insert(state, second)).not.toBeNull();
  });

  it('派出的路线有远途订单，近途订单插进去之后整趟走完：送完经充电站充电回站，没有耗尽', () => {
    const state = pooled(FAR, 1700);
    const first = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 20 });
    dispatchRound(state);
    const second = addOrder(state, { merchant: 1, building: 1, portion: 1, prepSteps: 20 });
    dispatchRound(state);
    expect(second.status).toBe(OrderStatus.Assigned);
    expect(second.drone).toBe(0);
    runUntil(state, () => first.status === OrderStatus.Delivered && second.status === OrderStatus.Delivered && state.drones[0]!.state === DroneState.Dock, 5000);
    expect(first.status).toBe(OrderStatus.Delivered);
    expect(second.status).toBe(OrderStatus.Delivered);
    expect(state.stats.stranded).toBe(0);
  });
});

describe('每一处用同一个判断：随机的店、楼、电量，派单前的检查、限飞区里的预测、实际飞行都与公式一致', () => {
  it('没有限飞的检查、限飞区里的预测和独立的公式三者一致。去了充电站的订单都是满电也直接回不了站的，没有一架耗尽', () => {
    const rng = createRng(20261207);
    const BLOCK = { x0: 9000, y0: 9000, x1: 9100, y1: 9100, start: 0, end: 3600 };
    let accepted = 0;
    let rejectedByStrict = 0;
    let visited = 0;
    for (let k = 0; k < 700; k++) {
      const shopX = 100 + nextInt(rng, 1500);
      const buildingX = 600 + nextInt(rng, 2600);
      const battery = 800 + nextInt(rng, 3401);
      const transfers: Point[] = Array.from({ length: 1 + nextInt(rng, 2) }, () => ({ x: nextInt(rng, 3200), y: nextInt(rng, 1200) - 600 }));
      const build = (restricted: boolean): SimState => {
        const world = customWorld('oldStreet', [[shopX, 0]], [[buildingX, 0]]);
        const state = createState({
          scenario: 'oldStreet', drones: 1, extraBays: 1, orderEndStep: 0, rangeFactor: MOUNTAIN_RANGE_FACTOR, keepHistory: true,
          rules: { select: 'fifo', zone: 'global', pool: 'single' }, ...(restricted ? { dailyRestriction: { ...BLOCK } } : {}),
        }, world);
        placeStations(state, [[0, 0]]);
        attachTransfers(state, { stations: transfers });
        state.drones[0]!.battery = battery;
        return state;
      };
      const plain = build(false);
      const timed = build(true);
      const order = addTrip(plain);
      addTrip(timed);
      // 独立的公式：满电直接回站不够才是远途，远途时经充电站（补满之后飞得回站的、飞得到的）也行
      const trip = shopX + Math.abs(buildingX - shopX) + HOVER_MARGIN + 420;
      const direct = trip + buildingX <= battery;
      const far = trip + buildingX > 4200;
      const via = transfers.some((t) => trip + distance({ x: buildingX, y: 0 }, t) <= battery && distance(t, { x: 0, y: 0 }) + 420 <= 4200);
      const expected = direct || (far && via);
      const got = buildRound(plain).eligible.length === 1;
      const gotTimed = buildRound(timed).eligible.length === 1;
      expect(got, `店 ${shopX} 楼 ${buildingX} 电量 ${battery} ${JSON.stringify(transfers)}`).toBe(expected);
      expect(gotTimed, `限飞区里的预测：店 ${shopX} 楼 ${buildingX} 电量 ${battery}`).toBe(expected);
      if (direct === false && far === false && via) rejectedByStrict += 1;
      if (!expected) continue;
      accepted += 1;
      dispatchRound(plain);
      expect(orderNeedsTransfer(plain, plain.drones[0]!, order)).toBe(far);
      let went = false;
      for (let i = 0; i < 4000 && !(order.status === OrderStatus.Delivered && plain.drones[0]!.state === DroneState.Dock); i++) {
        step(plain);
        if (plain.drones[0]!.transfer !== undefined) went = true;
      }
      expect(order.status).toBe(OrderStatus.Delivered);
      expect(plain.stats.stranded, `店 ${shopX} 楼 ${buildingX} 电量 ${battery}`).toBe(0);
      // 去了充电站的一趟，订单一定是满电也直接回不了站的
      if (went) {
        visited += 1;
        expect(far).toBe(true);
      }
    }
    expect(accepted).toBeGreaterThan(100);
    expect(rejectedByStrict).toBeGreaterThan(10);
    expect(visited).toBeGreaterThan(10);
  });
});

// ---- 合单 ----

describe('合单插入用同一套电量检查', () => {
  it('把一张订单插进已有任务的飞机的路线：回站不够、经充电站够时能插，没有充电站时插不了', () => {
    // 载量 2，顺路合并。第一张订单楼在 1700，第二张楼在 2200
    const make = (transfers: readonly Point[]) => {
      const world = customWorld('oldStreet', [[SHOP, 0], [SHOP + 50, 0]], [[1700, 0], [FAR, 0]]);
      const state = createState({
        scenario: 'oldStreet', drones: 1, extraBays: 1, orderEndStep: 0, rangeFactor: MOUNTAIN_RANGE_FACTOR, capacity: 2,
        rules: { select: 'fifo', zone: 'global', pool: 'any' },
      }, world);
      placeStations(state, [[0, 0]]);
      if (transfers.length > 0) attachTransfers(state, { stations: transfers });
      return state;
    };
    for (const transfers of [[T0], []]) {
      const state = make(transfers);
      const first = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 20 });
      expect(dispatchRound(state).dispatched).toEqual([first.id]);
      const second = addOrder(state, { merchant: 1, building: 1, portion: 1, prepSteps: 20 });
      const choice = bestInsertion(state, makeDrafts(state), second, state.step, getPoolRule('any'), getZoneRule('global'));
      if (transfers.length === 0) {
        expect(choice).toBeNull();
        continue;
      }
      expect(choice).not.toBeNull();
      // 插进去之后整条路线要的电量，独立算一遍：路线的总路程，加最后一个点到最近的、飞得到的充电站的路程，加悬停余量和保留的电量
      const shopsX = [SHOP, SHOP + 50];
      const buildingsX = [1700, FAR];
      let x = state.drones[0]!.x;
      let total = 0;
      for (const stop of choice!.route) {
        const order = orderById(state, stop.order)!;
        const px = stop.kind === 0 ? shopsX[order.merchant]! : buildingsX[order.building]!;
        total += Math.abs(px - x);
        x = px;
      }
      const battery = state.drones[0]!.battery;
      expect(total + distance({ x, y: 0 }, T0) + HOVER_MARGIN + 420).toBeLessThanOrEqual(battery);
      expect(total + x + HOVER_MARGIN + 420).toBeGreaterThan(battery);
    }
  });
});

// ---- 限飞 ----

describe('每天定时的限飞：到充电站和回站的路程按绕飞算', () => {
  /** 限飞区在楼和充电站之间，挡住楼到充电站的直线，但不挡站、店、楼在 x 轴上的那条路。限飞时段是一整天。 */
  const BLOCK = { x0: 1550, y0: 20, x1: 1650, y1: 700, start: 0, end: 3600 };
  const TR: Point = { x: 1200, y: 500 };

  function restrictedState(transfers: readonly Point[]): SimState {
    const world = customWorld('oldStreet', [[SHOP, 0]], [[FAR, 0]]);
    const state = createState({
      scenario: 'oldStreet', drones: 1, extraBays: 1, orderEndStep: 0, rangeFactor: MOUNTAIN_RANGE_FACTOR, keepHistory: true,
      rules: { select: 'fifo', zone: 'global', pool: 'single' }, dailyRestriction: { ...BLOCK },
    }, world);
    placeStations(state, [[0, 0]]);
    if (transfers.length > 0) attachTransfers(state, { stations: transfers });
    return state;
  }

  it('预测的整趟耗电里，到充电站的一段取绕飞的路程，回站的时刻把充电的时间算进去', () => {
    const state = restrictedState([TR]);
    const d = state.drones[0]!;
    const order = addTrip(state);
    const route = predictRestrictedRoute(state, d, stopsForOrder(order), state.step)!;
    expect(route).not.toBeNull();
    const stepDistance = droneStepDistance(state, d);
    const leg = planFlightLeg(state, state.world.buildings[0]!, TR, 0, stepDistance)!;
    expect(leg.kind).toBe('detour');
    expect(leg.distance).toBeGreaterThan(distance({ x: FAR, y: 0 }, TR) + 100);
    // 整趟耗电 = 站到店 + 店到楼 + 楼到充电站（绕飞）+ 悬停余量 + 保留的电量
    expect(route.energy).toBeCloseTo(SHOP + (FAR - SHOP) + leg.distance + HOVER_MARGIN + 420, 6);
    // 回站的时刻：飞到充电站，充电，再飞回站
    const out = distance(TR, { x: 0, y: 0 });
    const charge = distance(TR, { x: 0, y: 0 }) + 420 + HOVER_MARGIN - (4200 - FAR - leg.distance);
    expect(charge).toBeGreaterThan(100);
    expect(route.backArrival).toBeGreaterThanOrEqual(route.finish + Math.ceil(leg.distance / stepDistance) + Math.ceil(charge / 30) + Math.ceil(out / stepDistance) - 1);
  });

  it('有充电站才接得了：直接回站要 4970，经绕飞的路程到充电站只要 3800 左右', () => {
    const withTransfer = restrictedState([TR]);
    const plain = restrictedState([]);
    for (const state of [withTransfer, plain]) addTrip(state);
    expect(buildRound(withTransfer).eligible).toEqual([0]);
    expect(buildRound(plain).eligible).toEqual([]);
  });

  it('送完单经充电站充电再回站，绕开限飞区，没有电量耗尽，到站上空时电量是保留的电量加悬停余量', () => {
    const state = restrictedState([TR]);
    const d = state.drones[0]!;
    const order = addTrip(state);
    expect(dispatchRound(state).dispatched).toEqual([order.id]);
    let charged = false;
    let landing = Number.NaN;
    let detoured = false;
    for (let i = 0; i < 3500 && !(order.status === OrderStatus.Delivered && d.state === DroneState.Dock); i++) {
      step(state);
      if (d.state === DroneState.Charge) charged = true;
      if (d.state === DroneState.Fly && d.transfer !== undefined && (d.tx !== TR.x || d.ty !== TR.y)) detoured = true;
      if (d.state === DroneState.LandQueue && Number.isNaN(landing)) landing = d.battery;
    }
    expect(charged).toBe(true);
    expect(detoured).toBe(true);
    expect(state.stats.stranded).toBe(0);
    expect(order.status).toBe(OrderStatus.Delivered);
    expect(landing).toBeCloseTo(420 + HOVER_MARGIN, 6);
  });

  it('限飞区离得很远、一直没有起作用时，派单的结果与不带限飞区的状态一致', () => {
    const far = { x0: 9000, y0: 9000, x1: 9100, y1: 9100, start: 0, end: 3600 };
    const make = (restriction: boolean) => {
      const world = customWorld('oldStreet', [[SHOP, 0]], [[FAR, 0]]);
      const state = createState({
        scenario: 'oldStreet', drones: 1, extraBays: 1, orderEndStep: 0, rangeFactor: MOUNTAIN_RANGE_FACTOR, keepHistory: true,
        rules: { select: 'fifo', zone: 'global', pool: 'single' }, ...(restriction ? { dailyRestriction: far } : {}),
      }, world);
      placeStations(state, [[0, 0]]);
      attachTransfers(state, { stations: [T0] });
      addTrip(state);
      return state;
    };
    const timed = make(true);
    const plain = make(false);
    expect(buildRound(timed).eligible).toEqual(buildRound(plain).eligible);
    const a = predictRestrictedRoute(timed, timed.drones[0]!, stopsForOrder(timed.orders[0]!), 0)!;
    expect(a.energy).toBeCloseTo(SHOP + (FAR - SHOP) + distance({ x: FAR, y: 0 }, T0) + HOVER_MARGIN + 420, 6);
    for (let i = 0; i < 1500; i++) {
      step(timed);
      step(plain);
    }
    expect(timed.drones[0]!.battery).toBeCloseTo(plain.drones[0]!.battery, 6);
    expect(timed.orders[0]!.tDeliver).toBe(plain.orders[0]!.tDeliver);
  });
});

// ---- 货运无人机 ----

describe('货运无人机：按它自己的航程、保留的电量和充电功率算', () => {
  it('货运无人机满电 6720，保留 672，每步充 48：同样的位置普通无人机要经充电站，货运无人机电量多时直接回站，电量少时充电补到自己的目标', () => {
    const state = viaState();
    const normal = state.drones[0]!;
    const cargo = makeDrone(state, 1, state.stations[0]!, 'cargo');
    expect([droneBatteryCapacity(state, cargo), droneReserve(state, cargo), droneChargePerStep(state, cargo)]).toEqual([6720, 672, 48]);
    const station = state.stations[0]!;
    const atBuilding = { x: FAR, y: 0 };
    expect(returnOption(state, normal, atBuilding, station, 2000, 0)?.transfer).toBe(0);
    expect(returnOption(state, cargo, atBuilding, station, 3000, 0)?.transfer).toBe(-1);
    const option = returnOption(state, cargo, atBuilding, station, 2000, 0)!;
    expect(option.transfer).toBe(0);
    const atT = 2000 - distance(atBuilding, T0);
    expect(option.charge).toBeCloseTo(distance(T0, { x: 0, y: 0 }) + 672 + HOVER_MARGIN - atT, 9);
    expect(backReach(state, cargo, 100, 0)).toBe(100);
  });

  it('货运无人机充电时每步充 48，到站上空时电量正好是它自己的保留电量 672 加悬停余量', () => {
    // 楼在 3300：货运无人机满电 6720，直接回站要 1000 + 2300 + 150 + 672 + 3300 = 7422，满电也不够，所以这张订单对它是远途，可以借充电站
    const state = lineState(SHOP, 3300, [T0]);
    const station = state.stations[0]!;
    state.drones.length = 0;
    station.occupied = 0;
    const cargo = makeDrone(state, 0, station, 'cargo');
    state.drones.push(cargo);
    station.occupied += 2;
    const order = addTrip(state);
    // 经充电站：1000 + 2300 + 150 + 672 + 2102 = 6224，够，所以接得了。普通无人机（满电 4200）远远不够
    expect(buildRound(state).eligible).toEqual([order.id]);
    expect(orderNeedsTransfer(state, cargo, order)).toBe(true);
    dispatchRound(state);
    expect(cargo.farTrip).toBe(true);
    let previous = -1;
    let charged = 0;
    let landing = Number.NaN;
    for (let i = 0; i < 3000 && !(order.status === OrderStatus.Delivered && cargo.state === DroneState.Dock); i++) {
      step(state);
      if (cargo.state === DroneState.Charge) {
        if (previous >= 0) expect(cargo.battery - previous).toBeCloseTo(48, 9);
        previous = cargo.battery;
        charged += 1;
      } else previous = -1;
      if (cargo.state === DroneState.LandQueue && Number.isNaN(landing)) landing = cargo.battery;
    }
    expect(charged).toBeGreaterThan(5);
    expect(landing).toBeCloseTo(672 + HOVER_MARGIN, 6);
    expect(order.status).toBe(OrderStatus.Delivered);
    expect(state.stats.stranded).toBe(0);
  });
});

// ---- 就近降落 ----

describe('就近降落：按选中的站算', () => {
  /** 两座站：西边的 (0, 0) 和东边的 (4000, 0)，各一架飞机。店 500，楼 2500，充电站 (1500, 50)（withTransfer 为假时没有）。 */
  function twoStations(rule: 'home' | 'nearest', withTransfer = true): SimState {
    const world = customWorld('oldStreet', [[500, 0]], [[2500, 0]]);
    const state = createState({
      scenario: 'threeDistricts', layout: 'default', drones: 2, extraBays: 1, orderEndStep: 0, rangeFactor: MOUNTAIN_RANGE_FACTOR, keepHistory: true,
      returnRule: rule, rules: { select: 'fifo', zone: 'global', pool: 'single' },
    }, world);
    placeStations(state, [[0, 0], [4000, 0]]);
    if (withTransfer) attachTransfers(state, { stations: [{ x: 1500, y: 50 }] });
    return state;
  }

  it('就近降落要在派单时保证有降落的站：两座站都够不着的飞机，没有充电站时这一趟不能派，有充电站时能派，不预约', () => {
    for (const withTransfer of [false, true]) {
      const state = twoStations('nearest', withTransfer);
      const order = addTrip(state);
      const route = [{ kind: 0, order: order.id }, { kind: 1, order: order.id }];
      const plan = landingPlan(state, state.drones[0]!, route);
      // 路线 2500，送完剩下 4200 - 2500 - 150 - 420 = 1130，离最近的站（东站）1500，飞不到
      expect(plan).toEqual(withTransfer ? { reserve: null } : null);
      expect(dispatchRound(state).dispatched).toEqual(withTransfer ? [order.id] : []);
    }
  });

  it('回原站时：东边的站更近也不去，直接回站不够就经充电站回原来的西站', () => {
    const state = twoStations('home');
    const order = addTrip(state);
    const round = buildRound(state);
    expect(round.eligible).toEqual([order.id]);
    dispatchRound(state);
    const d = state.drones[0]!;
    expect(d.route.length).toBeGreaterThan(0);
    runUntil(state, () => d.transfer !== undefined);
    expect(d.target).toBe(0);
    const reach = distance({ x: 1500, y: 50 }, { x: 0, y: 0 }) + 420 + HOVER_MARGIN;
    runUntil(state, () => d.state === DroneState.Fly && d.transfer === undefined && d.returning);
    expect(d.battery).toBeLessThanOrEqual(reach + 1e-6);
    runUntil(state, () => d.state === DroneState.Dock && order.status === OrderStatus.Delivered);
    expect(d.home).toBe(0);
    expect(state.stats.stranded).toBe(0);
  });

  it('就近降落时：最近的站是东站，直接回东站不够电就经充电站充电，补到够飞回东站，落在东站', () => {
    const state = twoStations('nearest');
    const order = addTrip(state);
    // 派单前：回最近的站（东站，1500）直接要 500 + 2000 + 570 + 1500 = 4570，不够。充电站 1001，够
    expect(buildRound(state).eligible).toEqual([order.id]);
    dispatchRound(state);
    const d = state.drones[0]!;
    runUntil(state, () => d.transfer !== undefined);
    expect(d.target).toBe(1);
    // 充电的目标是飞回东站的路程加保留的电量和悬停余量，不是回西站的
    runUntil(state, () => d.state === DroneState.Charge);
    const toEast = distance({ x: 1500, y: 50 }, { x: 4000, y: 0 }) + 420 + HOVER_MARGIN;
    runUntil(state, () => d.state !== DroneState.Charge);
    expect(d.battery + distance(d, { x: 1500, y: 50 })).toBeCloseTo(toEast, 6);
    runUntil(state, () => d.state === DroneState.Dock && order.status === OrderStatus.Delivered);
    expect(d.home).toBe(1);
    expect(state.stats.stranded).toBe(0);
  });

  it('派单前的检查：就近降落时补完电要能飞到每一座站，所以只有一座站够不着的充电站不算', () => {
    const state = twoStations('nearest');
    const d = state.drones[0]!;
    // 离西站 4300 的充电站，补满也飞不回西站（4300 + 420 > 4200）
    attachTransfers(createState({}), { stations: [] });
    state.transfer!.stations.push({ id: 1, x: -4300, y: 0, slots: 2, queue: [] });
    expect(transferReach(state, d, 2500, 0)).toBeCloseTo(distance({ x: 2500, y: 0 }, { x: 1500, y: 50 }), 9);
    state.transfer!.stations.shift();
    expect(transferReach(state, d, 2500, 0)).toBe(Infinity);
  });
});

// ---- 返程接单 ----

describe('返程接单：补完电在回站路上时照常算回站路上的飞机', () => {
  it('去充电站的路上、在充电站排队和充电时不能接新单，补完电飞回站的路上可以', () => {
    const state = viaState([T0], { drones: 2, extraBays: 0 });
    state.equipment.airPickup = true;
    const d = state.drones[0]!;
    addTrip(state);
    const phases: Record<'toTransfer' | 'charge' | 'afterCharge', boolean[]> = { toTransfer: [], charge: [], afterCharge: [] };
    runUntil(state, () => d.transfer !== undefined);
    while (state.step < 4000 && d.state !== DroneState.Dock) {
      step(state);
      if (d.transfer !== undefined && d.state === DroneState.Fly) phases.toTransfer.push(isAirFree(d));
      else if (d.state === DroneState.Charge || d.state === DroneState.TransferQueue) phases.charge.push(isAirFree(d));
      else if (d.returning && d.state === DroneState.Fly) phases.afterCharge.push(isAirFree(d));
    }
    expect(phases.toTransfer.length).toBeGreaterThan(5);
    expect(phases.charge.length).toBeGreaterThan(5);
    expect(phases.afterCharge.length).toBeGreaterThan(5);
    expect(phases.toTransfer.every((v) => !v)).toBe(true);
    expect(phases.charge.every((v) => !v)).toBe(true);
    expect(phases.afterCharge.every((v) => v)).toBe(true);
  });

  it('补完电在回站路上，顺路的新单交给它：补的电带着悬停余量，不用手工加电。它转去店里，充电站的编号早已去掉，送完回站，没有耗尽', () => {
    // 新单的店 (600, 50) 和楼 (300, 25) 正好在充电站 (1200, 100) 到站 (0, 0) 的直线上：接这张单不多绕路
    const world = customWorld('oldStreet', [[SHOP, 0], [600, 50]], [[FAR, 0], [300, 25]]);
    const state = createState({
      scenario: 'oldStreet', drones: 1, extraBays: 0, orderEndStep: 0, rangeFactor: MOUNTAIN_RANGE_FACTOR, keepHistory: true,
      rules: { select: 'fifo', zone: 'global', pool: 'single' },
    }, world);
    placeStations(state, [[0, 0]]);
    attachTransfers(state, { stations: [T0] });
    state.equipment.airPickup = true;
    const first = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 20 });
    const d = state.drones[0]!;
    runUntil(state, () => d.state === DroneState.Charge);
    runUntil(state, () => d.state === DroneState.Fly && d.transfer === undefined && d.returning);
    expect(isAirFree(d)).toBe(true);
    const second = addOrder(state, { merchant: 1, building: 1, portion: 1, prepSteps: 20 });
    // 补到飞回站的路程加保留的电量和悬停余量：顺路的新单要的电量（到店、店到楼、悬停余量、保留的电量、楼回站）与剩下的电只差浮点误差。
    // 充电目标不含悬停余量时，这里差一个悬停余量 150，返程接单永远接不了
    const need = distance(d, { x: 600, y: 50 }) + second.dMB + HOVER_MARGIN + 420 + distance({ x: 300, y: 25 }, { x: 0, y: 0 });
    expect(Math.abs(need - d.battery)).toBeLessThan(1e-6);
    // 浮点误差留 1 个单位的余地，其余都不手工加电
    d.battery += 1;
    expect(buildRound(state).eligible).toContain(second.id);
    dispatchRound(state);
    expect(second.drone).toBe(0);
    expect([d.returning, d.transfer, d.route.length]).toEqual([false, undefined, 2]);
    runUntil(state, () => first.status === OrderStatus.Delivered && second.status === OrderStatus.Delivered && d.state === DroneState.Dock, 5000);
    expect(second.status).toBe(OrderStatus.Delivered);
    expect(state.stats.stranded).toBe(0);
  });
});

// ---- 借来的无人机 ----

describe('日结二选一借来的无人机', () => {
  it('收回中的借用机送完单后经充电站充电、回站，落地之后才被收走：路上不丢单，不耗尽', () => {
    const state = viaState();
    const d = state.drones[0]!;
    d.loan = 'active';
    const order = addTrip(state);
    dispatchRound(state);
    d.loan = 'retiring';
    runUntil(state, () => d.removed, 4000);
    expect(order.status).toBe(OrderStatus.Delivered);
    expect(d.removed).toBe(true);
    expect(d.station).toBe(-1);
    expect(state.stations[0]!.occupied).toBe(0);
    expect(state.stats.stranded).toBe(0);
    expect(d.transfer).toBeUndefined();
  });
});

// ---- 存档 ----

function roundTrip(state: SimState): SimState {
  const saved = serializeSave(state, WALL);
  if (!saved.ok) throw new Error(`save failed: ${saved.reason.message}`);
  const parsed = parseSave(saved.text);
  if (!parsed.ok) throw new Error(`load failed: ${parsed.reason.message} ${JSON.stringify(parsed.reason.issues)}`);
  return parsed.state;
}

describe('存档：去充电站、排队、充电、补完电回站的各个阶段读档都能接着走', () => {
  /** 三架飞机一起送同样的订单，去一座只有 1 个充电位的充电站，所以能同时看到去的路上、排队、充电。 */
  function crowded(): SimState {
    const state = lineState(SHOP, FAR, [{ x: T0.x, y: T0.y, slots: 1 }], { drones: 3, extraBays: 0 });
    for (let k = 0; k < 3; k++) addTrip(state);
    return state;
  }

  const PHASES: [string, (state: SimState) => boolean][] = [
    ['去充电站的路上', (s) => s.drones.some((d) => d.state === DroneState.Fly && d.transfer !== undefined)],
    ['在充电站旁边排队', (s) => s.drones.some((d) => d.state === DroneState.TransferQueue)],
    ['在充电站充电', (s) => s.drones.some((d) => d.state === DroneState.Charge)],
    ['补完电飞回站，还有飞机在排队', (s) => s.drones.some((d) => d.state === DroneState.Fly && d.returning && d.transfer === undefined) && s.transfer!.stations[0]!.queue.length > 0],
  ];

  it.each(PHASES)('%s：读档之后哈希相同，往后 1500 步每一步的哈希都与不存档时相同', (_name, predicate) => {
    const live = crowded();
    let guard = 0;
    while (!predicate(live) && guard++ < 4000) step(live);
    expect(predicate(live)).toBe(true);
    const restored = roundTrip(live);
    expect(hashState(restored)).toBe(hashState(live));
    expect(restored.transfer).toEqual(live.transfer);
    expect(restored.drones.map((d) => [d.state, d.transfer])).toEqual(live.drones.map((d) => [d.state, d.transfer]));
    for (let i = 0; i < 1500; i++) {
      step(live);
      step(restored);
      expect(hashState(restored), `读档后第 ${i + 1} 步`).toBe(hashState(live));
    }
    expect(live.stats.stranded).toBe(0);
    expect(live.drones.every((d) => d.state === DroneState.Dock)).toBe(true);
  });

  it('远途的标记 farTrip 随存档往返：飞着远途的飞机读档之后哈希相同，往后每一步都相同。近途的飞机没有这个字段', () => {
    const live = lineState(SHOP, FAR, [T0], { drones: 2, extraBays: 0 });
    addTrip(live);
    let guard = 0;
    while (!live.drones.some((d) => d.state === DroneState.Fly && d.route.length > 0 && d.farTrip === true) && guard++ < 400) step(live);
    const flying = live.drones.find((d) => d.route.length > 0 && d.farTrip === true)!;
    expect(flying).toBeDefined();
    const restored = roundTrip(live);
    expect(restored.drones.map((d) => d.farTrip)).toEqual(live.drones.map((d) => d.farTrip));
    expect(restored.drones[flying.id]!.farTrip).toBe(true);
    expect(hashState(restored)).toBe(hashState(live));
    const saved = serializeSave(live, WALL);
    expect(saved.ok && saved.text.includes('"farTrip":true')).toBe(true);
    for (let i = 0; i < 1500; i++) {
      step(live);
      step(restored);
      expect(hashState(restored), `读档后第 ${i + 1} 步`).toBe(hashState(live));
    }
    expect(live.stats.stranded).toBe(0);
    expect(live.drones.every((d) => d.farTrip === undefined)).toBe(true);
    const near = serializeSave(lineState(SHOP, NEAR, [T0]), WALL);
    expect(near.ok && near.text.includes('farTrip')).toBe(false);
  });

  it('远途的标记是否改变哈希：有这一项的飞机哈希不同，没有时与没有这个字段的状态相同', () => {
    const state = lineState(SHOP, FAR, [T0]);
    const before = hashState(state);
    state.drones[0]!.farTrip = true;
    expect(hashState(state)).not.toBe(before);
    state.drones[0]!.farTrip = undefined;
    expect(hashState(state)).toBe(before);
  });

  it('没有充电站的存档文字里没有 transfer 字段', () => {
    const plain = createState({ mode: 'campaign' });
    for (let i = 0; i < 30; i++) step(plain);
    const saved = serializeSave(plain, WALL);
    expect(saved.ok && saved.text.includes('"transfer"')).toBe(false);
    const sandbox = serializeSave(lineState(SHOP, FAR), WALL);
    expect(sandbox.ok && sandbox.text.includes('"transfer"')).toBe(false);
  });

  it('经营模式：规则、建好的站随存档往返', () => {
    const state = transferCampaign();
    must(state, { type: 'buildTransferStation', spot: 2 });
    const back = roundTrip(state);
    expect(back.transfer).toEqual(state.transfer);
    expect(back.transfer!.rules).toEqual(TABLE);
    expect(hashState(back)).toBe(hashState(state));
  });

  it('字段表挡下对不上的存档：充电的飞机没写充电站、充电站不存在或已退回、排队名单对不上、充电的飞机多过充电位、带着任务去充电站、编号对不上', () => {
    const good = crowded();
    let guard = 0;
    while (!(good.drones.some((d) => d.state === DroneState.Charge) && good.drones.some((d) => d.state === DroneState.TransferQueue)) && guard++ < 4000) step(good);
    const saved = serializeSave(good, WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    expect(parseSave(saved.text).ok).toBe(true);
    const broken = (mutate: (data: { state: SimState }) => void): boolean => {
      const data = JSON.parse(saved.text) as { state: SimState };
      mutate(data);
      return parseSave(JSON.stringify(data)).ok;
    };
    const charging = (d: { state: SimState }): Drone => d.state.drones.find((x) => x.state === DroneState.Charge)!;
    const queued = (d: { state: SimState }): Drone => d.state.drones.find((x) => x.state === DroneState.TransferQueue)!;
    expect(broken((d) => { delete charging(d).transfer; })).toBe(false);
    expect(broken((d) => { charging(d).transfer = 5; })).toBe(false);
    expect(broken((d) => { d.state.transfer!.stations[0]!.removed = true; })).toBe(false);
    expect(broken((d) => { d.state.transfer!.stations[0]!.queue = []; })).toBe(false);
    expect(broken((d) => { d.state.transfer!.stations[0]!.queue.push(charging(d).id); })).toBe(false);
    expect(broken((d) => { queued(d).state = DroneState.Charge; })).toBe(false);
    expect(broken((d) => { charging(d).route = [{ kind: 0, order: 0 }]; })).toBe(false);
    expect(broken((d) => { charging(d).returning = false; })).toBe(false);
    expect(broken((d) => { charging(d).target = 9; })).toBe(false);
    expect(broken((d) => { d.state.transfer!.stations[0]!.slots = 0; })).toBe(false);
    expect(broken((d) => { d.state.transfer!.stations[0]!.id = 3; })).toBe(false);
    expect(broken((d) => { d.state.transfer!.stations[0]!.slots = 'two' as unknown as number; })).toBe(false);
    // 远途的标记只能在手上有任务的飞机身上，并且只能是 true
    expect(broken((d) => { charging(d).farTrip = true; })).toBe(false);
    expect(broken((d) => { charging(d).farTrip = false as unknown as true; })).toBe(false);
    expect(broken((d) => { charging(d).farTrip = 'yes' as unknown as true; })).toBe(false);
    // 改动之后仍然自洽的写法能读：多开一个充电位
    expect(broken((d) => { d.state.transfer!.stations[0]!.slots = 2; })).toBe(true);
  });
});

// ---- 山城的经营档 ----

describe('山城的经营档里的充电站', () => {
  const VALLEY = 1;
  const EAST = 2;

  function mountainCampaign(seed = 5): SimState {
    const state = createState({ mode: 'campaign', seed, city: 'mountain' });
    campaignOf(state).opening.done = true;
    return state;
  }

  it('新开的山城档带着充电站的规则：规则取内容表的副本，没有站，候选位置是谷地的四个角，哈希里没有它', () => {
    const state = mountainCampaign();
    expect(state.transfer!.stations).toEqual([]);
    expect(state.transfer!.rules).toEqual(MOUNTAIN_TRANSFER);
    expect(state.transfer!.rules).not.toBe(MOUNTAIN_TRANSFER);
    expect(state.transfer!.rules!.spots).toEqual([...MOUNTAIN_TRANSFER_SPOTS]);
    expect(state.config.rangeFactor).toBe(MOUNTAIN_RANGE_FACTOR);
    expect(hasTransfers(state)).toBe(false);
    const bare = mountainCampaign();
    delete bare.transfer;
    expect(hashState(bare)).toBe(hashState(state));
  });

  it('谷地没开通时建不了，开通之后按内容表的价格建，当天原价退回', () => {
    const state = unlockedMountain();
    expectRejected(state, { type: 'buildTransferStation', spot: 0 }, 'districtClosed');
    campaignOf(state).districts[VALLEY]!.open = true;
    const before = campaignOf(state).money;
    expect(quoteCommand(state, { type: 'buildTransferStation', spot: 0 })).toEqual({ ok: true, reason: null, kind: 'buy', price: MOUNTAIN_TRANSFER.price });
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    expect(state.transfer!.stations[id]).toMatchObject({ x: MOUNTAIN_TRANSFER_SPOTS[0]!.x, y: MOUNTAIN_TRANSFER_SPOTS[0]!.y, slots: 2, spot: 0 });
    expect(campaignOf(state).money).toBe(before - MOUNTAIN_TRANSFER.price);
    must(state, { type: 'refundTransferStation', station: id });
    expect(campaignOf(state).money).toBe(before);
  });

  it('站数的上限是 4，每个候选位置只能建一座', () => {
    const state = unlockedMountain();
    campaignOf(state).districts[VALLEY]!.open = true;
    for (let spot = 0; spot < 4; spot++) must(state, { type: 'buildTransferStation', spot });
    expectRejected(state, { type: 'buildTransferStation', spot: 0 }, 'transferSpotTaken');
    must(state, { type: 'refundTransferStation', station: 3 });
    must(state, { type: 'buildTransferStation', spot: 3 });
    expect(transferStationCount(state.transfer!)).toBe(4);
  });

  /** 各项开放全部打开、有一大笔钱的山城档，不来单。 */
  function unlockedMountain(): SimState {
    const state = quietState({ city: 'mountain' });
    withMoney(state, 100_000);
    return state;
  }

  it('建了站的山城档存档往返，读回来之后往后的每一步哈希相同', () => {
    const state = unlockedMountain();
    campaignOf(state).districts[VALLEY]!.open = true;
    must(state, { type: 'buildTransferStation', spot: 1 });
    for (let i = 0; i < 200; i++) step(state);
    const back = roundTrip(state);
    expect(back.transfer).toEqual(state.transfer);
    for (let i = 0; i < 300; i++) {
      step(state);
      step(back);
    }
    expect(hashState(back)).toBe(hashState(state));
  });

  it('整天运行：东西两座站各 4 架无人机，谷地一座充电站，夜市限飞，来单是内容表里的规律：飞机去充电站充电，没有电量耗尽，订单送得出去', () => {
    // 来单：不用 quietState，订单按内容表里的片区规律出现
    const state = mountainCampaign(7);
    unlockAll(state);
    withMoney(state, 100_000);
    const campaign = campaignOf(state);
    for (const district of campaign.districts) {
      district.open = true;
      district.star = 4;
    }
    refreshShops(state);
    const eastRoof = MOUNTAIN_MAP.roofs.findIndex((r) => r.district === EAST && r.size === 'medium');
    must(state, { type: 'buildStation', roof: eastRoof });
    for (const station of [0, 1]) {
      for (let k = 0; k < 2; k++) must(state, { type: 'buyBay', station });
      for (let k = 0; k < (station === 0 ? 2 : 4); k++) must(state, { type: 'buyDrone', station });
    }
    must(state, { type: 'buildTransferStation', spot: 0 });
    expect(state.drones.filter((d) => !d.removed)).toHaveLength(8);
    let chargeSteps = 0;
    for (let i = 0; i < 2 * DAY_STEPS; i++) {
      step(state);
      for (const d of state.drones) if (d.state === DroneState.Charge) chargeSteps += 1;
    }
    expect(state.stats.stranded).toBe(0);
    expect(chargeSteps).toBeGreaterThan(30);
    expect(state.orders.some((o) => o.status === OrderStatus.Delivered)).toBe(true);
  }, 60_000);
});

// ---- 没有用到充电站时与没有这项内容逐步相同 ----

describe('没有用到充电站时，与没有充电站逐步相同', () => {
  it('沙盒里充电站都远得补满电也飞不回站：飞机、订单、站点、统计、随机数每一步都与没有充电站相同', () => {
    // 充电站离每座站都在满电航程以外，补满电也飞不回站，所以任何飞机都不会选它
    const make = (transfers: boolean) => {
      const state = createState({ scenario: 'threeDistricts', layout: 'default', drones: 10, peakRate: 40, seed: 11, capacity: 2, rules: { select: 'deadline', zone: 'global', pool: 'any' } });
      if (transfers) attachTransfers(state, { stations: [{ x: 20000, y: 20000 }, { x: -9000, y: 5000 }] });
      return state;
    };
    const a = make(true);
    const b = make(false);
    const view = (s: SimState): string => JSON.stringify([s.drones, s.orders, s.stations, s.stats, s.rng, s.pending]);
    for (let i = 0; i < 2500; i++) {
      step(a);
      step(b);
      if (i % 50 === 0) expect(view(a)).toBe(view(b));
    }
    expect(view(a)).toBe(view(b));
    expect(a.orders.some((o) => o.status === OrderStatus.Delivered)).toBe(true);
  });

  it('经营模式：原城和水乡接上充电站的规则、一座站也没建，哈希与不接时每一步相同', () => {
    for (const city of [undefined, 'waterTown'] as const) {
      const config: ConfigOverrides = { mode: 'campaign', seed: 5, ...(city === undefined ? {} : { city }) };
      const plain = createState(config);
      const withRules = createState(config);
      attachCampaignTransfer(withRules, TABLE);
      for (const state of [plain, withRules]) campaignOf(state).opening.done = true;
      for (let i = 0; i < 3000; i++) {
        step(plain);
        step(withRules);
        if (i % 100 === 0) expect(hashState(withRules), `第 ${i} 步`).toBe(hashState(plain));
      }
      expect(hashState(withRules)).toBe(hashState(plain));
    }
  });
});

// ---- 山城的随机运行 ----

function mountainWorld(): World {
  const buildings = MOUNTAIN_MAP.buildings.map((b) => ({ x: b.x, y: b.y, district: b.district }));
  return {
    width: MOUNTAIN_MAP.width, height: MOUNTAIN_MAP.height, districts: MOUNTAIN_MAP.districts.map((x) => ({ ...x })),
    merchants: MOUNTAIN_MAP.shops.map((s) => ({ x: s.x, y: s.y, district: s.district, rank: s.rank, weight: 1 })),
    buildings, buildingsByDistrict: MOUNTAIN_MAP.districts.map((_, k) => buildings.flatMap((b, i) => (b.district === k ? [i] : []))),
    cumWeights: buildings.map(() => []), digest: 'mountain-test',
  };
}

describe('山城里随机下单：状态自洽，回原站时没有一架飞机电量耗尽，派单前的电量检查按独立算的路线需求核对', () => {
  interface Variant {
    name: string;
    config: ConfigOverrides;
    restricted: boolean;
    air: boolean;
    spots: number[];
    perMinute: number;
    /** 八个种子里去充电站的次数至少有多少，缺省 20。只有满电也直接回不了站的订单才借充电站，来得少的局面（就近降落，一座站）要的少一些 */
    minVisits?: number;
  }

  /**
   * 路线要的电量：从飞机现在的位置沿路线飞完，再回站。独立于核心里的 backReach 和 routeNeedsTransfer 重算：
   * 回站的路程取直接回原站（或就近降落时回最近的站）。路线可以借充电站（飞机这一趟已经是远途，或者路线上有一张订单满电也直接回不了站：
   * 没有一座站，能让满电的飞机从它出发飞到店、飞到楼、直接回站，加悬停余量和保留的电量，不超过满电航程）时，再和补满电之后飞得回站的、最近的充电站取较近的。
   */
  function routeNeed(state: SimState, d: Drone): number {
    const rf = state.config.rangeFactor ?? 1;
    const live = state.stations.filter((s) => !s.removed);
    const home = state.stations[d.home]!;
    const reserve = 0.1 * 7000 * rf;
    const capacity = 7000 * rf;
    const backFrom = (x: number, y: number): number => (state.returnRule === 'nearest' ? Math.min(...live.map((s) => dist(x, y, s.x, s.y))) : dist(x, y, home.x, home.y));
    const far = d.farTrip === true || d.route.some((stop) => {
      if (stop.kind !== 1) return false;
      const order = orderById(state, stop.order)!;
      const shop = state.world.merchants[order.merchant]!;
      const building = state.world.buildings[order.building]!;
      const nearestBack = Math.min(...live.map((s) => dist(building.x, building.y, s.x, s.y)));
      return !live.some((s) => dist(s.x, s.y, shop.x, shop.y) + order.dMB + HOVER_MARGIN + reserve + (state.returnRule === 'nearest' ? nearestBack : dist(s.x, s.y, building.x, building.y)) <= capacity);
    });
    let x = d.x;
    let y = d.y;
    let total = 0;
    for (const stop of d.route) {
      const order = orderById(state, stop.order)!;
      const place = stop.kind === 0 ? state.world.merchants[order.merchant]! : state.world.buildings[order.building]!;
      total += dist(x, y, place.x, place.y);
      x = place.x;
      y = place.y;
    }
    const direct = backFrom(x, y);
    let via = Infinity;
    if (far) {
      for (const t of state.transfer!.stations) {
        const exitOk = state.returnRule === 'home' ? dist(t.x, t.y, home.x, home.y) + reserve <= capacity : live.every((s) => dist(t.x, t.y, s.x, s.y) + reserve <= capacity);
        if (exitOk) via = Math.min(via, dist(x, y, t.x, t.y));
      }
    }
    return total + Math.min(direct, via);
  }

  function run(variant: Variant, seed: number): { state: SimState; visits: number; checked: number } {
    const restriction = variant.restricted ? { dailyRestriction: { ...MOUNTAIN_NIGHT_MARKET_AIRSPACE } } : {};
    const state = createState({
      scenario: 'threeDistricts', layout: 'default', drones: 8, extraBays: 2, orderEndStep: 0, keepHistory: true, rangeFactor: MOUNTAIN_RANGE_FACTOR,
      rules: { select: 'deadline', zone: 'global', pool: variant.config.capacity !== undefined && variant.config.capacity >= 2 ? 'any' : 'single' }, ...variant.config, ...restriction,
    }, mountainWorld());
    placeStations(state, [[430, 850], [2210, 870]]);
    attachTransfers(state, { stations: variant.spots.map((i) => ({ x: MOUNTAIN_TRANSFER_SPOTS[i]!.x, y: MOUNTAIN_TRANSFER_SPOTS[i]!.y })) });
    if (variant.air) state.equipment.airPickup = true;
    const rng = createRng(seed);
    const perStep = variant.perMinute / 600;
    let visits = 0;
    let checked = 0;
    const inTransfer = new Set<number>();
    const lag: number[] = [];
    const observer: StepObserver = {
      after(phase, s) {
        if (phase !== 'dispatch' || variant.restricted) return;
        for (const d of s.drones) {
          if (d.removed || d.route.length === 0) continue;
          if (!d.route.some((stop) => orderById(s, stop.order)!.tAssign === s.step)) continue;
          checked += 1;
          const needed = routeNeed(s, d) + HOVER_MARGIN + droneReserve(s, d);
          if (needed > d.battery + 1e-6) throw new Error(`第 ${s.step} 步，飞机 ${d.id} 的路线需要 ${needed}，电量只有 ${d.battery}`);
        }
      },
    };
    for (let i = 0; i < 4800; i++) {
      if (i < 3600 && nextInt(rng, 1_000_000) / 1_000_000 < perStep) {
        addOrder(state, { merchant: nextInt(rng, MOUNTAIN_MAP.shops.length), building: nextInt(rng, MOUNTAIN_MAP.buildings.length), portion: nextInt(rng, 8) === 0 ? 2 : 1, prepSteps: 40 + nextInt(rng, 60) });
      }
      step(state, observer);
      for (const d of state.drones) {
        const at = d.transfer === undefined ? undefined : state.transfer!.stations[d.transfer];
        if (d.state === DroneState.Charge || d.state === DroneState.TransferQueue) {
          expect(at, `第 ${state.step} 步，飞机 ${d.id} 在充电站却没有充电站编号`).toBeDefined();
          if (!inTransfer.has(d.id)) visits += 1;
          inTransfer.add(d.id);
          expect([d.x, d.y]).toEqual([at!.x, at!.y]);
          expect(d.station).toBe(-1);
        } else inTransfer.delete(d.id);
        if (d.transfer !== undefined) {
          expect(d.returning).toBe(true);
          expect(d.route).toEqual([]);
        }
        if (d.battery < 0) throw new Error(`第 ${state.step} 步，飞机 ${d.id} 的电量是负的`);
      }
      for (const t of state.transfer!.stations) {
        expect(chargingAt(state, t.id)).toBeLessThanOrEqual(t.slots);
        for (const id of t.queue) expect(state.drones[id]!.state).toBe(DroneState.TransferQueue);
        expect(new Set(t.queue).size).toBe(t.queue.length);
        // 有人排队时充电位是满的。补完电的飞机走了之后，充电位空着最多一步，下一步就放给排队的
        lag[t.id] = t.queue.length > 0 && chargingAt(state, t.id) < t.slots ? (lag[t.id] ?? 0) + 1 : 0;
        expect(lag[t.id]).toBeLessThanOrEqual(1);
      }
    }
    return { state, visits, checked };
  }

  const VARIANTS: Variant[] = [
    { name: '回原站，一座充电站', config: {}, restricted: false, air: false, spots: [1], perMinute: 24 },
    { name: '回原站，两座充电站，夜市限飞', config: {}, restricted: true, air: false, spots: [1, 2], perMinute: 24 },
    { name: '载量 3，合单，一座充电站', config: { capacity: 3 }, restricted: false, air: false, spots: [1], perMinute: 40 },
    { name: '载量 2，夜市限飞，四座充电站', config: { capacity: 2 }, restricted: true, air: false, spots: [0, 1, 2, 3], perMinute: 30 },
    { name: '返程接单，一座充电站', config: {}, restricted: false, air: true, spots: [1], perMinute: 24 },
    { name: '返程接单，载量 2，两座充电站', config: { capacity: 2 }, restricted: false, air: true, spots: [1, 3], perMinute: 30 },
    { name: '就近降落，两座充电站', config: { returnRule: 'nearest', rangeFactor: 0.4 }, restricted: false, air: false, spots: [1, 2], perMinute: 24 },
    { name: '就近降落，夜市限飞，一座充电站', config: { returnRule: 'nearest', rangeFactor: 0.4 }, restricted: true, air: false, spots: [1], perMinute: 24, minVisits: 5 },
    { name: '就近降落，载量 2，返程接单，两座充电站', config: { returnRule: 'nearest', capacity: 2, rangeFactor: 0.4 }, restricted: false, air: true, spots: [0, 3], perMinute: 30 },
  ];

  it.each(VARIANTS.map((v) => [v.name, v] as const))('%s：飞机一直去得了、回得来，充电站的队列和充电位自洽', (_name, variant) => {
    let visits = 0;
    let checked = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const result = run(variant, seed);
      visits += result.visits;
      checked += result.checked;
      expect(result.state.stats.stranded, `种子 ${seed}`).toBe(0);
      expect(result.state.orders.some((o) => o.status === OrderStatus.Delivered)).toBe(true);
    }
    expect(visits).toBeGreaterThan(variant.minVisits ?? 20);
    if (!variant.restricted) expect(checked).toBeGreaterThan(100);
  }, 120_000);

  it('混编机队：货运无人机和借用机都在，充电站一样能用，没有耗尽', () => {
    const state = createState({
      scenario: 'threeDistricts', layout: 'default', drones: 6, extraBays: 4, orderEndStep: 0, keepHistory: true, rangeFactor: MOUNTAIN_RANGE_FACTOR,
      rules: { select: 'deadline', zone: 'global', pool: 'single' },
    }, mountainWorld());
    placeStations(state, [[430, 850], [2210, 870]]);
    attachTransfers(state, { stations: [{ x: MOUNTAIN_TRANSFER_SPOTS[1]!.x, y: MOUNTAIN_TRANSFER_SPOTS[1]!.y }] });
    for (const k of [0, 1]) {
      state.drones.push(makeDrone(state, state.drones.length, state.stations[k]!, 'cargo'));
      state.stations[k]!.occupied += 2;
    }
    const loan = state.drones[1]!;
    loan.loan = 'active';
    const rng = createRng(9);
    let normalSteps = 0;
    for (let i = 0; i < 4200; i++) {
      if (i === 2000) loan.loan = 'retiring';
      if (i < 3000 && nextInt(rng, 1_000_000) / 1_000_000 < 0.04) {
        addOrder(state, { merchant: nextInt(rng, MOUNTAIN_MAP.shops.length), building: nextInt(rng, MOUNTAIN_MAP.buildings.length), portion: 1, prepSteps: 60 });
      }
      step(state);
      for (const d of state.drones) if (d.state === DroneState.Charge && d.kind === undefined) normalSteps += 1;
    }
    expect(state.stats.stranded).toBe(0);
    expect(normalSteps).toBeGreaterThan(30);
    expect(loan.removed).toBe(true);
  }, 60_000);
});
