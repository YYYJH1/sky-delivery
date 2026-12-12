// 结局之前的事件：第二个片区开通之后第 3 天起，每 3 天一次，按下雨、店庆、业务突增轮换。事件所在的高峰里下单的订单只计入升星，不计入掉星。
// 结局之后的事件、大单和商务专员不变。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { CityId } from '../src/content/cities_v1.ts';
import { STR } from '../src/content/strings.zh.ts';
import {
  AMOUNT_BASE, AMOUNT_PER_DISTANCE, BIG_ORDER_MULTIPLIER, BUSINESS_EVENTS_V1, BUSINESS_EXPANSION_V1, BUSINESS_LINES, BUSINESS_V1, DAY_STEPS, EVENING_WINDOW,
  GROUP_MEAL_LINE, NOON_WINDOW,
  activeBusinessEvent, advance, businessSchedule, campaignArrivals, dayOf, decideStar, districtNote, eventSchedule, fleetFlightSpeed, hashState, protectedRanges,
  settleDay, tallyResults,
} from '../src/core/index.ts';
import type { BusinessEvent, ResultCounts, SimState } from '../src/core/index.ts';
import { businessArrivals, businessDayStart, isEarlyEventDay } from '../src/core/campaign/business.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { businessDayLines, businessPanelView, earlyEventView, eventStarsProtected } from '../src/ui/business.ts';
import { latestDayEnd } from '../src/ui/tickets.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import { playGame } from '../tools/autoplay-lib.ts';
import { campaignOf, dayRecordStub, expectRejected, must, outcomeOrder, quietState, withMoney } from './campaign-helpers.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const OPEN_DAY = 4;
const CITIES: readonly (CityId | undefined)[] = [undefined, 'waterTown', 'mountain'];
const cityName = (city: CityId | undefined): string => city ?? 'original';

/** 第二个片区在第 OPEN_DAY 天开通的经营档，用开通命令开，所以留下了开通的日子。 */
function openedCity(city?: CityId, overrides: { orderEndStep?: number | null } = {}): SimState {
  const state = withMoney(quietState({ ...(city === undefined ? {} : { city }), ...overrides }));
  campaignOf(state).opening.orders = [0, 1, 2, 3, 4]; // 开局的五张固定订单当作已经出现
  state.step = OPEN_DAY * DAY_STEPS + 10;
  campaignOf(state).districts[0]!.star = 3;
  must(state, { type: 'openDistrict', district: 1 });
  return state;
}

/** 做第 day 天开始时业务的日程。 */
function startDay(state: SimState, day: number): void {
  state.step = day * DAY_STEPS;
  businessDayStart(state, day);
}

/** 从第 from 天走到第 to 天，每天开始时记下明天的预报。 */
function forecasts(state: SimState, from: number, to: number): BusinessEvent[] {
  const found: BusinessEvent[] = [];
  for (let day = from; day <= to; day++) {
    startDay(state, day);
    const tomorrow = eventSchedule(state)?.tomorrow;
    if (tomorrow != null && tomorrow.day === day + 1) found.push(structuredClone(tomorrow));
  }
  return found;
}

/** 让团餐业务处在已签约、今天已经出单的状态。 */
function signGroupMeal(state: SimState): void {
  Object.assign(campaignOf(state).business.lines[GROUP_MEAL_LINE]!, { phase: 'active', startDay: OPEN_DAY, tier: 1, shop: 0 });
}

/** 临时打开或关掉内容表里「事件所在的高峰不计入降星」的开关，run 跑完之后恢复。 */
function withProtection<T>(on: boolean, run: () => T): T {
  const table = BUSINESS_EVENTS_V1 as { protectStars: boolean };
  const before = table.protectStars;
  table.protectStars = on;
  try {
    return run();
  } finally {
    table.protectStars = before;
  }
}

describe('结局之前的事件：排期', () => {
  it('内容表：第二个片区开通之后 3 天起，每 3 天一次', () => {
    expect(BUSINESS_EVENTS_V1).toMatchObject({ firstAfterDays: 3, interval: 3, protectStars: true });
    const days = Array.from({ length: 20 }, (_, day) => day).filter((day) => isEarlyEventDay(OPEN_DAY, day));
    expect(days).toEqual([7, 10, 13, 16, 19]);
  });

  it.each(CITIES.map((city) => [cityName(city), city] as const))('%s：开通后第 3 天起每 3 天一次，其余的日子没有事件，预报在前一天', (_name, city) => {
    const state = openedCity(city);
    expect(campaignOf(state).business.officeOpenedDay).toBe(OPEN_DAY);
    const eventDays: number[] = [];
    const forecastDays: number[] = [];
    for (let day = OPEN_DAY + 1; day <= OPEN_DAY + 16; day++) {
      startDay(state, day);
      const schedule = eventSchedule(state);
      if (schedule?.today?.day === day) eventDays.push(day);
      if (schedule?.tomorrow?.day === day + 1) forecastDays.push(day + 1);
      if (schedule?.today != null) expect(schedule.today.day).toBe(day);
    }
    const expected = [3, 6, 9, 12, 15].map((n) => OPEN_DAY + n);
    expect(forecastDays).toEqual(expected);
    expect(eventDays).toEqual(expected);
    expect(campaignOf(state).business.expansion).toBeUndefined();
  });

  it('开通之前和开通后的头两天没有事件日程这一项，第一次预报时才出现', () => {
    const state = openedCity();
    const business = campaignOf(state).business;
    startDay(state, OPEN_DAY + 1);
    expect(business.events).toBeUndefined();
    startDay(state, OPEN_DAY + 2);
    expect(business.events).toMatchObject({ today: null, tomorrow: { kind: 'rain', day: OPEN_DAY + 3 }, last: 'rain' });
  });

  it('没有开通记录的局面不排事件：调试参数直接打开片区的局面', () => {
    const state = withMoney(quietState());
    campaignOf(state).districts[1]!.open = true;
    expect(campaignOf(state).business.officeOpenedDay).toBeNull();
    const before = JSON.stringify(campaignOf(state).business);
    for (let day = 1; day <= 20; day++) startDay(state, day);
    expect(campaignOf(state).business.events).toBeUndefined();
    expect(campaignOf(state).business.expansion).toBeUndefined();
    expect(JSON.stringify(campaignOf(state).business)).toBe(before);
  });

  it('同一天的日程重复做，事件和轮换记录不变', () => {
    const state = openedCity();
    startDay(state, OPEN_DAY + 2);
    const once = JSON.stringify(campaignOf(state).business.events);
    startDay(state, OPEN_DAY + 2);
    expect(JSON.stringify(campaignOf(state).business.events)).toBe(once);
    startDay(state, OPEN_DAY + 3);
    const today = JSON.stringify(campaignOf(state).business.events);
    startDay(state, OPEN_DAY + 3);
    expect(JSON.stringify(campaignOf(state).business.events)).toBe(today);
    expect(eventSchedule(state)?.today).toMatchObject({ kind: 'rain', day: OPEN_DAY + 3 });
  });

  it('没有签下业务时轮换下雨和店庆，业务突增跳过', () => {
    const state = openedCity();
    const kinds = forecasts(state, OPEN_DAY + 1, OPEN_DAY + 25).map((event) => event.kind);
    expect(kinds).toEqual(['rain', 'festival', 'rain', 'festival', 'rain', 'festival', 'rain', 'festival']);
  });

  it('签下业务之后轮换里加业务突增，突增落在已签的业务上', () => {
    const state = openedCity();
    signGroupMeal(state);
    const events = forecasts(state, OPEN_DAY + 1, OPEN_DAY + 19);
    expect(events.map((event) => event.kind)).toEqual(['rain', 'festival', 'businessSurge', 'rain', 'festival', 'businessSurge']);
    for (const event of events) {
      if (event.kind !== 'businessSurge') continue;
      const rule = BUSINESS_LINES[GROUP_MEAL_LINE]!;
      expect(event).toMatchObject({ line: GROUP_MEAL_LINE, start: rule.tick, end: rule.tick + (rule.duration ?? 1) });
    }
  });

  it('暂停或安排解约的业务不会被选中，业务突增也不会排给还没开始出单的业务', () => {
    const state = openedCity();
    const line = campaignOf(state).business.lines[GROUP_MEAL_LINE]!;
    signGroupMeal(state);
    line.pending = { day: OPEN_DAY + 20, shop: 0, tier: 1, paused: false, end: true };
    expect(forecasts(state, OPEN_DAY + 1, OPEN_DAY + 13).map((event) => event.kind)).toEqual(['rain', 'festival', 'rain', 'festival']);
    line.pending = null;
    line.startDay = OPEN_DAY + 100;
    expect(forecasts(state, OPEN_DAY + 14, OPEN_DAY + 19).map((event) => event.kind)).toEqual(['rain', 'festival']);
    line.startDay = OPEN_DAY;
    line.phase = 'paused';
    expect(forecasts(state, OPEN_DAY + 20, OPEN_DAY + 25).map((event) => event.kind)).toEqual(['rain', 'festival']);
  });

  it('中途签下或解约业务，轮换接着上一次事件往下排，不会连着出现同一种', () => {
    const state = openedCity();
    const kinds: BusinessEvent['kind'][] = [];
    const line = campaignOf(state).business.lines[GROUP_MEAL_LINE]!;
    for (let day = OPEN_DAY + 1; day <= OPEN_DAY + 40; day++) {
      // 每隔几天换一次签约状态
      if (day === OPEN_DAY + 8) signGroupMeal(state);
      if (day === OPEN_DAY + 19) line.phase = 'paused';
      if (day === OPEN_DAY + 25) signGroupMeal(state);
      startDay(state, day);
      const tomorrow = eventSchedule(state)?.tomorrow;
      if (tomorrow != null && tomorrow.day === day + 1) kinds.push(tomorrow.kind);
    }
    expect(kinds.length).toBeGreaterThanOrEqual(11);
    kinds.slice(1).forEach((kind, i) => expect(kind, `第 ${i + 2} 个事件`).not.toBe(kinds[i]));
    // 业务在第 OPEN_DAY + 8 天签下，第 OPEN_DAY + 9 天的事件在第 8 天预报，那时它接在店庆之后
    expect(kinds.slice(0, 4)).toEqual(['rain', 'festival', 'businessSurge', 'rain']);
  });

  it('事件的位置只由种子和日期决定，不占订单和业务的随机数', () => {
    const a = openedCity();
    const b = openedCity();
    forecasts(a, OPEN_DAY + 1, OPEN_DAY + 14);
    forecasts(b, OPEN_DAY + 1, OPEN_DAY + 14);
    expect(campaignOf(a).business.events).toEqual(campaignOf(b).business.events);
    expect(a.rng).toEqual(openedCity().rng);
  });

  it('结局前不开放商务专员、一次性大单和新业务', () => {
    const state = openedCity();
    forecasts(state, OPEN_DAY + 1, OPEN_DAY + 10);
    expect(campaignOf(state).business.events).toBeDefined();
    expect(campaignOf(state).business.lines).toHaveLength(BUSINESS_V1.lines.length);
    expect(businessPanelView(state)?.expansion).toBeUndefined();
    expectRejected(state, { type: 'hireBusinessSpecialist' }, 'businessSpecialistLocked');
  });
});

describe('结局之前的事件：效果', () => {
  /** 在第 day 天放一件事件，今天生效。 */
  function withToday(state: SimState, event: BusinessEvent): void {
    state.step = event.day * DAY_STEPS;
    campaignOf(state).business.events = { today: event, tomorrow: null };
  }

  it('下雨：时段里飞行速度乘 0.92，订单单价乘 1.2，时段之外照常', () => {
    const state = openedCity(undefined, { orderEndStep: null });
    const day = OPEN_DAY + 3;
    const rain: BusinessEvent = { kind: 'rain', day, start: 700, end: 700 + BUSINESS_EXPANSION_V1.rainDuration };
    withToday(state, rain);
    const speed = fleetFlightSpeed(state);
    expect(activeBusinessEvent(state)).toBeNull();
    state.step = day * DAY_STEPS + rain.start;
    expect(activeBusinessEvent(state)).toEqual(rain);
    expect(fleetFlightSpeed(state)).toBeCloseTo(speed * BUSINESS_EXPANSION_V1.rainSpeed);
    state.step = day * DAY_STEPS + rain.end;
    expect(activeBusinessEvent(state)).toBeNull();
    expect(fleetFlightSpeed(state)).toBe(speed);
    // 时段里来的订单加价
    for (let tick = rain.start; tick < rain.end; tick++) {
      state.step = day * DAY_STEPS + tick;
      campaignArrivals(state);
    }
    expect(state.orders.length).toBeGreaterThan(0);
    for (const order of state.orders) {
      expect(order.amount).toBeCloseTo((AMOUNT_BASE + AMOUNT_PER_DISTANCE * order.dMB) * (order.portion === 2 ? BIG_ORDER_MULTIPLIER : 1) * BUSINESS_EXPANSION_V1.rainPrice);
    }
  });

  it('店庆：时段里这家店每来一单多出两单，别的店不变', () => {
    const state = openedCity(undefined, { orderEndStep: null });
    const day = OPEN_DAY + 6;
    const festival: BusinessEvent = { kind: 'festival', day, start: 600, end: 1500, shop: 0 };
    withToday(state, festival);
    const ordinary = structuredClone(state);
    campaignOf(ordinary).business.events = { today: null, tomorrow: null };
    for (let tick = festival.start; tick < festival.end; tick++) {
      state.step = ordinary.step = day * DAY_STEPS + tick;
      campaignArrivals(state);
      campaignArrivals(ordinary);
    }
    const plain = ordinary.orders.filter(({ merchant }) => merchant === festival.shop).length;
    expect(plain).toBeGreaterThan(0);
    expect(state.orders.filter(({ merchant }) => merchant === festival.shop)).toHaveLength(plain * (1 + BUSINESS_EXPANSION_V1.festivalExtraOrders));
    expect(state.orders.filter(({ merchant }) => merchant !== festival.shop)).toHaveLength(ordinary.orders.length - plain);
  });

  it('业务突增：当天这条业务多出约四分之一的订单，别的业务和别的日子不变', () => {
    const state = openedCity(undefined, { orderEndStep: null });
    signGroupMeal(state);
    const day = OPEN_DAY + 9;
    const rule = BUSINESS_LINES[GROUP_MEAL_LINE]!;
    const base = rule.tiers[0]!.count;
    state.step = day * DAY_STEPS;
    expect(businessSchedule(state, GROUP_MEAL_LINE)?.count).toBe(base);
    withToday(state, { kind: 'businessSurge', day, start: rule.tick, end: rule.tick + 1, line: GROUP_MEAL_LINE });
    expect(businessSchedule(state, GROUP_MEAL_LINE)?.count).toBe(base + Math.max(1, Math.round(base * BUSINESS_EXPANSION_V1.surgeExtraShare)));
    state.step = day * DAY_STEPS + rule.tick;
    businessArrivals(state);
    expect(campaignOf(state).business.lines[GROUP_MEAL_LINE]!.batch?.total).toBe(base + Math.max(1, Math.round(base * BUSINESS_EXPANSION_V1.surgeExtraShare)));
    state.step = (day + 1) * DAY_STEPS;
    expect(businessSchedule(state, GROUP_MEAL_LINE)?.count).toBe(base);
  });
});

describe('结局之前的事件：预报和界面', () => {
  it('前一天的日结记下明天的事件，日结小票写明日的事件，日程纸条写今日和明日的事件，今天的事件在时间轴上标出时段', () => {
    const state = openedCity();
    startDay(state, OPEN_DAY + 2);
    const rain = eventSchedule(state)!.tomorrow!;
    expect(rain).toMatchObject({ kind: 'rain', day: OPEN_DAY + 3 });
    expect(earlyEventView(state)).toEqual({ notices: [expect.stringMatching(/^明日 .+有雨/), STR.business.eventStarNote], mark: null });
    expect(computeUiData(state)?.events?.notices).toHaveLength(2);
    state.step = (OPEN_DAY + 3) * DAY_STEPS;
    const record = settleDay(state, OPEN_DAY + 2);
    expect(record.businessNotice).toEqual(rain);
    expect(businessDayLines(record).at(-1)).toMatch(/^明日 .+有雨/);
    expect(latestDayEnd(state)?.business.slice(-2)).toEqual([expect.stringMatching(/^明日 .+有雨/), STR.business.eventStarNote]);
    businessDayStart(state, OPEN_DAY + 3);
    state.step += 10;
    expect(earlyEventView(state)).toEqual({
      notices: [expect.stringMatching(/^今日 .+有雨/), STR.business.eventStarNote],
      mark: { at: rain.start / DAY_STEPS, endAt: rain.end / DAY_STEPS },
    });
    expect(computeUiData(state)?.events).toEqual(earlyEventView(state));
    // 事件日之后的一天，纸条上没有字
    startDay(state, OPEN_DAY + 4);
    expect(earlyEventView(state)).toEqual({ notices: [], mark: null });
  });

  it('店庆和业务突增的预报写店名和业务名', () => {
    const state = openedCity();
    signGroupMeal(state);
    forecasts(state, OPEN_DAY + 1, OPEN_DAY + 5);
    expect(earlyEventView(state)?.notices[0]).toMatch(/^明日 .+店庆/);
    forecasts(state, OPEN_DAY + 6, OPEN_DAY + 8);
    expect(earlyEventView(state)?.notices[0]).toMatch(/^明日 \d+:\d+，.+预计多约四分之一的订单/);
  });

  it('没有排过事件时纸条上没有这一项', () => {
    const state = openedCity();
    expect(earlyEventView(state)).toBeNull();
    expect(computeUiData(state)?.events).toBeNull();
  });
});

describe('结局之前的事件：与结局之后衔接', () => {
  /** 一局走到第 day 天开始，结局在那一天的日结里达成。ending 的日子是 day。 */
  function atEnding(day: number): SimState {
    const state = openedCity();
    forecasts(state, OPEN_DAY + 1, day - 1);
    const campaign = campaignOf(state);
    for (const district of campaign.districts) Object.assign(district, { open: true, star: 4 });
    campaign.ending = { step: day * DAY_STEPS, days: day, orders: 100 };
    return state;
  }

  it('结局那一天已经预报的事件接到业务扩展里照常发生，事件日程这一项随之撤掉', () => {
    const day = OPEN_DAY + 6;
    const state = atEnding(day);
    const forecast = structuredClone(campaignOf(state).business.events!.tomorrow!);
    expect(forecast).toMatchObject({ kind: 'festival', day });
    startDay(state, day);
    const business = campaignOf(state).business;
    expect(business.events).toBeUndefined();
    expect(business.expansion).toMatchObject({ specialistHired: false, today: forecast });
    expect(activeBusinessEvent(state, day * DAY_STEPS + forecast.start)).toEqual(forecast);
    expect(business.lines).toHaveLength(BUSINESS_LINES.length);
    // 结局之后的第一个事件顺延到这场事件之后第 3 天，仍是下雨，然后照旧每 3 天一次
    expect(business.expansion!.tomorrow).toBeNull();
    const after: BusinessEvent[] = [];
    for (let d = day + 1; d <= day + 7; d++) {
      startDay(state, d);
      const tomorrow = business.expansion!.tomorrow;
      if (tomorrow !== null) after.push(tomorrow);
    }
    expect(after.map(({ kind, day: at }) => [kind, at])).toEqual([['rain', day + BUSINESS_EVENTS_V1.interval], ['festival', day + 2 * BUSINESS_EVENTS_V1.interval]]);
  });

  it('结局那一天没有预报的事件时，业务扩展与以前一样从空的开始', () => {
    const day = OPEN_DAY + 7;
    const state = atEnding(day);
    expect(campaignOf(state).business.events!.tomorrow).toBeNull();
    startDay(state, day);
    const business = campaignOf(state).business;
    expect(business.events).toBeUndefined();
    expect(business.expansion).toMatchObject({ sinceDay: day, today: null, tomorrow: { kind: 'rain', day: day + 1 } });
  });

  it('结局之后事件仍按业务扩展排：第 4 天店庆，第 7 天业务突增，纸条和预报由业务面板给出，结局前的纸条数据为空', () => {
    const day = OPEN_DAY + 7;
    const state = atEnding(day);
    const kinds: string[] = [];
    for (let d = day; d <= day + 8; d++) {
      startDay(state, d);
      const tomorrow = campaignOf(state).business.expansion?.tomorrow;
      if (tomorrow == null) continue;
      kinds.push(tomorrow.kind);
      // 预报由业务面板里的业务扩展给出，结局前的纸条数据为空
      expect(earlyEventView(state)).toBeNull();
      expect(businessPanelView(state)?.expansion?.notices[0]).toMatch(/^明日 /);
    }
    // 没有已签的业务时，轮换里的业务突增排成店庆
    expect(kinds).toEqual(['rain', 'festival', 'festival']);
  });

  it.each(CITIES.map((city) => [cityName(city), city] as const))('%s：自动玩家打到结局，结局前每三天一次，结局那天由业务扩展接手', (_name, city) => {
    const seen: { day: number; tomorrow: number | null; source: 'events' | 'expansion' }[] = [];
    const track: { opened: number | null; endingDay: number | null } = { opened: null, endingDay: null };
    const { state } = playGame('balanced', 42, {
      city, days: city === undefined ? 30 : 36, expanded: true, newCareer: true, dailyRewards: true,
      onStep: (s) => {
        if (s.step % DAY_STEPS !== 1) return;
        const business = s.campaign!.business;
        track.opened ??= business.officeOpenedDay;
        track.endingDay ??= s.campaign!.ending?.days ?? null;
        const schedule = business.expansion ?? business.events;
        if (schedule === undefined) return;
        seen.push({ day: dayOf(s.step), tomorrow: schedule.tomorrow?.day ?? null, source: business.expansion === undefined ? 'events' : 'expansion' });
      },
    });
    const { opened, endingDay } = track;
    expect(opened).not.toBeNull();
    // 结局前预报的事件都落在开通后第 3 天起的 3 的倍数的日子上
    const days = [...new Set(seen.filter((row) => row.source === 'events').flatMap((row) => (row.tomorrow === null ? [] : [row.tomorrow])))];
    expect(days.length).toBeGreaterThanOrEqual(2);
    for (const day of days) expect((day - opened! - BUSINESS_EVENTS_V1.firstAfterDays) % BUSINESS_EVENTS_V1.interval).toBe(0);
    expect(eventSchedule(state)).toBeDefined();
    if (endingDay !== null) {
      const first = seen.find((row) => row.source === 'expansion');
      expect(first?.day).toBe(endingDay);
      expect(days.every((day) => day <= endingDay)).toBe(true);
      expect(campaignOf(state).business.events).toBeUndefined();
    }
  }, 120_000);
});

describe('结局之前的事件：存档和旧档', () => {
  function roundTrip(state: SimState): SimState {
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    return loaded.state;
  }

  it('有事件日程的存档能存能读，状态和哈希都不变，读进来的接着往下走与不存档的逐步相同', () => {
    const state = openedCity(undefined, { orderEndStep: null });
    campaignOf(state).opening.done = true;
    forecasts(state, OPEN_DAY + 1, OPEN_DAY + 3);
    startDay(state, OPEN_DAY + 5);
    expect(campaignOf(state).business.events).toMatchObject({ today: null, tomorrow: { kind: 'festival', day: OPEN_DAY + 6 }, last: 'festival' });
    const loaded = roundTrip(state);
    expect(loaded.campaign!.business.events).toEqual(campaignOf(state).business.events);
    expect(hashState(loaded)).toBe(hashState(state));
    state.step = (OPEN_DAY + 5) * DAY_STEPS + 1;
    loaded.step = state.step;
    advance(state, 2 * DAY_STEPS);
    advance(loaded, 2 * DAY_STEPS);
    expect(hashState(loaded)).toBe(hashState(state));
    expect(eventSchedule(loaded)?.today).toBeNull();
    expect(campaignOf(loaded).business.events?.last).toBe('festival');
  });

  it('事件日程的字段有毛病会被拦下：种类不认识，今天的事件缺字段', () => {
    const state = openedCity();
    forecasts(state, OPEN_DAY + 1, OPEN_DAY + 3);
    const bad = (edit: (events: Record<string, unknown>) => void): boolean => {
      const saved = serializeSave(state, 0);
      if (!saved.ok) throw new Error(saved.reason.message);
      const save = JSON.parse(saved.text) as { state: { campaign: { business: { events: Record<string, unknown> } } } };
      edit(save.state.campaign.business.events);
      return parseSave(JSON.stringify(save)).ok;
    };
    expect(bad(() => undefined)).toBe(true);
    expect(bad((events) => { events.last = 'wind'; })).toBe(false);
    expect(bad((events) => { events.tomorrow = { kind: 'rain', day: 1 }; })).toBe(false);
    expect(bad((events) => { delete events.today; })).toBe(false);
  });

  it('版本 8 的旧档读进来：没有事件日程，读档的那天和之前的事件日不补，从之后第一个预报得出的事件日起排', () => {
    const text = gunzipSync(readFileSync(join(HERE, 'fixtures', 'save-v8-campaign.json.gz'))).toString('utf8');
    const loaded = parseSave(text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    const state = loaded.state;
    const business = campaignOf(state).business;
    expect(business.officeOpenedDay).toBe(3);
    expect(business.events).toBeUndefined();
    expect(dayOf(state.step)).toBe(9);
    const found: { day: number; kind: string }[] = [];
    let last = '';
    for (let day = 10; day <= 16; day++) {
      advance(state, day * DAY_STEPS + 1 - state.step);
      const schedule = business.events;
      const tomorrow = schedule?.tomorrow;
      if (tomorrow != null && `${tomorrow.day}` !== last) {
        found.push({ day: tomorrow.day, kind: tomorrow.kind });
        last = `${tomorrow.day}`;
      }
    }
    // 开通日是第 3 天：事件日是 6、9、12、15。读档那天是 9，所以从 12 起排，轮换从下雨开始
    expect(found).toEqual([{ day: 12, kind: 'rain' }, { day: 15, kind: 'festival' }]);
  });

  it('旧档里已有业务扩展（结局之后）的存档不受影响：没有事件日程，事件仍由业务扩展排', () => {
    const text = gunzipSync(readFileSync(join(HERE, 'fixtures', 'save-v7-campaign.json.gz'))).toString('utf8');
    const loaded = parseSave(text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    const state = loaded.state;
    expect(campaignOf(state).business.expansion).toBeDefined();
    advance(state, 2 * DAY_STEPS);
    expect(campaignOf(state).business.events).toBeUndefined();
    expect(eventSchedule(state)).toBe(campaignOf(state).business.expansion);
  });
});

describe('结局之前的事件：事件所在的高峰里下单的订单只计升星，不计掉星', () => {
  const counts = (n: number, onTime: number, cancelled = 0): ResultCounts => ({ n, onTime, late: n - onTime - cancelled, cancelled });
  const rain = (day: number, start: number): BusinessEvent => ({ kind: 'rain', day, start, end: start + BUSINESS_EXPANSION_V1.rainDuration });

  /** 到第 day 天结束时的局面：前面每一天都有日结记录，前一天的记录里预报了第 day 天的事件 event。写字楼区四星，保星线是三星的条件（准时率 75%，取消率低于 8%）。 */
  function stateWithForecast(day: number, event: BusinessEvent | null, forecastDay = day): SimState {
    const state = quietState({ orderEndStep: null });
    const campaign = campaignOf(state);
    for (let d = 0; d < day; d++) campaign.days.push(dayRecordStub(d));
    if (event !== null) campaign.days[forecastDay - 1]!.businessNotice = event;
    Object.assign(campaign.districts[1]!, { open: true, star: 4 });
    state.step = day * DAY_STEPS + 2000;
    return state;
  }

  /** 事件的高峰里下单的 late 张都超时，事件的高峰之外下单的 early 张都准时，第 day 天和前一天里各占一部分。 */
  function addOrders(state: SimState, day: number, inPeak: { late: number; peak: { start: number } }, outside: number): void {
    for (let i = 0; i < inPeak.late; i++) {
      const tOrder = day * DAY_STEPS + inPeak.peak.start + 10 + i;
      outcomeOrder(state, { district: 1, tOrder, delivered: tOrder + 400 });
    }
    for (let i = 0; i < outside; i++) {
      const tOrder = (day - 1) * DAY_STEPS + 1600 + i;
      outcomeOrder(state, { district: 1, tOrder, delivered: tOrder + 200 });
    }
  }

  it('划出的订单区间：事件所在的高峰整段，业务突增取出单的时段，只算统计范围里这两天的事件，结局之后不划', () => {
    const day = 7;
    expect(protectedRanges(stateWithForecast(day, null), day)).toEqual([]);
    expect(protectedRanges(stateWithForecast(day, rain(day, 700)), day)).toEqual([[day * DAY_STEPS + NOON_WINDOW.start, day * DAY_STEPS + NOON_WINDOW.end]]);
    expect(protectedRanges(stateWithForecast(day, rain(day, 2300)), day)).toEqual([[day * DAY_STEPS + EVENING_WINDOW.start, day * DAY_STEPS + EVENING_WINDOW.end]]);
    const surge: BusinessEvent = { kind: 'businessSurge', day, start: 1650, end: 1950, line: 1 };
    expect(protectedRanges(stateWithForecast(day, surge), day)).toEqual([[day * DAY_STEPS + 1650, day * DAY_STEPS + 1950]]);
    // 前一天的事件在第 day 天的统计范围里（前一天的日结记录之前一天预报它）
    const yesterday = rain(day - 1, 700);
    expect(protectedRanges(stateWithForecast(day, yesterday, day - 1), day)).toEqual([[(day - 1) * DAY_STEPS + NOON_WINDOW.start, (day - 1) * DAY_STEPS + NOON_WINDOW.end]]);
    // 再早的事件不在范围里
    expect(protectedRanges(stateWithForecast(day, rain(day - 2, 700), day - 2), day)).toEqual([]);
    // 结局之后事件由业务扩展排，规则不适用
    const ended = stateWithForecast(day, rain(day, 700));
    campaignOf(ended).business.expansion = { sinceDay: 3, specialistHired: false, today: null, tomorrow: null, offer: null };
    expect(protectedRanges(ended, day)).toEqual([]);
    expect(withProtection(false, () => protectedRanges(stateWithForecast(day, rain(day, 700)), day))).toEqual([]);
  });

  it('统计时跳过下单的步落在区间里的订单，别的订单照常计', () => {
    const day = 5;
    const state = stateWithForecast(day, rain(day, 700));
    addOrders(state, day, { late: 6, peak: NOON_WINDOW }, 14);
    const from = (day - 1) * DAY_STEPS;
    const to = (day + 1) * DAY_STEPS;
    expect(tallyResults(state, from, to)[1]).toMatchObject({ n: 20, onTime: 14, late: 6 });
    expect(tallyResults(state, from, to, protectedRanges(state, day))[1]).toMatchObject({ n: 14, onTime: 14, late: 0 });
  });

  it('日结：去掉事件的高峰之后其余订单达到保星线，日结不记未达到。不给规则时，按全部订单没有达到保星线，要记一次', () => {
    const day = 5;
    const build = (): SimState => {
      const state = stateWithForecast(day, rain(day, 700));
      addOrders(state, day, { late: 30, peak: NOON_WINDOW }, 40);
      state.step = (day + 1) * DAY_STEPS;
      return state;
    };
    const kept = withProtection(true, () => settleDay(build(), day).districts.find((line) => line.district === 1));
    expect(kept).toMatchObject({ kind: 'starKept', star: 4, n: 70, onTime: 40 });
    const missed = withProtection(false, () => settleDay(build(), day).districts.find((line) => line.district === 1));
    expect(missed).toMatchObject({ kind: 'dropByOnTime', star: 4, n: 70, onTime: 40 });
  });

  it('日结：事件的高峰之外的订单也没有达到保星线时照常记，连续两次照常掉星', () => {
    const day = 5;
    const state = stateWithForecast(day, rain(day, 700));
    addOrders(state, day, { late: 30, peak: NOON_WINDOW }, 0);
    // 事件的高峰之外下单的 40 张，只有 20 张准时
    for (let i = 0; i < 40; i++) {
      const tOrder = (day - 1) * DAY_STEPS + 1600 + i;
      outcomeOrder(state, { district: 1, tOrder, delivered: tOrder + (i < 20 ? 200 : 400) });
    }
    state.step = (day + 1) * DAY_STEPS;
    const record = settleDay(state, day);
    expect(record.districts.find((line) => line.district === 1)).toMatchObject({ kind: 'dropByOnTime', n: 70, onTime: 20 });
    expect(campaignOf(state).rating[1]!.misses).toBe(1);
  });

  it('日结：事件的高峰之外的订单不够 10 张时不凭它放过，升星仍按全部订单算', () => {
    const day = 5;
    const sparse = stateWithForecast(day, rain(day, 700));
    addOrders(sparse, day, { late: 30, peak: NOON_WINDOW }, 6);
    sparse.step = (day + 1) * DAY_STEPS;
    expect(settleDay(sparse, day).districts.find((line) => line.district === 1)?.kind).toBe('dropByOnTime');
    // 全部订单达到升星线时照常升星
    const good = stateWithForecast(day, rain(day, 700));
    Object.assign(campaignOf(good).districts[1]!, { star: 3 });
    for (let i = 0; i < 30; i++) {
      const tOrder = day * DAY_STEPS + NOON_WINDOW.start + 10 + i;
      outcomeOrder(good, { district: 1, tOrder, delivered: tOrder + 200 });
    }
    good.step = (day + 1) * DAY_STEPS;
    expect(settleDay(good, day).districts.find((line) => line.district === 1)).toMatchObject({ kind: 'starUp', star: 4 });
  });

  it('decideStar：只有给了排除之后的统计才放过', () => {
    const all = counts(70, 40);
    expect(decideStar(4, 0, 0, all).kind).toBe('dropByOnTime');
    expect(decideStar(4, 0, 0, all, counts(40, 40))).toMatchObject({ kind: 'starKept', misses: 0 });
    expect(decideStar(4, 1, 0, all, counts(40, 40))).toMatchObject({ kind: 'starKept', misses: 0, star: 4 });
    expect(decideStar(4, 1, 0, all)).toMatchObject({ kind: 'starDown', star: 3 });
    expect(decideStar(4, 1, 0, all, counts(40, 20))).toMatchObject({ kind: 'starDown', star: 3 });
    expect(decideStar(4, 1, 0, all, counts(9, 9))).toMatchObject({ kind: 'starDown', star: 3 });
    // 升星只看全部订单：排除之后的统计达到升星线也不升，全部订单达到升星线则照常升
    expect(decideStar(4, 0, 0, counts(100, 70), counts(60, 60)).kind).toBe('starKept');
    expect(decideStar(4, 0, 0, counts(100, 93), counts(60, 40)).kind).toBe('starUp');
  });

  it('片区纸条：日结不会掉星时不写掉星的提示', () => {
    const day = 5;
    const build = (): SimState => {
      const state = stateWithForecast(day, rain(day, 700));
      campaignOf(state).rating[1]!.misses = 1;
      addOrders(state, day, { late: 30, peak: NOON_WINDOW }, 40);
      return state;
    };
    expect(withProtection(true, () => districtNote(build(), 1).kind)).toBe('toNextStar');
    expect(withProtection(false, () => districtNote(build(), 1).kind)).toBe('dropByOnTime');
  });

  it('界面写「不计入降星」的条件在事件划出区间、结局之后和内容表关掉三种局面里都同 protectedRanges 一致', () => {
    const day = 7;
    const state = stateWithForecast(day, rain(day, 700));
    expect(protectedRanges(state, day)).not.toEqual([]);
    expect(eventStarsProtected(state)).toBe(true);
    withProtection(false, () => {
      expect(protectedRanges(state, day)).toEqual([]);
      expect(eventStarsProtected(state)).toBe(false);
    });
    const ended = stateWithForecast(day, rain(day, 700));
    campaignOf(ended).business.expansion = { sinceDay: 3, specialistHired: false, today: null, tomorrow: null, offer: null };
    expect(protectedRanges(ended, day)).toEqual([]);
    expect(eventStarsProtected(ended)).toBe(false);
  });
});

describe('结局之前的事件：日程纸条和日结小票写「不计入降星」', () => {
  const KINDS = ['rain', 'festival', 'businessSurge'] as const;
  const noteOf = (kind: BusinessEvent['kind']): string => (kind === 'businessSurge' ? STR.business.surgeStarNote : STR.business.eventStarNote);
  const NOTES: readonly string[] = [STR.business.eventStarNote, STR.business.surgeStarNote];

  it('两条说明的文字', () => {
    expect(STR.business.eventStarNote).toBe('该场高峰不计入降星');
    expect(STR.business.surgeStarNote).toBe('该批订单不计入降星');
  });

  /** 团餐已签时业务突增才排得进轮换。返回轮换到 kind 的预报日（事件日的前一天）。这一天的业务日程已经做过，明日的预报就是这个事件。 */
  function forecastDay(kind: BusinessEvent['kind']): { state: SimState; day: number; event: BusinessEvent } {
    const state = openedCity(undefined, { orderEndStep: null });
    signGroupMeal(state);
    for (let day = OPEN_DAY + 1; day <= OPEN_DAY + 30; day++) {
      startDay(state, day);
      const event = eventSchedule(state)?.tomorrow;
      if (event != null && event.kind === kind) return { state, day, event: structuredClone(event) };
    }
    throw new Error(`没有排到 ${kind}`);
  }

  it.each(KINDS)('%s：预报日和事件日的日程纸条上，事件那一条的下面另起一条说明', (kind) => {
    const { state, day, event } = forecastDay(kind);
    const forecast = earlyEventView(state);
    expect(forecast?.notices).toEqual([expect.stringMatching(/^明日 /), noteOf(kind)]);
    expect(computeUiData(state)?.events?.notices).toEqual(forecast?.notices);
    startDay(state, day + 1);
    state.step += 10;
    expect(eventSchedule(state)?.today).toEqual(event);
    expect(earlyEventView(state)?.notices).toEqual([expect.stringMatching(/^今日 /), noteOf(kind)]);
    // 事件日过去之后纸条上没有字
    startDay(state, day + 2);
    expect(earlyEventView(state)).toEqual({ notices: [], mark: null });
  });

  it.each(KINDS)('%s：日结小票上明日预报那一行的下面另起一行说明', (kind) => {
    const { state, day, event } = forecastDay(kind);
    state.step = (day + 1) * DAY_STEPS;
    const record = settleDay(state, day);
    expect(record.businessNotice).toEqual(event);
    expect(latestDayEnd(state)?.business.slice(-2)).toEqual([expect.stringMatching(/^明日 /), noteOf(kind)]);
    expect(latestDayEnd(state)?.business.filter((line) => NOTES.includes(line))).toHaveLength(1);
    expect(businessDayLines(record).at(-1)).toMatch(/^明日 /);
    expect(businessDayLines(record, undefined, true).at(-1)).toBe(noteOf(kind));
  });

  it('结局之后的事件，业务面板的日程纸条和日结小票都不写', () => {
    const day = OPEN_DAY + 7;
    const state = openedCity(undefined, { orderEndStep: null });
    signGroupMeal(state);
    forecasts(state, OPEN_DAY + 1, day - 1);
    const campaign = campaignOf(state);
    for (const district of campaign.districts) Object.assign(district, { open: true, star: 4 });
    campaign.ending = { step: day * DAY_STEPS, days: day, orders: 100 };
    startDay(state, day);
    expect(campaign.business.expansion).toBeDefined();
    expect(eventStarsProtected(state)).toBe(false);
    expect(earlyEventView(state)).toBeNull();
    const notices = businessPanelView(state)?.expansion?.notices ?? [];
    expect(notices.length).toBeGreaterThan(0);
    for (const note of NOTES) expect(notices).not.toContain(note);
    // 业务扩展里明日有预报。日结记下它。小票上只有预报那一行。
    expect(campaign.business.expansion!.tomorrow).not.toBeNull();
    state.step = (day + 1) * DAY_STEPS;
    const record = settleDay(state, day);
    expect(record.businessNotice).toBeDefined();
    const lines = latestDayEnd(state)?.business ?? [];
    expect(lines.at(-1)).toMatch(/^明日 /);
    for (const note of NOTES) expect(lines).not.toContain(note);
  });

  it('内容表 protectStars 为假时两处都不写', () => {
    const { state, day } = forecastDay('rain');
    withProtection(false, () => {
      expect(eventStarsProtected(state)).toBe(false);
      expect(earlyEventView(state)?.notices).toEqual([expect.stringMatching(/^明日 /)]);
      state.step = (day + 1) * DAY_STEPS;
      settleDay(state, day);
      const lines = latestDayEnd(state)?.business ?? [];
      expect(lines.at(-1)).toMatch(/^明日 /);
      for (const note of NOTES) expect(lines).not.toContain(note);
    });
  });
});
