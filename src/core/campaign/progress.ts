import { DEMO } from '../../content/edition.ts';
import { FORECAST_V1 } from '../../content/forecast_v1.ts';
import { EAST_STATION_MAP, MAP_V1 } from '../../content/map_v1.ts';
import { mapForCity } from '../cities.ts';
import { hasPadStations } from './landing-pads.ts';
import type { CityId } from '../../content/cities_v1.ts';
import type { CampaignState, DayRecord, Milestone, MilestoneReward, ServiceProgress, SimState } from '../types.ts';
import { DISTRICT_CAMPUS, DISTRICT_OFFICE, DISTRICT_OLD } from '../world.ts';

export const SERVICE_TARGETS = [300, 1000, 2500, 5000] as const;
export const MILESTONE_IDS = [
  ...SERVICE_TARGETS.map((target) => `onTime-${target}`),
  ...EAST_STATION_MAP.districts.flatMap((_, district) => [`district-${district}-3`, `district-${district}-4`]),
  'business-0', 'business-1', 'business-2', 'day-95',
];
export const MILESTONE_REWARDS = ['businessSlot', 'padSlot', 'forecastSlot', 'tierGroup', 'tierTea', 'tierNight', 'halfPrice'] as const;
export const REWARD_LIMITS = { businessSlots: 1, padSlots: 2, forecastSlots: 8, discounts: MILESTONE_IDS.length };
const PERMANENT_REWARDS = MILESTONE_REWARDS.slice(0, -1);
const TIER_REWARDS: readonly MilestoneReward[] = ['tierGroup', 'tierTea', 'tierNight'];
/** 只对合约业务有用的奖励。试玩版没有合约业务，选项里跳过它们。 */
const BUSINESS_REWARDS: readonly MilestoneReward[] = ['businessSlot', ...TIER_REWARDS];
const OPENING_ROOF = MAP_V1.roofs.findIndex((roof) => roof.opening);

export function emptyServiceProgress(): ServiceProgress {
  return {
    onTime: 0,
    milestones: [],
    rewards: { businessSlots: 0, padSlots: 0, forecastSlots: 0, businessTiers: [0, 0, 0], discounts: 0 },
  };
}

function earn(progress: ServiceProgress, id: string, step: number, roof: number): void {
  if (!progress.milestones.some((milestone) => milestone.id === id)) {
    progress.milestones.push({ id, step, roof, reward: null });
  }
}

export function addOnTime(progress: ServiceProgress, amount: number, step: number, roof = OPENING_ROOF): void {
  const previous = progress.onTime;
  progress.onTime += amount;
  for (const target of SERVICE_TARGETS) {
    if (previous < target && target <= progress.onTime) earn(progress, `onTime-${target}`, step, roof);
  }
}

export function districtRoof(campaign: Pick<CampaignState, 'roofStation'>, district: number, city?: CityId): number {
  const { roofs } = mapForCity(city);
  const roof = roofs.findIndex((item, index) => item.district === district && (campaign.roofStation[index] ?? -1) >= 0);
  return roof < 0 ? roofs.findIndex((item) => item.district === district) : roof;
}

type MilestoneDay = Pick<DayRecord, 'resolved' | 'onTime' | 'step'> & { districts: Pick<DayRecord['districts'][number], 'district' | 'star'>[] };

export function recordServiceDay(campaign: Pick<CampaignState, 'progress' | 'roofStation'>, day: MilestoneDay, city?: CityId): void {
  const { progress } = campaign;
  if (day.resolved > 0 && day.onTime * 100 >= day.resolved * 95) earn(progress, 'day-95', day.step, OPENING_ROOF);
  for (const line of day.districts) {
    const roof = districtRoof(campaign, line.district, city);
    for (const star of [3, 4]) {
      if (line.star >= star) earn(progress, `district-${line.district}-${star}`, day.step, roof);
    }
  }
}

export function recordBusinessTier(campaign: Pick<CampaignState, 'progress' | 'roofStation' | 'districts'>, line: number, tier: number, step: number, city?: CityId): void {
  if (tier < 3) return;
  const office = campaign.districts[DISTRICT_OFFICE]?.open === true ? DISTRICT_OFFICE : DISTRICT_OLD;
  const district = line === 2 && campaign.districts[DISTRICT_CAMPUS]?.open === true ? DISTRICT_CAMPUS : office;
  earn(campaign.progress, `business-${line}`, step, districtRoof(campaign, district, city));
}

export function forecastChargeLimit(state: SimState): number {
  return FORECAST_V1.maxCharges + (state.campaign?.progress.rewards.forecastSlots ?? 0);
}

function rewardAvailable(progress: ServiceProgress, reward: MilestoneReward, stations: number): boolean {
  if (DEMO && BUSINESS_REWARDS.includes(reward)) return false;
  const { rewards } = progress;
  if (reward === 'businessSlot') return rewards.businessSlots < REWARD_LIMITS.businessSlots;
  // 常规站不到两座时起降点本来就建不了，这个奖励用不上
  if (reward === 'padSlot') return hasPadStations(stations) && rewards.padSlots < REWARD_LIMITS.padSlots;
  if (reward === 'forecastSlot') return rewards.forecastSlots < REWARD_LIMITS.forecastSlots;
  if (reward === 'halfPrice') return rewards.discounts < REWARD_LIMITS.discounts;
  return rewards.businessTiers[TIER_REWARDS.indexOf(reward)] === 0;
}

/**
 * 成就的两个奖励中有一个可长期使用，另一个是一次改装的折扣。轮到的那个用不上时，改给后面第一个能用的。
 * stations 是现在的常规站数（regularStationCount）。界面列出的选项和命令接受的选项都走这里。
 */
export function milestoneOptions(progress: ServiceProgress, id: string, stations: number): readonly MilestoneReward[] {
  const index = progress.milestones.findIndex((item) => item.id === id && item.reward === null);
  if (index < 0) return [];
  const discount: MilestoneReward[] = rewardAvailable(progress, 'halfPrice', stations) ? ['halfPrice'] : [];
  for (let offset = 0; offset < PERMANENT_REWARDS.length; offset++) {
    const reward = PERMANENT_REWARDS[(index + offset) % PERMANENT_REWARDS.length];
    if (reward !== undefined && rewardAvailable(progress, reward, stations)) return [reward, ...discount];
  }
  return discount;
}

/** 命令验证选项后发奖。对照副本沿用主局已经确认的选择。 */
export function applyServiceReward(progress: ServiceProgress, milestone: Milestone, reward: MilestoneReward): void {
  milestone.reward = reward;
  const { rewards } = progress;
  if (reward === 'businessSlot') rewards.businessSlots++;
  else if (reward === 'padSlot') rewards.padSlots++;
  else if (reward === 'forecastSlot') rewards.forecastSlots++;
  else if (reward === 'halfPrice') rewards.discounts++;
  else rewards.businessTiers[TIER_REWARDS.indexOf(reward)] = 1;
}
