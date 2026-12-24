// 地图人物的状态一行：林晓（专班和经营周支援）、何晴（出餐和分批成绩）、孟川（东站两班车和反馈句），
// 点人物打开哪一张纸条，总览和本区的显示规则，点选的优先次序。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STR, fmt, stationNumeral } from '../src/content/strings.ts';
import {
  DAY_STEPS, DISTRICT_ACTIVITIES, DISTRICT_CAMPUS, GROUP_MEAL_LINE, NOON_WINDOW, OPERATING_WEEK_MEAL_SECOND_TICK, PROMISE_STEPS, SOUTH_MARKET_FAIR,
  activeDistrictActivity, createState, districtActivityWaves, hashState, procurementCommand, procurementPlan, operatingWeekFocus, operatingWeekSupportEditDay, peakWindow, southMarketFairOffer,
} from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { businessArrivals, businessTrials } from '../src/core/campaign/business.ts';
import { makeBoard } from '../src/render/geometry.ts';
import { eastTrainActivity, mealPackerPost, stationAttendantStation, staffMark } from '../src/render/scene.ts';
import type { StaffPoint } from '../src/render/scene.ts';
import { districtActivitiesView } from '../src/ui/district-activities.ts';
import { hitTest, pickStaff } from '../src/ui/map-hit.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import { clockText } from '../src/ui/schedule.ts';
import {
  eastContactLine, eastTrainFeedback, mealPackerLine, mealPackerScore, staffFrame, staffLines, staffOverview, staffPaper, staffPaperOpen,
  stationAttendantLine,
} from '../src/ui/staff.ts';
import { campaignOf, must } from './campaign-helpers.ts';
import {
  EAST_RULE, at, bookActivity, bookEast, cancelOrder, deliverLate, deliverOnTime, east, eastStationWithFleet, fiveDistrictCity, officeStation,
  signGroupMeal, trainOrders,
} from './staff-helpers.ts';

/** 站号的叫法：「三号站」。 */
const stationLabel = (station: number): string => `${stationNumeral(station + 1)}号站`;
const SPACE = '　';

describe('词表：状态一行的文字', () => {
  it('林晓、何晴、孟川的状态文字逐字核对，中间的空格是全角空格', () => {
    const t = STR.staff.status;
    expect(fmt(t.attendantWaiting, { time: '14:32', station: '三号站' })).toBe('14:32 起在三号站留机');
    expect(fmt(t.attendantWorking, { station: '三号站', count: 2 })).toBe(`三号站专班${SPACE}2 架`);
    expect(t.attendantDone).toBe('已收班');
    expect(fmt(t.packerSplit, { firstTime: '11:10', firstCount: 3, secondTime: '11:20', secondCount: 3 })).toBe(`11:10 出 3 份${SPACE}11:20 出 3 份`);
    expect(fmt(t.packerOne, { time: '11:10', count: 6 })).toBe('11:10 出 6 份');
    expect(fmt(t.packerSplitResult, { firstOnTime: 3, firstTotal: 3, secondOnTime: 2, secondTotal: 3 })).toBe(`首批准时 3/3${SPACE}二批准时 2/3`);
    expect(fmt(t.packerResult, { onTime: 5, total: 6 })).toBe('准时 5/6');
    expect(fmt(t.contactTimetable, { firstTime: '14:45', secondTime: '15:15', count: 4 })).toBe('14:45、15:15 两班车，各 4 单');
    expect(fmt(t.contactNext, { time: '15:15' })).toBe('第二班车 15:15 到站');
    expect(fmt(t.contactAllOnTime, { total: 8 })).toBe('两班车的 8 单全部准时送达。');
    expect(fmt(t.contactLate, { ordinal: '二', count: 3 })).toBe('第二班车有 3 单未准时。');
  });

  it('东站接驳员的角色和名字', () => {
    expect(STR.staff.eastContact).toBe('东站接驳员');
    expect(STR.staff.eastContactName).toBe('孟川');
  });
});

describe('林晓的状态一行', () => {
  /** 写字楼区有站，东站有站和两架飞机，预约了东站两班车的站前留机。返回各编号和出餐日。 */
  function stagedDay() {
    const state = fiveDistrictCity();
    const office = officeStation(state);
    const eastStation = eastStationWithFleet(state);
    const day = bookEast(state, 'trainStaged', eastStation);
    return { state, office, eastStation, day };
  }

  it('没有专班和支援的日子没有状态，他站在写字楼区最早的站', () => {
    const { state, office } = stagedDay();
    expect(stationAttendantStation(state)).toBe(office);
    expect(stationAttendantLine(state)).toBeNull();
    expect(staffLines(state).stationAttendant).toBeUndefined();
  });

  it('东站两班车：没到时间写几点起在哪座站留机，进行中写几架，两班之间写下一次留机，办完写已收班', () => {
    const { state, office, eastStation, day } = stagedDay();
    const first = EAST_RULE.tick - EAST_RULE.crewLead;
    const second = EAST_RULE.splitTick - EAST_RULE.crewLead;
    const waiting = (tick: number) => `${clockText(tick)} 起在${stationLabel(eastStation)}留机`;
    const working = `${stationLabel(eastStation)}专班${SPACE}2 架`;

    at(state, day, 0);
    expect(stationAttendantLine(state)).toBe(waiting(first));
    expect(stationAttendantLine(state)).toBe('14:32 起在' + stationLabel(eastStation) + '留机');
    expect(stationAttendantStation(state)).toBe(office);
    at(state, day, first - 1);
    expect(stationAttendantLine(state)).toBe(waiting(first));
    at(state, day, first);
    expect(stationAttendantLine(state)).toBe(working);
    expect(stationAttendantStation(state)).toBe(eastStation);
    at(state, day, EAST_RULE.tick + EAST_RULE.crewTail);
    expect(stationAttendantLine(state)).toBe(working);

    // 两班之间留机的窗口断开二十步：写第二次留机的时间，人仍然站在东站，不走回去
    at(state, day, EAST_RULE.tick + EAST_RULE.crewTail + 1);
    expect(stationAttendantLine(state)).toBe(waiting(second));
    expect(stationAttendantLine(state)).toBe('15:02 起在' + stationLabel(eastStation) + '留机');
    expect(stationAttendantStation(state)).toBe(eastStation);
    at(state, day, second - 1);
    expect(stationAttendantStation(state)).toBe(eastStation);
    at(state, day, second);
    expect(stationAttendantLine(state)).toBe(working);

    at(state, day, EAST_RULE.splitTick + EAST_RULE.crewTail + 1);
    expect(stationAttendantLine(state)).toBe('已收班');
    expect(stationAttendantStation(state)).toBe(office);
    // 第二天没有预约，状态收起
    at(state, day + 1, 0);
    expect(stationAttendantLine(state)).toBeNull();
  });

  it('出机的站退回之后没有留机的话，他回到平时的站', () => {
    const { state, office, eastStation, day } = stagedDay();
    at(state, day, EAST_RULE.tick - EAST_RULE.crewLead);
    expect(stationAttendantLine(state)).toContain('专班');
    state.stations[eastStation]!.removed = true;
    expect(stationAttendantLine(state)).toBeNull();
    expect(stationAttendantStation(state)).toBe(office);
    expect(staffPaper('stationAttendant', state)).toEqual({ kind: 'station', station: office });
  });

  it('活动结算之后立刻写已收班', () => {
    const { state, day } = stagedDay();
    at(state, day, EAST_RULE.tick);
    businessArrivals(state);
    at(state, day, EAST_RULE.splitTick);
    businessArrivals(state);
    for (const order of trainOrders(state)) deliverOnTime(order);
    state.step += 60;
    businessTrials(state);
    expect(campaignOf(state).districtActivity?.result).not.toBeNull();
    expect(stationAttendantLine(state)).toBe('已收班');
  });

  it('社团接力的专班：一座站留一架，从提前四十步起，到最后一波的承诺时间结束', () => {
    const state = fiveDistrictCity();
    officeStation(state);
    const day = bookActivity(state, DISTRICT_CAMPUS, 'dedicated', { station: 0, count: 1 });
    const batches = districtActivityWaves({ district: DISTRICT_CAMPUS, mode: 'dedicated' });
    const start = batches[0]!.tick - 40;
    at(state, day, 10);
    expect(stationAttendantLine(state)).toBe(`${clockText(start)} 起在一号站留机`);
    at(state, day, start);
    expect(stationAttendantLine(state)).toBe(`一号站专班${SPACE}1 架`);
    expect(stationAttendantStation(state)).toBe(0);
    at(state, day, batches.at(-1)!.tick + PROMISE_STEPS + 1);
    expect(stationAttendantLine(state)).toBe('已收班');
  });

  it('经营周支援：支援的高峰开始前写几点起留机，高峰里写几架，高峰结束写已收班', () => {
    const state = fiveDistrictCity();
    const office = officeStation(state, 1);
    state.step = DAY_STEPS + 1;
    must(state, { type: 'startOperatingWeek' });
    const day = operatingWeekSupportEditDay(state)!;
    const focus = operatingWeekFocus(state, day)!;
    expect(focus.district).not.toBe(1);
    // 重点片区不是写字楼区，借写字楼区的飞机
    must(state, { type: 'setWeekSupport', ...focus, station: office, count: 1 });
    const span = peakWindow(day, focus.peak);
    at(state, day, 0);
    expect(stationAttendantLine(state)).toBe(`${clockText(span.start)} ${stationLabel(office)}支援老街`);
    state.step = span.start;
    expect(stationAttendantLine(state)).toBe(`${stationLabel(office)}支援老街${SPACE}1 架`);
    state.step = span.end;
    expect(stationAttendantLine(state)).toBe('已收班');
  });

  it('专班和支援同一天都有时，先写正在办的，再写最近的下一段，点他开的纸条也跟着换', () => {
    const state = fiveDistrictCity();
    const office = officeStation(state, 1);
    // 第 1 天中午之后开始经营周，第一个班次是第 2 天老街的午高峰，借写字楼区的飞机。社团接力也只能约第 2 天
    state.step = DAY_STEPS + NOON_WINDOW.start;
    must(state, { type: 'startOperatingWeek' });
    const day = operatingWeekSupportEditDay(state)!;
    expect(day).toBe(2);
    const focus = operatingWeekFocus(state, day)!;
    expect(focus).toMatchObject({ district: 0, peak: 'noon' });
    must(state, { type: 'setWeekSupport', ...focus, station: office, count: 1 });
    expect(bookActivity(state, DISTRICT_CAMPUS, 'dedicated', { station: 0, count: 1 })).toBe(day);
    const crewStart = DISTRICT_ACTIVITIES[DISTRICT_CAMPUS].tick - DISTRICT_ACTIVITIES[DISTRICT_CAMPUS].crewLead;
    const crewEnd = districtActivityWaves({ district: DISTRICT_CAMPUS, mode: 'dedicated' }).at(-1)!.tick + PROMISE_STEPS;
    const span = peakWindow(day, focus.peak);
    expect(span.end - day * DAY_STEPS).toBeLessThan(crewStart);
    const week = { kind: 'week' } as const;
    const campus = { kind: 'activity', district: DISTRICT_CAMPUS } as const;

    at(state, day, 0);
    expect(stationAttendantLine(state)).toBe(`${clockText(span.start)} ${stationLabel(office)}支援老街`);
    expect(staffPaper('stationAttendant', state)).toEqual(week);
    state.step = span.start;
    expect(stationAttendantLine(state)).toBe(`${stationLabel(office)}支援老街${SPACE}1 架`);
    expect(stationAttendantStation(state)).toBe(office);
    expect(staffPaper('stationAttendant', state)).toEqual(week);
    // 午高峰的支援结束，社团接力的专班还没开始：写下一段，点他开活动纸条
    state.step = span.end + 1;
    expect(stationAttendantLine(state)).toBe(`${clockText(crewStart)} 起在一号站留机`);
    expect(staffPaper('stationAttendant', state)).toEqual(campus);
    at(state, day, crewStart + 1);
    expect(stationAttendantLine(state)).toBe(`一号站专班${SPACE}1 架`);
    expect(stationAttendantStation(state)).toBe(0);
    expect(staffPaper('stationAttendant', state)).toEqual(campus);
    at(state, day, crewEnd + 10);
    expect(stationAttendantLine(state)).toBe('已收班');
    expect(staffPaper('stationAttendant', state)).toEqual(campus);
  });

  it('林晓没有出现时没有状态：水乡，或者写字楼区没有站', () => {
    const state = fiveDistrictCity();
    expect(stationAttendantStation(state)).toBeNull();
    expect(stationAttendantLine(state)).toBeNull();
  });
});

describe('何晴的状态一行', () => {
  /** 已签约的团餐，今天（第 1 天）出餐。split 为真时经营周里选了分批。 */
  function mealDay(split: boolean) {
    const state = fiveDistrictCity();
    officeStation(state);
    const shop = signGroupMeal(state);
    const day = 1;
    if (split) campaignOf(state).operatingWeek = { number: 1, startDay: day, days: [], support: [], mealPlan: 'split', mealNext: null };
    at(state, day, 0);
    return { state, shop, day };
  }
  const batchOrders = (state: SimState) => {
    const batch = campaignOf(state).business.lines[GROUP_MEAL_LINE]!.batch!;
    return (batch.orderIds ?? Array.from({ length: batch.total }, (_, i) => batch.firstOrder + i)).map((id) => state.orders[id - state.orderBase]!);
  };

  it('集中出餐：出餐前写几点出几份，出餐之后在路上时不变', () => {
    const { state, shop, day } = mealDay(false);
    expect(mealPackerPost(state)).toEqual({ shop, source: 'meal' });
    expect(mealPackerLine(state)).toBe('11:10 出 6 份');
    at(state, day, 500);
    businessArrivals(state);
    expect(batchOrders(state)).toHaveLength(6);
    expect(mealPackerLine(state)).toBe('11:10 出 6 份');
    expect(mealPackerScore(state)).toBeNull();
  });

  it('集中出餐：都送完之后写准时数，退单和超时都不算准时', () => {
    const { state, day } = mealDay(false);
    at(state, day, 500);
    businessArrivals(state);
    const orders = batchOrders(state);
    orders.slice(0, 4).forEach(deliverOnTime);
    deliverLate(orders[4]!);
    expect(mealPackerLine(state)).toBe('11:10 出 6 份');
    cancelOrder(orders[5]!, state.step + 100);
    expect(mealPackerLine(state)).toBe('准时 4/6');
    expect(mealPackerScore(state)?.batches).toBeNull();
  });

  it('分批出餐：第一批是向上取整的一半，写两个时刻和两个份数', () => {
    const { state } = mealDay(true);
    expect(mealPackerLine(state)).toBe(`11:10 出 3 份${SPACE}11:20 出 3 份`);
    expect(clockText(OPERATING_WEEK_MEAL_SECOND_TICK)).toBe('11:20');
  });

  it('分批出餐：按下单时刻分成首批和二批，两批都送完之后分别写准时数', () => {
    const { state, day } = mealDay(true);
    at(state, day, 500);
    businessArrivals(state);
    expect(mealPackerLine(state)).toBe(`首批已取 0/3 份${SPACE}二批 11:20`);
    batchOrders(state)[0]!.tPick = state.step;
    expect(mealPackerLine(state)).toBe(`首批已取 1/3 份${SPACE}二批 11:20`);
    at(state, day, OPERATING_WEEK_MEAL_SECOND_TICK);
    businessArrivals(state);
    const orders = batchOrders(state);
    expect(orders).toHaveLength(6);
    const firstBatch = orders.filter((order) => order.tOrder === day * DAY_STEPS + 500);
    const secondBatch = orders.filter((order) => order.tOrder === day * DAY_STEPS + 550);
    expect([firstBatch.length, secondBatch.length]).toEqual([3, 3]);
    firstBatch.forEach(deliverOnTime);
    secondBatch.slice(0, 2).forEach(deliverOnTime);
    expect(mealPackerLine(state)).toBe(`两批已出${SPACE}已取 1/6 份`);
    deliverLate(secondBatch[2]!);
    expect(mealPackerLine(state)).toBe(`首批准时 3/3${SPACE}二批准时 2/3`);
    expect(mealPackerScore(state)).toEqual({ batches: [{ onTime: 3, total: 3 }, { onTime: 2, total: 3 }], all: { onTime: 5, total: 6 } });
  });

  it('分批的成绩算不出两组时退回「准时 a/b」，数的是全部订单', () => {
    const { state, day } = mealDay(true);
    at(state, day, 500);
    businessArrivals(state);
    at(state, day, OPERATING_WEEK_MEAL_SECOND_TICK);
    businessArrivals(state);
    const orders = batchOrders(state);
    // 两批的下单时刻被改成一样，分不出先后
    for (const order of orders) order.tOrder = day * DAY_STEPS + 500;
    orders.forEach(deliverOnTime);
    deliverLate(orders[0]!);
    expect(mealPackerLine(state)).toBe('准时 5/6');
    expect(mealPackerScore(state)?.batches).toBeNull();
  });

  it('订单已经移出，算不出成绩时仍写出餐的安排', () => {
    const { state, day } = mealDay(false);
    at(state, day, 500);
    businessArrivals(state);
    state.orderBase += 100;
    expect(mealPackerLine(state)).toBe('11:10 出 6 份');
  });

  it('会议午餐分批：站在活动店，写活动的两批时刻，送完之后写两批成绩', () => {
    const state = fiveDistrictCity();
    officeStation(state);
    const day = bookActivity(state, 1, 'split');
    const batches = districtActivityWaves({ district: 1, mode: 'split' });
    at(state, day, batches[0]!.tick - 1);
    expect(mealPackerPost(state)).toBeNull();
    at(state, day, batches[0]!.tick);
    businessArrivals(state);
    expect(mealPackerPost(state)?.source).toBe('activity');
    expect(mealPackerLine(state)).toBe(`${clockText(batches[0]!.tick)} 出 4 份${SPACE}${clockText(batches[1]!.tick)} 出 4 份`);
    expect(clockText(batches[0]!.tick)).toBe('9:45');
    at(state, day, batches[1]!.tick);
    businessArrivals(state);
    const orders = campaignOf(state).districtActivity!.orderIds.map((id) => state.orders[id - state.orderBase]!);
    orders.forEach(deliverOnTime);
    deliverLate(orders[6]!);
    expect(activeDistrictActivity(state)).not.toBeNull();
    expect(mealPackerLine(state)).toBe(`首批准时 4/4${SPACE}二批准时 3/4`);
  });

  it('邻里早市两店分单：她所在的店只出一半，成绩只数她这家店的单', () => {
    const state = fiveDistrictCity();
    const day = bookActivity(state, 0, 'twoShops');
    at(state, day, 100);
    businessArrivals(state);
    expect(mealPackerLine(state)).toBe('9:50 出 3 份');
    const activity = campaignOf(state).districtActivity!;
    const mine = activity.orderIds.map((id) => state.orders[id - state.orderBase]!).filter((order) => order.merchant === activity.shops[0]);
    expect(mine).toHaveLength(3);
    mine.forEach(deliverOnTime);
    expect(mealPackerLine(state)).toBe('准时 3/3');
  });

  it('南岸赶集：出了第一批就站在赶集的店，写开始时刻和六份，六份都送完写准时数', () => {
    const state = fiveDistrictCity();
    const offer = southMarketFairOffer(state)!;
    must(state, { type: 'bookSouthMarketFair', day: offer.day, slot: 'early' });
    const tick = SOUTH_MARKET_FAIR.ticks.early;
    at(state, offer.day, tick - 1);
    expect(mealPackerPost(state)).toBeNull();
    for (const offset of [0, 30, 60]) {
      at(state, offer.day, tick + offset);
      businessArrivals(state);
    }
    expect(mealPackerPost(state)).toEqual({ shop: offer.shop, source: 'fair' });
    expect(mealPackerLine(state)).toBe(`${clockText(tick)} 出 6 份`);
    const orders = campaignOf(state).southMarketFair!.orderIds.map((id) => state.orders[id - state.orderBase]!);
    expect(orders).toHaveLength(6);
    orders.slice(0, 5).forEach(deliverOnTime);
    deliverLate(orders[5]!);
    expect(mealPackerLine(state)).toBe('准时 5/6');
  });

  it('没有出餐的日子，或者店没有开张，她没有状态', () => {
    const state = fiveDistrictCity();
    expect(mealPackerLine(state)).toBeNull();
    const shop = signGroupMeal(state);
    at(state, 1, 0);
    expect(mealPackerLine(state)).not.toBeNull();
    campaignOf(state).shopOpen[shop] = false;
    expect(mealPackerLine(state)).toBeNull();
  });
});

describe('孟川的状态一行和反馈句', () => {
  function trainDay(mode: 'trainShared' | 'trainStaged' = 'trainShared') {
    const state = fiveDistrictCity();
    const station = eastStationWithFleet(state);
    const day = bookEast(state, mode, mode === 'trainStaged' ? station : undefined);
    return { state, day };
  }
  /** 两班车都发单。 */
  function dispatchBoth(state: SimState, day: number): void {
    at(state, day, EAST_RULE.tick);
    businessArrivals(state);
    at(state, day, EAST_RULE.splitTick);
    businessArrivals(state);
  }
  /** 两班车的订单：第一班的四张在前。第 i 班里 late 张超时（最前面的几张），其余准时。 */
  function resolve(state: SimState, lateFirst: number, lateSecond: number, cancel = 0): void {
    const orders = trainOrders(state);
    orders.forEach((order, index) => {
      const train = index < 4 ? 0 : 1;
      const late = train === 0 ? lateFirst : lateSecond;
      const place = index - train * 4;
      if (place < cancel && train === 0) cancelOrder(order, order.tOrder + 100);
      else if (place < late) deliverLate(order);
      else deliverOnTime(order);
    });
    state.step += 60;
    businessTrials(state);
  }

  it('只有列车日出现，从早上起到当天结束，预约的是明天时今天没有', () => {
    const { state, day } = trainDay();
    at(state, day - 1, 3000);
    expect(eastTrainActivity(state)).toBeNull();
    expect(eastContactLine(state)).toBeNull();
    at(state, day, 0);
    expect(eastTrainActivity(state)).not.toBeNull();
    at(state, day, DAY_STEPS - 1);
    expect(eastTrainActivity(state)).not.toBeNull();
    at(state, day + 1, 0);
    expect(eastTrainActivity(state)).toBeNull();
    expect(eastContactLine(state)).toBeNull();
  });

  it('水乡和没有东站的存档没有联系人', () => {
    const state = fiveDistrictCity();
    expect(eastTrainActivity(state)).toBeNull();
    expect(staffPaper('eastContact', state)).toBeNull();
  });

  it('第一班车之前写两班车的时刻和每班单数，两班之间写第二班几点到站，第二班之后到结算之前没有话', () => {
    const { state, day } = trainDay();
    at(state, day, 0);
    expect(eastContactLine(state)).toBe('14:45、15:15 两班车，各 4 单');
    at(state, day, EAST_RULE.tick - 1);
    expect(eastContactLine(state)).toBe('14:45、15:15 两班车，各 4 单');
    at(state, day, EAST_RULE.tick);
    expect(eastContactLine(state)).toBe('第二班车 15:15 到站');
    at(state, day, EAST_RULE.splitTick - 1);
    expect(eastContactLine(state)).toBe('第二班车 15:15 到站');
    at(state, day, EAST_RULE.splitTick);
    expect(eastContactLine(state)).toBeNull();
    expect(staffLines(state).eastContact).toBeUndefined();
  });

  it('第二班实际下单才显示进度，只数第二班送达的单', () => {
    const { state, day } = trainDay();
    dispatchBoth(state, day);
    const orders = trainOrders(state);
    deliverOnTime(orders[0]!);
    expect(eastContactLine(state)).toBe(`第二班已到${SPACE}送达 0/4 单`);
    deliverOnTime(orders[4]!);
    expect(eastContactLine(state)).toBe(`第二班已到${SPACE}送达 1/4 单`);
  });

  it('两班车都准时：写八单全部准时送达，纸条最上面是同一句，当天结束后收起', () => {
    const { state, day } = trainDay();
    dispatchBoth(state, day);
    expect(trainOrders(state)).toHaveLength(8);
    expect(eastTrainFeedback(state)).toBeNull();
    resolve(state, 0, 0);
    expect(campaignOf(state).districtActivity?.result?.onTime).toBe(8);
    expect(eastContactLine(state)).toBe('两班车的 8 单全部准时送达。');
    expect(districtActivitiesView(state)?.cards.find((card) => card.district === east)?.feedback).toBe('两班车的 8 单全部准时送达。');
    // 别的片区的活动纸条没有这一行
    expect(districtActivitiesView(state)?.cards.filter((card) => card.district !== east).map((card) => card.feedback)).toEqual([null, null, null]);
    at(state, day, DAY_STEPS - 1);
    expect(eastContactLine(state)).toBe('两班车的 8 单全部准时送达。');
    at(state, day + 1, 0);
    expect(eastContactLine(state)).toBeNull();
    expect(districtActivitiesView(state)?.cards.find((card) => card.district === east)?.feedback).toBeNull();
  });

  it('只有第二班超时：写第二班和超时的单数', () => {
    const { state, day } = trainDay();
    dispatchBoth(state, day);
    resolve(state, 0, 2);
    expect(eastContactLine(state)).toBe('第二班车有 2 单未准时。');
  });

  it('两班都有超时：写超时较多的那班', () => {
    const first = trainDay();
    dispatchBoth(first.state, first.day);
    resolve(first.state, 3, 1);
    expect(eastContactLine(first.state)).toBe('第一班车有 3 单未准时。');
    const second = trainDay();
    dispatchBoth(second.state, second.day);
    resolve(second.state, 1, 3);
    expect(eastContactLine(second.state)).toBe('第二班车有 3 单未准时。');
  });

  it('超时一样多时写第一班，退单也算超时', () => {
    const tie = trainDay();
    dispatchBoth(tie.state, tie.day);
    resolve(tie.state, 2, 2);
    expect(eastContactLine(tie.state)).toBe('第一班车有 2 单未准时。');
    const cancelled = trainDay();
    dispatchBoth(cancelled.state, cancelled.day);
    resolve(cancelled.state, 1, 1, 2);
    expect(eastContactLine(cancelled.state)).toBe('第一班车有 2 单未准时。');
  });

  it('旧档没有活动记录，订单又已经移出时算不出反馈，不写', () => {
    const { state, day } = trainDay();
    dispatchBoth(state, day);
    resolve(state, 0, 0);
    delete campaignOf(state).districtActivityLog;
    state.orderBase += 100;
    expect(eastTrainFeedback(state)).toBeNull();
    expect(eastContactLine(state)).toBeNull();
  });

  it('站前留机和日常运力的预约，状态一行一样', () => {
    const shared = trainDay('trainShared');
    const staged = trainDay('trainStaged');
    at(shared.state, shared.day, 100);
    at(staged.state, staged.day, 100);
    expect(eastContactLine(shared.state)).toBe(eastContactLine(staged.state));
  });
});

describe('周岚和许宁', () => {
  it('按到岗状态给出入口和实时报价，窗口关闭后不占用地图', () => {
    const state = fiveDistrictCity();
    expect(staffPaper('mechanic', state)).toBeNull();
    expect(staffPaper('procurement', state)).toBeNull();
    const office = officeStation(state);
    must(state, { type: 'hireMechanic' });
    eastStationWithFleet(state);
    must(state, { type: 'hireProcurement' });
    const mechanic = staffPaper('mechanic', state)!;
    const buyer = staffPaper('procurement', state)!;
    expect(mechanic.kind).toBe('upgrades');
    expect(buyer.kind).toBe('procurement');
    const opened = { activityDistrict: null, operatingWeek: false, business: false, station: null, upgrades: true, procurement: false };
    expect(staffPaperOpen(mechanic, opened)).toBe(true);
    expect(staffPaperOpen(buyer, opened)).toBe(false);
    expect(staffPaperOpen(buyer, { ...opened, procurement: true })).toBe(true);
    expect(computeUiData(state)?.procurement?.work).toContain('设目标');
    must(state, { type: 'setProcurementTarget', station: office, bays: 1, drones: 1 });
    must(state, { type: 'setProcurementReserve', reserve: 900 });
    const planned = procurementPlan(state)!;
    expect(planned.status).toBe('ready');
    expect(procurementCommand(state)).toEqual(planned.command);
    campaignOf(state).money = 900 + planned.price - 10;
    const before = hashState(state);
    const data = computeUiData(state)!;
    expect(data.mechanicWork).toContain('¥');
    expect(data.procurement?.work).toContain('留 ¥900 后还差 ¥10');
    expect(procurementCommand(state)).toBeNull();
    const info = { overview: true, opened: null, mechanic: data.mechanicWork, procurement: data.procurement!.work };
    expect(staffFrame(state, info).lines.mechanic).toBeUndefined();
    expect(staffFrame(state, { ...info, opened: 'mechanic' }).lines.mechanic).toBe(data.mechanicWork);
    expect(staffFrame(state, { ...info, overview: false }).lines.procurement).toBe(info.procurement);
    expect(hashState(state)).toBe(before);
    campaignOf(state).money += 10;
    must(state, procurementCommand(state)!);
    expect(computeUiData(state)?.procurement?.work).toContain('已完成');
  });
});

describe('点人物打开哪一张纸条', () => {
  it('数据员：开配送数据，推演在那里开启。没到岗时没有可开的', () => {
    const state = createState({ mode: 'campaign', seed: 42 });
    expect(staffPaper('clerk', state)).toBeNull();
    campaignOf(state).unlocks.dataClerk = 0;
    const paper = staffPaper('clerk', state);
    expect(paper).toEqual({ kind: 'stats' });
    const open = { activityDistrict: null, operatingWeek: false, business: false, station: null };
    expect(staffPaperOpen(paper!, open)).toBe(false);
    expect(staffPaperOpen(paper!, { ...open, stats: true })).toBe(true);
    // 和左上角「配送数据」按钮是同一个动作。真的点一次由截图场景 e2-09-clerk 查
    const game = readFileSync(new URL('../src/ui/game.ts', import.meta.url), 'utf8');
    expect(game).toMatch(/case 'stats':\s+if \(!serviceOpen\.peek\(\)\) actions\.clickService\(\);/);
    expect(readFileSync(new URL('../src/ui/components.tsx', import.meta.url), 'utf8')).toMatch(/data-part="service-score"[^>]*onClick=\{actions\.clickService\}/);
    // 渲染器记下他的位置，地图上才点得中
    expect(readFileSync(new URL('../src/render/map-renderer.ts', import.meta.url), 'utf8')).toContain("role === 'procurement' || role === 'clerk' ? role : null;");
  });

  it('孟川：列车接驳的活动纸条', () => {
    const state = fiveDistrictCity();
    eastStationWithFleet(state);
    const day = bookEast(state, 'trainShared');
    at(state, day, 0);
    expect(staffPaper('eastContact', state)).toEqual({ kind: 'activity', district: east });
  });

  it('林晓：有专班开活动纸条，有经营周支援开经营周页，都没有开他所在站点的小卡', () => {
    const state = fiveDistrictCity();
    const office = officeStation(state, 1);
    expect(staffPaper('stationAttendant', state)).toEqual({ kind: 'station', station: office });
    state.step = DAY_STEPS + 1;
    must(state, { type: 'startOperatingWeek' });
    const day = operatingWeekSupportEditDay(state)!;
    must(state, { type: 'setWeekSupport', ...operatingWeekFocus(state, day)!, station: office, count: 1 });
    expect(staffPaper('stationAttendant', state)).toEqual({ kind: 'week' });
    // 社团接力的专班开活动纸条（同一天有活动时先看活动）
    const campus = fiveDistrictCity();
    officeStation(campus);
    const campusDay = bookActivity(campus, DISTRICT_CAMPUS, 'dedicated', { station: 0, count: 1 });
    at(campus, campusDay, 0);
    expect(staffPaper('stationAttendant', campus)).toEqual({ kind: 'activity', district: DISTRICT_CAMPUS });
    // 东站的专班开东站的活动纸条
    const other = fiveDistrictCity();
    officeStation(other);
    const eastStation = eastStationWithFleet(other);
    const eastDay = bookEast(other, 'trainStaged', eastStation);
    at(other, eastDay, 0);
    expect(staffPaper('stationAttendant', other)).toEqual({ kind: 'activity', district: east });
  });

  it('何晴：团餐开团餐，活动店开活动纸条，赶集的店开赶集纸条', () => {
    const meal = fiveDistrictCity();
    officeStation(meal);
    signGroupMeal(meal);
    at(meal, 1, 0);
    expect(staffPaper('mealPacker', meal)).toEqual({ kind: 'business', line: GROUP_MEAL_LINE });

    const lunch = fiveDistrictCity();
    officeStation(lunch);
    const day = bookActivity(lunch, 1, 'compact');
    at(lunch, day, 75);
    businessArrivals(lunch);
    expect(staffPaper('mealPacker', lunch)).toEqual({ kind: 'activity', district: 1 });

    const fair = fiveDistrictCity();
    const offer = southMarketFairOffer(fair)!;
    must(fair, { type: 'bookSouthMarketFair', day: offer.day, slot: 'early' });
    at(fair, offer.day, SOUTH_MARKET_FAIR.ticks.early);
    businessArrivals(fair);
    expect(staffPaper('mealPacker', fair)).toEqual({ kind: 'activity', district: 3 });
  });

  it('人物没有出现时没有纸条可开', () => {
    const state = fiveDistrictCity();
    expect(staffPaper('eastContact', state)).toBeNull();
    expect(staffPaper('mealPacker', state)).toBeNull();
    expect(staffPaper('stationAttendant', state)).toBeNull();
  });

  it('纸条收起或者换成别的，人物就不再算点开', () => {
    const closed = { activityDistrict: null, operatingWeek: false, business: false, station: null };
    expect(staffPaperOpen({ kind: 'activity', district: 4 }, { ...closed, activityDistrict: 4 })).toBe(true);
    expect(staffPaperOpen({ kind: 'activity', district: 4 }, { ...closed, activityDistrict: 2 })).toBe(false);
    expect(staffPaperOpen({ kind: 'activity', district: 4 }, closed)).toBe(false);
    expect(staffPaperOpen({ kind: 'week' }, { ...closed, operatingWeek: true })).toBe(true);
    expect(staffPaperOpen({ kind: 'week' }, closed)).toBe(false);
    expect(staffPaperOpen({ kind: 'business', line: 0 }, { ...closed, business: true })).toBe(true);
    expect(staffPaperOpen({ kind: 'station', station: 2 }, { ...closed, station: 2 })).toBe(true);
    expect(staffPaperOpen({ kind: 'station', station: 2 }, { ...closed, station: 1 })).toBe(false);
  });
});

describe('总览和本区的显示规则', () => {
  it('总览：只画人，有事的人头上加小圆点，点开的人和本区都画名牌和状态', () => {
    expect(staffMark(true, false, false)).toBe('bare');
    expect(staffMark(true, false, true)).toBe('dot');
    expect(staffMark(true, true, true)).toBe('tag');
    expect(staffMark(true, true, false)).toBe('tag');
    expect(staffMark(false, false, false)).toBe('tag');
    expect(staffMark(false, false, true)).toBe('tag');
  });

  it('总览是没有选「查看本区」并且玩家能切到本区；只开一个片区时本来就在近处', () => {
    expect(staffOverview(null, true)).toBe(true);
    expect(staffOverview(2, true)).toBe(false);
    expect(staffOverview(null, false)).toBe(false);
    expect(staffOverview(1, false)).toBe(false);
  });

  it('交给渲染器的一帧带着总览、点开的人物和各人物的状态', () => {
    const state = fiveDistrictCity();
    eastStationWithFleet(state);
    const day = bookEast(state, 'trainShared');
    at(state, day, 0);
    const frame = staffFrame(state, { overview: true, opened: 'eastContact' });
    expect(frame).toEqual({ overview: true, opened: 'eastContact', lines: { eastContact: '14:45、15:15 两班车，各 4 单' } });
    const quiet = staffFrame(fiveDistrictCity(), { overview: false, opened: null });
    expect(quiet.lines).toEqual({});
  });

  it('白天和夜间的名牌底色：夜间用白天的纸白做底，高对比', async () => {
    const { themeFor } = await import('../src/render/look.ts');
    const { BASE_COLORS } = await import('../src/content/palette.ts');
    expect(themeFor('day').plate).toBe(themeFor('day').pal.paper);
    expect(themeFor('day').plateInk).toBe(themeFor('day').pal.ink);
    expect(themeFor('night').plate).toBe(BASE_COLORS.paper);
    expect(themeFor('night').plateInk).toBe(BASE_COLORS.ink);
    expect(themeFor('night').plate).not.toBe(themeFor('night').pal.paper);
  });
});

describe('点选：人物先于站点和小票', () => {
  const board = makeBoard(1000, 800, { x: 500, y: 400 }, 0);
  const surface = { board, camera: { scale: 0.5, x: 10, y: 20 } };
  const person = (id: StaffPoint['id'], x: number, y: number, extra: Partial<StaffPoint> = {}): StaffPoint => ({ id, x, y, w: 11, h: 16, mark: 'tag', line: null, ...extra });
  // 画板上的 (400, 300) 在窗口里是 (210, 170)

  it('点在人物上点中，离开一点点点不中', () => {
    const staff = [person('mealPacker', 400, 300)];
    expect(pickStaff(surface, staff, 210, 170)).toBe('mealPacker');
    expect(pickStaff(surface, staff, 218, 178)).toBe('mealPacker');
    expect(pickStaff(surface, staff, 235, 170)).toBeNull();
    expect(pickStaff(surface, staff, 210, 200)).toBeNull();
    expect(pickStaff(surface, [], 210, 170)).toBeNull();
  });

  it('人物画得大时，点选的范围跟着人物的大小', () => {
    const big = [person('stationAttendant', 400, 300, { w: 88, h: 128 })];
    expect(pickStaff(surface, big, 210 + 20, 170 + 30)).toBe('stationAttendant');
    expect(pickStaff(surface, big, 210 + 60, 170)).toBeNull();
  });

  it('几个人物挨得近时点离中心最近的', () => {
    const staff = [person('mealPacker', 400, 300), person('eastContact', 410, 300)];
    expect(pickStaff(surface, staff, 211, 170)).toBe('mealPacker');
    expect(pickStaff(surface, staff, 214, 170)).toBe('eastContact');
  });

  it('人物站在站点屋顶上时，点人物是人物，点屋顶别的地方还是站点', () => {
    const roof = { x: 330, y: 250, w: 140, h: 100 };
    const stations = [{ id: 7, rect: roof }];
    const targets = { stations, roofs: [], tickets: [], staff: [person('stationAttendant', 400, 300)] };
    expect(hitTest(surface, targets, 210, 170, false)).toEqual({ kind: 'staff', id: 'stationAttendant' });
    expect(hitTest(surface, targets, 190, 150, false)).toEqual({ kind: 'station', id: 7 });
    // 没有人物目标时和以前一样
    expect(hitTest(surface, { stations, roofs: [], tickets: [] }, 210, 170, false)).toEqual({ kind: 'station', id: 7 });
  });

  it('选屋顶的状态只认候选屋顶，人物不拦着', () => {
    const roofs = [{ roof: 3, rect: { x: 330, y: 250, w: 140, h: 100 } }];
    const targets = { stations: [], roofs, tickets: [], staff: [person('mealPacker', 400, 300)] };
    expect(hitTest(surface, targets, 210, 170, true)).toEqual({ kind: 'roof', roof: 3 });
  });

  it('人物在，旁边的小票照样点得中', () => {
    const targets = { stations: [], roofs: [], tickets: [{ order: 5, x: 500, y: 300 }], staff: [person('mealPacker', 400, 300)] };
    expect(hitTest(surface, targets, 260, 170, false)).toEqual({ kind: 'ticket', orderId: 5 });
    expect(hitTest(surface, targets, 210, 170, false)).toEqual({ kind: 'staff', id: 'mealPacker' });
  });
});
