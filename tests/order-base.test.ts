// 订单的编号和 orderBase：orders 数组第一张订单的编号是 state.orderBase，编号为 id 的订单在 orders[id - orderBase]。
// 新建的状态里 orderBase 是 0，编号等于下标。这里造出第一张订单的编号不是 0 的状态，检查所有按编号取订单的地方都认这个偏移：
// 把状态开头一段早已结束的订单拿掉，orderBase 记下拿掉的张数，之后的每一步都要与没拿掉的状态一致。
import { describe, expect, it } from 'vitest';
import { DAY_STEPS, OrderStatus, addOrder, advance, applyCommand, createState, dayOf, hashState, makeConfig, orderById, prioritizeOrder, quoteCommand, resultStep, step } from '../src/core/index.ts';
import type { ConfigOverrides, SimState } from '../src/core/index.ts';
import { chooseRoof, playGame } from '../tools/autoplay-lib.ts';
import { campaignOf, campaignState, must } from './campaign-helpers.ts';
import { CITY, OPENING, makeOrder } from './helpers.ts';

describe('新建的状态和配置', () => {
  it('沙盒和经营模式的状态里，第一张订单的编号和按秒记的表的起点都是 0，保留全部历史的开关是关', () => {
    for (const state of [createState({ ...CITY, seed: 42 }), campaignState({ seed: 42 })]) {
      expect(state.orderBase).toBe(0);
      expect(state.secondBase).toBe(0);
      expect(state.config.keepHistory).toBe(false);
    }
  });

  it('保留全部历史的开关可以打开，取值必须是真假', () => {
    expect(makeConfig().keepHistory).toBe(false);
    expect(makeConfig({ keepHistory: true }).keepHistory).toBe(true);
    expect(createState({ ...CITY, keepHistory: true }).config.keepHistory).toBe(true);
    expect(campaignState({ keepHistory: true }).config.keepHistory).toBe(true);
    expect(() => makeConfig({ keepHistory: 1 as unknown as boolean })).toThrow(RangeError);
    expect(() => makeConfig({ keepHistory: 'yes' as unknown as boolean })).toThrow(RangeError);
  });
});

describe('orderById', () => {
  it('orderBase 是 0 时，按下标取', () => {
    const state = createState({ ...CITY, seed: 42 });
    advance(state, 600);
    expect(state.orders.length).toBeGreaterThan(3);
    state.orders.forEach((order, i) => expect(orderById(state, i)).toBe(order));
  });

  it('orderBase 不是 0 时，编号为 id 的订单在 orders[id - orderBase]，编号不在数组里的返回 undefined', () => {
    const state = createState({ ...OPENING, seed: 42 });
    state.orderBase = 5;
    state.orders = [makeOrder({ id: 5 }), makeOrder({ id: 6 }), makeOrder({ id: 7 })];
    expect(orderById(state, 5)).toBe(state.orders[0]);
    expect(orderById(state, 7)).toBe(state.orders[2]);
    for (const id of [-1, 0, 4, 8, 100, 5.5, Number.NaN]) expect(orderById(state, id)).toBeUndefined();
  });

  it('新订单的编号是 orderBase 加上数组里已有的张数', () => {
    const state = createState({ ...OPENING, seed: 42 });
    state.orderBase = 7;
    state.orders = [makeOrder({ id: 7 }), makeOrder({ id: 8 })];
    const order = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 40, tOrder: 5 });
    expect(order.id).toBe(9);
    expect(state.orders[2]).toBe(order);
    expect(orderById(state, 9)).toBe(order);
    expect(state.pending).toEqual([9]);
    expect(state.openQueue).toEqual([9]);
  });

  it('玩家点击订单插队：按编号找订单，找不到的编号不起作用', () => {
    const state = createState({ ...OPENING, seed: 42 });
    state.orderBase = 3;
    state.orders = [];
    const order = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 40, tOrder: 5 });
    expect(order.id).toBe(3);
    expect(prioritizeOrder(state, 0)).toBe(false);
    expect(prioritizeOrder(state, 4)).toBe(false);
    expect(prioritizeOrder(state, 3)).toBe(true);
    expect(order.manualAt).toBe(state.step);
    expect(prioritizeOrder(state, 3)).toBe(false);
  });
});

// ---- 第一张订单的编号不是 0 的状态，与完整的状态一致 ----

/** 数组开头连续的一段订单：已经有结果，结果产生在 before 步之前，队列和飞机的路线里都不再有它。返回这一段的张数。 */
function leadingFinished(state: SimState, before: number): number {
  const referenced = new Set<number>([...state.pending, ...state.openQueue]);
  for (const d of state.drones) {
    for (const stop of d.route) referenced.add(stop.order);
    for (const id of d.onboard) referenced.add(id);
  }
  let k = 0;
  for (const order of state.orders) {
    const at = resultStep(order);
    if (at < 0 || at >= before || referenced.has(order.id)) break;
    k += 1;
  }
  return k;
}

/** 把开头的 k 张订单拿掉，orderBase 记下张数：与完整的状态里同样的订单编号不变。 */
function withoutLeading(full: SimState, k: number): SimState {
  const trimmed = structuredClone(full);
  trimmed.orders.splice(0, k);
  trimmed.orderBase = k;
  return trimmed;
}

/** 完整的状态按拿掉 k 张之后的样子看：订单从第 k 张起，orderBase 是 k，其余字段相同。 */
function viewWithout(full: SimState, k: number): SimState {
  return { ...full, orders: full.orders.slice(k), orderBase: k };
}

const SANDBOX_CASES: [string, ConfigOverrides][] = [
  ['三片区 时限优先 全站协同 单独配送', CITY],
  ['三片区 短程优先 延迟支援 顺路合并 载量 2', { ...CITY, peakRate: 82, capacity: 2, rules: { select: 'roundtrip', zone: 'hybrid', pool: 'any' } }],
  ['三片区 大学城优先 延迟支援 同店合并 载量 3', { ...CITY, peakRate: 82, capacity: 3, rules: { select: 'prioCampus', zone: 'hybrid', pool: 'same' } }],
  ['老街开局 顺路合并 载量 2', { ...OPENING, drones: 4, peakRate: 24, capacity: 2, rules: { pool: 'any' } }],
];

describe('拿掉开头已经结束的订单、orderBase 记下张数之后，模拟与完整的状态一致', () => {
  it.each(SANDBOX_CASES)('沙盒：%s', (_name, config) => {
    const full = createState({ ...config, seed: 44 });
    advance(full, 2600);
    const k = leadingFinished(full, full.step - 600);
    expect(k).toBeGreaterThan(20);
    const trimmed = withoutLeading(full, k);
    expect(trimmed.orders[0]?.id).toBe(k);
    expect(hashState(trimmed)).toBe(hashState(viewWithout(full, k)));
    for (let i = 0; i < 2400; i++) {
      step(full);
      step(trimmed);
      if (i % 12 === 0) expect(hashState(trimmed), `第 ${full.step} 步`).toBe(hashState(viewWithout(full, k)));
    }
    expect(hashState(trimmed)).toBe(hashState(viewWithout(full, k)));
    expect(trimmed.orders.length + k).toBe(full.orders.length);
    // 新订单的编号接在后面，两边相同
    expect(trimmed.orders[trimmed.orders.length - 1]?.id).toBe(full.orders[full.orders.length - 1]?.id);
    // 顺路合并的情形里确实有订单同乘，说明按编号取订单的路线、插入的计算都走到了
    if (config.rules?.pool === 'any') expect(full.orders.some((o) => o.shared)).toBe(true);
  });

  it('经营模式：订单、退单检查、便签、插队和建站之后待派订单重新找站都按编号取，每一步与完整的状态一致', () => {
    const full = playGame('balanced', 42, { days: 6, keepHistory: true }).state;
    const day = dayOf(full.step);
    const k = leadingFinished(full, (day - 1) * DAY_STEPS);
    expect(k).toBeGreaterThan(100);
    const trimmed = withoutLeading(full, k);
    expect(hashState(trimmed)).toBe(hashState(viewWithout(full, k)));
    for (const state of [full, trimmed]) {
      campaignOf(state).money = 1_000_000;
      // 「第一次出现红色订单」的便签已经出过，删掉它：之后还没送到的订单超过 22 秒时，便签阶段要按编号去找最早的待派订单和各条路线上的订单
      campaignOf(state).tips = campaignOf(state).tips.filter((tip) => tip.id !== 'firstRedOrder');
    }

    const same = (label: string): void => {
      expect(hashState(trimmed), label).toBe(hashState(viewWithout(full, k)));
    };
    let clicked = 0;
    let built = false;
    for (let i = 0; i < 2 * DAY_STEPS; i++) {
      // 每隔一段，点击一张等待中的订单让它插队，两边用的是同一个编号
      if (i % 150 === 40) {
        const id = full.pending[full.pending.length - 1];
        if (id !== undefined) {
          const result = applyCommand(trimmed, { type: 'prioritizeOrder', order: id });
          expect(result).toEqual(applyCommand(full, { type: 'prioritizeOrder', order: id }));
          if (result.ok) clicked += 1;
        }
      }
      // 已经拿掉的订单和还没出现的订单，点击不起作用，两边都说找不到
      if (i === 100) {
        for (const id of [0, k - 1, full.orders.length + 5]) {
          expect(applyCommand(trimmed, { type: 'prioritizeOrder', order: id })).toEqual({ ok: false, reason: 'unknownTarget' });
        }
      }
      // 建一座站：等待派单的订单重新找离店最近的站。挑一个有订单在等的时刻
      if (!built && i >= 500 && full.pending.length > 0) {
        built = true;
        const roof = [0, 1, 2].map((d) => chooseRoof(full, d)).find((r) => r >= 0 && quoteCommand(full, { type: 'buildStation', roof: r }).ok);
        expect(roof).toBeDefined();
        const command = { type: 'buildStation', roof: roof as number } as const;
        expect(must(trimmed, command)).toBe(must(full, command));
      }
      step(full);
      step(trimmed);
      if (i % 10 === 0) same(`第 ${full.step} 步`);
    }
    same('结束时');
    expect(full.campaign?.days.length).toBeGreaterThanOrEqual(8);
    expect(trimmed.orders.length + k).toBe(full.orders.length);
    expect(clicked).toBeGreaterThan(5);
    expect(built).toBe(true);
    expect(trimmed.stations.length).toBeGreaterThan(2);
    expect(campaignOf(trimmed).tips.some((tip) => tip.id === 'firstRedOrder')).toBe(true);
  });
});

// ---- 开局阶段 ----

/** 点击还没点击过的开局订单，像玩家一样，按编号找订单。 */
function clickOpeningById(state: SimState): void {
  const campaign = campaignOf(state);
  if (campaign.opening.done) return;
  for (const id of campaign.opening.orders) {
    const order = orderById(state, id);
    if (order !== undefined && order.manualAt < 0 && order.status === OrderStatus.Pending) must(state, { type: 'prioritizeOrder', order: id });
  }
}

describe('开局阶段', () => {
  it('第一张订单的编号是 7 时，开局的五张订单照常被点击、派送，五张都有了结果之后自动派单打开，每张订单的结果与编号从 0 起的相同', () => {
    const plain = campaignState({ seed: 42 });
    const shifted = campaignState({ seed: 42 });
    shifted.orderBase = 7; // 前面七张订单已经移出，开局的五张订单是 7 到 11 号
    const doneAt: (number | null)[] = [null, null];
    for (let i = 0; i < 1500; i++) {
      [plain, shifted].forEach((state, which) => {
        clickOpeningById(state);
        step(state);
        if (doneAt[which] === null && campaignOf(state).opening.done) doneAt[which] = state.step;
      });
    }
    expect(doneAt[0]).not.toBeNull();
    expect(doneAt[1]).toBe(doneAt[0]);
    expect(campaignOf(shifted).opening.orders).toEqual([7, 8, 9, 10, 11]);
    expect(campaignOf(plain).opening.orders).toEqual([0, 1, 2, 3, 4]);
    // 编号相差 7，其余字段逐张相同
    const strip = (state: SimState): unknown[] => state.orders.map((o) => ({ ...o, id: o.id - state.orderBase }));
    expect(shifted.orders.length).toBe(plain.orders.length);
    expect(plain.orders.length).toBeGreaterThan(5);
    expect(strip(shifted)).toEqual(strip(plain));
    expect(shifted.orders.slice(0, 5).every((o) => o.manualAt >= 0 && o.status === OrderStatus.Delivered)).toBe(true);
    expect(campaignOf(shifted).money).toBe(campaignOf(plain).money);
    expect(campaignOf(shifted).delivered).toBe(campaignOf(plain).delivered);
  });
});
