// 山城的地形：两侧台地夹一条谷地，山顶景区在北面更高的地方。印刷片区图的画法：
// 谷地是一块另一种底色，台地是一圈一圈的台阶，每一级台阶有一条等高线，台地朝着谷地的一侧画陡坎的短线。
// 地形只由地图表里的片区范围定，不依赖街区和屋顶，所以街区生成的结果不受它影响。
// 纯函数，不碰画布和 Pixi，输出只由地图表和种子决定，同一份地图画出同一块地形。每一块归一个片区，跟着这个片区的显示状态走：
// 没显示的不画，显示了没开通的淡画。
import type { MapV1 } from '../content/table_types.ts';
import type { TerrainPiece } from './city-types.ts';
import type { Rect, Vec } from './geometry.ts';
import { inflate } from './geometry.ts';
import { createRand, mixSeed, range } from './rng.ts';
import type { Rand } from './rng.ts';

/** 台地的台阶：离片区外框多远，从外到里。最外一级最低。 */
export const PLATEAU_STEPS: readonly number[] = [70, 45, 20];
/** 山顶景区的台阶，台地比它宽一些。 */
export const SUMMIT_STEPS: readonly number[] = [50, 32, 14];
/** 谷地底色比谷地片区的外框向四周多出多少。北面取负数，往里收，给山顶景区台阶下沿的陡坎留位置。 */
export const FLOOR_MARGIN = { west: 30, east: 30, north: -10, south: 40 } as const;
/** 台阶的最大轮廓起伏，世界单位。比相邻两级的间距小得多，两级不会交叉。 */
const WOBBLE = 4;
/** 轮廓上取点的间距。 */
const SAMPLE_STEP = 12;
/** 陡坎的短线：间距，长短两种长度，朝低处伸出去。 */
const HACHURE_STEP = 11;
const HACHURE_LONG = 14;
const HACHURE_SHORT = 8;

/** 有地形的城市里街区底色的不透明度：台阶和谷地的底色从街区下面透出来，台地上和谷地里的街区看得出深浅。 */
export const TERRAIN_BLOCK_ALPHA = 0.62;

/** 台阶和谷地底色的不透明度：最外一级到最里一级看到的累计深浅，以及谷地底色。 */
export const TERRAIN_TINT = { floor: 0.1, steps: [0.1, 0.15, 0.2] as readonly number[] } as const;

/**
 * 一级台阶单独的不透明度：台阶一级压一级，累计看到的深浅是 TERRAIN_TINT.steps 里的数。
 * 前几级累计看到 shown 之后，这一级要再加到 target，单独的不透明度 = 1 - (1 - target) / (1 - shown)。
 */
export function stepAlpha(level: number): number {
  const steps = TERRAIN_TINT.steps;
  const target = steps[Math.max(0, Math.min(steps.length - 1, level - 1))] as number;
  const shown = level <= 1 ? 0 : (steps[Math.min(steps.length - 1, level - 2)] as number);
  return 1 - (1 - target) / (1 - shown);
}

/** 山城的片区在地图表里的位置：西坡、谷地、东坡、山顶景区。别的地图没有这一套片区，不画地形。 */
function mountainRects(map: MapV1): { west: Rect; valley: Rect; east: Rect; summit: Rect } | null {
  const find = (id: string): Rect | null => {
    const d = map.districts.find((item) => item.id === id);
    return d === undefined ? null : { x: d.x0, y: d.y0, w: d.x1 - d.x0, h: d.y1 - d.y0 };
  };
  const west = find('westSlope');
  const valley = find('valleyPlaza');
  const east = find('eastSlope');
  const summit = find('summit');
  return west === null || valley === null || east === null || summit === null ? null : { west, valley, east, summit };
}

interface Sample extends Vec {
  /** 轮廓在这里的向外的法线。 */
  readonly nx: number;
  readonly ny: number;
}

/** 圆角矩形的轮廓，沿周长每 step 取一个点，顺时针，带向外的法线。 */
export function roundedRectSamples(rect: Rect, radius: number, step = SAMPLE_STEP): Sample[] {
  const r = Math.max(0, Math.min(radius, rect.w / 2, rect.h / 2));
  const x0 = rect.x;
  const y0 = rect.y;
  const x1 = rect.x + rect.w;
  const y1 = rect.y + rect.h;
  const out: Sample[] = [];
  const edge = (ax: number, ay: number, bx: number, by: number, nx: number, ny: number): void => {
    const length = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.round(length / step));
    for (let i = 0; i < n; i++) out.push({ x: ax + ((bx - ax) * i) / n, y: ay + ((by - ay) * i) / n, nx, ny });
  };
  const arc = (cx: number, cy: number, from: number, to: number): void => {
    const length = Math.abs(to - from) * r;
    const n = Math.max(1, Math.round(length / step));
    for (let i = 0; i < n; i++) {
      const a = from + ((to - from) * i) / n;
      out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), nx: Math.cos(a), ny: Math.sin(a) });
    }
  };
  edge(x0 + r, y0, x1 - r, y0, 0, -1);
  arc(x1 - r, y0 + r, -Math.PI / 2, 0);
  edge(x1, y0 + r, x1, y1 - r, 1, 0);
  arc(x1 - r, y1 - r, 0, Math.PI / 2);
  edge(x1 - r, y1, x0 + r, y1, 0, 1);
  arc(x0 + r, y1 - r, Math.PI / 2, Math.PI);
  edge(x0, y1 - r, x0, y0 + r, -1, 0);
  arc(x0 + r, y0 + r, Math.PI, Math.PI * 1.5);
  return out;
}

/** 沿轮廓的一维平滑起伏：三个周期不同的正弦相加，相位随机，值在 [-1, 1] 之内。 */
function rippleOf(rand: Rand): (s: number) => number {
  const ripples = [
    { period: 190, weight: 0.55, phase: range(rand, 0, Math.PI * 2) },
    { period: 110, weight: 0.3, phase: range(rand, 0, Math.PI * 2) },
    { period: 63, weight: 0.15, phase: range(rand, 0, Math.PI * 2) },
  ];
  return (s) => ripples.reduce((sum, w) => sum + w.weight * Math.sin((2 * Math.PI * s) / w.period + w.phase), 0);
}

/** 一圈有起伏的轮廓：圆角矩形的每个点沿法线挪一点，起伏的大小是 amplitude。 */
export function wobblyOutline(rect: Rect, radius: number, amplitude: number, rand: Rand): Vec[] {
  const samples = roundedRectSamples(rect, radius);
  const ripple = rippleOf(rand);
  let s = 0;
  return samples.map((p, i) => {
    if (i > 0) s += Math.hypot(p.x - (samples[i - 1] as Sample).x, p.y - (samples[i - 1] as Sample).y);
    const d = amplitude * ripple(s);
    return { x: p.x + p.nx * d, y: p.y + p.ny * d };
  });
}

function boundsOf(points: readonly Vec[]): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

type Facing = 'east' | 'west' | 'south';

/**
 * 陡坎的短线：台地朝着谷地的一侧，从台阶的外沿朝低处伸，长短相间，方向有一点歪。
 * facing 是低处在哪一边：西坡的低处在东边，东坡在西边，山顶景区在南边。
 */
export function hachuresAlong(edge: Rect, facing: Facing, corner: number, rand: Rand): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const horizontal = facing === 'south';
  const from = (horizontal ? edge.x : edge.y) + corner;
  const to = (horizontal ? edge.x + edge.w : edge.y + edge.h) - corner;
  const base = facing === 'east' ? edge.x + edge.w : facing === 'west' ? edge.x : edge.y + edge.h;
  const sign = facing === 'west' ? -1 : 1;
  let index = 0;
  for (let at = from; at <= to; at += HACHURE_STEP, index++) {
    const length = (index % 2 === 0 ? HACHURE_LONG : HACHURE_SHORT) * range(rand, 0.85, 1.15);
    const slant = range(rand, -0.12, 0.12);
    const along = at + range(rand, -1.2, 1.2);
    out.push(horizontal
      ? [along, base + 2, along + slant * length, base + 2 + sign * length]
      : [base + sign * 2, along, base + sign * (2 + length), along + slant * length]);
  }
  return out;
}

/**
 * 山城的地形，按绘制的先后排好：谷地的底色，再是每块台地从外到里的台阶。
 * 台阶的深浅（TERRAIN_TINT）按级数累计，轮廓都有一点起伏，陡坎的短线只在最外一级的朝向谷地的一侧。
 * 不是山城的地图返回空表，别的城市的画面不受影响。
 */
export function terrainOfMap(map: MapV1): readonly TerrainPiece[] {
  const rects = mountainRects(map);
  if (rects === null) return [];
  const seed = mixSeed(map.mapSeed, 8276385);
  const pieces: TerrainPiece[] = [];
  const valleyIndex = map.districts.findIndex((d) => d.id === 'valleyPlaza');
  const westIndex = map.districts.findIndex((d) => d.id === 'westSlope');
  const eastIndex = map.districts.findIndex((d) => d.id === 'eastSlope');
  const summitIndex = map.districts.findIndex((d) => d.id === 'summit');
  const floor: Rect = {
    x: rects.valley.x - FLOOR_MARGIN.west,
    y: rects.valley.y - FLOOR_MARGIN.north,
    w: rects.valley.w + FLOOR_MARGIN.west + FLOOR_MARGIN.east,
    h: rects.valley.h + FLOOR_MARGIN.north + FLOOR_MARGIN.south,
  };
  const floorOutline = wobblyOutline(floor, 56, WOBBLE, createRand(mixSeed(seed, 1)));
  pieces.push({ district: valleyIndex, kind: 'floor', level: 0, outline: floorOutline, hachures: [], bounds: boundsOf(floorOutline) });
  const plateau = (index: number, rect: Rect, steps: readonly number[], facing: Facing, salt: number): void => {
    steps.forEach((margin, k) => {
      const outer = inflate(rect, margin);
      const rand = createRand(mixSeed(seed, salt, k));
      const outline = wobblyOutline(outer, 24 + margin, WOBBLE, rand);
      const hachures = k === 0 ? hachuresAlong(outer, facing, 24 + margin, createRand(mixSeed(seed, salt, 99))) : [];
      pieces.push({ district: index, kind: 'step', level: k + 1, outline, hachures, bounds: boundsOf(outline) });
    });
  };
  plateau(westIndex, rects.west, PLATEAU_STEPS, 'east', 11);
  plateau(eastIndex, rects.east, PLATEAU_STEPS, 'west', 12);
  plateau(summitIndex, rects.summit, SUMMIT_STEPS, 'south', 13);
  return pieces;
}
