import {
  DISTRICT_ACTIVITIES, DISTRICT_CAMPUS, DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET,
  FESTIVAL_MARKET, OPERATING_WEEK_DAYS, SOUTH_MARKET_FAIR, WEEKEND_MARKET, dayOf,
  districtActivityDonors, districtActivityOffer, festivalMarketOffer, graduationOffer,
  operatingWeekAvailable, southMarketFairOffer, weekendMarketOffer,
} from '../core/index.ts';
import type { DistrictActivityDistrict, OperatingWeek, SimState } from '../core/index.ts';

type DistrictMode = 'singleShop' | 'compact' | 'gradWest' | 'gradTogether' | 'shared' | 'trainShared' | 'trainStaged';
type SouthMode = 'ordinary' | 'weekend' | 'festival';

/** tick 是首批出餐时刻，count 是整场单量。 */
export type WeekActivityChoice = { tick: number; count: number } & (
  | { district: DistrictActivityDistrict; mode: DistrictMode }
  | { district: typeof DISTRICT_SOUTH_MARKET; mode: SouthMode }
);

function districtMode(state: SimState, district: DistrictActivityDistrict): DistrictMode {
  if (district === DISTRICT_CAMPUS) {
    const graduation = graduationOffer(state);
    if (!graduation) return 'shared';
    return graduation.split ? 'gradWest' : 'gradTogether';
  }
  if (district === DISTRICT_EAST_STATION) {
    // 留一架在站前时，至少还有一架能接日常单。
    const spare = districtActivityDonors(state, district).some(({ drones }) => drones.length >= 2);
    return spare ? 'trainStaged' : 'trainShared';
  }
  return district === 0 ? 'singleShop' : 'compact';
}

function southChoice(mode: SouthMode): WeekActivityChoice {
  const { ticks, count } = { ordinary: SOUTH_MARKET_FAIR, weekend: WEEKEND_MARKET, festival: FESTIVAL_MARKET }[mode];
  return { district: DISTRICT_SOUTH_MARKET, mode, tick: ticks.early, count };
}

/** 在本周参与片区中轮换，周末优先给只开放一天的南岸活动。预约和跳过由周报处理。 */
export function weekActivityChoice(state: SimState, week: OperatingWeek): WeekActivityChoice | null {
  const tomorrow = dayOf(state.step) + 1;
  if (!operatingWeekAvailable(state) || week.days.length >= OPERATING_WEEK_DAYS ||
      tomorrow < week.startDay || tomorrow >= week.startDay + OPERATING_WEEK_DAYS) return null;

  const districts = week.districts ?? [0, 1, 2];
  if (districts.includes(DISTRICT_SOUTH_MARKET)) {
    if (festivalMarketOffer(state)) return southChoice('festival');
    if (weekendMarketOffer(state)) return southChoice('weekend');
  }
  for (let i = 0; i < districts.length; i++) {
    const district = districts[(week.number + i) % districts.length]!;
    if (district === DISTRICT_SOUTH_MARKET) {
      if (southMarketFairOffer(state)) return southChoice('ordinary');
      continue;
    }
    const offer = districtActivityOffer(state, district);
    if (!offer) continue;
    const { tick, count } = DISTRICT_ACTIVITIES[offer.district];
    return { district: offer.district, mode: districtMode(state, offer.district), tick, count };
  }
  return null;
}
