import type { CityId } from '../content/cities_v1.ts';

export function cityFromSearch(search: string): CityId {
  return new URLSearchParams(search).get('city') === 'waterTown' ? 'waterTown' : 'original';
}

export function cityUrl(href: string, city: CityId): URL {
  const url = new URL(href);
  if (city === 'original') url.searchParams.delete('city');
  else url.searchParams.set('city', city);
  return url;
}
