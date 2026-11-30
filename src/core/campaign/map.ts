// 经营模式的地图：由内容表 map_v1 做成核心用的 World，以及开店之后重算抽店的累计权重。
import { mapForCity, startingMapForCity } from '../cities.ts';
import type { CityId } from '../../content/cities_v1.ts';
import { SOUTH_MARKET_LOCAL_BONUS } from '../../content/districts_v1.ts';
import { ORIGINAL_MAP } from '../../content/map_v1.ts';
import { CONTENT_VERSION } from '../../content/version.ts';
import { detExp, detLn } from '../detmath.ts';
import { Hasher } from '../hash.ts';
import type { Building, Merchant, SimState, World } from '../types.ts';
import { DISTANCE_SCALE, DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET, HEAT_EXPONENT, SAME_DISTRICT_BONUS, dist } from '../world.ts';
import { EAST_STATION_REVEAL_STAR } from './east-station.ts';

/**
 * 地图 v1 的 World：28 家店、42 栋楼、三个片区的范围。店的热度权重与沙盒相同，按热度名次算。
 * 抽店的累计权重随开张的店变化，放在 state.campaign.cumWeights 里，所以这里的 cumWeights 是空的。
 */
export function buildCampaignWorld(city?: CityId, expanded: boolean | 'eastStation' = false): World {
  const map = city === 'waterTown' || !expanded ? startingMapForCity(city) : expanded === true ? ORIGINAL_MAP : mapForCity(city);
  const merchants: Merchant[] = map.shops.map((s) => ({
    x: s.x,
    y: s.y,
    district: s.district,
    rank: s.rank,
    weight: detExp(-HEAT_EXPONENT * detLn(s.rank)),
  }));
  const buildings: Building[] = map.buildings.map((b) => ({ x: b.x, y: b.y, district: b.district }));
  const buildingsByDistrict = map.districts.map((_, k) => {
    const idx: number[] = [];
    buildings.forEach((b, i) => {
      if (b.district === k) idx.push(i);
    });
    return idx;
  });
  const world: World = {
    width: map.width,
    height: map.height,
    districts: map.districts.map((d) => ({ ...d })),
    merchants,
    buildings,
    buildingsByDistrict,
    cumWeights: [],
    digest: '',
  };
  world.digest = digestCampaignWorld(world, map.version, city);
  return world;
}

export function southMarketShown(state: SimState): boolean {
  return state.config.city !== 'waterTown' && state.campaign?.ending != null && state.campaign.districts[DISTRICT_SOUTH_MARKET] !== undefined;
}

export function eastStationShown(state: SimState): boolean {
  return state.config.city !== 'waterTown' && state.campaign?.districts[DISTRICT_EAST_STATION] !== undefined;
}

export function eastStationCanReveal(state: SimState): boolean {
  const campaign = state.campaign;
  const south = campaign?.districts[DISTRICT_SOUTH_MARKET];
  if (state.config.city === 'waterTown' || campaign?.ending == null || south?.open !== true || eastStationShown(state)) return false;
  return south.star >= EAST_STATION_REVEAL_STAR ||
    campaign.days.some((day) => day.districts.some(({ district, star, fromStar }) =>
      district === DISTRICT_SOUTH_MARKET && Math.max(star, fromStar) >= EAST_STATION_REVEAL_STAR));
}

/** 结局后扩展原地图，旧店、楼、屋顶和订单依然使用原来的编号。 */
export function expandSouthMarket(state: SimState): boolean {
  const campaign = state.campaign;
  if (campaign?.ending == null || state.config.city === 'waterTown' || southMarketShown(state)) return false;
  appendDistrict(state, true, ORIGINAL_MAP.roofs.length);
  return true;
}

/** 南岸达到三星后，只向原有地图与存档索引的末尾追加东站。 */
export function expandEastStation(state: SimState): boolean {
  if (!eastStationCanReveal(state)) return false;
  appendDistrict(state, 'eastStation', mapForCity(state.config.city).roofs.length);
  return true;
}

function appendDistrict(state: SimState, stage: true | 'eastStation', roofCount: number): void {
  const campaign = state.campaign!;
  state.world = buildCampaignWorld(state.config.city, stage);
  campaign.districts.push({ open: false, star: 1 });
  campaign.rating.push({ misses: 0, noUpgrade: 0 });
  campaign.roofStation.push(...Array.from({ length: roofCount - campaign.roofStation.length }, () => -1));
  campaign.contentVersion = CONTENT_VERSION;
  refreshShops(state);
}

function digestCampaignWorld(world: World, version: number, city?: CityId): string {
  const h = new Hasher();
  h.str('campaign');
  h.num(version);
  if (city === 'waterTown') h.str(city);
  h.num(world.merchants.length);
  for (const m of world.merchants) {
    h.num(m.x);
    h.num(m.y);
    h.num(m.district);
    h.num(m.rank);
    h.num(m.weight);
  }
  h.num(world.buildings.length);
  for (const b of world.buildings) {
    h.num(b.x);
    h.num(b.y);
    h.num(b.district);
  }
  return h.digest();
}

/**
 * 按片区的开通情况和星级重算哪些店已开张，以及每栋楼对各店的累计抽取权重。
 * 店开张的条件：片区已开通，并且片区的星级不低于这家店的开张星级（地图 v1 的 opensAtStar）。
 * 开张之后不会关：片区掉星时已经开张的店照常营业。
 * 权重为热度 × exp(-距离 / 700) × 同片区加权。南岸楼宇更常向本街市下单，其他片区沿用原权重。
 * 开通片区时调用，日结让片区升星、新店开张时也调用。
 */
export function refreshShops(state: SimState): void {
  const campaign = state.campaign;
  if (campaign === null) throw new Error('refreshShops is only for the campaign mode');
  const { merchants, buildings } = state.world;
  const before = campaign.shopOpen;
  campaign.shopOpen = mapForCity(state.config.city).shops.slice(0, merchants.length).map((shop, i) => {
    const district = campaign.districts[shop.district];
    return before[i] === true || (district !== undefined && district.open && district.star >= shop.opensAtStar);
  });
  campaign.cumWeights = buildings.map((b) => {
    let total = 0;
    const localBonus = b.district === DISTRICT_SOUTH_MARKET ? SOUTH_MARKET_LOCAL_BONUS : SAME_DISTRICT_BONUS;
    return merchants.map((s, i) => {
      // 东站的日常单走本地商户，原四区沿用自己的店铺抽取范围。
      if (campaign.shopOpen[i] && (s.district === DISTRICT_EAST_STATION) === (b.district === DISTRICT_EAST_STATION)) {
        const bonus = s.district === b.district ? localBonus : 1;
        total += s.weight * detExp(-dist(s.x, s.y, b.x, b.y) / DISTANCE_SCALE) * bonus;
      }
      return total;
    });
  });
}
