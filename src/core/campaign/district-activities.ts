import { GROUP_MEAL_LINE } from '../../content/business_v1.ts';
import { campusFleet, deliveredOnTime, deliveryCount, isOrdinaryOrder, peakOrdinary } from './delivery-review.ts';
import { isOriginalCity, mapForCity } from '../cities.ts';
import { DAY_STEPS, PREP_MAX_SECONDS, PREP_MIN_SECONDS, PROMISE_STEPS, STEPS_PER_SECOND } from '../constants.ts';
import { createRng, nextInt, nextRange } from '../rng.ts';
import { addOrder, orderById } from '../systems/orders.ts';
import { dayOf } from '../systems/schedule.ts';
import type { DistrictActivity, DistrictActivityBatch, DistrictActivityCrew, DistrictActivityDistrict, DistrictActivityRecord, EastTrain, Order, PeakRecord, SimState } from '../types.ts';
import { DISTRICT_SOUTH_MARKET, DISTRICT_CAMPUS, DISTRICT_EAST_STATION, DISTRICT_OFFICE, DISTRICT_OLD } from '../world.ts';
import { shopDishKind } from './city-rules.ts';
import { resultStep } from './rating.ts';

/** 活动记录留最近这么多场，满了丢最早的一场。 */
export const DISTRICT_ACTIVITY_LOG_LIMIT = 7;

// 校园西侧七号宿舍和东侧十二号宿舍。和社团接力共用店、承诺、单量、奖励和每日名额。
export const GRADUATION = {
  homes: [36, 41], splitTick: 1600,
  modes: ['gradTogether', 'gradWest', 'gradEast'],
} as const;

export function isGraduation(mode: unknown): mode is typeof GRADUATION.modes[number] {
  return mode === 'gradTogether' || mode === 'gradWest' || mode === 'gradEast';
}

export function graduationSplit(mode: unknown): boolean {
  return mode === 'gradWest' || mode === 'gradEast';
}

export const DISTRICT_ACTIVITIES = {
  0: { id: 'oldBreakfast', tick: 100, count: 6, required: 5, reward: 90, modes: ['singleShop', 'twoShops'] },
  // 9:45 和 10:00 出餐，分批承诺最晚到 11:00，给 11:30 午高峰留出回站时间。
  1: { id: 'officeLunch', tick: 75, splitTick: 150, count: 8, required: 7, reward: 110, modes: ['compact', 'split'] },
  2: { id: 'campusRelay', tick: 1550, waveEvery: 30, crewLead: 40, count: 6, required: 5, reward: 100, modes: ['shared', 'dedicated', ...GRADUATION.modes] },
  // 14:45、15:15 各四单。每班前后留机十三分钟，两班间放回日常派单。
  4: { id: 'eastStationRelay', tick: 1575, splitTick: 1725, crewLead: 65, crewTail: 65, count: 8, required: 7, reward: 130,
    modes: ['trainShared', 'trainStaged'] },
} as const;

const east = DISTRICT_ACTIVITIES[DISTRICT_EAST_STATION];
const TRAIN_WINDOWS = (['first', 'second'] as const).map(train => {
  const tick = train === 'first' ? east.tick : east.splitTick;
  return { train, start: tick - east.crewLead, end: tick + east.crewTail };
});

/** 相对当日开门的步数，含起止两端。留机、人物排班和回顾使用同样的时间。 */
export function eastTrainWindows(train?: EastTrain) {
  return train ? TRAIN_WINDOWS.filter(span => span.train === train) : TRAIN_WINDOWS;
}

export function isDistrictActivityDistrict(district: unknown): district is DistrictActivityDistrict {
  return district === DISTRICT_OLD || district === DISTRICT_OFFICE || district === DISTRICT_CAMPUS || district === DISTRICT_EAST_STATION;
}

export function reservesDistrictActivityCrew(mode: unknown): boolean {
  return mode === 'dedicated' || mode === 'trainStaged';
}

export function districtActivityWaves({ district, mode }: Pick<DistrictActivity, 'district' | 'mode'>): { tick: number; count: number }[] {
  if ((district === DISTRICT_OFFICE && mode === 'split') || district === DISTRICT_EAST_STATION) {
    const { tick, splitTick, count } = DISTRICT_ACTIVITIES[district];
    const half = count / 2;
    return [{ tick, count: half }, { tick: splitTick, count: half }];
  }
  if (district === DISTRICT_CAMPUS) {
    const { tick, waveEvery, count } = DISTRICT_ACTIVITIES[2];
    if (mode === 'gradTogether') return [{ tick, count }];
    if (graduationSplit(mode)) return [{ tick, count: count / 2 }, { tick: GRADUATION.splitTick, count: count / 2 }];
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
  if (!isDistrictActivityDistrict(district) || campaign?.ending == null || !isOriginalCity(state.config.city) ||
      campaign.districts[district]?.open !== true) return null;
  const day = dayOf(state.step) + 1;
  if (campaign.districtActivity?.result === null || campaign.districtActivity?.day === day || campaign.southMarketFair?.day === day ||
      (state.world.buildingsByDistrict[district]?.length ?? 0) === 0) return null;
  const lastTick = district === DISTRICT_OFFICE ? DISTRICT_ACTIVITIES[district].splitTick
    : districtActivityWaves({ district, mode: DISTRICT_ACTIVITIES[district].modes[0] }).at(-1)!.tick;
  if (state.config.orderEndStep !== null && day * DAY_STEPS + lastTick >= state.config.orderEndStep) return null;

  // 锁定真实的营业店。老街的两个摊位都在开局营业，写字楼的盒饭不选咖啡铺。
  const stores = state.world.merchants.flatMap((merchant, index) => {
    if (merchant.district !== district || campaign.shopOpen[index] !== true) return [];
    if (district === DISTRICT_OFFICE && shopDishKind(state.config.city, index) !== 'riceBowl') return [];
    return [index];
  }).slice(0, district === DISTRICT_OLD ? 2 : 1);
  if (stores.length < (district === DISTRICT_OLD ? 2 : 1)) return null;
  return { district, day, shops: stores };
}

/** 每周一次，给第六天的周末预约留出空当。只在有团餐班组时提供何晴分批。 */
export function graduationOffer(state: SimState) {
  const week = state.campaign?.operatingWeek;
  if (!week) return null;
  const offer = districtActivityOffer(state, DISTRICT_CAMPUS);
  if (!offer || offer.day < week.startDay || offer.day >= week.startDay + 5 ||
      districtActivityRecords(state).some(row => row.day >= week.startDay && isGraduation(row.mode)) ||
      !GRADUATION.homes.every(id => state.world.buildings[id]?.district === DISTRICT_CAMPUS)) return null;
  const meal = state.campaign?.business.lines[GROUP_MEAL_LINE];
  const split = meal?.phase === 'active' && meal.shop !== null && !meal.pending?.paused && !meal.pending?.end &&
    (state.config.orderEndStep === null || offer.day * DAY_STEPS + GRADUATION.splitTick < state.config.orderEndStep);
  return { ...offer, split, fleet: campusFleet(state) };
}

/** 每个正常营业站都可借出自己的飞机，按归属选机，不受预约时这一刻是否在飞影响。日结二选一借来的无人机当天就收回，不借给活动。 */
export function districtActivityDonors(state: SimState, district?: DistrictActivityDistrict): DistrictActivityCrew[] {
  const east = district === DISTRICT_EAST_STATION;
  const roofs = east ? mapForCity(state.config.city).roofs : [];
  return state.stations.flatMap((station) => {
    const site = state.campaign?.stations[station.id];
    if (station.removed || site === undefined || (east &&
        (site.kind === 'landingPad' || roofs[site.roof]?.district !== DISTRICT_EAST_STATION))) return [];
    const drones = state.drones.filter((drone) => !drone.removed && drone.loan === undefined && drone.home === station.id).map((drone) => drone.id);
    return drones.length === 0 ? [] : [{ station: station.id, drones }];
  });
}

/** 地图上的人在活动实际工作时出现，专班在首批出餐前预留一小段时间。 */
export function activeDistrictActivity(state: SimState): DistrictActivity | null {
  const activity = state.campaign?.districtActivity;
  if (activity === undefined || activity.result !== null || activity.day !== dayOf(state.step)) return null;
  const tick = state.step % DAY_STEPS;
  const lead = activity.mode === 'dedicated' ? DISTRICT_ACTIVITIES[2].crewLead
    : activity.mode === 'trainStaged' ? DISTRICT_ACTIVITIES[4].crewLead : 0;
  return tick >= DISTRICT_ACTIVITIES[activity.district].tick - lead && tick <= activityEndTick(activity) ? activity : null;
}

export function activeDistrictActivityCrew(state: SimState): (DistrictActivityCrew & { district: DistrictActivityDistrict }) | null {
  const activity = activeDistrictActivity(state);
  const crew = activity?.crew;
  if (activity === null || crew == null || state.stations[crew.station]?.removed !== false) return null;
  if (activity.district === DISTRICT_EAST_STATION) {
    const now = state.step % DAY_STEPS;
    if (!TRAIN_WINDOWS.some(({ train, start, end }) => (!crew.train || crew.train === train) && now >= start && now <= end)) return null;
  }
  const drones = crew.drones.filter((id) => state.drones[id]?.removed === false && state.drones[id]?.home === crew.station);
  return drones.length === 0 ? null : { ...crew, drones, district: activity.district };
}

/** 改时间和打包方式时，地址和出餐用时仍由活动自己的随机源决定。 */
export function districtActivityArrivals(state: SimState): void {
  const activity = state.campaign?.districtActivity;
  if (activity === undefined || activity.result !== null || activity.day !== dayOf(state.step)) return;
  const tick = state.step % DAY_STEPS;
  const rule = DISTRICT_ACTIVITIES[activity.district];
  if (tick < rule.tick || tick > activityEndTick(activity) - PROMISE_STEPS) return;
  let first = 0;
  for (const batch of districtActivityWaves(activity)) {
    if (batch.tick === tick && first === activity.orderIds.length) {
      const addresses = state.world.buildingsByDistrict[activity.district];
      if (addresses === undefined || addresses.length === 0) return;
      const seed = state.config.seed ^ Math.imul(activity.day + 1, 254311) ^ Math.imul(activity.district + 1, 676027);
      const offset = nextInt(createRng(seed), addresses.length);
      for (let i = first; i < first + batch.count; i++) {
        // 换先后顺序时，同一栋宿舍的三份餐仍取同一组备餐样本。
        const index = activity.mode === 'gradEast' ? (i + rule.count / 2) % rule.count : i;
        const rng = createRng(seed ^ Math.imul(index + 1, 225371));
        const prepSteps = Math.round(nextRange(rng, PREP_MIN_SECONDS, PREP_MAX_SECONDS) * STEPS_PER_SECOND);
        const merchant = activity.shops[activity.mode === 'twoShops' && i >= rule.count / 2 ? 1 : 0]!;
        const building = isGraduation(activity.mode)
          ? GRADUATION.homes[index < rule.count / 2 ? 0 : 1] : addresses[(offset + i) % addresses.length]!;
        const order = addOrder(state, { merchant, building, prepSteps, portion: 1 });
        order.districtActivity = activity.district;
        if (isGraduation(activity.mode)) order.graduation = true;
        activity.orderIds.push(order.id);
      }
      return;
    }
    first += batch.count;
  }
}

/**
 * 把一场活动的订单按每一批出餐算成绩：同一刻从同一家店发出的订单是一批，按出餐时刻排。
 * 超时送达、退单和还没有结果的订单都不算准时。
 */
export function scoreActivityBatches(orders: readonly Order[]): DistrictActivityBatch[] {
  const groups = new Map<string, { tick: number; shop: number; onTime: number; total: number }>();
  for (const order of orders) {
    const key = `${order.tOrder}:${order.merchant}`;
    const group = groups.get(key) ?? { tick: order.tOrder, shop: order.merchant, onTime: 0, total: 0 };
    group.total += 1;
    group.onTime += Number(deliveredOnTime(order));
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.tick - b.tick).map(({ shop, onTime, total }) => ({ shop, onTime, total }));
}

/** 记录里的相邻片区：林晓抽调了无人机时取出机站所在的片区，没有抽调时取活动所在的片区。 */
export function districtActivityPeakDistrict(state: SimState, activity: Pick<DistrictActivity, 'district' | 'crew'>): number {
  const roof = activity.crew === null ? undefined : state.campaign?.stations[activity.crew.station]?.roof;
  const home = roof === undefined ? undefined : mapForCity(state.config.city).roofs[roof]?.district;
  return home ?? activity.district;
}

/** 最近几场已结算的活动，按结算的先后。旧存档和还没有结算过活动的局面没有记录，返回空数组。 */
export function districtActivityRecords(state: SimState): readonly DistrictActivityRecord[] {
  return state.campaign?.districtActivityLog ?? [];
}

/**
 * 给第 day 天的活动记录补上相邻片区晚高峰的准时率，取自这一天晚高峰的小结（evening 为它的记录）。
 * 记录在活动结算时写入，那时晚高峰还没有结束，所以在日结时补。
 */
export function recordDistrictActivityPeaks(state: SimState, day: number, evening: PeakRecord | null): void {
  for (const record of state.campaign?.districtActivityLog ?? []) {
    if (record.day !== day) continue;
    record.peakPct = evening?.districts.find((row) => row.district === record.peakDistrict)?.pct ?? null;
    if (record.district === DISTRICT_EAST_STATION) {
      const base = day * DAY_STEPS;
      const [first, second] = TRAIN_WINDOWS.map(({ start, end }) => deliveryCount(state.orders.filter(
        o => o.tOrder >= base + start && o.tOrder <= base + end && isOrdinaryOrder(o))));
      if (first && second && (first.total || second.total)) record.trainOrdinary = { first, second };
    }
    if (evening && record.district === DISTRICT_EAST_STATION) {
      const south = deliveryCount(peakOrdinary(state, day, 'evening', DISTRICT_SOUTH_MARKET));
      if (south.total) record.southEvening = south;
    }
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
  let cancelled = 0;
  let resolved = 0;
  const orders: Order[] = [];
  for (const id of activity.orderIds) {
    const order = orderById(state, id);
    if (order?.districtActivity !== activity.district) continue;
    orders.push(order);
    if (resultStep(order) < 0) continue;
    resolved += 1;
    if (order.tDeliver < 0) cancelled += 1;
    if (!deliveredOnTime(order)) continue;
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
  // 结算时先写记录，新预约会覆盖 campaign.districtActivity。到了结算时刻还没有结果的订单也已经超过承诺时间，算超时
  const log = campaign.districtActivityLog ??= [];
  log.push({
    day: activity.day,
    district: activity.district,
    mode: activity.mode,
    crew: activity.crew === null ? null : {
      station: activity.crew.station, count: activity.crew.drones.length,
      ...(activity.crew.train ? { train: activity.crew.train } : {}),
    },
    onTime,
    late: count - onTime - cancelled,
    cancelled,
    batches: scoreActivityBatches(orders),
    peakDistrict: districtActivityPeakDistrict(state, activity),
    peakPct: null,
  });
  if (log.length > DISTRICT_ACTIVITY_LOG_LIMIT) log.splice(0, log.length - DISTRICT_ACTIVITY_LOG_LIMIT);
}
