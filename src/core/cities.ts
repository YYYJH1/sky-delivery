import { HARBOR_MAP } from '../content/harbor_v1.ts';
import { CITY_IDS, WATER_TOWN_MAP } from '../content/cities_v1.ts';
import type { CityId } from '../content/cities_v1.ts';
import { EAST_STATION_MAP, MAP_V1 } from '../content/map_v1.ts';
import { MOUNTAIN_CARGO_OPEN } from '../content/mountain_rules_v1.ts';
import { MOUNTAIN_MAP, MOUNTAIN_RANGE_FACTOR } from '../content/mountain_v1.ts';
import type { CityGroundV1, MapV1 } from '../content/table_types.ts';
import type { TransferRules } from './transfer/types.ts';
import type { SimConfig } from './types.ts';

export function isCityId(value: unknown): value is CityId {
  return CITY_IDS.some(id => id === value);
}

/** 原城。南岸街市、东站街区、经营周、片区活动这些结局之后的内容只在原城有，水乡和山城没有。 */
export function isOriginalCity(city?: CityId): boolean {
  return city === undefined || city === 'original';
}

export function mapForCity(city: CityId = 'original'): MapV1 {
  if (city === 'harbor') return HARBOR_MAP;
  return city === 'waterTown' ? WATER_TOWN_MAP : city === 'mountain' ? MOUNTAIN_MAP : EAST_STATION_MAP;
}

export function startingMapForCity(city: CityId = 'original'): MapV1 {
  return city === 'original' ? MAP_V1 : mapForCity(city);
}

/** 城市的地面配送内容表：地图表里的 ground。没有路网的城市（原城、水乡）没有，经营模式里没有车库和车，也没有定时限飞。 */
export function groundForCity(city: CityId = 'original'): CityGroundV1 | undefined {
  return mapForCity(city).ground;
}

/** 城市的充电站内容表：地图表里的 transfer。没有充电站的城市（原城、水乡）没有，经营模式里也不能建充电站。 */
export function transferForCity(city: CityId = 'original'): TransferRules | undefined {
  return mapForCity(city).transfer;
}

/**
 * 城市自带的配置项：山城的无人机续航系数和货运无人机开放。原城和水乡没有，返回空对象，配置和状态哈希与没有这两项时逐位相同。
 * makeConfig 在调用方没给这两项时用它，所以新开的山城档从第一架飞机起就按系数算满电航程，配置跟着存档走，读档后不用再补。
 */
export function cityConfigDefaults(city: CityId | undefined): Pick<SimConfig, 'rangeFactor' | 'cargo'> {
  return city === 'mountain' ? { rangeFactor: MOUNTAIN_RANGE_FACTOR, ...(MOUNTAIN_CARGO_OPEN ? { cargo: true } : {}) } : {};
}
