import type { CityId } from '../content/cities_v1.ts';
import type { CareerSlot } from '../save/index.ts';

export function cityFromSearch(search: string): CityId {
  return new URLSearchParams(search).get('city') === 'waterTown' ? 'waterTown' : 'original';
}

export function cityUrl(href: string, city: CityId): URL {
  const url = new URL(href);
  url.searchParams.delete('career');
  if (city === 'original') url.searchParams.delete('city');
  else url.searchParams.set('city', city);
  return url;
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
