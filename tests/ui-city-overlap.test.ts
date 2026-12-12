import { expect, it } from 'vitest';
import { MOUNTAIN_MAP } from '../src/content/mountain_v1.ts';
import { MOUNTAIN_DISTRICTS, MOUNTAIN_SHOPS } from '../src/content/strings.zh.ts';
import { markerUnits } from '../src/render/camera.ts';
import { overlapArea } from '../src/render/geometry.ts';
import { generateMapCity } from '../src/render/map-spec.ts';
import { boxAt, districtFootprints, nameWorld, placeNames } from '../src/render/names.ts';
import { frontDepth, frontZone, railEnds } from '../src/render/scene.ts';
import { districtLabelRects, mapLayoutFor } from '../src/ui/map-state.ts';
import { mapCareer } from '../src/ui/cities.ts';

it('地图册跟随读档的顺序，最近档来自较新版本时不能把另一档当作最近档', () => {
  const slot = { name: '', occupied: true, damaged: false, savedAt: null };
  const first = { ...slot, slot: 1 as const, newer: false, step: 3601 };
  const second = { ...slot, slot: 2 as const, newer: true, step: null };
  expect(mapCareer({ last: 2, token: null, slots: [first, second] })).toEqual(second);
  expect(mapCareer({ last: 2, token: null, slots: [first, { ...second, newer: false }] })).toEqual(first);
});

it('西坡开业时，缩放镜头后店名避开片区名', () => {
  const layout = mapLayoutFor(MOUNTAIN_MAP);
  const city = generateMapCity(MOUNTAIN_MAP, layout.region);
  const footprint = districtFootprints(city, layout.districts)[0]!;
  const world = nameWorld(city, d => MOUNTAIN_DISTRICTS[d]!);
  const [district] = districtLabelRects(city.labels, ['open'], 'mountain');
  for (const zoom of [0.4, 0.55, 0.7, 0.8, 0.9, 1]) {
    const u = markerUnits(zoom);
    const sites = city.shops.filter(({ shop }) => {
      const data = MOUNTAIN_MAP.shops[shop]!;
      return data.district === 0 && data.opensAtStar <= 1;
    }).map(front => ({
      shop: front.shop, front, zone: frontZone(front, u.ticket), rail: railEnds(front, u.ticket),
      depth: frontDepth(u.ticket), footprint,
      size: { w: (13 * MOUNTAIN_SHOPS[front.shop]!.name.length + 8) * u.text,
        h: 23 * u.text, ax: 4 * u.text, ay: 16 * u.text },
    }));
    const placed = placeNames(sites, world);
    for (const site of sites) expect(overlapArea(boxAt(site.size, placed.get(site.shop)!), district!),
      MOUNTAIN_SHOPS[site.shop]!.name + ' ' + zoom).toBe(0);
  }
});
