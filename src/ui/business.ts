import { AFTERNOON_TEA_LINE, AMOUNT_BASE, AMOUNT_PER_DISTANCE, BREAKFAST_LINE, BUSINESS_EVENTS_V1, BUSINESS_EXPANSION_V1, BUSINESS_LINES, BUSINESS_V1, DAY_STEPS, GROUP_MEAL_LINE, LARGE_ORDER_LINE, STEPS_PER_SECOND, allowsTrialAutoSign, businessMaxTier, businessReservedSlots, businessSchedule, businessShopSeconds, businessSlotLimit, dayOf, eventSchedule, groupMealTrialDay, isOriginalCity, largeOrderDispatchDay, largeOrderExpiresDay, quoteCommand } from '../core/index.ts';
import type { BusinessEvent, Command, DayRecord, SimState } from '../core/index.ts';
import type { CityId } from '../content/cities_v1.ts';
import { STR, fmt, shopsOf } from '../content/strings.ts';
import type { ForecastOption } from './forecast.ts';
import { placeOfBuilding } from './names.ts';
import { failureContext, failureText } from './reasons.ts';
import { clockText } from './schedule.ts';

export type BusinessCommand = Extract<Command, {
  type: 'retryBusinessTrial' | 'signBusiness' | 'setBusinessShop' | 'setBusinessTier' | 'setBusinessPaused' | 'endBusiness' | 'hireBusinessSpecialist' | 'acceptLargeOrder';
}>;

export interface BusinessView {
  readonly line: number;
  readonly name: string;
  readonly description: string | null;
  readonly trial: readonly string[];
  readonly retry: { command: BusinessCommand; label: string } | null;
  readonly autoSign: { command: BusinessCommand; label: string } | null;
  readonly sign: BusinessCommand | null;
  readonly slotsFull: boolean;
  readonly slotsNotice: string | null;
  readonly shops: readonly { id: number; text: string }[];
  readonly recommendedShop: number | null;
  readonly selectedShop: number | null;
  readonly signed: boolean;
  readonly active: readonly string[];
  readonly tiers: readonly { tier: number; label: string; count: string; command: BusinessCommand; forecast: ForecastOption | null }[];
  readonly toggle: { label: string; command: BusinessCommand } | null;
  readonly end: BusinessCommand | null;
  readonly effective: readonly string[];
  readonly mark: { at: number; endAt?: number; splitAt?: number; splitLabel?: string; text: string } | null;
}

export interface BusinessPanelView {
  readonly lines: readonly (BusinessView | null)[];
  readonly slots: string;
  readonly actionTabs: readonly number[];
  readonly initialTab: number;
  readonly expansion?: BusinessExpansionView;
}

export interface BusinessExpansionView {
  readonly staff: { text: string; effect: string; hire: boolean; reason: string | null; reserve: boolean | null; reserveHelp: string | null };
  readonly offer: { day: number; detail: string; payout: string; status: string; accept: boolean; marker: number | null } | null;
  readonly notices: readonly string[];
  readonly eventMark: { at: number; endAt: number } | null;
}

/** 日程纸条上的事件：今天的事件和明天的预报各一行，今天的事件在时间轴上标出时段。 */
export interface EventView {
  readonly notices: readonly string[];
  readonly mark: { at: number; endAt: number } | null;
}

/** 正式团餐的进度取自出发的经营档，练习机队不参与判断。不安排团餐的版本（试玩版）没有这一行。 */
export function mealProgress(state: SimState): string | null {
  if (BUSINESS_LINES[GROUP_MEAL_LINE]?.enabled !== true) return null;
  const business = state.campaign?.business;
  const meal = business?.lines[GROUP_MEAL_LINE];
  if (!business || !meal) return null;
  if (meal.phase === 'locked') {
    if (meal.openDay === null) return null;
    return fmt(TEXT.mealPreview, { day: groupMealTrialDay(business, meal.openDay) + 1, count: BUSINESS_V1.trialCount });
  }
  if (meal.phase === 'ready') return businessReservedSlots(state) >= businessSlotLimit(state)
    ? TEXT.mealFull : TEXT.mealSign;
  if (meal.phase === 'trial') {
    if (meal.trialDay !== null) return fmt(TEXT.mealScheduled, { day: meal.trialDay + 1 });
    if (meal.batch !== null) return TEXT.mealRunning;
    if (meal.trialResult !== null) return TEXT.mealRetry;
  }
  return TEXT.mealCheck;
}

export function businessPanelView(state: SimState): BusinessPanelView | null {
  const lines = state.campaign?.business.lines.map((_, index) => businessView(state, index)) ?? [];
  const firstOpen = lines.findIndex((line) => line !== null);
  if (firstOpen < 0) return null;
  const expansion = expansionView(state, lines);
  const actionTabs = lines.flatMap((line) =>
    line !== null && !line.signed && !line.slotsFull && (line.sign !== null || line.shops.length > 0) ? [line.line] : [],
  );
  // 一次性大单有截止日，优先于没有期限的常规签约。
  if (expansion?.offer?.accept === true) actionTabs.unshift(lines.length);
  return { lines, slots: fmt(TEXT.slots, { used: businessReservedSlots(state), limit: businessSlotLimit(state) }),
    actionTabs, initialTab: actionTabs[0] ?? firstOpen,
    ...(expansion === null ? {} : { expansion }) };
}

export function endingBreakfastTrial(state: SimState): number | null {
  const campaign = state.campaign;
  if (!isOriginalCity(state.config.city) || campaign?.ending == null ||
      campaign.business.lines[BREAKFAST_LINE]?.trialResult !== null) return null;
  return quoteCommand(state, { type: 'retryBusinessTrial', line: BREAKFAST_LINE }).ok ? BUSINESS_V1.trialCount : null;
}

export function businessLineName(line: number): string {
  const name = STR.business.lines[line];
  if (name === undefined) throw new RangeError(`ui: unknown business line ${line}`);
  return name;
}

export function businessTierName(tier: number): string {
  const name = STR.business.tiers[tier - 1];
  if (name === undefined) throw new RangeError(`ui: unknown business tier ${tier}`);
  return name;
}

const TEXT = STR.business;

function eventText(event: BusinessEvent, when: string, city?: CityId): string {
  const start = clockText(event.start);
  const end = clockText(event.end);
  if (event.kind === 'rain') return fmt(TEXT.rainNotice, { when, start, end });
  if (event.kind === 'festival') return fmt(TEXT.festivalNotice, { when, start, end, shop: shopName(event.shop, city) });
  return fmt(TEXT.surgeNotice, { when, time: start, line: businessLineName(event.line) });
}

/**
 * 事件所在的高峰（业务突增是那一批订单的时段）只计入升星、不计入降星的规则现在是否生效。条件同核心 rating.ts 的 protectedRanges：
 * 内容表 BUSINESS_EVENTS_V1.protectStars 为真，还没有业务扩展（结局之前）。
 */
export function eventStarsProtected(state: SimState): boolean {
  const campaign = state.campaign;
  return BUSINESS_EVENTS_V1.protectStars && campaign !== null && campaign.business.expansion === undefined;
}

/** 事件下面写的「不计入降星」。下雨和店庆写所在的那场高峰。业务突增写那一批订单。 */
function starNoteText(event: BusinessEvent): string {
  return event.kind === 'businessSurge' ? TEXT.surgeStarNote : TEXT.eventStarNote;
}

/** 现在的事件日程。还没有排过事件时为 null。starNotes 为真时，每条事件后面另起一条「不计入降星」的说明。 */
function eventView(state: SimState, starNotes: boolean): EventView | null {
  const schedule = eventSchedule(state);
  if (schedule === undefined) return null;
  const day = dayOf(state.step);
  const { today, tomorrow } = schedule;
  const notices: string[] = [];
  const add = (event: BusinessEvent, when: string): void => {
    notices.push(eventText(event, when, state.config.city));
    if (starNotes) notices.push(starNoteText(event));
  };
  if (today?.day === day) add(today, TEXT.today);
  if (tomorrow?.day === day + 1) add(tomorrow, TEXT.tomorrow);
  return { notices, mark: today?.day === day ? { at: today.start / DAY_STEPS, endAt: today.end / DAY_STEPS } : null };
}

/** 结局之前的事件。结局之后的事件在业务面板的 expansion 里，这里为 null。 */
export function earlyEventView(state: SimState): EventView | null {
  return state.campaign?.business.expansion === undefined ? eventView(state, eventStarsProtected(state)) : null;
}

function expansionView(state: SimState, lines: readonly (BusinessView | null)[]): BusinessExpansionView | null {
  const business = state.campaign?.business;
  const expansion = business?.expansion;
  if (expansion === undefined || business === undefined) return null;
  const day = dayOf(state.step);
  const hire = { type: 'hireBusinessSpecialist' } as const;
  const quote = quoteCommand(state, hire);
  const reserveEnabled = state.procurement.reserveSpecialist === true;
  const canReserve = !expansion.specialistHired && state.procurement.hired &&
    (reserveEnabled || (quote.reason === 'notEnoughMoney' && state.procurement.reserve < quote.price));
  const staff = {
    text: expansion.specialistHired ? fmt(TEXT.specialistHired, { staff: TEXT.specialistName })
      : fmt(TEXT.specialistHire, { price: quote.price }),
    effect: fmt(TEXT.specialistEffect, { count: BUSINESS_EXPANSION_V1.extraSlots, days: BUSINESS_EXPANSION_V1.large.interval }),
    hire: !expansion.specialistHired && quote.ok,
    reason: quote.reason === 'notEnoughMoney' ? failureText(quote.reason, failureContext(state, hire, quote.reason)) : null,
    reserve: canReserve ? reserveEnabled : null,
    reserveHelp: canReserve && reserveEnabled ? fmt(STR.procurement.specialistReserveHelp, { price: quote.price }) : null,
  };
  const { offer } = expansion;
  let offerView: BusinessExpansionView['offer'] = null;
  if (offer !== null) {
    const merchant = state.world.merchants[offer.shop]!;
    const building = state.world.buildings[offer.building]!;
    const amount = AMOUNT_BASE + AMOUNT_PER_DISTANCE * Math.hypot(merchant.x - building.x, merchant.y - building.y);
    const rule = BUSINESS_EXPANSION_V1.large;
    const accept = quoteCommand(state, { type: 'acceptLargeOrder', offerDay: offer.day }).ok;
    const dispatch = largeOrderDispatchDay(offer);
    const time = clockText(rule.tick);
    let status: string = TEXT.largeExpired;
    if (offer.result !== null) status = fmt(TEXT.largeResult, { total: offer.result.total, onTime: offer.result.onTime });
    else if (offer.batch !== null) status = TEXT.largeWorking;
    else if (dispatch !== null) {
      const when = dispatch === day ? TEXT.today : dispatch === day + 1 ? TEXT.tomorrow : fmt(TEXT.offerDay, { day: dispatch + 1 });
      status = fmt(TEXT.largeAccepted, { when, time });
    } else if (accept) status = fmt(TEXT.largeInvitation, { deadline: largeOrderExpiresDay(offer), time });
    offerView = {
      day: offer.day,
      detail: fmt(TEXT.largeOffer, { shop: shopName(offer.shop, state.config.city), building: placeOfBuilding(offer.building, state.config.city), count: offer.count }),
      payout: fmt(TEXT.largePayout, { pay: Math.floor(offer.count * rule.amountMultiplier * amount) }),
      status,
      accept,
      marker: dispatch === day ? rule.tick / DAY_STEPS : null,
    };
  }
  const events = eventView(state, false);
  const notices = [...(events?.notices ?? [])];
  const changes = business.lines.flatMap((info, line) => {
    if (info.pending?.day === day + 1) return (lines[line]?.effective ?? []).map((text) => [businessLineName(line), text].join(STR.common.wordGap));
    if (info.phase === 'active' && info.startDay === day + 1) return [[businessLineName(line), TEXT.tomorrowSign].join(STR.common.wordGap)];
    return [];
  });
  if (changes.length > 0) notices.push(fmt(TEXT.tomorrowChanges, { changes: changes.join(TEXT.changeSeparator) }));
  return { staff, offer: offerView, notices, eventMark: events?.mark ?? null };
}

function shopName(shop: number, city?: CityId): string {
  const name = shopsOf(city)[shop]?.name;
  if (name === undefined) throw new RangeError(`ui: unknown business shop ${shop}`);
  return name;
}

export function businessView(state: SimState, line: number = GROUP_MEAL_LINE): BusinessView | null {
  const business = state.campaign?.business.lines[line];
  const config = BUSINESS_LINES[line];
  if (business === undefined || config === undefined || business.phase === 'locked') return null;
  const name = businessLineName(line);
  const group = line === GROUP_MEAL_LINE;
  const schedule = businessSchedule(state, line);
  const trial: string[] = [];
  let retry: BusinessView['retry'] = null;
  let autoSign: BusinessView['autoSign'] = null;
  const signed = business.phase === 'active' || business.phase === 'paused';
  const supportsAutoSign = allowsTrialAutoSign(line);
  const capacityFull = businessReservedSlots(state) >= businessSlotLimit(state);
  const slotsFull = business.phase === 'ready' && capacityFull;

  if (!signed && business.trialResult !== null) {
    const { onTime, total } = business.trialResult;
    trial.push(business.phase === 'ready'
      ? fmt(business.trialSign === 'slotsFull' ? TEXT.trialPassedFull : TEXT.trialPassed, { onTime, total })
      : fmt(TEXT.trialFailed, { onTime, total, need: total - 1 }));
  }
  if (business.phase === 'trial') {
    if (schedule !== null) {
      const scheduled = state.step % DAY_STEPS <= schedule.tick;
      if (scheduled || business.trialResult?.day !== schedule.day) {
        if (schedule.shop !== null) {
          trial.push(fmt(scheduled ? TEXT.trialToday : TEXT.trialRunning, { shop: shopName(schedule.shop, state.config.city), count: schedule.count }));
        } else {
          trial.push(scheduled
            ? fmt(TEXT.trialScheduled, { when: TEXT.today, time: clockText(config.tick), count: schedule.count })
            : fmt(TEXT.trialDispatched, { count: schedule.count }));
        }
      }
    }
    if (business.trialDay !== null && business.trialDay > dayOf(state.step)) {
      trial.push(group ? fmt(TEXT.trialTomorrow, { count: BUSINESS_V1.trialCount })
        : fmt(TEXT.trialScheduled, { when: TEXT.tomorrow, time: clockText(config.tick), count: BUSINESS_V1.trialCount }));
    }
    if (schedule === null && business.batch?.trial === true && business.trialResult === null) {
      trial.push(fmt(TEXT.trialDispatched, { count: business.batch.total }));
    }
    const command = { type: 'retryBusinessTrial', line } as const;
    const quote = quoteCommand(state, command);
    if (quote.ok) {
      retry = { command, label: business.trialResult === null ? TEXT.startTrial : TEXT.retry };
      if (supportsAutoSign) autoSign = { command: { ...command, signAfterTrial: true }, label: TEXT.trialAutoSign };
    }
    if (quote.reason === 'businessShopsClosed') trial.push(STR.reasons.businessShopsClosed);
    if (business.trialSign === 'requested') trial.push(TEXT.trialSignWaiting);
  }

  const active: string[] = [];
  const effective: string[] = [];
  const pending = business.pending;
  const paused = business.phase === 'paused';
  const nextTier = pending?.tier ?? business.tier;
  const nextPaused = pending?.paused ?? paused;
  const maxTier = businessMaxTier(state, line);
  const ending = pending?.end === true;
  const settling = pending !== null && pending.day <= dayOf(state.step);
  if (signed) {
    const tier = businessTierName(business.tier);
    const tierConfig = config.tiers[business.tier - 1];
    if (tierConfig === undefined) throw new RangeError(`ui: unknown business tier configuration ${business.tier}`);
    active.push(group ? fmt(TEXT.signed, { tier, count: tierConfig.count }) : fmt(TEXT.signedWindow, {
      tier, count: tierConfig.count, start: clockText(config.tick), end: clockText(config.tick + (config.duration ?? 0)),
    }));
    if (paused) active.push(TEXT.paused);
    const rates = business.recent.map(({ onTime, total }) => Math.floor(100 * onTime / total));
    const first = rates.at(-2) ?? rates.at(-1);
    const second = rates.length > 1 ? rates.at(-1) : undefined;
    if (first !== undefined) active.push(second === undefined ? fmt(TEXT.recentOne, { first }) : fmt(TEXT.recentTwo, { first, second }));
    if (business.tier === business.maxTier && business.maxTier < BUSINESS_V1.standardTiers) active.push(TEXT.unlockNext);
    active.push(business.tier === 1 ? TEXT.autoPause : TEXT.autoLower);
    if (!ending && !nextPaused && business.startDay === dayOf(state.step) + 1) effective.push(TEXT.tomorrowSign);
    if (settling) effective.push(STR.reasons.businessChangePending);
    else if (ending) effective.push(TEXT.queuedEnd);
    else if (pending !== null) {
      if (pending.shop !== null && pending.shop !== business.shop) effective.push(fmt(TEXT.queuedShop, { shop: shopName(pending.shop, state.config.city) }));
      if (pending.tier !== business.tier) effective.push(fmt(TEXT.queuedTier, { tier: businessTierName(pending.tier) }));
      if (pending.paused !== paused) effective.push(pending.paused ? TEXT.queuedPause : TEXT.queuedResume);
    }
  }
  let recommendedShop: number | null = null;
  let shortest = Infinity;
  const shops = (group && !ending && !settling && (business.phase === 'ready' || signed) ? business.candidates : []).map((id) => {
    const shop = shopName(id, state.config.city);
    const distance = businessShopSeconds(state, id);
    if (!signed && distance !== null && (distance < shortest || (distance === shortest && (recommendedShop === null || id < recommendedShop)))) {
      recommendedShop = id;
      shortest = distance;
    }
    return { id, text: distance === null ? shop : fmt(TEXT.shop, { shop, seconds: distance.toFixed(1) }) };
  });
  const trialSlotNotice = supportsAutoSign && capacityFull && (slotsFull || autoSign !== null || business.trialSign === 'requested');
  // 山城的出单说明按山城的店和片区写
  const inMountain = state.config.city === 'mountain';
  return {
    line,
    name,
    description: group ? null : [inMountain ? TEXT.teaDispatchMountain : TEXT.teaDispatch, state.config.city === 'harbor' ? TEXT.nightDispatchHarbor : inMountain ? TEXT.nightDispatchMountain : TEXT.nightDispatch, TEXT.breakfastDispatch,
      fmt(TEXT.expressDispatch, { seconds: BUSINESS_EXPANSION_V1.expressPromise / STEPS_PER_SECOND }),
      fmt(TEXT.crossDispatch, { seconds: BUSINESS_EXPANSION_V1.crossPromise / STEPS_PER_SECOND })][line - AFTERNOON_TEA_LINE] ?? null,
    trial,
    retry,
    autoSign,
    sign: business.phase === 'ready' && !group ? { type: 'signBusiness', line } : null,
    slotsFull,
    slotsNotice: trialSlotNotice ? TEXT.trialSignSlotsFull : slotsFull ? STR.reasons.businessSlotsFull : null,
    shops,
    recommendedShop,
    selectedShop: pending?.shop ?? business.shop,
    signed,
    active,
    tiers: !signed || ending || settling ? [] : config.tiers.slice(0, maxTier).flatMap(({ count }, index) => {
      const tier = index + 1;
      if (tier === nextTier) return [];
      return [{
        tier,
        label: fmt(TEXT.changeTier, { tier: businessTierName(tier) }),
        count: fmt(TEXT.tierCount, { count }),
        command: { type: 'setBusinessTier', line, tier },
        forecast: nextPaused ? null : { kind: 'businessTier', line, tier },
      }];
    }),
    toggle: !signed || ending || settling ? null : {
      label: nextPaused ? TEXT.resume : TEXT.pause,
      command: { type: 'setBusinessPaused', line, paused: !nextPaused },
    },
    end: signed && !ending && !settling ? { type: 'endBusiness', line } : null,
    effective,
    mark: schedule === null ? null : {
      at: schedule.tick / DAY_STEPS, text: name,
      ...(config.duration === undefined ? {} : { endAt: (schedule.tick + config.duration) / DAY_STEPS }),
      ...(schedule.splitAt === undefined ? {} : {
        splitAt: schedule.splitAt / DAY_STEPS,
        splitLabel: fmt(STR.operatingWeek.mealSchedule, { first: clockText(schedule.tick), second: clockText(schedule.splitAt) }),
      }),
    },
  };
}

export function businessShopCommand(view: BusinessView, shop: number): BusinessCommand {
  return { type: view.signed ? 'setBusinessShop' : 'signBusiness', line: view.line, shop };
}

/** 日结小票上业务的几行。starNote 为真时，明日事件预报的下面另起一行「不计入降星」的说明。starNote 由调用方按 eventStarsProtected 算出。 */
export function businessDayLines(record: DayRecord, city?: CityId, starNote = false): string[] {
  const result = (record.business ?? []).flatMap(({ line, tier, total, onTime, event, eventTier, pending }) => {
    if (line === LARGE_ORDER_LINE) return [fmt(TEXT.largeResult, { onTime, total })];
    const name = businessLineName(line);
    const tierName = tier === null ? TEXT.trialLabel : businessTierName(tier);
    const group = line === GROUP_MEAL_LINE;
    const lines = [pending ? fmt(TEXT.dailyPending, { line: name, tier: tierName, total })
      : group ? fmt(TEXT.daily, { tier: tierName, total, onTime })
      : fmt(TEXT.dailyLine, { line: name, tier: tierName, total, onTime })];
    if (event === 'tierUnlocked' && eventTier !== null) lines.push(group
      ? fmt(TEXT.dayUnlocked, { tier: businessTierName(eventTier) })
      : fmt(TEXT.dayLineUnlocked, { line: name, tier: businessTierName(eventTier) }));
    if (event === 'downgraded' && eventTier !== null) lines.push(group
      ? fmt(TEXT.dayLowered, { tier: businessTierName(eventTier) })
      : fmt(TEXT.dayLineLowered, { line: name, tier: businessTierName(eventTier) }));
    if (event === 'paused') lines.push(group ? TEXT.dayPaused : fmt(TEXT.dayLinePaused, { line: name }));
    return lines;
  });
  if (record.businessNotice !== undefined) {
    result.push(eventText(record.businessNotice, TEXT.tomorrow, city));
    if (starNote) result.push(starNoteText(record.businessNotice));
  }
  return result;
}
