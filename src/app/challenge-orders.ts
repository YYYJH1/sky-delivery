// 更换订单组：订单编号，以及按编号生成的订单表。
//
// 编号 0 是关卡原来的固定订单（challenge-traffic.ts），逐张不变。别的编号由关卡的种子和编号混成一个新种子，
// 再按这一关订单的做法重新生成：
//   来单随机的几关（午晚双高峰、渡口下午场、雨中晚班、团餐交接的普通订单）按每个片区每一步的泊松来单重新抽。
//   其余几关保留订单的骨架，也就是每一类订单的数量、各目标的统计时段和订单所在的片区，重新抽下单步、出餐时间，以及店和楼。
// 固定的部分不重抽：东站两班车的列车单，团餐的两批订单，广场内收货点的订单。
// 抽取只用整数随机数流和四则运算，同一个编号在任何设备上生成同样的订单。
import {
  BIG_ORDER_SHARE, BUSINESS_EXPANSION_V1, DAY_STEPS, GROUP_MEAL_LINE, PREP_MAX_SECONDS, PREP_MIN_SECONDS, STEPS_PER_SECOND,
  createRng, districtLambda, nextFloat, nextInt, nextRange, poisson,
} from '../core/index.ts';
import type { RngState, SimState } from '../core/index.ts';
import { CHALLENGE_ORDER_NUMBERS } from './challenge-order-numbers.ts';
import { TWIN_FERRIES_BATCH_ORDERS } from './challenge-traffic.ts';
import type { ChallengeArrival } from './challenge-traffic.ts';
import { PLAZA_GROUND_DROP } from './plaza-ground.ts';
import { TWIN_FERRIES_SHOPS } from './twin-ferries.ts';

/** 编号 0 就是关卡原来的订单。 */
export const ORIGINAL_ORDERS = 0;
/** 订单编号的上限，含。编号写成十进制不超过四位。 */
export const MAX_ORDER_NUMBER = 9999;
/** 候选编号的下限，含。候选编号都是四位数。 */
const CANDIDATE_FIRST = 1000;

export function isOrderNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= ORIGINAL_ORDERS && value <= MAX_ORDER_NUMBER;
}

/** 生成订单需要的关卡信息，由关卡定义给出。时间都是整个游戏里的步，订单表里的下单步相对开班。 */
export interface OrderLevel {
  readonly id: string;
  readonly seed: number;
  readonly startStep: number;
  readonly endStep: number;
  readonly goals: readonly { readonly orderSpan: { readonly start: number; readonly end: number } }[];
  /** 只列出、不计分的一项。它的时段边界也算，下单步不跨过去。 */
  readonly listed?: { readonly orderSpan: { readonly start: number; readonly end: number } };
  readonly rain?: { readonly start: number; readonly end: number };
}

/** 关卡的种子和订单编号混成一个新种子。两个整数各过一轮混合，结果是 32 位整数。 */
export function orderSeed(levelSeed: number, orders: number): number {
  let h = Math.imul(levelSeed | 0, 0x9e3779b1) ^ Math.imul((orders | 0) + 0x7f4a7c15, 0x85ebca6b);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h | 0;
}

// ---- 抽取用的小工具 ----

/** 出餐时间（步）的范围：原来的订单里最短 35 步，游戏里的出餐最长 10 秒。 */
const PREP_LOW = 35;
const PREP_HIGH = PREP_MAX_SECONDS * STEPS_PER_SECOND;
/** 出餐时间在原来的基础上最多增减这么多步。 */
const PREP_SPREAD = 15;
/** 下单步最多抖动这么多步。 */
const MAX_SPREAD = 40;

function pick<T>(rng: RngState, list: readonly T[]): T {
  return list[nextInt(rng, list.length)]!;
}

/** 从列表里不放回地抽 count 个，顺序随机。 */
function drawDistinct<T>(rng: RngState, list: readonly T[], count: number): T[] {
  const pool = [...list];
  const out: T[] = [];
  for (let i = 0; i < count; i++) out.push(pool.splice(nextInt(rng, pool.length), 1)[0]!);
  return out;
}

/** 片区里的楼按到某个点的距离从近到远排。距离相同时编号小的在前。比较平方距离，不开方。 */
function buildingsByDistance(state: SimState, district: number, x: number, y: number): number[] {
  const { buildings } = state.world;
  const dist = (b: number): number => (buildings[b]!.x - x) * (buildings[b]!.x - x) + (buildings[b]!.y - y) * (buildings[b]!.y - y);
  return [...state.world.buildingsByDistrict[district]!].sort((a, b) => dist(a) - dist(b) || a - b);
}

/** 累计权重数组里第一个大于 target 的位置，不超过末位。 */
function cumulativeIndex(cum: readonly number[], target: number): number {
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((cum[mid] as number) > target) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** 按这栋楼对各店的抽取权重抽一家店，近的店更容易被抽到。 */
function weightedShop(rng: RngState, state: SimState, building: number): number {
  const cum = state.campaign!.cumWeights[building]!;
  return cumulativeIndex(cum, nextFloat(rng) * (cum[cum.length - 1] as number));
}

/** 现在开张的店：对任何一栋楼的抽取权重都大于 0。 */
function openShops(state: SimState): number[] {
  const open: number[] = [];
  const weights = state.campaign!.cumWeights;
  for (let shop = 0; shop < state.world.merchants.length; shop++) {
    if (weights.some((cum) => (cum[shop] as number) - ((cum[shop - 1] as number | undefined) ?? 0) > 0)) open.push(shop);
  }
  return open;
}

/** 出餐时间（步）在原来的基础上随机增减，不出 [PREP_LOW, PREP_HIGH]。 */
function shiftedPrep(rng: RngState, prep: number): number {
  const moved = prep + nextInt(rng, 2 * PREP_SPREAD + 1) - PREP_SPREAD;
  return Math.min(Math.max(moved, PREP_LOW), PREP_HIGH);
}

// ---- 来单随机的几关：按泊松来单重新抽 ----

/**
 * 来单随机的几关抽到哪一步为止，相对开班，和原来的订单表一致。
 * 午晚双高峰抽到整班结束，其余几关抽到最后一个统计时段结束。
 */
function generationStop(level: OrderLevel): number {
  if (level.id === 'double-peak') return level.endStep - level.startStep;
  return Math.max(...level.goals.map((goal) => goal.orderSpan.end)) - level.startStep;
}

/**
 * 在一个片区里抽一张订单：楼在片区里等概率，店按抽取权重，出餐 4 到 10 秒，一成半是大单。
 * 抽取的次序与经营模式的来单一致。
 */
function drawOrder(rng: RngState, state: SimState, tick: number, district: number): ChallengeArrival {
  const uBuilding = nextFloat(rng);
  const uMerchant = nextFloat(rng);
  const prepSeconds = nextRange(rng, PREP_MIN_SECONDS, PREP_MAX_SECONDS);
  const uPortion = nextFloat(rng);
  const candidates = state.world.buildingsByDistrict[district]!;
  const building = candidates[Math.min(Math.floor(uBuilding * candidates.length), candidates.length - 1)]!;
  const cum = state.campaign!.cumWeights[building]!;
  const shop = cumulativeIndex(cum, uMerchant * (cum[cum.length - 1] as number));
  return [tick, shop, building, uPortion < BIG_ORDER_SHARE ? 2 : 1, Math.round(prepSeconds * STEPS_PER_SECOND)];
}

/**
 * 开通的片区每一步各抽一个泊松来单数，下雨的时段来单更多。
 * 固定的订单（团餐的两批）并进去，同一步里普通订单在前。
 */
function randomTraffic(level: OrderLevel, original: readonly ChallengeArrival[], state: SimState, orders: number): ChallengeArrival[] {
  const rng = createRng(orderSeed(level.seed, orders));
  const stop = generationStop(level);
  const rain = level.rain;
  const rows: ChallengeArrival[] = [];
  for (let tick = 0; tick < stop; tick++) {
    const step = level.startStep + tick;
    const weather = rain !== undefined && step >= rain.start && step < rain.end ? BUSINESS_EXPANSION_V1.rainOrders : 1;
    state.campaign!.districts.forEach((info, district) => {
      if (!info.open) return;
      const count = poisson(rng, weather * districtLambda(district, step % DAY_STEPS, info.star, 1, state.config.city));
      for (let i = 0; i < count; i++) rows.push(drawOrder(rng, state, tick, district));
    });
  }
  const fixed = original.filter((arrival) => arrival[5] === GROUP_MEAL_LINE);
  return [...rows, ...fixed].sort((a, b) => a[0] - b[0]);
}

// ---- 其余几关：保留订单的骨架，重新抽下单步、出餐时间、店和楼 ----

type Pair = readonly [shop: number, building: number];

/** 一关怎样重抽店和楼。keep 为真的订单原样保留，pair 返回 null 表示店和楼不变。 */
interface Redraw {
  readonly keep: (arrival: ChallengeArrival) => boolean;
  readonly pair: (arrival: ChallengeArrival, index: number) => Pair | null;
}

/** 老街首班每一波的订单数。 */
const FIRST_SHIFT_GROUP = 6;

/** 老街首班：第一波送往离站最近的楼，第二波送往离站最远的楼，店在开张的店里抽。一波里的楼互不相同，两波的楼也不重复。 */
function firstShift(state: SimState, rng: RngState): Redraw {
  const base = state.stations[0]!;
  const ranked = buildingsByDistance(state, 0, base.x, base.y);
  const center = drawDistinct(rng, ranked.slice(0, 9), FIRST_SHIFT_GROUP);
  const edge = drawDistinct(rng, ranked.slice(-9), FIRST_SHIFT_GROUP);
  const shops = openShops(state);
  return {
    keep: () => false,
    pair: (_, index) => [pick(rng, shops), (index < FIRST_SHIFT_GROUP ? center : edge)[index % FIRST_SHIFT_GROUP]!],
  };
}

/**
 * 东站两班车：列车单不变。普通单在原来的片区里重新抽楼，店取自原来这个片区的普通单用过的店，
 * 所以南岸的单仍由南岸的店出餐，由南岸站接。
 */
function eastTrains(state: SimState, rng: RngState, original: readonly ChallengeArrival[]): Redraw {
  const { buildings, buildingsByDistrict } = state.world;
  const shops = new Map<number, number[]>();
  for (const arrival of original) {
    if (arrival[6] !== undefined) continue;
    const district = buildings[arrival[2]]!.district;
    shops.set(district, [...(shops.get(district) ?? []), arrival[1]]);
  }
  return {
    keep: (arrival) => arrival[6] !== undefined,
    pair: (arrival) => {
      const district = buildings[arrival[2]]!.district;
      return [pick(rng, shops.get(district)!), pick(rng, buildingsByDistrict[district]!)];
    },
  };
}

/**
 * 双渡口：两批订单各 6 单，取餐的店不变。西岸一批送往离取件店最近的 10 栋老街楼里的 6 栋，东岸一批送往离取件店最近的 8 栋集市楼里的 6 栋，
 * 一批里的楼互不相同。其后的普通单在老街和集市的楼里抽。
 */
function twinFerries(state: SimState, rng: RngState): Redraw {
  const { merchants, buildingsByDistrict } = state.world;
  const nearest = (district: number, shop: number, count: number): number[] =>
    buildingsByDistance(state, district, merchants[shop]!.x, merchants[shop]!.y).slice(0, count);
  const west = drawDistinct(rng, nearest(0, TWIN_FERRIES_SHOPS.west, 10), 6);
  const east = drawDistinct(rng, nearest(1, TWIN_FERRIES_SHOPS.east, 8), 6);
  const ordinary = [...buildingsByDistrict[0]!, ...buildingsByDistrict[1]!];
  let westUsed = 0;
  let eastUsed = 0;
  return {
    keep: () => false,
    pair: (arrival, index) => {
      if (index >= TWIN_FERRIES_BATCH_ORDERS) {
        const building = pick(rng, ordinary);
        return [weightedShop(rng, state, building), building];
      }
      return arrival[1] === TWIN_FERRIES_SHOPS.west ? [arrival[1], west[westUsed++]!] : [arrival[1], east[eastUsed++]!];
    },
  };
}

/** 广场地面配送：送往广场内收货点的订单不变，其余订单的取餐店和送达楼，在原来其余订单用过的组合里重新抽。 */
function plazaGround(rng: RngState, original: readonly ChallengeArrival[]): Redraw {
  const others: Pair[] = original.filter((arrival) => arrival[2] !== PLAZA_GROUND_DROP.building).map((arrival) => [arrival[1], arrival[2]]);
  return { keep: () => false, pair: (arrival) => (arrival[2] === PLAZA_GROUND_DROP.building ? null : pick(rng, others)) };
}

/**
 * 谷地夜市：每一类订单在原来这一类用过的店和楼的组合里重新抽，所以每个目标统计的订单数不变。类按店和楼的位置分：
 * 取餐点或送达点在夜市限飞区里的是夜市内的单，送往东坡的是夜宵单，其余送往西坡的是西坡短单，送往谷地的是普通单。
 */
function valleyNight(state: SimState, rng: RngState, original: readonly ChallengeArrival[]): Redraw {
  const { merchants, buildings } = state.world;
  const area = state.config.dailyRestriction;
  const inArea = (p: { readonly x: number; readonly y: number }): boolean => area !== undefined && p.x >= area.x0 && p.x <= area.x1 && p.y >= area.y0 && p.y <= area.y1;
  const classOf = (arrival: ChallengeArrival): number =>
    inArea(merchants[arrival[1]]!) || inArea(buildings[arrival[2]]!) ? -1 : buildings[arrival[2]]!.district;
  const pairs = new Map<number, Pair[]>();
  for (const arrival of original) pairs.set(classOf(arrival), [...(pairs.get(classOf(arrival)) ?? []), [arrival[1], arrival[2]]]);
  return { keep: () => false, pair: (arrival) => pick(rng, pairs.get(classOf(arrival))!) };
}

/**
 * 广场接驳：每个统计时段里的订单，在原来这个时段里送往同一个片区的订单用过的店和楼的组合里重新抽，
 * 所以每个时段里送往每个片区的订单数不变。
 */
function plazaRelay(state: SimState, rng: RngState, original: readonly ChallengeArrival[], marks: readonly number[]): Redraw {
  const segmentOf = (tick: number): number => marks.filter((mark) => mark <= tick).length;
  const key = (arrival: ChallengeArrival): string => `${segmentOf(arrival[0])}:${state.world.buildings[arrival[2]]!.district}`;
  const pairs = new Map<string, Pair[]>();
  for (const arrival of original) pairs.set(key(arrival), [...(pairs.get(key(arrival)) ?? []), [arrival[1], arrival[2]]]);
  return { keep: () => false, pair: (arrival) => pick(rng, pairs.get(key(arrival))!) };
}

/**
 * 各目标统计时段的边界，相对开班。一张订单的下单步只在原来所在的两个边界之间移动，所以每个时段里的订单数不变。
 */
function boundaries(level: OrderLevel): number[] {
  const marks = new Set<number>();
  const spans = [...level.goals.map((goal) => goal.orderSpan), ...(level.listed === undefined ? [] : [level.listed.orderSpan])];
  for (const { start, end } of spans) {
    marks.add(start - level.startStep);
    marks.add(end - level.startStep);
  }
  return [...marks].sort((a, b) => a - b);
}

function skeletonTraffic(level: OrderLevel, original: readonly ChallengeArrival[], state: SimState, orders: number): ChallengeArrival[] {
  const rng = createRng(orderSeed(level.seed, orders));
  const marks = boundaries(level);
  // 整班的结束时刻是按原表里最晚的下单步定的，新的下单步不晚于它。
  const last = original.reduce((latest, arrival) => Math.max(latest, arrival[0]), 0);
  const redraw = ((): Redraw => {
    switch (level.id) {
      case 'first-shift': return firstShift(state, rng);
      case 'east-trains': return eastTrains(state, rng, original);
      case 'twin-ferries': return twinFerries(state, rng);
      case 'plaza-ground': return plazaGround(rng, original);
      case 'valley-night': return valleyNight(state, rng, original);
      case 'plaza-relay': return plazaRelay(state, rng, original, marks);
      default: throw new RangeError(`challenge ${level.id} has no order generator`);
    }
  })();
  const rows = original.map((arrival, index): { readonly order: number; readonly arrival: ChallengeArrival } => {
    if (redraw.keep(arrival)) return { order: index, arrival };
    // 下单步的抖动按离相邻订单的间隔定：挨得近的订单抖得小，一簇订单仍是一簇。
    const before = index === 0 ? Infinity : arrival[0] - original[index - 1]![0];
    const after = index === original.length - 1 ? Infinity : original[index + 1]![0] - arrival[0];
    const spread = Math.min(MAX_SPREAD, Math.max(2, Math.floor(Math.min(before, after) / 2)));
    const lo = Math.max(0, ...marks.filter((mark) => mark <= arrival[0]));
    const hi = Math.min(last, ...marks.filter((mark) => mark > arrival[0]).map((mark) => mark - 1));
    const tick = Math.min(Math.max(arrival[0] + nextInt(rng, 2 * spread + 1) - spread, lo), hi);
    const prep = shiftedPrep(rng, arrival[4]);
    const [shop, building] = redraw.pair(arrival, index) ?? [arrival[1], arrival[2]];
    return { order: index, arrival: [tick, shop, building, arrival[3], prep] };
  });
  return rows.sort((a, b) => a.arrival[0] - b.arrival[0] || a.order - b.order).map(({ arrival }) => arrival);
}

/**
 * 这一编号的订单表。编号 0 返回关卡原来的订单表本身。
 * state 是这一关开班前的状态：重抽店和楼要读地图、开张的店和站点的位置。
 */
export function challengeTraffic(level: OrderLevel, original: readonly ChallengeArrival[], state: SimState, orders: number): readonly ChallengeArrival[] {
  if (!isOrderNumber(orders)) throw new RangeError(`order number ${String(orders)} is out of range`);
  if (orders === ORIGINAL_ORDERS) return original;
  switch (level.id) {
    case 'double-peak':
    case 'water-market':
    case 'rain-shift':
    case 'meal-rush':
      return randomTraffic(level, original, state, orders);
    default:
      return skeletonTraffic(level, original, state, orders);
  }
}

// ---- 编号的挑选 ----

/** 校准时每关最多抽这么多个候选编号。候选不够留下 64 个时多抽，抽到这个数为止。 */
export const CANDIDATE_LIMIT = 2000;

/**
 * 这一关的候选编号：由关卡的种子抽出的 count 个互不相同的四位数。
 * 校准时按这个次序逐个试，更换订单组只用校准后留下的编号。count 不同时，前面的编号相同。
 */
export function candidateOrders(levelSeed: number, count: number): number[] {
  const rng = createRng(orderSeed(levelSeed, ORIGINAL_ORDERS));
  const seen = new Set<number>();
  while (seen.size < count) seen.add(CANDIDATE_FIRST + nextInt(rng, MAX_ORDER_NUMBER - CANDIDATE_FIRST + 1));
  return [...seen];
}

/** 一个候选编号被跳过的原因：太容易，或者太难。 */
export type SkipReason = 'easy' | 'hard';

/**
 * 换过的订单难度要和原来那套相近，一个编号两条规则都满足才进编号表。
 * 一，原来那套订单用开局配置通不了关的关卡，换过的订单用开局配置也必须通不了关，通得了关的太容易，跳过。
 * 二，至少一种代表做法能通关，一种也通不了关的太难，跳过。代表做法取自各关校准记录里原来那套订单的已知解法。
 * originalStartPassed 是编号 0 用开局配置有没有通关，startPassed 是这个编号用开局配置有没有通关，
 * approachPassed 是这个编号上有没有一种代表做法通关。满足两条规则返回 null。
 */
export function skipReason(originalStartPassed: boolean, startPassed: boolean, approachPassed: boolean): SkipReason | null {
  if (!originalStartPassed && startPassed) return 'easy';
  return approachPassed ? null : 'hard';
}

/** 这一关可以换到的编号，按校准留下的次序。 */
export function availableOrders(id: string): readonly number[] {
  return CHALLENGE_ORDER_NUMBERS[id] ?? [];
}

/**
 * 点一次「更换订单组」换到哪个编号：编号表里当前编号的下一个，到头回到第一个。
 * 当前编号不在表里（原来的订单，或者手输的编号）时取第一个。没有可换的编号时为 null。
 */
export function nextOrderNumber(id: string, current: number): number | null {
  const table = availableOrders(id);
  if (table.length === 0) return null;
  return table[(table.indexOf(current) + 1) % table.length]!;
}
