import { SHOPS, districtName, fmt, stationNumeral, STR } from '../content/strings.ts';
import type { DistrictIndex } from '../content/strings.ts';
import {
  SOUTH_MARKET_FAIR, WEEKEND_MARKET, FESTIVAL_MARKET, weekendMarketOffer, festivalMarketOffer, DISTRICT_SOUTH_MARKET, DISTRICT_EAST_STATION, GROUP_MEAL_LINE, OPERATING_WEEK_DAYS, OPERATING_WEEK_MEAL_FIRST_TICK, OPERATING_WEEK_MEAL_SECOND_TICK,
  OPERATING_WEEK_OTHER_MIN_ORDERS, OPERATING_WEEK_OTHER_RATE,
  OPERATING_WEEK_REQUIRED_DAYS, OPERATING_WEEK_TARGET_MIN_ORDERS, OPERATING_WEEK_TARGET_RATE,
  WEEK_COMMISSION_DAYS, commissionDayMet, commissionProgress, weekCommissions, weekStamps, weekSupportAdvice, weekSupportHistory,
  activeWeekSupport, dayOf, DISTRICT_CAMPUS, graduationOffer, districtActivityOffer, districtActivityRecords, isDistrictActivityDistrict, mapForCity, operatingWeekAvailable, operatingWeekDonorDrones,
  operatingWeekFocus, operatingWeekMealEditDay, operatingWeekMealPlan, operatingWeekStartDay, operatingWeekSupportEditDay, operatingWeekSupportPlan, operatingWeekTargetMinOrders,
} from '../core/index.ts';
import type { Command, OperatingWeek, OperatingWeekDay, SimState, WeekCommission } from '../core/index.ts';
import { districtActivityName, graduationResults } from './district-activities.ts';
import { trainOrdinaryLine } from './train-advice.ts';
import { weekActivityChoice, type WeekActivityChoice } from './week-activity-choice.ts';
import { weekendTime } from './south-fair.ts';
import { wholeMoney } from './money.ts';
import { clockText } from './schedule.ts';

const TEXT = STR.operatingWeek;

export type OperatingWeekCommand = Extract<Command, { type: 'startOperatingWeek' | 'setWeekSupport' | 'setWeekMealPlan' | 'skipWeekActivity' }>;

/**
 * 这一周（经营周的七天）里安排过的片区活动：已结算的取自活动记录，已安排还没结算的取自当前的预约，按日期排。
 * 本周有安排时不再建议。保留明天的重点片区入口，玩家可随时手动选择。
 */
function weekActivities(state: SimState, week: OperatingWeek, open: boolean) {
  const inWeek = (day: number): boolean => day >= week.startDay && day < week.startDay + OPERATING_WEEK_DAYS;
  const booked = state.campaign?.districtActivity;
  const fair = state.campaign?.southMarketFair;
  const weekend = fair?.weekend?.mode === 'festival' ? STR.southFair.festival : STR.southFair.weekend;
  const event = fair?.weekend ? weekend : STR.southFair;
  const rows = [
    ...(fair && inWeek(fair.day) && !week.days.some(row => row.day === fair.day)
      ? [{ day: fair.day, settled: fair.result !== null, text: fair.result
        ? fmt(event.result, { day: fair.day + 1, ...fair.result })
        : fmt(TEXT.activityBooked, { day: fair.day + 1, name: event.title }) }] : []),
    ...week.days.flatMap(row => row.fair ? [{
      day: row.day, settled: true, text: row.fair.weekend
        ? fmt(TEXT.activityResult, { day: row.day + 1, name: row.fair.weekend.festival ? STR.southFair.festival.title : STR.southFair.weekend.title, ...row.fair.market })
        : fmt(TEXT.marketResult, { day: row.day + 1, ...row.fair.market }),
    }] : []),
    ...districtActivityRecords(state).filter((record) => inWeek(record.day)).map((record) => ({
      day: record.day,
      settled: true,
      text: fmt(TEXT.activityResult, {
        day: record.day + 1, name: districtActivityName(record.district, record.mode), onTime: record.onTime, total: record.onTime + record.late + record.cancelled,
      }),
    })),
    ...(booked?.result === null && inWeek(booked.day)
      ? [{ day: booked.day, settled: false, text: fmt(TEXT.activityBooked, { day: booked.day + 1, name: districtActivityName(booked.district, booked.mode) }) }] : []),
  ].sort((a, b) => a.day - b.day);
  const tomorrow = operatingWeekFocus(state, dayOf(state.step) + 1);
  const district = tomorrow?.district;
  const activity = district !== undefined && isDistrictActivityDistrict(district) && districtActivityOffer(state, district)
    ? district === DISTRICT_CAMPUS && graduationOffer(state) ? STR.districtActivities.graduation.choices : districtActivityName(district)
    : null;
  const offer = district !== undefined && activity ? { district, label: fmt(TEXT.bookActivity, { activity }) } : null;
  const planned = fair?.weekend && fair.result === null && inWeek(fair.day)
    ? fmt(weekend.planned, { time: weekendTime(fair.slot, fair.weekend.mode) }) : null;
  const choice = open && !rows.length && !week.activitySkipped ? weekActivityChoice(state, week) : null;
  const suggestion = choice && activitySuggestion(choice);
  const empty = !week.activitySkipped ? TEXT.noActivities : offer ? TEXT.manualActivity : TEXT.skippedActivity;
  return { title: TEXT.activities, empty, rows, offer, suggestion, weekend: weekendMarketOffer(state) !== null, festival: festivalMarketOffer(state) !== null, planned, marketDistrict: DISTRICT_SOUTH_MARKET };
}

function activitySuggestion(choice: WeekActivityChoice) {
  const { tick, count, district, mode } = choice;
  const when = fmt(TEXT.suggestActivity, { time: clockText(tick), count });
  if (district === DISTRICT_SOUTH_MARKET) {
    const words = STR.southFair;
    const name = mode === 'ordinary' ? words.title : words[mode].title;
    return { district, when, detail: name, label: fmt(TEXT.seeActivity, { activity: name }), weekend: mode !== 'ordinary' };
  }
  const name = districtActivityName(district, mode);
  const text = STR.districtActivities;
  const detail = mode === 'gradWest' || mode === 'gradTogether'
    ? [name, mode === 'gradWest' ? text.graduation.west : text.graduation.together].join(' · ')
    : fmt(TEXT.activityMode, { area: districtName(district), name, mode: text.modes[mode] });
  return { district, when, detail, label: fmt(TEXT.seeActivity, { activity: name }), weekend: false };
}

const COMMISSION = TEXT.commission;
function commissionRule(kind: WeekCommission): string {
  return kind === 'support' ? fmt(COMMISSION.supportRule, { rate: OPERATING_WEEK_OTHER_RATE }) : COMMISSION.mealsRule;
}

function dayCommission(kind: WeekCommission, row: OperatingWeekDay, assigned: boolean): string {
  if (commissionDayMet(kind, row)) return COMMISSION.met;
  if (kind === 'meals') return row.mealBatches?.length === 2 ? COMMISSION.lateMeals : COMMISSION.noSplit;
  if (!row.supportTotal) return assigned || row.donor ? COMMISSION.noSupport : COMMISSION.noAssignment;
  if (row.supportOnTime < row.supportTotal) return COMMISSION.lateSupport;
  return row.donor?.ordinary.total ? COMMISSION.local : COMMISSION.noLocal;
}

function weekCommission(week: OperatingWeek, complete: boolean) {
  const kind = week.commission;
  if (!kind) return null;
  const done = commissionProgress(week);
  const name = COMMISSION[kind];
  const left = WEEK_COMMISSION_DAYS - done;
  const status = left <= 0 ? fmt(complete ? COMMISSION.earned : COMMISSION.reached, { name, done })
    : complete ? fmt(COMMISSION.missed, { name, left }) : fmt(COMMISSION.progress, { name, left, done });
  return { status, rule: left > 0 && !complete ? commissionRule(kind) : null };
}

function dayVerdict(row: OperatingWeekDay): string {
  if (row.met) return TEXT.dayPassed;
  const reasons: string[] = [];
  const check = (area: string, total: number, onTime: number, min: number, rate: number) => {
    if (total < min) reasons.push(fmt(TEXT.lowVolume, { area, min }));
    else if (onTime * 100 < total * rate) reasons.push(fmt(TEXT.lowRate, { area, rate }));
  };
  check(districtName(row.district as DistrictIndex), row.total, row.onTime, operatingWeekTargetMinOrders(row.district), OPERATING_WEEK_TARGET_RATE);
  check(TEXT.otherRate, row.otherTotal, row.otherOnTime, OPERATING_WEEK_OTHER_MIN_ORDERS, OPERATING_WEEK_OTHER_RATE);
  return reasons.length ? fmt(TEXT.dayShort, { why: reasons.join(TEXT.reasonJoin) }) : TEXT.short;
}

function weekDayDetails(row: OperatingWeek['days'][number] | undefined, activity: ReturnType<typeof districtActivityRecords>[number] | undefined): string[] {
  if (!row) return [];
  const score = (count: { onTime: number; total: number }) => count.total ? fmt(TEXT.score, count) : TEXT.empty;
  const lines: string[] = [];
  if (row.donor) lines.push(fmt(TEXT.donorDetail, {
    help: score({ onTime: row.supportOnTime, total: row.supportTotal }),
    district: districtName(row.donor.district as DistrictIndex), ordinary: score(row.donor.ordinary),
  }));
  const [first, second] = row.mealBatches ?? [];
  if (first) lines.push(second ? fmt(TEXT.splitDetail, { first: score(first), second: score(second) })
    : fmt(TEXT.mealDetail, { count: score(first) }));
  if (row.fair) {
    const weekend = row.fair.weekend;
    const festival = weekend?.festival;
    const rules = weekend ? WEEKEND_MARKET : SOUTH_MARKET_FAIR;
    if (festival) lines.push(fmt(STR.southFair.festival.detail, {
      time: clockText(FESTIVAL_MARKET.ticks[row.fair.slot]), market: score(row.fair.market), supper: score(festival.supper),
    }));
    else lines.push(fmt(weekend ? TEXT.weekendDetail : TEXT.marketDetail, {
      time: clockText(rules.ticks[row.fair.slot]), market: score(row.fair.market), tea: score(row.fair.tea),
    }));
    if (weekend) {
      const [a, b] = weekend.batches;
      if (a && b) lines.push(fmt(TEXT.weekendBatches, { first: score(a), second: score(b) }));
      if (weekend.assisted !== undefined) lines.push(fmt(STR.southFair.weekend.assisted, { count: weekend.assisted }));
      if (festival) {
        lines.push(fmt(STR.southFair.festival.pickups, { count: festival.pickups }));
        lines.push(fmt(STR.southFair.festival.net, { net: Math.floor(weekend.net) }), dayVerdict(row));
      } else lines.push(fmt(TEXT.weekendNet, { net: Math.floor(weekend.net), fee: weekend.fee }));
    }
    if (row.fair.south.total) lines.push(fmt(TEXT.southDetail, { ...row.fair.south }));
  }
  const graduation = activity && graduationResults(activity);
  if (graduation) lines.push(graduation, dayVerdict(row));
  if (activity?.district === DISTRICT_EAST_STATION) {
    const [a, b] = activity.batches;
    if (a && b) lines.push(fmt(STR.districtActivities.trains, {
      firstOnTime: a.onTime, firstTotal: a.total, secondOnTime: b.onTime, secondTotal: b.total,
    }));
    const ordinary = trainOrdinaryLine(activity);
    if (ordinary) lines.push(ordinary);
    if (activity.southEvening) lines.push(fmt(TEXT.southDetail, { ...activity.southEvening }));
    lines.push(dayVerdict(row));
  }
  return lines;
}

// 周号只在上一周结算满七天后递增。玩家可以隔几天再开班，收入只对照日历上相隔七天的同一段。
const WEEK_GOAL = 4;
function weekReview(state: SimState, week: OperatingWeek) {
  const count = week.days.length;
  const finished = week.number - Number(count < OPERATING_WEEK_DAYS);
  const milestone = fmt(finished >= WEEK_GOAL ? TEXT.milestoneMet : TEXT.milestone, { finished, goal: WEEK_GOAL });
  const period = (start: number): string | null => {
    if (count === 0 || start < 0) return null;
    let income = 0;
    let onTime = 0;
    let resolved = 0;
    for (let day = start; day < start + count; day++) {
      const row = state.campaign?.days[day];
      if (!row || row.day !== day) return null;
      income += row.income;
      onTime += row.onTime;
      resolved += row.resolved;
    }
    const range = count === 1 ? fmt(TEXT.singleDay, { day: start + 1 }) : fmt(TEXT.dayRange, { first: start + 1, last: start + count });
    return fmt(TEXT.period, { range, income: wholeMoney(income), score: resolved ? fmt(TEXT.score, { onTime, total: resolved }) : TEXT.empty });
  };
  const current = period(week.startDay);
  const prior = period(week.startDay - OPERATING_WEEK_DAYS);
  const shifts = week.days.filter(row => row.donor !== undefined);
  const splits = week.days.filter(row => row.mealBatches?.length === 2);
  const support = shifts.reduce((sum, row) => ({ onTime: sum.onTime + row.supportOnTime, total: sum.total + row.supportTotal }), { onTime: 0, total: 0 });
  const duty = [
    support.total ? fmt(COMMISSION.dutySupport, { shifts: shifts.length, support: fmt(TEXT.score, support) })
      : shifts.length ? fmt(COMMISSION.dutyIdle, { shifts: shifts.length }) : '',
    splits.length ? fmt(COMMISSION.dutyMeals, { splits: splits.length, perfect: splits.filter(row => commissionDayMet('meals', row)).length }) : '',
  ].filter(Boolean).join(STR.common.sentenceGap) || null;
  const stamps = weekStamps(week);
  const record = stamps.support || stamps.meals ? fmt(COMMISSION.record, stamps) : null;
  return { milestone, current, prior, duty, record };
}

function lastSupport(week: OperatingWeek) {
  const row = week.days.findLast(result => result.donor);
  if (!row?.donor || !row.supportTotal || !row.donor.ordinary.total) return null;
  return fmt(COMMISSION.lastShift, {
    target: districtName(row.district as DistrictIndex), from: districtName(row.donor.district as DistrictIndex),
    help: fmt(TEXT.score, { onTime: row.supportOnTime, total: row.supportTotal }),
    local: fmt(TEXT.score, { ...row.donor.ordinary }),
  });
}

function supportNote(state: SimState) {
  const advice = weekSupportAdvice(state);
  const copy = TEXT.supportAdvice;
  if (!advice) return null;
  if (advice.reason === 'offer') {
    const { station, district, local, idle } = advice.choice;
    return { station, text: fmt(copy.offer, { station: stationNumeral(station + 1), district: districtName(district as DistrictIndex), ...local, idle }) };
  }
  return { station: null, text: advice.reason === 'steady' ? fmt(copy.steady, { ...advice.target }) : copy[advice.reason] };
}

function recentMeals(state: SimState, week: OperatingWeek | undefined) {
  const last = state.campaign?.days.at(-1);
  const result = last?.business.find(row => row.line === GROUP_MEAL_LINE && row.tier !== null && !row.pending && row.total > 0);
  if (!last || !result) return '';
  const batches = week?.days.find(row => row.day === last.day)?.mealBatches;
  const [first, second] = batches ?? [];
  if (first && second) return fmt(TEXT.splitHistory, { first: fmt(TEXT.score, { ...first }), second: fmt(TEXT.score, { ...second }) });
  const missed = result.onTime < result.total;
  // 周外的团餐按整批出餐。缺少批次的旧经营周只列成绩。
  const concentrated = !week || last.day < week.startDay || last.day >= week.startDay + OPERATING_WEEK_DAYS || batches?.length === 1;
  return fmt(missed && concentrated ? COMMISSION.suggestSplit : COMMISSION.lastMeals, { onTime: result.onTime, total: result.total });
}

export function operatingWeekView(state: SimState, open = true) {
  if (!operatingWeekAvailable(state)) return null;
  const week = state.campaign?.operatingWeek;
  const day = dayOf(state.step);
  const includesEast = week === undefined ? state.campaign?.districts[DISTRICT_EAST_STATION]?.open === true
    : week.districts?.includes(DISTRICT_EAST_STATION) === true;
  const sampleSizes = { target: OPERATING_WEEK_TARGET_MIN_ORDERS, other: OPERATING_WEEK_OTHER_MIN_ORDERS };
  const rules = {
    autoSplit: week?.autoSplit === true,
    lastMeals: recentMeals(state, week),
    days: OPERATING_WEEK_DAYS,
    startToday: operatingWeekStartDay(state) === day,
    choices: !week || week.days.length >= OPERATING_WEEK_DAYS ? weekCommissions(state).map(id => ({
      id, label: COMMISSION[id], rule: commissionRule(id) + STR.common.sentenceGap + fmt(COMMISSION.goal, { days: WEEK_COMMISSION_DAYS }),
    })) : [],
    goals: fmt(TEXT.goals, { days: OPERATING_WEEK_REQUIRED_DAYS, target: OPERATING_WEEK_TARGET_RATE, other: OPERATING_WEEK_OTHER_RATE }),
    samples: includesEast
      ? fmt(TEXT.samplesEast, { ...sampleSizes, east: operatingWeekTargetMinOrders(DISTRICT_EAST_STATION) })
      : fmt(TEXT.samples, sampleSizes),
  };
  if (week === undefined) return { ...rules, week: null };

  const supportDay = operatingWeekSupportEditDay(state);
  const editable = supportDay === null ? null : operatingWeekFocus(state, supportDay);
  const active = activeWeekSupport(state);
  const stationPlan = supportDay === null ? null : operatingWeekSupportPlan(state, supportDay);
  const history = open && editable ? weekSupportHistory(state, editable) : null;
  const stationOptions = editable === null ? [] : state.stations.flatMap(({ id, removed }) => {
    const station = state.campaign?.stations[id];
    if (removed || station === undefined) return [];
    const district = mapForCity(state.config.city).roofs[station.roof]?.district;
    const drones = operatingWeekDonorDrones(state, id, editable.district);
    const fleet = drones.length;
    if (district === undefined || fleet === 0) return [];
    const loads = history?.(drones, district).map(load => fmt(TEXT.supportLoad, {
      home: districtName(district as DistrictIndex), focus: districtName(editable.district as DistrictIndex), ...load,
    }));
    return [{ id, fleet, loads, name: fmt(TEXT.station, { station: stationNumeral(id + 1), district: districtName(district as DistrictIndex), fleet }) }];
  });
  const advice = open && editable && !stationPlan && stationOptions.length > 0 ? supportNote(state) : null;

  const mealDay = operatingWeekMealEditDay(state);
  const meal = state.campaign?.business.lines[GROUP_MEAL_LINE];
  const mealShop = meal?.phase === 'active' && meal.shop !== null ? SHOPS[meal.shop]?.name : undefined;
  const mealPlan = mealDay === null || mealShop === undefined ? null : { day: mealDay, shop: mealShop, mode: operatingWeekMealPlan(state, mealDay) };

  const roster = Array.from({ length: OPERATING_WEEK_DAYS }, (_, index) => {
    const shiftDay = week.startDay + index;
    const result = week.days.find(row => row.day === shiftDay);
    const activity = districtActivityRecords(state).find(row => row.day === shiftDay);
    const details = weekDayDetails(result, activity);
    if (result && week.commission) details.push(dayCommission(week.commission, result, week.support.some(plan => plan.day === result.day)));
    return { index, focus: operatingWeekFocus(state, shiftDay), result, details };
  });
  const done = week.days.length;
  const met = week.days.filter((row) => row.met).length;
  const left = Math.max(0, OPERATING_WEEK_REQUIRED_DAYS - met);
  const complete = done >= OPERATING_WEEK_DAYS;
  return {
    ...rules,
    week: {
      review: weekReview(state, week), commission: weekCommission(week, complete),
      number: week.number, start: week.startDay, waiting: day < week.startDay, done, met, left, complete, roster,
      support: { editable, active, stationPlan, stationOptions, advice, last: lastSupport(week) },
      meal: { hint: week.autoSplit && mealPlan?.mode === 'split' ? TEXT.splitEnabled
        : week.commission === 'meals' && commissionProgress(week) < WEEK_COMMISSION_DAYS && mealPlan?.mode === 'concentrated'
          ? TEXT.splitRequired : TEXT.mealHint, plan: mealPlan, signed: mealShop !== undefined, editable: mealDay !== null },
      activities: weekActivities(state, week, open),
    },
  };
}

export type OperatingWeekView = NonNullable<ReturnType<typeof operatingWeekView>>;

export const weekMealTime = {
  first: clockText(OPERATING_WEEK_MEAL_FIRST_TICK),
  second: clockText(OPERATING_WEEK_MEAL_SECOND_TICK),
};
