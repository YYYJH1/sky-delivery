import { describe, expect, it } from 'vitest';
import { SHOP_DISH_KINDS_V1 } from '../src/content/shop_kinds_v1.ts';
import { businessArrivals, businessDayStart, businessTrials } from '../src/core/campaign/business.ts';
import {
  AFTERNOON_TEA_LINE as TEA, BUSINESS_V1, DAY_STEPS, GROUP_MEAL_LINE as MEAL, LATE_NIGHT_LINE as NIGHT,
  OrderStatus, PROMISE_STEPS, addOrder, businessMaxTier, businessReservedSlots, businessSchedule,
  businessSlotLimit, refreshShops, settleDay,
} from '../src/core/index.ts';
import type { Order, SimState } from '../src/core/index.ts';
import { campaignOf, expectRejected, must, quietState } from './campaign-helpers.ts';

const day = 3;

function city(campus = true) {
  const state = quietState({ orderEndStep: null });
  const campaign = campaignOf(state);
  Object.assign(campaign.districts[1]!, { open: true, star: 2 });
  campaign.districts[2]!.open = campus;
  refreshShops(state);
  state.step = day * DAY_STEPS;
  return { state, campaign, lines: campaign.business.lines };
}

function spawnWindow(state: SimState, line: number, current = day, interleave = false): Order[] {
  const rule = BUSINESS_V1.lines[line]!;
  for (let tick = rule.tick; tick < rule.tick + rule.duration!; tick++) {
    state.step = current * DAY_STEPS + tick;
    businessArrivals(state);
    if (interleave && tick === rule.tick + 1) addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 0 });
  }
  return state.orders.filter((order) => order.line === line && Math.floor(order.tOrder / DAY_STEPS) === current);
}

function finish(order: Order, at: number, onTime = true): void {
  if (onTime) {
    order.status = OrderStatus.Delivered;
    order.tDeliver = at;
  } else {
    order.status = OrderStatus.Cancelled;
    order.tCancel = at;
  }
}

describe('额外业务线', () => {
  it('满足各自的开放条件后出现，六份免费试单安排在下一天，五份准时才能签约', () => {
    const { state, campaign, lines } = city();
    campaign.progress.onTime = 999;
    businessDayStart(state, day);
    expect(lines[TEA]).toMatchObject({ phase: 'trial', openDay: day, trialDay: null });
    expect(lines[NIGHT]?.phase).toBe('locked');
    expect(businessSchedule(state, TEA)).toBeNull();
    campaign.progress.onTime++;
    businessDayStart(state, day);
    expect(lines[NIGHT]).toMatchObject({ phase: 'trial', openDay: day, trialDay: null });
    const money = campaign.money;
    must(state, { type: 'retryBusinessTrial', line: TEA });
    expectRejected(state, { type: 'retryBusinessTrial', line: TEA }, 'businessTrialPending');
    expect(lines[TEA]?.trialDay).toBe(day + 1);
    expect(campaign.money).toBe(money);
    for (const current of [day + 1, day + 2]) {
      const orders = spawnWindow(state, TEA, current, true);
      expect(orders).toHaveLength(6);
      orders.forEach((order, i) => finish(order, order.tOrder + 60, i < (current === day + 1 ? 4 : 5)));
      businessTrials(state);
      state.step = (current + 1) * DAY_STEPS;
      expect(settleDay(state, current).business).toEqual([
        { line: TEA, tier: null, total: 6, onTime: current === day + 1 ? 4 : 5, event: null, eventTier: null },
      ]);
      if (current === day + 1) {
        expect(lines[TEA]?.phase).toBe('trial');
        state.step--;
        must(state, { type: 'retryBusinessTrial', line: TEA });
      }
    }
    expect(lines[TEA]?.phase).toBe('ready');
    must(state, { type: 'signBusiness', line: TEA });
    expect(lines[TEA]).toMatchObject({ phase: 'active', shop: null, startDay: day + 4 });
  });

  it('下午茶由已开业的咖啡和糖水店分时出单，每栋写字楼收到两到三份', () => {
    const { state, lines } = city();
    Object.assign(lines[TEA]!, { phase: 'active', startDay: day, tier: 3, maxTier: 3 });
    const orders = spawnWindow(state, TEA, day, true);
    const rule = BUSINESS_V1.lines[TEA]!;
    expect(orders).toHaveLength(rule.tiers[2]!.count);
    expect(lines[TEA]?.batch?.orderIds).toEqual(orders.map(({ id }) => id));
    expect(orders[1]!.id - orders[0]!.id).toBe(2);
    expect(new Set(orders.map(({ tOrder }) => tOrder)).size).toBe(orders.length);
    const byBuilding = new Map<number, number>();
    for (const { tOrder, merchant, building } of orders) {
      expect(tOrder % DAY_STEPS).toBeGreaterThanOrEqual(1650);
      expect(tOrder % DAY_STEPS).toBeLessThan(1950);
      expect(rule.dishes).toContain(SHOP_DISH_KINDS_V1[merchant]);
      expect(state.world.buildings[building]!.district).toBe(1);
      byBuilding.set(building, (byBuilding.get(building) ?? 0) + 1);
    }
    for (const count of byBuilding.values()) expect([2, 3]).toContain(count);
  });

  it('夜宵开通大学城后约四成跨片区，跨日的准时单补回下单当日业务记录', () => {
    for (const campus of [false, true]) {
      const { state, campaign, lines } = city(campus);
      if (!campus) {
        lines[NIGHT]!.phase = 'trial';
        expectRejected(state, { type: 'retryBusinessTrial', line: NIGHT }, 'businessShopsClosed');
        campaign.districts[0]!.star = 2;
        refreshShops(state);
      }
      Object.assign(lines[NIGHT]!, { phase: 'active', startDay: day, tier: 3, maxTier: 3 });
      const orders = spawnWindow(state, NIGHT);
      const rule = BUSINESS_V1.lines[NIGHT]!;
      expect(orders).toHaveLength(rule.tiers[2]!.count);
      expect(orders.every(({ tOrder, merchant }) =>
        tOrder % DAY_STEPS >= 3150 && tOrder % DAY_STEPS < 3550 && rule.dishes.includes(SHOP_DISH_KINDS_V1[merchant]!),
      )).toBe(true);
      const cross = orders.filter(({ merchant, building }) => state.world.merchants[merchant]!.district !== state.world.buildings[building]!.district);
      expect(cross).toHaveLength(campus ? Math.round(orders.length * 0.4) : 0);
      const last = orders.at(-1)!;
      const ordinary = addOrder(state, { merchant: last.merchant, building: last.building, portion: 1, prepSteps: 0 });
      expect(last.amount).toBeCloseTo(ordinary.amount * 1.3);
      orders.slice(0, -1).forEach((order) => finish(order, order.tOrder + 10));
      must(state, { type: 'setBusinessTier', line: NIGHT, tier: 2 });
      state.step = (day + 1) * DAY_STEPS;
      expect(last.tOrder + PROMISE_STEPS).toBeGreaterThan(state.step);
      const record = settleDay(state, day);
      expect(record.business[0]).toMatchObject({ line: NIGHT, total: orders.length, onTime: orders.length - 1, pending: true });
      expect(lines[NIGHT]?.recent).toEqual([]);
      businessDayStart(state, day + 1);
      expectRejected(state, { type: 'setBusinessPaused', line: NIGHT, paused: true }, 'businessChangePending');
      state.step++;
      finish(last, state.step);
      businessTrials(state);
      expect(record.business).toEqual([{ line: NIGHT, tier: 3, total: orders.length, onTime: orders.length, event: null, eventTier: null }]);
      expect(lines[NIGHT]?.recent).toEqual([{ day, total: orders.length, onTime: orders.length }]);
      expect(lines[NIGHT]).toMatchObject({ tier: 2, pending: null });
    }
  });

  it('暂停保留名额，次日解约释放名额，阶段奖励允许第三条合同', () => {
    const { state, campaign, lines } = city();
    Object.assign(lines[MEAL]!, { phase: 'active', candidates: [0], shop: 0, startDay: day });
    Object.assign(lines[TEA]!, { phase: 'paused', startDay: day });
    lines[NIGHT]!.phase = 'ready';
    expect(businessReservedSlots(state)).toBe(2);
    expectRejected(state, { type: 'signBusiness', line: NIGHT }, 'businessSlotsFull');
    const rewarded = structuredClone(state);
    campaignOf(rewarded).progress.rewards.businessSlots = 1;
    expect(businessSlotLimit(rewarded)).toBe(3);
    must(rewarded, { type: 'signBusiness', line: NIGHT });
    expect(businessReservedSlots(rewarded)).toBe(3);
    campaign.progress.rewards.businessSlots = 0;
    must(state, { type: 'endBusiness', line: TEA });
    expect(businessReservedSlots(state)).toBe(1);
    must(state, { type: 'signBusiness', line: NIGHT });
    state.step = (day + 1) * DAY_STEPS;
    businessDayStart(state, day + 1);
    expect(lines[TEA]).toMatchObject({ phase: 'ready', pending: null, startDay: null, tier: 1 });
    expect(businessSchedule(state, NIGHT)).not.toBeNull();
  });

  it('暂停期间不算连续接单天数，恢复后需重新连续达标', () => {
    const { state, lines } = city();
    Object.assign(lines[TEA]!, { phase: 'active', startDay: day });
    for (const current of [day, day + 2, day + 3]) {
      const orders = spawnWindow(state, TEA, current);
      orders.forEach((order) => finish(order, order.tOrder + 30));
      state.step = (current + 1) * DAY_STEPS;
      const record = settleDay(state, current);
      expect(record.business[0]?.event).toBe(current === day + 3 ? 'tierUnlocked' : null);
    }
    expect(lines[TEA]).toMatchObject({ tier: 1, maxTier: 2 });
  });

  it('实际启用三档时获得里程碑，五档需要先开放四档并领取对应奖励', () => {
    const { state, campaign, lines } = city();
    Object.assign(lines[TEA]!, { phase: 'active', startDay: day, tier: 2, maxTier: 3 });
    must(state, { type: 'setBusinessTier', line: TEA, tier: 3 });
    expect(campaign.progress.milestones.some(({ id }) => id === 'business-1')).toBe(false);
    state.step = (day + 1) * DAY_STEPS;
    businessDayStart(state, day + 1);
    expect(campaign.progress.milestones.filter(({ id }) => id === 'business-1')).toHaveLength(1);
    campaign.progress.rewards.businessTiers[TEA] = 1;
    expect(businessMaxTier(state, TEA)).toBe(3);
    expectRejected(state, { type: 'setBusinessTier', line: TEA, tier: 5 }, 'businessTierLocked');
    lines[TEA]!.maxTier = 4;
    expect(businessMaxTier(state, TEA)).toBe(5);
    must(state, { type: 'setBusinessTier', line: TEA, tier: 5 });
  });
});
