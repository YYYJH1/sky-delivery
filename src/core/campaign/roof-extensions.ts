import { mapForCity } from '../cities.ts';
import { EXTENSION_BASE_PRICE, EXTENSION_DISTANCE, EXTENSION_TRAITS } from '../../content/postgame_upgrades_v1.ts';
import type { MapRoofV1 } from '../../content/table_types.ts';
import type { SimState } from '../types.ts';

export function roofExtensionPrice(roof: MapRoofV1): number {
  return Math.round(EXTENSION_BASE_PRICE * roof.priceCoef * EXTENSION_TRAITS[roof.size].priceFactor);
}

export function nearbyRoof(a: MapRoofV1, b: MapRoofV1): boolean {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return a !== b && a.district === b.district && dx * dx + dy * dy <= EXTENSION_DISTANCE * EXTENSION_DISTANCE;
}

export function extensionRoof(state: SimState, station: number): MapRoofV1 | undefined {
  const extension = state.campaign?.stations[station]?.extension;
  return extension === undefined ? undefined : mapForCity(state.config.city).roofs[extension.roof];
}
