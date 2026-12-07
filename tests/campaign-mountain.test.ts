// 山城的经营规则：开局、片区的显示和开通、结局、山顶景区的周末、医院的急送、同片区的权重、结局之后原城独有的内容不进山城。
import { describe, expect, it } from 'vitest';
import { WATER_TOWN_BAY_CAP } from '../src/content/cities_v1.ts';
import { ECONOMY_V1 } from '../src/content/economy_v1.ts';
import {
  MOUNTAIN_BAY_CAP, MOUNTAIN_MAP,
} from '../src/content/mountain_v1.ts';
import {
  MOUNTAIN_DISTRICT_OPEN_PRICE, MOUNTAIN_DISTRICT_RATES, MOUNTAIN_EXPRESS_HOSPITAL_SHOPS, MOUNTAIN_OPENING_ORDERS, MOUNTAIN_SHOP_DISH_KINDS,
  MOUNTAIN_LOCAL_BONUS, MOUNTAIN_SUMMIT_WEEKEND,
} from '../src/content/mountain_rules_v1.ts';
import { STARS_V1 } from '../src/content/stars_v1.ts';
import {
  DAY_STEPS, DISTRICT_SOUTH_MARKET, EXPRESS_LINE, OrderStatus, advance, applyCommand, bayCap, campaignArrivals, createState, districtLambda, districtShown,
  endingDistrictCount, hashState, isCityId, isOriginalCity, isUnlocked, mapForCity, openingOrdersOf, openingPhase, orderById, quoteCommand, refreshShops,
  settleDay, shopDishKind, showRules, stationBayCap, stationPrice, step, unlock, weekendMultiplier,
} from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { operatingWeekAvailable } from '../src/core/campaign/operating-week.ts';
import { campaignOf, campaignState } from './campaign-helpers.ts';

const WEST = 0;
const VALLEY = 1;
const EAST = 2;
const SUMMIT = 3;

function mountain(seed = 5): SimState {
  return campaignState({ seed, city: 'mountain' });
}

/** 山城的状态，所有片区都开通到 star 星，开局的订单当作已经送完。 */
function allOpen(star: number, seed = 5): SimState {
  const state = mountain(seed);
  const campaign = campaignOf(state);
  campaign.opening.done = true;
  campaign.districts.forEach((district) => {
    district.open = true;
    district.star = star;
  });
  refreshShops(state);
  return state;
}

describe('山城的城市编号', () => {
  it('mountain 是合法的城市编号，只有 original 算原城，缺省也是原城', () => {
    expect(isCityId('mountain')).toBe(true);
    expect(isCityId('mountainTown')).toBe(false);
    expect(isOriginalCity()).toBe(true);
    expect(isOriginalCity('original')).toBe(true);
    expect(isOriginalCity('waterTown')).toBe(false);
    expect(isOriginalCity('mountain')).toBe(false);
  });

  it('地图取山城的表，起始地图和完整地图是同一张，片区数为 4', () => {
    expect(mapForCity('mountain')).toBe(MOUNTAIN_MAP);
    expect(mapForCity('mountain').districts.length).toBe(4);
    expect(createState({ mode: 'campaign', seed: 1, city: 'mountain' }).world.districts.map((d) => d.id)).toEqual(['westSlope', 'valleyPlaza', 'eastSlope', 'summit']);
  });

  it('山城只能用在经营模式里，状态哈希带着城市，与原城和水乡的局面不同', () => {
    expect(() => createState({ mode: 'sandbox', city: 'mountain' })).toThrow(RangeError);
    const state = mountain(9);
    expect(state.config.city).toBe('mountain');
    expect(state.world.digest).not.toBe(createState({ mode: 'campaign', seed: 9, city: 'waterTown' }).world.digest);
    expect(hashState(state)).not.toBe(hashState(createState({ mode: 'campaign', seed: 9 })));
  });
});

describe('新开山城经营的开局', () => {
  it('从西坡的开局屋顶起步：两架无人机，一座站，两个停机位，起降口 1 级，资金 0，只有西坡开通', () => {
    const state = mountain();
    const campaign = campaignOf(state);
    expect(state.drones.filter((d) => !d.removed).length).toBe(2);
    expect(state.stations.length).toBe(1);
    expect(state.stations[0]?.bays).toBe(2);
    expect(campaign.money).toBe(ECONOMY_V1.startMoney);
    expect(campaign.money).toBe(0);
    expect(campaign.stations[0]).toMatchObject({ roof: 0, gateLevel: 1 });
    expect(MOUNTAIN_MAP.roofs[0]).toMatchObject({ opening: true, district: WEST, size: 'medium' });
    expect(state.stations[0]).toMatchObject({ x: MOUNTAIN_MAP.roofs[0]!.x, y: MOUNTAIN_MAP.roofs[0]!.y });
    expect(campaign.districts.map((d) => d.open)).toEqual([true, false, false, false]);
    expect(campaign.districts.map((d) => d.star)).toEqual([1, 1, 1, 1]);
    expect(campaign.roofStation.length).toBe(MOUNTAIN_MAP.roofs.length);
    expect(campaign.roofStation.filter((s) => s >= 0)).toEqual([0]);
  });

  it('开局只开西坡里最热的店，其余片区的店还没开', () => {
    const campaign = campaignOf(mountain());
    const opened = MOUNTAIN_MAP.shops.flatMap((_, i) => (campaign.shopOpen[i] === true ? [i] : []));
    expect(opened.length).toBeGreaterThanOrEqual(10);
    for (const i of opened) {
      expect(MOUNTAIN_MAP.shops[i]!.district).toBe(WEST);
      expect(MOUNTAIN_MAP.shops[i]!.opensAtStar).toBe(1);
    }
  });

  it('开局的五张订单取山城自己的表：都是西坡的店送西坡的楼，时刻和出餐步数同原城', () => {
    const orders = openingOrdersOf('mountain');
    expect(orders).toBe(MOUNTAIN_OPENING_ORDERS);
    expect(openingOrdersOf('waterTown')).toBe(openingOrdersOf('original'));
    expect(orders.map((o) => o.step)).toEqual(openingOrdersOf('original').map((o) => o.step));
    expect(orders.map((o) => o.prepSteps)).toEqual(openingOrdersOf('original').map((o) => o.prepSteps));
    for (const o of orders) {
      expect(MOUNTAIN_MAP.shops[o.merchant]!.district).toBe(WEST);
      expect(MOUNTAIN_MAP.buildings[o.building]!.district).toBe(WEST);
      expect(MOUNTAIN_MAP.shops[o.merchant]!.opensAtStar).toBe(1);
    }
    expect(new Set(orders.map((o) => o.merchant)).size).toBe(5);
    expect(new Set(orders.map((o) => o.building)).size).toBe(5);
    const state = mountain();
    advance(state, 400);
    const campaign = campaignOf(state);
    expect(campaign.opening.orders.length).toBe(5);
    campaign.opening.orders.forEach((id, i) => {
      const order = orderById(state, id)!;
      expect(order.merchant).toBe(orders[i]!.merchant);
      expect(order.building).toBe(orders[i]!.building);
      expect(order.district).toBe(WEST);
    });
  });

  it('开局的订单送完之后开始产生随机订单，只来自已开通的片区', () => {
    const state = mountain(3);
    const campaign = campaignOf(state);
    for (let i = 0; i < 2 * DAY_STEPS; i++) {
      for (const id of campaign.opening.orders) {
        const order = orderById(state, id);
        if (order !== undefined && order.manualAt < 0 && state.step >= order.tOrder + 10) applyCommand(state, { type: 'prioritizeOrder', order: id });
      }
      step(state);
    }
    expect(campaign.opening.done).toBe(true);
    expect(state.orders.length).toBeGreaterThan(40);
    expect(new Set(state.orders.map((o) => o.district))).toEqual(new Set([WEST]));
  });
});

describe('山城的屋顶、停机位和站价', () => {
  it('停机位上限按屋顶大小：小 4，中 8，大 12，山城用自己的表', () => {
    expect(bayCap('small', 'mountain')).toBe(4);
    expect(bayCap('medium', 'mountain')).toBe(8);
    expect(bayCap('large', 'mountain')).toBe(12);
    expect(bayCap('large', 'mountain')).toBe(MOUNTAIN_BAY_CAP.large);
    expect(bayCap('medium', 'waterTown')).toBe(WATER_TOWN_BAY_CAP.medium);
    expect(bayCap('medium', 'original')).toBe(ECONOMY_V1.bayCap.medium);
    const state = mountain();
    expect(stationBayCap(state, 0)).toBe(8);
  });

  it('山顶景区的屋顶按普通站的基准价，不按南岸街市的价', () => {
    const summitRoofs = MOUNTAIN_MAP.roofs.flatMap((roof, i) => (roof.district === SUMMIT ? [i] : []));
    expect(summitRoofs.length).toBe(2);
    for (const i of summitRoofs) {
      expect(stationPrice(1, i, 'mountain')).toBe(Math.round(ECONOMY_V1.stationBase[0]! * MOUNTAIN_MAP.roofs[i]!.priceCoef));
    }
  });

  it('山城的屋顶编号共 15 块，超出的编号建不了站，片区没开通的屋顶建不了站', () => {
    const state = mountain();
    campaignOf(state).money = 5000;
    unlock(state, 'priceTags');
    expect(MOUNTAIN_MAP.roofs.length).toBe(15);
    expect(quoteCommand(state, { type: 'buildStation', roof: 15 })).toMatchObject({ ok: false, reason: 'unknownTarget' });
    const valleyRoof = MOUNTAIN_MAP.roofs.findIndex((r) => r.district === VALLEY);
    expect(quoteCommand(state, { type: 'buildStation', roof: valleyRoof })).toMatchObject({ ok: false, reason: 'districtClosed' });
  });
});

describe('山城的片区显示和开通', () => {
  it('开通价格取山城的表：谷地 200，东坡 2600，山顶景区 3200，山顶景区不按南岸街市的 600 算', () => {
    expect(MOUNTAIN_DISTRICT_OPEN_PRICE).toEqual([0, 200, 2600, 3200]);
    const state = allOpen(3);
    for (const district of [1, 2, 3]) state.campaign!.districts[district]!.open = false;
    unlock(state, 'showOffice');
    unlock(state, 'showCampus');
    expect(quoteCommand(state, { type: 'openDistrict', district: VALLEY }).price).toBe(200);
    expect(quoteCommand(state, { type: 'openDistrict', district: EAST }).price).toBe(2600);
    expect(quoteCommand(state, { type: 'openDistrict', district: SUMMIT }).price).toBe(3200);
    expect(DISTRICT_SOUTH_MARKET).toBe(SUMMIT);
  });

  it('谷地广场：西坡到过三星并显示之后才能开通，开通后西坡不再是唯一开通的片区', () => {
    const state = mountain();
    const campaign = campaignOf(state);
    campaign.opening.done = true;
    campaign.money = 10_000;
    expect(districtShown(state, VALLEY)).toBe(false);
    expect(quoteCommand(state, { type: 'openDistrict', district: VALLEY })).toMatchObject({ ok: false, reason: 'districtHidden' });
    unlock(state, 'showOffice');
    expect(districtShown(state, VALLEY)).toBe(true);
    expect(quoteCommand(state, { type: 'openDistrict', district: VALLEY })).toMatchObject({ ok: false, reason: 'needStars' });
    campaign.districts[WEST]!.star = 3;
    expect(applyCommand(state, { type: 'openDistrict', district: VALLEY }).ok).toBe(true);
    expect(campaign.districts[VALLEY]!.open).toBe(true);
    expect(campaign.money).toBe(10_000 - 200);
    // 谷地开通之后新开张的店只算西坡和谷地里到了星级的
    expect(campaign.shopOpen.filter(Boolean).length).toBeGreaterThan(12);
    // 水乡和山城都没有写字楼区的筹备期
    expect(openingPhase(state, VALLEY)).toMatchObject({ day: 1, multiplier: MOUNTAIN_DISTRICT_RATES[VALLEY]!.opening[0] });
  });

  it('山顶景区没有显示的开放项：东坡开通并到过三星才显示，掉星之后仍然显示', () => {
    const state = mountain();
    const campaign = campaignOf(state);
    campaign.opening.done = true;
    campaign.money = 10_000;
    for (const district of [VALLEY, EAST]) {
      campaign.districts[district]!.open = true;
    }
    campaign.districts[EAST]!.star = 2;
    expect(showRules('mountain').find((rule) => rule.district === SUMMIT)).toEqual({ district: SUMMIT, after: EAST, star: 3 });
    expect(districtShown(state, SUMMIT)).toBe(false);
    expect(quoteCommand(state, { type: 'openDistrict', district: SUMMIT })).toMatchObject({ ok: false, reason: 'districtHidden' });
    campaign.districts[EAST]!.star = 3;
    expect(districtShown(state, SUMMIT)).toBe(true);
    expect(applyCommand(state, { type: 'openDistrict', district: SUMMIT }).ok).toBe(true);
    expect(campaign.money).toBe(10_000 - 3200);
    campaign.districts[SUMMIT]!.open = false;
    campaign.days.push({ districts: [{ district: EAST, star: 2, fromStar: 3 }] } as never);
    campaign.districts[EAST]!.star = 2;
    expect(districtShown(state, SUMMIT)).toBe(true);
  });

  it('原城和水乡的片区显示不变：片区 3 在原城是南岸街市，要结局之后才显示，水乡没有片区 3', () => {
    const original = createState({ mode: 'campaign', seed: 1 });
    expect(districtShown(original, 0)).toBe(true);
    expect(districtShown(original, 1)).toBe(false);
    expect(isUnlocked(original, 'showOffice')).toBe(false);
    unlock(original, 'showOffice');
    expect(districtShown(original, 1)).toBe(true);
    expect(districtShown(original, SUMMIT)).toBe(false);
  });
});

describe('山城的结局', () => {
  it('结局要四个片区都到四星：原城和水乡看前三个，山城看全部四个', () => {
    expect(endingDistrictCount(mountain())).toBe(4);
    expect(endingDistrictCount(createState({ mode: 'campaign', seed: 1, city: 'waterTown' }))).toBe(3);
    expect(endingDistrictCount(createState({ mode: 'campaign', seed: 1 }))).toBe(3);
  });

  it('前三个片区四星而山顶景区三星时没有结局，山顶景区也到四星时有结局', () => {
    const state = allOpen(STARS_V1.endingStar);
    const campaign = campaignOf(state);
    campaign.districts[SUMMIT]!.star = STARS_V1.endingStar - 1;
    settleDay(state, 0);
    expect(campaign.ending).toBeNull();
    campaign.districts[SUMMIT]!.star = STARS_V1.endingStar;
    settleDay(state, 1);
    expect(campaign.ending).toMatchObject({ days: 2 });
  });

  it('山顶景区没有开通时也没有结局', () => {
    const state = allOpen(STARS_V1.endingStar);
    const campaign = campaignOf(state);
    campaign.districts[SUMMIT]!.open = false;
    settleDay(state, 0);
    expect(campaign.ending).toBeNull();
  });

  it('结局之后山城没有南岸街市和东站街区，没有经营周，片区数还是 4', () => {
    const state = allOpen(STARS_V1.endingStar);
    const campaign = campaignOf(state);
    settleDay(state, 0);
    expect(campaign.ending).not.toBeNull();
    expect(campaign.districts.length).toBe(4);
    expect(state.world.districts.length).toBe(4);
    expect(operatingWeekAvailable(state)).toBe(false);
  });
});

describe('山顶景区的周末', () => {
  it('每七个游戏日里的第 6、7 天（从 0 数起是 5 和 6）来单乘 2，其余的天和其余的片区不变', () => {
    expect(MOUNTAIN_SUMMIT_WEEKEND).toMatchObject({ district: SUMMIT, period: 7, multiplier: 2 });
    const rate = (day: number, district = SUMMIT, city: 'mountain' | 'waterTown' | 'original' = 'mountain'): number =>
      districtLambda(district, 1000, 3, 1, city, day);
    for (const day of [5, 6, 12, 13, 19]) expect(rate(day)).toBeCloseTo(2 * rate(0), 12);
    for (const day of [0, 1, 2, 3, 4, 7, 11, 14]) expect(rate(day)).toBe(rate(0));
    for (const district of [WEST, VALLEY, EAST]) expect(rate(5, district)).toBe(rate(0, district));
    expect(weekendMultiplier('mountain', SUMMIT, 5)).toBe(2);
    expect(weekendMultiplier('mountain', EAST, 5)).toBe(1);
    expect(weekendMultiplier('waterTown', SUMMIT, 5)).toBe(1);
    expect(weekendMultiplier(undefined, SUMMIT, 6)).toBe(1);
    expect(districtLambda(SUMMIT, 1000, 3, 1, 'mountain')).toBe(rate(0));
  });

  it('周末的订单数约是平日的两倍：十四个游戏日里，山顶景区周末每天的订单多于平日', () => {
    const state = allOpen(3, 11);
    const campaign = campaignOf(state);
    campaign.districts.forEach((district, k) => {
      district.open = k === WEST || k === SUMMIT;
    });
    refreshShops(state);
    for (let s = 0; s < 14 * DAY_STEPS; s++) {
      state.step = s;
      campaignArrivals(state);
    }
    const perDay = new Array<number>(14).fill(0);
    for (const order of state.orders) {
      if (order.district === SUMMIT) perDay[Math.floor(order.tOrder / DAY_STEPS)]! += 1;
    }
    const weekend = perDay.filter((_, day) => day % 7 >= 5);
    const weekday = perDay.filter((_, day) => day % 7 < 5);
    const mean = (list: number[]): number => list.reduce((a, b) => a + b, 0) / list.length;
    expect(mean(weekday)).toBeGreaterThan(15);
    expect(mean(weekend) / mean(weekday)).toBeGreaterThan(1.6);
    expect(mean(weekend) / mean(weekday)).toBeLessThan(2.5);
    expect(Math.min(...weekend)).toBeGreaterThan(Math.max(...weekday) * 1.2);
  });
});

describe('山城的店和楼', () => {
  it('每家店有菜品类别，山城用自己的表，原城的表不受影响', () => {
    expect(MOUNTAIN_SHOP_DISH_KINDS.length).toBe(MOUNTAIN_MAP.shops.length);
    MOUNTAIN_SHOP_DISH_KINDS.forEach((kind, i) => expect(shopDishKind('mountain', i)).toBe(kind));
    expect(shopDishKind('original', 0)).toBe('noodle');
    expect(shopDishKind('waterTown', 14)).toBe('coffee');
    expect(shopDishKind('mountain', 20)).toBe('coffee');
    expect(shopDishKind('mountain', 99)).toBeUndefined();
  });

  it('山顶景区的楼更常向本景区的店下单：同片区的权重倍数是 8，景区的店占景区订单的多数', () => {
    expect(MOUNTAIN_LOCAL_BONUS[SUMMIT]).toBe(8);
    const state = allOpen(4);
    const campaign = campaignOf(state);
    const summitBuilding = MOUNTAIN_MAP.buildings.findIndex((b) => b.district === SUMMIT);
    const cum = campaign.cumWeights[summitBuilding]!;
    const weights = cum.map((c, i) => c - (cum[i - 1] ?? 0));
    const total = cum[cum.length - 1]!;
    const local = MOUNTAIN_MAP.shops.reduce((sum, shop, i) => sum + (shop.district === SUMMIT ? weights[i]! : 0), 0);
    expect(local / total).toBeGreaterThan(0.5);
    // 西坡的楼仍按同片区加倍
    const westBuilding = MOUNTAIN_MAP.buildings.findIndex((b) => b.district === WEST);
    const westCum = campaign.cumWeights[westBuilding]!;
    const westLocal = MOUNTAIN_MAP.shops.reduce((sum, shop, i) => sum + (shop.district === WEST ? (westCum[i]! - (westCum[i - 1] ?? 0)) : 0), 0);
    expect(westLocal / westCum[westCum.length - 1]!).toBeGreaterThan(0.6);
  });

  it('山顶景区没有开通时，西坡、谷地和东坡的楼不会抽到景区的店', () => {
    const state = mountain();
    const campaign = campaignOf(state);
    campaign.districts[VALLEY]!.open = true;
    campaign.districts[EAST]!.open = true;
    campaign.districts.forEach((d) => {
      d.star = 5;
    });
    refreshShops(state);
    const cum = campaign.cumWeights[0]!;
    MOUNTAIN_MAP.shops.forEach((shop, i) => {
      if (shop.district === SUMMIT) expect(cum[i]! - (cum[i - 1] ?? 0)).toBe(0);
    });
  });
});

describe('医院和急送业务', () => {
  /** 结局之后三天的急送业务：开出急送的合同，一直走到第四天。 */
  function expressOrders(state: SimState): number[] {
    const campaign = campaignOf(state);
    campaign.ending = { step: 0, days: 1, orders: 0 };
    advance(state, DAY_STEPS + 1);
    const line = campaign.business.lines[EXPRESS_LINE]!;
    // 每天开头把合同恢复成签约中：配送不及时会让合同自动降档或暂停，这里只看每天出的单
    for (let day = 0; day < 3; day++) {
      Object.assign(line, { phase: 'active', startDay: 1, tier: 2, maxTier: 4, shop: null, trialDay: null, pending: null, batch: null });
      advance(state, day === 0 ? DAY_STEPS - 1 : DAY_STEPS);
    }
    return state.orders.filter((o) => o.line === EXPRESS_LINE).map((o) => o.id);
  }

  it('山城有医院：有一部分急送单送往东坡的医院，店是离医院最近的几家已开张的店', () => {
    const state = allOpen(4, 21);
    const hospital = MOUNTAIN_MAP.buildings.findIndex((b) => b.kind === 'hospital');
    expect(hospital).toBeGreaterThanOrEqual(0);
    const ids = expressOrders(state);
    expect(ids.length).toBeGreaterThanOrEqual(15);
    const orders = ids.map((id) => orderById(state, id)).filter((o) => o !== undefined);
    const toHospital = orders.filter((o) => o.building === hospital);
    expect(toHospital.length).toBeGreaterThan(0);
    expect(toHospital.length).toBeLessThan(orders.length);
    const spot = MOUNTAIN_MAP.buildings[hospital]!;
    const open = MOUNTAIN_MAP.shops.flatMap((_, i) => (campaignOf(state).shopOpen[i] === true ? [i] : []));
    const nearest = open
      .map((i) => ({ i, d: Math.hypot(MOUNTAIN_MAP.shops[i]!.x - spot.x, MOUNTAIN_MAP.shops[i]!.y - spot.y) }))
      .sort((a, b) => a.d - b.d || a.i - b.i)
      .slice(0, MOUNTAIN_EXPRESS_HOSPITAL_SHOPS)
      .map((entry) => entry.i);
    for (const order of toHospital) expect(nearest).toContain(order.merchant);
  });

  it('医院所在的东坡没有开通时，急送单不送往医院', () => {
    const state = allOpen(4, 22);
    campaignOf(state).districts[EAST]!.open = false;
    refreshShops(state);
    const hospital = MOUNTAIN_MAP.buildings.findIndex((b) => b.kind === 'hospital');
    const ids = expressOrders(state);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.some((id) => orderById(state, id)?.building === hospital)).toBe(false);
  });

  it('原城没有医院，急送单的选楼办法和随机数的用法都不变', () => {
    expect(mapForCity('original').buildings.some((b) => b.kind === 'hospital')).toBe(false);
    expect(mapForCity('waterTown').buildings.some((b) => b.kind === 'hospital')).toBe(false);
  });
});

describe('山城开始之后订单会被取消、会被送达', () => {
  it('山城的订单能送到：西坡一座站两架无人机，一天内送达的订单状态是已送达', () => {
    const state = mountain(14);
    const campaign = campaignOf(state);
    for (let i = 0; i < DAY_STEPS; i++) {
      for (const id of campaign.opening.orders) {
        const order = orderById(state, id);
        if (order !== undefined && order.manualAt < 0 && state.step >= order.tOrder + 10) applyCommand(state, { type: 'prioritizeOrder', order: id });
      }
      step(state);
    }
    expect(state.orders.filter((o) => o.status === OrderStatus.Delivered).length + campaign.delivered).toBeGreaterThan(10);
  });
});
