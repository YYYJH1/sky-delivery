// 片区活动的记录：结算时写进 campaign.districtActivityLog，最多留最近 7 场，只用于显示，不影响模拟。
import { describe, expect, it } from 'vitest';
import {
  DAY_STEPS, DISTRICT_ACTIVITIES, DISTRICT_ACTIVITY_LOG_LIMIT, advance, createState, districtActivityRecords,
  hashState, peakRecord, recordPeakSummary, settleDay, summaryStep,
} from '../src/core/index.ts';
import { businessArrivals, businessTrials } from '../src/core/campaign/business.ts';
import { activityOrders, eveningOrders, runActivity } from './activity-log-helpers.ts';
import { campaignOf } from './campaign-helpers.ts';
import { at, bookActivity, cancelOrder, deliverOnTime, eastStationWithFleet, fiveDistrictCity, officeStation } from './staff-helpers.ts';

describe('活动记录：结算时写入', () => {
  it('没有办过活动时没有记录，也没有记录这一项', () => {
    const state = fiveDistrictCity();
    expect(districtActivityRecords(state)).toEqual([]);
    expect('districtActivityLog' in campaignOf(state)).toBe(false);
    bookActivity(state, 0, 'singleShop');
    expect(districtActivityRecords(state)).toEqual([]);
    expect('districtActivityLog' in campaignOf(state)).toBe(false);
  });

  it('每场的字段：日期、片区、做法、准时超时取消，写字楼分批时每一批的准时数和单数', () => {
    const state = fiveDistrictCity();
    officeStation(state);
    const day = runActivity(state, 1, 'split', ['onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'late', 'cancelled']);
    const result = campaignOf(state).districtActivity!.result!;
    expect(result).toMatchObject({ onTime: 6, total: 8 });
    const shop = campaignOf(state).districtActivity!.shops[0]!;
    expect(districtActivityRecords(state)).toEqual([{
      day, district: 1, mode: 'split', crew: null, onTime: 6, late: 1, cancelled: 1,
      batches: [{ shop, onTime: 4, total: 4 }, { shop, onTime: 2, total: 4 }],
      peakDistrict: 1, peakPct: null,
    }]);
  });

  it('集中出餐只有一批；老街两家店分单时每家店一批', () => {
    const compact = fiveDistrictCity();
    runActivity(compact, 1, 'compact', ['onTime', 'onTime', 'late']);
    const shop = campaignOf(compact).districtActivity!.shops[0]!;
    expect(districtActivityRecords(compact)[0]).toMatchObject({
      mode: 'compact', onTime: 6, late: 2, cancelled: 0, batches: [{ shop, onTime: 6, total: 8 }],
    });

    const two = fiveDistrictCity();
    runActivity(two, 0, 'twoShops', ['onTime', 'onTime', 'late', 'onTime', 'cancelled', 'onTime']);
    const [first, second] = campaignOf(two).districtActivity!.shops as [number, number];
    expect(districtActivityRecords(two)[0]).toMatchObject({
      district: 0, mode: 'twoShops', onTime: 4, late: 1, cancelled: 1,
      batches: [{ shop: first, onTime: 2, total: 3 }, { shop: second, onTime: 2, total: 3 }],
    });
  });

  it('准时、超时和取消加起来是活动的全部订单：到了结算时刻还没送到的订单算超时', () => {
    const state = fiveDistrictCity();
    const day = bookActivity(state, 0, 'singleShop');
    const { tick, count } = DISTRICT_ACTIVITIES[0];
    at(state, day, tick);
    businessArrivals(state);
    const orders = activityOrders(state);
    orders.slice(0, 2).forEach(deliverOnTime);
    cancelOrder(orders[2]!, orders[2]!.tOrder + 100);
    // 其余三张一直没有结果，等到活动的结算时刻
    expect(campaignOf(state).districtActivity!.result).toBeNull();
    at(state, day, tick + 600);
    businessTrials(state);
    expect(campaignOf(state).districtActivity!.result).toMatchObject({ onTime: 2, total: count });
    expect(districtActivityRecords(state)[0]).toMatchObject({ onTime: 2, late: 3, cancelled: 1 });
  });

  it('记录的结算结果与原来的活动结果一致，奖金照旧', () => {
    const state = fiveDistrictCity();
    const before = campaignOf(state).money;
    runActivity(state, 1, 'compact', ['onTime']);
    const result = campaignOf(state).districtActivity!.result!;
    expect(result).toEqual({ onTime: 8, total: 8, bonus: DISTRICT_ACTIVITIES[1].reward, crewOnTime: 0 });
    expect(campaignOf(state).money).toBe(before + DISTRICT_ACTIVITIES[1].reward);
    expect(districtActivityRecords(state)[0]).toMatchObject({ onTime: 8, late: 0, cancelled: 0 });
  });

  it('新预约会覆盖当前的活动，已结算的记录留着', () => {
    const state = fiveDistrictCity();
    const first = runActivity(state, 0, 'singleShop', ['onTime']);
    const second = bookActivity(state, 1, 'compact');
    expect(second).toBe(first + 1);
    expect(campaignOf(state).districtActivity).toMatchObject({ district: 1, day: second, result: null });
    expect(districtActivityRecords(state).map(({ day, district }) => [day, district])).toEqual([[first, 0]]);
  });
});

describe('活动记录：最多留最近 7 场', () => {
  it('满了之后丢最早的一场，按结算的先后留下最近的 7 场', () => {
    expect(DISTRICT_ACTIVITY_LOG_LIMIT).toBe(7);
    const state = fiveDistrictCity();
    const days: number[] = [];
    for (let i = 0; i < DISTRICT_ACTIVITY_LOG_LIMIT + 2; i++) {
      days.push(i % 2 === 0 ? runActivity(state, 0, 'singleShop', ['onTime']) : runActivity(state, 1, 'compact', ['late']));
      const kept = districtActivityRecords(state);
      expect(kept).toHaveLength(Math.min(i + 1, DISTRICT_ACTIVITY_LOG_LIMIT));
      expect(kept.map(({ day }) => day)).toEqual(days.slice(-DISTRICT_ACTIVITY_LOG_LIMIT));
    }
    const kept = districtActivityRecords(state);
    expect(kept[0]!.day).toBe(days[2]);
    expect(kept.at(-1)!.day).toBe(days.at(-1));
    // 丢掉的是最早的两场，留下的每一场仍是完整的记录
    expect(kept.map(({ district }) => district)).toEqual([0, 1, 0, 1, 0, 1, 0]);
  });
});

describe('活动记录：相邻片区和晚高峰的准时率', () => {
  it('没有抽调时相邻片区是活动所在的片区', () => {
    const state = fiveDistrictCity();
    runActivity(state, 2, 'shared', ['onTime']);
    expect(districtActivityRecords(state)[0]).toMatchObject({ district: 2, crew: null, peakDistrict: 2 });
  });

  it('林晓从某座站抽调时，记下站和架数，相邻片区是那座站所在的片区', () => {
    const state = fiveDistrictCity();
    const office = officeStation(state, 2);
    runActivity(state, 2, 'dedicated', ['onTime', 'late'], { station: office, count: 2 });
    expect(districtActivityRecords(state)[0]).toMatchObject({
      district: 2, mode: 'dedicated', crew: { station: office, count: 2 }, peakDistrict: 1, onTime: 3, late: 3,
    });

    const one = fiveDistrictCity();
    const station = officeStation(one, 2);
    runActivity(one, 2, 'dedicated', ['onTime'], { station, count: 1 });
    expect(districtActivityRecords(one)[0]!.crew).toEqual({ station, count: 1 });

    const east = fiveDistrictCity();
    const eastStation = eastStationWithFleet(east);
    runActivity(east, 4, 'trainStaged', ['onTime'], { station: eastStation, count: 2 });
    expect(districtActivityRecords(east)[0]).toMatchObject({ district: 4, crew: { station: eastStation, count: 2 }, peakDistrict: 4 });
  });

  it('晚高峰的准时率在日结时补上，取自这一天晚高峰小结里相邻片区的一行', () => {
    const state = fiveDistrictCity();
    const office = officeStation(state, 2);
    const day = runActivity(state, 2, 'dedicated', ['onTime'], { station: office, count: 2 });
    expect(districtActivityRecords(state)[0]!.peakPct).toBeNull();

    // 写字楼区晚高峰 5 单里 3 单准时，大学城晚高峰 4 单里 1 单准时：记录取的是抽调站所在的写字楼区
    eveningOrders(state, day, 1, { onTime: 3, late: 1, cancelled: 1 });
    eveningOrders(state, day, 2, { onTime: 1, late: 3 });
    state.step = summaryStep(day, 'evening');
    recordPeakSummary(state, day, 'evening');
    expect(districtActivityRecords(state)[0]!.peakPct).toBeNull();

    state.step = (day + 1) * DAY_STEPS;
    settleDay(state, day);
    const rows = peakRecord(state, day, 'evening')!.districts;
    expect(rows.find((row) => row.district === 1)).toMatchObject({ n: 5, onTime: 3, pct: 60 });
    expect(rows.find((row) => row.district === 2)).toMatchObject({ n: 4, onTime: 1, pct: 25 });
    expect(districtActivityRecords(state)[0]).toMatchObject({ peakDistrict: 1, peakPct: 60 });
  });

  it('晚高峰没有这个片区的订单时准时率为空；只补当天的记录', () => {
    const state = fiveDistrictCity();
    const first = runActivity(state, 0, 'singleShop', ['onTime']);
    eveningOrders(state, first, 1, { onTime: 2 });
    state.step = summaryStep(first, 'evening');
    recordPeakSummary(state, first, 'evening');
    state.step = (first + 1) * DAY_STEPS;
    settleDay(state, first);
    expect(districtActivityRecords(state)[0]).toMatchObject({ day: first, peakDistrict: 0, peakPct: null });

    // 第二天的活动结算之后，第一天的日结已经过了，第二天的记录等自己那天的日结
    const second = runActivity(state, 0, 'singleShop', ['onTime']);
    eveningOrders(state, second, 0, { onTime: 4, late: 1 });
    state.step = summaryStep(second, 'evening');
    recordPeakSummary(state, second, 'evening');
    expect(districtActivityRecords(state).map(({ peakPct }) => peakPct)).toEqual([null, null]);
    state.step = (second + 1) * DAY_STEPS;
    settleDay(state, second);
    expect(districtActivityRecords(state).map(({ day, peakPct }) => [day, peakPct])).toEqual([[first, null], [second, 80]]);
  });
});

describe('活动记录只用于显示', () => {
  it('哈希只多了记录这一项：把记录拿掉，办活动的这一天与改动之前逐步相同', () => {
    const withLog = fiveDistrictCity();
    runActivity(withLog, 1, 'compact', ['onTime', 'late']);
    const hashWith = hashState(withLog);
    const log = campaignOf(withLog).districtActivityLog!;
    delete campaignOf(withLog).districtActivityLog;
    const hashWithout = hashState(withLog);
    expect(hashWith).not.toBe(hashWithout);
    campaignOf(withLog).districtActivityLog = log;
    expect(hashState(withLog)).toBe(hashWith);
  });

  it('空的记录与没有记录的哈希相同，记录里的内容都进哈希', () => {
    const state = createState({ mode: 'campaign', seed: 11 });
    const bare = hashState(state);
    campaignOf(state).districtActivityLog = [];
    expect(hashState(state)).toBe(bare);

    const played = fiveDistrictCity();
    runActivity(played, 0, 'singleShop', ['onTime']);
    const base = hashState(played);
    districtActivityRecords(played)[0]!.peakPct = 50;
    const changed = hashState(played);
    expect(changed).not.toBe(base);
    districtActivityRecords(played)[0]!.batches[0]!.onTime -= 1;
    expect(hashState(played)).not.toBe(changed);
  });

  it('没有活动的经营局面不产生记录，也不改变推进的结果', () => {
    const a = createState({ mode: 'campaign', seed: 11 });
    const b = createState({ mode: 'campaign', seed: 11 });
    advance(a, DAY_STEPS + 100);
    advance(b, DAY_STEPS + 100);
    expect('districtActivityLog' in campaignOf(a)).toBe(false);
    expect(hashState(a)).toBe(hashState(b));
  });
});
