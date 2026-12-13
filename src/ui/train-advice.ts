import {
  DISTRICT_ACTIVITIES, DISTRICT_EAST_STATION, OPERATING_WEEK_OTHER_MIN_ORDERS, OPERATING_WEEK_OTHER_RATE,
  OPERATING_WEEK_REQUIRED_DAYS, OPERATING_WEEK_TARGET_RATE, dayOf, districtActivityDonors, districtActivityRecords,
  operatingWeekFocus, operatingWeekPeakResult, operatingWeekTargetMinOrders,
} from '../core/index.ts';
import type { DeliveryCount, DistrictActivityRecord, EastTrain, SimState } from '../core/index.ts';
import type { DistrictIndex } from '../content/strings.zh.ts';
import { STR, districtName, fmt, peakName } from '../content/strings.zh.ts';

const EAST = DISTRICT_EAST_STATION;
const TEXT = STR.eastStation;

// 先顾本周的普通单。高峰还没结束、订单数不足或本周已过关时不推断。
function ordinaryShortfall(state: SimState, day: number): string | null {
  const week = state.campaign?.operatingWeek;
  if (!week || !operatingWeekFocus(state, dayOf(state.step) + 1) ||
      week.days.filter(row => row.met).length >= OPERATING_WEEK_REQUIRED_DAYS) return null;
  const row = operatingWeekPeakResult(state, day);
  if (!row || row.met) return null;
  const reason = (area: string, done: number, total: number, min: number, rate: number) => {
    const short = Math.ceil(total * rate / 100) - done;
    return total < min || short <= 0 ? null : fmt(TEXT.advicePeak, {
      day: day + 1, peak: peakName(row.peak), area, done, total, short,
    });
  };
  return reason(districtName(row.district as DistrictIndex), row.onTime, row.total,
    operatingWeekTargetMinOrders(row.district), OPERATING_WEEK_TARGET_RATE) ??
    reason(STR.operatingWeek.otherRate, row.otherOnTime, row.otherTotal, OPERATING_WEEK_OTHER_MIN_ORDERS, OPERATING_WEEK_OTHER_RATE);
}

/** 孟川看最近一次接驳及同日周目标。只建议留一架，站里还要有机可派普通单。 */
export function eastTrainAdvice(state: SimState) {
  const last = districtActivityRecords(state).findLast(record => record.district === EAST);
  const station = districtActivityDonors(state, EAST).find(donor => donor.drones.length >= 2)?.station;
  const required = DISTRICT_ACTIVITIES[EAST].required;
  const shared = (text: string) => ({ mode: 'trainShared' as const, text, station, train: undefined });
  if (!last) return shared(TEXT.adviceNew);
  const shortfall = ordinaryShortfall(state, last.day);
  if (shortfall) return shared(shortfall);
  if (last.onTime >= required) return shared(fmt(TEXT.adviceMet, { done: last.onTime }));
  if (station === undefined) return shared(TEXT.adviceBusy);
  const [a, b] = last.batches;
  // 两班都有未准时单或旧记录缺少班次时，不猜是哪一班。
  const train: EastTrain | undefined = a && b && a.onTime < a.total && b.onTime === b.total ? 'first'
    : a && b && b.onTime < b.total && a.onTime === a.total ? 'second' : undefined;
  const text = fmt(TEXT.adviceHold, { done: last.onTime, which: TEXT.departures[train ?? 'both'] });
  return { mode: 'trainStaged' as const, text, station, train };
}

/** 两段都按下单时刻统计，便于和没有留机的那一班对照。 */
export function trainOrdinaryLine(record: DistrictActivityRecord): string | null {
  const counts = record.trainOrdinary;
  if (!counts) return null;
  const part = (row: DeliveryCount) => row.total ? `${row.onTime}/${row.total}` : TEXT.noOrders;
  return fmt(TEXT.ordinary, { first: part(counts.first), second: part(counts.second) });
}
