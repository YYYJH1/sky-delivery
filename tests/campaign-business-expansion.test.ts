import { describe, expect, it } from 'vitest';
import { SHOP_DISH_KINDS_V1 } from '../src/content/shop_kinds_v1.ts';
import {
  AMOUNT_BASE, AMOUNT_PER_DISTANCE, BREAKFAST_LINE, BUSINESS_EXPANSION_V1, BUSINESS_LINES, CROSS_DISTRICT_LINE,
  DAY_STEPS, EXPRESS_LINE, LARGE_ORDER_LINE, OrderStatus, activeBusinessEvent, businessReservedSlots, businessSchedule,
  businessSlotLimit, campaignArrivals, deliverOrder, fleetFlightSpeed, largeOrderDispatchDay, largeOrderExpiresDay, refreshShops, replayOnCopy, settleDay,
} from '../src/core/index.ts';
import { businessArrivals, businessDayStart, businessTrials } from '../src/core/campaign/business.ts';
import type { SimState } from '../src/core/index.ts';
import { waitingTickets } from '../src/render/scene.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { businessDayLines, businessPanelView } from '../src/ui/business.ts';
import { campaignOf, expectRejected, must, quietState, withMoney } from './campaign-helpers.ts';

const day = 18;

function completedCity(): SimState {
  const state = withMoney(quietState({ orderEndStep: null }));
  const campaign = campaignOf(state);
  for (const district of campaign.districts) Object.assign(district, { open: true, star: 4 });
  refreshShops(state);
  state.step = day * DAY_STEPS;
  campaign.ending = { step: state.step, days: day, orders: 1000 };
  businessDayStart(state, day);
  return state;
}

describe('结局后的业务', () => {
  it('旧业务照常，首次结局后才开放新业务和商务专员', () => {
    const legacy = withMoney(quietState());
    businessDayStart(legacy, 1);
    expect(campaignOf(legacy).business.lines).toHaveLength(3);
    expect(campaignOf(legacy).business.expansion).toBeUndefined();
    expectRejected(legacy, { type: 'hireBusinessSpecialist' }, 'businessSpecialistLocked');

    const city = completedCity();
    const campaign = campaignOf(city);
    expect(campaign.business.lines.slice(3).map(({ phase }) => phase)).toEqual(['trial', 'trial', 'trial']);
    expect(businessPanelView(city)?.lines.map((line) => line?.name).slice(3)).toEqual(['早餐', '急送', '跨片区专线']);
    const slots = businessSlotLimit(city);
    const money = campaign.money;
    must(city, { type: 'hireBusinessSpecialist' });
    expect(businessSlotLimit(city)).toBe(slots + BUSINESS_EXPANSION_V1.extraSlots);
    expect(campaign.money).toBe(money - BUSINESS_EXPANSION_V1.specialistPrice);
    expect(businessPanelView(city)?.expansion?.staff).toMatchObject({ text: expect.stringContaining('许文宜'), hire: false });
    expectRejected(city, { type: 'hireBusinessSpecialist' }, 'alreadyOwned');
  });

  it('早餐留在同片区、急送采用 24 秒承诺、跨片区专线只跨片区', () => {
    const state = completedCity();
    const campaign = campaignOf(state);
    const lines = [BREAKFAST_LINE, EXPRESS_LINE, CROSS_DISTRICT_LINE];
    for (const line of lines) must(state, { type: 'retryBusinessTrial', line });
    const start = (day + 1) * DAY_STEPS;
    state.step = start;
    businessDayStart(state, day + 1);
    for (let step = start; step < start + 2800; step++) {
      state.step = step;
      businessArrivals(state);
    }
    for (const line of lines) {
      const rule = BUSINESS_LINES[line]!;
      const orders = state.orders.filter((order) => order.line === line);
      expect(orders).toHaveLength(6);
      for (const order of orders) {
        expect(order.tOrder).toBeGreaterThanOrEqual(start + rule.tick);
        expect(order.tOrder).toBeLessThan(start + rule.tick + rule.duration!);
        const cross = state.world.merchants[order.merchant]!.district !== order.district;
        expect(cross).toBe(line === CROSS_DISTRICT_LINE);
        if (line === BREAKFAST_LINE) expect(rule.dishes).toContain(SHOP_DISH_KINDS_V1[order.merchant]);
      }
    }
    const express = state.orders.filter(({ line }) => line === EXPRESS_LINE);
    const promise = BUSINESS_EXPANSION_V1.expressPromise;
    expect(waitingTickets(state, express[0]!.tOrder + promise + 1).flatMap(({ shown }) => shown)
      .find(({ order }) => order === express[0]!.id)).toMatchObject({ state: 'late', bar: 0 });
    express.forEach((order, i) => deliverOrder(order, order.tOrder + promise + (i < 4 ? 0 : 1)));
    businessTrials(state);
    expect(express[0]!.rev).toBe(express[0]!.amount);
    expect(express.at(-1)!.rev).toBeLessThan(express.at(-1)!.amount);
    expect(campaign.business.lines[EXPRESS_LINE]).toMatchObject({ phase: 'trial', trialResult: { onTime: 4, total: 6 } });
  });

  it('10:30 以后仍能接单，确认次日出餐，不占固定签约名额，也不会重复出单', () => {
    const state = completedCity();
    const campaign = campaignOf(state);
    state.step += BUSINESS_EXPANSION_V1.large.tick + 1;
    must(state, { type: 'hireBusinessSpecialist' });
    const offer = campaign.business.expansion!.offer!;
    expect(offer.day).toBe(day);
    expect(businessPanelView(state)?.expansion?.offer).toMatchObject({
      accept: true, marker: null, status: '第 23 天结束前可接单。接单后次日 10:30 出餐',
    });
    const before = businessReservedSlots(state);
    must(state, { type: 'acceptLargeOrder', offerDay: day });
    expectRejected(state, { type: 'acceptLargeOrder' }, 'largeOrderUnavailable');
    expect(businessReservedSlots(state)).toBe(before);
    expect(offer.dispatchDay).toBe(day + 1);
    expect(businessPanelView(state)?.expansion?.offer).toMatchObject({ accept: false, marker: null, status: '已接单，明日 10:30 出餐' });
    businessArrivals(state);
    expect(state.orders).toHaveLength(0);
    state.step = offer.dispatchDay! * DAY_STEPS + BUSINESS_EXPANSION_V1.large.tick - 1;
    businessArrivals(state);
    expect(state.orders).toHaveLength(0);
    expect(businessPanelView(state)?.expansion?.offer).toMatchObject({
      status: '已接单，今日 10:30 出餐', marker: BUSINESS_EXPANSION_V1.large.tick / DAY_STEPS,
    });
    state.step++;
    businessArrivals(state);
    businessArrivals(state);
    expect(state.orders).toHaveLength(offer.count);
    for (const order of state.orders) {
      expect(order).toMatchObject({ line: LARGE_ORDER_LINE, merchant: offer.shop, building: offer.building, tOrder: state.step });
      expect(order.amount).toBeCloseTo((AMOUNT_BASE + AMOUNT_PER_DISTANCE * order.dMB) * BUSINESS_EXPANSION_V1.large.amountMultiplier);
      deliverOrder(order, order.tOrder + 200);
    }
    businessTrials(state);
    state.step = (day + 2) * DAY_STEPS;
    const record = settleDay(state, day + 1);
    expect(businessDayLines(record)[0]).toBe('一次性大单　准时 12 份，共 12 份');
  });

  it('邀约五日有效，过期后续发，旧按钮无法接下新邀约', () => {
    const state = completedCity();
    const expansion = campaignOf(state).business.expansion!;
    must(state, { type: 'hireBusinessSpecialist' });
    const first = expansion.offer!;
    expect(largeOrderExpiresDay(first)).toBe(day + 5);
    for (let at = day; at < day + 5; at++) {
      state.step = at * DAY_STEPS;
      businessDayStart(state, at);
      expect(expansion.offer).toBe(first);
      expect(businessPanelView(state)?.expansion?.offer?.accept).toBe(true);
    }
    state.step = (day + 5) * DAY_STEPS;
    expectRejected(state, { type: 'acceptLargeOrder', offerDay: first.day }, 'largeOrderUnavailable');
    businessDayStart(state, day + 5);
    expect(expansion.offer).not.toBe(first);
    expect(expansion.offer?.day).toBe(day + 5);
    expectRejected(state, { type: 'acceptLargeOrder', offerDay: first.day }, 'largeOrderUnavailable');
    must(state, { type: 'acceptLargeOrder', offerDay: day + 5 });
    expect(expansion.offer?.dispatchDay).toBe(day + 6);
  });

  it('第五天接单后保留同一批，连续两批的出餐间隔至少四天', () => {
    const state = completedCity();
    const expansion = campaignOf(state).business.expansion!;
    must(state, { type: 'hireBusinessSpecialist' });
    const first = expansion.offer!;
    state.step = (day + 5) * DAY_STEPS - 1;
    must(state, { type: 'acceptLargeOrder' });
    const dispatch = largeOrderDispatchDay(first)!;
    expect(dispatch).toBe(day + 5);
    state.step = dispatch * DAY_STEPS;
    businessDayStart(state, dispatch);
    expect(expansion.offer).toBe(first);
    state.step += BUSINESS_EXPANSION_V1.large.tick;
    businessArrivals(state);
    expect(state.orders).toHaveLength(first.count);
    for (const order of state.orders) deliverOrder(order, order.tOrder + 200);
    state.step = (dispatch + 1) * DAY_STEPS;
    settleDay(state, dispatch);
    for (const at of [dispatch + 1, dispatch + 2]) {
      state.step = at * DAY_STEPS;
      businessDayStart(state, at);
      expect(expansion.offer).toBe(first);
    }
    state.step = (dispatch + 3) * DAY_STEPS;
    businessDayStart(state, dispatch + 3);
    expect(expansion.offer).not.toBe(first);
    must(state, { type: 'acceptLargeOrder' });
    expect(largeOrderDispatchDay(expansion.offer!)).toBe(dispatch + 4);
  });

  it.each([false, true])('读档后按已确认的日期出餐，旧式已接单记录=%s', (legacy) => {
    const state = completedCity();
    must(state, { type: 'hireBusinessSpecialist' });
    must(state, { type: 'acceptLargeOrder' });
    const offer = campaignOf(state).business.expansion!.offer!;
    if (legacy) delete offer.dispatchDay;
    const dispatch = legacy ? day : day + 1;
    const save = serializeSave(state, 0);
    if (!save.ok) throw new Error(save.reason.message);
    const loaded = parseSave(save.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    const next = campaignOf(loaded.state).business.expansion!.offer!;
    expect(next.dispatchDay).toBe(legacy ? undefined : dispatch);
    expect(largeOrderDispatchDay(next)).toBe(dispatch);
    loaded.state.step = dispatch * DAY_STEPS + BUSINESS_EXPANSION_V1.large.tick;
    businessArrivals(loaded.state);
    expect(loaded.state.orders.filter((order) => order.line === LARGE_ORDER_LINE)).toHaveLength(12);
  });

  it('高峰对照副本只复做相同邀约的接单', () => {
    const main = completedCity();
    must(main, { type: 'hireBusinessSpecialist' });
    const same = structuredClone(main);
    const different = structuredClone(main);
    const offer = campaignOf(different).business.expansion!.offer!;
    offer.building = (offer.building + 1) % different.world.buildings.length;
    const accept = { type: 'acceptLargeOrder', offerDay: day } as const;
    must(main, accept);
    expect(replayOnCopy(same, main, accept)).toBe(true);
    expect(campaignOf(same).business.expansion!.offer?.dispatchDay).toBe(day + 1);
    expect(replayOnCopy(different, main, accept)).toBe(false);
    expect(offer.accepted).toBe(false);
  });

  it('雨天、节日和业务增量都先留下次日预告', () => {
    const state = completedCity();
    const expansion = campaignOf(state).business.expansion!;
    const rain = expansion.tomorrow!;
    expect(rain).toMatchObject({ kind: 'rain', day: day + 1 });
    expect(activeBusinessEvent(state)).toBeNull();
    expect(businessPanelView(state)?.expansion?.notices[0]).toMatch(/明日.+有雨/);
    const speed = fleetFlightSpeed(state);
    state.step = (day + 1) * DAY_STEPS;
    const record = settleDay(state, day);
    expect(record.businessNotice).toEqual(rain);
    expect(businessDayLines(record)[0]).toMatch(/明日.+有雨/);
    businessDayStart(state, day + 1);
    state.step += rain.start;
    expect(activeBusinessEvent(state)).toEqual(rain);
    expect(fleetFlightSpeed(state)).toBeCloseTo(speed * BUSINESS_EXPANSION_V1.rainSpeed);
    state.step = (day + 1) * DAY_STEPS + rain.end;
    expect(activeBusinessEvent(state)).toBeNull();
    expect(fleetFlightSpeed(state)).toBe(speed);

    const festivalDay = day + 1 + BUSINESS_EXPANSION_V1.eventInterval;
    state.step = (festivalDay - 1) * DAY_STEPS;
    businessDayStart(state, festivalDay - 1);
    expect(expansion.tomorrow).toMatchObject({ kind: 'festival', day: festivalDay });
    state.step = festivalDay * DAY_STEPS;
    businessDayStart(state, festivalDay);
    const festival = expansion.today!;
    if (festival.kind !== 'festival') throw new Error('expected festival');
    const ordinary = structuredClone(state);
    campaignOf(ordinary).business.expansion!.today = null;
    for (let tick = festival.start; tick < festival.end; tick++) {
      state.step = ordinary.step = festivalDay * DAY_STEPS + tick;
      campaignArrivals(state);
      campaignArrivals(ordinary);
    }
    const plain = ordinary.orders.filter(({ merchant }) => merchant === festival.shop).length;
    expect(plain).toBeGreaterThan(0);
    expect(state.orders.filter(({ merchant }) => merchant === festival.shop)).toHaveLength(plain * 3);
    expect(state.orders.filter(({ merchant }) => merchant !== festival.shop)).toHaveLength(ordinary.orders.length - plain);

    const surgeDay = festivalDay + BUSINESS_EXPANSION_V1.eventInterval;
    const breakfast = campaignOf(state).business.lines[BREAKFAST_LINE]!;
    Object.assign(breakfast, { phase: 'active', startDay: surgeDay, tier: 1 });
    state.step = (surgeDay - 1) * DAY_STEPS;
    businessDayStart(state, surgeDay - 1);
    expect(expansion.tomorrow).toMatchObject({ kind: 'businessSurge', line: BREAKFAST_LINE, day: surgeDay });
    state.step = surgeDay * DAY_STEPS;
    businessDayStart(state, surgeDay);
    expect(businessSchedule(state, BREAKFAST_LINE)?.count).toBe(10);
    state.step += BUSINESS_LINES[BREAKFAST_LINE]!.tick;
    businessArrivals(state);
    expect(state.orders.at(-1)?.status).toBe(OrderStatus.Pending);
    expect(breakfast.batch?.total).toBe(10);
  });
});
