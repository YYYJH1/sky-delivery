import { LANDING_PADS_V1 } from '../../content/landing_pads_v1.ts';
import { isOriginalCity, mapForCity } from '../cities.ts';
import type { CityId } from '../../content/cities_v1.ts';
import { nearestStation } from '../systems/orders.ts';
import type { SimState } from '../types.ts';
import { DISTRICT_EAST_STATION, DISTRICT_OFFICE, DISTRICT_SOUTH_MARKET } from '../world.ts';
import { bayCap, bayPrice, dronePrice, maxStationsOf } from './prices.ts';
import { extensionRoof } from './roof-extensions.ts';

export function isLandingPad(state: SimState, id: number): boolean {
  return state.campaign?.stations[id]?.kind === 'landingPad';
}

export function landingPadCount(state: SimState): number {
  return state.stations.filter((station) => !station.removed && isLandingPad(state, station.id)).length;
}

export function regularStationCount(state: SimState): number {
  return state.stations.filter((station) => !station.removed && !isLandingPad(state, station.id)).length;
}

/** 旧三区共四个常规站位。南岸与东站开通后各有一个只能建在本区的站位，这两个站位只在原城。水乡和山城的片区共用四个站位。 */
export function regularStationSlots(state: SimState, district?: number): number {
  const campaign = state.campaign;
  const roofs = mapForCity(state.config.city).roofs;
  const original = isOriginalCity(state.config.city);
  let old = 0;
  let market = 0;
  let east = 0;
  for (const station of state.stations) {
    if (station.removed || isLandingPad(state, station.id)) continue;
    const site = campaign?.stations[station.id];
    const location = site === undefined ? undefined : roofs[site.roof]?.district;
    if (original && location === DISTRICT_EAST_STATION) east++;
    else if (original && location === DISTRICT_SOUTH_MARKET) market++;
    else old++;
  }
  const marketSlots = Number(original && campaign?.districts[DISTRICT_SOUTH_MARKET]?.open === true && market === 0);
  const eastSlots = Number(original && campaign?.districts[DISTRICT_EAST_STATION]?.open === true && east === 0);
  const oldSlots = Math.max(0, maxStationsOf(state.config.city) - old);
  // 片区 3 在原城是南岸街市、在山城是山顶景区，片区 4 只有原城有（东站街区）。南岸街市和东站街区各有自己的站位，山顶景区和别的片区一样占常规站位
  if (original && district === DISTRICT_SOUTH_MARKET) return marketSlots;
  if (original && district === DISTRICT_EAST_STATION) return eastSlots;
  return district === undefined ? oldSlots + marketSlots + eastSlots : oldSlots;
}

/**
 * 第二座站的价是不是还留给写字楼区的第一座站。只有带 campaign.earlyDays 的局留，写字楼区有了常规站就不留了。
 * 留着的时候，两处先建哪一处，加起来花的钱都一样，先在老街再建一座也不会让写字楼区的第一座站涨价。
 */
export function officeStationReserved(state: SimState): boolean {
  const campaign = state.campaign;
  if (campaign?.earlyDays === undefined) return false;
  const roofs = mapForCity(state.config.city).roofs;
  return !state.stations.some((station) => !station.removed && !isLandingPad(state, station.id) &&
    roofs[campaign.stations[station.id]?.roof ?? -1]?.district === DISTRICT_OFFICE);
}

/**
 * 在片区 district 建下一座常规站时，按已有几座站定价。一般就是现有的常规站数，不含南岸街市和东站街区自己的站位。
 * 第二座站的价留给写字楼区时，在那里建按已有一座算，在别处建多算一座。
 */
export function stationPriceCount(state: SimState, district: number): number {
  const count = maxStationsOf(state.config.city) - regularStationSlots(state, 0);
  if (!officeStationReserved(state)) return count;
  return district === DISTRICT_OFFICE ? 1 : count + 1;
}

/**
 * 起降点要有两座常规站才谈得上，名额和阶段奖励里的起降点名额都按这个数判断。
 * 两处数法不同：landingPadLimit 数建过的常规站，退站不撤回名额，阶段奖励只数现在在运营的（regularStationCount）。
 */
export function hasPadStations(count: number): boolean {
  return count >= 2;
}

/** 建站后开放第一个名额，写字楼区到过三星后再开放一个。关闭站点或掉星不撤回名额。 */
export function landingPadLimit(state: SimState): number {
  const campaign = state.campaign;
  if (campaign === null || !hasPadStations(campaign.stations.filter((station) => station.kind !== 'landingPad').length)) return 0;
  const office = campaign.districts[DISTRICT_OFFICE];
  const eligible = (office?.open && office.star >= LANDING_PADS_V1.officeStar) ||
    campaign.days.some((day) => day.districts.some((district) =>
      district.district === DISTRICT_OFFICE && district.star >= LANDING_PADS_V1.officeStar));
  return Math.min(LANDING_PADS_V1.prices.length, 1 + Number(eligible) + (campaign.progress?.rewards.padSlots ?? 0));
}

export function landingPadBasePrice(count: number): number {
  return LANDING_PADS_V1.prices[Math.min(count, LANDING_PADS_V1.prices.length - 1)] as number;
}

export function landingPadPrice(count: number, roof: number, city?: CityId): number {
  return Math.round(landingPadBasePrice(count) * (mapForCity(city).roofs[roof]?.priceCoef ?? 1));
}

/** 给新起降点配指定架数的无人机，含自带机位之外的机位费用。 */
export function landingPadFleetPrice(count: number = LANDING_PADS_V1.bayLimit): number {
  if (!Number.isInteger(count) || count < 0 || count > LANDING_PADS_V1.bayLimit) throw new RangeError('invalid pad fleet');
  let price = 0;
  for (let n = 1; n <= count; n++) {
    price += dronePrice(n);
    if (n > LANDING_PADS_V1.baysAtBuild) price += bayPrice(n);
  }
  return price;
}

export function stationBayCap(state: SimState, id: number): number {
  if (isLandingPad(state, id)) return LANDING_PADS_V1.bayLimit;
  const info = state.campaign?.stations[id];
  const roof = info === undefined ? undefined : mapForCity(state.config.city).roofs[info.roof];
  if (roof === undefined) return state.stations[id]?.bays ?? 0;
  const extension = extensionRoof(state, id);
  return bayCap(roof.size, state.config.city) + (extension === undefined ? 0 : bayCap(extension.size, state.config.city));
}

/** 对照在两份局面使用建造时相同的店铺集合。 */
export function landingPadMerchants(state: SimState, id: number): number[] {
  return state.world.merchants.flatMap((merchant, index) =>
    nearestStation(state, merchant.x, merchant.y) === id ? [index] : []);
}
