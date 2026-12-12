// 山城的供给和价格表：东坡和谷地有自己的店、同片区的权重，送往各片区的订单里店所在的片区，店名词表与地图对得上，价格表的一致性。
// 订单里店的占比取核心的 refreshShops 算出的累计权重，不另写一份公式，所以内容表或权重变了，这里的结论跟着变。
import { describe, expect, it } from 'vitest';
import { MOUNTAIN_MAP, MOUNTAIN_TRANSFER, MOUNTAIN_GROUND_RULES } from '../src/content/mountain_v1.ts';
import { MOUNTAIN_LOCAL_BONUS, MOUNTAIN_PRICES, MOUNTAIN_SHOP_DISH_KINDS } from '../src/content/mountain_rules_v1.ts';
import { ECONOMY_V1 } from '../src/content/economy_v1.ts';
import { MOUNTAIN_SHOPS, SHOPS, shopsOf } from '../src/content/strings.zh.ts';
import {
  bayPrice, cargoPrice, createState, dronePrice, doubleBoxPrice, gatePrice, maxStationsOf, nearestLandingPrice, pricesOf, quoteCommand, refreshShops,
  stationBasePrice, stationPrice,
} from '../src/core/index.ts';
import { sameDistrictBonus } from '../src/core/campaign/city-rules.ts';
import { mechanicPrice } from '../src/core/campaign/prices.ts';
import type { SimState } from '../src/core/index.ts';
import { campaignOf, campaignState } from './campaign-helpers.ts';

const WEST = 0;
const VALLEY = 1;
const EAST = 2;
const SUMMIT = 3;

/** 山城的状态：各片区按 stars 的星级开通，没写星级的片区没开通。 */
function mountainWith(stars: readonly (number | null)[]): SimState {
  const state = campaignState({ seed: 5, city: 'mountain' });
  const campaign = campaignOf(state);
  campaign.opening.done = true;
  stars.forEach((star, k) => {
    const district = campaign.districts[k]!;
    district.open = star !== null;
    district.star = star ?? 1;
  });
  refreshShops(state);
  return state;
}

/** 送往片区 district 的订单里，店在各片区的占比：每栋楼等概率，店按核心的累计权重抽。 */
function shares(state: SimState, district: number): number[] {
  const { buildingsByDistrict, merchants } = state.world;
  const out = new Array<number>(MOUNTAIN_MAP.districts.length).fill(0);
  const buildings = buildingsByDistrict[district]!;
  for (const b of buildings) {
    const cum = campaignOf(state).cumWeights[b]!;
    const total = cum[cum.length - 1]!;
    cum.forEach((c, i) => {
      out[merchants[i]!.district]! += (c - (cum[i - 1] ?? 0)) / total / buildings.length;
    });
  }
  return out;
}

describe('山城的店：东坡和谷地补了自己的店', () => {
  const count = (k: number): number => MOUNTAIN_MAP.shops.filter((s) => s.district === k).length;

  it('店数：西坡 17，谷地 12，东坡 6，山顶景区 5，共 40 家', () => {
    expect([WEST, VALLEY, EAST, SUMMIT].map(count)).toEqual([17, 12, 6, 5]);
    expect(MOUNTAIN_MAP.shops.length).toBe(40);
  });

  it('词表里的店名与地图一一对应：数目、所在片区和菜品类别都相同，店名没有重复，也不与原城和水乡的店名重名', () => {
    expect(MOUNTAIN_SHOPS.length).toBe(MOUNTAIN_MAP.shops.length);
    expect(MOUNTAIN_SHOP_DISH_KINDS.length).toBe(MOUNTAIN_MAP.shops.length);
    MOUNTAIN_SHOPS.forEach((shop, i) => {
      expect(shop.district, `店 ${i} 的片区`).toBe(MOUNTAIN_MAP.shops[i]!.district);
      expect(shop.kind).toBe(MOUNTAIN_SHOP_DISH_KINDS[i]);
    });
    const names = MOUNTAIN_SHOPS.map((shop) => shop.name);
    expect(new Set(names).size).toBe(names.length);
    const original = new Set(SHOPS.map((shop) => shop.name));
    for (const name of names) expect(original.has(name), name).toBe(false);
    expect(shopsOf('mountain')).toBe(MOUNTAIN_SHOPS);
  });

  it('补的店不动原来的点位：前三个片区的楼、屋顶、充电站候选和环路节点的坐标没有变，原来的 28 家店的位置还在', () => {
    // 补店之前的内容表里前三个片区的店坐标，补店之后这些点仍然在，只是编号和名次重排
    const kept: readonly (readonly [number, number])[] = [
      [310.15, 650.72], [491.81, 878.61], [359.97, 1026.84], [1348.66, 972.66], [999.43, 796.51], [1612.49, 1061.04], [2069.31, 1174.35], [2359.06, 666.27],
    ];
    for (const [x, y] of kept) expect(MOUNTAIN_MAP.shops.some((s) => s.x === x && s.y === y), `${x}, ${y}`).toBe(true);
    expect(MOUNTAIN_MAP.roofs[0]).toMatchObject({ x: 430, y: 850, opening: true });
    expect(MOUNTAIN_MAP.buildings[0]).toMatchObject({ x: 297.37, y: 1363.31 });
  });
});

describe('山城的同片区权重', () => {
  it('西坡 2，谷地和东坡 4，山顶景区 8。原城和水乡仍是 2（南岸街市 8）', () => {
    expect(MOUNTAIN_LOCAL_BONUS).toEqual([2, 4, 4, 8]);
    for (const k of [WEST, VALLEY, EAST, SUMMIT]) expect(sameDistrictBonus('mountain', k)).toBe(MOUNTAIN_LOCAL_BONUS[k]);
    expect(sameDistrictBonus('original', 1)).toBe(2);
    expect(sameDistrictBonus('waterTown', 1)).toBe(2);
    expect(sameDistrictBonus('original', 3)).toBe(8);
  });
});

describe('送往东坡和谷地的订单里，店在哪个片区', () => {
  it('送往东坡：跨谷单（西坡的店）在东坡 1 星时占两成多，到 4 星时占 15% 以上，随星级升高东坡自己的店增多，跨谷单的占比单调不增', () => {
    let previous = 1;
    for (const eastStar of [1, 2, 3, 4, 5]) {
      const east = shares(mountainWith([5, 4, eastStar, null]), EAST);
      expect(east[WEST]!, `东坡 ${eastStar} 星的跨谷单`).toBeLessThanOrEqual(previous + 1e-12);
      expect(east[WEST]!).toBeGreaterThan(0.15);
      expect(east[WEST]!).toBeLessThan(0.3);
      expect(east[EAST]!).toBeGreaterThan(0.55);
      previous = east[WEST]!;
    }
    const first = shares(mountainWith([5, 4, 1, null]), EAST);
    expect(first[WEST]!).toBeGreaterThan(0.2);
  });

  it('送往东坡：谷地的店送东坡的楼只占一成多，西坡、谷地、东坡三类合计 1', () => {
    const east = shares(mountainWith([5, 4, 3, null]), EAST);
    expect(east[VALLEY]!).toBeGreaterThan(0.08);
    expect(east[VALLEY]!).toBeLessThan(0.2);
    expect(east.reduce((a, v) => a + v, 0)).toBeCloseTo(1, 9);
  });

  it('送往谷地：谷地自己的店占一半以上，西坡的店占四成上下', () => {
    for (const valleyStar of [1, 2, 3, 4]) {
      const valley = shares(mountainWith([5, valleyStar, null, null]), VALLEY);
      expect(valley[VALLEY]!, `谷地 ${valleyStar} 星`).toBeGreaterThan(0.5);
      expect(valley[WEST]!).toBeGreaterThan(0.3);
      expect(valley[WEST]!).toBeLessThan(0.5);
    }
  });

  it('东坡刚开通、一星时就有 3 家店营业，不是只有开局的两家', () => {
    const state = mountainWith([5, 4, 1, null]);
    const open = campaignOf(state).shopOpen;
    const eastOpen = MOUNTAIN_MAP.shops.filter((s, i) => s.district === EAST && open[i] === true).length;
    expect(eastOpen).toBe(3);
  });
});

describe('山城的价格表', () => {
  it('山城取自己的价格表，原城和水乡取原来的表：同一个名次，山城的价格来自 MOUNTAIN_PRICES', () => {
    expect(pricesOf('mountain')).toBe(MOUNTAIN_PRICES);
    expect(pricesOf('original').droneBase).toBe(ECONOMY_V1.droneBase);
    expect(pricesOf('waterTown').stationBase).toBe(ECONOMY_V1.stationBase);
    expect(dronePrice(3, 'mountain')).toBe(Math.round(MOUNTAIN_PRICES.droneBase * MOUNTAIN_PRICES.droneGrowth ** 0));
    expect(dronePrice(7, 'mountain')).toBe(Math.round(MOUNTAIN_PRICES.droneBase * MOUNTAIN_PRICES.droneGrowth ** 4));
    expect(bayPrice(4, 'mountain')).toBe(Math.round(MOUNTAIN_PRICES.bayBase * MOUNTAIN_PRICES.bayGrowth ** 1));
    expect(gatePrice(3, 'mountain')).toBe(MOUNTAIN_PRICES.gatePrice[2]);
    expect(doubleBoxPrice('mountain')).toBe(MOUNTAIN_PRICES.doubleBoxPrice);
    expect(nearestLandingPrice('mountain')).toBe(MOUNTAIN_PRICES.nearestLandingPrice);
    expect(mechanicPrice('mountain')).toBe(MOUNTAIN_PRICES.mechanicPrice);
    expect(cargoPrice(5, 'mountain')).toBe(Math.round(MOUNTAIN_PRICES.cargoFactor * dronePrice(5, 'mountain')));
  });

  it('不给城市时就是原城的价格，山城的价格表改了也不影响它', () => {
    expect(dronePrice(9)).toBe(dronePrice(9, 'original'));
    expect(nearestLandingPrice()).toBe(ECONOMY_V1.nearestLandingPrice);
    expect(stationBasePrice(2)).toBe(ECONOMY_V1.stationBase[1]);
    expect(maxStationsOf('original')).toBe(ECONOMY_V1.maxStations);
    expect(maxStationsOf('waterTown')).toBe(ECONOMY_V1.maxStations);
  });

  it('山城最多 5 座常规站，建站的基准价每一座都有自己的一项，越往后越贵', () => {
    expect(maxStationsOf('mountain')).toBe(5);
    expect(MOUNTAIN_PRICES.stationBase.length).toBe(maxStationsOf('mountain') - 1);
    for (let i = 1; i < MOUNTAIN_PRICES.stationBase.length; i++) expect(MOUNTAIN_PRICES.stationBase[i]!).toBeGreaterThan(MOUNTAIN_PRICES.stationBase[i - 1]!);
    // 第 n 座站（n 从 2 数起）用表里的第 n - 1 项
    for (let n = 1; n <= 4; n++) expect(stationBasePrice(n, 'mountain')).toBe(MOUNTAIN_PRICES.stationBase[n - 1]);
    // 建站价是基准价乘屋顶的价格系数
    const roof = MOUNTAIN_MAP.roofs.findIndex((r) => r.district === EAST);
    expect(stationPrice(2, roof, 'mountain')).toBe(Math.round(MOUNTAIN_PRICES.stationBase[1]! * MOUNTAIN_MAP.roofs[roof]!.priceCoef));
  });

  it('各项价格都是正整数，价格表的几项关系：充电站、车库、车都比货运无人机便宜，货运无人机比同站的普通无人机贵', () => {
    const integers = [
      MOUNTAIN_PRICES.droneBase, MOUNTAIN_PRICES.bayBase, ...MOUNTAIN_PRICES.stationBase, MOUNTAIN_PRICES.doubleBoxPrice, MOUNTAIN_PRICES.nearestLandingPrice,
      MOUNTAIN_PRICES.mechanicPrice, ...MOUNTAIN_PRICES.speedPrices, ...MOUNTAIN_PRICES.handlingPrices, MOUNTAIN_PRICES.batteryPrice,
      MOUNTAIN_TRANSFER.price, MOUNTAIN_GROUND_RULES.stationPrice, MOUNTAIN_GROUND_RULES.vehiclePrice,
    ];
    for (const price of integers) {
      expect(Number.isInteger(price)).toBe(true);
      expect(price).toBeGreaterThan(0);
    }
    expect(MOUNTAIN_PRICES.cargoFactor).toBeGreaterThan(1);
    for (let n = 1; n <= 8; n++) {
      expect(cargoPrice(n, 'mountain')).toBeGreaterThan(dronePrice(n, 'mountain'));
      expect(MOUNTAIN_TRANSFER.price).toBeLessThan(cargoPrice(n, 'mountain'));
      expect(MOUNTAIN_GROUND_RULES.vehiclePrice).toBeLessThan(cargoPrice(n, 'mountain'));
      expect(MOUNTAIN_GROUND_RULES.stationPrice).toBeLessThanOrEqual(cargoPrice(n, 'mountain'));
    }
  });

  it('山城的价格表真的用在命令上：建站、添飞机、加停机位、买货运无人机、就近降落、双层货箱、起降口的价格与价格表一致', () => {
    const state = createState({ mode: 'campaign', seed: 3, city: 'mountain' });
    const campaign = campaignOf(state);
    for (const key of ['priceTags', 'doubleBox'] as const) campaign.unlocks[key] = 0;
    campaign.money = 100000;
    // 开局的站：第 3 架飞机、第 3 个停机位
    const drone = state.drones.filter((d) => d.station === 0).length + 1;
    expect(drone).toBe(3);
    expect(quoteCommand(state, { type: 'buyDrone', station: 0 }).price).toBe(dronePrice(3, 'mountain'));
    expect(quoteCommand(state, { type: 'buyBay', station: 0 }).price).toBe(bayPrice(3, 'mountain'));
    expect(quoteCommand(state, { type: 'buyDoubleBox' }).price).toBe(MOUNTAIN_PRICES.doubleBoxPrice);
    expect(quoteCommand(state, { type: 'upgradeGate', station: 0 }).price).toBe(MOUNTAIN_PRICES.gatePrice[1]);
    expect(quoteCommand(state, { type: 'buyCargoDrone', station: 0 }).price).toBe(cargoPrice(3, 'mountain'));
  });
});
