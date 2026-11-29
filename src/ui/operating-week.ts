import { SHOPS, districtName, fmt, stationNumeral, STR } from '../content/strings.zh.ts';
import type { DistrictIndex } from '../content/strings.zh.ts';
import {
  GROUP_MEAL_LINE, OPERATING_WEEK_DAYS, OPERATING_WEEK_MEAL_FIRST_TICK, OPERATING_WEEK_MEAL_SECOND_TICK,
  OPERATING_WEEK_OTHER_MIN_ORDERS, OPERATING_WEEK_OTHER_RATE,
  OPERATING_WEEK_REQUIRED_DAYS, OPERATING_WEEK_TARGET_MIN_ORDERS, OPERATING_WEEK_TARGET_RATE,
  activeWeekSupport, dayOf, mapForCity, operatingWeekAvailable, operatingWeekDonorDrones, operatingWeekFocus,
  operatingWeekMealEditDay, operatingWeekMealPlan, operatingWeekStartDay, operatingWeekSupportEditDay, operatingWeekSupportPlan,
} from '../core/index.ts';
import type { Command, SimState } from '../core/index.ts';
import { clockText } from './schedule.ts';

const TEXT = STR.operatingWeek;

export type OperatingWeekCommand = Extract<Command, { type: 'startOperatingWeek' | 'setWeekSupport' | 'setWeekMealPlan' }>;

export function operatingWeekView(state: SimState) {
  if (!operatingWeekAvailable(state)) return null;
  const week = state.campaign?.operatingWeek;
  const day = dayOf(state.step);
  const rules = {
    days: OPERATING_WEEK_DAYS,
    startToday: operatingWeekStartDay(state) === day,
    goals: fmt(TEXT.goals, { days: OPERATING_WEEK_REQUIRED_DAYS, target: OPERATING_WEEK_TARGET_RATE, other: OPERATING_WEEK_OTHER_RATE }),
    samples: fmt(TEXT.samples, { target: OPERATING_WEEK_TARGET_MIN_ORDERS, other: OPERATING_WEEK_OTHER_MIN_ORDERS }),
  };
  if (week === undefined) return { ...rules, week: null };

  const supportDay = operatingWeekSupportEditDay(state);
  const editable = supportDay === null ? null : operatingWeekFocus(state, supportDay);
  const active = activeWeekSupport(state);
  const stationPlan = supportDay === null ? null : operatingWeekSupportPlan(state, supportDay);
  const stationOptions = editable === null ? [] : state.stations.flatMap(({ id, removed }) => {
    const station = state.campaign?.stations[id];
    if (removed || station === undefined) return [];
    const district = mapForCity(state.config.city).roofs[station.roof]?.district;
    const fleet = operatingWeekDonorDrones(state, id, editable.district).length;
    if (district === undefined || fleet === 0) return [];
    return [{ id, fleet, name: fmt(TEXT.station, { station: stationNumeral(id + 1), district: districtName(district as DistrictIndex), fleet }) }];
  });
  const previousPlan = week.support.slice().reverse().find(({ day: plannedDay, station }) =>
    supportDay !== null && plannedDay < supportDay && stationOptions.some(({ id }) => id === station));

  const mealDay = operatingWeekMealEditDay(state);
  const meal = state.campaign?.business.lines[GROUP_MEAL_LINE];
  const mealShop = meal?.phase === 'active' && meal.shop !== null ? SHOPS[meal.shop]?.name : undefined;
  const mealPlan = mealDay === null || mealShop === undefined ? null : { day: mealDay, shop: mealShop, mode: operatingWeekMealPlan(state, mealDay) };

  const roster = Array.from({ length: OPERATING_WEEK_DAYS }, (_, index) => {
    const shiftDay = week.startDay + index;
    return { index, focus: operatingWeekFocus(state, shiftDay), result: week.days.find(({ day: resultDay }) => resultDay === shiftDay) };
  });
  const done = week.days.length;
  const met = week.days.filter((row) => row.met).length;
  const left = Math.max(0, OPERATING_WEEK_REQUIRED_DAYS - met);
  const complete = done >= OPERATING_WEEK_DAYS;
  return {
    ...rules,
    week: {
      number: week.number, start: week.startDay, waiting: day < week.startDay, done, met, left, complete, roster,
      support: { editable, active, stationPlan, stationOptions, previousPlan },
      meal: { plan: mealPlan, signed: mealShop !== undefined, editable: mealDay !== null },
    },
  };
}

export type OperatingWeekView = NonNullable<ReturnType<typeof operatingWeekView>>;

export const weekMealTime = {
  first: clockText(OPERATING_WEEK_MEAL_FIRST_TICK),
  second: clockText(OPERATING_WEEK_MEAL_SECOND_TICK),
};
