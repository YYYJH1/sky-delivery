import { describe, expect, it } from 'vitest';
import {
  DAY_STEPS, DISTRICT_SOUTH_MARKET, MAP_V1, OPERATING_WEEK_DAYS, advance,
  expandSouthMarket, mapForCity, openingMultiplier, operatingWeekFocus, quoteCommand,
  refreshShops, regularStationSlots, settleDay, southMarketShown,
} from '../src/core/index.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { DISTANCE_SCALE, dist } from '../src/core/world.ts';
import { campaignOf, expectRejected, must, quietState, withMoney } from './campaign-helpers.ts';

const market = DISTRICT_SOUTH_MARKET;
const firstRoof = MAP_V1.roofs.length;

function nearEnding() {
  const state = withMoney(quietState());
  campaignOf(state).districts.forEach((district) => { district.open = true; district.star = 4; });
  campaignOf(state).opening.orders = [0, 1, 2, 3, 4];
  refreshShops(state);
  return state;
}

describe('南岸街市', () => {
  it('结局时追加一整个街区，原有点位和编号保留，水乡不开新片区', () => {
    const layout = mapForCity('original');
    expect(layout.height).toBe(2080);
    expect(layout.shops.slice(0, MAP_V1.shops.length)).toEqual(MAP_V1.shops);
    expect(layout.buildings.slice(0, MAP_V1.buildings.length)).toEqual(MAP_V1.buildings);
    expect(layout.roofs.slice(0, firstRoof)).toEqual(MAP_V1.roofs);
    expect(layout.roofs.filter((roof) => roof.district === market).map((roof) => roof.size)).toEqual(['small', 'medium', 'large']);
    const state = nearEnding();
    expect(state.world.height).toBe(MAP_V1.height);
    expect(southMarketShown(state)).toBe(false);
    expectRejected(state, { type: 'openDistrict', district: market }, 'unknownTarget');
    expectRejected(state, { type: 'buildStation', roof: firstRoof }, 'unknownTarget');
    state.step = DAY_STEPS;
    advance(state, 1);
    expect(campaignOf(state).ending?.days).toBe(1);
    expect(state.world).toMatchObject({ height: 2080 });
    expect(state.world.merchants).toHaveLength(32);
    expect(state.world.buildingsByDistrict[market]).toHaveLength(8);
    expect(campaignOf(state).shopOpen.slice(28)).toEqual([false, false, false, false]);
    expect(southMarketShown(state)).toBe(true);
    expectRejected(state, { type: 'buildStation', roof: firstRoof }, 'districtClosed');

    const water = quietState({ city: 'waterTown' });
    campaignOf(water).ending = { step: 0, days: 1, orders: 0 };
    expect(expandSouthMarket(water)).toBe(false);
    expect(southMarketShown(water)).toBe(false);
    expect(water.world.districts).toHaveLength(3);
  });

  it('花费开通后，市场站位可超出旧城四站但不会被旧区抢占', () => {
    const state = nearEnding();
    for (const roof of [1, 6, 11]) must(state, { type: 'buildStation', roof });
    state.step = DAY_STEPS;
    advance(state, 1);
    const balance = campaignOf(state).money;
    const oldShopWeights = campaignOf(state).cumWeights[0]!.slice(0, MAP_V1.shops.length);
    expect(quoteCommand(state, { type: 'openDistrict', district: market })).toMatchObject({ ok: true, price: 600 });
    must(state, { type: 'openDistrict', district: market });
    expect(campaignOf(state).money).toBe(balance - 600);
    expect(campaignOf(state).shopOpen.slice(28)).toEqual([true, true, false, false]);
    expect(campaignOf(state).cumWeights[0]!.slice(0, MAP_V1.shops.length)).toEqual(oldShopWeights);
    const firstShop = MAP_V1.shops.length;
    const firstBuilding = state.world.buildingsByDistrict[market]![0]!;
    const shop = state.world.merchants[firstShop]!;
    const building = state.world.buildings[firstBuilding]!;
    const weights = campaignOf(state).cumWeights[firstBuilding]!;
    const baseWeight = shop.weight * Math.exp(-dist(shop.x, shop.y, building.x, building.y) / DISTANCE_SCALE);
    expect((weights[firstShop]! - weights[firstShop - 1]!) / baseWeight).toBeCloseTo(8, 6);
    expect(regularStationSlots(state)).toBe(1);
    expect(regularStationSlots(state, market)).toBe(1);
    expectRejected(state, { type: 'buildStation', roof: 2 }, 'stationLimit');
    expect(quoteCommand(state, { type: 'buildStation', roof: firstRoof })).toMatchObject({ ok: true, price: 886 });
    const station = must(state, { type: 'buildStation', roof: firstRoof });
    for (let i = 0; i < 2; i++) must(state, { type: 'buyDrone', station });
    expect(regularStationSlots(state)).toBe(0);
    expectRejected(state, { type: 'buildStation', roof: firstRoof + 1 }, 'stationLimit');

    state.config.orderEndStep = null;
    expect(openingMultiplier(market, 1)).toBe(0.50);
    advance(state, DAY_STEPS + 1);
    const day = campaignOf(state).days[1]?.districts.find((district) => district.district === market);
    expect(day?.n).toBeGreaterThan(0);
    expect(state.orders.some((order) => order.district === market && order.building >= 42 && order.tDeliver > 0)).toBe(true);
    const saved = serializeSave(state, 1);
    if (!saved.ok) throw new Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(loaded.state.world.buildingsByDistrict[market]).toEqual(state.world.buildingsByDistrict[market]);
    expect(loaded.state.campaign?.roofStation[firstRoof]).toBe(station);
  });

  it('读入结局旧档不改变当周排班，开通后的下一周才能轮到街市晚高峰', () => {
    const old = nearEnding();
    campaignOf(old).ending = { step: 0, days: 1, orders: 0 };
    campaignOf(old).contentVersion = 13;
    must(old, { type: 'startOperatingWeek' });
    const roster = Array.from({ length: OPERATING_WEEK_DAYS }, (_, day) => operatingWeekFocus(old, day));
    const saved = serializeSave(old, 0, { contentVersion: 13 });
    if (!saved.ok) throw new Error(saved.reason.message);
    const restored = parseSave(saved.text);
    if (!restored.ok) throw new Error(restored.reason.message);
    const state = restored.state;
    expect(restored.contentChanged).toBe(true);
    expect(southMarketShown(state)).toBe(true);
    expect(campaignOf(state).ending).toEqual(campaignOf(old).ending);
    expect(campaignOf(state).money).toBe(campaignOf(old).money);
    must(state, { type: 'openDistrict', district: market });
    expect(Array.from({ length: OPERATING_WEEK_DAYS }, (_, day) => operatingWeekFocus(state, day))).toEqual(roster);
    for (let day = 0; day < OPERATING_WEEK_DAYS; day++) {
      state.step = (day + 1) * DAY_STEPS;
      settleDay(state, day);
    }
    must(state, { type: 'startOperatingWeek' });
    const next = Array.from({ length: OPERATING_WEEK_DAYS }, (_, day) => operatingWeekFocus(state, day + OPERATING_WEEK_DAYS));
    expect(next.find((focus) => focus?.district === market)?.peak).toBe('evening');
    expect(next.find((focus) => focus?.district === 0)?.peak).toBe('evening');
  });
});
