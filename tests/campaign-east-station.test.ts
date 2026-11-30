import { describe, expect, it } from 'vitest';
import { EAST_STATION_MAP, ORIGINAL_MAP } from '../src/content/map_v1.ts';
import {
  DAY_STEPS, DISTRICT_ACTIVITIES, DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET, EAST_STATION_OPEN_PRICE, OrderStatus,
  PROMISE_STEPS,
  activeDistrictActivityCrew, campaignArrivals, districtActivityDonors, districtActivityOffer, districtActivityWaves,
  eastStationShown, expandEastStation, expandSouthMarket, openingMultiplier, operatingWeekFocus, operatingWeekTargetMinOrders,
  peakWindow, quoteCommand, refreshShops, regularStationSlots, settleDay,
} from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { businessArrivals, businessTrials } from '../src/core/campaign/business.ts';
import { expireOrders } from '../src/core/systems/expiry.ts';
import { dispatchRound } from '../src/core/dispatch/run.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, expectRejected, must, quietState, withMoney } from './campaign-helpers.ts';

const east = DISTRICT_EAST_STATION;
const south = DISTRICT_SOUTH_MARKET;
const roof = EAST_STATION_MAP.roofs.findIndex((item) => item.district === east);
const RULE = DISTRICT_ACTIVITIES[east];

function legacyState(): SimState {
  const state = withMoney(quietState({ orderEndStep: null }));
  const campaign = campaignOf(state);
  for (const district of campaign.districts) Object.assign(district, { open: true, star: 4 });
  campaign.opening.orders = [0, 1, 2, 3, 4];
  campaign.ending = { step: state.step, days: 1, orders: 0 };
  expect(expandSouthMarket(state)).toBe(true);
  must(state, { type: 'openDistrict', district: south });
  return state;
}

function openEast(state: SimState): number {
  campaignOf(state).districts[south]!.star = 3;
  expect(expandEastStation(state)).toBe(true);
  return must(state, { type: 'openDistrict', district: east });
}

function reload(state: SimState): SimState {
  const saved = serializeSave(state, 0);
  if (!saved.ok) throw new Error(saved.reason.message);
  const loaded = parseSave(saved.text);
  if (!loaded.ok) throw new Error(loaded.reason.message);
  return loaded.state;
}

describe('东站街区', () => {
  it('旧档能按南岸过去的星级显示东站，已经开始的经营周与已预约的活动照旧', () => {
    const old = legacyState();
    const campaign = campaignOf(old);
    must(old, { type: 'startOperatingWeek' });
    settleDay(old, 0);
    campaign.days[0]!.districts.find((line) => line.district === south)!.fromStar = 3;
    const offer = districtActivityOffer(old, 1)!;
    must(old, { type: 'bookDistrictActivity', district: 1, day: offer.day, mode: 'split' });
    expect(eastStationShown(old)).toBe(false);

    const state = reload(old);
    const loaded = campaignOf(state);
    expect(state.world.districts.slice(0, 4)).toEqual(old.world.districts);
    expect(state.world.merchants.slice(0, ORIGINAL_MAP.shops.length)).toEqual(old.world.merchants);
    expect(state.world.buildingsByDistrict.slice(0, 4)).toEqual(old.world.buildingsByDistrict);
    expect(state.world.buildings.slice(0, ORIGINAL_MAP.buildings.length)).toEqual(old.world.buildings);
    expect(loaded.roofStation.slice(0, ORIGINAL_MAP.roofs.length)).toEqual(campaign.roofStation);
    expect(loaded.districtActivity).toEqual(campaign.districtActivity);
    expect(loaded.operatingWeek).toEqual(campaign.operatingWeek);
    expect(loaded.ending).toEqual(campaign.ending);
    expect(loaded.money).toBe(campaign.money);
    expect(state.stations).toEqual(old.stations);
    expect(state.drones).toEqual(old.drones);
    expect(eastStationShown(state)).toBe(true);
    expect(loaded.districts[east]).toEqual({ open: false, star: 1 });
    expect(reload(state).world.districts).toHaveLength(5);
    expect(old.world.districts).toHaveLength(4);
    const water = quietState({ city: 'waterTown' });
    expect(expandEastStation(water)).toBe(false);
  });

  it('必须玩家付费开通，东站另有一个站位且仅在下一周进入名单', () => {
    const state = legacyState();
    const campaign = campaignOf(state);
    const money = campaign.money;
    expectRejected(state, { type: 'openDistrict', district: east }, 'unknownTarget');
    must(state, { type: 'startOperatingWeek' });
    const before = Array.from({ length: 7 }, (_, day) => operatingWeekFocus(state, day));
    expect(openEast(state)).toBe(east);
    expect(campaign.money).toBe(money - EAST_STATION_OPEN_PRICE);
    expect(regularStationSlots(state, east)).toBe(1);
    expect(quoteCommand(state, { type: 'buildStation', roof }).ok).toBe(true);
    must(state, { type: 'buildStation', roof });
    expectRejected(state, { type: 'buildStation', roof: roof + 1 }, 'stationLimit');
    expect([openingMultiplier(east, 1), openingMultiplier(east, 2), openingMultiplier(east, 3)]).toEqual([0.45, 0.7, 1]);
    expect(Array.from({ length: 7 }, (_, day) => operatingWeekFocus(state, day))).toEqual(before);
    for (let day = 0; day < 7; day++) {
      state.step = (day + 1) * DAY_STEPS;
      settleDay(state, day);
    }
    must(state, { type: 'startOperatingWeek' });
    expect(reload(state).campaign?.operatingWeek?.districts).toEqual([0, 1, 2, 3, 4]);
    const roster = Array.from({ length: 7 }, (_, k) => operatingWeekFocus(state, k + 7));
    expect(roster.find((focus) => focus?.district === east)?.peak).toBe('noon');
    expect(roster.find((focus) => focus?.district === south)?.peak).toBe('evening');
    expect(operatingWeekTargetMinOrders(east)).toBe(6);
  });

  it('平日东站和旧区普通单各走自己的店铺范围和来单随机源', () => {
    const legacy = legacyState();
    campaignOf(legacy).districts[south]!.star = 3;
    refreshShops(legacy);
    const state = structuredClone(legacy);
    openEast(state);
    const weights = campaignOf(state).cumWeights;
    for (let i = 0; i < ORIGINAL_MAP.buildings.length; i++) {
      expect(weights[i]?.slice(0, ORIGINAL_MAP.shops.length)).toEqual(campaignOf(legacy).cumWeights[i]);
    }
    for (let tick = 600; tick < 2120; tick++) {
      legacy.step = state.step = tick;
      campaignArrivals(legacy);
      campaignArrivals(state);
    }
    const trainDistrictOrders = state.orders.filter((order) => order.district === east);
    const match = (game: SimState) => game.orders
      .filter((order) => order.district !== east)
      .map(({ tOrder, merchant, building, prepDone, portion }) => [tOrder, merchant, building, prepDone, portion]);
    expect(match(state)).toEqual(match(legacy));
    expect(state.rng.orders).toEqual(legacy.rng.orders);
    expect(trainDistrictOrders.length).toBeGreaterThan(0);
    expect(trainDistrictOrders.every((order) => state.world.merchants[order.merchant]?.district === east)).toBe(true);
    expect(reload(state).rng.eastStation).toEqual(state.rng.eastStation);
  });

  it('两班到站前短时留本区飞机，旧活动互斥，换班和存档不重复发单', () => {
    const state = legacyState();
    openEast(state);
    const { day } = districtActivityOffer(state, east)!;
    expectRejected(state, { type: 'bookDistrictActivity', district: east, day, mode: 'trainStaged', donor: { station: 0, count: 1 } },
      'districtActivityUnavailable');
    const station = must(state, { type: 'buildStation', roof });
    must(state, { type: 'buyDrone', station });
    const donor = must(state, { type: 'buyDrone', station });
    expect(districtActivityDonors(state, east)).toEqual([{ station, drones: [donor - 1, donor] }]);
    const shared = structuredClone(state);
    must(shared, { type: 'bookDistrictActivity', district: east, day, mode: 'trainShared' });
    must(state, { type: 'bookDistrictActivity', district: east, day, mode: 'trainStaged', donor: { station, count: 2 } });
    expect(districtActivityOffer(state, 2)).toBeNull();
    expectRejected(state, { type: 'bookSouthMarketFair', day, slot: 'early' }, 'southMarketFairUnavailable');

    const at = (game: SimState, tick: number) => { game.step = day * DAY_STEPS + tick; };
    expect(day * DAY_STEPS + RULE.tick - RULE.crewLead).toBeGreaterThan(peakWindow(day, 'noon').end);
    expect(RULE.tick + RULE.crewTail).toBeLessThan(RULE.splitTick - RULE.crewLead);
    expect(day * DAY_STEPS + RULE.splitTick + PROMISE_STEPS).toBeLessThan(peakWindow(day, 'evening').start);
    at(state, RULE.tick - RULE.crewLead - 1);
    expect(activeDistrictActivityCrew(state)).toBeNull();
    at(state, RULE.tick - RULE.crewLead);
    expect(activeDistrictActivityCrew(state)?.station).toBe(station);

    const batches = districtActivityWaves({ district: east, mode: 'trainStaged' });
    expect(batches).toEqual([{ tick: RULE.tick, count: 4 }, { tick: RULE.splitTick, count: 4 }]);
    at(state, RULE.tick);
    businessArrivals(state);
    dispatchRound(state);
    expect(state.orders.some((order) => order.districtActivityCrew === true)).toBe(true);
    at(state, RULE.tick + RULE.crewTail + 1);
    expect(activeDistrictActivityCrew(state)).toBeNull();
    const midway = reload(state);
    for (const batch of batches) {
      at(shared, batch.tick);
      at(midway, batch.tick);
      businessArrivals(shared);
      businessArrivals(midway);
    }
    expect(campaignOf(midway).districtActivity?.orderIds).toHaveLength(RULE.count);
    expect(midway.orders.map(({ tOrder, building, merchant, prepDone }) => [tOrder, building, merchant, prepDone]))
      .toEqual(shared.orders.map(({ tOrder, building, merchant, prepDone }) => [tOrder, building, merchant, prepDone]));
    expect(midway.orders.every((order) => order.merchant === ORIGINAL_MAP.shops.length && order.district === east)).toBe(true);
    expect(activeDistrictActivityCrew(midway)?.station).toBe(station);

    shared.step = peakWindow(day, 'evening').start - 1;
    expireOrders(shared);
    businessTrials(shared);
    expect(shared.orders.every((order) => order.status === OrderStatus.Cancelled)).toBe(true);
    expect(campaignOf(shared).districtActivity?.result).toEqual({ onTime: 0, total: 8, bonus: 0, crewOnTime: 0 });
    expect(activeDistrictActivityCrew(shared)).toBeNull();
  });
});
