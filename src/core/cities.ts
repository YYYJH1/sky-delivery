import { WATER_TOWN_MAP } from '../content/cities_v1.ts';
import type { CityId } from '../content/cities_v1.ts';
import { EAST_STATION_MAP, MAP_V1 } from '../content/map_v1.ts';
import type { MapV1 } from '../content/table_types.ts';

export function isCityId(value: unknown): value is CityId {
  return value === 'original' || value === 'waterTown';
}

export function mapForCity(city: CityId = 'original'): MapV1 {
  return city === 'waterTown' ? WATER_TOWN_MAP : EAST_STATION_MAP;
}

export function startingMapForCity(city: CityId = 'original'): MapV1 {
  return city === 'waterTown' ? WATER_TOWN_MAP : MAP_V1;
}
