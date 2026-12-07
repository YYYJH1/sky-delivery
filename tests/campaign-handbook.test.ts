// 站长手册的判定：十二项目标各自的达成、没达成和门槛边上，最好一次的记录，只在原城的经营档里有，
// 判定不改变经营结果，随存档保存、旧档读入时从空开始，达成的项数换来三种屋顶装饰。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  DAY_STEPS, GROUP_MEAL_LINE, HANDBOOK_DECORATION_IDS, HANDBOOK_GOAL_IDS, HANDBOOK_V1, advance, applyCommand, busiestDroneOnDay, canDecorate,
  createState, decorationsAvailable, handbookAvailable, handbookBest, handbookDecorationUnlocked, handbookDecorationsUnlocked, handbookDoneCount,
  handbookDoneDay, hashState, judgeHandbookDay, judgeHandbookPeak, recordPeakSummary, settleDay, summaryStep,
} from '../src/core/index.ts';
import type { BusinessDayRecord, DayRecord, HandbookGoalId, PeakRecord, SimState } from '../src/core/index.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { batchOrders, campaignOf, campaignState, dayRecordStub, expectRejected, must, outcomeOrder, quietState, withMoney } from './campaign-helpers.ts';
import { BUSY, applyScript } from './save-helpers.ts';

const V = HANDBOOK_V1;

/** 手工写的高峰记录，只填判定用到的几项。 */
function peak(day: number, kind: 'noon' | 'evening', orders: number, onTime: number, late = 0, cancelled = 0): PeakRecord {
  return { day, peak: kind, step: summaryStep(day, kind), orders, onTime, late, cancelled } as unknown as PeakRecord;
}

/** 手工写的日结记录。 */
function dayRecord(day: number, fields: Partial<Pick<DayRecord, 'ordered' | 'resolved' | 'onTime' | 'late' | 'cancelled' | 'income' | 'business'>> = {}): DayRecord {
  const onTime = fields.onTime ?? 0;
  const late = fields.late ?? 0;
  const cancelled = fields.cancelled ?? 0;
  return {
    day, step: (day + 1) * DAY_STEPS, ordered: fields.ordered ?? onTime + late + cancelled, resolved: fields.resolved ?? onTime + late + cancelled,
    onTime, late, cancelled, pending: 0, income: fields.income ?? 0, districts: [], peaksJudged: 0, peaksCleared: 0, busy: null, effects: [],
    business: fields.business ?? [],
  };
}

/** 把一份日结记录放进状态再判定，和 settleDay 的做法一样：记录先进 days，再判定。 */
function settle(state: SimState, record: DayRecord): void {
  campaignOf(state).days.push(record);
  judgeHandbookDay(state, record);
}

function done(state: SimState, id: HandbookGoalId): number | null {
  return handbookDoneDay(state, id);
}

describe('手册只在原城的经营档里有', () => {
  it('原城的经营档有，水乡和沙盒没有', () => {
    expect(handbookAvailable(quietState())).toBe(true);
    expect(handbookAvailable(quietState({ city: 'waterTown' }))).toBe(false);
    expect(handbookAvailable(createState({ mode: 'sandbox' }))).toBe(false);
  });

  it('水乡的状态里判定什么也不写，也不出错', () => {
    const water = quietState({ city: 'waterTown' });
    judgeHandbookPeak(water, peak(0, 'noon', 100, 100));
    settle(water, dayRecord(0, { ordered: 500, onTime: 500, income: 9000 }));
    expect(campaignOf(water).handbook).toBeUndefined();
    expect(handbookDoneCount(water)).toBe(0);
  });

  it('十二项目标齐全，次序固定在内容表里', () => {
    expect(new Set(HANDBOOK_GOAL_IDS).size).toBe(12);
    expect(HANDBOOK_DECORATION_IDS).toEqual(['windsock', 'dovecote', 'clothesline']);
    expect(V.goalsPerDecoration * HANDBOOK_DECORATION_IDS.length).toBe(HANDBOOK_GOAL_IDS.length);
  });
});

describe('高峰小结判定：午高峰和晚高峰的准时率', () => {
  it('午高峰：来单刚好不少于门槛、准时率刚好达到门槛，算达成，记下是第几天', () => {
    const state = quietState();
    const { minOrders, pct } = V.noonOnTime;
    judgeHandbookPeak(state, peak(6, 'noon', minOrders, Math.ceil((minOrders * pct) / 100)));
    expect(done(state, 'noonOnTime')).toBe(6);
    expect(done(state, 'eveningOnTime')).toBeNull();
  });

  it('差一单准时，或者来单少一单，都不算，只记最好的一次', () => {
    const state = quietState();
    const { minOrders, pct } = V.noonOnTime;
    const need = Math.ceil((minOrders * pct) / 100);
    judgeHandbookPeak(state, peak(1, 'noon', minOrders, need - 1));
    judgeHandbookPeak(state, peak(2, 'noon', minOrders - 1, minOrders - 1));
    expect(done(state, 'noonOnTime')).toBeNull();
    // 来单不够的一场不记最好一次，免得「一单一单都准时」盖过真正的成绩
    expect(handbookBest(state, 'noonOnTime')).toBe(Math.floor((100 * (need - 1)) / minOrders));
  });

  it('晚高峰同理，午高峰的成绩不算晚高峰', () => {
    const state = quietState();
    const { minOrders, pct } = V.eveningOnTime;
    judgeHandbookPeak(state, peak(3, 'noon', 400, 400));
    expect(done(state, 'eveningOnTime')).toBeNull();
    judgeHandbookPeak(state, peak(4, 'evening', minOrders, Math.ceil((minOrders * pct) / 100)));
    expect(done(state, 'eveningOnTime')).toBe(4);
  });

  it('第一次达成的日子不会被之后的达成改写', () => {
    const state = quietState();
    judgeHandbookPeak(state, peak(2, 'noon', 400, 400));
    judgeHandbookPeak(state, peak(9, 'noon', 400, 400));
    expect(done(state, 'noonOnTime')).toBe(2);
  });

  it('最好一次取整数百分率，取最大的', () => {
    const state = quietState();
    const n = V.noonOnTime.minOrders;
    judgeHandbookPeak(state, peak(0, 'noon', n, Math.floor(n * 0.6)));
    judgeHandbookPeak(state, peak(1, 'noon', n, Math.floor(n * 0.8)));
    judgeHandbookPeak(state, peak(2, 'noon', n, Math.floor(n * 0.7)));
    expect(handbookBest(state, 'noonOnTime')).toBe(Math.floor((100 * Math.floor(n * 0.8)) / n));
  });
});

describe('高峰小结判定：一场高峰没有一单超时或取消', () => {
  const { minOrders } = V.cleanPeak;

  it('午高峰和晚高峰都算：来单不少于门槛，超时和取消都是 0', () => {
    const state = quietState();
    judgeHandbookPeak(state, peak(3, 'evening', minOrders, minOrders));
    expect(done(state, 'cleanPeak')).toBe(3);
  });

  it('有一单超时、有一单取消、来单少一单，都不算', () => {
    const state = quietState();
    judgeHandbookPeak(state, peak(0, 'noon', minOrders, minOrders - 1, 1, 0));
    judgeHandbookPeak(state, peak(1, 'noon', minOrders, minOrders - 1, 0, 1));
    judgeHandbookPeak(state, peak(2, 'evening', minOrders - 1, minOrders - 1));
    expect(done(state, 'cleanPeak')).toBeNull();
    expect(handbookBest(state, 'cleanPeak')).toBe(1);
  });

  it('最好一次是超时和取消合计最少的一场，越少越好', () => {
    const state = quietState();
    judgeHandbookPeak(state, peak(0, 'noon', minOrders + 10, minOrders, 6, 4));
    judgeHandbookPeak(state, peak(1, 'noon', minOrders + 10, minOrders + 6, 3, 1));
    judgeHandbookPeak(state, peak(2, 'noon', minOrders + 10, minOrders, 5, 5));
    expect(handbookBest(state, 'cleanPeak')).toBe(4);
  });
});

describe('日结判定：一天的订单、取消、准时送达和收入', () => {
  it('一天没有取消：全天来单不少于门槛，取消是 0；来单少一单、取消一单都不算', () => {
    const state = quietState();
    const { minOrders } = V.noCancelDay;
    settle(state, dayRecord(0, { ordered: minOrders - 1, onTime: minOrders - 1 }));
    settle(state, dayRecord(1, { ordered: minOrders, onTime: minOrders - 1, cancelled: 1 }));
    expect(done(state, 'noCancelDay')).toBeNull();
    expect(handbookBest(state, 'noCancelDay')).toBe(1);
    settle(state, dayRecord(2, { ordered: minOrders, onTime: minOrders }));
    expect(done(state, 'noCancelDay')).toBe(2);
    expect(handbookBest(state, 'noCancelDay')).toBe(0);
  });

  it('一天准时送达：刚好够和差一单', () => {
    const state = quietState();
    settle(state, dayRecord(4, { onTime: V.onTimeDay.orders - 1 }));
    expect(done(state, 'onTimeDay')).toBeNull();
    expect(handbookBest(state, 'onTimeDay')).toBe(V.onTimeDay.orders - 1);
    settle(state, dayRecord(5, { onTime: V.onTimeDay.orders }));
    expect(done(state, 'onTimeDay')).toBe(5);
  });

  it('一天收入：刚好够算，差一点不算，最好一次取整', () => {
    const state = quietState();
    settle(state, dayRecord(0, { income: V.incomeDay.income - 0.01 }));
    expect(done(state, 'incomeDay')).toBeNull();
    expect(handbookBest(state, 'incomeDay')).toBe(V.incomeDay.income - 1);
    settle(state, dayRecord(1, { income: V.incomeDay.income }));
    expect(done(state, 'incomeDay')).toBe(1);
  });
});

describe('日结判定：连续几天全天准时率', () => {
  const rule = V.steadyDays;
  const good = (day: number): DayRecord => dayRecord(day, { onTime: Math.max(rule.minOrders, 100), late: 0, cancelled: 0 });
  /** 完成的订单里准时率刚好不到门槛的一天。 */
  const weak = (day: number): DayRecord => {
    const total = Math.max(rule.minOrders, 100);
    const onTime = Math.ceil((total * rule.pct) / 100) - 1;
    return dayRecord(day, { onTime, late: total - onTime });
  };

  it('连续达标的天数够了才算，记下是最后一天', () => {
    const state = quietState();
    for (let d = 0; d < rule.days - 1; d++) settle(state, good(d));
    expect(done(state, 'steadyDays')).toBeNull();
    expect(handbookBest(state, 'steadyDays')).toBe(rule.days - 1);
    settle(state, good(rule.days - 1));
    expect(done(state, 'steadyDays')).toBe(rule.days - 1);
  });

  it('中间有一天没达标，要重新数', () => {
    const state = quietState();
    settle(state, good(0));
    settle(state, good(1));
    settle(state, weak(2));
    settle(state, good(3));
    settle(state, good(4));
    expect(done(state, 'steadyDays')).toBeNull();
    settle(state, good(5));
    expect(done(state, 'steadyDays')).toBe(5);
  });

  it('准时率刚好等于门槛算达标，差一单不算', () => {
    const total = Math.max(rule.minOrders, 100);
    const exact = Math.ceil((total * rule.pct) / 100);
    const state = quietState();
    for (let d = 0; d < rule.days; d++) settle(state, dayRecord(d, { onTime: exact, late: total - exact }));
    expect(done(state, 'steadyDays')).toBe(rule.days - 1);
    const below = quietState();
    for (let d = 0; d < rule.days; d++) settle(below, weak(d));
    expect(done(below, 'steadyDays')).toBeNull();
  });

  it('完成的订单少于门槛的一天不算达标，没有完成订单的一天也不算', () => {
    const state = quietState();
    for (let d = 0; d < rule.days; d++) settle(state, d === 1 ? dayRecord(d, { onTime: rule.minOrders - 1 }) : good(d));
    if (rule.minOrders > 1) expect(done(state, 'steadyDays')).toBeNull();
    const empty = quietState();
    for (let d = 0; d < rule.days; d++) settle(empty, d === 1 ? dayRecord(d) : good(d));
    expect(done(empty, 'steadyDays')).toBeNull();
  });

  it('读档之后的第一次日结也能数到前几天的记录', () => {
    const state = quietState();
    const campaign = campaignOf(state);
    for (let d = 0; d < rule.days - 1; d++) campaign.days.push(good(d));
    expect(campaign.handbook).toBeUndefined();
    settle(state, good(rule.days - 1));
    expect(done(state, 'steadyDays')).toBe(rule.days - 1);
  });
});

describe('日结判定：团餐', () => {
  const rule = V.groupMeal;
  const row = (tier: number | null, total: number, onTime: number, pending = false): BusinessDayRecord => ({
    line: GROUP_MEAL_LINE, tier, total, onTime, event: null, eventTier: null, ...(pending ? { pending: true as const } : {}),
  });
  const size = Math.max(rule.minOrders, 6);

  it('一次团餐全部准时送达算达成，记下团餐那一天', () => {
    const state = quietState();
    settle(state, dayRecord(7, { business: [row(1, size, size)] }));
    expect(done(state, 'groupMeal')).toBe(7);
  });

  it('差一单不算，最好一次记下准时率；试单、还在结算的、别的业务都不算', () => {
    const state = quietState();
    settle(state, dayRecord(0, { business: [row(1, size, size - 1)] }));
    expect(done(state, 'groupMeal')).toBeNull();
    expect(handbookBest(state, 'groupMeal')).toBe(Math.floor((100 * (size - 1)) / size));
    settle(state, dayRecord(1, { business: [row(null, size, size)] }));
    settle(state, dayRecord(2, { business: [row(1, size, size, true)] }));
    settle(state, dayRecord(3, { business: [{ ...row(1, size, size), line: GROUP_MEAL_LINE + 1 }] }));
    expect(done(state, 'groupMeal')).toBeNull();
  });

  it('单数不到门槛的团餐不算', () => {
    if (rule.minOrders <= 1) return;
    const state = quietState();
    settle(state, dayRecord(0, { business: [row(1, rule.minOrders - 1, rule.minOrders - 1)] }));
    expect(done(state, 'groupMeal')).toBeNull();
  });

  it('订单跨过零点、结算时还没出齐的团餐，出齐之后补进那一天的行，之后的日结判定到它，团餐那一天不变', () => {
    const state = quietState();
    const first = dayRecord(3, { business: [row(1, size, size - 1, true)] });
    settle(state, first);
    expect(done(state, 'groupMeal')).toBeNull();
    // 核心在下一天里把结果补进日结记录的行并去掉「还在结算」
    const finished = first.business[0] as BusinessDayRecord;
    finished.onTime = size;
    delete finished.pending;
    settle(state, dayRecord(4));
    expect(done(state, 'groupMeal')).toBe(3);
  });
});

describe('日结判定：一架无人机一天送达', () => {
  /** 在第 day 天送达 count 单，都由编号为 drone 的无人机送的。 */
  function deliver(state: SimState, day: number, drone: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const order = outcomeOrder(state, { district: 0, tOrder: day * DAY_STEPS + 100 + i, delivered: day * DAY_STEPS + 400 + i });
      order.drone = drone;
    }
  }

  it('按送达的那一天数，取每架无人机里最多的一架', () => {
    const state = quietState();
    deliver(state, 2, 0, 3);
    deliver(state, 2, 1, 5);
    deliver(state, 3, 1, 9);
    expect(busiestDroneOnDay(state, 2)).toBe(5);
    expect(busiestDroneOnDay(state, 3)).toBe(9);
    expect(busiestDroneOnDay(state, 4)).toBe(0);
  });

  it('够门槛算达成，差一单不算，最好一次记下最多的一架', () => {
    const state = quietState();
    const need = V.droneDay.orders;
    deliver(state, 0, 0, need - 1);
    deliver(state, 0, 1, need - 1);
    settle(state, dayRecord(0, { onTime: 2 * need - 2 }));
    expect(done(state, 'droneDay')).toBeNull();
    expect(handbookBest(state, 'droneDay')).toBe(need - 1);
    deliver(state, 1, 1, need);
    settle(state, dayRecord(1, { onTime: need }));
    expect(done(state, 'droneDay')).toBe(1);
  });

  it('两架无人机各送一半，合起来够了也不算', () => {
    const state = quietState();
    const need = V.droneDay.orders;
    deliver(state, 0, 0, Math.ceil(need / 2));
    deliver(state, 0, 1, Math.ceil(need / 2));
    settle(state, dayRecord(0, { onTime: need + 1 }));
    expect(done(state, 'droneDay')).toBeNull();
  });
});

describe('日结判定：看日结之后局面的三项', () => {
  /** 三个片区都开通，星级各是 stars，站点数是 count（多出的站用已有的站复制，只看没退回的个数）。 */
  function city(stars: number[], stationCount: number): SimState {
    const state = quietState();
    const campaign = campaignOf(state);
    campaign.districts.forEach((district, k) => {
      district.open = true;
      district.star = stars[k] ?? 1;
    });
    while (state.stations.length < stationCount) state.stations.push({ ...structuredClone(state.stations[0]!), id: state.stations.length });
    return state;
  }

  it('只用少量站点让三个片区同时到三星：站点不多于门槛，三个片区都到门槛星级', () => {
    const rule = V.fewStations;
    const state = city([rule.stars, rule.stars, rule.stars], rule.maxStations);
    settle(state, dayRecord(10));
    expect(done(state, 'fewStations')).toBe(10);
  });

  it('站点多一个、有一个片区差一星，都不算；站点多时不记最好一次', () => {
    const rule = V.fewStations;
    const crowded = city([rule.stars, rule.stars, rule.stars], rule.maxStations + 1);
    settle(crowded, dayRecord(10));
    expect(done(crowded, 'fewStations')).toBeNull();
    expect(handbookBest(crowded, 'fewStations')).toBeNull();
    const short = city([rule.stars, rule.stars, rule.stars - 1], rule.maxStations);
    settle(short, dayRecord(10));
    expect(done(short, 'fewStations')).toBeNull();
    expect(handbookBest(short, 'fewStations')).toBe(2);
  });

  it('退回的站不算站点', () => {
    const rule = V.fewStations;
    const state = city([rule.stars, rule.stars, rule.stars], rule.maxStations + 1);
    state.stations[state.stations.length - 1]!.removed = true;
    settle(state, dayRecord(5));
    expect(done(state, 'fewStations')).toBe(5);
  });

  /** 业务线的状态：签下的几份各在哪一档。 */
  function business(tiers: (number | null)[]): SimState {
    const state = quietState();
    const lines = campaignOf(state).business.lines;
    // 起始的业务只有三条线，后面的业务线随专员和扩展开放，这里补足条数
    while (lines.length < tiers.length) lines.push(structuredClone(lines[0]!));
    tiers.forEach((tier, line) => {
      const info = lines[line]!;
      if (tier === null) return;
      info.phase = 'active';
      info.tier = tier;
    });
    return state;
  }

  it('签下的业务同时都在门槛档：份数够，每一份都到', () => {
    const { tier, minSigned } = V.businessTier;
    const state = business(Array.from({ length: minSigned }, () => tier + 1));
    settle(state, dayRecord(8));
    expect(done(state, 'businessTier')).toBe(8);
  });

  it('份数少一份、有一份差一档、多签了一份没到档，都不算；最好一次记下到档的份数', () => {
    const { tier, minSigned } = V.businessTier;
    const few = business(Array.from({ length: minSigned - 1 }, () => tier));
    settle(few, dayRecord(1));
    expect(done(few, 'businessTier')).toBeNull();
    expect(handbookBest(few, 'businessTier')).toBe(minSigned - 1);
    const low = business([tier, tier, tier - 1].slice(0, Math.max(minSigned, 3)));
    settle(low, dayRecord(1));
    expect(done(low, 'businessTier')).toBeNull();
    const extra = business([...Array.from({ length: minSigned }, () => tier), 1]);
    settle(extra, dayRecord(1));
    expect(done(extra, 'businessTier')).toBeNull();
    expect(handbookBest(extra, 'businessTier')).toBe(minSigned);
  });

  it('暂停的合同还算签下的：没签的业务线不算', () => {
    const { tier, minSigned } = V.businessTier;
    const state = business(Array.from({ length: minSigned }, () => tier));
    campaignOf(state).business.lines[0]!.phase = 'paused';
    campaignOf(state).business.lines[0]!.tier = 1;
    settle(state, dayRecord(2));
    expect(done(state, 'businessTier')).toBeNull();
  });

  /** 原城全部片区都开通到五星，结局已到。 */
  function fiveStarCity(): SimState {
    const state = quietState();
    const campaign = campaignOf(state);
    campaign.ending = { step: 0, days: 1, orders: 0 };
    const total = 5;
    while (campaign.districts.length < total) campaign.districts.push({ open: true, star: 5 });
    for (const district of campaign.districts) Object.assign(district, { open: true, star: V.allFiveStars.star });
    return state;
  }

  it('结局之后原城的每个片区都到五星才算', () => {
    const state = fiveStarCity();
    settle(state, dayRecord(30));
    expect(done(state, 'allFiveStars')).toBe(30);
  });

  it('结局之前不算，有一个片区没开通或差一星也不算，最好一次记下到五星的片区数', () => {
    const early = fiveStarCity();
    campaignOf(early).ending = null;
    settle(early, dayRecord(30));
    expect(done(early, 'allFiveStars')).toBeNull();
    expect(handbookBest(early, 'allFiveStars')).toBeNull();
    const short = fiveStarCity();
    campaignOf(short).districts[4]!.star = 4;
    settle(short, dayRecord(30));
    expect(done(short, 'allFiveStars')).toBeNull();
    expect(handbookBest(short, 'allFiveStars')).toBe(4);
    const closed = fiveStarCity();
    campaignOf(closed).districts[3]!.open = false;
    settle(closed, dayRecord(30));
    expect(done(closed, 'allFiveStars')).toBeNull();
    const missing = fiveStarCity();
    campaignOf(missing).districts.pop();
    settle(missing, dayRecord(30));
    expect(done(missing, 'allFiveStars')).toBeNull();
  });
});

describe('接在小结和日结生成的地方', () => {
  it('recordPeakSummary 生成小结之后判定，settleDay 生成日结之后判定', () => {
    const state = campaignState({ orderEndStep: 0 });
    const campaign = campaignOf(state);
    campaign.opening.done = true;
    // 第 0 天午高峰：二十几张订单全部准时
    const { minOrders } = V.cleanPeak;
    batchOrders(state, 0, 0, { onTime: minOrders + 4 });
    state.step = summaryStep(0, 'noon');
    const record = recordPeakSummary(state, 0, 'noon');
    expect(record.orders).toBeGreaterThanOrEqual(minOrders);
    expect(campaign.handbook).toBeDefined();
    expect(done(state, 'cleanPeak')).toBe(0);
    state.step = DAY_STEPS;
    const day = settleDay(state, 0);
    expect(handbookBest(state, 'onTimeDay')).toBe(day.onTime);
    expect(handbookBest(state, 'incomeDay')).toBe(Math.floor(day.income));
  });

  it('第一场高峰小结之后，原城的经营档里就有手册，新开的局一开始没有', () => {
    expect(campaignOf(campaignState()).handbook).toBeUndefined();
    const state = createState({ mode: 'campaign', seed: 42 });
    advance(state, DAY_STEPS);
    expect(campaignOf(state).handbook).toBeDefined();
  });
});

describe('判定不改变经营结果', () => {
  /** 每一步之后删掉手册，状态里没有手册也照样走同样的路：模拟里没有任何东西读它。 */
  it('同一局带着手册和每一步都删掉手册，每一步的状态哈希相同，最后的状态除了手册完全相同', () => {
    const a = createState({ ...BUSY, mode: 'campaign', seed: 7 });
    const b = createState({ ...BUSY, mode: 'campaign', seed: 7 });
    const steps = DAY_STEPS * 2 + 1900;
    let sawHandbook = false;
    for (let i = 0; i < steps; i++) {
      applyScript(a);
      applyScript(b);
      advance(a, 1);
      advance(b, 1);
      if (campaignOf(a).handbook !== undefined) sawHandbook = true;
      delete campaignOf(b).handbook;
      expect(hashState(a)).toBe(hashState(b));
    }
    expect(sawHandbook).toBe(true);
    const plain = (state: SimState): string => JSON.stringify({ ...state, campaign: { ...campaignOf(state), handbook: undefined } });
    expect(plain(a)).toBe(plain(b));
  });

  it('判定只写手册：同一份状态判定前后，除了手册其余内容逐字相同', () => {
    const state = quietState();
    batchOrders(state, 0, 0, { onTime: 30, late: 6, cancelled: 2 });
    const before = JSON.stringify({ ...state, campaign: { ...campaignOf(state), handbook: undefined } });
    judgeHandbookPeak(state, peak(0, 'noon', 38, 30, 6, 2));
    settle(state, dayRecord(0, { onTime: 30, late: 6, cancelled: 2, income: 300 }));
    campaignOf(state).days.pop();
    const after = JSON.stringify({ ...state, campaign: { ...campaignOf(state), handbook: undefined } });
    expect(after).toBe(before);
  });
});

describe('存档', () => {
  /** 一份有内容的手册。 */
  function withBook(): SimState {
    const state = quietState();
    judgeHandbookPeak(state, peak(2, 'noon', 400, 400));
    settle(state, dayRecord(3, { onTime: 120, income: 1500.5 }));
    return state;
  }

  it('手册随存档保存，读回来逐项相同，状态哈希相同，再存一次文本逐字相同', () => {
    const state = withBook();
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(campaignOf(loaded.state).handbook).toEqual(campaignOf(state).handbook);
    expect(loaded.migratedFrom).toBeNull();
    expect(hashState(loaded.state)).toBe(hashState(state));
    const again = serializeSave(loaded.state, 0);
    if (!again.ok) throw new Error(again.reason.message);
    expect(again.text).toBe(saved.text);
  });

  it('没有手册的存档（旧档，或还没过第一场高峰）照常能读，读进来手册是空的', () => {
    const state = quietState();
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    expect(saved.text).not.toContain('handbook');
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(campaignOf(loaded.state).handbook).toBeUndefined();
    expect(handbookDoneCount(loaded.state)).toBe(0);
  });

  it('字段的类型不对读不进来：不是整数、负数、不是对象', () => {
    const state = withBook();
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    const edit = (change: (book: { done: Record<string, unknown>; best: Record<string, unknown> }) => void): ReturnType<typeof parseSave> => {
      const raw = JSON.parse(saved.text) as { state: { campaign: { handbook: { done: Record<string, unknown>; best: Record<string, unknown> } } } };
      change(raw.state.campaign.handbook);
      return parseSave(JSON.stringify(raw));
    };
    expect(edit((book) => { book.done.noonOnTime = 1.5; }).ok).toBe(false);
    expect(edit((book) => { book.done.noonOnTime = -1; }).ok).toBe(false);
    expect(edit((book) => { book.best.incomeDay = 'many'; }).ok).toBe(false);
    expect(edit((book) => { (book as unknown as Record<string, unknown>).done = []; }).ok).toBe(false);
    expect(edit(() => undefined).ok).toBe(true);
  });

  it('旧档读入后手册从空开始，第一场高峰小结或第一次日结时再建，第 8、10、12 项读档后的第一次日结就判定', () => {
    const state = quietState();
    const campaign = campaignOf(state);
    campaign.ending = { step: 0, days: 1, orders: 0 };
    for (let k = 0; k < 5; k++) {
      if (campaign.districts[k] === undefined) campaign.districts.push({ open: true, star: 5 });
      Object.assign(campaign.districts[k]!, { open: true, star: 5 });
    }
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(handbookDoneCount(loaded.state)).toBe(0);
    settle(loaded.state, dayRecord(40));
    expect(done(loaded.state, 'allFiveStars')).toBe(40);
    expect(done(loaded.state, 'fewStations')).toBe(40);
  });
});

describe('旧档读入', () => {
  /** 版本 7 的存档样本，存在第 2 天里，还没有手册这一项。从样本起每推进 600 步的状态哈希，是用没有手册的代码记下的。 */
  function v7(): SimState {
    const text = gunzipSync(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'save-v7-campaign.json.gz'))).toString('utf8');
    const result = parseSave(text);
    if (!result.ok) throw new Error(result.reason.message);
    // 读入时给经营档开通的日结二选一会改变之后的局面。这一组比的是没有它的代码记下的哈希，所以先拿掉
    delete campaignOf(result.state).dailyReward;
    return result.state;
  }

  it('旧档里没有手册：读进来是空的，菜单里的手册从空的开始', () => {
    const state = v7();
    expect(campaignOf(state).handbook).toBeUndefined();
    expect(handbookDoneCount(state)).toBe(0);
    expect(handbookDecorationsUnlocked(state)).toEqual([]);
  });

  it('接着玩：到下一场高峰小结时手册出现，之后每一步的状态哈希和没有手册的代码记下的一样', () => {
    const state = v7();
    const recorded = ['8f880b61539e8426', '6c7b00316771735a', '9959d0674d47a88d', '3bd139e0705ceb9e', 'c933885157add611', '6c9d6f10b4fad57f',
      '855a92f08bd79b18', '183de584aaa99cf8', '1fe92fbbd7e9210e', 'ee8ff6bf2d8e2318', '2bf33254367df8a1', '256d92d481ebff8c'];
    const hashes: string[] = [];
    for (let i = 0; i < recorded.length; i++) {
      advance(state, 600);
      hashes.push(hashState(state));
    }
    expect(hashes).toEqual(recorded);
    expect(campaignOf(state).handbook).toBeDefined();
    expect(handbookBest(state, 'onTimeDay')).toBeGreaterThan(0);
  });
});

describe('达成的项数换来三种屋顶装饰', () => {
  /** 达成前 n 项目标。 */
  function reached(n: number): SimState {
    const state = withMoney(quietState());
    const campaign = campaignOf(state);
    campaign.handbook = { done: {}, best: {} };
    HANDBOOK_GOAL_IDS.slice(0, n).forEach((id, i) => { campaign.handbook!.done[id] = i; });
    return state;
  }

  it('每满四项解锁一种，依次是风向袋、鸽笼、晾衣绳', () => {
    const counts = [0, 3, 4, 7, 8, 11, 12];
    const unlocked = counts.map((n) => handbookDecorationsUnlocked(reached(n)));
    expect(unlocked).toEqual([[], [], ['windsock'], ['windsock'], ['windsock', 'dovecote'], ['windsock', 'dovecote'], ['windsock', 'dovecote', 'clothesline']]);
  });

  it('手册换来的装饰不看片区星级，也不等结局', () => {
    const state = reached(4);
    expect(campaignOf(state).ending).toBeNull();
    expect(decorationsAvailable(state)).toBe(true);
    expect(canDecorate(state, 0, 'windsock')).toBe(true);
    expect(canDecorate(state, 0, 'dovecote')).toBe(false);
    must(state, { type: 'decorateStation', station: 0, decoration: 'windsock' });
    expect(campaignOf(state).stations[0]?.decoration).toBe('windsock');
    expect(handbookDecorationUnlocked(state, 'windsock')).toBe(true);
  });

  it('没达成够项数：命令被拒绝，状态一点不变', () => {
    const state = reached(7);
    expectRejected(state, { type: 'decorateStation', station: 0, decoration: 'clothesline' }, 'decorationLocked');
    expectRejected(state, { type: 'decorateStation', station: 0, decoration: 'dovecote' }, 'decorationLocked');
  });

  it('结局之前、手册还没换来装饰时，装饰功能没开放，和原来一样', () => {
    const state = reached(3);
    expect(decorationsAvailable(state)).toBe(false);
    expectRejected(state, { type: 'decorateStation', station: 0, decoration: 'windsock' }, 'neighborhoodLocked');
    expect(canDecorate(state, 0, 'none')).toBe(false);
  });

  it('结局之前装了手册的装饰，之后可以换一种、撤下；结局之前盆栽和信号旗仍不能装', () => {
    const state = reached(8);
    must(state, { type: 'decorateStation', station: 0, decoration: 'windsock' });
    must(state, { type: 'decorateStation', station: 0, decoration: 'dovecote' });
    expect(campaignOf(state).stations[0]?.decoration).toBe('dovecote');
    expectRejected(state, { type: 'decorateStation', station: 0, decoration: 'flag' }, 'decorationLocked');
    expectRejected(state, { type: 'decorateStation', station: 0, decoration: 'plants' }, 'decorationLocked');
    must(state, { type: 'decorateStation', station: 0, decoration: 'none' });
    expect(campaignOf(state).stations[0]?.decoration).toBeUndefined();
  });

  it('退回的站和不存在的站不能装', () => {
    const state = reached(12);
    expect(canDecorate(state, 7, 'clothesline')).toBe(false);
    expectRejected(state, { type: 'decorateStation', station: 7, decoration: 'clothesline' }, 'unknownTarget');
  });

  it('水乡没有手册，手册的装饰一直锁着', () => {
    const state = quietState({ city: 'waterTown' });
    campaignOf(state).handbook = { done: Object.fromEntries(HANDBOOK_GOAL_IDS.map((id) => [id, 1])), best: {} };
    expect(canDecorate(state, 0, 'windsock')).toBe(false);
  });

  it('水乡和山城没有手册：存档里即使有十二项的记录，也换不来装饰，装饰功能不因此开放，开放之后手册的三种仍装不了', () => {
    for (const city of ['waterTown', 'mountain'] as const) {
      const state = withMoney(quietState({ city }));
      campaignOf(state).handbook = { done: Object.fromEntries(HANDBOOK_GOAL_IDS.map((id, i) => [id, i])), best: {} };
      expect(handbookDoneCount(state), city).toBe(HANDBOOK_GOAL_IDS.length);
      expect(handbookDecorationsUnlocked(state), city).toEqual([]);
      // 两天的日结之前，装饰功能没开放：手册的记录不开放它
      expect(decorationsAvailable(state), city).toBe(false);
      expectRejected(state, { type: 'decorateStation', station: 0, decoration: 'windsock' }, 'neighborhoodLocked');
      for (const decoration of HANDBOOK_DECORATION_IDS) {
        expect(handbookDecorationUnlocked(state, decoration), `${city} ${decoration}`).toBe(false);
        expect(canDecorate(state, 0, decoration), `${city} ${decoration}`).toBe(false);
      }
      // 两天的日结之后装饰功能开放，盆栽可以装，手册的三种仍然装不了
      campaignOf(state).days.push(dayRecordStub(0), dayRecordStub(1));
      expect(decorationsAvailable(state), city).toBe(true);
      for (const decoration of HANDBOOK_DECORATION_IDS) {
        expectRejected(state, { type: 'decorateStation', station: 0, decoration }, 'decorationLocked');
      }
      expect(campaignOf(state).stations[0]?.decoration).toBeUndefined();
    }
  });

  it('原城对照：同样的手册记录，装饰功能不等结局就开放，手册的装饰能装', () => {
    const state = withMoney(quietState());
    campaignOf(state).handbook = { done: Object.fromEntries(HANDBOOK_GOAL_IDS.map((id, i) => [id, i])), best: {} };
    expect(handbookDecorationsUnlocked(state)).toEqual([...HANDBOOK_DECORATION_IDS]);
    expect(decorationsAvailable(state)).toBe(true);
    must(state, { type: 'decorateStation', station: 0, decoration: 'clothesline' });
    expect(campaignOf(state).stations[0]?.decoration).toBe('clothesline');
  });

  it('装了手册的装饰之后存档读档，装饰还在', () => {
    const state = reached(12);
    for (const decoration of HANDBOOK_DECORATION_IDS) {
      must(state, { type: 'decorateStation', station: 0, decoration });
      const saved = serializeSave(state, 0);
      if (!saved.ok) throw new Error(saved.reason.message);
      const loaded = parseSave(saved.text);
      if (!loaded.ok) throw new Error(loaded.reason.message);
      expect(campaignOf(loaded.state).stations[0]?.decoration).toBe(decoration);
      expect(hashState(loaded.state)).toBe(hashState(state));
    }
  });

  it('applyCommand 对手册的装饰给出的结果和别的装饰一样：成功时返回站的编号', () => {
    const state = reached(4);
    expect(applyCommand(state, { type: 'decorateStation', station: 0, decoration: 'windsock' })).toEqual({ ok: true, id: 0 });
  });
});
