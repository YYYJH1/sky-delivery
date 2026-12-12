import { orderPromiseSteps } from '../business-conditions.ts';
import { isOriginalCity } from '../cities.ts';
import { DAY_STEPS, PREP_MAX_SECONDS, PREP_MIN_SECONDS, PROMISE_STEPS, STEPS_PER_SECOND } from '../constants.ts';
import { createRng, nextInt, nextRange } from '../rng.ts';
import { addOrder, orderById } from '../systems/orders.ts';
import { dayOf } from '../systems/schedule.ts';
import { OPERATING_WEEK_DAYS } from './operating-week.ts';
import type { Order, SimState, SouthMarketFair, WeekendMarketPlan } from '../types.ts';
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

export const WEEKEND_MARKET = {
  ticks: { early: SOUTH_MARKET_FAIR.ticks.early, late: 1725 },
  count: 24, required: 23, reward: 120, fee: 30, waveEvery: 50,
  homes: [44, 47],
} as const;

// 桥南烤串送往西侧，南岸饼铺在收摊前往东送。每家各出一批。
export const FESTIVAL_MARKET = {
  ...WEEKEND_MARKET,
  ticks: { early: 3000, late: 3100 },
  waveEvery: 150, waveSize: WEEKEND_MARKET.count / 2,
  shop: 30, returnShop: 28, homes: [42, 45], returnHomes: [47, 49],
} as const;

const WEEKEND_RULES = {
  festival: FESTIVAL_MARKET,
  split: { ...WEEKEND_MARKET, waveSize: WEEKEND_MARKET.count / 2 },
  concentrated: { ...WEEKEND_MARKET, waveSize: WEEKEND_MARKET.count },
};

export function southFairRules(mode?: WeekendMarketPlan['mode']) {
  return mode === undefined ? SOUTH_MARKET_FAIR : WEEKEND_RULES[mode];
}

export function weekendWaves(slot: SouthMarketFair['slot'], mode: WeekendMarketPlan['mode']) {
  const { ticks, waveEvery, waveSize } = southFairRules(mode);
  const first = { tick: ticks[slot], count: waveSize };
  return mode !== 'concentrated' ? [first, { tick: first.tick + waveEvery, count: waveSize }] : [first];
}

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

/** 只在经营周的第六天提供。普通赶集的间隔和其他片区的预约同样有效。 */
export function weekendMarketOffer(state: SimState) {
  const week = state.campaign?.operatingWeek;
  if (!week || dayOf(state.step) !== week.startDay + OPERATING_WEEK_DAYS - 2) return null;
  const offer = southMarketFairOffer(state);
  if (!offer || !WEEKEND_MARKET.homes.every(id => state.world.buildings[id]?.district === DISTRICT_SOUTH_MARKET)) return null;
  const last = offer.day * DAY_STEPS + WEEKEND_MARKET.ticks.late + WEEKEND_MARKET.waveEvery;
  return state.config.orderEndStep !== null && last >= state.config.orderEndStep ? null : offer;
}

export function festivalMarketOffer(state: SimState) {
  const offer = weekendMarketOffer(state);
  const { shop, returnShop, homes, returnHomes, ticks, waveEvery } = FESTIVAL_MARKET;
  if (!offer || ![shop, returnShop].every(id => state.world.merchants[id]?.district === DISTRICT_SOUTH_MARKET &&
      state.campaign?.shopOpen[id] === true) ||
      ![...homes, ...returnHomes].every(id => state.world.buildings[id]?.district === DISTRICT_SOUTH_MARKET)) return null;
  if (state.config.orderEndStep !== null && offer.day * DAY_STEPS + ticks.late + waveEvery >= state.config.orderEndStep) return null;
  return { day: offer.day, shop };
}

/** 派单时仍按普通备餐时间估计。有人等餐才插手，最多省去一半备餐时间。 */
export function assistMarketPickup(state: SimState, order: Order, arrival: number): void {
  const fair = state.campaign?.southMarketFair;
  const help = fair?.weekend;
  if (!help?.helper || help.assisted === undefined || !fair?.orderIds.includes(order.id) || arrival >= order.prepDone) return;
  const halfway = order.tOrder + Math.ceil((order.prepDone - order.tOrder) / 2);
  const ready = Math.max(arrival, halfway);
  if (ready < order.prepDone) {
    order.prepDone = ready;
    help.assisted++;
  }
}

/** 同一家店的同一份餐使用相同的备餐时长抽样。 */
export function southMarketFairArrivals(state: SimState): void {
  const fair = state.campaign?.southMarketFair;
  if (fair === undefined || fair.result !== null || fair.day !== dayOf(state.step)) return;
  const { ticks, count, waveEvery, waveSize } = southFairRules(fair.weekend?.mode);
  const first = fair.orderIds.length;
  const offset = state.step % DAY_STEPS - ticks[fair.slot];
  if (first >= count || offset !== first / waveSize * waveEvery) return;
  const festival = fair.weekend?.mode === 'festival';
  const back = festival && first > 0;
  const targets = festival ? (back ? FESTIVAL_MARKET.returnHomes : FESTIVAL_MARKET.homes)
    : fair.weekend ? WEEKEND_MARKET.homes : state.world.buildingsByDistrict[DISTRICT_SOUTH_MARKET];
  if (targets === undefined || targets.length === 0) return;
  const seed = fairSeed(state, fair.day);
  const startingTarget = fair.weekend ? 0 : nextInt(createRng(seed ^ 110527), targets.length);
  for (let i = first; i < Math.min(first + waveSize, count); i++) {
    const rng = createRng(seed ^ Math.imul(i + 1, 525391));
    const prep = Math.round(nextRange(rng, PREP_MIN_SECONDS, PREP_MAX_SECONDS) * STEPS_PER_SECOND);
    const prepSteps = fair.weekend?.helper && fair.weekend.assisted === undefined ? Math.ceil(prep / 2) : prep;
    const building = targets[(startingTarget + i) % targets.length]!;
    const order = addOrder(state, { merchant: back ? FESTIVAL_MARKET.returnShop : fair.shop, building, prepSteps, portion: 1 });
    if (festival) order.festivalLeg = back ? 'back' : 'out';
    order.southMarketFair = true;
    fair.orderIds.push(order.id);
  }
}

/** 最后一份的承诺时间过后即可公布结果。迟到的配送仍按日常规则计入收入。 */
export function settleSouthMarketFair(state: SimState): void {
  const campaign = state.campaign;
  const fair = campaign?.southMarketFair;
  if (campaign === null || fair === undefined || fair.result !== null) return;
  const { ticks, required, reward, count, waveEvery, waveSize } = southFairRules(fair.weekend?.mode);
  if (fair.orderIds.length !== count) return;
  const last = ticks[fair.slot] + (count / waveSize - 1) * waveEvery;
  const deadline = fair.day * DAY_STEPS + last + PROMISE_STEPS;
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
