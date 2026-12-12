// 山城地图的布局：两侧台地夹一条谷地，谷地中心是广场，北面是山顶景区。同样的输入得到同样的结果。
// 坐标系同原城：x 向东，y 向南。西坡（片区 0）是餐街，店多楼少。谷地广场（片区 1）店和楼都有，广场四周是环路，
// 广场中心是夜市，夜市限飞时只有地面车进得去。东坡（片区 2）是住宅，楼多店少，其中离片区中心最近的一栋是医院。
// 山顶景区（片区 3）有 5 家店、6 栋民宿和 2 块候选屋顶，离其他片区远。
//
// 做法：
// 1. 片区矩形。两侧台地各宽 600、高 1000，台地之间的水平距离 gap 就是谷地的宽度，它决定跨谷的距离，是地图尺寸的主要参数。
//    地图宽 1400 加 gap，高 1700。谷地矩形取广场中心左右各不超过 450、上下各 520，台地之间放不下时按 gap 收窄。
// 2. 点位。所有店、楼、屋顶两两相距不小于 60，屋顶离片区矩形的边缘不小于 40。
//    西坡的店排在台地中间的一条带里（餐街），楼在整块台地里均匀撒开。东坡的楼均匀撒开，只有两家店。
//    谷地先放三块屋顶，再放店和楼：三个在夜市里（限飞矩形内），其余沿环路和两条支路的两侧，离路中线 70 到 150。
// 3. 屋顶。西坡和东坡各 5 块（中、小、大、小、中），第一块取片区里「开局就开的店」（东坡取楼）的质心附近，其余按离已有屋顶最远取。
//    谷地 3 块，全是小屋顶，分别在北支路、南支路和环路的东侧。西坡的第一块是开局的站。
//    价格系数 = 0.70 + 0.60 × (0.5 × 大小分 + 0.5 × 居中分)，与原城相同。
// 4. 热度名次。西坡、谷地、东坡的店一起排 1 到 28：每家店的得分是片区系数乘一个随机数，西坡最热，谷地居中，东坡最冷，片区内按热度从高到低排。
//    山顶景区的店排在后面，接在前三个片区之后，片区内同样按热度从高到低排。
// 5. 环路和支路：环路是夜市矩形外围一圈，8 个节点，北、南各一条支路各两个节点。谷地的店和楼各挂在最近的节点上。
// 6. 溪：沿谷地东侧、台地以西，从北到南的一条折线，只供画面用，离所有点不小于 50。
// 7. 山顶景区：用自己的随机数流取点（店、楼，再放屋顶），所以加上它不改变前三个片区的任何一个点。
//    景区的点在溪以西，离溪不小于 70。第一块屋顶取景区里开局就开的店的质心附近，第二块按离第一块最远取。
// 8. 医院：东坡的楼里离片区中心最近的一栋，类型改成 hospital，位置不变。
// 8a. 补的店：谷地和东坡各再放几家（PLANS 里的 extra）。用另一条随机数流，放在屋顶和中转站候选之后，所以前面所有点位、屋顶和环路一个也不变，
//    只有热度名次、店的编号和开张的星级按补了店之后的店数重排。补的店的热度系数是 PLANS 里的 extraHeat。
// 8b. 中转站候选位置：先在谷地四个角的锚点附近随机取点，再照画面上的街区、楼、树和片区名检查，平台压住片区名或楼的挪到最近的空地，没压住的不动。
//    画面上的东西由 render/map-spec.ts 按这张地图生成，不随候选位置变，所以挪动只改这几处候选位置的坐标，别的点位一个也不变。
// 9. 夜市限飞：限飞矩形就是夜市矩形，盖住广场中心的 3 家店和 3 栋楼。限飞每天在 MARKET_WINDOW 这一段天内的步里生效，30 秒。
//    限飞时取餐点或送达点在矩形里的订单，无人机进不去，只有地面车送得到。
import { DAY_STEPS, createRng, nextRange } from '../../src/core/index.ts';
import type { RngState } from '../../src/core/index.ts';
import type { RoadNetworkSpec } from '../../src/core/ground/network.ts';
import type { BuildingKind, MapBuildingV1, MapDistrictV1, MapPointV1, MapRoofV1, MapShopV1, MapV1, RoofSize } from '../../src/content/table_types.ts';
import { LABEL_METRICS } from '../../src/render/city.ts';
import { MOUNTAIN_LABEL_CHARS, generateMapCity, mapRegion } from '../../src/render/map-spec.ts';
import { transferSize } from '../../src/render/transfer.ts';

export const MIN_GAP = 60;
export const EDGE_MARGIN = 40;
export const RIVER_CLEARANCE = 50;

const SLOPE_WIDTH = 600;
const SLOPE_TOP = 420;
const SLOPE_HEIGHT = 1000;
const SIDE_MARGIN = 100;
const MAP_HEIGHT = 1700;
const SUMMIT = { top: 60, bottom: 330, half: 350 };

/** 夜市矩形的半宽和半高：里面放 3 家店和 3 栋楼。环路比它再大一圈。 */
const MARKET_HALF = { x: 150, y: 120 };
const RING_HALF = { x: 190, y: 160 };
/** 北、南支路节点离环路中线的距离。 */
const SPUR_OFFSETS = [290, 420];
/** 沿路取点：离路中线的距离范围。 */
const ROAD_BAND = [70, 150] as const;

/**
 * 夜市限飞的时段：天内的步，每天重复。晚高峰是 2150 到 3100 步，限飞 30 秒，比五星片区的顾客耐心（40 秒）短，等解禁的订单不会因此被取消。
 * 限飞的区域就是夜市矩形（MARKET_HALF），盖住广场中心的 3 家店和 3 栋楼，矩形的边离每个点不小于 15。
 */
export const MARKET_WINDOW = { start: 2500, end: 2800 } as const;

export interface DistrictPlan {
  /** 这个片区的店数，含补的店。 */
  shops: number;
  /** 其中补的店数：用另一条随机数流放在屋顶和中转站候选之后，所以其余点位不受它影响。 */
  extra: number;
  /** 补的店的热度系数，越大越热。 */
  extraHeat: number;
  buildings: number;
  /** 店的热度系数，越大越热。 */
  heat: number;
  /** 晚开的店：下标是店在片区内按热度从高到低排的位置，依次在二星、三星、四星、五星开张。 */
  late: readonly (readonly number[])[];
  kind: BuildingKind;
}

export const PLANS: readonly DistrictPlan[] = [
  { shops: 17, extra: 0, extraHeat: 0, buildings: 12, heat: 1.0, late: [[6, 9], [11], [13], [15]], kind: 'residence' },
  { shops: 12, extra: 3, extraHeat: 0.8, buildings: 12, heat: 0.6, late: [[3, 8], [6], [9], [11]], kind: 'office' },
  { shops: 6, extra: 4, extraHeat: 0.8, buildings: 18, heat: 0.25, late: [[3], [4], [5]], kind: 'residence' },
  { shops: 5, extra: 0, extraHeat: 0, buildings: 6, heat: 0.5, late: [[3], [4]], kind: 'inn' },
];

/** 屋顶大小，按放置的先后。谷地的屋顶都是小的。 */
export const ROOF_SIZES: readonly (readonly RoofSize[])[] = [
  ['medium', 'small', 'large', 'small', 'medium'],
  ['small', 'small', 'small'],
  ['medium', 'small', 'large', 'small', 'medium'],
  ['medium', 'small'],
];

export interface MountainOptions {
  /** 两侧台地之间的水平距离。 */
  gap: number;
  seed: number;
}

export interface MountainAirspace {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  start: number;
  end: number;
}

export interface MountainLayout {
  map: MapV1;
  roads: RoadNetworkSpec;
  /** 夜市限飞区，矩形加每天的时段。 */
  airspace: MountainAirspace;
  transferSpots: MapPointV1[];
  plaza: MapPointV1;
  options: MountainOptions;
}

interface Point {
  x: number;
  y: number;
}

function r1(v: number): number {
  return Math.round(v * 10) / 10;
}

function r2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function dist(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

function centroid(points: readonly Point[]): Point {
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / points.length, y: sy / points.length };
}

function farEnough(p: Point, others: readonly Point[]): boolean {
  return others.every((q) => dist(p, q) >= MIN_GAP);
}

/** 点到折线的最短距离。 */
export function distToPolyline(p: Point, line: readonly Point[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i] as Point;
    const b = line[i + 1] as Point;
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const len2 = abx * abx + aby * aby;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2));
    best = Math.min(best, dist(p, { x: a.x + t * abx, y: a.y + t * aby }));
  }
  return best;
}

function sizeScore(size: RoofSize): number {
  return size === 'small' ? 0 : size === 'medium' ? 0.5 : 1;
}

function priceCoef(p: Point, rect: MapDistrictV1, size: RoofSize): number {
  const center = { x: (rect.x0 + rect.x1) / 2, y: (rect.y0 + rect.y1) / 2 };
  const half = dist({ x: rect.x0, y: rect.y0 }, center);
  const central = Math.max(0, 1 - dist(p, center) / half);
  return Math.round((0.7 + 0.6 * (0.5 * sizeScore(size) + 0.5 * central)) * 100) / 100;
}

function inside(p: Point, rect: { x0: number; x1: number; y0: number; y1: number }, margin = 0): boolean {
  return p.x >= rect.x0 + margin && p.x <= rect.x1 - margin && p.y >= rect.y0 + margin && p.y <= rect.y1 - margin;
}

/** 在矩形（缩进 margin）里，格点中离 target 最近的合格点。 */
function nearestValid(target: Point, rect: MapDistrictV1, avoid: readonly Point[], margin: number): Point {
  let best: Point | null = null;
  let bestDist = Infinity;
  for (let y = Math.ceil((rect.y0 + margin) / 10) * 10; y <= rect.y1 - margin; y += 10) {
    for (let x = Math.ceil((rect.x0 + margin) / 10) * 10; x <= rect.x1 - margin; x += 10) {
      const p = { x, y };
      if (!farEnough(p, avoid)) continue;
      const d = dist(p, target);
      if (d < bestDist) {
        best = p;
        bestDist = d;
      }
    }
  }
  if (best === null) throw new Error('no valid position near the target');
  return best;
}

/** 在矩形里均匀取一个与已有的点都相距不小于 MIN_GAP 的点。 */
function sampleIn(rng: RngState, rect: { x0: number; x1: number; y0: number; y1: number }, avoid: readonly Point[], margin: number, accept?: (p: Point) => boolean): Point {
  for (let tries = 0; tries < 20000; tries++) {
    const p = { x: r2(nextRange(rng, rect.x0 + margin, rect.x1 - margin)), y: r2(nextRange(rng, rect.y0 + margin, rect.y1 - margin)) };
    if (farEnough(p, avoid) && (accept === undefined || accept(p))) return p;
  }
  throw new Error('no room left for another point');
}

/** 环路加两条支路的骨架：节点和路段。 */
function roadSkeleton(plaza: Point): RoadNetworkSpec {
  const { x: cx, y: cy } = plaza;
  const nodes = [
    { x: cx - RING_HALF.x, y: cy - RING_HALF.y }, // 0 西北角
    { x: cx, y: cy - RING_HALF.y }, // 1 北边中点，北支路从这里出去
    { x: cx + RING_HALF.x, y: cy - RING_HALF.y }, // 2 东北角
    { x: cx + RING_HALF.x, y: cy }, // 3 东边中点
    { x: cx + RING_HALF.x, y: cy + RING_HALF.y }, // 4 东南角
    { x: cx, y: cy + RING_HALF.y }, // 5 南边中点，南支路从这里出去
    { x: cx - RING_HALF.x, y: cy + RING_HALF.y }, // 6 西南角
    { x: cx - RING_HALF.x, y: cy }, // 7 西边中点
    { x: cx, y: cy - SPUR_OFFSETS[0]! }, // 8 北支路第一个节点
    { x: cx, y: cy - SPUR_OFFSETS[1]! }, // 9 北支路尽头
    { x: cx, y: cy + SPUR_OFFSETS[0]! }, // 10 南支路第一个节点
    { x: cx, y: cy + SPUR_OFFSETS[1]! }, // 11 南支路尽头
  ];
  const edges = [
    { a: 0, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 3 }, { a: 3, b: 4 }, { a: 4, b: 5 }, { a: 5, b: 6 }, { a: 6, b: 7 }, { a: 7, b: 0 },
    { a: 1, b: 8 }, { a: 8, b: 9 }, { a: 5, b: 10 }, { a: 10, b: 11 },
  ];
  return { nodes, edges };
}

/** 骨架上的线段，沿路取点用。 */
function skeletonSegments(roads: RoadNetworkSpec): [Point, Point][] {
  return roads.edges.map((e) => [roads.nodes[e.a] as Point, roads.nodes[e.b] as Point]);
}

/** 沿路取一个点：随机选一段（按长度加权）、段上的位置、一侧和离路中线的距离。 */
function sampleAlongRoad(rng: RngState, segments: readonly [Point, Point][], avoid: readonly Point[], accept: (p: Point) => boolean): Point {
  const lengths = segments.map(([a, b]) => dist(a, b));
  const total = lengths.reduce((s, v) => s + v, 0);
  for (let tries = 0; tries < 20000; tries++) {
    let pick = nextRange(rng, 0, total);
    let index = 0;
    while (index < lengths.length - 1 && pick > (lengths[index] as number)) {
      pick -= lengths[index] as number;
      index++;
    }
    const [a, b] = segments[index] as [Point, Point];
    const t = pick / (lengths[index] as number);
    const nx = -(b.y - a.y) / (lengths[index] as number);
    const ny = (b.x - a.x) / (lengths[index] as number);
    const side = nextRange(rng, 0, 1) < 0.5 ? -1 : 1;
    const offset = nextRange(rng, ROAD_BAND[0], ROAD_BAND[1]) * side;
    const p = { x: r2(a.x + (b.x - a.x) * t + nx * offset), y: r2(a.y + (b.y - a.y) * t + ny * offset) };
    if (farEnough(p, avoid) && accept(p)) return p;
  }
  throw new Error('no room left along the roads');
}

interface Raw {
  x: number;
  y: number;
  district: number;
}

export function buildMountainLayout(options: MountainOptions): MountainLayout {
  const { gap, seed } = options;
  const rng = createRng(seed);
  const west: MapDistrictV1 = { id: 'westSlope', x0: SIDE_MARGIN, x1: SIDE_MARGIN + SLOPE_WIDTH, y0: SLOPE_TOP, y1: SLOPE_TOP + SLOPE_HEIGHT };
  const east: MapDistrictV1 = { id: 'eastSlope', x0: west.x1 + gap, x1: west.x1 + gap + SLOPE_WIDTH, y0: SLOPE_TOP, y1: SLOPE_TOP + SLOPE_HEIGHT };
  const width = east.x1 + SIDE_MARGIN;
  const plaza = { x: (west.x1 + east.x0) / 2, y: SLOPE_TOP + SLOPE_HEIGHT / 2 };
  const half = Math.min(450, gap / 2 - 50);
  const valley: MapDistrictV1 = { id: 'valleyPlaza', x0: plaza.x - half, x1: plaza.x + half, y0: plaza.y - 520, y1: plaza.y + 520 };
  const summit: MapDistrictV1 = { id: 'summit', x0: plaza.x - SUMMIT.half, x1: plaza.x + SUMMIT.half, y0: SUMMIT.top, y1: SUMMIT.bottom };
  const districts = [west, valley, east, summit];
  const market = { x0: plaza.x - MARKET_HALF.x, x1: plaza.x + MARKET_HALF.x, y0: plaza.y - MARKET_HALF.y, y1: plaza.y + MARKET_HALF.y };
  const roads = roadSkeleton(plaza);
  const segments = skeletonSegments(roads);

  // 溪：沿谷地东侧，从上边缘到下边缘。点位取样时离它不小于 RIVER_CLEARANCE。
  const brook: MapPointV1[] = [
    { x: r1(plaza.x + 0.84 * half), y: 0 },
    { x: r1(plaza.x + 0.80 * half), y: 330 },
    { x: r1(plaza.x + 0.88 * half), y: 640 },
    { x: r1(plaza.x + 0.82 * half), y: 940 },
    { x: r1(plaza.x + 0.90 * half), y: 1240 },
    { x: r1(plaza.x + 0.84 * half), y: 1480 },
    { x: r1(plaza.x + 0.88 * half), y: MAP_HEIGHT },
  ];
  const awayFromBrook = (p: Point): boolean => distToPolyline(p, brook) >= RIVER_CLEARANCE + 10;

  // 谷地的屋顶：北支路、南支路和环路东侧，各在锚点附近取一个。
  const lateral = Math.min(300, 0.62 * half);
  const anchors: Point[] = [
    { x: plaza.x + 120, y: plaza.y - 340 },
    { x: plaza.x - 120, y: plaza.y + 340 },
    { x: plaza.x + lateral, y: plaza.y + 20 },
  ];
  const fixed: Point[] = [];
  const valleyRoofs: Point[] = anchors.map((anchor) => {
    for (let tries = 0; tries < 20000; tries++) {
      const p = { x: r1(anchor.x + nextRange(rng, -30, 30)), y: r1(anchor.y + nextRange(rng, -30, 30)) };
      if (farEnough(p, fixed) && awayFromBrook(p) && inside(p, valley, EDGE_MARGIN)) {
        fixed.push(p);
        return p;
      }
    }
    throw new Error('no room for a valley roof');
  });

  const shopsRaw: Raw[] = [];
  const buildingsRaw: Raw[] = [];
  const placed: Point[] = [...fixed];
  const add = (list: Raw[], p: Point, district: number): void => {
    list.push({ x: p.x, y: p.y, district });
    placed.push(p);
  };
  const notInMarket = (p: Point): boolean => !inside(p, { x0: market.x0 - 25, x1: market.x1 + 25, y0: market.y0 - 25, y1: market.y1 + 25 });

  // 西坡
  const westStreet = { x0: west.x0 + 90, x1: west.x1 - 90, y0: west.y0, y1: west.y1 };
  for (let i = 0; i < (PLANS[0] as DistrictPlan).shops; i++) add(shopsRaw, sampleIn(rng, westStreet, placed, EDGE_MARGIN), 0);
  for (let i = 0; i < (PLANS[0] as DistrictPlan).buildings; i++) add(buildingsRaw, sampleIn(rng, west, placed, EDGE_MARGIN), 0);
  // 谷地：夜市里 3 家店、3 栋楼，其余沿路
  const plan1 = PLANS[1] as DistrictPlan;
  const marketRect = { x0: market.x0, x1: market.x1, y0: market.y0, y1: market.y1 };
  for (let i = 0; i < 3; i++) add(shopsRaw, sampleIn(rng, marketRect, placed, 28), 1);
  for (let i = 0; i < 3; i++) add(buildingsRaw, sampleIn(rng, marketRect, placed, 28), 1);
  const alongAccept = (p: Point): boolean => notInMarket(p) && inside(p, valley, EDGE_MARGIN) && awayFromBrook(p);
  for (let i = 3; i < plan1.shops - plan1.extra; i++) add(shopsRaw, sampleAlongRoad(rng, segments, placed, alongAccept), 1);
  for (let i = 3; i < plan1.buildings; i++) add(buildingsRaw, sampleAlongRoad(rng, segments, placed, alongAccept), 1);
  // 东坡
  for (let i = 0; i < (PLANS[2] as DistrictPlan).shops - (PLANS[2] as DistrictPlan).extra; i++) add(shopsRaw, sampleIn(rng, east, placed, EDGE_MARGIN), 2);
  for (let i = 0; i < (PLANS[2] as DistrictPlan).buildings; i++) add(buildingsRaw, sampleIn(rng, east, placed, EDGE_MARGIN), 2);
  // 山顶景区：另用一条随机数流，前三个片区的点位不受它影响。东边留出溪的位置
  const summitRng = createRng(seed * 7 + 5);
  const summitArea = { x0: summit.x0, x1: summit.x1 - 70, y0: summit.y0, y1: summit.y1 };
  const summitShopsRaw: Raw[] = [];
  const summitBuildingsRaw: Raw[] = [];
  const addSummit = (list: Raw[], p: Point): void => {
    list.push({ x: p.x, y: p.y, district: 3 });
    placed.push(p);
  };
  for (let i = 0; i < (PLANS[3] as DistrictPlan).shops; i++) addSummit(summitShopsRaw, sampleIn(summitRng, summitArea, placed, EDGE_MARGIN, awayFromBrook));
  for (let i = 0; i < (PLANS[3] as DistrictPlan).buildings; i++) addSummit(summitBuildingsRaw, sampleIn(summitRng, summitArea, placed, EDGE_MARGIN, awayFromBrook));

  // 热度名次：西坡、谷地、东坡的店一起排，得分是片区系数乘随机数
  const scores = shopsRaw.map((s) => (PLANS[s.district] as DistrictPlan).heat * nextRange(rng, 0.6, 1.4));
  // 山顶景区的店：名次接在前三个片区的店后面，片区内按热度从高到低排
  const summitPlan = PLANS[3] as DistrictPlan;
  const summitScores = summitShopsRaw.map(() => summitPlan.heat * nextRange(summitRng, 0.6, 1.4));
  const summitOrder = summitShopsRaw.map((_, i) => i).sort((a, b) => (summitScores[b] as number) - (summitScores[a] as number) || a - b);
  const summitOpensAt = summitOrder.map(() => 1);
  summitPlan.late.forEach((group, i) => {
    for (const position of group) summitOpensAt[position] = 2 + i;
  });
  /** 前三个片区的店排成热度名次，再接上山顶景区的店。 */
  const rankShops = (raws: readonly Raw[], rawScores: readonly number[]): MapShopV1[] => {
    const order = raws.map((_, i) => i).sort((a, b) => (rawScores[b] as number) - (rawScores[a] as number) || a - b);
    const rankOf: number[] = [];
    order.forEach((index, position) => {
      rankOf[index] = position + 1;
    });
    const ranked: MapShopV1[] = [];
    for (let district = 0; district < 3; district++) {
      const plan = PLANS[district] as DistrictPlan;
      const inDistrict = raws.map((s, i) => ({ s, rank: rankOf[i] as number })).filter((e) => e.s.district === district).sort((a, b) => a.rank - b.rank);
      const opensAt = inDistrict.map(() => 1);
      plan.late.forEach((group, i) => {
        for (const position of group) if (position < opensAt.length) opensAt[position] = 2 + i;
      });
      inDistrict.forEach(({ s, rank }, position) => {
        ranked.push({ nameIndex: ranked.length, x: s.x, y: s.y, district, rank, opensAtStar: opensAt[position] as number });
      });
    }
    const firstSummitRank = ranked.length + 1;
    summitOrder.forEach((index, position) => {
      const s = summitShopsRaw[index] as Raw;
      ranked.push({ nameIndex: ranked.length, x: s.x, y: s.y, district: 3, rank: firstSummitRank + position, opensAtStar: summitOpensAt[position] as number });
    });
    return ranked;
  };
  // 屋顶和中转站候选按没有补的店的名册定，补的店放在它们之后
  const shops = rankShops(shopsRaw, scores);
  const buildings: MapBuildingV1[] = [];
  for (let district = 0; district < 3; district++) {
    for (const b of buildingsRaw.filter((e) => e.district === district)) {
      buildings.push({ x: b.x, y: b.y, district, kind: (PLANS[district] as DistrictPlan).kind });
    }
  }
  for (const b of summitBuildingsRaw) buildings.push({ x: b.x, y: b.y, district: 3, kind: summitPlan.kind });
  // 医院：东坡的楼里离片区中心最近的一栋，位置不变，只改类型
  const eastCenter = { x: (east.x0 + east.x1) / 2, y: (east.y0 + east.y1) / 2 };
  let hospital = -1;
  buildings.forEach((b, i) => {
    if (b.district === 2 && (hospital < 0 || dist(b, eastCenter) < dist(buildings[hospital] as Point, eastCenter))) hospital = i;
  });
  buildings[hospital] = { ...(buildings[hospital] as MapBuildingV1), kind: 'hospital' };

  // 屋顶：西坡和东坡先放第一块，再按离已有屋顶最远取；谷地用已定的三块
  const roofs: MapRoofV1[] = [];
  const fixedPoints: Point[] = [...shops, ...buildings, ...valleyRoofs];
  for (const district of [0, 1, 2]) {
    const rect = districts[district] as MapDistrictV1;
    const sizes = ROOF_SIZES[district] as readonly RoofSize[];
    if (district === 1) {
      sizes.forEach((size, i) => {
        const p = valleyRoofs[i] as Point;
        roofs.push({ x: p.x, y: p.y, district, size, priceCoef: priceCoef(p, rect, size), opening: false });
      });
      continue;
    }
    const anchorPoints = district === 0
      ? shops.filter((s) => s.district === 0 && s.opensAtStar === 1)
      : buildings.filter((b) => b.district === 2);
    const placedHere: Point[] = [];
    sizes.forEach((size, i) => {
      const avoid = [...fixedPoints, ...roofs];
      let p: Point;
      if (i === 0) {
        p = nearestValid(centroid(anchorPoints), rect, avoid, EDGE_MARGIN);
      } else {
        let best: Point | null = null;
        let bestScore = -1;
        for (let k = 0; k < 60; k++) {
          const cand = { x: r1(nextRange(rng, rect.x0 + EDGE_MARGIN, rect.x1 - EDGE_MARGIN)), y: r1(nextRange(rng, rect.y0 + EDGE_MARGIN, rect.y1 - EDGE_MARGIN)) };
          if (!farEnough(cand, avoid)) continue;
          const score = Math.min(...placedHere.map((q) => dist(cand, q)));
          if (score > bestScore) {
            best = cand;
            bestScore = score;
          }
        }
        if (best === null) throw new Error(`no valid candidate for roof ${i} of district ${district}`);
        p = best;
      }
      placedHere.push(p);
      roofs.push({ x: p.x, y: p.y, district, size, priceCoef: priceCoef(p, rect, size), opening: district === 0 && i === 0 });
    });
  }
  // 山顶景区的屋顶：第一块在开局就开的店的质心附近，第二块离第一块最远
  {
    const rect = districts[3] as MapDistrictV1;
    const placedHere: Point[] = [];
    (ROOF_SIZES[3] as readonly RoofSize[]).forEach((size, i) => {
      const avoid = [...fixedPoints, ...roofs];
      let p: Point;
      if (i === 0) {
        p = nearestValid(centroid(shops.filter((s) => s.district === 3 && s.opensAtStar === 1)), { ...rect, x1: summitArea.x1 }, avoid, EDGE_MARGIN);
      } else {
        let best: Point | null = null;
        let bestScore = -1;
        for (let k = 0; k < 200; k++) {
          const cand = { x: r1(nextRange(summitRng, summitArea.x0 + EDGE_MARGIN, summitArea.x1 - EDGE_MARGIN)), y: r1(nextRange(summitRng, rect.y0 + EDGE_MARGIN, rect.y1 - EDGE_MARGIN)) };
          if (!farEnough(cand, avoid) || !awayFromBrook(cand)) continue;
          const score = Math.min(...placedHere.map((q) => dist(cand, q)));
          if (score > bestScore) {
            best = cand;
            bestScore = score;
          }
        }
        if (best === null) throw new Error(`no valid candidate for roof ${i} of the summit`);
        p = best;
      }
      placedHere.push(p);
      roofs.push({ x: p.x, y: p.y, district: 3, size, priceCoef: priceCoef(p, rect, size), opening: false });
    });
  }

  // 中转站候选：谷地四个角上的空地
  const spotAnchors: Point[] = [
    { x: plaza.x + lateral, y: plaza.y - 330 },
    { x: plaza.x + lateral, y: plaza.y + 330 },
    { x: plaza.x - lateral, y: plaza.y - 330 },
    { x: plaza.x - lateral, y: plaza.y + 330 },
  ];
  const taken: Point[] = [...fixedPoints, ...roofs];
  const transferSpots: MapPointV1[] = spotAnchors.map((anchor) => {
    for (let tries = 0; tries < 20000; tries++) {
      const p = { x: r1(anchor.x + nextRange(rng, -40, 40)), y: r1(anchor.y + nextRange(rng, -40, 40)) };
      if (farEnough(p, taken) && inside(p, valley, EDGE_MARGIN) && awayFromBrook(p) && notInMarket(p)) {
        taken.push(p);
        return p;
      }
    }
    throw new Error('no room for a transfer spot');
  });

  // 补的店：谷地沿路取点，东坡在片区里取点，与已有的所有点相距不小于 MIN_GAP。名次和开张的星级按补了店之后的店数重排
  const extraRng = createRng(seed * 11 + 3);
  const extraRaws: Raw[] = [];
  const extraScores: number[] = [];
  const crowded: Point[] = [...taken];
  const addExtra = (p: Point, district: number): void => {
    extraRaws.push({ x: p.x, y: p.y, district });
    crowded.push(p);
    extraScores.push((PLANS[district] as DistrictPlan).extraHeat * nextRange(extraRng, 0.6, 1.4));
  };
  for (let i = 0; i < plan1.extra; i++) addExtra(sampleAlongRoad(extraRng, segments, crowded, alongAccept), 1);
  for (let i = 0; i < (PLANS[2] as DistrictPlan).extra; i++) addExtra(sampleIn(extraRng, east, crowded, EDGE_MARGIN), 2);
  const finalShops = rankShops([...shopsRaw, ...extraRaws], [...scores, ...extraScores]);

  // 环路的店和楼：各挂最近的节点。谷地的店和楼编号取它们在 finalShops、buildings 里的下标
  const attach = roads.nodes.map(() => ({ shops: [] as number[], buildings: [] as number[] }));
  const nearestNode = (p: Point): number => {
    let best = 0;
    let bestDist = Infinity;
    roads.nodes.forEach((n, i) => {
      const d = dist(p, n);
      if (d < bestDist) {
        best = i;
        bestDist = d;
      }
    });
    return best;
  };
  finalShops.forEach((s, i) => {
    if (s.district === 1) (attach[nearestNode(s)] as { shops: number[] }).shops.push(i);
  });
  buildings.forEach((b, i) => {
    if (b.district === 1) (attach[nearestNode(b)] as { buildings: number[] }).buildings.push(i);
  });
  const roadSpec: RoadNetworkSpec = {
    nodes: roads.nodes.map((n, i) => {
      const a = attach[i] as { shops: number[]; buildings: number[] };
      return { x: n.x, y: n.y, ...(a.shops.length > 0 ? { shops: a.shops } : {}), ...(a.buildings.length > 0 ? { buildings: a.buildings } : {}) };
    }),
    edges: roads.edges,
  };

  const map: MapV1 = {
    version: 0,
    mapSeed: seed,
    width,
    height: MAP_HEIGHT,
    districts,
    shops: finalShops,
    buildings,
    roofs,
    river: brook,
  };
  return {
    map,
    roads: roadSpec,
    airspace: { x0: market.x0, y0: market.y0, x1: market.x1, y1: market.y1, start: MARKET_WINDOW.start, end: MARKET_WINDOW.end },
    transferSpots: clearTransferSpots(map, transferSpots, valley, market),
    plaza,
    options,
  };
}

// ---- 中转站候选位置：不压画面上的东西 ----

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function boxOverlap(a: Box, b: Box): number {
  return Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
}

/** 中转站平台在画面上占的矩形，四周加 padding。平台的大小同 render/transfer.ts。 */
function platformBox(p: Point, padding: number): Box {
  const { w, h } = transferSize(MOUNTAIN_TRANSFER_RULES.slots);
  return { x: p.x - w / 2 - padding, y: p.y - h / 2 - padding, w: w + 2 * padding, h: h + 2 * padding };
}

/** 判断候选位置压不压东西时平台四周留的边，和挪位置时找空地留的边。挪位置留得多一些，新位置四周松一点。 */
const SPOT_KEEP_PADDING = 6;
const SPOT_MOVE_PADDING = 12;
/** 找空地时试的点的间距，和最远试到离原位置多远。 */
const SPOT_SEARCH_STEP = 2;
const SPOT_SEARCH_REACH = 400;
/** 夜市矩形外多少以内不放候选位置，同随机取点时的做法。 */
const SPOT_MARKET_MARGIN = 25;

/**
 * 画面上要避开的东西：片区名的字框（宽度取 render/city.ts 的字号和字距，字数取 MOUNTAIN_LABEL_CHARS）、街区里的楼、树。
 * 它们由地图生成，只看店、楼、屋顶和片区，不看候选位置。
 */
function pictureObstacles(map: MapV1): { labels: Box[]; buildings: Box[]; trees: Box[] } {
  const rects = map.districts.map((d) => ({ x: d.x0, y: d.y0, w: d.x1 - d.x0, h: d.y1 - d.y0 }));
  const city = generateMapCity(map, mapRegion(rects));
  return {
    labels: city.labels.map((label) => {
      const chars = MOUNTAIN_LABEL_CHARS[label.district] ?? 4;
      const width = chars * LABEL_METRICS.font + (chars - 1) * LABEL_METRICS.spacing + 12;
      return { x: label.x - width / 2, y: label.y - 18, w: width, h: 36 };
    }),
    buildings: city.buildings.map((building) => building.rect),
    trees: city.trees.map((tree) => ({ x: tree.x - tree.r, y: tree.y - tree.r, w: 2 * tree.r, h: 2 * tree.r })),
  };
}

/**
 * 压住片区名或楼的候选位置挪到空地，别的不动。挪的做法：以原位置为中心，每隔 SPOT_SEARCH_STEP 试一个点，从近到远，取第一个满足下面条件的点：
 * 平台（加 SPOT_MOVE_PADDING 的边）不压片区名、楼和树，离所有店、楼、屋顶和别的候选不小于 MIN_GAP，在谷地里（离边缘不小于 EDGE_MARGIN，
 * 离溪不小于 RIVER_CLEARANCE + 10），在夜市矩形外 SPOT_MARKET_MARGIN 以外。距离相同时先取 y 小的，再取 x 小的，所以结果是确定的。
 */
function clearTransferSpots(
  map: MapV1, spots: readonly MapPointV1[], valley: MapDistrictV1, market: { x0: number; x1: number; y0: number; y1: number },
): MapPointV1[] {
  const { labels, buildings, trees } = pictureObstacles(map);
  const blocked = (p: Point, padding: number, withTrees: boolean): boolean => {
    const box = platformBox(p, padding);
    return [...labels, ...buildings, ...(withTrees ? trees : [])].some((o) => boxOverlap(box, o) > 0);
  };
  const fixed: Point[] = [...map.shops, ...map.buildings, ...map.roofs];
  const out: MapPointV1[] = [...spots];
  const offsets: { dx: number; dy: number; d: number }[] = [];
  for (let dy = -SPOT_SEARCH_REACH; dy <= SPOT_SEARCH_REACH; dy += SPOT_SEARCH_STEP) {
    for (let dx = -SPOT_SEARCH_REACH; dx <= SPOT_SEARCH_REACH; dx += SPOT_SEARCH_STEP) {
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d <= SPOT_SEARCH_REACH) offsets.push({ dx, dy, d });
    }
  }
  offsets.sort((a, b) => a.d - b.d || a.dy - b.dy || a.dx - b.dx);
  const marketWide = { x0: market.x0 - SPOT_MARKET_MARGIN, x1: market.x1 + SPOT_MARKET_MARGIN, y0: market.y0 - SPOT_MARKET_MARGIN, y1: market.y1 + SPOT_MARKET_MARGIN };
  out.forEach((spot, index) => {
    if (!blocked(spot, SPOT_KEEP_PADDING, false)) return;
    const others = [...fixed, ...out.filter((_, i) => i !== index)];
    for (const { dx, dy } of offsets) {
      const p = { x: spot.x + dx, y: spot.y + dy };
      if (!inside(p, valley, EDGE_MARGIN) || inside(p, marketWide) || distToPolyline(p, map.river) < RIVER_CLEARANCE + 10) continue;
      if (!farEnough(p, others) || blocked(p, SPOT_MOVE_PADDING, true)) continue;
      out[index] = { x: r1(p.x), y: r1(p.y) };
      return;
    }
    throw new Error(`no clear place for transfer spot ${index} within ${SPOT_SEARCH_REACH} of (${spot.x}, ${spot.y})`);
  });
  return out;
}

// ---- 内容表里的其他数 ----

/** 做进内容表的那一张地图：台地之间 1200，布局种子 24。 */
export const MOUNTAIN_DEFAULTS: MountainOptions = { gap: 1200, seed: 24 };

/** 山城里普通无人机的续航系数：满电航程是基础电池的这么多倍。 */
export const MOUNTAIN_RANGE_FACTOR = 0.6;

/** 屋顶大小对应的停机位上限。谷地的屋顶都是小的，只能停 4 架。 */
export const MOUNTAIN_BAY_CAP: Readonly<Record<RoofSize, number>> = { small: 4, medium: 8, large: 12 };

/** 地面站可以建在环路的哪些节点上：环路的 8 个节点，两条支路上的节点不放。 */
export const MOUNTAIN_GROUND_STATION_NODES: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7];

/** 经营模式里玩家建地面站和买车的规则：地面站建在谷地（片区 1）的环路节点上。谷地建站是地面车的底座，价格取谷地开通后头几天里攒得起的数。 */
export const MOUNTAIN_GROUND_RULES = {
  district: 1,
  stationPrice: 300,
  maxStations: 2,
  vehiclePrice: 180,
  vehicleSlots: 2,
  vehicleCapacity: 2,
} as const;

/**
 * 经营模式里玩家建中转站的规则：中转站建在谷地（片区 1）的候选位置上，每座 2 个充电位。
 * 中转站是便宜、早期的办法：价格取东坡开通时一个游戏日进账的十分之一以内。站数上限取候选位置的数量。
 */
export const MOUNTAIN_TRANSFER_RULES = {
  district: 1,
  price: 150,
  slots: 2,
  maxStations: 4,
} as const;

// ---- 检查 ----

/** 点到矩形边的距离：在矩形外是到矩形的距离，在矩形里是到最近一条边的距离。 */
function edgeDistance(p: Point, rect: { x0: number; y0: number; x1: number; y1: number }): number {
  const dx = Math.max(rect.x0 - p.x, 0, p.x - rect.x1);
  const dy = Math.max(rect.y0 - p.y, 0, p.y - rect.y1);
  if (dx > 0 || dy > 0) return Math.sqrt(dx * dx + dy * dy);
  return Math.min(p.x - rect.x0, rect.x1 - p.x, p.y - rect.y0, rect.y1 - p.y);
}

/** 限飞矩形的边离店、楼、屋顶和中转站候选至少这么远。 */
export const AIRSPACE_CLEARANCE = 15;

/** 检查布局：间距、溪的间距、数量、热度名次、开局屋顶、环路的连通和挂接、限飞矩形和时段、中转站候选的位置。不满足时抛错。 */
export function validateMountainLayout(layout: MountainLayout): void {
  const { map, roads, airspace, transferSpots } = layout;
  const points: Point[] = [...map.shops, ...map.buildings, ...map.roofs, ...transferSpots];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const d = dist(points[i] as Point, points[j] as Point);
      if (d < MIN_GAP) throw new Error(`points ${i} and ${j} are ${d.toFixed(2)} apart, less than ${MIN_GAP}`);
    }
  }
  for (const p of points) {
    const d = distToPolyline(p, map.river);
    if (d < RIVER_CLEARANCE) throw new Error(`a point at (${p.x}, ${p.y}) is ${d.toFixed(1)} from the stream, less than ${RIVER_CLEARANCE}`);
  }
  const expected = (key: 'shops' | 'buildings'): number => PLANS.reduce((total, plan) => total + plan[key], 0);
  if (map.shops.length !== expected('shops') || map.buildings.length !== expected('buildings')) throw new Error('unexpected number of shops or buildings');
  PLANS.forEach((plan, k) => {
    if (map.shops.filter((s) => s.district === k).length !== plan.shops || map.buildings.filter((b) => b.district === k).length !== plan.buildings) {
      throw new Error(`district ${k} has an unexpected number of shops or buildings`);
    }
  });
  const hospitals = map.buildings.filter((b) => b.kind === 'hospital');
  if (hospitals.length !== 1 || hospitals[0]?.district !== 2) throw new Error('the east slope needs exactly one hospital');
  if (map.roofs.filter((r) => r.district === 3).length !== (ROOF_SIZES[3] as readonly RoofSize[]).length) throw new Error('unexpected number of summit roofs');
  const ranks = map.shops.map((s) => s.rank).sort((a, b) => a - b);
  if (ranks.some((r, i) => r !== i + 1)) throw new Error('heat ranks must be sequential');
  map.districts.forEach((rect, k) => {
    const inDistrict = map.shops.filter((s) => s.district === k).map((s) => s.rank);
    if (inDistrict.some((r, i) => i > 0 && r <= (inDistrict[i - 1] as number))) throw new Error(`district ${k} shops are not in heat order`);
    for (const p of [...map.shops, ...map.buildings, ...map.roofs].filter((q) => q.district === k)) {
      if (!inside(p, rect)) throw new Error(`a point at (${p.x}, ${p.y}) is outside district ${rect.id}`);
    }
  });
  const opening = map.roofs.filter((r) => r.opening);
  if (opening.length !== 1 || opening[0]?.size !== 'medium' || opening[0]?.district !== 0) throw new Error('bad opening roof');
  const valleyRect = map.districts[1] as MapDistrictV1;
  // 夜市矩形（限飞区可能取到的最大一块，300 乘 240）也不能盖住中转站：飞机在限飞时段里到不了盖在限飞区里的中转站
  const market = { x0: layout.plaza.x - MARKET_HALF.x, x1: layout.plaza.x + MARKET_HALF.x, y0: layout.plaza.y - MARKET_HALF.y, y1: layout.plaza.y + MARKET_HALF.y };
  for (const spot of transferSpots) {
    if (!inside(spot, valleyRect, EDGE_MARGIN)) throw new Error('a transfer spot is outside the valley');
    if (inside(spot, airspace)) throw new Error('a transfer spot is inside the no-fly area');
    if (inside(spot, market)) throw new Error('a transfer spot is inside the night market rectangle');
  }
  if (transferSpots.length < MOUNTAIN_TRANSFER_RULES.maxStations) throw new Error('there are fewer transfer spots than the station limit');
  if (!inside({ x: airspace.x0, y: airspace.y0 }, valleyRect) || !inside({ x: airspace.x1, y: airspace.y1 }, valleyRect)) throw new Error('the no-fly area is outside the valley');
  if (!(airspace.start >= 0 && airspace.end > airspace.start && airspace.end <= DAY_STEPS)) throw new Error('the no-fly window must lie within one day');
  // 限飞矩形里恰好是夜市的 3 家店和 3 栋楼，都在谷地，没有屋顶和环路的节点，边离每个点至少 AIRSPACE_CLEARANCE
  const shopsInside = map.shops.filter((p) => inside(p, airspace));
  const buildingsInside = map.buildings.filter((p) => inside(p, airspace));
  if (shopsInside.length !== 3 || buildingsInside.length !== 3) throw new Error('the no-fly area must cover exactly three shops and three buildings');
  if ([...shopsInside, ...buildingsInside].some((p) => p.district !== 1)) throw new Error('the no-fly area covers a shop or building outside the valley');
  if (map.roofs.some((p) => inside(p, airspace)) || roads.nodes.some((n) => inside(n, airspace))) throw new Error('a roof or a road node is inside the no-fly area');
  for (const p of points) {
    if (edgeDistance(p, airspace) < AIRSPACE_CLEARANCE) throw new Error(`a point at (${p.x}, ${p.y}) is closer than ${AIRSPACE_CLEARANCE} to the no-fly area edge`);
  }
  // 环路：每家谷地的店和每栋谷地的楼恰好挂在一个节点上，其余片区的不挂；所有节点连通
  const attachedShops = roads.nodes.flatMap((n) => n.shops ?? []).sort((a, b) => a - b);
  const attachedBuildings = roads.nodes.flatMap((n) => n.buildings ?? []).sort((a, b) => a - b);
  const valleyShops = map.shops.flatMap((s, i) => (s.district === 1 ? [i] : []));
  const valleyBuildings = map.buildings.flatMap((b, i) => (b.district === 1 ? [i] : []));
  if (attachedShops.join() !== valleyShops.join() || attachedBuildings.join() !== valleyBuildings.join()) throw new Error('road nodes must carry exactly the valley shops and buildings');
  const seen = new Set<number>([0]);
  for (let round = 0; round < roads.nodes.length; round++) {
    for (const e of roads.edges) {
      if (seen.has(e.a) || seen.has(e.b)) {
        seen.add(e.a);
        seen.add(e.b);
      }
    }
  }
  if (seen.size !== roads.nodes.length) throw new Error('the road network is not connected');
}

// ---- 写成内容表 ----

function fmt(v: number): string {
  return String(v);
}

/** 把布局写成 src/content/mountain_v1.ts 的全文。 */
export function renderMountainTable(layout: MountainLayout): string {
  const { map, roads, airspace, transferSpots } = layout;
  const lines: string[] = [];
  const rows = <T>(items: readonly T[], one: (item: T) => string): void => {
    for (const item of items) lines.push(`    ${one(item)},`);
  };
  const district = (d: MapDistrictV1): string => `{ id: '${d.id}', x0: ${fmt(d.x0)}, x1: ${fmt(d.x1)}, y0: ${fmt(d.y0)}, y1: ${fmt(d.y1)} }`;
  const shop = (s: MapShopV1): string => `{ nameIndex: ${s.nameIndex}, x: ${fmt(s.x)}, y: ${fmt(s.y)}, district: ${s.district}, rank: ${s.rank}, opensAtStar: ${s.opensAtStar} }`;
  const building = (b: MapBuildingV1): string => `{ x: ${fmt(b.x)}, y: ${fmt(b.y)}, district: ${b.district}, kind: '${b.kind}' }`;
  const roof = (r: MapRoofV1): string => `{ x: ${fmt(r.x)}, y: ${fmt(r.y)}, district: ${r.district}, size: '${r.size}', priceCoef: ${fmt(r.priceCoef)}, opening: ${String(r.opening)} }`;
  const node = (n: RoadNetworkSpec['nodes'][number]): string => {
    const parts = [`x: ${fmt(n.x)}`, `y: ${fmt(n.y)}`];
    if (n.shops !== undefined) parts.push(`shops: [${n.shops.join(', ')}]`);
    if (n.buildings !== undefined) parts.push(`buildings: [${n.buildings.join(', ')}]`);
    return `{ ${parts.join(', ')} }`;
  };
  const rules = MOUNTAIN_GROUND_RULES;
  lines.push('// 山城地图：两侧台地夹一条谷地。西坡餐街（片区 0）店多楼少，谷地广场（片区 1）店和楼都有，东坡小区（片区 2）楼多店少，其中一栋是医院，');
  lines.push('// 山顶景区（片区 3）有店、民宿和两块候选屋顶。店在每个片区内按热度从高到低排，nameIndex 与下标相同，店名在词表里按山城自己的一份取。');
  lines.push('// 本文件由 tools/content/make_mountain_v1.ts 生成，不要手改，要改就改脚本再重新生成。生成的做法写在 tools/content/mountain-layout.ts 的开头。');
  lines.push("import type { RoadNetworkSpec } from '../core/ground/network.ts';");
  lines.push("import type { GroundRules } from '../core/ground/types.ts';");
  lines.push("import type { TransferRules } from '../core/transfer/types.ts';");
  lines.push("import type { DailyRestriction } from '../core/types.ts';");
  lines.push("import type { CityGroundV1, MapPointV1, MapV1, RoofSize } from './table_types.ts';");
  lines.push("import { CONTENT_VERSION } from './version.ts';");
  lines.push('');
  lines.push('/**');
  lines.push(' * 谷地的环路路网，用核心的 createRoadNetwork 建。节点 0 到 7 是环路，顺时针，从西北角开始，围着广场的夜市；');
  lines.push(' * 节点 8、9 是向北的支路，10、11 是向南的支路。每家谷地的店和每栋谷地的楼挂在离它最近的节点上，台地上的店和楼不挂，地面车上不去。路段都只有车能走。');
  lines.push(' */');
  lines.push('export const MOUNTAIN_VALLEY_ROADS: RoadNetworkSpec = {');
  lines.push('  nodes: [');
  rows(roads.nodes, node);
  lines.push('  ],');
  lines.push('  edges: [');
  rows(roads.edges, (e) => `{ a: ${e.a}, b: ${e.b} }`);
  lines.push('  ],');
  lines.push('};');
  lines.push('');
  lines.push('/** 地面站可以建在环路的哪些节点上。 */');
  lines.push(`export const MOUNTAIN_GROUND_STATION_NODES: readonly number[] = [${MOUNTAIN_GROUND_STATION_NODES.join(', ')}];`);
  lines.push('');
  lines.push('/**');
  lines.push(' * 谷地广场的夜市限飞区，格式同广场接驳的限飞区。矩形就是夜市的范围，里面有 3 家店和 3 栋楼。');
  lines.push(' * start 和 end 是天内的步（一天 3600 步，晚高峰是第 2150 到 3100 步），每天重复，共 30 秒。核心的 dailyRestriction 直接用这一项。');
  lines.push(' */');
  lines.push('export const MOUNTAIN_NIGHT_MARKET_AIRSPACE: DailyRestriction = {');
  lines.push(`  x0: ${fmt(airspace.x0)}, y0: ${fmt(airspace.y0)}, x1: ${fmt(airspace.x1)}, y1: ${fmt(airspace.y1)}, start: ${airspace.start}, end: ${airspace.end},`);
  lines.push('};');
  lines.push('');
  lines.push('/** 经营模式里玩家建地面站和买车的规则：地面站建在谷地的环路节点上。谷地建站是地面车的底座，价格取谷地开通后头几天里攒得起的数。 */');
  lines.push('export const MOUNTAIN_GROUND_RULES: GroundRules = {');
  lines.push(`  district: ${rules.district}, stationNodes: MOUNTAIN_GROUND_STATION_NODES, stationPrice: ${rules.stationPrice}, maxStations: ${rules.maxStations},`);
  lines.push(`  vehiclePrice: ${rules.vehiclePrice}, vehicleSlots: ${rules.vehicleSlots}, vehicleCapacity: ${rules.vehicleCapacity},`);
  lines.push('};');
  lines.push('');
  lines.push('/** 山城的地面配送内容表：环路路网、玩家建站和买车的规则，每天定时的夜市限飞。 */');
  lines.push('export const MOUNTAIN_GROUND: CityGroundV1 = {');
  lines.push('  roads: MOUNTAIN_VALLEY_ROADS,');
  lines.push('  rules: MOUNTAIN_GROUND_RULES,');
  lines.push('  airspace: MOUNTAIN_NIGHT_MARKET_AIRSPACE,');
  lines.push('};');
  lines.push('');
  lines.push('/** 中转站的候选位置：谷地四个角上的空地，只记坐标。 */');
  lines.push('export const MOUNTAIN_TRANSFER_SPOTS: readonly MapPointV1[] = [');
  for (const p of transferSpots) lines.push(`  { x: ${fmt(p.x)}, y: ${fmt(p.y)} },`);
  lines.push('];');
  lines.push('');
  const transfer = MOUNTAIN_TRANSFER_RULES;
  lines.push('/** 经营模式里玩家建中转站的规则：建在谷地的候选位置上，每座 2 个充电位。中转站是便宜、早期的办法，价格取东坡开通时一个游戏日进账的十分之一以内。 */');
  lines.push('export const MOUNTAIN_TRANSFER: TransferRules = {');
  lines.push(`  district: ${transfer.district}, spots: MOUNTAIN_TRANSFER_SPOTS, price: ${transfer.price}, slots: ${transfer.slots}, maxStations: ${transfer.maxStations},`);
  lines.push('};');
  lines.push('');
  lines.push('export const MOUNTAIN_MAP: MapV1 = {');
  lines.push('  version: CONTENT_VERSION,');
  lines.push(`  mapSeed: ${map.mapSeed},`);
  lines.push(`  width: ${map.width},`);
  lines.push(`  height: ${map.height},`);
  lines.push('  districts: [');
  rows(map.districts, district);
  lines.push('  ],');
  lines.push('  shops: [');
  rows(map.shops, shop);
  lines.push('  ],');
  lines.push('  buildings: [');
  rows(map.buildings, building);
  lines.push('  ],');
  lines.push('  roofs: [');
  rows(map.roofs, roof);
  lines.push('  ],');
  lines.push('  // 谷地东侧的溪，只供画面用，飞机可以直接飞过。');
  lines.push('  river: [');
  rows(map.river, (p) => `{ x: ${fmt(p.x)}, y: ${fmt(p.y)} }`);
  lines.push('  ],');
  lines.push('  ground: MOUNTAIN_GROUND,');
  lines.push('  transfer: MOUNTAIN_TRANSFER,');
  lines.push('};');
  lines.push('');
  lines.push('/** 屋顶大小对应的停机位上限。谷地的屋顶都是小的，只能停 4 架。 */');
  lines.push(`export const MOUNTAIN_BAY_CAP: Readonly<Record<RoofSize, number>> = { small: ${MOUNTAIN_BAY_CAP.small}, medium: ${MOUNTAIN_BAY_CAP.medium}, large: ${MOUNTAIN_BAY_CAP.large} };`);
  lines.push('');
  lines.push('/** 山城里普通无人机的续航系数：满电航程是基础电池的这么多倍。 */');
  lines.push(`export const MOUNTAIN_RANGE_FACTOR = ${MOUNTAIN_RANGE_FACTOR};`);
  return lines.join('\n') + '\n';
}
