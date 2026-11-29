import { describe, expect, it } from 'vitest';
import {
  DAY_STEPS, DISTRICT_ACTIVITIES, DISTRICT_SOUTH_MARKET, EVENING_WINDOW, NOON_WINDOW, PROMISE_STEPS, STEPS_PER_SECOND,
  activeDistrictActivityCrew, addOrder, deliverOrder, dispatchRound, districtActivityDonors, districtActivityOffer,
  districtActivityWaves, expandSouthMarket, refreshShops, southMarketFairOffer,
} from '../src/core/index.ts';
import type { DistrictActivityDistrict, DistrictActivityMode, SimState } from '../src/core/index.ts';
import { businessArrivals, businessTrials } from '../src/core/campaign/business.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, expectRejected, must, quietState, withMoney } from './campaign-helpers.ts';

const activityOrders = (state: SimState) => state.orders.filter((order) => order.districtActivity !== undefined);

function endedCity(): SimState {
  const state = withMoney(quietState({ orderEndStep: null }));
  const campaign = campaignOf(state);
  state.step = 12 * DAY_STEPS;
  for (const district of campaign.districts) Object.assign(district, { open: true, star: 4 });
  refreshShops(state);
  campaign.ending = { step: state.step, days: 12, orders: 2000 };
  expect(expandSouthMarket(state)).toBe(true);
  must(state, { type: 'openDistrict', district: DISTRICT_SOUTH_MARKET });
  return state;
}

function reload(state: SimState): SimState {
  const saved = serializeSave(state, 0);
  if (!saved.ok) throw new Error(saved.reason.message);
  const loaded = parseSave(saved.text);
  if (!loaded.ok) throw new Error(loaded.reason.message);
  return loaded.state;
}

function book(state: SimState, district: DistrictActivityDistrict, mode: DistrictActivityMode, donor?: { station: number; count: 1 | 2 }) {
  const offer = districtActivityOffer(state, district)!;
  must(state, { type: 'bookDistrictActivity', district, mode, day: offer.day, donor });
  return offer;
}

function arriveAt(state: SimState, day: number, tick: number): void {
  state.step = day * DAY_STEPS + tick;
  businessArrivals(state);
}

describe('片区活动', () => {
  it('结局后才邀请，每城每个活动日只能报一场，旧南岸预约也占该日', () => {
    for (const city of ['original', 'waterTown'] as const) {
      const state = quietState({ city, orderEndStep: null });
      expect(districtActivityOffer(state, 0)).toBeNull();
      expect(reload(state).campaign?.districtActivity).toBeUndefined();
    }
    const south = endedCity();
    const legacy = southMarketFairOffer(south)!;
    must(south, { type: 'bookSouthMarketFair', day: legacy.day, slot: 'early' });
    const loaded = reload(south);
    expect(loaded.campaign?.southMarketFair).toEqual(south.campaign?.southMarketFair);
    expect(loaded.campaign?.districtActivity).toBeUndefined();
    for (const district of [0, 1, 2]) expect(districtActivityOffer(loaded, district)).toBeNull();

    const other = endedCity();
    const { day } = book(other, 0, 'singleShop');
    expectRejected(other, { type: 'bookSouthMarketFair', day, slot: 'early' }, 'southMarketFairUnavailable');
    expectRejected(other, { type: 'bookDistrictActivity', district: 1, day, mode: 'split' }, 'districtActivityUnavailable');
    expect(southMarketFairOffer(other)).toBeNull();
    arriveAt(loaded, day, DISTRICT_ACTIVITIES[0].tick);
    expect(activityOrders(loaded)).toHaveLength(0);
  });

  it('何晴在老街可从一家或两家店出餐，保留原来的六个地址和出餐时间', () => {
    const single = endedCity();
    const shared = structuredClone(single);
    const offer = book(single, 0, 'singleShop');
    expect(book(shared, 0, 'twoShops')).toEqual(offer);
    for (const state of [single, shared]) arriveAt(state, offer.day, DISTRICT_ACTIVITIES[0].tick);
    expect(activityOrders(single).map((order) => order.merchant)).toEqual(Array(6).fill(offer.shops[0]));
    expect(activityOrders(shared).map((order) => order.merchant)).toEqual([...Array(3).fill(offer.shops[0]), ...Array(3).fill(offer.shops[1])]);
    const signature = (state: SimState) => activityOrders(state).map(({ building, prepDone, tOrder, districtActivity }) => [building, prepDone, tOrder, districtActivity]);
    expect(signature(single)).toEqual(signature(shared));
    expect(single.rng.orders).toEqual(shared.rng.orders);
  });

  it('写字楼分批可跨存档发单，保持一场结算与一份奖金', () => {
    const compact = endedCity();
    let split = structuredClone(compact);
    const { day } = book(compact, 1, 'compact');
    book(split, 1, 'split');
    const config = DISTRICT_ACTIVITIES[1];
    expect(NOON_WINDOW.start - config.splitTick - PROMISE_STEPS).toBeGreaterThanOrEqual(15 * STEPS_PER_SECOND);
    expect(districtActivityWaves({ district: 1, mode: 'split' })).toEqual([{ tick: config.tick, count: 4 }, { tick: config.splitTick, count: 4 }]);

    arriveAt(compact, day, config.tick);
    arriveAt(split, day, config.tick);
    expect(activityOrders(compact)).toHaveLength(8);
    expect(activityOrders(split)).toHaveLength(4);
    split = reload(split);
    businessArrivals(split);
    expect(activityOrders(split)).toHaveLength(4);
    arriveAt(split, day, config.splitTick);
    expect(activityOrders(split)).toHaveLength(8);
    const signature = (state: SimState) => activityOrders(state).map(({ merchant, building, amount, prepDone, tOrder }) => [merchant, building, amount, prepDone - tOrder]);
    expect(signature(split)).toEqual(signature(compact));
    expect(compact.rng).toEqual(split.rng);

    const before = campaignOf(split).money;
    for (const order of activityOrders(split)) deliverOrder(order, order.tOrder + 60);
    split.step += 60;
    businessTrials(split);
    expect(campaignOf(split).districtActivity?.result).toEqual({ total: 8, onTime: 8, crewOnTime: 0, bonus: config.reward });
    split = reload(split);
    businessTrials(split);
    expect(campaignOf(split).money).toBe(before + config.reward);
  });

  it('林晓的专班实际派单，不占普通候选，结束后释放选派的飞机', () => {
    const state = endedCity();
    state.rules.zone = 'strict';
    const nearer = must(state, { type: 'buildStation', roof: 11 });
    must(state, { type: 'buyDrone', station: nearer });
    must(state, { type: 'buyDrone', station: nearer });
    expect(districtActivityDonors(state).map(({ station }) => station)).toContain(0);
    const { day } = book(state, 2, 'dedicated', { station: 0, count: 1 });
    const config = DISTRICT_ACTIVITIES[2];
    state.step = day * DAY_STEPS + config.tick - config.crewLead - 1;
    expect(activeDistrictActivityCrew(state)).toBeNull();
    state.step += 1;
    const crew = activeDistrictActivityCrew(state)!;
    expect(crew.station).toBe(0);
    expect(crew.drones).toEqual([0]);
    const ordinary = addOrder(state, { merchant: 0, building: 0, prepSteps: 0, portion: 1 });
    dispatchRound(state);
    expect(crew.drones).not.toContain(ordinary.drone);

    arriveAt(state, day, config.tick);
    dispatchRound(state);
    expect(activityOrders(state).some((order) => order.districtActivityCrew === true && crew.drones.includes(order.drone))).toBe(true);
    const deadline = config.tick + 2 * config.waveEvery + PROMISE_STEPS;
    expect(deadline).toBeLessThan(EVENING_WINDOW.start);
    state.step = day * DAY_STEPS + deadline + 1;
    expect(activeDistrictActivityCrew(state)).toBeNull();
  });
});
