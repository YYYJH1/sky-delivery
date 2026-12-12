import { AFTERNOON_TEA_LINE, BREAKFAST_LINE, BUSINESS_EVENTS_V1, BUSINESS_EXPANSION_V1, BUSINESS_LINES, BUSINESS_V1, CROSS_DISTRICT_LINE, EXPRESS_LINE, GROUP_MEAL_LINE, GROUP_MEAL_TICK, LARGE_ORDER_LINE, LATE_NIGHT_LINE, ORIGINAL_BUSINESS_LINES } from '../../content/business_v1.ts';
import { MOUNTAIN_EXPRESS_HOSPITAL_SHARE, MOUNTAIN_EXPRESS_HOSPITAL_SHOPS } from '../../content/mountain_rules_v1.ts';
import { eventSchedule, orderPromiseSteps } from '../business-conditions.ts';
import { mapForCity } from '../cities.ts';
import { DAY_STEPS, EVENING_WINDOW, NOON_WINDOW, PREP_MAX_SECONDS, PREP_MIN_SECONDS, STEPS_PER_SECOND } from '../constants.ts';
import { fleetFlightSpeed } from '../equipment.ts';
import { createRng, nextFloat, nextInt, nextRange, shuffleInPlace } from '../rng.ts';
import { addOrder, nearestStation, orderById } from '../systems/orders.ts';
import { dayOf } from '../systems/schedule.ts';
import type { PeakName } from '../systems/schedule.ts';
import type { BusinessArrival, BusinessBatch, BusinessDayRecord, BusinessEvent, BusinessExpansion, BusinessLineState, BusinessResult, BusinessState, BusinessTip, LargeOrderOffer, Order, SimState, TipId } from '../types.ts';
import { DISTRICT_CAMPUS, DISTRICT_OFFICE, DISTRICT_OLD, dist } from '../world.ts';
import { shopDishKind } from './city-rules.ts';
import { districtActivityArrivals, settleDistrictActivity } from './district-activities.ts';
import { OPERATING_WEEK_MEAL_SECOND_TICK, operatingWeekMealPlan } from './operating-week.ts';
import { resultStep } from './rating.ts';
import { recordBusinessTier } from './progress.ts';
import { settleSouthMarketFair, southMarketFairArrivals } from './south-market-fair.ts';

export function createBusinessState(): BusinessState {
  return {
    officeOpenedDay: null,
    lines: BUSINESS_V1.lines.map(() => newBusinessLine()),
  };
}

function newBusinessLine(openDay?: number): BusinessLineState {
  return {
    phase: openDay === undefined ? 'locked' : 'trial', openDay: openDay ?? null,
    candidates: [], shop: null, tier: 1, maxTier: 1, goodDays: 0, badDays: 0,
    trialDay: null, trialResult: null, startDay: null, pending: null, batch: null, recent: [],
  };
}

export interface BusinessSchedule {
  day: number;
  tick: number;
  shop: number | null;
  count: number;
  trial: boolean;
  /** 团餐分批的第二个出餐时刻。第一批为向上取整的半数。 */
  splitAt?: number;
}

export function businessSlotLimit(state: SimState): number {
  const base = Math.min(BUSINESS_V1.maxSlots, BUSINESS_V1.slots + (state.campaign?.progress?.rewards.businessSlots ?? 0));
  return base + (state.campaign?.business.expansion?.specialistHired === true ? BUSINESS_EXPANSION_V1.extraSlots : 0);
}

/** 暂停仍保留合同。安排次日解约的合同不占次日名额。 */
export function businessReservedSlots(state: SimState): number {
  return state.campaign?.business.lines.filter((info) =>
    (info.phase === 'active' || info.phase === 'paused') && info.pending?.end !== true,
  ).length ?? 0;
}

export function allowsTrialAutoSign(line: number): boolean {
  return Number.isInteger(line) && line >= BREAKFAST_LINE && line <= CROSS_DISTRICT_LINE;
}

export function activateBusinessContract(info: BusinessLineState, shop: number | null, day: number): void {
  info.phase = 'active';
  info.shop = shop;
  info.startDay = day;
  delete info.trialSign;
}

export function businessMaxTier(state: SimState, line: number): number {
  const base = state.campaign?.business.lines[line]?.maxTier ?? 1;
  if (base < BUSINESS_V1.standardTiers) return base;
  const bonus = state.campaign?.progress?.rewards.businessTiers[line] ?? 0;
  return Math.min(base + bonus, BUSINESS_LINES[line]?.tiers.length ?? base);
}

/** 高峰前发出的两批团餐也归入当日午高峰小结。 */
export function isBusinessPeakOrder(order: Order, day: number, peak: PeakName): boolean {
  const tick = order.tOrder - day * DAY_STEPS;
  return peak === 'noon' && order.line === GROUP_MEAL_LINE && (tick === GROUP_MEAL_TICK || tick === OPERATING_WEEK_MEAL_SECOND_TICK);
}

/** 店铺离最近可用站点的直飞时间，单位为秒。 */
export function businessShopSeconds(state: SimState, shop: number): number | null {
  const merchant = state.world.merchants[shop];
  if (merchant === undefined) return null;
  const station = state.stations[nearestStation(state, merchant.x, merchant.y)];
  return station === undefined || station.removed ? null : dist(merchant.x, merchant.y, station.x, station.y) / fleetFlightSpeed(state);
}

function nearestCandidate(state: SimState, line: BusinessLineState): number | null {
  let shop: number | null = null;
  let seconds = Infinity;
  for (const candidate of line.candidates) {
    const time = businessShopSeconds(state, candidate);
    if (time !== null && (time < seconds || (time === seconds && (shop === null || candidate < shop)))) {
      shop = candidate;
      seconds = time;
    }
  }
  return shop;
}

/** 今天有业务单就返回时间和店铺。已经出过的批次也用同一条日程标记。 */
export function businessSchedule(state: SimState, line: number): BusinessSchedule | null {
  const info = state.campaign?.business.lines[line];
  const rule = BUSINESS_LINES[line];
  if (info === undefined || rule?.enabled !== true) return null;
  const day = dayOf(state.step);
  const tick = rule.tick;
  const batch = info.batch;
  if (batch?.day === day) {
    const splitAt = line === GROUP_MEAL_LINE ? batch.planned?.at(-1)?.tick : undefined;
    return { day, tick, shop: batch.shop, count: batch.total, trial: batch.trial, ...(splitAt === undefined ? {} : { splitAt }) };
  }
  if (state.config.orderEndStep !== null && day * DAY_STEPS + tick >= state.config.orderEndStep) return null;
  if (info.phase === 'trial' && info.trialDay === day) {
    if (line !== GROUP_MEAL_LINE) return { day, tick, shop: null, count: BUSINESS_V1.trialCount, trial: true };
    const shop = nearestCandidate(state, info);
    return shop === null ? null : { day, tick, shop, count: BUSINESS_V1.trialCount, trial: true };
  }
  const tier = rule.tiers[info.tier - 1];
  if (info.phase !== 'active' || (line === GROUP_MEAL_LINE && info.shop === null) || info.startDay === null || info.startDay > day || tier === undefined) return null;
  const event = eventSchedule(state)?.today;
  const extra = event?.day === day && event.kind === 'businessSurge' && event.line === line
    ? Math.max(1, Math.round(tier.count * BUSINESS_EXPANSION_V1.surgeExtraShare)) : 0;
  const count = tier.count + extra;
  const split = line === GROUP_MEAL_LINE && count > 1 && operatingWeekMealPlan(state, day) === 'split' &&
    (state.config.orderEndStep === null || day * DAY_STEPS + OPERATING_WEEK_MEAL_SECOND_TICK < state.config.orderEndStep);
  return { day, tick, shop: info.shop, count, trial: false, ...(split ? { splitAt: OPERATING_WEEK_MEAL_SECOND_TICK } : {}) };
}

function businessTip(state: SimState, id: TipId, business: BusinessTip): void {
  state.campaign?.tips.push({ id, step: state.step, station: null, read: false, business });
}

/** 试单与写字楼的缓冲日重合时，预告和实际开单一致顺延一天。 */
export function groupMealTrialDay(business: BusinessState, day: number): number {
  const officeDay = business.officeOpenedDay;
  return officeDay !== null && day === officeDay + BUSINESS_V1.officeBufferDays ? day + 1 : day;
}

/** 建成第二座站的首次记录。即使后来退款，也保留开放日。 */
export function recordBusinessStation(state: SimState): void {
  const campaign = state.campaign;
  const info = campaign?.business.lines[GROUP_MEAL_LINE];
  if (campaign?.stations.length === 2 && info?.openDay === null) {
    info.openDay = dayOf(state.step) + BUSINESS_V1.openDelayDays;
  }
}

function applyBusinessChange(state: SimState, info: BusinessLineState, line: number, day: number): void {
  const change = info.pending;
  if (change === null || change.day > day || (info.batch !== null && info.batch.day < day)) return;
  if (change.end) {
    info.phase = 'ready';
    info.shop = null;
    info.startDay = null;
    info.tier = 1;
    info.goodDays = 0;
    info.badDays = 0;
  } else {
    if (info.tier !== change.tier) {
      info.goodDays = 0;
      info.badDays = 0;
    }
    info.tier = change.tier;
    info.shop = change.shop;
    info.phase = change.paused ? 'paused' : 'active';
    if (!change.paused && state.campaign !== null && line < ORIGINAL_BUSINESS_LINES) recordBusinessTier(state.campaign, line, info.tier, state.step, state.config.city);
  }
  info.pending = null;
}

/** 事件的轮换顺序：下雨、店庆、业务突增。 */
const EVENT_ORDER: readonly BusinessEvent['kind'][] = ['rain', 'festival', 'businessSurge'];

/** 这一天可以被业务突增选中的业务：已签，没有安排暂停或解约，这一天已经开始出单。 */
function surgeLines(state: SimState, day: number): number[] {
  return state.campaign?.business.lines.flatMap((line, id) =>
    line.phase === 'active' && line.pending?.paused !== true && line.pending?.end !== true && line.startDay !== null && line.startDay <= day ? [id] : [],
  ) ?? [];
}

/**
 * 某一天的一件事件。位置和对象只用种子和日期算，不占订单和业务的随机数流。
 * 要排业务突增但这一天没有可选的业务时，排成店庆。
 */
function eventOfKind(state: SimState, day: number, kind: BusinessEvent['kind']): BusinessEvent | null {
  const rng = createRng(state.config.seed ^ Math.imul(day, 112358));
  const peak = nextInt(rng, 2) === 0 ? NOON_WINDOW : EVENING_WINDOW;
  if (kind === 'rain') {
    const duration = BUSINESS_EXPANSION_V1.rainDuration;
    const start = peak.start + nextInt(rng, peak.end - peak.start - duration + 1);
    return { kind: 'rain', day, start, end: start + duration };
  }
  if (kind === 'businessSurge') {
    const lines = surgeLines(state, day);
    const line = lines[nextInt(rng, Math.max(1, lines.length))];
    const rule = line === undefined ? undefined : BUSINESS_LINES[line];
    if (line !== undefined && rule !== undefined) {
      return { kind: 'businessSurge', day, start: rule.tick, end: rule.tick + (rule.duration ?? 1), line };
    }
  }
  const shops = participatingShops(state, []);
  const shop = shops[nextInt(rng, Math.max(1, shops.length))];
  return shop === undefined ? null : { kind: 'festival', day, start: peak.start, end: peak.end, shop };
}

/** 结局之后的事件：从结局后的第二天起，每 eventInterval 天一次，按轮换顺序排。 */
function nextBusinessEvent(state: SimState, day: number, expansion: BusinessExpansion): BusinessEvent | null {
  const cycle = day - expansion.sinceDay - 1;
  if (cycle < 0 || cycle % BUSINESS_EXPANSION_V1.eventInterval !== 0) return null;
  return eventOfKind(state, day, EVENT_ORDER[Math.floor(cycle / BUSINESS_EXPANSION_V1.eventInterval) % EVENT_ORDER.length] as BusinessEvent['kind']);
}

/** 结局之前的事件日：第二个片区开通的那天（opened）之后 firstAfterDays 天起，每 interval 天一次。 */
export function isEarlyEventDay(opened: number, day: number): boolean {
  const cycle = day - opened - BUSINESS_EVENTS_V1.firstAfterDays;
  return cycle >= 0 && cycle % BUSINESS_EVENTS_V1.interval === 0;
}

/** 轮换里排在上一次事件（last）后面的一种。没有已签的业务时跳过业务突增。 */
function nextEarlyKind(last: BusinessEvent['kind'] | undefined, surge: boolean): BusinessEvent['kind'] {
  const first = last === undefined ? 0 : EVENT_ORDER.indexOf(last) + 1;
  for (let i = 0; i < EVENT_ORDER.length; i++) {
    const kind = EVENT_ORDER[(first + i) % EVENT_ORDER.length] as BusinessEvent['kind'];
    if (kind !== 'businessSurge' || surge) return kind;
  }
  return 'rain';
}

/**
 * 结局之前的事件日程，每天开始时滚动：昨天预报的事件今天生效，再为明天预报。
 * 起点取第二个片区开通的日子（business.officeOpenedDay）。没有这条记录的局面不排事件：调试参数直接打开片区的局面，以及团餐上线前的旧档。
 * 事件日程这一项在第一次要预报时才出现。旧档读入后没有这一项，从读档之后的下一个事件日起排。
 */
function earlyEventsDayStart(business: BusinessState, state: SimState, day: number): void {
  const opened = business.officeOpenedDay;
  if (opened === null || business.lines.length === 0) return;
  const tomorrow = day + 1;
  if (business.events === undefined && !isEarlyEventDay(opened, tomorrow)) return;
  const events = (business.events ??= { today: null, tomorrow: null });
  if (events.tomorrow?.day === day) events.today = events.tomorrow;
  else if (events.today?.day !== day) events.today = null;
  if (events.tomorrow?.day === tomorrow) return;
  events.tomorrow = null;
  if (!isEarlyEventDay(opened, tomorrow)) return;
  const event = eventOfKind(state, tomorrow, nextEarlyKind(events.last, surgeLines(state, tomorrow).length > 0));
  if (event === null) return;
  events.tomorrow = event;
  events.last = event.kind;
}

function businessExpansionDayStart(state: SimState, day: number): void {
  const campaign = state.campaign;
  if (campaign === null) return;
  const business = campaign.business;
  if (business.lines.length === 0) return;
  if (campaign.ending == null) {
    earlyEventsDayStart(business, state, day);
    return;
  }
  // 结局那一天已经预报的事件接到业务扩展里照常发生。结局之后的第一个事件顺延到它之后第 interval 天，免得连着两天有事件
  const carried = business.events?.tomorrow?.day === day ? business.events.tomorrow : null;
  const sinceDay = carried === null ? day : day + BUSINESS_EVENTS_V1.interval - 1;
  business.expansion ??= { sinceDay, specialistHired: false, today: carried, tomorrow: null, offer: null };
  delete business.events;
  while (business.lines.length < BUSINESS_LINES.length) business.lines.push(newBusinessLine(day));
  const expansion = business.expansion;
  if (expansion.tomorrow?.day === day) expansion.today = expansion.tomorrow;
  else if (expansion.today?.day !== day) expansion.today = null;
  expansion.tomorrow = nextBusinessEvent(state, day + 1, expansion);
  openLargeOrderOffer(state, day);
}

export function largeOrderDispatchDay(offer: LargeOrderOffer): number | null {
  return offer.accepted ? offer.dispatchDay ?? offer.day : null;
}

export function largeOrderExpiresDay(offer: LargeOrderOffer): number {
  return offer.day + BUSINESS_EXPANSION_V1.large.invitationDays;
}

function nextLargeOrderDay(offer: LargeOrderOffer): number {
  const dispatch = largeOrderDispatchDay(offer);
  if (dispatch === null) return largeOrderExpiresDay(offer);
  const { interval } = BUSINESS_EXPANSION_V1.large;
  // 新邀约最早能在次日出餐，两批实际出餐仍间隔至少 interval 天。
  return Math.max(offer.day + interval, dispatch + interval - 1);
}

export function openLargeOrderOffer(state: SimState, day: number): void {
  const expansion = state.campaign?.business.expansion;
  if (expansion?.specialistHired !== true) return;
  const previous = expansion.offer;
  if (previous !== null && (day < nextLargeOrderDay(previous) || (previous.batch !== null && previous.result === null))) return;
  const shops = participatingShops(state, BUSINESS_V1.lines[GROUP_MEAL_LINE]?.dishes ?? []);
  const buildings = state.world.buildingsByDistrict[DISTRICT_OFFICE] ?? [];
  const rng = createRng(state.config.seed ^ Math.imul(day + 1, 351213));
  const shop = shops[nextInt(rng, Math.max(1, shops.length))];
  const building = buildings[nextInt(rng, Math.max(1, buildings.length))];
  if (shop === undefined || building === undefined) return;
  expansion.offer = { day, shop, building, count: BUSINESS_EXPANSION_V1.large.count, accepted: false, batch: null, result: null };
}

function spawnLargeOrder(state: SimState, day: number, tick: number): void {
  const offer = state.campaign?.business.expansion?.offer;
  const rule = BUSINESS_EXPANSION_V1.large;
  if (offer == null || largeOrderDispatchDay(offer) !== day || offer.batch !== null || tick !== rule.tick) return;
  if (state.config.orderEndStep !== null && state.step >= state.config.orderEndStep) return;
  const firstOrder = state.orderBase + state.orders.length;
  for (let i = 0; i < offer.count; i++) {
    addOrder(state, {
      merchant: offer.shop, building: offer.building, line: LARGE_ORDER_LINE, portion: 1,
      prepSteps: Math.round(nextRange(state.rng.business, PREP_MIN_SECONDS, PREP_MAX_SECONDS) * STEPS_PER_SECOND),
      amountMultiplier: rule.amountMultiplier,
    });
  }
  offer.batch = { day, shop: offer.shop, tier: 1, trial: false, firstOrder, total: offer.count };
}

export function businessDayStart(state: SimState, day: number): void {
  const campaign = state.campaign;
  if (campaign === null) return;
  businessExpansionDayStart(state, day);
  campaign.business.lines.forEach((info, line) => {
    const rule = BUSINESS_LINES[line];
    if (rule?.enabled !== true) return;
    if (info.phase === 'locked' && (line === AFTERNOON_TEA_LINE || line === LATE_NIGHT_LINE)) {
      const office = campaign.districts[DISTRICT_OFFICE];
      const eligible = line === AFTERNOON_TEA_LINE
        ? office?.open === true && office.star >= BUSINESS_V1.afternoonTeaStars
        : (campaign.progress?.onTime ?? 0) >= BUSINESS_V1.lateNightOnTime;
      if (eligible) {
        info.openDay = day;
        info.phase = 'trial';
        businessTip(state, 'businessOpened', { line, count: BUSINESS_V1.trialCount });
      }
    }
    if (line === GROUP_MEAL_LINE && info.phase === 'locked' && info.openDay !== null && info.openDay <= day) {
      const scheduled = groupMealTrialDay(campaign.business, day);
      if (scheduled > day) {
        info.openDay = scheduled;
        return;
      }
      const candidates = campaign.shopOpen.flatMap((open, shop) => {
        const dish = shopDishKind(state.config.city, shop);
        return open && dish !== undefined && rule.dishes.includes(dish) ? [shop] : [];
      });
      shuffleInPlace(state.rng.business, candidates);
      info.candidates = candidates.slice(0, BUSINESS_V1.candidates);
      info.phase = 'trial';
      info.trialDay = day;
      businessTip(state, 'businessOpened', { line, count: BUSINESS_V1.trialCount });
    }
    applyBusinessChange(state, info, line, day);
  });
}

function participatingShops(state: SimState, dishes: readonly string[]): number[] {
  return state.campaign?.shopOpen.flatMap((open, shop) => {
    const dish = shopDishKind(state.config.city, shop);
    return open && dish !== undefined && (dishes.length === 0 || dishes.includes(dish)) ? [shop] : [];
  }) ?? [];
}

export function businessHasShops(state: SimState, line: number): boolean {
  const rule = BUSINESS_LINES[line];
  return rule !== undefined && participatingShops(state, rule.dishes).length > 0;
}

/** 每次交付为两到三单，等所有写字楼都分到一批后才重新选择。 */
function teaBuildings(state: SimState, count: number): number[] {
  const all = [...(state.world.buildingsByDistrict[DISTRICT_OFFICE] ?? [])];
  if (all.length === 0) return [];
  shuffleInPlace(state.rng.business, all);
  const buildings: number[] = [];
  for (let i = 0; buildings.length < count; i++) {
    const left = count - buildings.length;
    const size = left === 4 ? 2 : Math.min(3, left);
    const building = all[i % all.length] as number;
    for (let j = 0; j < size; j++) buildings.push(building);
  }
  return buildings;
}

/**
 * 急送业务送往的医院：地图里有医院，并且它所在的片区已经开通时，返回它的楼编号，否则 -1。
 * 原城和水乡的地图没有医院，急送单按普通的办法选楼，随机数的用法也相同。
 */
function expressHospital(state: SimState): number {
  const index = mapForCity(state.config.city).buildings.findIndex((building) => building.kind === 'hospital');
  const building = state.world.buildings[index];
  return building !== undefined && state.campaign?.districts[building.district]?.open === true ? index : -1;
}

/** 离医院最近的几家已开张的店里随机选一家，距离相同取编号小的。 */
function shopNearHospital(state: SimState, shops: readonly number[], hospital: number): number {
  const place = state.world.buildings[hospital] as { x: number; y: number };
  const near = shops
    .map((shop) => ({ shop, d: dist(place.x, place.y, (state.world.merchants[shop] as { x: number }).x, (state.world.merchants[shop] as { y: number }).y) }))
    .sort((a, b) => a.d - b.d || a.shop - b.shop)
    .slice(0, MOUNTAIN_EXPRESS_HOSPITAL_SHOPS);
  return (near[nextInt(state.rng.business, near.length)] as { shop: number }).shop;
}

function staggeredOrders(state: SimState, line: number, schedule: BusinessSchedule): BusinessArrival[] {
  const rule = BUSINESS_LINES[line];
  if (rule?.duration === undefined) return [];
  const shops = participatingShops(state, rule.dishes);
  if (shops.length === 0) return [];
  const tea = line === AFTERNOON_TEA_LINE;
  const buildings = tea ? teaBuildings(state, schedule.count) : [];
  if (tea && buildings.length === 0) return [];
  const night = line === LATE_NIGHT_LINE;
  const crossCount = night && state.campaign?.districts[DISTRICT_CAMPUS]?.open === true
    ? Math.round(schedule.count * BUSINESS_V1.lateNightCrossShare) : 0;
  const cross = night ? Array.from({ length: schedule.count }, (_, i) => i < crossCount) : [];
  if (night) shuffleInPlace(state.rng.business, cross);
  const available = state.world.buildings.flatMap((building, index) =>
    state.campaign?.districts[building.district]?.open === true ? [index] : []);
  const planned: BusinessArrival[] = [];
  const hospital = line === EXPRESS_LINE ? expressHospital(state) : -1;
  for (let i = 0; i < schedule.count; i++) {
    const drawn = shops[nextInt(state.rng.business, shops.length)] as number;
    // 地图里有医院时，一部分急送单送往医院，店取离医院最近的几家
    const toHospital = hospital >= 0 && nextFloat(state.rng.business) < MOUNTAIN_EXPRESS_HOSPITAL_SHARE;
    const shop = toHospital ? shopNearHospital(state, shops, hospital) : drawn;
    const district = state.world.merchants[shop]?.district;
    const separate = line === CROSS_DISTRICT_LINE || cross[i] === true;
    const targets = toHospital ? [hospital] : tea ? buildings : available.filter((id) =>
      (state.world.buildings[id]?.district !== district) === separate);
    if (targets.length === 0) continue;
    const merchant = state.world.merchants[shop];
    if (line === EXPRESS_LINE && merchant !== undefined && !toHospital) {
      targets.sort((a, b) => {
        const first = state.world.buildings[a]!;
        const second = state.world.buildings[b]!;
        return dist(merchant.x, merchant.y, first.x, first.y) - dist(merchant.x, merchant.y, second.x, second.y);
      });
    }
    const near = line === EXPRESS_LINE ? Math.min(4, targets.length) : targets.length;
    const building = tea ? targets[i] : targets[nextInt(state.rng.business, near)];
    if (building === undefined) continue;
    const tick = rule.tick + Math.floor(i * rule.duration / schedule.count);
    if (state.config.orderEndStep !== null && schedule.day * DAY_STEPS + tick >= state.config.orderEndStep) break;
    const prep = nextRange(state.rng.business, PREP_MIN_SECONDS, PREP_MAX_SECONDS);
    planned.push({ tick, shop, building, prepSteps: Math.round(prep * STEPS_PER_SECOND) });
  }
  return planned;
}

function addBusinessOrder(state: SimState, line: number, arrival: BusinessArrival, priceMultiplier: number): number {
  return addOrder(state, {
    merchant: arrival.shop, building: arrival.building, prepSteps: arrival.prepSteps,
    line, portion: 1, amountMultiplier: priceMultiplier,
  }).id;
}

/** 团餐会在同一步发出多份；其他业务仍按原来的逐份日程出票。 */
function spawnPlannedOrders(state: SimState, line: number, batch: BusinessBatch | null, tick: number, priceMultiplier: number): void {
  if (batch?.day !== dayOf(state.step) || batch.planned === undefined || batch.orderIds === undefined) return;
  let arrival = batch.planned[batch.orderIds.length];
  while (arrival?.tick === tick) {
    batch.orderIds.push(addBusinessOrder(state, line, arrival, priceMultiplier));
    arrival = batch.planned[batch.orderIds.length];
  }
}

function spawnStaggered(state: SimState, line: number, info: BusinessLineState, tick: number): void {
  const rule = BUSINESS_LINES[line];
  if (rule?.duration === undefined || tick < rule.tick || tick >= rule.tick + rule.duration) return;
  if (info.batch === null && tick === rule.tick) {
    const schedule = businessSchedule(state, line);
    if (schedule === null) return;
    const planned = staggeredOrders(state, line, schedule);
    if (planned.length === 0) return;
    info.batch = {
      day: schedule.day, shop: null, tier: info.tier, trial: schedule.trial,
      total: planned.length, firstOrder: state.orderBase + state.orders.length, planned, orderIds: [],
    };
    if (schedule.trial) {
      info.trialDay = null;
      info.trialResult = null;
    }
  }
  spawnPlannedOrders(state, line, info.batch, tick, rule.priceMultiplier);
}

function groupMealArrivals(state: SimState, info: BusinessLineState, tick: number): void {
  const rule = BUSINESS_LINES[GROUP_MEAL_LINE]!;
  if (tick === OPERATING_WEEK_MEAL_SECOND_TICK) {
    spawnPlannedOrders(state, GROUP_MEAL_LINE, info.batch, tick, rule.priceMultiplier);
    return;
  }
  if (tick !== rule.tick) return;
  const schedule = businessSchedule(state, GROUP_MEAL_LINE);
  if (schedule?.shop == null || info.batch?.day === schedule.day) return;
  const nBuildings = schedule.trial ? 1 : (rule.tiers[info.tier - 1]?.buildings ?? 1);
  const district = state.campaign?.districts[DISTRICT_OFFICE]?.open === true ? DISTRICT_OFFICE : DISTRICT_OLD;
  const available = [...(state.world.buildingsByDistrict[district] ?? [])];
  const selected: number[] = [];
  for (let i = 0; i < nBuildings; i++) {
    const index = nextInt(state.rng.business, available.length);
    const building = available.splice(index, 1)[0];
    if (building === undefined) return;
    selected.push(building);
  }
  const firstOrder = state.orderBase + state.orders.length;
  const splitAt = schedule.splitAt;
  const first: BusinessArrival[] = [];
  const later: BusinessArrival[] = [];
  const portionsPerBuilding = Math.floor(schedule.count / selected.length);
  const extraPortions = schedule.count % selected.length;
  let portion = 0;
  for (const [index, building] of selected.entries()) {
    const count = portionsPerBuilding + Number(index < extraPortions);
    for (let i = 0; i < count; i++) {
      const prepSteps = Math.round(nextRange(state.rng.business, PREP_MIN_SECONDS, PREP_MAX_SECONDS) * STEPS_PER_SECOND);
      // 交替分装，两个批次都能覆盖多栋楼，且保留同一份单的出餐时间和目的地。
      const second = splitAt !== undefined && portion % 2 === 1;
      const arrival = { tick: second ? splitAt : tick, shop: schedule.shop, building, prepSteps };
      if (splitAt !== undefined) (second ? later : first).push(arrival);
      else addBusinessOrder(state, GROUP_MEAL_LINE, arrival, rule.priceMultiplier);
      portion += 1;
    }
  }
  info.batch = {
    day: schedule.day, shop: schedule.shop, tier: info.tier, trial: schedule.trial, firstOrder, total: schedule.count,
    ...(splitAt === undefined ? {} : { planned: [...first, ...later], orderIds: [] }),
  };
  if (splitAt !== undefined) spawnPlannedOrders(state, GROUP_MEAL_LINE, info.batch, tick, rule.priceMultiplier);
  if (schedule.trial) {
    info.trialDay = null;
    info.trialResult = null;
  }
}

export function businessArrivals(state: SimState): void {
  const campaign = state.campaign;
  if (campaign === null) return;
  const tick = state.step % DAY_STEPS;
  campaign.business.lines.forEach((info, line) => {
    const rule = BUSINESS_LINES[line];
    if (rule?.enabled !== true) return;
    if (line === GROUP_MEAL_LINE) groupMealArrivals(state, info, tick);
    else spawnStaggered(state, line, info, tick);
  });
  if (campaign.business.expansion !== undefined) spawnLargeOrder(state, dayOf(state.step), tick);
  southMarketFairArrivals(state);
  districtActivityArrivals(state);
}

function batchResult(state: SimState, batch: BusinessBatch): { result: BusinessResult; resolved: number } {
  let onTime = 0;
  let resolved = 0;
  for (let i = 0; i < batch.total; i++) {
    const id = batch.orderIds === undefined ? batch.firstOrder + i : batch.orderIds[i];
    const order = id === undefined ? undefined : orderById(state, id);
    if (order === undefined || resultStep(order) < 0) continue;
    resolved += 1;
    if (order.tDeliver >= 0 && order.tDeliver - order.tOrder <= orderPromiseSteps(order)) onTime += 1;
  }
  return { result: { day: batch.day, total: batch.total, onTime }, resolved };
}

function regularResultCanSettle(state: SimState, batch: BusinessBatch, resolved: number, line: number): boolean {
  const last = batch.planned?.at(-1);
  return resolved === batch.total || last === undefined
    || state.step > batch.day * DAY_STEPS + last.tick + orderPromiseSteps({ line });
}

function finishBusinessTrial(state: SimState, info: BusinessLineState, line: number, result: BusinessResult): void {
  info.trialResult = result;
  const passed = result.onTime >= result.total - 1;
  const autoSign = passed && info.trialSign === 'requested' && allowsTrialAutoSign(line);
  delete info.trialSign;
  if (passed) info.phase = 'ready';
  const tip: BusinessTip = { line, count: result.total, onTime: result.onTime };
  if (autoSign) {
    if (businessReservedSlots(state) < businessSlotLimit(state)) {
      activateBusinessContract(info, null, dayOf(state.step) + 1);
      tip.trialSign = 'signed';
    } else {
      info.trialSign = 'slotsFull';
      tip.trialSign = 'slotsFull';
    }
  }
  businessTip(state, passed ? 'businessTrialPassed' : 'businessTrialFailed', tip);
}

export function businessTrials(state: SimState): void {
  settleSouthMarketFair(state);
  settleDistrictActivity(state);
  const offer = state.campaign?.business.expansion?.offer;
  if (offer?.batch != null && offer.result === null) {
    const { result, resolved } = batchResult(state, offer.batch);
    if (resolved === result.total) offer.result = result;
  }
  state.campaign?.business.lines.forEach((info, line) => {
    const batch = info.batch;
    if (batch === null) return;
    const crossesDay = batch.day < dayOf(state.step);
    if (!crossesDay && (!batch.trial || info.trialResult !== null)) return;
    const { result, resolved } = batchResult(state, batch);
    if (batch.trial) {
      if (resolved < result.total) return;
      if (info.trialResult === null) finishBusinessTrial(state, info, line, result);
    } else if (!regularResultCanSettle(state, batch, resolved, line)) {
      return;
    }
    if (!crossesDay) return;
    const row = state.campaign?.days.find((record) => record.day === batch.day)?.business.find((record) => record.line === line);
    if (row !== undefined) {
      row.onTime = result.onTime;
      delete row.pending;
      if (!batch.trial) finishBusinessResult(state, info, batch, result, row);
    }
    info.batch = null;
    applyBusinessChange(state, info, line, dayOf(state.step));
  });
}

function finishBusinessResult(state: SimState, info: BusinessLineState, batch: BusinessBatch, result: BusinessResult, row: BusinessDayRecord): void {
  const { line } = row;
  if (info.recent.at(-1)?.day !== result.day - 1) {
    info.goodDays = 0;
    info.badDays = 0;
  }
  info.recent = [...info.recent.slice(-1), result];
  const good = batch.tier === info.maxTier && 100 * result.onTime >= BUSINESS_V1.goodPct * result.total;
  const bad = 100 * result.onTime < BUSINESS_V1.badPct * result.total;
  info.goodDays = good ? info.goodDays + 1 : 0;
  info.badDays = bad ? info.badDays + 1 : 0;
  if (info.goodDays >= BUSINESS_V1.streakDays && info.maxTier < BUSINESS_V1.standardTiers) {
    info.maxTier += 1;
    info.goodDays = 0;
    row.event = 'tierUnlocked';
    row.eventTier = info.maxTier;
    businessTip(state, 'businessTierUnlocked', { line, tier: info.maxTier });
  } else if (info.badDays >= BUSINESS_V1.streakDays) {
    info.badDays = 0;
    const paused = batch.tier === 1;
    if (paused) info.phase = 'paused';
    else info.tier = batch.tier - 1;
    if (info.pending !== null) {
      info.pending.tier = Math.min(info.tier, info.pending.tier);
      info.pending.paused = paused || info.pending.paused;
    }
    row.event = paused ? 'paused' : 'downgraded';
    row.eventTier = paused ? null : info.tier;
    businessTip(state, paused ? 'businessPaused' : 'businessDowngraded', { line, tier: info.tier });
  }
}

export function settleBusiness(state: SimState, day: number): BusinessDayRecord[] {
  const rows: BusinessDayRecord[] = [];
  state.campaign?.business.lines.forEach((info, line) => {
    const batch = info.batch;
    if (batch === null || batch.day !== day) return;
    const { result, resolved } = batchResult(state, batch);
    const row: BusinessDayRecord = { line, tier: batch.trial ? null : batch.tier, total: result.total, onTime: result.onTime, event: null, eventTier: null };
    rows.push(row);
    if (batch.planned !== undefined && (batch.trial ? resolved < result.total : !regularResultCanSettle(state, batch, resolved, line))) {
      row.pending = true;
      return;
    }
    info.batch = null;
    if (batch.trial) return;
    finishBusinessResult(state, info, batch, result, row);
  });
  const offer = state.campaign?.business.expansion?.offer;
  if (offer?.batch?.day === day) {
    const { result } = batchResult(state, offer.batch);
    offer.result = result;
    rows.push({ line: LARGE_ORDER_LINE, tier: null, total: result.total, onTime: result.onTime, event: null, eventTier: null });
  }
  return rows;
}
