// 何晴的成绩读片区活动的记录：分批出餐的每一批成绩，与结算前按订单算的一致；活动办完之后她仍留在店里。
import { describe, expect, it } from 'vitest';
import { districtActivityRecords } from '../src/core/index.ts';
import { businessTrials } from '../src/core/campaign/business.ts';
import { mealPackerPost, settledPackerActivity } from '../src/render/scene.ts';
import { mealPackerLine, mealPackerScore, staffLines, staffPaper } from '../src/ui/staff.ts';
import { activityOrders, decide, issueActivity, runActivity } from './activity-log-helpers.ts';
import { campaignOf } from './campaign-helpers.ts';
import { at, fiveDistrictCity, officeStation, signGroupMeal } from './staff-helpers.ts';

const SPACE = '　';

describe('何晴的成绩读活动记录', () => {
  it('分批出餐：结算前按订单算，结算后读记录，两处是同一句', () => {
    const state = fiveDistrictCity();
    officeStation(state);
    const day = issueActivity(state, 1, 'split');
    decide(activityOrders(state), ['onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'late', 'onTime']);
    expect(campaignOf(state).districtActivity!.result).toBeNull();
    const live = mealPackerLine(state);
    expect(live).toBe(`首批准时 4/4${SPACE}二批准时 3/4`);

    businessTrials(state);
    expect(campaignOf(state).districtActivity!.result).not.toBeNull();
    expect(districtActivityRecords(state)[0]).toMatchObject({ day, batches: [{ onTime: 4, total: 4 }, { onTime: 3, total: 4 }] });
    expect(mealPackerLine(state)).toBe(live);
    expect(mealPackerScore(state)).toEqual({ batches: [{ onTime: 4, total: 4 }, { onTime: 3, total: 4 }], all: { onTime: 7, total: 8 } });
  });

  it('结算之后读的是记录：改记录，句子跟着变；订单移出之后句子不变', () => {
    const state = fiveDistrictCity();
    officeStation(state);
    runActivity(state, 1, 'split', ['onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'late', 'onTime']);
    expect(mealPackerLine(state)).toBe(`首批准时 4/4${SPACE}二批准时 3/4`);
    const record = districtActivityRecords(state)[0]!;
    record.batches[1]!.onTime = 1;
    expect(mealPackerLine(state)).toBe(`首批准时 4/4${SPACE}二批准时 1/4`);
    record.batches[1]!.onTime = 3;

    state.orderBase += state.orders.length;
    state.orders.length = 0;
    state.pending.length = 0;
    state.openQueue.length = 0;
    expect(mealPackerLine(state)).toBe(`首批准时 4/4${SPACE}二批准时 3/4`);
  });

  it('集中出餐：写准时数，不分首批和二批', () => {
    const state = fiveDistrictCity();
    officeStation(state);
    const day = issueActivity(state, 1, 'compact');
    decide(activityOrders(state), ['onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'cancelled']);
    expect(mealPackerLine(state)).toBe('准时 7/8');
    at(state, day, 200);
    businessTrials(state);
    expect(mealPackerLine(state)).toBe('准时 7/8');
    expect(mealPackerScore(state)?.batches).toBeNull();
  });

  it('老街两家店分单：她站的店只数这家店的三单，另一家店的成绩不影响她', () => {
    const state = fiveDistrictCity();
    const day = issueActivity(state, 0, 'twoShops');
    decide(activityOrders(state), ['onTime', 'onTime', 'onTime', 'late', 'late', 'cancelled']);
    expect(mealPackerLine(state)).toBe('准时 3/3');
    at(state, day, 200);
    businessTrials(state);
    expect(districtActivityRecords(state)[0]!.batches.map(({ onTime, total }) => [onTime, total])).toEqual([[3, 3], [0, 3]]);
    expect(mealPackerLine(state)).toBe('准时 3/3');
    expect(mealPackerScore(state)?.batches).toBeNull();
  });

  it('到结算时刻还有订单没送到：算超时，她的句子照样写出成绩', () => {
    const state = fiveDistrictCity();
    officeStation(state);
    const day = issueActivity(state, 1, 'split');
    const orders = activityOrders(state);
    decide(orders.slice(0, 4), ['onTime']);
    expect(mealPackerLine(state)).not.toContain('准时');
    at(state, day, 150 + 400);
    businessTrials(state);
    expect(campaignOf(state).districtActivity!.result).toMatchObject({ onTime: 4, total: 8 });
    expect(mealPackerLine(state)).toBe(`首批准时 4/4${SPACE}二批准时 0/4`);
  });
});

describe('活动办完之后何晴留在店里', () => {
  it('办完的当天她仍站在活动的店里，点她开活动纸条，第二天回到平时', () => {
    const state = fiveDistrictCity();
    officeStation(state);
    expect(settledPackerActivity(state)).toBeNull();
    const day = issueActivity(state, 1, 'split');
    const shop = campaignOf(state).districtActivity!.shops[0]!;
    expect(settledPackerActivity(state)).toBeNull();
    decide(activityOrders(state), ['onTime']);
    businessTrials(state);
    expect(settledPackerActivity(state)).toBe(campaignOf(state).districtActivity);
    expect(mealPackerPost(state)).toEqual({ shop, source: 'activity' });
    expect(staffLines(state).mealPacker).toBe(`首批准时 4/4${SPACE}二批准时 4/4`);
    expect(staffPaper('mealPacker', state)).toEqual({ kind: 'activity', district: 1 });

    at(state, day + 1, 0);
    expect(settledPackerActivity(state)).toBeNull();
    expect(mealPackerPost(state)).toBeNull();
    expect(mealPackerLine(state)).toBeNull();
    expect(staffPaper('mealPacker', state)).toBeNull();
  });

  it('当天另有团餐时，活动办完她去团餐的店，原来的先后不变', () => {
    const state = fiveDistrictCity();
    officeStation(state);
    const meal = signGroupMeal(state);
    const day = issueActivity(state, 1, 'compact');
    const activityShop = campaignOf(state).districtActivity!.shops[0]!;
    expect(mealPackerPost(state)).toEqual({ shop: activityShop, source: 'activity' });
    decide(activityOrders(state), ['onTime']);
    businessTrials(state);
    expect(campaignOf(state).districtActivity!.result).not.toBeNull();
    at(state, day, 400);
    expect(mealPackerPost(state)).toEqual({ shop: meal, source: 'meal' });
    expect(mealPackerLine(state)).toBe('11:10 出 6 份');
  });

  it('活动还没办完时和原来一样：站在店里，写出餐的安排', () => {
    const state = fiveDistrictCity();
    officeStation(state);
    issueActivity(state, 1, 'split');
    expect(mealPackerPost(state)?.source).toBe('activity');
    expect(mealPackerLine(state)).toBe(`9:45 出 4 份${SPACE}10:00 出 4 份`);
  });
});
