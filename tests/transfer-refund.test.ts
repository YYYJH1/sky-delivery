// 退回充电站：只查正飞往、排队、充电的飞机不够。还在送远途订单（farTrip）的飞机送完单才去充电站，这座站退掉以后它找不到充电的地方。
// 所以有远途订单在送、而这座站是它可能要去的，或者退掉以后一座充电站也没有了，就不让退。另外核对每座充电站今天接到的充电次数。
// 几何用山城：西坡一座站在 (430, 850)，商家 0 在 (310, 651)，楼 26 在东坡的 (2451, 507)，订单满电也直接回不了站，要借谷地的充电站。
import { describe, expect, it } from 'vitest';
import { MOUNTAIN_TRANSFER } from '../src/content/mountain_v1.ts';
import {
  DAY_STEPS, DroneState, addOrder, applyCommand, arriveAtTransfer, attachCampaignTransfer, chargingAt, createState, hashState, quoteCommand, step, transferNeeded, transferVisitsToday,
} from '../src/core/index.ts';
import type { Drone, SimState, TransferRules } from '../src/core/index.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, expectRejected, must, quietState, withMoney } from './campaign-helpers.ts';
import { WALL } from './save-helpers.ts';

const VALLEY = 1;
const MERCHANT = 0;
const FAR_BUILDING = 26;

/** 谷地开通、钱很多、不来单的山城档，只有西坡一座站。 */
function valleyState(): SimState {
  const state = quietState({ city: 'mountain' });
  withMoney(state, 100_000);
  campaignOf(state).districts[VALLEY]!.open = true;
  return state;
}

/** 推进到条件成立（最多 limit 步）。 */
function runUntil(state: SimState, done: () => boolean, limit = 3000): void {
  let steps = 0;
  while (!done() && steps < limit) {
    step(state);
    steps += 1;
  }
  expect(done(), `${limit} 步里没等到`).toBe(true);
}

/** 放一张西坡的店送东坡的楼的订单，推进到飞机领了任务并记上远途。返回那架飞机。 */
function dispatchFarTrip(state: SimState): Drone {
  addOrder(state, { merchant: MERCHANT, building: FAR_BUILDING, portion: 1, prepSteps: 20 });
  runUntil(state, () => state.drones.some((d) => d.farTrip === true), 400);
  return state.drones.find((d) => d.farTrip === true) as Drone;
}

const REFUND = (station: number) => ({ type: 'refundTransferStation', station }) as const;

describe('退回充电站：有远途订单在送', () => {
  it('唯一的一座充电站：飞机领了远途订单之后退不了，写的原因是 transferNeeded，不是 transferBusy（飞机还没往充电站飞）', () => {
    const state = valleyState();
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    expect(quoteCommand(state, REFUND(id)).ok).toBe(true);
    const far = dispatchFarTrip(state);
    expect(far.transfer).toBeUndefined();
    expect(far.route.length).toBeGreaterThan(0);
    expect(transferNeeded(state, id)).toBe(true);
    expectRejected(state, REFUND(id), 'transferNeeded');
    // 报价给出原价，状态一点不变
    const quote = quoteCommand(state, REFUND(id));
    expect(quote).toEqual({ ok: false, reason: 'transferNeeded', kind: 'refund', price: MOUNTAIN_TRANSFER.price });
    expect(state.transfer!.stations[id]!.removed).toBeUndefined();
  });

  it('整个过程里每个时刻都退不了，直到飞机补完电离开：先是 transferNeeded，飞往、排队或充电时是 transferBusy，离开之后能退，没有电量耗尽，飞机回到站里', () => {
    const state = valleyState();
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    const far = dispatchFarTrip(state);
    const reasons = new Set<string>();
    let refundable = false;
    let guard = 0;
    while (guard++ < 3000) {
      step(state);
      const result = quoteCommand(state, REFUND(id));
      if (result.ok) {
        refundable = true;
        break;
      }
      reasons.add(result.reason as string);
    }
    expect(refundable).toBe(true);
    // 退得了的时候，飞机已经补完电离开充电站，远途的标记清掉了
    expect(far.transfer).toBeUndefined();
    expect(far.farTrip).toBeUndefined();
    expect(far.returning).toBe(true);
    expect(chargingAt(state, id)).toBe(0);
    expect([...reasons].sort()).toEqual(['transferBusy', 'transferNeeded']);
    must(state, REFUND(id));
    runUntil(state, () => state.drones.every((d) => d.state === DroneState.Dock), 4000);
    expect(state.stats.stranded).toBe(0);
    expect(far.battery).toBeGreaterThan(0);
  });

  it('飞机把单送完以后在去充电站的路上、在充电，退不了的原因都是 transferBusy', () => {
    const state = valleyState();
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    const far = dispatchFarTrip(state);
    runUntil(state, () => far.route.length === 0, 1500);
    runUntil(state, () => far.transfer === id, 40);
    expectRejected(state, REFUND(id), 'transferBusy');
    runUntil(state, () => far.state === DroneState.Charge, 800);
    expectRejected(state, REFUND(id), 'transferBusy');
  });

  it('被挡下的退回命令不改状态：飞机照样送完单、充电、飞回站，与根本没有尝试退的局面逐步相同', () => {
    const tried = valleyState();
    const plain = valleyState();
    const id = must(tried, { type: 'buildTransferStation', spot: 0 });
    must(plain, { type: 'buildTransferStation', spot: 0 });
    dispatchFarTrip(tried);
    dispatchFarTrip(plain);
    let refused = 0;
    for (let i = 0; i < 1500; i++) {
      if (i % 20 === 0) {
        const result = applyCommand(tried, REFUND(id));
        if (result.ok) break;
        refused += 1;
        expect(hashState(tried), `第 ${i} 步尝试退之后`).toBe(hashState(plain));
      }
      step(tried);
      step(plain);
      expect(hashState(tried), `第 ${i} 步`).toBe(hashState(plain));
    }
    expect(refused).toBeGreaterThan(10);
  });

  it('两座充电站：远途订单在送时，这架飞机可能要去的每一座都退不了，送完以后都能退', () => {
    const state = valleyState();
    const first = must(state, { type: 'buildTransferStation', spot: 0 });
    const second = must(state, { type: 'buildTransferStation', spot: 2 });
    const far = dispatchFarTrip(state);
    expect(transferNeeded(state, first)).toBe(true);
    expect(transferNeeded(state, second)).toBe(true);
    expectRejected(state, REFUND(first), 'transferNeeded');
    expectRejected(state, REFUND(second), 'transferNeeded');
    runUntil(state, () => far.farTrip === undefined, 1500);
    runUntil(state, () => far.transfer === undefined && far.returning, 1500);
    expect(transferNeeded(state, first)).toBe(false);
    expect(transferNeeded(state, second)).toBe(false);
    must(state, REFUND(first));
    must(state, REFUND(second));
  });

  it('近途的订单不算：飞机手上有任务但没有远途的标记，充电站照常能退', () => {
    const state = valleyState();
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    // 西坡的店送西坡的楼，直接回得了站
    const near = state.world.buildings.findIndex((b) => b.district === 0);
    addOrder(state, { merchant: MERCHANT, building: near, portion: 1, prepSteps: 20 });
    runUntil(state, () => state.drones.some((d) => d.route.length > 0 && d.state !== DroneState.Dock), 400);
    const busy = state.drones.find((d) => d.route.length > 0)!;
    expect(busy.farTrip).toBeUndefined();
    expect(transferNeeded(state, id)).toBe(false);
    must(state, REFUND(id));
  });

  it('已经退回的飞机、没有远途标记的飞机不挡着：只有标记为远途并且还在用的飞机才算', () => {
    const state = valleyState();
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    const d = state.drones[0]!;
    d.farTrip = true;
    d.route = [{ kind: 0, order: 0 }];
    expect(transferNeeded(state, id)).toBe(true);
    d.removed = true;
    expect(transferNeeded(state, id)).toBe(false);
    d.removed = false;
    d.farTrip = undefined;
    expect(transferNeeded(state, id)).toBe(false);
  });

  it('不存在的站，或者状态里没有充电站：没有人需要它', () => {
    const state = valleyState();
    expect(transferNeeded(state, 0)).toBe(false);
    expect(transferNeeded(state, -1)).toBe(false);
    expect(transferNeeded(createState({ mode: 'campaign' }), 0)).toBe(false);
  });
});

describe('退回充电站：退掉以后一座充电站也没有，或者这座站不是它能去的', () => {
  /** 原城的经营档，充电站的规则自己定：候选位置 0 在站旁边（飞机补满电够飞回站），候选位置 1 远在天边（补满电也飞不回站）。 */
  const TABLE: TransferRules = { district: 0, spots: [{ x: 1200, y: 100 }, { x: 40000, y: 40000 }], price: 70, slots: 2, maxStations: 2 };

  function original(): SimState {
    const state = quietState({}, true);
    withMoney(state, 1000);
    attachCampaignTransfer(state, TABLE);
    return state;
  }

  it('唯一的一座充电站，即使它远得谁也去不了：有飞机在送远途订单就不让退，免得它送完时状态里一座充电站也没有', () => {
    const state = original();
    const id = must(state, { type: 'buildTransferStation', spot: 1 });
    expect(transferNeeded(state, id)).toBe(false);
    const d = state.drones[0]!;
    d.farTrip = true;
    d.route = [{ kind: 0, order: 0 }];
    expect(transferNeeded(state, id)).toBe(true);
    expectRejected(state, REFUND(id), 'transferNeeded');
  });

  it('还有别的充电站时，只挡这架飞机能去的那座：远得去不了的那座能退，飞机能去的那座退不了', () => {
    const state = original();
    const near = must(state, { type: 'buildTransferStation', spot: 0 });
    const far = must(state, { type: 'buildTransferStation', spot: 1 });
    const d = state.drones[0]!;
    d.farTrip = true;
    d.route = [{ kind: 0, order: 0 }];
    expect(transferNeeded(state, near)).toBe(true);
    expect(transferNeeded(state, far)).toBe(false);
    expectRejected(state, REFUND(near), 'transferNeeded');
    must(state, REFUND(far));
    // 远的那座退掉之后，近的是唯一一座，仍然退不了
    expectRejected(state, REFUND(near), 'transferNeeded');
    d.farTrip = undefined;
    d.route = [];
    must(state, REFUND(near));
  });

  it('不是当天建的站先报 notBoughtToday，有飞机在用先报 transferBusy，然后才查远途订单', () => {
    const state = original();
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    const d = state.drones[0]!;
    d.farTrip = true;
    d.route = [{ kind: 0, order: 0 }];
    Object.assign(d, { state: DroneState.Fly, transfer: id, returning: true, target: 0 });
    expectRejected(state, REFUND(id), 'transferBusy');
    delete d.transfer;
    d.state = DroneState.Dock;
    d.returning = false;
    state.step = DAY_STEPS;
    expectRejected(state, REFUND(id), 'notBoughtToday');
  });
});

describe('每座充电站今天接到的充电次数', () => {
  it('飞机每飞到一次记一次，不管有没有排队：充电位 2 个，三架飞机来，记 3 次，一架在排队', () => {
    const state = valleyState();
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    expect(state.transfer!.stations[id]!.visits).toBeUndefined();
    expect(transferVisitsToday(state, id)).toBe(0);
    for (const k of [0, 1, 2] as const) {
      const d = state.drones[k] ?? { ...state.drones[0]!, id: k };
      if (state.drones[k] === undefined) state.drones.push(d);
      Object.assign(d, { transfer: id, returning: true, target: 0, route: [], state: DroneState.Fly });
      arriveAtTransfer(state, d, state.step);
    }
    expect(transferVisitsToday(state, id)).toBe(3);
    expect(state.transfer!.stations[id]!.visits).toEqual({ day: 0, count: 3 });
    expect(chargingAt(state, id)).toBe(2);
    expect(state.transfer!.stations[id]!.queue).toHaveLength(1);
  });

  it('隔了一天，前一天的次数不算，第一次有飞机来时从 1 重新记', () => {
    const state = valleyState();
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    const d = state.drones[0]!;
    Object.assign(d, { transfer: id, returning: true, target: 0, route: [], state: DroneState.Fly });
    arriveAtTransfer(state, d, state.step);
    expect(transferVisitsToday(state, id)).toBe(1);
    state.step = DAY_STEPS + 5;
    expect(transferVisitsToday(state, id)).toBe(0);
    Object.assign(d, { state: DroneState.Fly });
    arriveAtTransfer(state, d, state.step);
    expect(state.transfer!.stations[id]!.visits).toEqual({ day: 1, count: 1 });
    expect(transferVisitsToday(state, id)).toBe(1);
  });

  it('真实的一趟远途送完单：飞机到了一次，次数记 1，充电结束之后还在；没有人来的站没有这一项', () => {
    const state = valleyState();
    const used = must(state, { type: 'buildTransferStation', spot: 0 });
    const unused = must(state, { type: 'buildTransferStation', spot: 3 });
    const far = dispatchFarTrip(state);
    runUntil(state, () => far.transfer === undefined && far.returning && far.farTrip === undefined, 3000);
    expect(transferVisitsToday(state, used)).toBe(1);
    expect(state.transfer!.stations[used]!.visits).toEqual({ day: 0, count: 1 });
    expect(transferVisitsToday(state, unused)).toBe(0);
    expect('visits' in state.transfer!.stations[unused]!).toBe(false);
  });

  it('次数在状态里，进哈希：没有飞机来过的站没有这一项，来过之后有；存档往返之后次数还在，往后每一步哈希相同', () => {
    const state = valleyState();
    must(state, { type: 'buildTransferStation', spot: 0 });
    for (let i = 0; i < 100; i++) step(state);
    expect(state.transfer!.stations[0]!.visits).toBeUndefined();
    const far = dispatchFarTrip(state);
    runUntil(state, () => far.transfer !== undefined, 1500);
    // 飞往充电站的路上还没有到，次数到了才记
    expect(state.transfer!.stations[0]!.visits).toBeUndefined();
    runUntil(state, () => far.state === DroneState.Charge, 800);
    expect(state.transfer!.stations[0]!.visits).toEqual({ day: 0, count: 1 });
    const saved = serializeSave(state, WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    expect(saved.text).toContain('"visits":{"day":0,"count":1}');
    const parsed = parseSave(saved.text);
    if (!parsed.ok) throw new Error(`${parsed.reason.message} ${JSON.stringify(parsed.reason.issues)}`);
    const back = parsed.state;
    expect(back.transfer!.stations[0]!.visits).toEqual({ day: 0, count: 1 });
    expect(hashState(back)).toBe(hashState(state));
    delete back.transfer!.stations[0]!.visits;
    expect(hashState(back)).not.toBe(hashState(state));
    const again = parseSave(saved.text);
    if (!again.ok) throw new Error('reload failed');
    for (let i = 0; i < 600; i++) {
      step(state);
      step(again.state);
      expect(hashState(again.state), `读档后第 ${i + 1} 步`).toBe(hashState(state));
    }
  });

  it('没有用到的存档文字里没有 visits，字段表挡下写坏的次数', () => {
    const state = valleyState();
    must(state, { type: 'buildTransferStation', spot: 1 });
    const saved = serializeSave(state, WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    expect(saved.text.includes('visits')).toBe(false);
    expect(parseSave(saved.text).ok).toBe(true);
    const broken = (visits: unknown): boolean => {
      const data = JSON.parse(saved.text) as { state: SimState };
      (data.state.transfer!.stations[0] as unknown as { visits: unknown }).visits = visits;
      return parseSave(JSON.stringify(data)).ok;
    };
    expect(broken({ day: 0, count: 2 })).toBe(true);
    expect(broken({ day: -1, count: 2 })).toBe(false);
    expect(broken({ day: 0, count: -2 })).toBe(false);
    expect(broken({ day: 0, count: 'many' })).toBe(false);
    expect(broken({ day: 0 })).toBe(false);
    expect(broken(3)).toBe(false);
  });
});
