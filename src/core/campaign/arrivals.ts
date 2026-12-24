// 经营模式的订单：开局的五张固定订单，以及开局结束之后每个开通的片区各自产生的随机订单。
import { BUSINESS_EXPANSION_V1 } from '../../content/business_v1.ts';
import { HARBOR_RATES } from '../../content/harbor_v1.ts';
import { WATER_MARKET_RATE } from '../../content/cities_v1.ts';
import type { CityId } from '../../content/cities_v1.ts';
import { CAMPUS_LAUNCH, DISTRICT_RATES_V1, SOUTH_MARKET_RATE, STAR_MULTIPLIER_V1 } from '../../content/districts_v1.ts';
import { EARLY_DAYS_V1 } from '../../content/early_days_v1.ts';
import { MOUNTAIN_DISTRICT_RATES, MOUNTAIN_OPENING_ORDERS } from '../../content/mountain_rules_v1.ts';
import { OPENING_ORDERS_V1 } from '../../content/opening_v1.ts';
import { activeBusinessEvent } from '../business-conditions.ts';
import {
  BIG_ORDER_SHARE,
  DAY_STEPS,
  DT,
  OrderStatus,
  PREP_MAX_SECONDS,
  PREP_MIN_SECONDS,
  STEPS_PER_SECOND,
} from '../constants.ts';
import { createEastStationRng, nextFloat, nextRange, poisson } from '../rng.ts';
import type { RngState } from '../rng.ts';
import { curveSteps } from '../systems/curve.ts';
import { addOrder, orderById, searchCumulative } from '../systems/orders.ts';
import { peakAt, peakId } from '../systems/schedule.ts';
import type { OpeningOrderV1 } from '../../content/table_types.ts';
import type { BusinessEvent, CampaignState, SimState } from '../types.ts';
import { DISTRICT_EAST_STATION, DISTRICT_OFFICE } from '../world.ts';
import { weekendMultiplier } from './city-rules.ts';
import { earlyOrderTarget, earlyPace, startEarlyDay } from './early-days.ts';
import { EAST_STATION_RATE } from './east-station.ts';
import { campusLaunchDay, currentOpeningMultiplier } from './opening.ts';
import { OPERATING_WEEK_PEAK_BOOST, operatingWeekFocus } from './operating-week.ts';

/** 各片区一天里每一步的相对来单率，由内容表的控制点算出。 */
const ORIGINAL_DISTRICT_RATES = [...DISTRICT_RATES_V1, SOUTH_MARKET_RATE, EAST_STATION_RATE];
const DISTRICT_CURVES = ORIGINAL_DISTRICT_RATES.map((d) => curveSteps(d.curveSeconds, d.curveRate));
const HARBOR_CURVES = HARBOR_RATES.map(d => curveSteps(d.curveSeconds, d.curveRate));
const WATER_MARKET_CURVE = curveSteps(WATER_MARKET_RATE.curveSeconds, WATER_MARKET_RATE.curveRate);
const MOUNTAIN_CURVES = MOUNTAIN_DISTRICT_RATES.map((d) => curveSteps(d.curveSeconds, d.curveRate));

/** 这座城的开局订单：山城用自己的，原城和水乡共用 OPENING_ORDERS_V1。 */
export function openingOrdersOf(city?: CityId): readonly OpeningOrderV1[] {
  return city === 'mountain' ? MOUNTAIN_OPENING_ORDERS : OPENING_ORDERS_V1;
}

/**
 * 一个片区在某一步的来单率（每步的期望来单数）：基础来单率 / 60 × 曲线 × 星级倍数 × 开业期倍数 × 每步秒数。
 * 开业期倍数见 opening.ts，不在开业期里是 1，缺省也是 1。山城再乘周末倍数，day 是游戏日（从 0 数起），不给时按平日算。
 */
export function districtLambda(district: number, tickOfDay: number, star: number, opening = 1, city?: CityId, day?: number): number {
  if (city === 'harbor') {
    const factor = STAR_MULTIPLIER_V1[Math.min(Math.max(star, 1), STAR_MULTIPLIER_V1.length) - 1]!;
    return (HARBOR_RATES[district]!.baseRate / 60) * HARBOR_CURVES[district]![tickOfDay]! * factor * opening * DT;
  }
  if (city === 'mountain') {
    const multiplier = STAR_MULTIPLIER_V1[Math.min(Math.max(star, 1), STAR_MULTIPLIER_V1.length) - 1] as number;
    const curve = MOUNTAIN_CURVES[district]?.[tickOfDay] as number;
    const weekend = day === undefined ? 1 : weekendMultiplier(city, district, day);
    return (((MOUNTAIN_DISTRICT_RATES[district] as { baseRate: number }).baseRate / 60) * curve * multiplier * opening * weekend) * DT;
  }
  const market = city === 'waterTown' && district === DISTRICT_OFFICE;
  const rate = (market ? WATER_MARKET_RATE : ORIGINAL_DISTRICT_RATES[district]!).baseRate;
  const curve = (market ? WATER_MARKET_CURVE : DISTRICT_CURVES[district])?.[tickOfDay] as number;
  const multiplier = STAR_MULTIPLIER_V1[Math.min(Math.max(star, 1), STAR_MULTIPLIER_V1.length) - 1] as number;
  return ((rate / 60) * curve * multiplier * opening) * DT;
}

/**
 * 把写字楼的普通订单分成早、中、晚三批。曲线按一天循环平移，
 * 星级相同时全天的期望订单量不变。第六、七天逐步把早晚两批移回原时段。
 */
export function staggerOfficeOrders(tick: number, star: number, opening: number, day: number): number {
  const offset = CAMPUS_LAUNCH.officeShiftSeconds * STEPS_PER_SECOND;
  const side = Math.min(1, (CAMPUS_LAUNCH.days - day + 1) / CAMPUS_LAUNCH.taperDays) / 3;
  const rate = (t: number) => districtLambda(DISTRICT_OFFICE, t, star, opening);
  return (1 - 2 * side) * rate(tick) + side *
    (rate((tick + offset) % DAY_STEPS) + rate((tick + DAY_STEPS - offset) % DAY_STEPS));
}

/** 试营业期间写字楼多向附近的店订餐。只调整这次抽取，不改存档里的店铺权重，也不多抽随机数。 */
function officeWeights(state: SimState, cumulative: readonly number[]): number[] {
  let total = 0;
  return cumulative.map((sum, i) => {
    const weight = sum - (cumulative[i - 1] ?? 0);
    total += weight * (state.world.merchants[i]!.district === DISTRICT_OFFICE ? CAMPUS_LAUNCH.officeLocalWeight : 1);
    return total;
  });
}

/** 五张开局订单都已出现，并且都有了结果（送达或退单）。 */
function openingResolved(state: SimState, campaign: CampaignState): boolean {
  const { orders } = campaign.opening;
  if (orders.length < openingOrdersOf(state.config.city).length) return false;
  return orders.every((id) => {
    if (id < state.orderBase) return true;
    const status = orderById(state, id)?.status;
    return status === OrderStatus.Delivered || status === OrderStatus.Cancelled;
  });
}

// 午市和晚市，靠岸的店先向岛上送餐，随后堤岸住户更常向同一座岛点餐。
// 只重分已开店铺的权重，保留原来的距离、热度和每单的随机数消耗。
function harborWeights(state: SimState, district: number, cumulative: readonly number[]) {
  const second = (state.step % DAY_STEPS) / STEPS_PER_SECOND;
  const island = second >= 60 && second < 145 ? 1 : second >= 215 && second < 305 ? 2 : 0;
  if (!island) return cumulative;
  if (district === 0 && second < (island === 1 ? 95 : 250)) return cumulative;
  const source = district === 0 ? island : 0;
  let total = 0;
  return cumulative.map((sum, i) => {
    const weight = sum - (cumulative[i - 1] ?? 0);
    const shop = state.world.merchants[i]!;
    // 岛上两处码头各自接内港一侧的单，少让午晚两拨无人机从另一座岛横穿海湾。
    const farIsland = district !== 0 && shop.district !== 0 && shop.district !== district;
    const sameBank = (shop.x < state.world.width / 2) === (district === 1);
    const weightAtPier = district === 0 ? 9 : district !== island ? 1 : sameBank ? 2.2 : 0.6;
    total += weight * (farIsland ? 0.25 : shop.district === source ? weightAtPier : 1);
    return total;
  });
}

/** 在开通的片区里抽一张随机订单：楼在片区里等概率，店在全部已开张的店里按权重抽。 */
function generateOrder(state: SimState, campaign: CampaignState, district: number, event: BusinessEvent | null, rng: RngState, localOffice: boolean): void {
  const uBuilding = nextFloat(rng);
  const uMerchant = nextFloat(rng);
  const prepSeconds = nextRange(rng, PREP_MIN_SECONDS, PREP_MAX_SECONDS);
  const uPortion = nextFloat(rng);
  const candidates = state.world.buildingsByDistrict[district] as number[];
  const building = candidates[Math.min(Math.floor(uBuilding * candidates.length), candidates.length - 1)] as number;
  const weights = campaign.cumWeights[building]!;
  const cum = localOffice ? officeWeights(state, weights)
    : state.config.city === 'harbor' ? harborWeights(state, district, weights) : weights;
  const merchant = searchCumulative(cum, uMerchant * (cum[cum.length - 1] as number));
  const spec = {
    merchant,
    building,
    portion: uPortion < BIG_ORDER_SHARE ? 2 as const : 1 as const,
    prepSteps: Math.round(prepSeconds * STEPS_PER_SECOND),
    amountMultiplier: event?.kind === 'rain' ? BUSINESS_EXPANSION_V1.rainPrice : 1,
  };
  addOrder(state, spec);
  if (event?.kind === 'festival' && event.shop === merchant) {
    for (let i = 0; i < BUSINESS_EXPANSION_V1.festivalExtraOrders; i++) {
      const prep = nextRange(district === DISTRICT_EAST_STATION ? rng : state.rng.business, PREP_MIN_SECONDS, PREP_MAX_SECONDS);
      addOrder(state, { ...spec, prepSteps: Math.round(prep * STEPS_PER_SECOND) });
    }
  }
}

/**
 * 经营模式的产生订单阶段。
 * 开局时只有内容表里写定的五张订单，按各自的步出现，不产生随机订单，自动派单关着。
 * 五张都有了结果之后，自动派单打开，同时开始产生随机订单：每个开通的片区按片区编号的顺序，
 * 各抽一个泊松数，来单率由 districtLambda 给出，新开通的片区在开业期里来单打折。只用订单随机数流。
 * 带 campaign.earlyDays 的局，前几天老街的随机订单还有下限（见 early-days.ts）。
 */
export function campaignArrivals(state: SimState): void {
  const campaign = state.campaign;
  if (campaign === null) return;
  const { config, step } = state;
  if (config.orderEndStep !== null && step >= config.orderEndStep) return;
  const day = Math.floor(step / DAY_STEPS);
  while (campaign.income.length <= day) campaign.income.push(0);

  const opening = campaign.opening;
  const openingOrders = openingOrdersOf(config.city);
  while (opening.orders.length < openingOrders.length && (openingOrders[opening.orders.length] as { step: number }).step <= step) {
    const o = openingOrders[opening.orders.length] as OpeningOrderV1;
    const order = addOrder(state, { merchant: o.merchant, building: o.building, portion: o.portion, prepSteps: o.prepSteps });
    opening.orders.push(order.id);
  }
  let resolvedNow = false;
  if (!opening.done) {
    if (!openingResolved(state, campaign)) return;
    opening.done = true;
    resolvedNow = true;
  }

  const tickOfDay = step % DAY_STEPS;
  // 开局前几天的来单计数（见 early-days.ts）：换天时清零并定下当天下限。第一天从开局订单都有结果这一步起计数
  const early = campaign.earlyDays;
  if (early !== undefined) {
    if (early.day !== day) startEarlyDay(campaign, early, day);
    if (resolvedNow && day === 0) early.from = earlyPace(day, tickOfDay);
  }
  const event = activeBusinessEvent(state);
  const weather = event?.kind === 'rain' ? BUSINESS_EXPANSION_V1.rainOrders : 1;
  const launch = campusLaunchDay(state);
  const focus = operatingWeekFocus(state, day);
  const boostedDistrict = focus !== null && peakAt(step) === peakId(focus.peak) ? focus.district : -1;
  campaign.districts.forEach((district, k) => {
    if (!district.open) return;
    const scale = currentOpeningMultiplier(state, k);
    const localOffice = launch !== null && k === DISTRICT_OFFICE;
    const demand = localOffice ? staggerOfficeOrders(tickOfDay, district.star, scale, launch)
      : districtLambda(k, tickOfDay, district.star, scale, config.city, day);
    const rng = k === DISTRICT_EAST_STATION ? (state.rng.eastStation ??= createEastStationRng(config.seed)) : state.rng.orders;
    const n = poisson(rng, weather * demand * (k === boostedDistrict ? OPERATING_WEEK_PEAK_BOOST : 1));
    const count = state.orders.length;
    for (let i = 0; i < n; i++) generateOrder(state, campaign, k, event, rng, localOffice);
    // 开局前几天只管老街：自然来单之后记数，到核对的步并且少于进度应有的单数时补一单，用同一条订单随机数流
    if (k === 0 && early !== undefined) {
      if (tickOfDay % EARLY_DAYS_V1.checkSteps === 0 && early.orders + (state.orders.length - count) < earlyOrderTarget(early, tickOfDay)) {
        generateOrder(state, campaign, k, event, rng, localOffice);
      }
      early.orders += state.orders.length - count;
    }
  });
}
