import { describe, expect, it } from 'vitest';
import { BUSINESS_LINES, DAY_STEPS, GROUP_MEAL_LINE, addOrder, businessSchedule, deliverOrder, peakSummary, refreshShops, settleDay, summaryStep } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { businessArrivals, businessDayStart } from '../src/core/campaign/business.ts';
import { OPERATING_WEEK_MEAL_SECOND_TICK } from '../src/core/campaign/operating-week.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, must, quietState, withMoney } from './campaign-helpers.ts';

const contractDay = 18;
const firstWeekDay = contractDay + 1;
const firstTick = BUSINESS_LINES[GROUP_MEAL_LINE]!.tick;
const mealOrders = (state: SimState) => state.orders.filter(({ line }) => line === GROUP_MEAL_LINE);

function signedMeal(tier: number): SimState {
  const state = withMoney(quietState({ orderEndStep: null }));
  const campaign = campaignOf(state);
  for (const district of campaign.districts) Object.assign(district, { open: true, star: 4 });
  refreshShops(state);
  state.step = contractDay * DAY_STEPS;
  campaign.ending = { step: state.step, days: contractDay, orders: 1000 };
  businessDayStart(state, contractDay);
  Object.assign(campaign.business.lines[GROUP_MEAL_LINE]!, {
    phase: 'ready', candidates: [0], maxTier: tier,
  });
  must(state, { type: 'signBusiness', line: GROUP_MEAL_LINE, shop: 0 });
  must(state, { type: 'setBusinessTier', line: GROUP_MEAL_LINE, tier });
  return state;
}

function beginMealDay(state: SimState): void {
  state.step = firstWeekDay * DAY_STEPS;
  businessDayStart(state, firstWeekDay);
}

function arriveAt(state: SimState, tick: number): void {
  state.step = firstWeekDay * DAY_STEPS + tick;
  businessArrivals(state);
}

describe('经营周团餐分批', () => {
  it('两批发单保留同一份合同与订单内容，读档后继续发第二批并归入同一场午高峰', () => {
    const concentrated = signedMeal(3);
    let split = structuredClone(concentrated);
    split.step += firstTick; // 签约日的午餐已开始，经营周从合同生效当日开始。
    must(split, { type: 'startOperatingWeek' });
    must(split, { type: 'setWeekMealPlan', mode: 'split' });
    for (const state of [concentrated, split]) {
      beginMealDay(state);
      arriveAt(state, firstTick);
    }
    expect(mealOrders(concentrated)).toHaveLength(16);
    expect(mealOrders(split)).toHaveLength(8);
    expect(new Set(mealOrders(split).map(({ building }) => building)).size).toBe(2);
    expect(businessSchedule(concentrated, GROUP_MEAL_LINE)?.splitAt).toBeUndefined();
    expect(businessSchedule(split, GROUP_MEAL_LINE)).toMatchObject({ tick: firstTick, splitAt: OPERATING_WEEK_MEAL_SECOND_TICK, count: 16 });
    // 改为集中出餐只影响次日。今天的第二批仍按已装好的计划发单。
    must(split, { type: 'setWeekMealPlan', mode: 'concentrated' });

    const saved = serializeSave(split, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    split = loaded.state;
    expect(businessSchedule(split, GROUP_MEAL_LINE)?.splitAt).toBe(OPERATING_WEEK_MEAL_SECOND_TICK);
    arriveAt(split, OPERATING_WEEK_MEAL_SECOND_TICK - 1);
    const ordinary = addOrder(split, { merchant: 0, building: 0, portion: 1, prepSteps: 0 });
    expect(mealOrders(split)).toHaveLength(8);
    arriveAt(split, OPERATING_WEEK_MEAL_SECOND_TICK);
    businessArrivals(split);
    expect(mealOrders(split)).toHaveLength(16);
    expect(mealOrders(split).slice(8).every(({ tOrder }) => tOrder === split.step)).toBe(true);
    expect(mealOrders(split).slice(8).every(({ id }) => id > ordinary.id)).toBe(true);
    const signatures = (state: SimState) => mealOrders(state)
      .map(({ building, merchant, prepDone, tOrder, amount }) => JSON.stringify([building, merchant, prepDone - tOrder, amount]))
      .sort();
    expect(signatures(split)).toEqual(signatures(concentrated));
    expect(split.rng.business).toEqual(concentrated.rng.business);
    expect(split.rng.orders).toEqual(concentrated.rng.orders);

    for (const order of mealOrders(split)) deliverOrder(order, order.tOrder + 10);
    split.step = summaryStep(firstWeekDay, 'noon');
    expect(peakSummary(split, firstWeekDay, 'noon')).toMatchObject({ nOrders: 16, nOnTime: 16 });
    split.step = (firstWeekDay + 1) * DAY_STEPS;
    expect(settleDay(split, firstWeekDay).business).toEqual([
      { line: GROUP_MEAL_LINE, tier: 3, total: 16, onTime: 16, event: null, eventTier: null },
    ]);
    const expected = [{ onTime: 8, total: 8 }, { onTime: 8, total: 8 }];
    expect(split.campaign!.operatingWeek!.days[0]!.mealBatches).toEqual(expected);
    const packed = serializeSave(split, 0);
    if (!packed.ok) throw new Error(packed.reason.message);
    const reopened = parseSave(packed.text);
    if (!reopened.ok) throw new Error(reopened.reason.message);
    expect(reopened.state.campaign!.operatingWeek!.days[0]!.mealBatches).toEqual(expected);
  });

  it('团餐临时加量为奇数时，第一批多装一份，总份数与合同日程相符', () => {
    const state = signedMeal(2);
    must(state, { type: 'startOperatingWeek' });
    must(state, { type: 'setWeekMealPlan', mode: 'split' });
    beginMealDay(state);
    campaignOf(state).business.expansion!.today = {
      kind: 'businessSurge', line: GROUP_MEAL_LINE, day: firstWeekDay, start: firstTick, end: firstTick + 1,
    };
    arriveAt(state, firstTick);
    expect(mealOrders(state)).toHaveLength(8);
    arriveAt(state, OPERATING_WEEK_MEAL_SECOND_TICK);
    expect(mealOrders(state)).toHaveLength(15);
    expect(mealOrders(state).filter(({ tOrder }) => tOrder === state.step)).toHaveLength(7);
  });
});
