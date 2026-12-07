import { orderPromiseSteps } from '../business-conditions.ts';
import { isOriginalCity } from '../cities.ts';
import { DAY_STEPS, PREP_MAX_SECONDS, PREP_MIN_SECONDS, PROMISE_STEPS, STEPS_PER_SECOND } from '../constants.ts';
import { createRng, nextInt, nextRange } from '../rng.ts';
import { addOrder, orderById } from '../systems/orders.ts';
import { dayOf } from '../systems/schedule.ts';
import type { SimState } from '../types.ts';
import { DISTRICT_SOUTH_MARKET } from '../world.ts';
import { resultStep } from './rating.ts';

export const SOUTH_MARKET_FAIR = {
  ticks: { early: 1550, late: 1750 },
  count: 6,
  required: 5,
  reward: 80,
  cooldown: 3,
  waveSize: 2,
  waveEvery: 30,
} as const;

const FINAL_WAVE_OFFSET = ((SOUTH_MARKET_FAIR.count / SOUTH_MARKET_FAIR.waveSize) - 1) * SOUTH_MARKET_FAIR.waveEvery;

/** 何时最早能再次出餐。没有开通南岸，或者已有活动待结算时为 null。 */
export function southMarketFairNextDay(state: SimState): number | null {
  const campaign = state.campaign;
  if (campaign?.ending == null || !isOriginalCity(state.config.city) || campaign.districts[DISTRICT_SOUTH_MARKET]?.open !== true) return null;
  const previous = campaign.southMarketFair;
  if (previous?.result === null) return null;
  let day = Math.max(dayOf(state.step) + 1, previous === undefined ? 0 : previous.day + SOUTH_MARKET_FAIR.cooldown);
  if (campaign.districtActivity?.day === day) day += 1;
  const lastStep = day * DAY_STEPS + SOUTH_MARKET_FAIR.ticks.late + FINAL_WAVE_OFFSET;
  return state.config.orderEndStep !== null && lastStep >= state.config.orderEndStep ? null : day;
}

function fairSeed(state: SimState, day: number): number {
  return state.config.seed ^ Math.imul(day + 1, 184687);
}

/** 当天可约次日。同一日的两个时间段由同一家南岸店出餐。 */
export function southMarketFairOffer(state: SimState): { day: number; shop: number } | null {
  const day = southMarketFairNextDay(state);
  if (day !== dayOf(state.step) + 1) return null;
  const stalls = state.world.merchants.flatMap((merchant, index) => merchant.district === DISTRICT_SOUTH_MARKET ? [index] : []).slice(0, 2);
  if (stalls.length === 0 || (state.world.buildingsByDistrict[DISTRICT_SOUTH_MARKET]?.length ?? 0) === 0) return null;
  const shop = stalls[nextInt(createRng(fairSeed(state, day)), stalls.length)]!;
  return state.campaign?.shopOpen[shop] === true ? { day, shop } : null;
}

/** 分三批送往南岸住户。用活动自己的随机源预定目的地和出餐时间，普通订单流不受影响。 */
export function southMarketFairArrivals(state: SimState): void {
  const fair = state.campaign?.southMarketFair;
  if (fair === undefined || fair.result !== null || fair.day !== dayOf(state.step)) return;
  const { count, ticks, waveEvery, waveSize } = SOUTH_MARKET_FAIR;
  const offset = state.step % DAY_STEPS - ticks[fair.slot];
  if (offset < 0 || offset > FINAL_WAVE_OFFSET || offset % waveEvery !== 0) return;
  const first = offset / waveEvery * waveSize;
  if (fair.orderIds.length !== first) return;
  const targets = state.world.buildingsByDistrict[DISTRICT_SOUTH_MARKET];
  if (targets === undefined || targets.length === 0) return;
  const seed = fairSeed(state, fair.day);
  const startingTarget = nextInt(createRng(seed ^ 110527), targets.length);
  for (let i = first; i < Math.min(first + waveSize, count); i++) {
    const rng = createRng(seed ^ Math.imul(i + 1, 525391));
    const prepSteps = Math.round(nextRange(rng, PREP_MIN_SECONDS, PREP_MAX_SECONDS) * STEPS_PER_SECOND);
    const building = targets[(startingTarget + i) % targets.length]!;
    const order = addOrder(state, { merchant: fair.shop, building, prepSteps, portion: 1 });
    order.southMarketFair = true;
    fair.orderIds.push(order.id);
  }
}

/** 最后一份的承诺时间过后即可公布结果。迟到的配送仍按日常规则计入收入。 */
export function settleSouthMarketFair(state: SimState): void {
  const campaign = state.campaign;
  const fair = campaign?.southMarketFair;
  if (campaign === null || fair === undefined || fair.result !== null || fair.orderIds.length !== SOUTH_MARKET_FAIR.count) return;
  const { ticks, required, reward, count } = SOUTH_MARKET_FAIR;
  const deadline = fair.day * DAY_STEPS + ticks[fair.slot] + FINAL_WAVE_OFFSET + PROMISE_STEPS;
  let resolved = 0;
  let onTime = 0;
  for (const id of fair.orderIds) {
    const order = orderById(state, id);
    if (order?.southMarketFair !== true || resultStep(order) < 0) continue;
    resolved += 1;
    if (order.tDeliver >= 0 && order.tDeliver - order.tOrder <= orderPromiseSteps(order)) onTime += 1;
  }
  if (resolved < count && state.step <= deadline) return;
  const bonus = onTime >= required ? reward : 0;
  fair.result = { onTime, total: count, bonus };
  if (bonus > 0) {
    campaign.money += bonus;
    while (campaign.income.length <= fair.day) campaign.income.push(0);
    campaign.income[fair.day] = campaign.income[fair.day]! + bonus;
  }
}
