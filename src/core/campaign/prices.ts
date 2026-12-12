// 价格：按内容表里的参数算。飞机和停机位按每座站各自已有的数量计价，
// 每一档都从基础价直接算出后取整，不在上一档取整后的价格上累乘。
// 幂用整数次连乘算，不用 Math.pow，因为它的末位在不同的引擎之间可能不同。
// 价格表按城市取：山城有自己的一份（mountain_rules_v1 的 MOUNTAIN_PRICES），原城和水乡共用 economy_v1、cargo_v1、fleet_upgrades_v1 里的数。
import { CARGO_V1 } from '../../content/cargo_v1.ts';
import { ECONOMY_V1, SOUTH_MARKET_STATION_BASE } from '../../content/economy_v1.ts';
import { FLEET_UPGRADES_V1 } from '../../content/fleet_upgrades_v1.ts';
import { WATER_TOWN_BAY_CAP } from '../../content/cities_v1.ts';
import { MOUNTAIN_PRICES } from '../../content/mountain_rules_v1.ts';
import { MOUNTAIN_BAY_CAP } from '../../content/mountain_v1.ts';
import { isOriginalCity, mapForCity } from '../cities.ts';
import type { CityId } from '../../content/cities_v1.ts';
import type { CityPricesV1, RoofSize } from '../../content/table_types.ts';
import { DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET } from '../world.ts';
import { EAST_STATION_STATION_BASE } from './east-station.ts';

/** 这座城市的价格表。原城和水乡每次从内容表现取，山城直接用它自己的表。 */
export function pricesOf(city?: CityId): CityPricesV1 {
  if (city === 'mountain') return MOUNTAIN_PRICES;
  return {
    droneBase: ECONOMY_V1.droneBase,
    droneGrowth: ECONOMY_V1.droneGrowth,
    bayBase: ECONOMY_V1.bayBase,
    bayGrowth: ECONOMY_V1.bayGrowth,
    stationBase: ECONOMY_V1.stationBase,
    maxStations: ECONOMY_V1.maxStations,
    gatePrice: ECONOMY_V1.gatePrice,
    doubleBoxPrice: ECONOMY_V1.doubleBoxPrice,
    nearestLandingPrice: ECONOMY_V1.nearestLandingPrice,
    cargoFactor: CARGO_V1.priceFactor,
    mechanicPrice: FLEET_UPGRADES_V1.mechanicPrice,
    speedPrices: FLEET_UPGRADES_V1.speed.prices,
    handlingPrices: FLEET_UPGRADES_V1.handling.prices,
    batteryPrice: FLEET_UPGRADES_V1.battery.price,
  };
}

/** base 的 n 次方，n 是非负整数，连乘。 */
function powInt(base: number, n: number): number {
  let result = 1;
  for (let i = 0; i < n; i++) result *= base;
  return result;
}

/** 一座站的第 n 架飞机的价格（n 从 1 数起）：第 1、2 架是基础价，第 n 架（n 不小于 3）是 round(基础价 × 增长率^(n-3))。 */
export function dronePrice(n: number, city?: CityId): number {
  const e = pricesOf(city);
  if (n <= 2) return e.droneBase;
  return Math.round(e.droneBase * powInt(e.droneGrowth, n - 3));
}

/** 一座站的第 n 架货运无人机的价格（n 从 1 数起，货运无人机也算在这座站的机队里）：同一座站第 n 架普通无人机价格的倍数，取整。 */
export function cargoPrice(n: number, city?: CityId): number {
  return Math.round(pricesOf(city).cargoFactor * dronePrice(n, city));
}

/** 一座站的第 n 个停机位的价格（n 从 1 数起，新站自带前两个）：第 n 个（n 不小于 3）是 round(基础价 × 增长率^(n-3))。 */
export function bayPrice(n: number, city?: CityId): number {
  const e = pricesOf(city);
  const first = ECONOMY_V1.baysAtBuild + 1; // 新站自带之后的第一个，价格就是基础价
  if (n <= first) return e.bayBase;
  return Math.round(e.bayBase * powInt(e.bayGrowth, n - first));
}

/** 建第 count + 1 座站的基准价，count 是现有的站数。建站价还要乘屋顶的价格系数。 */
export function stationBasePrice(count: number, city?: CityId): number {
  const table = pricesOf(city).stationBase;
  const index = Math.min(Math.max(count - 1, 0), table.length - 1);
  return table[index] as number;
}

/** 在一块屋顶上建站的价格：基准价乘屋顶的价格系数，取整。 */
export function stationPrice(count: number, roof: number, city?: CityId): number {
  const site = mapForCity(city).roofs[roof]!;
  // 南岸街市和东站街区只有原城有，山城的片区 3 是山顶景区，按普通站的基准价
  const local = isOriginalCity(city);
  const base = local && site.district === DISTRICT_EAST_STATION ? EAST_STATION_STATION_BASE
    : local && site.district === DISTRICT_SOUTH_MARKET ? SOUTH_MARKET_STATION_BASE : stationBasePrice(count, city);
  return Math.round(base * site.priceCoef);
}

/** 一座城最多几座常规站：山城的片区多，比原城和水乡多一座。 */
export function maxStationsOf(city?: CityId): number {
  return pricesOf(city).maxStations;
}

/** 起降口升到 level 级（2 或 3）的价格。 */
export function gatePrice(level: number, city?: CityId): number {
  return pricesOf(city).gatePrice[level - 1] as number;
}

/** 起降口从 1 级升到 level 级一共花的钱：2 级到 level 级的升级价之和。1 级以下为 0。 */
export function gateUpgradesTotal(level: number, city?: CityId): number {
  let total = 0;
  for (let l = 2; l <= level; l++) total += gatePrice(l, city);
  return total;
}

/** 双层货箱的价格。 */
export function doubleBoxPrice(city?: CityId): number {
  return pricesOf(city).doubleBoxPrice;
}

/** 就近降落的价格。 */
export function nearestLandingPrice(city?: CityId): number {
  return pricesOf(city).nearestLandingPrice;
}

/** 机务员的聘用价。 */
export function mechanicPrice(city?: CityId): number {
  return pricesOf(city).mechanicPrice;
}

/** 机型提速或快速交接升到 level 级的价格（level 从 1 数起），没有这一级时返回 undefined。 */
export function fleetUpgradePrice(kind: 'speed' | 'handling', level: number, city?: CityId): number | undefined {
  const table = kind === 'speed' ? pricesOf(city).speedPrices : pricesOf(city).handlingPrices;
  return table[level - 1];
}

/** 长续航电池的价格。 */
export function batteryPrice(city?: CityId): number {
  return pricesOf(city).batteryPrice;
}

/** 屋顶大小对应的停机位上限。 */
export function bayCap(size: RoofSize, city?: CityId): number {
  return (city === 'waterTown' ? WATER_TOWN_BAY_CAP : city === 'mountain' ? MOUNTAIN_BAY_CAP : ECONOMY_V1.bayCap)[size];
}
