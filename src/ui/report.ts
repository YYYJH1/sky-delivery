import { STR, districtName, fmt } from '../content/strings.zh.ts';
import type { DistrictIndex } from '../content/strings.zh.ts';
import type { CampaignState, DayRecord } from '../core/index.ts';
import type { CityId } from '../content/cities_v1.ts';

const TEXT = STR.report;
const WEEK = 7;

function totals(days: readonly DayRecord[]) {
  let onTime = 0;
  let total = 0;
  let income = 0;
  for (const day of days) {
    onTime += day.onTime;
    total += day.resolved;
    income += day.income;
  }
  return { onTime, total, income: Math.floor(income) };
}

export function reportView(campaign: CampaignState, city?: CityId) {
  const byDay = new Map<number, Set<number>>();
  const doubleRush = new Map<number, number>();
  for (const peak of campaign.peaks) for (const row of peak.districts) if (row.met === true) {
    const key = peak.day;
    const weekly = byDay.get(key) ?? new Set<number>();
    const composite = row.district * 2;
    weekly.add(composite + Number(peak.peak === 'evening'));
    byDay.set(key, weekly);
    if (weekly.has(composite) && weekly.has(composite + 1) && !doubleRush.has(row.district)) doubleRush.set(row.district, key + 1);
  }
  const completed = campaign.days.length - campaign.days.length % WEEK;
  const current = totals(campaign.days.slice(Math.max(0, completed - WEEK), completed));
  const previous = totals(campaign.days.slice(Math.max(0, completed - 2 * WEEK), Math.max(0, completed - WEEK)));
  const difference = current.total === 0 || previous.total === 0 ? null
    : Math.round(1000 * (current.onTime / current.total - previous.onTime / previous.total)) / 10;
  return {
    period: completed === 0 ? null : fmt(TEXT.interval, { from: completed - WEEK + 1, lastDay: completed }),
    totals: fmt(TEXT.totals, current),
    change: difference === null ? null : fmt(TEXT.margin, { delta: difference > 0 ? fmt(TEXT.increase, { delta: difference }) : String(difference) }),
    achievements: campaign.districts.flatMap((district, id) => {
      if (!district.open) return [];
      const name = districtName(id as DistrictIndex, city);
      const five = campaign.days.find((day) => day.districts.some((line) => line.district === id && line.star >= 5));
      const stable = campaign.days.find((day) => day.districts.some((line) => line.district === id && line.n >= 40 && line.onTime * 10 >= line.n * 9));
      return [{ name, lines: [
        { text: TEXT.fiveStars, day: five === undefined ? undefined : five.day + 1 },
        { text: TEXT.stable, day: stable === undefined ? undefined : stable.day + 1 },
        { text: TEXT.bothRushes, day: doubleRush.get(id) },
      ] }];
    }),
  };
}
export type ReportView = ReturnType<typeof reportView>;
