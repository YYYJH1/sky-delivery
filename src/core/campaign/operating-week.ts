// 结局后的七日经营周。每天轮换重点片区和高峰，支援机在指定高峰只接重点片区的订单。
import { deliveryCount, peakOrdinary, stationArea } from './delivery-review.ts';
import { AFTERNOON_TEA_LINE, GROUP_MEAL_LINE, GROUP_MEAL_TICK, LATE_NIGHT_LINE } from '../../content/business_v1.ts';
import { DAY_STEPS } from '../constants.ts';
import { orderPromiseSteps } from '../business-conditions.ts';
import { isOriginalCity, mapForCity } from '../cities.ts';
import { dayOf, peakWindow, summaryStep } from '../systems/schedule.ts';
import type { BusinessDayRecord, OperatingWeek, OperatingWeekDay, OperatingWeekFocus, OperatingWeekMealMode, OperatingWeekSupport, SimState, WeekCommission } from '../types.ts';
import { DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET } from '../world.ts';

export const OPERATING_WEEK_DAYS = 7;
export const OPERATING_WEEK_REQUIRED_DAYS = 4;
export const OPERATING_WEEK_TARGET_RATE = 82;
export const OPERATING_WEEK_OTHER_RATE = 78;
export const OPERATING_WEEK_TARGET_MIN_ORDERS = 12;
export const OPERATING_WEEK_OTHER_MIN_ORDERS = 20;
export const OPERATING_WEEK_PEAK_BOOST = 1.20;
export const OPERATING_WEEK_MEAL_FIRST_TICK = GROUP_MEAL_TICK;
export const OPERATING_WEEK_MEAL_SECOND_TICK = 550;
const ORIGINAL_WEEK_DISTRICTS = [0, 1, 2] as const;

export function operatingWeekTargetMinOrders(district: number): number {
  return district === DISTRICT_EAST_STATION ? 6 : OPERATING_WEEK_TARGET_MIN_ORDERS;
}

export function operatingWeekAvailable(state: SimState): boolean {
  return isOriginalCity(state.config.city) && state.campaign?.ending != null;
}

export function operatingWeekStartDay(state: SimState): number {
  return dayOf(state.step) + Number(state.step % DAY_STEPS >= OPERATING_WEEK_MEAL_FIRST_TICK);
}

export const WEEK_COMMISSION_DAYS = 3;

export function commissionDayMet(kind: WeekCommission, row: OperatingWeekDay): boolean {
  if (kind === 'meals') {
    const batches = row.mealBatches;
    return batches?.length === 2 && batches.every(batch => batch.total > 0 && batch.onTime === batch.total);
  }
  const local = row.donor?.ordinary;
  return row.supportOnTime > 0 && row.supportOnTime === row.supportTotal && !!local && local.total > 0 && local.onTime * 100 >= OPERATING_WEEK_OTHER_RATE * local.total;
}

export function commissionProgress(week: OperatingWeek): number {
  const kind = week.commission;
  return kind ? week.days.filter(row => commissionDayMet(kind, row)).length : 0;
}

/** 印章只作纪念。重复查看周报或读档时不写回存档。 */
export function weekStamps(week: OperatingWeek): Record<WeekCommission, number> {
  const stamps = { support: 0, meals: 0, ...week.previousStamps };
  if (week.commission && week.days.length === OPERATING_WEEK_DAYS && commissionProgress(week) >= WEEK_COMMISSION_DAYS) {
    stamps[week.commission]++;
  }
  return stamps;
}

export function nextOperatingWeek(state: SimState, commission?: WeekCommission, autoSplit = state.campaign?.operatingWeek?.autoSplit): OperatingWeek {
  const campaign = state.campaign;
  const previous = campaign?.operatingWeek;
  const stamps = previous && weekStamps(previous);
  const districts = [...ORIGINAL_WEEK_DISTRICTS] as number[];
  if (campaign?.districts[DISTRICT_SOUTH_MARKET]?.open === true) districts.push(DISTRICT_SOUTH_MARKET);
  if (campaign?.districts[DISTRICT_EAST_STATION]?.open === true) districts.push(DISTRICT_EAST_STATION);
  return {
    number: (state.campaign?.operatingWeek?.number ?? 0) + 1,
    startDay: operatingWeekStartDay(state),
    ...(commission ? { commission } : {}),
    ...(stamps && (stamps.support || stamps.meals) ? { previousStamps: stamps } : {}),
    days: [],
    support: [],
    ...(districts.length > ORIGINAL_WEEK_DISTRICTS.length ? { districts } : {}),
    ...(autoSplit ? { autoSplit: true } : {}),
    mealPlan: commission === 'meals' && autoSplit ? 'split' : 'concentrated',
    mealNext: null,
  };
}

export function operatingWeekFocus(state: SimState, day: number): OperatingWeekFocus | null {
  const week = state.campaign?.operatingWeek;
  if (week === undefined || !isOriginalCity(state.config.city)) return null;
  return weekFocus(week, day);
}

function weekFocus(week: OperatingWeek, day: number): OperatingWeekFocus | null {
  const index = day - week.startDay;
  if (index < 0 || index >= OPERATING_WEEK_DAYS) return null;
  const districts: readonly number[] = week.districts ?? ORIGINAL_WEEK_DISTRICTS;
  const rotation = index + week.number - 1;
  const district = districts[rotation % districts.length]!;
  if (district === DISTRICT_EAST_STATION) return { day, district, peak: 'noon' };
  // 四个片区轮班时每周错开午晚班，否则同一片区永远轮到同一时段。
  const phase = rotation + (districts.length === 4 ? week.number - 1 : 0);
  return { day, district, peak: district !== DISTRICT_SOUTH_MARKET && phase % 2 === 0 ? 'noon' : 'evening' };
}

/** 先检查下周排班是否有足够多的跨区支援机会，团餐只向仍有合约的玩家开放。 */
export function weekCommissions(state: SimState): WeekCommission[] {
  if (!operatingWeekAvailable(state)) return [];
  const next = nextOperatingWeek(state);
  const choices: WeekCommission[] = [];
  let shifts = 0;
  for (let i = 0; i < OPERATING_WEEK_DAYS; i++) {
    const focus = weekFocus(next, next.startDay + i)!;
    if (state.stations.some(station => operatingWeekDonorDrones(state, station.id, focus.district).length)) shifts++;
    if (shifts >= WEEK_COMMISSION_DAYS) {
      choices.push('support');
      break;
    }
  }
  const meal = state.campaign?.business.lines[GROUP_MEAL_LINE];
  if (meal?.phase === 'active' && meal.shop !== null && !meal.pending?.paused && !meal.pending?.end) choices.push('meals');
  return choices;
}

export function operatingWeekSupportEditDay(state: SimState): number | null {
  const week = state.campaign?.operatingWeek;
  if (week === undefined) return null;
  const day = Math.max(week.startDay, dayOf(state.step));
  const focus = operatingWeekFocus(state, day);
  if (focus === null) return null;
  if (state.step < peakWindow(day, focus.peak).start) return day;
  return operatingWeekFocus(state, day + 1) === null ? null : day + 1;
}

export function operatingWeekSupportPlan(state: SimState, day: number): OperatingWeekSupport | null {
  return state.campaign?.operatingWeek?.support.find((plan) => plan.day === day) ?? null;
}

/** 只允许普通站跨区支援。飞机须仍归属这座站，实际出发和落地仍按照日常规则。 */
export function operatingWeekDonorDrones(state: SimState, station: number, district: number): number[] {
  if (!Number.isInteger(station)) return [];
  const site = state.campaign?.stations[station];
  if (site === undefined || state.stations[station]?.removed !== false || site.kind === 'landingPad') return [];
  const origin = mapForCity(state.config.city).roofs[site.roof]?.district;
  if (origin === undefined || origin === district) return [];
  return state.drones.filter((drone) => drone.home === station && !drone.removed && drone.loan === undefined).map((drone) => drone.id);
}

export function activeWeekSupport(state: SimState): OperatingWeekSupport | null {
  const support = operatingWeekSupportPlan(state, dayOf(state.step));
  if (support === null) return null;
  const span = peakWindow(support.day, support.peak);
  if (state.step < span.start || state.step >= span.end) return null;
  const drones = support.drones.filter((id) => state.drones[id]?.removed === false && state.drones[id]?.home === support.station);
  return drones.length === 0 ? null : { ...support, drones };
}

export function operatingWeekMealPlan(state: SimState, day: number): OperatingWeekMealMode | null {
  const week = state.campaign?.operatingWeek;
  if (week === undefined || operatingWeekFocus(state, day) === null) return null;
  return week.mealNext !== null && day >= week.mealNext.day ? week.mealNext.mode : week.mealPlan;
}

export function operatingWeekMealEditDay(state: SimState): number | null {
  const week = state.campaign?.operatingWeek;
  if (week === undefined) return null;
  const today = dayOf(state.step);
  const day = Math.max(week.startDay, today + Number(state.step % DAY_STEPS >= OPERATING_WEEK_MEAL_FIRST_TICK));
  return operatingWeekFocus(state, day) === null ? null : day;
}

function countWeekPeak(state: SimState, week: OperatingWeek, focus: OperatingWeekFocus): OperatingWeekDay {
  const { day } = focus;
  const { start, end } = peakWindow(day, focus.peak);
  const dayStart = day * DAY_STEPS;
  const districts: readonly number[] = week.districts ?? ORIGINAL_WEEK_DISTRICTS;
  const row: OperatingWeekDay = {
    ...focus, onTime: 0, total: 0, otherOnTime: 0, otherTotal: 0,
    supportOnTime: 0, supportTotal: 0, mealOnTime: 0, mealTotal: 0, met: false,
  };
  for (let i = state.orders.length - 1; i >= 0; i--) {
    const order = state.orders[i]!;
    if (order.tOrder < dayStart) break;
    if (order.southMarketFair === true || order.districtActivity !== undefined) continue;
    const onTime = Number(order.tDeliver >= 0 && order.tDeliver - order.tOrder <= orderPromiseSteps(order));
    if (order.weekSupport === true) {
      row.supportTotal++;
      row.supportOnTime += onTime;
    }
    if (order.line >= 0 || order.tOrder < start || order.tOrder >= end || !districts.includes(order.district)) continue;
    if (order.district === focus.district) {
      row.total++;
      row.onTime += onTime;
    } else {
      row.otherTotal++;
      row.otherOnTime += onTime;
    }
  }
  row.met = row.total >= operatingWeekTargetMinOrders(focus.district) && row.otherTotal >= OPERATING_WEEK_OTHER_MIN_ORDERS &&
    row.onTime * 100 >= row.total * OPERATING_WEEK_TARGET_RATE && row.otherOnTime * 100 >= row.otherTotal * OPERATING_WEEK_OTHER_RATE;
  return row;
}

/** 高峰小结出来后可查看周目标里的普通单。日结前只读，不写入周报。 */
export function operatingWeekPeakResult(state: SimState, day: number) {
  const week = state.campaign?.operatingWeek;
  const focus = operatingWeekFocus(state, day);
  if (!week || !focus) return null;
  const saved = week.days.find(row => row.day === day);
  if (saved) return saved;
  if (dayOf(state.step) !== day || state.step < summaryStep(day, focus.peak)) return null;
  return countWeekPeak(state, week, focus);
}

export function settleOperatingWeekDay(state: SimState, day: number, business: readonly BusinessDayRecord[]): void {
  const week = state.campaign?.operatingWeek;
  const focus = operatingWeekFocus(state, day);
  if (week === undefined || focus === null || day !== week.startDay + week.days.length) return;
  const row = countWeekPeak(state, week, focus);
  const dayStart = day * DAY_STEPS;
  const meal = business.find((record) => record.line === GROUP_MEAL_LINE && record.tier !== null && !record.pending);
  if (meal !== undefined) {
    row.mealOnTime = meal.onTime;
    row.mealTotal = meal.total;
  }
  const support = operatingWeekSupportPlan(state, day);
  const donor = support && stationArea(state, support.station);
  if (donor != null) row.donor = { district: donor, ordinary: deliveryCount(peakOrdinary(state, day, focus.peak, donor)) };
  const fair = state.campaign?.southMarketFair;
  const today = state.orders.filter(o => o.tOrder >= dayStart && o.tOrder < dayStart + DAY_STEPS);
  if (row.mealTotal > 0) {
    const meals = today.filter(o => o.line === GROUP_MEAL_LINE);
    const ticks = [...new Set(meals.map(o => o.tOrder))].sort((a, b) => a - b);
    if (meals.length === row.mealTotal) row.mealBatches = ticks.map(tick => deliveryCount(meals.filter(o => o.tOrder === tick)));
  }
  if (fair?.day === day) {
    const orders = today.filter(o => o.southMarketFair);
    row.fair = {
      slot: fair.slot,
      market: deliveryCount(orders),
      tea: deliveryCount(today.filter(o => o.line === AFTERNOON_TEA_LINE)),
      south: deliveryCount(peakOrdinary(state, day, 'evening', DISTRICT_SOUTH_MARKET)),
    };
    if (fair.weekend) {
      const { fee, assisted } = fair.weekend;
      const ticks = [...new Set(orders.map(o => o.tOrder))].sort((a, b) => a - b);
      row.fair.weekend = {
        batches: ticks.map(tick => deliveryCount(orders.filter(o => o.tOrder === tick))),
        ...(assisted === undefined ? {} : { assisted }),
        ...(fair.weekend.mode === 'festival' ? { festival: {
          pickups: fair.weekend.pickups ?? 0, supper: deliveryCount(today.filter(o => o.line === LATE_NIGHT_LINE)),
        } } : {}),
        fee, net: orders.reduce((sum, o) => sum + o.rev, 0) + (fair.result?.bonus ?? 0) - fee,
      };
    }
  }
  week.days.push(row);
}
