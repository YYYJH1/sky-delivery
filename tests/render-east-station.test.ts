import { describe, expect, it } from 'vitest';
import { EAST_STATION_MAP, ORIGINAL_MAP } from '../src/content/map_v1.ts';
import { assignDistricts, cityOfDistrict, riverCity } from '../src/render/districts.ts';
import { CAMERA_MOVE_MS, worldToScreen } from '../src/render/camera.ts';
import { contains, overlapArea, rectCenter } from '../src/render/geometry.ts';
import { generateMapCity, HELIPAD_NEAR } from '../src/render/map-spec.ts';
import { CameraDirector } from '../src/ui/map-camera.ts';
import { BOARD_STRIP, cameraFor, framedOf, insetsFor, mapLayoutFor } from '../src/ui/map-state.ts';

const legacyLayout = mapLayoutFor(ORIGINAL_MAP);
const layout = mapLayoutFor(EAST_STATION_MAP);
const legacy = generateMapCity(ORIGINAL_MAP, legacyLayout.region, HELIPAD_NEAR);
const city = generateMapCity(EAST_STATION_MAP, layout.region, HELIPAD_NEAR);
const membership = assignDistricts(city, layout.districts);

describe('东站街区地图', () => {
  it('在同一世界坐标系追加东站，保留原四区的所有点、生成结果和图层归属', () => {
    for (const key of ['districts', 'shops', 'buildings', 'roofs'] as const) {
      expect(EAST_STATION_MAP[key].slice(0, ORIGINAL_MAP[key].length)).toEqual(ORIGINAL_MAP[key]);
    }
    expect(EAST_STATION_MAP.river).toEqual(ORIGINAL_MAP.river);
    for (const key of ['blocks', 'buildings', 'trees', 'yards', 'stations', 'streets', 'shops', 'labels', 'landmarks'] as const) {
      expect(city[key]?.slice(0, legacy[key]?.length)).toEqual(legacy[key]);
    }
    expect(city.river).toEqual(legacy.river);
    const legacyMembership = assignDistricts(legacy, legacyLayout.districts);
    for (const key of ['blocks', 'buildings', 'trees', 'yards'] as const) {
      expect(membership[key].slice(0, legacyMembership[key].length)).toEqual(legacyMembership[key]);
    }
  });

  it('把站台留在东站专属图层，生成的屋顶、商铺和地址都在车站空带之外', () => {
    const part = cityOfDistrict(city, membership, 4);
    const terminal = part.landmarks?.[0];
    expect(part.landmarks).toHaveLength(1);
    expect(terminal?.kind).toBe('railTerminal');
    expect(riverCity(city).landmarks).toEqual([]);
    expect(part.blocks.length).toBeGreaterThan(3);
    expect(part.blocks.every((block) => block.style === 'rail')).toBe(true);
    expect(part.buildings.every((building) => overlapArea(building.rect, terminal!.rect) === 0)).toBe(true);
    expect(part.buildings.filter(({ role }) => role.type === 'home')).toHaveLength(9);
    expect(part.buildings.filter(({ role }) => role.type === 'shop')).toHaveLength(4);
    const roofs = city.stations.slice(legacy.stations.length).sort((a, b) => a.roof - b.roof);
    expect(roofs.map(({ roof }) => roof)).toEqual([19, 20, 21]);
    for (const { roof, rect, building } of roofs) {
      const { x, y } = EAST_STATION_MAP.roofs[roof]!;
      expect(rectCenter(rect)).toEqual({ x, y });
      expect(contains(layout.districts[4]!, x, y)).toBe(true);
      expect(membership.buildings[building]).toBe(4);
    }
  });

  it.each([[1280, 720], [1920, 1080]])('在 %s×%s 延续旧视野并让玩家单独查看东站', (width, height) => {
    const view = { width, height, dpr: 1, uiScale: height / 1080 };
    const before = ['open', 'open', 'open', 'open', 'hidden'] as const;
    const shown = ['open', 'open', 'open', 'open', 'faded'] as const;
    const oldOverview = cameraFor(view, undefined, legacyLayout);
    const director = new CameraDirector(view, before, layout);
    expect(director.camera.scale).toBeCloseTo(oldOverview.scale, 9);
    director.focusDistrict(4);
    expect(director.focusedDistrict).toBeNull();
    director.update(shown, CAMERA_MOVE_MS);
    const overview = director.update(shown, 2 * CAMERA_MOVE_MS).camera;
    expect(overview).toEqual(cameraFor(view, framedOf(shown, layout), layout));
    director.focusDistrict(4);
    director.update(shown, 3 * CAMERA_MOVE_MS);
    const closer = director.update(shown, 4 * CAMERA_MOVE_MS).camera;
    expect(closer.scale).toBeGreaterThan(overview.scale);
    const insets = insetsFor(view.uiScale);
    for (const { x, y } of EAST_STATION_MAP.roofs.slice(ORIGINAL_MAP.roofs.length)) {
      const screen = worldToScreen(layout.board, closer, x, y);
      expect(screen.x).toBeGreaterThan(0);
      expect(screen.x).toBeLessThan(width - BOARD_STRIP * view.uiScale);
      expect(screen.y).toBeGreaterThan(insets.top!);
      expect(screen.y).toBeLessThan(height - insets.bottom!);
    }
  });
});
