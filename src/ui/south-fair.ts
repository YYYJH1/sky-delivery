import { CLOSING, closingMap, runClosing } from '../app/index.ts';
import type { ClosingGroup, ClosingRoof, ClosingSlot } from '../app/index.ts';
import { SHOPS, STR, fmt } from '../content/strings.zh.ts';
import { DAY_STEPS, DISTRICT_SOUTH_MARKET, SOUTH_MARKET_FAIR, dayOf, isOriginalCity, mapForCity, southMarketFairNextDay, southMarketFairOffer } from '../core/index.ts';
import type { Command, SimState } from '../core/index.ts';
import { clockText } from './schedule.ts';

const TEXT = STR.southFair;

export type SouthFairCommand = Extract<Command, { type: 'bookSouthMarketFair' }>;

export function southFairView(state: SimState) {
  const campaign = state.campaign;
  if (!isOriginalCity(state.config.city) || campaign?.districts[DISTRICT_SOUTH_MARKET]?.open !== true) return null;
  const fair = campaign.southMarketFair;
  const offer = southMarketFairOffer(state);
  const nextDay = fair?.result != null && offer === null ? southMarketFairNextDay(state) : null;
  const day = dayOf(state.step);
  const { ticks, required, count, reward } = SOUTH_MARKET_FAIR;
  const when = fair === undefined ? null : clockText(ticks[fair.slot]);
  const ready = offer === null ? null : {
    day: offer.day,
    label: fmt(TEXT.offer, { day: offer.day + 1, shop: SHOPS[offer.shop]?.name ?? '' }),
    early: fmt(TEXT.early, { time: clockText(ticks.early) }),
    late: fmt(TEXT.late, { time: clockText(ticks.late) }),
  };
  return {
    district: DISTRICT_SOUTH_MARKET,
    brief: fmt(TEXT.brief, { need: required, total: count, bonus: reward }),
    ready,
    scheduled: fair?.result === null && when !== null ? fmt(TEXT.scheduled, { day: fair.day + 1, time: when, shop: SHOPS[fair.shop]?.name ?? '' }) : null,
    active: fair?.result === null && fair.day === day ? fmt(TEXT.active, { sent: fair.orderIds.length, total: count }) : null,
    result: fair?.result == null ? null : fmt(TEXT.result, { day: fair.day + 1, onTime: fair.result.onTime, total: fair.result.total, bonus: fair.result.bonus }),
    again: nextDay === null ? null : fmt(TEXT.availableAgain, { day: nextDay + 1 }),
    mark: fair?.day === day && when !== null ? { at: ticks[fair.slot] / DAY_STEPS, label: fmt(TEXT.mark, { time: when }) } : null,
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
