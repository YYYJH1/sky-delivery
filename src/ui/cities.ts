import { CITY_IDS } from '../content/cities_v1.ts';
import type { CityId } from '../content/cities_v1.ts';
import type { CareerCatalog, CareerSlot } from '../save/index.ts';

export function cityFromSearch(search: string): CityId {
  const city = new URLSearchParams(search).get('city');
  return CITY_IDS.find(id => id === city) ?? 'original';
}

export function cityUrl(href: string, city: CityId): URL {
  const url = new URL(href);
  url.searchParams.delete('career');
  if (city === 'original') url.searchParams.delete('city');
  else url.searchParams.set('city', city);
  return url;
}

/**
 * 山城现在能不能进。mountainReached 是打开页面时按存档算好的：水乡有过结局，或者山城已有存档。
 * 会话中途水乡刚到结局时它还是旧值，所以现在就在水乡并且这一局已有结局（ended）也算开放。
 * 地图册里山城的卡、谷地夜市的卡和挑战码、进入谷地夜市都用这一个判断。
 */
export function isMountainOpen(current: CityId, mountainReached: boolean, ended: boolean): boolean {
  return mountainReached || (current === 'waterTown' && ended);
}

export function isHarborOpen(current: CityId, reached: boolean | undefined, ended: boolean): boolean {
  return current === 'harbor' || reached === true || (current === 'mountain' && ended);
}

export function careerFromSearch(search: string): CareerSlot | undefined {
  const value = new URLSearchParams(search).get('career');
  return value === '1' ? 1 : value === '2' ? 2 : undefined;
}

export function careerUrl(href: string, city: CityId, slot: CareerSlot): URL {
  const url = cityUrl(href, city);
  url.searchParams.set('career', String(slot));
  return url;
}

export type CityProgress =
  | { readonly name: string; readonly newer: true; readonly day?: never; readonly clock?: never }
  | { readonly name: string; readonly newer?: false; readonly day: number; readonly clock: string };

export function mapCareer(catalogue: CareerCatalog) {
  // 与 bootCareer 一致。读到较新版本就停止，空档才尝试另一档。
  const last = catalogue.slots.find(entry => entry.slot === catalogue.last);
  if (last?.newer || last?.step != null) return last;
  return catalogue.slots.find(entry => entry.step !== null || (catalogue.last === 2 && entry.slot === 1 && entry.newer));
}
