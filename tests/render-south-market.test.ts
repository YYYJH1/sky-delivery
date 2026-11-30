import { describe, expect, it } from 'vitest';
import { MAP_V1, ORIGINAL_MAP } from '../src/content/map_v1.ts';
import { WATER_TOWN_MAP } from '../src/content/cities_v1.ts';
import { CAMERA_MOVE_MS, worldToScreen } from '../src/render/camera.ts';
import { assignDistricts } from '../src/render/districts.ts';
import { overlapArea, rectCenter } from '../src/render/geometry.ts';
import { generateMapCity, HELIPAD_NEAR } from '../src/render/map-spec.ts';
import { CameraDirector } from '../src/ui/map-camera.ts';
import { BOARD_STRIP, MAP_PLAN, cameraFor, framedOf, insetsFor, mapLayoutFor } from '../src/ui/map-state.ts';

const layout = mapLayoutFor(ORIGINAL_MAP);
const early = ['open', 'open', 'open'] as const;
const revealed = ['open', 'open', 'open', 'faded'] as const;

describe('南岸街市地图', () => {
  it('把独立街市拼到原图，无需移动旧屋顶、店名和河道，街市与大学城留有街口', () => {
    const base = generateMapCity(MAP_V1, MAP_PLAN.region, HELIPAD_NEAR);
    const city = generateMapCity(ORIGINAL_MAP, layout.region, HELIPAD_NEAR);
    expect(layout.region.h).toBeGreaterThan(MAP_PLAN.region.h);
    expect(city.stations.slice(0, base.stations.length)).toEqual(base.stations);
    expect(city.shops.slice(0, base.shops.length)).toEqual(base.shops);
    expect(city.buildings.slice(0, base.buildings.length)).toEqual(base.buildings);
    expect(city.river).toEqual(base.river);
    expect(city.labels.map(({ district }) => district)).toEqual([0, 1, 2, 3]);

    const members = assignDistricts(city, layout.districts);
    const baseMembers = assignDistricts(base, MAP_PLAN.districts);
    expect(members.blocks.slice(0, base.blocks.length)).toEqual(baseMembers.blocks);
    expect(members.buildings.slice(0, base.buildings.length)).toEqual(baseMembers.buildings);
    const market = city.blocks.filter((_, index) => members.blocks[index] === 3);
    const original = city.blocks.filter((_, index) => members.blocks[index]! >= 0 && members.blocks[index]! < 3);
    expect(market.every((block) => block.style === 'market')).toBe(true);
    expect(market.every((block) => original.every((prior) => overlapArea(block.rect, prior.rect) === 0))).toBe(true);
    expect(city.shops.slice(base.shops.length).map(({ shop }) => shop).sort()).toEqual([28, 29, 30, 31]);
    for (const roof of city.stations.slice(base.stations.length)) {
      expect(members.buildings[roof.building]).toBe(3);
      const { x, y } = ORIGINAL_MAP.roofs[roof.roof]!;
      expect(rectCenter(roof.rect)).toEqual({ x, y });
    }
    expect(city.stations.slice(base.stations.length).map(({ roof }) => roof).sort()).toEqual([16, 17, 18]);

    const water = mapLayoutFor(WATER_TOWN_MAP);
    expect(water.districts).toHaveLength(3);
    expect(generateMapCity(WATER_TOWN_MAP, water.region).appendedDistricts).toBeUndefined();
  });

  it.each([[1280, 720], [1920, 1080]])('在 %s×%s 保留开区前视野，能单看街市再返回全城', (width, height) => {
    const view = { width, height, dpr: 1, uiScale: height / 1080 };
    const director = new CameraDirector(view, early, layout);
    const prior = cameraFor(view);
    const oldRoof = MAP_V1.roofs[0]!;
    const before = worldToScreen(MAP_PLAN.board, prior, oldRoof.x, oldRoof.y);
    const hidden = worldToScreen(layout.board, director.camera, oldRoof.x, oldRoof.y);
    expect(director.camera.scale).toBeCloseTo(prior.scale, 9);
    expect(Math.abs(hidden.x - before.x)).toBeLessThan(1);
    expect(Math.abs(hidden.y - before.y)).toBeLessThan(1);
    director.focusDistrict(3);
    expect(director.focusedDistrict).toBeNull();
    director.focusDistrict(0);
    director.update(early, 0);
    expect(director.focusedDistrict).toBe(0);
    director.update(revealed, CAMERA_MOVE_MS);
    expect(director.focusedDistrict).toBeNull();
    const overview = director.update(revealed, CAMERA_MOVE_MS * 2).camera;
    expect(overview).toEqual(cameraFor(view, framedOf(revealed, layout), layout));

    director.focusDistrict(3);
    director.update(revealed, CAMERA_MOVE_MS * 3);
    const close = director.update(revealed, CAMERA_MOVE_MS * 4).camera;
    expect(close.scale).toBeGreaterThan(overview.scale);
    const insets = insetsFor(view.uiScale);
    for (const { x, y } of ORIGINAL_MAP.roofs.filter((roof) => roof.district === 3)) {
      const screen = worldToScreen(layout.board, close, x, y);
      expect(screen.x).toBeGreaterThan(0);
      expect(screen.x).toBeLessThan(width - BOARD_STRIP * view.uiScale);
      expect(screen.y).toBeGreaterThan(insets.top!);
      expect(screen.y).toBeLessThan(height - insets.bottom!);
    }
    director.focusDistrict(null);
    director.update(revealed, CAMERA_MOVE_MS * 5);
    expect(director.update(revealed, CAMERA_MOVE_MS * 6).camera).toEqual(overview);
  });
});
