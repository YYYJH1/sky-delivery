// 站长手册：十二项可选目标的判定，和达成项数换来的屋顶装饰。
// 每场高峰的小结生成之后判定三项（午高峰准时率、晚高峰准时率、一场高峰没有超时和取消），
// 每次日结的记录生成之后判定其余九项。只读核心已有的高峰记录、日结记录和经营状态，结果写进 campaign.handbook：
// 每项目标第一次达成的游戏日，和至今最好的一次。
// 手册不进状态哈希，核心里没有任何模拟代码读它，判定不改变订单、无人机和资金，所以经营模式的逐步结果和没有手册时完全相同。
// 读到旧存档时手册是空的，从下一场高峰和下一次日结起记录，第 8、10、12 项看的是当时的局面，读档后的第一次日结就判定。
// 只有原城的经营档有手册，水乡的片区和业务不同，不判定。门槛在内容表 handbook_v1.ts。
import { HANDBOOK_DECORATION_IDS, HANDBOOK_GOAL_IDS, HANDBOOK_V1 } from '../../content/handbook_v1.ts';
import type { HandbookDecoration, HandbookGoalId } from '../../content/handbook_v1.ts';
import { GROUP_MEAL_LINE } from '../../content/business_v1.ts';
import { mapForCity } from '../cities.ts';
import { DAY_STEPS } from '../constants.ts';
import type { CampaignState, Decoration, DayRecord, HandbookState, Order, PeakRecord, SimState } from '../types.ts';
import { DISTRICT_SOUTH_MARKET } from '../world.ts';
import { MAX_ORDER_LIFE, pct } from './rating.ts';

/** 团餐的结果在日结时可能还没出齐（订单跨过了零点），出齐之后补写在那一天的行里，所以每次日结连同前面两天一起看。 */
const GROUP_MEAL_LOOKBACK = 3;

/** 这个状态有没有手册：只有原城的经营档有。 */
export function handbookAvailable(state: SimState): boolean {
  return state.campaign !== null && (state.config.city ?? 'original') === 'original';
}

function bookOf(campaign: CampaignState): HandbookState {
  campaign.handbook ??= { done: {}, best: {} };
  return campaign.handbook;
}

/** 记下第一次达成的游戏日，已经达成的不改。 */
function reach(book: HandbookState, id: HandbookGoalId, day: number): void {
  if (book.done[id] === undefined) book.done[id] = day;
}

/** 记下至今最好的一次。larger 为真时数越大越好，否则越小越好。 */
function note(book: HandbookState, id: HandbookGoalId, value: number, larger: boolean): void {
  const before = book.best[id];
  if (before === undefined || (larger ? value > before : value < before)) book.best[id] = value;
}

// ---- 高峰小结 ----

/**
 * 一场高峰的小结生成之后判定：
 * noonOnTime、eveningOnTime 这一场来单不少于门槛，准时率不低于门槛（比较用整数乘法）。最好一次记下取整的准时率，越大越好。
 * cleanPeak 午晚两场都算，这一场来单不少于门槛，超时（含到小结时刻还没送到的）和取消都是 0。最好一次记下超时和取消的合计，越小越好。
 */
export function judgeHandbookPeak(state: SimState, record: PeakRecord): void {
  const campaign = state.campaign;
  if (campaign === null || !handbookAvailable(state)) return;
  const book = bookOf(campaign);
  const id = record.peak === 'noon' ? 'noonOnTime' : 'eveningOnTime';
  const rule = HANDBOOK_V1[id];
  if (record.orders >= rule.minOrders) {
    note(book, id, pct(record.onTime, record.orders) ?? 0, true);
    if (100 * record.onTime >= rule.pct * record.orders) reach(book, id, record.day);
  }
  if (record.orders >= HANDBOOK_V1.cleanPeak.minOrders) {
    const missed = record.late + record.cancelled;
    note(book, 'cleanPeak', missed, false);
    if (missed === 0) reach(book, 'cleanPeak', record.day);
  }
}

// ---- 日结 ----

/** 这一天每架无人机送达的订单数里最大的一个。订单按送达的那一步归日，与日结的统计口径相同。 */
export function busiestDroneOnDay(state: SimState, day: number): number {
  const from = day * DAY_STEPS;
  const to = from + DAY_STEPS;
  const counts = new Map<number, number>();
  let most = 0;
  for (let i = state.orders.length - 1; i >= 0; i--) {
    const order = state.orders[i] as Order;
    if (order.tOrder < from - MAX_ORDER_LIFE) break;
    if (order.tDeliver < from || order.tDeliver >= to || order.drone < 0) continue;
    const n = (counts.get(order.drone) ?? 0) + 1;
    counts.set(order.drone, n);
    if (n > most) most = n;
  }
  return most;
}

/** 一天的全天准时率达到门槛：完成的订单不少于门槛，准时率不低于门槛。 */
function steadyDay(record: DayRecord): boolean {
  const rule = HANDBOOK_V1.steadyDays;
  return record.resolved > 0 && record.resolved >= rule.minOrders && 100 * record.onTime >= rule.pct * record.resolved;
}

/** 到这一天为止，连续几天全天准时率达到门槛，最多数到要求的天数。 */
function steadyStreak(campaign: CampaignState, record: DayRecord): number {
  const rule = HANDBOOK_V1.steadyDays;
  let streak = 0;
  for (let day = record.day; day > record.day - rule.days; day--) {
    const found = day === record.day ? record : campaign.days.find((entry) => entry.day === day);
    if (found === undefined || !steadyDay(found)) break;
    streak += 1;
  }
  return streak;
}

/** 最近几天日结记录里团餐的结果：已经出齐、不是试单、不少于门槛的几次，每次的单数和准时数。 */
function groupMealResults(campaign: CampaignState, record: DayRecord): { day: number; total: number; onTime: number }[] {
  const rule = HANDBOOK_V1.groupMeal;
  const out: { day: number; total: number; onTime: number }[] = [];
  const days = campaign.days.filter((entry) => entry.day > record.day - GROUP_MEAL_LOOKBACK && entry.day < record.day);
  for (const entry of [...days, record]) {
    for (const row of entry.business) {
      if (row.line !== GROUP_MEAL_LINE || row.tier === null || row.pending === true) continue;
      if (row.total > 0 && row.total >= rule.minOrders) out.push({ day: entry.day, total: row.total, onTime: row.onTime });
    }
  }
  return out;
}

/** 签下的业务（合同还在，暂停的也算）有几份，其中有几份在门槛档及以上。 */
function signedBusiness(campaign: CampaignState): { signed: number; atTier: number } {
  const rule = HANDBOOK_V1.businessTier;
  const lines = campaign.business.lines.filter((line) => line.phase === 'active' || line.phase === 'paused');
  return { signed: lines.length, atTier: lines.filter((line) => line.tier >= rule.tier).length };
}

/** 原城一共有几个片区，手册的第 12 项要它们都到五星。 */
export function handbookDistrictTotal(state: SimState): number {
  return mapForCity(state.config.city).districts.length;
}

/**
 * 一次日结的记录生成之后判定，record 是刚生成的这一天的记录：
 * noCancelDay 全天来单不少于门槛，取消是 0。最好一次记下取消的单数，越小越好。
 * onTimeDay、incomeDay 当天准时送达的订单数、当天的收入不少于门槛。最好一次记下它们，越大越好，收入取整。
 * steadyDays 连续几天全天准时率达标。最好一次记下连续的天数。
 * groupMeal 一次团餐全部准时送达。最好一次记下准时率，取整。
 * droneDay 一架无人机一天送达的订单数。
 * fewStations 前三个片区同时到门槛星级的那一刻，全城没有退回的站不超过门槛。最好一次记下站数合格时到了门槛星级的片区数。
 * businessTier 签下的业务不少于门槛份数，并且全都在门槛档及以上。最好一次记下在门槛档及以上的份数。
 * allFiveStars 结局之后，原城的每个片区都已开通并到了门槛星级。最好一次记下已开通并到了门槛星级的片区数。
 * 后三项看日结之后的局面，所以读档之后的第一次日结就能判定。
 */
export function judgeHandbookDay(state: SimState, record: DayRecord): void {
  const campaign = state.campaign;
  if (campaign === null || !handbookAvailable(state)) return;
  const book = bookOf(campaign);
  const day = record.day;

  if (record.ordered >= HANDBOOK_V1.noCancelDay.minOrders) {
    note(book, 'noCancelDay', record.cancelled, false);
    if (record.cancelled === 0) reach(book, 'noCancelDay', day);
  }

  note(book, 'onTimeDay', record.onTime, true);
  if (record.onTime >= HANDBOOK_V1.onTimeDay.orders) reach(book, 'onTimeDay', day);

  note(book, 'incomeDay', Math.floor(record.income), true);
  if (record.income >= HANDBOOK_V1.incomeDay.income) reach(book, 'incomeDay', day);

  const streak = steadyStreak(campaign, record);
  note(book, 'steadyDays', streak, true);
  if (streak >= HANDBOOK_V1.steadyDays.days) reach(book, 'steadyDays', day);

  for (const meal of groupMealResults(campaign, record)) {
    note(book, 'groupMeal', pct(meal.onTime, meal.total) ?? 0, true);
    if (meal.onTime === meal.total) reach(book, 'groupMeal', meal.day);
  }

  const busiest = busiestDroneOnDay(state, day);
  note(book, 'droneDay', busiest, true);
  if (busiest >= HANDBOOK_V1.droneDay.orders) reach(book, 'droneDay', day);

  const few = HANDBOOK_V1.fewStations;
  const firstThree = campaign.districts.slice(0, DISTRICT_SOUTH_MARKET);
  if (state.stations.filter((station) => !station.removed).length <= few.maxStations) {
    const high = firstThree.filter((district) => district.open && district.star >= few.stars).length;
    note(book, 'fewStations', high, true);
    if (firstThree.length === DISTRICT_SOUTH_MARKET && high === DISTRICT_SOUTH_MARKET) reach(book, 'fewStations', day);
  }

  const tier = HANDBOOK_V1.businessTier;
  const { signed, atTier } = signedBusiness(campaign);
  note(book, 'businessTier', atTier, true);
  if (signed >= tier.minSigned && atTier === signed) reach(book, 'businessTier', day);

  if (campaign.ending !== null) {
    const total = handbookDistrictTotal(state);
    const high = campaign.districts.filter((district) => district.open && district.star >= HANDBOOK_V1.allFiveStars.star).length;
    note(book, 'allFiveStars', high, true);
    if (campaign.districts.length >= total && high === total) reach(book, 'allFiveStars', day);
  }
}

// ---- 查询：达成的项数，换来的装饰 ----

/** 已经达成的目标数。 */
export function handbookDoneCount(state: SimState): number {
  const done = state.campaign?.handbook?.done;
  return done === undefined ? 0 : HANDBOOK_GOAL_IDS.filter((id) => done[id] !== undefined).length;
}

/** 一项目标第一次达成的游戏日，从 0 数起。没有达成为 null。 */
export function handbookDoneDay(state: SimState, id: HandbookGoalId): number | null {
  return state.campaign?.handbook?.done[id] ?? null;
}

/** 一项目标至今最好的一次。没有可比的一次为 null。 */
export function handbookBest(state: SimState, id: HandbookGoalId): number | null {
  return state.campaign?.handbook?.best[id] ?? null;
}

export function isHandbookDecoration(decoration: Decoration): decoration is HandbookDecoration {
  return (HANDBOOK_DECORATION_IDS as readonly string[]).includes(decoration);
}

/**
 * 达成的项数换来的装饰：每满 goalsPerDecoration 项一种，按内容表里的次序，最多三种。
 * 没有手册的城市（水乡、山城）和沙盒没有这些装饰，存档里即使有手册的记录也不算。
 */
export function handbookDecorationsUnlocked(state: SimState): HandbookDecoration[] {
  if (!handbookAvailable(state)) return [];
  return HANDBOOK_DECORATION_IDS.slice(0, Math.floor(handbookDoneCount(state) / HANDBOOK_V1.goalsPerDecoration));
}

export function handbookDecorationUnlocked(state: SimState, decoration: HandbookDecoration): boolean {
  return handbookDecorationsUnlocked(state).includes(decoration);
}
