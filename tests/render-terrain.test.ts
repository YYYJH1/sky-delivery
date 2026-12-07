// 山城的地形：谷地的底色、台地的台阶、陡坎的短线。只由地图表和种子定，原城和水乡没有地形，片区的一层不带地形，地形自己按片区成层。
import { describe, expect, it } from 'vitest';
import { WATER_TOWN_MAP } from '../src/content/cities_v1.ts';
import { MAP_V1 } from '../src/content/map_v1.ts';
import { MOUNTAIN_MAP } from '../src/content/mountain_v1.ts';
import { assignDistricts, cityOfDistrict, riverCity, terrainCity } from '../src/render/districts.ts';
import type { Vec } from '../src/render/geometry.ts';
import { generateMapCity } from '../src/render/map-spec.ts';
import { PLATEAU_STEPS, SUMMIT_STEPS, TERRAIN_BLOCK_ALPHA, TERRAIN_TINT, hachuresAlong, roundedRectSamples, stepAlpha, terrainOfMap, wobblyOutline } from '../src/render/terrain.ts';
import { createRand } from '../src/render/rng.ts';
import { mapLayoutFor } from '../src/ui/map-state.ts';

const WEST = 0;
const VALLEY = 1;
const EAST = 2;
const SUMMIT = 3;

/** 点在闭合折线里（射线法）。 */
function inside(polygon: readonly Vec[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i] as Vec;
    const b = polygon[j] as Vec;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

describe('山城的地形：数据', () => {
  const pieces = terrainOfMap(MOUNTAIN_MAP);

  it('先是谷地的底色，再是三块台地各三级台阶，台阶从外到里排', () => {
    expect(pieces).toHaveLength(1 + 3 * 3);
    expect(pieces[0]).toMatchObject({ kind: 'floor', district: VALLEY, level: 0 });
    const steps = pieces.slice(1);
    expect(steps.every((piece) => piece.kind === 'step')).toBe(true);
    expect(steps.map((piece) => piece.district)).toEqual([WEST, WEST, WEST, EAST, EAST, EAST, SUMMIT, SUMMIT, SUMMIT]);
    expect(steps.map((piece) => piece.level)).toEqual([1, 2, 3, 1, 2, 3, 1, 2, 3]);
    expect(PLATEAU_STEPS).toHaveLength(3);
    expect(SUMMIT_STEPS).toHaveLength(3);
  });

  it('每一块轮廓取点密，外接框盖住全部轮廓，四周的点都在地图表给的范围附近', () => {
    for (const piece of pieces) {
      expect(piece.outline.length).toBeGreaterThan(60);
      const { x, y, w, h } = piece.bounds;
      for (const p of piece.outline) {
        expect(p.x).toBeGreaterThanOrEqual(x - 1e-9);
        expect(p.x).toBeLessThanOrEqual(x + w + 1e-9);
        expect(p.y).toBeGreaterThanOrEqual(y - 1e-9);
        expect(p.y).toBeLessThanOrEqual(y + h + 1e-9);
      }
      expect(x).toBeGreaterThan(-60);
      expect(x + w).toBeLessThan(MOUNTAIN_MAP.width + 60);
    }
  });

  it('同一个片区的台阶一级套一级：里面一级的轮廓都在外面一级的轮廓里面', () => {
    for (const district of [WEST, EAST, SUMMIT]) {
      const steps = pieces.filter((piece) => piece.kind === 'step' && piece.district === district);
      for (let k = 1; k < steps.length; k++) {
        const outer = steps[k - 1]!.outline;
        for (const p of steps[k]!.outline) expect(inside(outer, p.x, p.y)).toBe(true);
      }
    }
  });

  it('台地的台阶把片区的外框围在里面，谷地的底色盖住谷地片区的外框', () => {
    const rect = (id: string) => {
      const d = MOUNTAIN_MAP.districts.find((item) => item.id === id)!;
      return [d.x0, d.y0, d.x1, d.y1] as const;
    };
    for (const [district, id] of [[WEST, 'westSlope'], [EAST, 'eastSlope'], [SUMMIT, 'summit']] as const) {
      const inner = pieces.filter((piece) => piece.kind === 'step' && piece.district === district).at(-1)!;
      const [x0, y0, x1, y1] = rect(id);
      for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]] as const) expect(inside(inner.outline, x, y)).toBe(true);
    }
    const [x0, y0, x1, y1] = rect('valleyPlaza');
    for (const [x, y] of [[x0 + 20, y0 + 20], [x1 - 20, y0 + 20], [x0 + 20, y1 - 20], [x1 - 20, y1 - 20]] as const) expect(inside(pieces[0]!.outline, x, y)).toBe(true);
  });

  it('陡坎的短线只在最外一级台阶上，朝着谷地的一侧：西坡向东，东坡向西，山顶景区向南', () => {
    for (const piece of pieces) expect(piece.hachures.length > 0).toBe(piece.kind === 'step' && piece.level === 1);
    const first = (district: number) => pieces.find((piece) => piece.district === district && piece.level === 1)!;
    for (const [x0, , x1] of first(WEST).hachures) expect(x1).toBeGreaterThan(x0);
    for (const [x0, , x1] of first(EAST).hachures) expect(x1).toBeLessThan(x0);
    for (const [, y0, , y1] of first(SUMMIT).hachures) expect(y1).toBeGreaterThan(y0);
    // 短线伸出去的一端离轮廓不远
    for (const [, , x1] of first(WEST).hachures) expect(x1).toBeLessThan(MOUNTAIN_MAP.districts[WEST]!.x1 + PLATEAU_STEPS[0]! + 20 + 4 * 2);
    expect(y1Max(first(SUMMIT).hachures)).toBeLessThan(MOUNTAIN_MAP.districts[SUMMIT]!.y1 + SUMMIT_STEPS[0]! + 20);
  });

  it('同样的地图表得到同样的地形，换一个地图种子得到另一份起伏', () => {
    expect(terrainOfMap(MOUNTAIN_MAP)).toEqual(pieces);
    const other = terrainOfMap({ ...MOUNTAIN_MAP, mapSeed: MOUNTAIN_MAP.mapSeed + 1 });
    expect(other).toHaveLength(pieces.length);
    expect(other[0]!.outline).not.toEqual(pieces[0]!.outline);
  });

  it('原城和水乡的地图没有山城的四个片区，没有地形', () => {
    expect(terrainOfMap(MAP_V1)).toEqual([]);
    expect(terrainOfMap(WATER_TOWN_MAP)).toEqual([]);
    expect(terrainOfMap({ ...MOUNTAIN_MAP, districts: MOUNTAIN_MAP.districts.slice(0, 3) })).toEqual([]);
  });
});

function y1Max(lines: readonly (readonly [number, number, number, number])[]): number {
  return Math.max(...lines.map((line) => line[3]));
}

describe('山城的地形：深浅', () => {
  it('台阶一级压一级，累计看到的深浅就是 TERRAIN_TINT 里的数，都在 10% 到 55% 之间', () => {
    let shown = 0;
    TERRAIN_TINT.steps.forEach((target, k) => {
      const alpha = stepAlpha(k + 1);
      expect(alpha).toBeGreaterThan(0);
      shown = 1 - (1 - shown) * (1 - alpha);
      expect(shown).toBeCloseTo(target, 12);
      expect(target).toBeGreaterThanOrEqual(0.1);
      expect(target).toBeLessThanOrEqual(0.55);
    });
    expect(TERRAIN_TINT.floor).toBeGreaterThanOrEqual(0.1);
    expect(TERRAIN_TINT.steps).toEqual([...TERRAIN_TINT.steps].sort((a, b) => a - b));
  });
});

describe('轮廓的生成', () => {
  it('圆角矩形的取点沿周长均匀，法线是单位向量，四个角各有一段圆弧', () => {
    const samples = roundedRectSamples({ x: 0, y: 0, w: 200, h: 100 }, 30, 10);
    expect(samples.length).toBeGreaterThan(30);
    for (const s of samples) expect(Math.hypot(s.nx, s.ny)).toBeCloseTo(1, 9);
    for (let i = 1; i < samples.length; i++) {
      const gap = Math.hypot(samples[i]!.x - samples[i - 1]!.x, samples[i]!.y - samples[i - 1]!.y);
      expect(gap).toBeLessThan(11.5);
    }
    // 半径取到边长的一半为止
    expect(() => roundedRectSamples({ x: 0, y: 0, w: 40, h: 40 }, 999)).not.toThrow();
  });

  it('起伏的大小不超过给的幅度，同一个种子得到同一圈', () => {
    const rect = { x: 0, y: 0, w: 300, h: 200 };
    const flat = roundedRectSamples(rect, 40);
    const a = wobblyOutline(rect, 40, 5, createRand(7));
    expect(a).toHaveLength(flat.length);
    a.forEach((p, i) => expect(Math.hypot(p.x - flat[i]!.x, p.y - flat[i]!.y)).toBeLessThanOrEqual(5 + 1e-9));
    expect(wobblyOutline(rect, 40, 5, createRand(7))).toEqual(a);
    expect(wobblyOutline(rect, 40, 5, createRand(8))).not.toEqual(a);
    expect(wobblyOutline(rect, 40, 0, createRand(7))).toEqual(flat.map(({ x, y }) => ({ x, y })));
  });

  it('陡坎的短线长短相间，横着的边朝下，竖着的边朝左右', () => {
    const lines = hachuresAlong({ x: 0, y: 0, w: 400, h: 300 }, 'south', 20, createRand(3));
    expect(lines.length).toBeGreaterThan(20);
    for (const [x0, y0, , y1] of lines) {
      expect(y0).toBeGreaterThan(300);
      expect(y1).toBeGreaterThan(y0);
      expect(x0).toBeGreaterThanOrEqual(20 - 2);
      expect(x0).toBeLessThanOrEqual(380 + 2);
    }
    const long = lines.filter((_, i) => i % 2 === 0).map(([x0, y0, x1, y1]) => Math.hypot(x1 - x0, y1 - y0));
    const short = lines.filter((_, i) => i % 2 === 1).map(([x0, y0, x1, y1]) => Math.hypot(x1 - x0, y1 - y0));
    expect(Math.min(...long)).toBeGreaterThan(Math.max(...short));
  });
});

describe('山城的城市带地形', () => {
  const layout = mapLayoutFor(MOUNTAIN_MAP);
  const city = generateMapCity(MOUNTAIN_MAP, layout.region);

  it('山城的城市有地形，街区的底色半透明，让台阶和谷地的底色透出来；原城和水乡的城市没有这两项', () => {
    expect(city.terrain).toEqual(terrainOfMap(MOUNTAIN_MAP));
    expect(city.blockAlpha).toBe(TERRAIN_BLOCK_ALPHA);
    expect(TERRAIN_BLOCK_ALPHA).toBeGreaterThan(0.4);
    expect(TERRAIN_BLOCK_ALPHA).toBeLessThan(1);
    const original = generateMapCity(MAP_V1, mapLayoutFor(MAP_V1).region);
    expect(original.terrain).toBeUndefined();
    expect(original.blockAlpha).toBeUndefined();
    const water = generateMapCity(WATER_TOWN_MAP, mapLayoutFor(WATER_TOWN_MAP).region);
    expect(water.terrain).toBeUndefined();
    expect(water.blockAlpha).toBeUndefined();
  });

  it('地形不改街区和屋顶：有没有地形，生成的街区、楼、树、店的门面、候选屋顶都一样', () => {
    const { terrain: _terrain, blockAlpha: _alpha, ...rest } = city;
    const again = generateMapCity({ ...MOUNTAIN_MAP, districts: MOUNTAIN_MAP.districts.map((d) => ({ ...d })) }, layout.region);
    const { terrain: _t2, blockAlpha: _a2, ...restAgain } = again;
    expect(restAgain).toEqual(rest);
  });

  it('片区的一层不带地形（里面是空表），地形自己按片区成层；河和桥的一层也不带地形', () => {
    const membership = assignDistricts(city, layout.districts);
    for (let district = 0; district < 4; district++) {
      expect(cityOfDistrict(city, membership, district).terrain).toEqual([]);
      const part = terrainCity(city, district);
      expect(part.blocks).toEqual([]);
      expect(part.buildings).toEqual([]);
      expect(part.labels).toEqual([]);
      expect(part.bridges).toEqual([]);
      expect(part.terrain).toEqual(terrainOfMap(MOUNTAIN_MAP).filter((piece) => piece.district === district));
    }
    expect(riverCity(city).terrain).toEqual([]);
    expect(terrainCity(city, VALLEY).terrain).toHaveLength(1);
    // 没有地形的城市，片区的一层和河的一层都不多出这一项
    const original = generateMapCity(MAP_V1, mapLayoutFor(MAP_V1).region);
    expect('terrain' in cityOfDistrict(original, assignDistricts(original, mapLayoutFor(MAP_V1).districts), 0)).toBe(false);
    expect('terrain' in riverCity(original)).toBe(false);
    expect(terrainCity(original, 0).terrain).toEqual([]);
  });
});
