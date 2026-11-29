import { describe, expect, it } from 'vitest';
import {
  DAY_STEPS, DISTRICT_SOUTH_MARKET, EVENING_WINDOW, NOON_WINDOW, PROMISE_STEPS, SOUTH_MARKET_FAIR, addOrder, advance,
  deliverOrder, expandSouthMarket, replayOnCopy, southMarketFairNextDay, southMarketFairOffer,
} from '../src/core/index.ts';
import type { SimState, SouthMarketFairSlot } from '../src/core/index.ts';
import { businessArrivals, businessTrials } from '../src/core/campaign/business.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, expectRejected, must, quietState, withMoney } from './campaign-helpers.ts';

const district = DISTRICT_SOUTH_MARKET;
const { count, cooldown, required, reward, ticks, waveEvery, waveSize } = SOUTH_MARKET_FAIR;
const lastOffset = (count / waveSize - 1) * waveEvery;
const events = (state: SimState) => state.orders.filter((order) => order.southMarketFair === true);

function openMarket(): SimState {
  const state = withMoney(quietState({ orderEndStep: null }));
  state.step = 12 * DAY_STEPS;
  campaignOf(state).ending = { step: state.step, days: 12, orders: 2000 };
  expect(expandSouthMarket(state)).toBe(true);
  expect(southMarketFairOffer(state)).toBeNull();
  must(state, { type: 'openDistrict', district });
  return state;
}

function roundTrip(state: SimState): SimState {
  const saved = serializeSave(state, 0);
  if (!saved.ok) throw new Error(saved.reason.message);
  const loaded = parseSave(saved.text);
  if (!loaded.ok) throw new Error(loaded.reason.message);
  return loaded.state;
}

function book(state: SimState, slot: SouthMarketFairSlot) {
  const offer = southMarketFairOffer(state)!;
  must(state, { type: 'bookSouthMarketFair', day: offer.day, slot });
  return offer;
}

function arriveAt(state: SimState, day: number, tick: number): void {
  state.step = day * DAY_STEPS + tick;
  businessArrivals(state);
}

describe('南岸赶集', () => {
  it('只在经营原城开通南岸后出现，不预约没有来单，两个时段都在晚峰前截止', () => {
    const old = quietState({ orderEndStep: null });
    expect(southMarketFairOffer(old)).toBeNull();
    expect(roundTrip(old).campaign?.southMarketFair).toBeUndefined();
    const water = quietState({ city: 'waterTown', orderEndStep: null });
    expect(southMarketFairOffer(water)).toBeNull();
    const state = openMarket();
    const { day } = southMarketFairOffer(state)!;
    expectRejected(state, { type: 'bookSouthMarketFair', slot: 'early', day: day - 1 }, 'southMarketFairUnavailable');
    expect(ticks.early).toBeGreaterThanOrEqual(NOON_WINDOW.end);
    expect(ticks.late + lastOffset + PROMISE_STEPS).toBeLessThan(EVENING_WINDOW.start);
    for (const tick of Object.values(ticks)) arriveAt(state, day, tick);
    expect(events(state)).toHaveLength(0);
  });

  it('先后场次的路线、出餐时长和报酬一致，发完首批后读档仍只发余下的两批', () => {
    const early = openMarket();
    let late = structuredClone(early);
    const offer = book(early, 'early');
    expect(book(late, 'late')).toEqual(offer);
    expectRejected(late, { type: 'bookSouthMarketFair', slot: 'early', day: offer.day }, 'southMarketFairUnavailable');

    arriveAt(late, offer.day, ticks.late);
    expect(events(late)).toHaveLength(waveSize);
    late = roundTrip(late);
    businessArrivals(late);
    expect(events(late)).toHaveLength(waveSize);
    addOrder(late, { merchant: 0, building: 0, portion: 1, prepSteps: 0 });
    for (const offset of [0, waveEvery, lastOffset]) arriveAt(early, offer.day, ticks.early + offset);
    for (const offset of [waveEvery, lastOffset]) arriveAt(late, offer.day, ticks.late + offset);
    expect(events(early)).toHaveLength(count);
    expect(events(late)).toHaveLength(count);
    expect(events(late).every((order) => order.merchant === offer.shop && order.district === district)).toBe(true);
    const signature = (state: SimState) => events(state).map(({ merchant, building, prepDone, tOrder, amount }) =>
      [merchant, building, prepDone - tOrder, amount]);
    expect(signature(late)).toEqual(signature(early));
    expect(late.rng).toEqual(early.rng);

    const money = campaignOf(late).money;
    events(late).forEach((order, i) => deliverOrder(order, order.tOrder + PROMISE_STEPS + Number(i >= required)));
    late.step += PROMISE_STEPS + 1;
    businessTrials(late);
    expect(campaignOf(late).southMarketFair?.result).toEqual({ onTime: required, total: count, bonus: reward });
    expect(campaignOf(late).money).toBe(money + reward);
    expect(campaignOf(late).income[offer.day]).toBe(reward);
    late = roundTrip(late);
    businessTrials(late);
    expect(campaignOf(late).money).toBe(money + reward);
    expect(campaignOf(late).income[offer.day]).toBe(reward);
    expect(southMarketFairNextDay(late)).toBe(offer.day + cooldown);
    expect(southMarketFairOffer(late)).toBeNull();
    late.step = (offer.day + cooldown - 1) * DAY_STEPS;
    expect(southMarketFairOffer(late)?.day).toBe(offer.day + cooldown);
  });

  it('签约可复做给对照，在最后一份超时前保留待结算，未达标不给奖励', () => {
    const state = openMarket();
    const copy = structuredClone(state);
    const { day } = book(state, 'early');
    expect(replayOnCopy(copy, state, { type: 'bookSouthMarketFair', day, slot: 'early' })).toBe(true);
    expect(campaignOf(copy).southMarketFair).toEqual(campaignOf(state).southMarketFair);
    for (const offset of [0, waveEvery, lastOffset]) arriveAt(state, day, ticks.early + offset);
    const money = campaignOf(state).money;
    state.step += PROMISE_STEPS;
    businessTrials(state);
    expect(campaignOf(state).southMarketFair?.result).toBeNull();
    state.step += 1;
    businessTrials(state);
    expect(campaignOf(state).southMarketFair?.result).toEqual({ onTime: 0, total: count, bonus: 0 });
    expect(campaignOf(state).money).toBe(money);
  });

  it('在正常模拟步中派出真实南岸配送，并结算活动', () => {
    const state = openMarket();
    const station = must(state, { type: 'buildStation', roof: 16 });
    must(state, { type: 'buyDrone', station });
    must(state, { type: 'buyDrone', station });
    const { day } = book(state, 'early');
    state.step = day * DAY_STEPS + ticks.early - 10;
    advance(state, lastOffset + PROMISE_STEPS + 12);
    expect(events(state)).toHaveLength(count);
    expect(events(state).some((order) => order.departed === station && order.tDeliver >= 0)).toBe(true);
    expect(campaignOf(state).southMarketFair?.result?.total).toBe(count);
  });
});
