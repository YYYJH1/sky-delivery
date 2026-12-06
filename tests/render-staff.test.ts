import { describe, expect, it } from 'vitest';
import { EAST_STATION_MAP, ORIGINAL_MAP } from '../src/content/map_v1.ts';
import { BUSINESS_V1, DAY_STEPS, GROUP_MEAL_LINE, mapForCity } from '../src/core/index.ts';
import type { DistrictActivity } from '../src/core/index.ts';
import { businessArrivals, businessDayStart } from '../src/core/campaign/business.ts';
import { STATION_SIZES } from '../src/render/city.ts';
import type { City } from '../src/render/city-types.ts';
import { fromCenter, overlapArea, overlaps } from '../src/render/geometry.ts';
import type { Rect } from '../src/render/geometry.ts';
import { CLERK_HEIGHT, CLERK_WIDTH, bayPositions, clerkScale, clerkSpot, slotSize, stationAttendantSpot } from '../src/render/layout.ts';
import { generateMapCity, HELIPAD_NEAR } from '../src/render/map-spec.ts';
import { CONTACT_DROP, eastContactSpot, eastTrainActivity, mealPackerPost, mealPackerShop, stationAttendantStation, staffMark } from '../src/render/scene.ts';
import { mapLayoutFor } from '../src/ui/map-state.ts';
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

describe('东站联系人的交接点', () => {
  const layout = mapLayoutFor(EAST_STATION_MAP);
  const city = generateMapCity(EAST_STATION_MAP, layout.region, HELIPAD_NEAR);
  const terminal = city.landmarks!.find((landmark) => landmark.kind === 'railTerminal')!.rect;
  const streetRect = (street: City['streets'][number]): Rect => street.orient === 'v'
    ? { x: street.c - street.w / 2, y: street.a, w: street.w, h: street.b - street.a }
    : { x: street.a, y: street.c - street.w / 2, w: street.b - street.a, h: street.w };
  /** 人物最大放大两倍时占的地方。 */
  const personBox = (x: number, y: number): Rect => fromCenter(x, y, 2 * CLERK_WIDTH, 2 * CLERK_HEIGHT);

  it('在站台南边的中点再往南 CONTACT_DROP 的站前广场上', () => {
    const spot = eastContactSpot(city)!;
    expect(spot.x).toBeCloseTo(terminal.x + terminal.w / 2, 6);
    expect(spot.y).toBeCloseTo(terminal.y + terminal.h + CONTACT_DROP, 6);
  });

  it('避开道路、屋顶和楼，镜头缩得最小时人物放大两倍也压不到', () => {
    const spot = eastContactSpot(city)!;
    const box = personBox(spot.x, spot.y);
    for (const building of city.buildings) expect(overlaps(box, building.rect), `building ${building.id}`).toBe(false);
    for (const street of city.streets) expect(overlaps(box, streetRect(street))).toBe(false);
    for (const roof of city.stations) expect(overlaps(box, roof.rect)).toBe(false);
    // 在站台的左右范围之内，也离站台的字（片区名）远
    expect(spot.x).toBeGreaterThan(terminal.x);
    expect(spot.x).toBeLessThan(terminal.x + terminal.w);
    const label = city.labels.find((item) => item.district === 4)!;
    expect(Math.abs(spot.x - label.x)).toBeGreaterThan(80);
  });

  it('同样的地图总是同一个点，没有东站的地图没有交接点', () => {
    expect(eastContactSpot(city)).toEqual(eastContactSpot(generateMapCity(EAST_STATION_MAP, layout.region, HELIPAD_NEAR)));
    const old = generateMapCity(ORIGINAL_MAP, mapLayoutFor(ORIGINAL_MAP).region, HELIPAD_NEAR);
    expect(eastContactSpot(old)).toBeNull();
  });

  it('交接点被楼占着时向东西两侧找最近的空位', () => {
    const base = eastContactSpot(city)!;
    const blocker = { ...city.buildings[0]!, rect: { x: base.x - 20, y: base.y - 20, w: 40, h: 40 } };
    const moved = eastContactSpot({ ...city, buildings: [...city.buildings, blocker] })!;
    expect(moved.y).toBe(base.y);
    expect(moved.x).not.toBe(base.x);
    expect(Math.abs(moved.x - base.x)).toBeLessThanOrEqual(6 * 28);
    expect(overlaps(personBox(moved.x, moved.y), blocker.rect)).toBe(false);
  });
});

describe('东站联系人出现的日子', () => {
  const activity = (day: number): DistrictActivity => ({ district: 4, day, shops: [], mode: 'trainShared', crew: null, orderIds: [], result: null });

  it('预约了列车接驳的那一天从早到晚都在，别的日子和别的片区的活动不算', () => {
    const state = quietState();
    campaignOf(state).districtActivity = activity(3);
    for (const [day, tick, shown] of [[2, 3500, false], [3, 0, true], [3, DAY_STEPS - 1, true], [4, 0, false]] as const) {
      state.step = day * DAY_STEPS + tick;
      expect(eastTrainActivity(state) !== null, `第 ${day} 天 ${tick}`).toBe(shown);
    }
    campaignOf(state).districtActivity = { ...activity(3), district: 2 };
    state.step = 3 * DAY_STEPS;
    expect(eastTrainActivity(state)).toBeNull();
  });

  it('水乡没有东站，没有预约时也没有', () => {
    const water = quietState({ city: 'waterTown' });
    campaignOf(water).districtActivity = activity(0);
    expect(eastTrainActivity(water)).toBeNull();
    expect(eastTrainActivity(quietState())).toBeNull();
  });
});

describe('打包员站在哪家店和为什么', () => {
  it('没有出餐时为空，已签约的团餐是 meal，shop 与 mealPackerShop 一致', () => {
    const state = quietState({ orderEndStep: null });
    expect(mealPackerPost(state)).toBeNull();
    const campaign = campaignOf(state);
    const shop = campaign.shopOpen.findIndex(Boolean);
    Object.assign(campaign.business.lines[GROUP_MEAL_LINE]!, { phase: 'active', shop, startDay: 1 });
    state.step = DAY_STEPS;
    expect(mealPackerPost(state)).toEqual({ shop, source: 'meal' });
    expect(mealPackerShop(state)).toBe(shop);
  });
});

describe('远近的显示规则', () => {
  it('总览只画人，有事加小圆点；本区和点开的人物画名牌', () => {
    expect(staffMark(true, false, false)).toBe('bare');
    expect(staffMark(true, false, true)).toBe('dot');
    expect(staffMark(true, true, false)).toBe('tag');
    expect(staffMark(false, false, true)).toBe('tag');
    expect(staffMark(false, false, false)).toBe('tag');
  });
});
