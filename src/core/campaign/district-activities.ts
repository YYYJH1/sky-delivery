import { SHOP_DISH_KINDS_V1 } from '../../content/shop_kinds_v1.ts';
import { orderPromiseSteps } from '../business-conditions.ts';
import { DAY_STEPS, PREP_MAX_SECONDS, PREP_MIN_SECONDS, PROMISE_STEPS, STEPS_PER_SECOND } from '../constants.ts';
import { createRng, nextInt, nextRange } from '../rng.ts';
import { addOrder, orderById } from '../systems/orders.ts';
import { dayOf } from '../systems/schedule.ts';
import type { DistrictActivity, DistrictActivityCrew, DistrictActivityDistrict, SimState } from '../types.ts';
import { DISTRICT_CAMPUS, DISTRICT_OFFICE, DISTRICT_OLD } from '../world.ts';
import { resultStep } from './rating.ts';

export const DISTRICT_ACTIVITIES = {
  0: { id: 'oldBreakfast', tick: 100, count: 6, required: 5, reward: 90, modes: ['singleShop', 'twoShops'] },
  // 9:45 和 10:00 出餐，分批承诺最晚到 11:00，给 11:30 午高峰留出回站时间。
  1: { id: 'officeLunch', tick: 75, splitTick: 150, count: 8, required: 7, reward: 110, modes: ['compact', 'split'] },
  2: { id: 'campusRelay', tick: 1550, waveEvery: 30, crewLead: 40, count: 6, required: 5, reward: 100, modes: ['shared', 'dedicated'] },
} as const;

export function districtActivityWaves({ district, mode }: Pick<DistrictActivity, 'district' | 'mode'>): { tick: number; count: number }[] {
  if (district === DISTRICT_OFFICE && mode === 'split') {
    const { tick, splitTick, count } = DISTRICT_ACTIVITIES[1];
    const half = count / 2;
    return [{ tick, count: half }, { tick: splitTick, count: half }];
  }
  if (district === DISTRICT_CAMPUS) {
    const { tick, waveEvery, count } = DISTRICT_ACTIVITIES[2];
    return [0, 1, 2].map((i) => ({ tick: tick + i * waveEvery, count: count / 3 }));
  }
  const { tick, count } = DISTRICT_ACTIVITIES[district];
  return [{ tick, count }];
}

function activityEndTick(activity: Pick<DistrictActivity, 'district' | 'mode'>): number {
  return districtActivityWaves(activity).at(-1)!.tick + PROMISE_STEPS;
}

/** 每天全城只接一场。已经约好的南岸活动随旧存档保留，仍占原来的日期。 */
export function districtActivityOffer(state: SimState, district: number): { district: DistrictActivityDistrict; day: number; shops: number[] } | null {
  const campaign = state.campaign;
  if ((district !== DISTRICT_OLD && district !== DISTRICT_OFFICE && district !== DISTRICT_CAMPUS) ||
      campaign?.ending == null || state.config.city === 'waterTown' || campaign.districts[district]?.open !== true) return null;
  const day = dayOf(state.step) + 1;
  if (campaign.districtActivity?.result === null || campaign.districtActivity?.day === day || campaign.southMarketFair?.day === day ||
      (state.world.buildingsByDistrict[district]?.length ?? 0) === 0) return null;
  const lastTick = district === DISTRICT_OFFICE ? DISTRICT_ACTIVITIES[1].splitTick
    : district === DISTRICT_CAMPUS ? DISTRICT_ACTIVITIES[2].tick + 2 * DISTRICT_ACTIVITIES[2].waveEvery : DISTRICT_ACTIVITIES[0].tick;
  if (state.config.orderEndStep !== null && day * DAY_STEPS + lastTick >= state.config.orderEndStep) return null;

  // 锁定真实的营业店。老街的两个摊位都在开局营业，写字楼的盒饭不选咖啡铺。
  const stores = state.world.merchants.flatMap((merchant, index) => {
    if (merchant.district !== district || campaign.shopOpen[index] !== true) return [];
    if (district === DISTRICT_OFFICE && SHOP_DISH_KINDS_V1[index] !== 'riceBowl') return [];
    return [index];
  }).slice(0, district === DISTRICT_OLD ? 2 : 1);
  if (stores.length < (district === DISTRICT_OLD ? 2 : 1)) return null;
  return { district, day, shops: stores };
}

/** 每个正常营业站都可借出自己的飞机，按归属选机，不受预约时这一刻是否在飞影响。 */
export function districtActivityDonors(state: SimState): DistrictActivityCrew[] {
  return state.stations.flatMap((station) => {
    if (station.removed || state.campaign?.stations[station.id] === undefined) return [];
    const drones = state.drones.filter((drone) => !drone.removed && drone.home === station.id).map((drone) => drone.id);
    return drones.length === 0 ? [] : [{ station: station.id, drones }];
  });
}

/** 地图上的人在活动实际工作时出现，专班在首批出餐前预留一小段时间。 */
export function activeDistrictActivity(state: SimState): DistrictActivity | null {
  const activity = state.campaign?.districtActivity;
  if (activity === undefined || activity.result !== null || activity.day !== dayOf(state.step)) return null;
  const tick = state.step % DAY_STEPS;
  const lead = activity.mode === 'dedicated' ? DISTRICT_ACTIVITIES[2].crewLead : 0;
  return tick >= DISTRICT_ACTIVITIES[activity.district].tick - lead && tick <= activityEndTick(activity) ? activity : null;
}

export function activeDistrictActivityCrew(state: SimState): DistrictActivityCrew | null {
  const crew = activeDistrictActivity(state)?.crew;
  if (crew == null || state.stations[crew.station]?.removed !== false) return null;
  const drones = crew.drones.filter((id) => state.drones[id]?.removed === false && state.drones[id]?.home === crew.station);
  return drones.length === 0 ? null : { ...crew, drones };
}

/** 改时间和打包方式时，地址和出餐用时仍由活动自己的随机源决定。 */
export function districtActivityArrivals(state: SimState): void {
  const activity = state.campaign?.districtActivity;
  if (activity === undefined || activity.result !== null || activity.day !== dayOf(state.step)) return;
  const tick = state.step % DAY_STEPS;
  const rule = DISTRICT_ACTIVITIES[activity.district];
  if (tick < rule.tick || tick > activityEndTick(activity) - PROMISE_STEPS) return;
  let first = 0;
  for (const wave of districtActivityWaves(activity)) {
    if (wave.tick === tick && first === activity.orderIds.length) {
      const addresses = state.world.buildingsByDistrict[activity.district];
      if (addresses === undefined || addresses.length === 0) return;
      const seed = state.config.seed ^ Math.imul(activity.day + 1, 254311) ^ Math.imul(activity.district + 1, 676027);
      const offset = nextInt(createRng(seed), addresses.length);
      for (let i = first; i < first + wave.count; i++) {
        const rng = createRng(seed ^ Math.imul(i + 1, 225371));
        const prepSteps = Math.round(nextRange(rng, PREP_MIN_SECONDS, PREP_MAX_SECONDS) * STEPS_PER_SECOND);
        const merchant = activity.shops[activity.mode === 'twoShops' && i >= rule.count / 2 ? 1 : 0]!;
        const building = addresses[(offset + i) % addresses.length]!;
        const order = addOrder(state, { merchant, building, prepSteps, portion: 1 });
        order.districtActivity = activity.district;
        activity.orderIds.push(order.id);
      }
      return;
    }
    first += wave.count;
  }
}

export function settleDistrictActivity(state: SimState): void {
  const campaign = state.campaign;
  const activity = campaign?.districtActivity;
  if (campaign === null || activity === undefined || activity.result !== null) return;
  const { required, reward, count } = DISTRICT_ACTIVITIES[activity.district];
  if (activity.orderIds.length !== count) return;
  let onTime = 0;
  let crewOnTime = 0;
  let resolved = 0;
  for (const id of activity.orderIds) {
    const order = orderById(state, id);
    if (order?.districtActivity !== activity.district || resultStep(order) < 0) continue;
    resolved += 1;
    if (order.tDeliver < 0 || order.tDeliver - order.tOrder > orderPromiseSteps(order)) continue;
    onTime += 1;
    if (order.districtActivityCrew === true) crewOnTime += 1;
  }
  if (resolved < count && state.step <= activity.day * DAY_STEPS + activityEndTick(activity)) return;
  const bonus = onTime >= required ? reward : 0;
  activity.result = { onTime, total: count, bonus, crewOnTime };
  if (bonus > 0) {
    campaign.money += bonus;
    while (campaign.income.length <= activity.day) campaign.income.push(0);
    campaign.income[activity.day] = campaign.income[activity.day]! + bonus;
  }
}
