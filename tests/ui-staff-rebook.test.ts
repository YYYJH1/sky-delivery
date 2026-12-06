// 活动结算之后马上预约明天的活动：campaign.districtActivity 这个槽换成了明天的预约，今天这一场只剩活动记录里的那一条。
// 孟川、林晓、何晴和活动纸条仍按今天的结果显示，和没有预约明天的活动时一样。旧存档没有记录时照旧按槽里的活动和订单算。
import { describe, expect, it } from 'vitest';
import { STR, stationNumeral } from '../src/content/strings.zh.ts';
import {
  DAY_STEPS, DISTRICT_CAMPUS, NOON_WINDOW, dayOf, districtActivityRecords, districtActivityWaves, operatingWeekFocus, operatingWeekSupportEditDay,
} from '../src/core/index.ts';
import type { DistrictActivity, DistrictActivityMode, DistrictActivityRecord, SimState } from '../src/core/index.ts';
import { businessArrivals, businessTrials } from '../src/core/campaign/business.ts';
import {
  activityRecordOn, eastTrainActivity, mealPackerPost, mealPackerShop, settledPackerActivity, stationAttendantStation,
} from '../src/render/scene.ts';
import { districtActivitiesView } from '../src/ui/district-activities.ts';
import { miniStatus } from '../src/ui/mini-status.ts';
import { clockText } from '../src/ui/schedule.ts';
import {
  eastContactLine, eastTrainFeedback, mealPackerLine, mealPackerScore, staffLines, staffPaper, stationAttendantLine,
} from '../src/ui/staff.ts';
import { activityOrders, decide, runActivity } from './activity-log-helpers.ts';
import type { Outcome } from './activity-log-helpers.ts';
import { campaignOf, must, quietState } from './campaign-helpers.ts';
import { at, bookActivity, bookEast, east, eastStationWithFleet, fiveDistrictCity, officeStation, signGroupMeal, south } from './staff-helpers.ts';

const SPACE = '　';

/** 站号的叫法：「三号站」。 */
const stationLabel = (station: number): string => `${stationNumeral(station + 1)}号站`;

/** 两班车的结局，前四张订单是第一班车的。line 是孟川该写的反馈句。 */
const CASES: readonly { readonly name: string; readonly outcomes: readonly Outcome[]; readonly line: string }[] = [
  { name: '八单都准时', outcomes: ['onTime'], line: '两班车的 8 单全部准时送达。' },
  { name: '第一班有 3 单超时', outcomes: ['late', 'late', 'late', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime'], line: '第一班车有 3 单未准时。' },
  { name: '第二班有 2 单超时', outcomes: ['onTime', 'onTime', 'onTime', 'onTime', 'late', 'late', 'onTime', 'onTime'], line: '第二班车有 2 单未准时。' },
  { name: '两班一样多时写第一班，退单也算超时', outcomes: ['cancelled', 'late', 'onTime', 'onTime', 'late', 'cancelled', 'onTime', 'onTime'], line: '第一班车有 2 单未准时。' },
];

/** 东站有站和两架飞机，写字楼区有站，办完一场东站两班车。时钟停在这一天第二班车之后，两班车都已结算。 */
function settledTrainDay(outcomes: readonly Outcome[], mode: 'trainShared' | 'trainStaged' = 'trainShared') {
  const state = fiveDistrictCity();
  const office = officeStation(state);
  const station = eastStationWithFleet(state);
  const day = runActivity(state, east, mode, outcomes, mode === 'trainStaged' ? { station, count: 2 } : undefined);
  return { state, office, station, day };
}

/** 活动纸条里东站的那一张。 */
function eastCard(state: SimState) {
  return districtActivitiesView(state)?.cards.find((card) => card.district === east);
}

/** 今天这一场活动结算之后，和它有关的全部显示：孟川的位置、状态一行和点他开的纸条，林晓的位置、状态一行和点他开的纸条，活动纸条最上面的反馈。 */
function shown(state: SimState) {
  return {
    contactHere: eastTrainActivity(state) !== null,
    contactLine: eastContactLine(state),
    contactPaper: staffPaper('eastContact', state),
    attendantAt: stationAttendantStation(state),
    attendantLine: stationAttendantLine(state),
    attendantPaper: staffPaper('stationAttendant', state),
    feedback: eastCard(state)?.feedback ?? null,
  };
}

/** 从现在的时刻起到当天结束，每隔一段取一次显示，最后一步也取。时钟留在当天最后一步。 */
function sweep(state: SimState, day: number) {
  const out: ReturnType<typeof shown>[] = [];
  for (let tick = state.step % DAY_STEPS; tick < DAY_STEPS - 1; tick += 150) {
    at(state, day, tick);
    out.push(shown(state));
  }
  at(state, day, DAY_STEPS - 1);
  out.push(shown(state));
  return out;
}

describe('孟川：结算之后预约明天的活动', () => {
  it.each(CASES)('$name：状态一行、位置、点他开的纸条和活动纸条最上面的反馈都按今天的结果', ({ outcomes, line }) => {
    const { state, day } = settledTrainDay(outcomes);
    expect(eastContactLine(state)).toBe(line);
    expect(eastCard(state)?.feedback).toBe(line);

    expect(bookActivity(state, 0, 'singleShop')).toBe(day + 1);
    // 槽里已经是明天的预约，今天这一场只剩记录里的一条
    expect(campaignOf(state).districtActivity).toMatchObject({ district: 0, day: day + 1, result: null });
    expect(districtActivityRecords(state).filter((record) => record.day === day && record.district === east)).toHaveLength(1);

    expect(eastTrainActivity(state)).not.toBeNull();
    expect(eastContactLine(state)).toBe(line);
    expect(eastTrainFeedback(state)).toBe(line);
    expect(staffLines(state).eastContact).toBe(line);
    expect(staffPaper('eastContact', state)).toEqual({ kind: 'activity', district: east });
    expect(eastCard(state)?.feedback).toBe(line);
    expect(miniStatus(state)).toBe(`${STR.staff.eastContactName}${SPACE}${line}`);
    // 别的片区的活动纸条没有这一行
    expect(districtActivitiesView(state)?.cards.filter((card) => card.district !== east).map((card) => card.feedback)).toEqual([null, null, null]);

    // 到当天结束都在。到了明天，明天的活动在老街，他和反馈句都收起
    for (const tick of [state.step % DAY_STEPS + 1, 3000, DAY_STEPS - 1]) {
      at(state, day, tick);
      expect(eastTrainActivity(state), `第 ${tick} 步`).not.toBeNull();
      expect(eastContactLine(state), `第 ${tick} 步`).toBe(line);
      expect(eastCard(state)?.feedback, `第 ${tick} 步`).toBe(line);
    }
    at(state, day + 1, 0);
    expect(eastTrainActivity(state)).toBeNull();
    expect(eastContactLine(state)).toBeNull();
    expect(staffPaper('eastContact', state)).toBeNull();
    expect(eastCard(state)?.feedback).toBeNull();
  });

  it('明天也是列车日时，今天的反馈句留到当天结束，到了明天换成明天的时刻表', () => {
    const { state, day } = settledTrainDay(CASES[1]!.outcomes);
    expect(bookEast(state, 'trainShared')).toBe(day + 1);
    expect(campaignOf(state).districtActivity).toMatchObject({ district: east, day: day + 1 });
    expect(eastContactLine(state)).toBe('第一班车有 3 单未准时。');
    at(state, day, DAY_STEPS - 1);
    expect(eastContactLine(state)).toBe('第一班车有 3 单未准时。');
    expect(eastCard(state)?.feedback).toBe('第一班车有 3 单未准时。');

    at(state, day + 1, 0);
    expect(eastTrainActivity(state)).toMatchObject({ settled: false, record: null });
    expect(eastContactLine(state)).toBe('14:45、15:15 两班车，各 4 单');
    expect(eastTrainFeedback(state)).toBeNull();
    expect(eastCard(state)?.feedback).toBeNull();
  });

  it('只看今天的记录：昨天的记录不让他今天出现，别的片区的记录也不算', () => {
    const state = quietState();
    const record = (day: number, district: DistrictActivityRecord['district']): DistrictActivityRecord => ({
      day, district, mode: district === east ? 'trainShared' : 'singleShop', crew: null, onTime: 8, late: 0, cancelled: 0,
      batches: [{ shop: 0, onTime: 4, total: 4 }, { shop: 0, onTime: 4, total: 4 }], peakDistrict: district, peakPct: null,
    });
    const booking = (day: number): DistrictActivity => ({ district: 0, day, shops: [], mode: 'singleShop', crew: null, orderIds: [], result: null });
    campaignOf(state).districtActivityLog = [record(2, east), record(3, 0)];
    campaignOf(state).districtActivity = booking(4);
    const [eastRecord, oldRecord] = districtActivityRecords(state);
    expect(activityRecordOn(state, 2)).toBe(eastRecord);
    expect(activityRecordOn(state, 2, east)).toBe(eastRecord);
    expect(activityRecordOn(state, 2, 0)).toBeNull();
    expect(activityRecordOn(state, 3, 0)).toBe(oldRecord);
    expect(activityRecordOn(state, 3, east)).toBeNull();
    expect(activityRecordOn(state, 9)).toBeNull();
    for (const [day, tick, shownThen] of [[2, 0, true], [2, DAY_STEPS - 1, true], [3, 0, false], [3, DAY_STEPS - 1, false], [4, 0, false], [1, 100, false]] as const) {
      at(state, day, tick);
      expect(eastTrainActivity(state) !== null, `第 ${day} 天第 ${tick} 步`).toBe(shownThen);
    }
    // 水乡没有东站，有记录也不出现
    const water = quietState({ city: 'waterTown' });
    campaignOf(water).districtActivityLog = [record(2, east)];
    campaignOf(water).districtActivity = booking(3);
    at(water, 2, 100);
    expect(eastTrainActivity(water)).toBeNull();
  });
});

describe('林晓：结算之后预约明天的活动', () => {
  it('东站两班车的站前留机：预约明天的活动之后仍写已收班，点他开东站的活动纸条', () => {
    const { state, office, day } = settledTrainDay(['onTime'], 'trainStaged');
    expect(stationAttendantLine(state)).toBe('已收班');
    bookActivity(state, 0, 'singleShop');
    expect(campaignOf(state).districtActivity).toMatchObject({ district: 0, day: day + 1 });
    expect(stationAttendantLine(state)).toBe('已收班');
    expect(staffLines(state).stationAttendant).toBe('已收班');
    expect(stationAttendantStation(state)).toBe(office);
    expect(staffPaper('stationAttendant', state)).toEqual({ kind: 'activity', district: east });
    expect(eastContactLine(state)).toBe('两班车的 8 单全部准时送达。');
    at(state, day, DAY_STEPS - 1);
    expect(stationAttendantLine(state)).toBe('已收班');
    // 明天的活动没有专班，到了明天他没有话，点他开他所在站点的小卡
    at(state, day + 1, 0);
    expect(stationAttendantLine(state)).toBeNull();
    expect(staffPaper('stationAttendant', state)).toEqual({ kind: 'station', station: office });
  });

  it('社团接力的专班：预约明天的活动之后仍写已收班，点他开社团接力的活动纸条', () => {
    const state = fiveDistrictCity();
    const office = officeStation(state);
    const day = runActivity(state, DISTRICT_CAMPUS, 'dedicated', ['onTime'], { station: 0, count: 1 });
    expect(stationAttendantLine(state)).toBe('已收班');
    bookActivity(state, 0, 'singleShop');
    expect(campaignOf(state).districtActivity).toMatchObject({ district: 0, day: day + 1 });
    expect(stationAttendantLine(state)).toBe('已收班');
    expect(stationAttendantStation(state)).toBe(office);
    expect(staffPaper('stationAttendant', state)).toEqual({ kind: 'activity', district: DISTRICT_CAMPUS });
    at(state, day, DAY_STEPS - 1);
    expect(stationAttendantLine(state)).toBe('已收班');
    at(state, day + 1, 0);
    expect(stationAttendantLine(state)).toBeNull();
  });

  it('明天的活动也有专班时，今天仍是已收班，明天一早才写几点起留机', () => {
    const { state, station, day } = settledTrainDay(['onTime'], 'trainStaged');
    bookEast(state, 'trainStaged', station);
    expect(stationAttendantLine(state)).toBe('已收班');
    expect(staffPaper('stationAttendant', state)).toEqual({ kind: 'activity', district: east });
    at(state, day + 1, 0);
    expect(stationAttendantLine(state)).toBe(`14:32 起在${stationLabel(station)}留机`);
  });

  it('出机的站已经退回时没有留机这回事，预约明天的活动前后一样', () => {
    const { state, office, station } = settledTrainDay(['onTime'], 'trainStaged');
    bookActivity(state, 0, 'singleShop');
    expect(stationAttendantLine(state)).toBe('已收班');
    state.stations[station]!.removed = true;
    expect(stationAttendantLine(state)).toBeNull();
    expect(staffPaper('stationAttendant', state)).toEqual({ kind: 'station', station: office });
  });
});

describe('预约明天的活动不改变今天的显示', () => {
  it.each(CASES)('$name：东站两班车办完之后，从结算起到当天结束，没有预约、预约了明天的活动、旧档没有记录三种情形的显示逐项相同', ({ outcomes, line }) => {
    for (const mode of ['trainShared', 'trainStaged'] as const) {
      const plain = settledTrainDay(outcomes, mode);
      const booked = settledTrainDay(outcomes, mode);
      const legacy = settledTrainDay(outcomes, mode);
      bookActivity(booked.state, 0, 'singleShop');
      delete campaignOf(legacy.state).districtActivityLog;
      const expected = sweep(plain.state, plain.day);
      expect(expected.length).toBeGreaterThan(5);
      expect(expected.every((item) => item.contactLine === line && item.feedback === line && item.contactHere), mode).toBe(true);
      expect(sweep(booked.state, booked.day), `${mode} 预约了明天的活动`).toEqual(expected);
      expect(sweep(legacy.state, legacy.day), `${mode} 旧档`).toEqual(expected);
    }
  });

  it('经营周支援和社团接力的专班同一天：专班办完之后预约明天的活动，两人的显示不变，点他开的是后结束的专班', () => {
    /** 午高峰有经营周支援，下午社团接力带专班并办完。rebook 为真时办完之后预约明天的活动。 */
    function weekAndCampus(rebook: boolean) {
      const state = fiveDistrictCity();
      const office = officeStation(state, 1);
      state.step = DAY_STEPS + NOON_WINDOW.start;
      must(state, { type: 'startOperatingWeek' });
      const day = operatingWeekSupportEditDay(state)!;
      must(state, { type: 'setWeekSupport', ...operatingWeekFocus(state, day)!, station: office, count: 1 });
      expect(bookActivity(state, DISTRICT_CAMPUS, 'dedicated', { station: 0, count: 1 })).toBe(day);
      const batches = districtActivityWaves({ district: DISTRICT_CAMPUS, mode: 'dedicated' });
      for (const { tick } of batches) {
        at(state, day, tick);
        businessArrivals(state);
      }
      decide(activityOrders(state), ['onTime']);
      at(state, day, batches.at(-1)!.tick + 100);
      businessTrials(state);
      expect(campaignOf(state).districtActivity?.result).not.toBeNull();
      if (rebook) bookActivity(state, 0, 'singleShop');
      return { state, day };
    }
    const plain = weekAndCampus(false);
    const booked = weekAndCampus(true);
    expect(campaignOf(booked.state).districtActivity?.day).toBe(booked.day + 1);
    const expected = sweep(plain.state, plain.day);
    expect(sweep(booked.state, booked.day)).toEqual(expected);
    const last = expected.at(-1)!;
    expect(last.attendantLine).toBe('已收班');
    expect(last.attendantPaper).toEqual({ kind: 'activity', district: DISTRICT_CAMPUS });
    expect(last.contactHere).toBe(false);
  });
});

describe('孟川的反馈句读活动记录', () => {
  /** 今天东站这一场在活动记录里的那一条。 */
  function recordOf(state: SimState, day: number): DistrictActivityRecord {
    return districtActivityRecords(state).find((record) => record.day === day && record.district === east)!;
  }

  it('反馈句读记录里各批的成绩，订单移出之后也不变', () => {
    const { state, day } = settledTrainDay(['onTime']);
    bookActivity(state, 0, 'singleShop');
    const record = recordOf(state, day);
    expect(record.batches.map(({ onTime, total }) => [onTime, total])).toEqual([[4, 4], [4, 4]]);
    expect(eastContactLine(state)).toBe('两班车的 8 单全部准时送达。');
    record.batches[1]!.onTime = 1;
    expect(eastContactLine(state)).toBe('第二班车有 3 单未准时。');
    expect(eastCard(state)?.feedback).toBe('第二班车有 3 单未准时。');
    record.batches[0]!.onTime = 0;
    expect(eastContactLine(state)).toBe('第一班车有 4 单未准时。');
    record.batches[0]!.onTime = 4;
    record.batches[1]!.onTime = 4;

    state.orderBase += 100;
    expect(eastContactLine(state)).toBe('两班车的 8 单全部准时送达。');
    expect(eastCard(state)?.feedback).toBe('两班车的 8 单全部准时送达。');
  });

  it('槽里还是今天已结算的活动时，记录在就读记录，订单移出之后也一样', () => {
    const { state, day } = settledTrainDay(CASES[2]!.outcomes);
    expect(recordOf(state, day).batches.map(({ onTime, total }) => [onTime, total])).toEqual([[4, 4], [2, 4]]);
    expect(eastContactLine(state)).toBe('第二班车有 2 单未准时。');
    state.orderBase += 100;
    expect(eastContactLine(state)).toBe('第二班车有 2 单未准时。');
    expect(eastCard(state)?.feedback).toBe('第二班车有 2 单未准时。');
  });

  it('记录的批数和班次对不上时按订单算，槽也换掉了就算不出来，不写', () => {
    const { state, day } = settledTrainDay(CASES[1]!.outcomes);
    recordOf(state, day).batches.length = 1;
    expect(eastContactLine(state)).toBe('第一班车有 3 单未准时。');
    bookActivity(state, 0, 'singleShop');
    expect(eastTrainActivity(state)).not.toBeNull();
    expect(eastContactLine(state)).toBeNull();
    expect(eastCard(state)?.feedback).toBeNull();
  });
});

describe('旧存档没有活动记录', () => {
  it.each(CASES)('$name：槽里是今天已结算的东站活动时按订单算，和有记录时是同一句', ({ outcomes, line }) => {
    const { state } = settledTrainDay(outcomes);
    expect(eastContactLine(state)).toBe(line);
    delete campaignOf(state).districtActivityLog;
    expect(districtActivityRecords(state)).toEqual([]);
    expect(eastTrainActivity(state)).toMatchObject({ settled: true, record: null });
    expect(eastContactLine(state)).toBe(line);
    expect(eastTrainFeedback(state)).toBe(line);
    expect(eastCard(state)?.feedback).toBe(line);
    expect(staffPaper('eastContact', state)).toEqual({ kind: 'activity', district: east });
    // 没有记录时订单移出就算不出来
    state.orderBase += 100;
    expect(eastContactLine(state)).toBeNull();
    expect(eastCard(state)?.feedback).toBeNull();
  });

  it('林晓照旧：槽里是今天已结算的专班时写已收班', () => {
    const { state, office, day } = settledTrainDay(['onTime'], 'trainStaged');
    delete campaignOf(state).districtActivityLog;
    expect(stationAttendantLine(state)).toBe('已收班');
    expect(stationAttendantStation(state)).toBe(office);
    expect(staffPaper('stationAttendant', state)).toEqual({ kind: 'activity', district: east });
    at(state, day + 1, 0);
    expect(stationAttendantLine(state)).toBeNull();
  });

  it('槽已经换成明天的预约又没有记录时，今天这一场无从得知，和以前一样不显示', () => {
    const { state, office } = settledTrainDay(['onTime'], 'trainStaged');
    delete campaignOf(state).districtActivityLog;
    bookActivity(state, 0, 'singleShop');
    expect(eastTrainActivity(state)).toBeNull();
    expect(eastContactLine(state)).toBeNull();
    expect(staffPaper('eastContact', state)).toBeNull();
    expect(eastCard(state)?.feedback).toBeNull();
    expect(stationAttendantLine(state)).toBeNull();
    expect(staffPaper('stationAttendant', state)).toEqual({ kind: 'station', station: office });
  });
});

// ---- 何晴 ----

/** 老街和写字楼区办完一场活动的几种做法。line 是她的状态一行，老街两家店分单时只数她这家店的三单。 */
const PACKER_CASES: readonly {
  readonly name: string;
  readonly district: 0 | 1;
  readonly mode: DistrictActivityMode;
  readonly outcomes: readonly Outcome[];
  readonly line: string;
}[] = [
  { name: '老街一家店', district: 0, mode: 'singleShop', outcomes: ['onTime', 'onTime', 'onTime', 'onTime', 'late', 'cancelled'], line: '准时 4/6' },
  { name: '老街两家店分单', district: 0, mode: 'twoShops', outcomes: ['onTime', 'onTime', 'onTime', 'late', 'late', 'cancelled'], line: '准时 3/3' },
  {
    name: '写字楼区集中出餐', district: 1, mode: 'compact', line: '准时 7/8',
    outcomes: ['onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'cancelled'],
  },
  {
    name: '写字楼区分两批', district: 1, mode: 'split', line: `首批准时 4/4${SPACE}二批准时 3/4`,
    outcomes: ['onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'late', 'onTime'],
  },
];

/** 办完之后玩家预约的明天的活动：片区和做法，老街和写字楼区各一种。 */
const REBOOKS: readonly (readonly [district: 0 | 1, mode: DistrictActivityMode])[] = [[0, 'singleShop'], [1, 'compact']];

/** 老街或写字楼区办完一场活动，时钟停在结算之后。shop 是她站的那家店，取自槽里办完的这一场。 */
function settledPackerDay(district: 0 | 1, mode: DistrictActivityMode, outcomes: readonly Outcome[], withMeal = false) {
  const state = fiveDistrictCity();
  officeStation(state);
  const meal = withMeal ? signGroupMeal(state) : null;
  const day = runActivity(state, district, mode, outcomes);
  return { state, day, shop: campaignOf(state).districtActivity!.shops[0]!, meal };
}

/** 和何晴有关的全部显示：位置、状态一行、成绩、点她开的纸条、置顶小窗里的一行。 */
function packerShown(state: SimState) {
  return {
    post: mealPackerPost(state),
    shop: mealPackerShop(state),
    line: mealPackerLine(state),
    score: mealPackerScore(state),
    paper: staffPaper('mealPacker', state),
    status: staffLines(state).mealPacker ?? null,
    mini: miniStatus(state),
  };
}

/** 从现在的时刻起到当天结束，每隔一段取一次显示，最后一步也取。时钟留在当天最后一步。 */
function sweepPacker(state: SimState, day: number) {
  const out: ReturnType<typeof packerShown>[] = [];
  for (let tick = state.step % DAY_STEPS; tick < DAY_STEPS - 1; tick += 150) {
    at(state, day, tick);
    out.push(packerShown(state));
  }
  at(state, day, DAY_STEPS - 1);
  out.push(packerShown(state));
  return out;
}

/** 改动之前的取法：只看槽里今天已经办完的老街或写字楼区活动。 */
function slotOnlySettled(state: SimState): DistrictActivity | null {
  const activity = state.campaign?.districtActivity;
  return activity !== undefined && activity.result !== null && activity.district < 2 && activity.day === dayOf(state.step) ? activity : null;
}

describe('何晴：结算之后预约明天的活动', () => {
  it.each(PACKER_CASES)('$name：预约明天的活动之后，位置、状态一行、成绩和点她开的纸条仍按今天的结果，到当天结束', ({ district, mode, outcomes, line }) => {
    for (const [nextDistrict, nextMode] of REBOOKS) {
      const { state, day, shop } = settledPackerDay(district, mode, outcomes);
      expect(mealPackerPost(state)).toEqual({ shop, source: 'activity' });
      expect(mealPackerLine(state)).toBe(line);
      const score = mealPackerScore(state);
      expect(score).not.toBeNull();

      expect(bookActivity(state, nextDistrict, nextMode)).toBe(day + 1);
      // 槽里已经是明天的预约，今天这一场只剩记录里的一条
      expect(campaignOf(state).districtActivity).toMatchObject({ district: nextDistrict, day: day + 1, result: null });
      expect(districtActivityRecords(state).filter((record) => record.day === day && record.district === district)).toHaveLength(1);

      for (const tick of [state.step % DAY_STEPS, 700, 3000, DAY_STEPS - 1]) {
        at(state, day, tick);
        const where = `${nextDistrict} 号片区的预约，第 ${tick} 步`;
        expect(mealPackerPost(state), where).toEqual({ shop, source: 'activity' });
        expect(mealPackerShop(state), where).toBe(shop);
        expect(mealPackerLine(state), where).toBe(line);
        expect(mealPackerScore(state), where).toEqual(score);
        expect(staffLines(state).mealPacker, where).toBe(line);
        // 点她开的是办完的那一场所在片区的活动纸条，不是新预约的片区
        expect(staffPaper('mealPacker', state), where).toEqual({ kind: 'activity', district });
        expect(miniStatus(state), where).toBe(`${STR.staff.mealPackerName}${SPACE}${line}`);
      }
    }
  });

  it.each(PACKER_CASES)('$name：到了明天她先收起，明天的活动开始后站在明天的店里，昨天的记录不再用', ({ district, mode, outcomes }) => {
    for (const [nextDistrict, nextMode] of REBOOKS) {
      const { state, day } = settledPackerDay(district, mode, outcomes);
      bookActivity(state, nextDistrict, nextMode);
      const tomorrow = campaignOf(state).districtActivity!;
      const [first] = districtActivityWaves(tomorrow);
      at(state, day + 1, 0);
      expect(settledPackerActivity(state)).toBeNull();
      expect(mealPackerPost(state)).toBeNull();
      expect(mealPackerLine(state)).toBeNull();
      expect(staffPaper('mealPacker', state)).toBeNull();

      at(state, day + 1, first!.tick);
      businessArrivals(state);
      expect(mealPackerPost(state)).toEqual({ shop: tomorrow.shops[0], source: 'activity' });
      expect(mealPackerLine(state)).toBe(`${clockText(first!.tick)} 出 ${first!.count} 份`);
      expect(staffPaper('mealPacker', state)).toEqual({ kind: 'activity', district: nextDistrict });
    }
  });

  it.each(PACKER_CASES)('$name：没有预约、预约了明天的活动、旧档没有记录三种情形，从结算起到当天结束逐项相同', ({ district, mode, outcomes, line }) => {
    const plain = settledPackerDay(district, mode, outcomes);
    const booked = settledPackerDay(district, mode, outcomes);
    const legacy = settledPackerDay(district, mode, outcomes);
    bookActivity(booked.state, 0, 'singleShop');
    delete campaignOf(legacy.state).districtActivityLog;
    const expected = sweepPacker(plain.state, plain.day);
    expect(expected.length).toBeGreaterThan(5);
    expect(expected.every((item) => item.line === line && item.post?.shop === plain.shop && item.post.source === 'activity')).toBe(true);
    expect(sweepPacker(booked.state, booked.day)).toEqual(expected);
    expect(sweepPacker(legacy.state, legacy.day)).toEqual(expected);
  });

  it('没有预约明天的活动时，取法和以前逐字相同：槽里今天办完的活动，前一天和后一天都没有', () => {
    for (const { district, mode, outcomes } of PACKER_CASES) {
      for (const withLog of [true, false]) {
        const { state, day } = settledPackerDay(district, mode, outcomes);
        if (!withLog) delete campaignOf(state).districtActivityLog;
        for (const [when, tick] of [[day - 1, 100], [day, state.step % DAY_STEPS], [day, 1000], [day, DAY_STEPS - 1], [day + 1, 0], [day + 1, 2000]] as const) {
          at(state, when, tick);
          expect(settledPackerActivity(state), `第 ${when} 天第 ${tick} 步`).toBe(slotOnlySettled(state));
        }
        at(state, day, 1000);
        expect(settledPackerActivity(state)).toBe(campaignOf(state).districtActivity);
      }
    }
  });

  it('当天另有团餐时，活动办完她去团餐的店，预约明天的活动前后一样', () => {
    const plain = settledPackerDay(1, 'compact', ['onTime'], true);
    const booked = settledPackerDay(1, 'compact', ['onTime'], true);
    bookActivity(booked.state, 0, 'singleShop');
    const expected = sweepPacker(plain.state, plain.day);
    expect(expected.every((item) => item.post?.source === 'meal' && item.post.shop === plain.meal)).toBe(true);
    expect(expected.every((item) => item.paper?.kind === 'business')).toBe(true);
    expect(sweepPacker(booked.state, booked.day)).toEqual(expected);
  });

  it('当天有南岸赶集时她站在赶集的店，预约明天的活动前后一样', () => {
    /** 办完写字楼区的活动，今天另有一场已经出了第一批的南岸赶集。 */
    function withFair() {
      const day = settledPackerDay(1, 'compact', ['onTime']);
      const campaign = campaignOf(day.state);
      const shop = day.state.world.merchants.findIndex((merchant, index) => merchant.district === south && campaign.shopOpen[index] === true);
      expect(shop).toBeGreaterThanOrEqual(0);
      campaign.southMarketFair = { day: day.day, shop, slot: 'early', orderIds: [0], result: null };
      return { ...day, fairShop: shop };
    }
    const plain = withFair();
    const booked = withFair();
    bookActivity(booked.state, 0, 'singleShop');
    const expected = sweepPacker(plain.state, plain.day);
    expect(expected.every((item) => item.post?.source === 'fair' && item.post.shop === plain.fairShop)).toBe(true);
    expect(expected.every((item) => item.paper?.kind === 'activity' && item.paper.district === south)).toBe(true);
    expect(sweepPacker(booked.state, booked.day)).toEqual(expected);
  });

  it('东站两班车和大学城社团接力的记录不让她出现', () => {
    const train = fiveDistrictCity();
    officeStation(train);
    eastStationWithFleet(train);
    runActivity(train, east, 'trainShared', ['onTime']);
    bookActivity(train, 0, 'singleShop');
    expect(settledPackerActivity(train)).toBeNull();
    expect(mealPackerPost(train)).toBeNull();
    expect(mealPackerLine(train)).toBeNull();

    const campus = fiveDistrictCity();
    officeStation(campus);
    runActivity(campus, DISTRICT_CAMPUS, 'dedicated', ['onTime'], { station: 0, count: 1 });
    bookActivity(campus, 0, 'singleShop');
    expect(settledPackerActivity(campus)).toBeNull();
    expect(mealPackerPost(campus)).toBeNull();
    expect(staffPaper('mealPacker', campus)).toBeNull();
  });

  it('活动的店取记录各批里出现的店，没有批可取时她不出现', () => {
    const state = quietState();
    const campaign = campaignOf(state);
    const record = (day: number, district: DistrictActivityRecord['district'], shops: readonly number[]): DistrictActivityRecord => ({
      day, district, mode: district === 1 ? 'split' : 'twoShops', crew: null, onTime: 8, late: 0, cancelled: 0,
      batches: shops.map((shop) => ({ shop, onTime: 4, total: 4 })), peakDistrict: district, peakPct: null,
    });
    const booking = (day: number): DistrictActivity => ({ district: 0, day, shops: [], mode: 'singleShop', crew: null, orderIds: [], result: null });
    campaign.districtActivityLog = [record(2, 1, [5, 5]), record(3, 0, [6, 7]), record(4, 2, [6]), record(5, 0, []), record(6, 4, [6])];
    campaign.districtActivity = booking(7);
    for (const [day, expected] of [
      [2, { district: 1, mode: 'split', day: 2, shops: [5], orderIds: [] }],
      [3, { district: 0, mode: 'twoShops', day: 3, shops: [6, 7], orderIds: [] }],
      [4, null], [5, null], [6, null], [7, null], [1, null], [9, null],
    ] as const) {
      at(state, day, 100);
      expect(settledPackerActivity(state), `第 ${day} 天`).toEqual(expected);
    }
    // 槽里就是今天的活动时只看槽，不看记录
    campaign.districtActivity = { ...booking(3), shops: [8], result: { onTime: 6, total: 6, bonus: 0, crewOnTime: 0 } };
    at(state, 3, 100);
    expect(settledPackerActivity(state)).toBe(campaign.districtActivity);
    campaign.districtActivity = booking(3);
    expect(settledPackerActivity(state)).toBeNull();
  });
});

describe('何晴：旧存档没有活动记录', () => {
  it.each(PACKER_CASES)('$name：槽里是今天办完的活动时她照旧留在店里，成绩按订单算，和有记录时是同一句', ({ district, mode, outcomes, line }) => {
    const { state, shop } = settledPackerDay(district, mode, outcomes);
    expect(mealPackerLine(state)).toBe(line);
    delete campaignOf(state).districtActivityLog;
    expect(districtActivityRecords(state)).toEqual([]);
    expect(mealPackerPost(state)).toEqual({ shop, source: 'activity' });
    expect(mealPackerLine(state)).toBe(line);
    expect(staffPaper('mealPacker', state)).toEqual({ kind: 'activity', district });
    // 没有记录时订单移出就算不出成绩，仍写出餐的安排
    state.orderBase += 100;
    expect(mealPackerPost(state)).toEqual({ shop, source: 'activity' });
    expect(mealPackerScore(state)).toBeNull();
    expect(mealPackerLine(state)).toMatch(/^\d+:\d+ 出 \d+ 份/);
  });

  it.each(PACKER_CASES)('$name：槽已经换成明天的预约又没有记录，今天这一场无从得知，她和以前一样不出现', ({ district, mode, outcomes }) => {
    const { state, day } = settledPackerDay(district, mode, outcomes);
    delete campaignOf(state).districtActivityLog;
    bookActivity(state, 0, 'singleShop');
    for (const tick of [state.step % DAY_STEPS, 1000, DAY_STEPS - 1]) {
      at(state, day, tick);
      expect(settledPackerActivity(state)).toBeNull();
      expect(mealPackerPost(state)).toBeNull();
      expect(mealPackerLine(state)).toBeNull();
      expect(mealPackerScore(state)).toBeNull();
      expect(staffPaper('mealPacker', state)).toBeNull();
      expect(staffLines(state).mealPacker).toBeUndefined();
    }
  });
});

describe('何晴：预约明天的活动之后订单移出', () => {
  it.each(PACKER_CASES)('$name：成绩读记录，订单移出之后她的成绩行不变', ({ district, mode, outcomes, line }) => {
    const { state, day } = settledPackerDay(district, mode, outcomes);
    bookActivity(state, 0, 'singleShop');
    state.orderBase += 100;
    at(state, day, 1000);
    expect(mealPackerLine(state)).toBe(line);
    expect(mealPackerScore(state)).not.toBeNull();
  });
});
