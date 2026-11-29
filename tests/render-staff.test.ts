import { describe, expect, it } from 'vitest';
import { BUSINESS_V1, DAY_STEPS, GROUP_MEAL_LINE, mapForCity } from '../src/core/index.ts';
import { businessArrivals, businessDayStart } from '../src/core/campaign/business.ts';
import { STATION_SIZES } from '../src/render/city.ts';
import { fromCenter, overlapArea } from '../src/render/geometry.ts';
import { CLERK_HEIGHT, CLERK_WIDTH, bayPositions, clerkScale, clerkSpot, slotSize, stationAttendantSpot } from '../src/render/layout.ts';
import { mealPackerShop, stationAttendantStation } from '../src/render/scene.ts';
import { campaignOf, must, quietState, roofWhere, withMoney } from './campaign-helpers.ts';

describe('地图上的站务员', () => {
  it('跟随写字楼区最早营业的普通站，略过起降点和已退的站', () => {
    const state = withMoney(quietState());
    expect(stationAttendantStation(state)).toBeNull();
    const oldStreetRoof = roofWhere((roof) => !roof.opening && roof.district === 0);
    must(state, { type: 'buildStation', roof: oldStreetRoof });
    campaignOf(state).districts[0]!.star = 3;
    must(state, { type: 'openDistrict', district: 1 });
    const officeRoofs = mapForCity().roofs.flatMap((roof, i) => roof.district === 1 ? [i] : []);
    must(state, { type: 'buildLandingPad', roof: officeRoofs[0]! });
    expect(stationAttendantStation(state)).toBeNull();
    const first = must(state, { type: 'buildStation', roof: officeRoofs[1]! });
    const second = must(state, { type: 'buildStation', roof: officeRoofs[2]! });
    expect(stationAttendantStation(state)).toBe(first);
    must(state, { type: 'refundStation', station: first });
    expect(stationAttendantStation(state)).toBe(second);
    must(state, { type: 'refundStation', station: second });
    expect(stationAttendantStation(state)).toBeNull();
  });

  it('写字楼区的站务员不在水乡出现', () => {
    const state = withMoney(quietState({ city: 'waterTown' }));
    campaignOf(state).districts[0]!.star = 3;
    must(state, { type: 'openDistrict', district: 1 });
    const marketRoof = mapForCity('waterTown').roofs.findIndex((roof) => roof.district === 1);
    must(state, { type: 'buildStation', roof: marketRoof });
    expect(stationAttendantStation(state)).toBeNull();
  });

  it('近景和远景都给站务员留出屋顶位置', () => {
    for (const [w, h] of Object.values(STATION_SIZES)) {
      for (const unit of [1, 2]) {
        const k = clerkScale(w, h, unit);
        const clerk = clerkSpot(h, k);
        const attendant = stationAttendantSpot(w, h, k);
        const personW = CLERK_WIDTH * k;
        const personH = CLERK_HEIGHT * k;
        const occupied = fromCenter(attendant.x, attendant.y, personW, personH);
        expect(overlapArea(occupied, fromCenter(clerk.x, clerk.y, personW, personH))).toBe(0);
        for (const n of [6, 9, 12]) {
          const slot = slotSize(h, n, n);
          for (const bay of bayPositions(w, h, n, n)) {
            expect(overlapArea(occupied, fromCenter(bay.x, bay.y, slot, slot))).toBe(0);
          }
        }
      }
    }
  });
});

describe('地图上的团餐打包员', () => {
  it('试单预告用实际出餐店，出了单继续留在当天的店铺', () => {
    const state = withMoney(quietState({ orderEndStep: null }));
    const roof = roofWhere((item) => !item.opening && item.district === 0);
    expect(mealPackerShop(state)).toBeNull();
    must(state, { type: 'buildStation', roof });
    state.step = DAY_STEPS * 2;
    businessDayStart(state, 2);
    const preview = mealPackerShop(state);
    expect(preview).not.toBeNull();
    expect(campaignOf(state).business.lines[GROUP_MEAL_LINE]?.candidates).toContain(preview);
    state.step += BUSINESS_V1.lines[GROUP_MEAL_LINE]!.tick;
    businessArrivals(state);
    const mealOrders = state.orders.filter((order) => order.line === GROUP_MEAL_LINE);
    expect(mealOrders.length).toBeGreaterThan(0);
    expect(mealOrders.every((order) => order.merchant === preview)).toBe(true);
    expect(mealPackerShop(state)).toBe(preview);
    state.step = DAY_STEPS * 3;
    expect(mealPackerShop(state)).toBeNull();
  });

  it('已签约计划从生效日跟随签约店，停办或没有开张时不出现', () => {
    const state = quietState({ orderEndStep: null });
    const campaign = campaignOf(state);
    const line = campaign.business.lines[GROUP_MEAL_LINE]!;
    const shop = campaign.shopOpen.findIndex(Boolean);
    Object.assign(line, { phase: 'active', shop, startDay: 1 });
    expect(mealPackerShop(state)).toBeNull();
    state.step = DAY_STEPS;
    expect(mealPackerShop(state)).toBe(shop);
    campaign.shopOpen[shop] = false;
    expect(mealPackerShop(state)).toBeNull();
    campaign.shopOpen[shop] = true;
    line.phase = 'paused';
    expect(mealPackerShop(state)).toBeNull();
  });
});
