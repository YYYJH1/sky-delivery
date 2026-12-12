import { CLOSING, closingMap, runClosing } from '../app/index.ts';
import type { ClosingGroup, ClosingRoof, ClosingSlot } from '../app/index.ts';
import { SHOPS, STR, fmt } from '../content/strings.zh.ts';
import {
  AFTERNOON_TEA_LINE, DAY_STEPS, FESTIVAL_MARKET, festivalMarketOffer, DISTRICT_SOUTH_MARKET, SOUTH_MARKET_FAIR, WEEKEND_MARKET, dayOf, isOriginalCity, mapForCity,
  southFairRules, southMarketFairNextDay, southMarketFairOffer, weekendMarketOffer, weekendWaves,
} from '../core/index.ts';
import type { Command, SimState, SouthMarketFairSlot, WeekendMarketPlan } from '../core/index.ts';
import { wholeMoney } from './money.ts';
import { clockText } from './schedule.ts';

const TEXT = STR.southFair;
const WEEKEND = TEXT.weekend;

export function weekendTime(slot: SouthMarketFairSlot, mode: WeekendMarketPlan['mode']) {
  const [a, b] = weekendWaves(slot, mode);
  const first = clockText(a!.tick);
  return b ? fmt(WEEKEND.splitTimes, { first, second: clockText(b.tick) }) : first;
}

const FESTIVAL = TEXT.festival;
function festivalView(state: SimState) {
  const offer = festivalMarketOffer(state);
  if (!offer) return null;
  const { returnShop, waveSize, required, count, reward } = FESTIVAL_MARKET;
  return {
    label: fmt(FESTIVAL.offer, { day: offer.day + 1 }),
    route: fmt(FESTIVAL.route, { first: SHOPS[offer.shop]!.name, second: SHOPS[returnShop]!.name, count: waveSize }),
    target: fmt(FESTIVAL.target, { required, total: count, reward }),
    relay: state.equipment.airPickup === undefined ? FESTIVAL.trial : state.equipment.airPickup ? FESTIVAL.on : FESTIVAL.off,
  };
}

function weekendView(state: SimState, money: number) {
  if (!weekendMarketOffer(state)) return null;
  const { homes, fee, count, required, reward } = WEEKEND_MARKET;
  const [first, second] = homes.map(id => state.world.buildingsByDistrict[DISTRICT_SOUTH_MARKET]!.indexOf(id) + 1);
  const balance = wholeMoney(money);
  const yesterday = dayOf(state.step) - 1;
  const prior = state.campaign?.days[yesterday];
  const tea = prior?.day === yesterday ? prior.business.find(row => row.line === AFTERNOON_TEA_LINE && !row.pending) : undefined;
  return {
    timing: tea?.total ? fmt(WEEKEND.yesterday, { onTime: tea.onTime, total: tea.total }) : WEEKEND.timing,
    brief: fmt(WEEKEND.brief, { first: first!, second: second!, count, need: required, reward }),
    single: fmt(WEEKEND.single, { count }),
    split: fmt(WEEKEND.split, { count: count / 2 }),
    help: fmt(WEEKEND.help, { fee }),
    pay: fmt(WEEKEND.pay, { fee }),
    affordable: money >= fee,
    balance: fmt(WEEKEND.balance, { balance }),
    charge: money >= fee ? fmt(WEEKEND.charge, { balance, left: wholeMoney(money - fee) })
      : fmt(WEEKEND.short, { balance, need: fee - balance }),
  };
}

export type SouthFairCommand = Extract<Command, { type: 'bookSouthMarketFair' }>;

export function southFairView(state: SimState) {
  const campaign = state.campaign;
  if (!isOriginalCity(state.config.city) || campaign?.districts[DISTRICT_SOUTH_MARKET]?.open !== true) return null;
  const fair = campaign.southMarketFair;
  const offer = southMarketFairOffer(state);
  const nextDay = fair?.result != null && offer === null ? southMarketFairNextDay(state) : null;
  const day = dayOf(state.step);
  const { ticks, required, count, reward } = SOUTH_MARKET_FAIR;
  const booked = southFairRules(fair?.weekend?.mode);
  const night = fair?.weekend?.mode === 'festival';
  const event = night ? FESTIVAL : WEEKEND;
  const when = fair === undefined ? null : fair.weekend ? weekendTime(fair.slot, fair.weekend.mode) : clockText(ticks[fair.slot]);
  const ready = offer === null ? null : {
    day: offer.day,
    weekend: weekendView(state, campaign.money),
    festival: festivalView(state),
    label: fmt(TEXT.offer, { day: offer.day + 1, shop: SHOPS[offer.shop]?.name ?? '' }),
    early: fmt(TEXT.early, { time: clockText(ticks.early) }),
    late: fmt(TEXT.late, { time: clockText(ticks.late) }),
  };
  return {
    district: DISTRICT_SOUTH_MARKET,
    entry: ready?.weekend ? WEEKEND.title : fair?.weekend && fair.result === null ? event.title : fair?.result ? TEXT.resultEntry : TEXT.entry,
    next: night && fair.result === null && fair.orderIds.length <= FESTIVAL_MARKET.waveSize
      ? fmt(FESTIVAL.next, { time: clockText(booked.ticks[fair.slot] + booked.waveEvery), shop: SHOPS[FESTIVAL_MARKET.returnShop]!.name }) : null,
    pickups: night && fair.orderIds.length > FESTIVAL_MARKET.waveSize ? fmt(FESTIVAL.pickups, { count: fair.weekend!.pickups ?? 0 }) : null,
    brief: fmt(TEXT.brief, { need: required, total: count, bonus: reward }),
    ready,
    assisted: fair?.weekend?.assisted !== undefined && fair.day === day && fair.orderIds.length
      ? fmt(WEEKEND.assisted, { count: fair.weekend.assisted }) : null,
    paid: fair?.result === null && fair.weekend?.fee ? fmt(WEEKEND.paid, { fee: fair.weekend.fee }) : null,
    scheduled: fair?.result === null && when !== null ? fmt(fair.weekend ? event.booked : TEXT.scheduled, { day: fair.day + 1, time: when, shop: SHOPS[fair.shop]?.name ?? '' }) : null,
    active: fair?.result === null && fair.day === day ? fmt(TEXT.active, { sent: fair.orderIds.length, total: booked.count }) : null,
    result: fair?.result == null ? null : fmt(fair.weekend ? event.result : TEXT.result, { day: fair.day + 1, onTime: fair.result.onTime, total: fair.result.total, bonus: fair.result.bonus }),
    again: nextDay === null ? null : fmt(TEXT.availableAgain, { day: nextDay + 1 }),
    mark: fair?.day === day && when !== null ? {
      at: booked.ticks[fair.slot] / DAY_STEPS, name: fair.weekend ? event.title : TEXT.entry,
      label: fmt(fair.weekend ? event.mark : TEXT.mark, { time: when }),
    } : null,
  };
}

export type SouthFairView = NonNullable<ReturnType<typeof southFairView>>;

export type { ClosingGroup, ClosingRoof, ClosingSlot };

const roofs = mapForCity('original').roofs;
export const closingPlan = {
  ...CLOSING,
  roofs: { north: roofs[CLOSING.roofs.north]!, south: roofs[CLOSING.roofs.south]! },
  fair: SOUTH_MARKET_FAIR,
};

/** 选址练习只接收这三项选择。画图和试送始终与当前经营局面分开。 */
export function practiceMap(group: ClosingGroup) {
  const map = closingMap(group);
  return {
    stalls: map.stalls.map(({ x, y }) => ({ x, y })),
    homes: map.homes.map(({ id, label, x, y, market }) => ({ id, label, x, y, market })),
  };
}

export function practiceResult(group: ClosingGroup, roof: ClosingRoof, slot: ClosingSlot) {
  return runClosing(group, roof, slot);
}
