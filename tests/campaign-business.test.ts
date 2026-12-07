import { describe, expect, it } from 'vitest';
import { SHOP_DISH_KINDS_V1 } from '../src/content/shop_kinds_v1.ts';
import { businessArrivals, businessDayStart, businessTrials } from '../src/core/campaign/business.ts';
import {
  BUSINESS_V1,
  DAY_STEPS,
  GROUP_MEAL_LINE,
  OrderStatus,
  addOrder,
  advance,
  businessSchedule,
  businessShopSeconds,
  createState,
  creditOrder,
  deliverOrder,
  UNLOCK_KEYS,
  businessStarted,
  forwardToShadow,
  hashState,
  liveRows,
  openShadow,
  orderById,
  peakSummary,
  ruleLock,
  ruleOpen,
  settleAway,
  settleDay,
  step,
  summaryStep,
  unreadTips,
  windowStats,
} from '../src/core/index.ts';
import type { Order, SimState } from '../src/core/index.ts';
import { campaignOf, expectRejected, must, quietState, roofWhere, runningState, unlockAll, withMoney } from './campaign-helpers.ts';
import { OPENING } from './helpers.ts';

const line = GROUP_MEAL_LINE;
const tick = BUSINESS_V1.lines[line]!.tick;
const oldRoof = roofWhere((roof) => !roof.opening && roof.district === 0);

const businessOf = (state: SimState) => campaignOf(state).business.lines[line]!;
const batchOrders = (state: SimState): Order[] => {
  const batch = businessOf(state).batch;
  if (batch === null) throw new Error('no business batch');
  return Array.from({ length: batch.total }, (_, i) => {
    const order = orderById(state, batch.firstOrder + i);
    if (order === undefined) throw new Error('missing business order');
    return order;
  });
};

function firstTrial(): SimState {
  const state = withMoney(quietState({ orderEndStep: null }));
  campaignOf(state).opening.orders = [0, 1, 2, 3, 4];
  must(state, { type: 'buildStation', roof: oldRoof });
  state.step = 2 * DAY_STEPS;
  businessDayStart(state, 2);
  return state;
}

function spawnAt(state: SimState, day: number): Order[] {
  state.step = day * DAY_STEPS + tick;
  businessArrivals(state);
  return batchOrders(state);
}

function finishBatch(state: SimState, onTime: number): void {
  state.step += 100;
  batchOrders(state).forEach((order, i) => {
    if (i < onTime) {
      order.tAssign = order.tArrive = order.tPick = order.tOrder;
      deliverOrder(order, state.step);
      creditOrder(state, order);
    } else {
      order.status = OrderStatus.Cancelled;
      order.tCancel = state.step;
    }
    state.pending = state.pending.filter((id) => id !== order.id);
    state.openQueue = state.openQueue.filter((id) => id !== order.id);
  });
  businessTrials(state);
}

function settleAndStart(state: SimState, day: number) {
  state.step = (day + 1) * DAY_STEPS;
  const record = settleDay(state, day);
  businessDayStart(state, day + 1);
  return record;
}

describe('团餐开放与试单', () => {
  it('以第一次建成第二座站为准，撞上写字楼区开通后的第二天则顺延', () => {
    const state = withMoney(quietState());
    campaignOf(state).districts[0]!.star = 3;
    must(state, { type: 'openDistrict', district: 1 });
    const second = must(state, { type: 'buildStation', roof: oldRoof });
    must(state, { type: 'refundStation', station: second });
    expect(businessOf(state).openDay).toBe(2);
    advance(state, 2 * DAY_STEPS + 1);
    expect(businessOf(state)).toMatchObject({ phase: 'locked', openDay: 3 });
    advance(state, DAY_STEPS);
    expect(businessOf(state)).toMatchObject({ phase: 'trial', trialDay: 3 });
    const candidates = businessOf(state).candidates;
    expect(candidates).toHaveLength(3);
    expect(new Set(candidates).size).toBe(3);
    for (const shop of candidates) {
      expect(campaignOf(state).shopOpen[shop]).toBe(true);
      expect(['riceBowl', 'noodle']).toContain(SHOP_DISH_KINDS_V1[shop]);
    }
    expect(businessOf(state).recent).toEqual([]);
  });

  it('试单出自最近的候选店。五份准时才可签约，失败后可以多次免费重试', () => {
    const state = firstTrial();
    const candidate = businessOf(state).candidates[0]!;
    expectRejected(state, { type: 'signBusiness', line, shop: candidate }, 'businessTrialPending');
    const schedule = businessSchedule(state, line);
    expect(schedule).toMatchObject({ trial: true, day: 2, tick, count: 6 });
    expect(businessShopSeconds(state, schedule!.shop!))
      .toBe(Math.min(...businessOf(state).candidates.map((shop) => businessShopSeconds(state, shop)!)));
    const money = campaignOf(state).money;
    for (const day of [2, 3, 4]) {
      const orders = spawnAt(state, day);
      expect(orders).toHaveLength(6);
      expect(orders.every((order) => order.line === line && order.portion === 1)).toBe(true);
      expect(new Set(orders.map((order) => order.building)).size).toBe(1);
      expect(orders.every((order) => order.merchant === schedule!.shop)).toBe(true);
      finishBatch(state, day === 4 ? 5 : 4);
      const beforeRetry = campaignOf(state).money;
      if (day < 4) {
        must(state, { type: 'retryBusinessTrial', line });
        expect(campaignOf(state).money).toBe(beforeRetry);
        expectRejected(state, { type: 'retryBusinessTrial', line }, 'businessTrialPending');
      }
      expect(settleAndStart(state, day).business).toEqual([
        { line, tier: null, total: 6, onTime: day === 4 ? 5 : 4, event: null, eventTier: null },
      ]);
    }
    expect(campaignOf(state).money).toBeGreaterThanOrEqual(money);
    const failures = unreadTips(state).filter((tip) => tip.id === 'businessTrialFailed');
    expect(failures).toHaveLength(2);
    must(state, { type: 'readTip', tip: failures[1]!.id, step: failures[1]!.step });
    expect(unreadTips(state).filter((tip) => tip.id === 'businessTrialFailed')).toEqual([failures[0]]);
    expect(businessOf(state).phase).toBe('ready');
    must(state, { type: 'signBusiness', line, shop: candidate });
    expect(businessOf(state)).toMatchObject({ phase: 'active', shop: candidate, tier: 1, startDay: 6 });
    expect(businessSchedule(state, line)).toBeNull();
  });
});

describe('收入优先的开放条件', () => {
  it('试单的日结不算，签约后第一天正式配送的日结才开放。之后结束合约也不会再锁上', () => {
    const state = firstTrial();
    const candidate = businessOf(state).candidates[0]!;
    const locked = (): boolean => ruleLock(state, 'select', 'income') === 'firstBusiness' && !ruleOpen(state, 'select', 'income');
    expect(businessStarted(state)).toBe(false);
    expect(locked()).toBe(true);
    expectRejected(state, { type: 'setRules', rules: { select: 'income' } }, 'ruleLocked');

    spawnAt(state, 2);
    finishBatch(state, 5);
    must(state, { type: 'signBusiness', line, shop: candidate });
    expect(settleAndStart(state, 2).business).toEqual([{ line, tier: null, total: 6, onTime: 5, event: null, eventTier: null }]);
    expect(businessStarted(state)).toBe(false); // 试单的业务行没有档位，签了约也还没有配送过
    expect(locked()).toBe(true);

    spawnAt(state, 3);
    finishBatch(state, 6);
    expect(businessStarted(state)).toBe(false); // 配送完了，日结之前还没有记录
    expect(settleAndStart(state, 3).business).toEqual([{ line, tier: 1, total: 6, onTime: 6, event: null, eventTier: null }]);
    expect(businessStarted(state)).toBe(true);
    expect(ruleLock(state, 'select', 'income')).toBeNull();
    must(state, { type: 'setRules', rules: { select: 'income' } });
    expect(state.rules.select).toBe('income');

    must(state, { type: 'endBusiness', line });
    settleAndStart(state, 4); // 次日合约结束
    expect(businessOf(state)).toMatchObject({ phase: 'ready', shop: null, startDay: null });
    expect(businessStarted(state)).toBe(true);
    expect(ruleOpen(state, 'select', 'income')).toBe(true);
    expect(state.rules.select).toBe('income');
    must(state, { type: 'setRules', rules: { select: 'deadline' } });
    must(state, { type: 'setRules', rules: { select: 'income' } });
  });

  it('条件从日结记录里推出来，没有往 campaign.unlocks 加键：键还是原来的那些，也不随记录出现', () => {
    const state = firstTrial();
    const before = Object.keys(campaignOf(state).unlocks);
    expect(before).toEqual([...UNLOCK_KEYS]);
    spawnAt(state, 2);
    finishBatch(state, 5);
    must(state, { type: 'signBusiness', line, shop: businessOf(state).candidates[0]! });
    settleAndStart(state, 2);
    spawnAt(state, 3);
    finishBatch(state, 6);
    settleAndStart(state, 3);
    expect(businessStarted(state)).toBe(true);
    expect(Object.keys(campaignOf(state).unlocks)).toEqual(before);
  });

  it('沙盒模式没有业务：不受这条条件约束', () => {
    const sandbox = createState({ ...OPENING });
    expect(businessStarted(sandbox)).toBe(false);
    expect(ruleLock(sandbox, 'select', 'income')).toBeNull();
    expect(ruleOpen(sandbox, 'select', 'income')).toBe(true);
  });
});

describe('团餐档位', () => {
  it('升档经玩家确认，改店、改档、暂停和恢复次日一起生效', () => {
    const state = firstTrial();
    const candidates = businessOf(state).candidates;
    spawnAt(state, 2);
    finishBatch(state, 5);
    must(state, { type: 'signBusiness', line, shop: candidates[0]! });
    settleAndStart(state, 2);
    for (const day of [3, 4]) {
      spawnAt(state, day);
      finishBatch(state, 6);
      const record = settleAndStart(state, day);
      expect(record.business[0]?.event).toBe(day === 4 ? 'tierUnlocked' : null);
    }
    expect(businessOf(state)).toMatchObject({ tier: 1, maxTier: 2, goodDays: 0 });
    expectRejected(state, { type: 'setBusinessTier', line, tier: 3 }, 'businessTierLocked');
    expectRejected(state, { type: 'setBusinessShop', line, shop: 999 }, 'unknownTarget');
    must(state, { type: 'setBusinessTier', line, tier: 2 });
    must(state, { type: 'setBusinessShop', line, shop: candidates[1]! });
    must(state, { type: 'setBusinessPaused', line, paused: true });
    expect(businessOf(state)).toMatchObject({ phase: 'active', shop: candidates[0], tier: 1, pending: { day: 6, shop: candidates[1], tier: 2, paused: true } });
    expect(spawnAt(state, 5)).toHaveLength(6);
    finishBatch(state, 5);
    settleAndStart(state, 5);
    expect(businessOf(state)).toMatchObject({ phase: 'paused', shop: candidates[1], tier: 2, pending: null });
    expect(businessSchedule(state, line)).toBeNull();
    must(state, { type: 'setBusinessPaused', line, paused: false });
    expect(settleAndStart(state, 6).business).toEqual([]);
    expect(spawnAt(state, 7)).toHaveLength(12);
    expect(batchOrders(state).every((order) => order.merchant === candidates[1])).toBe(true);
  });

  it('连续两天低于六成自动降档，一档降不下时暂停。三档均分成两栋楼', () => {
    const state = firstTrial();
    const info = businessOf(state);
    Object.assign(info, { phase: 'active', trialDay: null, startDay: 2, shop: info.candidates[0], tier: 3, maxTier: 4 });
    for (const [day, tier, total, event] of [
      [2, 3, 16, null], [3, 3, 16, 'downgraded'], [4, 2, 12, null], [5, 2, 12, 'downgraded'],
      [6, 1, 6, null], [7, 1, 6, 'paused'],
    ] as const) {
      const orders = spawnAt(state, day);
      expect(orders).toHaveLength(total);
      const buildings = new Set(orders.map((order) => order.building));
      expect(buildings.size).toBe(tier >= 3 ? 2 : 1);
      for (const building of buildings) expect(orders.filter((order) => order.building === building)).toHaveLength(total / buildings.size);
      finishBatch(state, 0);
      expect(settleAndStart(state, day).business[0]).toMatchObject({ line, tier, total, event });
    }
    expect(info).toMatchObject({ phase: 'paused', tier: 1, maxTier: 4, badDays: 0 });
    expect(info.recent.map((r) => r.day)).toEqual([6, 7]);
    expect(businessSchedule(state, line)).toBeNull();
  });
});

describe('团餐与核心统计和副本', () => {
  it('午高峰包含试单，不把同一时刻的普通订单算入高峰', () => {
    const state = firstTrial();
    state.step = 2 * DAY_STEPS + tick;
    addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 0 });
    spawnAt(state, 2);
    finishBatch(state, 5);
    expect(liveRows(state)?.rows[0]).toMatchObject({ onTime: 5, cancelled: 1 });
    state.step = summaryStep(2, 'noon');
    const summary = peakSummary(state, 2, 'noon');
    expect(summary).toMatchObject({ nOrders: 6, nOnTime: 5, nCancelled: 1 });
    expect(windowStats(state, summary.period.start, summary.period.end).nOrders).toBe(0);
    expect(peakSummary(state, 2, 'evening').nOrders).toBe(0);
    expect(settleAndStart(state, 2)).toMatchObject({ ordered: 7, onTime: 5, cancelled: 1 });
  });

  it('业务使用独立随机数流，同种子重复一致，星级出现差异以前普通订单相同', () => {
    const first = withMoney(unlockAll(runningState(42)));
    const info = businessOf(first);
    Object.assign(info, { phase: 'ready', openDay: 0, candidates: [0, 2, 8] });
    const ordinary = structuredClone(first);
    must(first, { type: 'signBusiness', line, shop: 0 });
    const again = structuredClone(first);
    const signatures = (state: SimState, day: number) => state.orders.filter((order) => order.line === -1 && order.tOrder >= day * DAY_STEPS)
      .map(({ tOrder, merchant, building, prepDone, portion }) => [tOrder, merchant, building, prepDone, portion]);
    let batches = 0;
    for (let day = 0; day < 6; day++) {
      const boundary = (day + 1) * DAY_STEPS;
      for (const state of [first, ordinary, again]) advance(state, boundary - state.step);
      expect(hashState(first)).toBe(hashState(again));
      expect(signatures(first, day)).toEqual(signatures(ordinary, day));
      expect(first.rng.orders).toEqual(ordinary.rng.orders);
      if (day > 0 && first.orders.some((order) => order.line === line)) batches += 1;
      for (const state of [first, ordinary, again]) step(state);
      if (campaignOf(first).districts.some((d, k) => d.star !== campaignOf(ordinary).districts[k]?.star)) break;
    }
    expect(first.rng.business).not.toEqual(ordinary.rng.business);
    expect(batches).toBeGreaterThan(0);
  });

  it('签约与调整命令转给副本，离线结算不会推进业务', () => {
    const state = firstTrial();
    spawnAt(state, 2);
    finishBatch(state, 5);
    const info = businessOf(state);
    const shadow = openShadow(structuredClone(state), 2, 'noon');
    for (const command of [
      { type: 'signBusiness', shop: info.candidates[0]!, line },
      { type: 'setBusinessShop', shop: info.candidates[1]!, line },
      { type: 'setBusinessPaused', paused: true, line },
    ] as const) {
      must(state, command);
      forwardToShadow(shadow, state, command);
      expect(shadow.diverged).toBe(false);
    }
    expect(campaignOf(shadow.state).business).toEqual(campaignOf(state).business);
    const before = structuredClone(info);
    const at = state.step;
    settleAway(state, 1800);
    expect(state.step).toBe(at);
    expect(info).toEqual(before);
  });
});
