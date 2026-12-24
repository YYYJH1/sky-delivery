// 新片区的开业期：片区开通的那一天和之后的几天，来单打折。每一天的倍数在内容表 districts_v1.ts 的 opening 里。
// 带 campaign.earlyDays 的局（原城新开的经营档），写字楼区改用 early_days_v1.ts 的 officeOpening，头几天加得慢一些。
// 每次日结都给已开通的片区写一行，第一行所在的游戏日就是开通那天。开业回顾结束后仍可据此判断。
// 开通当天还没有日结，这时开通的那天就是今天。老街开局就开通，也没有开业期。
import type { CityId } from '../../content/cities_v1.ts';
import { CAMPUS_LAUNCH, DISTRICT_RATES_V1, SOUTH_MARKET_RATE } from '../../content/districts_v1.ts';
import { EARLY_DAYS_V1 } from '../../content/early_days_v1.ts';
import { LANDING_PADS_V1 } from '../../content/landing_pads_v1.ts';
import { MOUNTAIN_DISTRICT_RATES } from '../../content/mountain_rules_v1.ts';
import { HARBOR_RATES } from '../../content/harbor_v1.ts';
import { isOriginalCity } from '../cities.ts';
import { dayOf } from '../systems/schedule.ts';
import type { SimState } from '../types.ts';
import { DISTRICT_CAMPUS, DISTRICT_EAST_STATION, DISTRICT_OFFICE, DISTRICT_SOUTH_MARKET } from '../world.ts';
import { campusFleet } from './delivery-review.ts';
import { EAST_STATION_RATE } from './east-station.ts';

/** 一个片区现在处在开业期的第几天，以及这一天的来单倍数。 */
export interface OpeningPhase {
  day: number; // 开业第几天，从 1 数起，1 是开通的那一天
  multiplier: number; // 这一天的来单倍数
}

/** 原城写字楼区仍在筹备时，返回可开通的游戏日，从 0 数起。水乡和山城没有筹备期。 */
export function officePreparationUntilDay(state: SimState): number | null {
  const campaign = state.campaign;
  if (campaign === null || !isOriginalCity(state.config.city) || campaign.districts[DISTRICT_OFFICE]?.open !== false) return null;
  const revealedAt = campaign.unlocks.showOffice;
  // 第 0 步已显示的片区是预设局面。正常经营的亮区来自日结。
  if (revealedAt <= 0) return null;
  const openingDay = dayOf(revealedAt) + 1;
  return dayOf(state.step) < openingDay ? openingDay : null;
}

/** 开业期第 day 天（从 1 数起）的来单倍数，按片区表算。没有开业期的片区和开业期之后的天数都是 1。 */
export function openingMultiplier(district: number, day: number, city?: CityId): number {
  return openingTable(district, city)[day - 1] ?? 1;
}

function openingTable(district: number, city?: CityId): readonly number[] {
  if (city === 'harbor') return HARBOR_RATES[district]?.opening ?? [];
  if (city === 'mountain') return MOUNTAIN_DISTRICT_RATES[district]?.opening ?? [];
  if (district === DISTRICT_EAST_STATION) return EAST_STATION_RATE.opening;
  return district === DISTRICT_SOUTH_MARKET ? SOUTH_MARKET_RATE.opening : DISTRICT_RATES_V1[district]?.opening ?? [];
}

/** 这一局里某个片区开业期每一天的倍数。 */
function openingTableOf(state: SimState, district: number): readonly number[] {
  if (district === DISTRICT_OFFICE && state.campaign?.earlyDays !== undefined) return EARLY_DAYS_V1.officeOpening;
  return openingTable(district, state.config.city);
}

/**
 * 片区开通的那一个游戏日（从 0 数起）。没有这个片区或还没开通为 null。
 * 日结记录里有这个片区的第一条记录所在的日子就是开通那天。片区一旦开通就不会关，所以有这个片区的记录在日结记录里是连续的一段，
 * 用二分法找第一条。还没有任何一次日结写到它时，它是今天开通的。
 */
export function districtOpenDay(state: SimState, district: number): number | null {
  const campaign = state.campaign;
  const info = campaign?.districts[district];
  if (campaign === null || info === undefined || !info.open) return null;
  const days = campaign.days;
  const has = (i: number): boolean => (days[i]?.districts ?? []).some((line) => line.district === district);
  let lo = 0;
  let hi = days.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (has(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo < days.length ? lo : dayOf(state.step);
}

/** 开通当天算第 1 天。旧档也能由日结推回开业日，过了首周就不再调整。 */
export function campusLaunchDay(state: SimState): number | null {
  const opened = districtOpenDay(state, DISTRICT_CAMPUS);
  if (opened === null) return null;
  const day = dayOf(state.step) - opened + 1;
  return inCampusLaunch(state, day) ? day : null;
}

function inCampusLaunch(state: SimState, day: number): boolean {
  // 开局就已达成结局的预设城市没有开业过程，第一份日结只是已有经营的记录。
  return isOriginalCity(state.config.city) && state.campaign?.ending?.step !== 0 && day <= CAMPUS_LAUNCH.days;
}

/**
 * 某个片区现在的开业期。没有开通、没有开业期（老街）或开业期已经过去时为 null。
 * 开业期的天数按游戏日算：开通的那天是第 1 天，不管它是从几点开始的。
 */
export function openingPhase(state: SimState, district: number): OpeningPhase | null {
  const table = openingTableOf(state, district);
  if (table.length === 0) return null;
  const openDay = districtOpenDay(state, district);
  if (openDay === null) return null;
  const day = dayOf(state.step) - openDay + 1;
  const multiplier = table[day - 1];
  if (multiplier !== undefined) return { day, multiplier };
  // 大学城头两天照常开业。第三天起，由当地机队逐架接手第二天至满额之间的增量。
  if (district === DISTRICT_CAMPUS && inCampusLaunch(state, day)) {
    const count = campusFleet(state);
    const target = LANDING_PADS_V1.bayLimit;
    const base = table[table.length - 1]!;
    if (count < target) return { day, multiplier: base + (1 - base) * (count / target) };
  }
  return null;
}

/** 某个片区现在的开业期倍数，不在开业期里是 1。产生订单时用它。 */
export function currentOpeningMultiplier(state: SimState, district: number): number {
  return openingPhase(state, district)?.multiplier ?? 1;
}
