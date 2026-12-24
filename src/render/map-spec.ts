// 地图数据（内容表 map_v1）换成城市生成的输入，以及画板的摆法。
import type { MapV1 } from '../content/table_types.ts';
import { generateCity } from './city.ts';
import type { CitySpec } from './city.ts';
import type { BuildingRole, City, DistrictLandmark, Style } from './city-types.ts';
import type { Board, Rect, Vec } from './geometry.ts';
import { contains, fromCenter, makeBoard, overlaps, rectCenter, worldBoundsOfBoard } from './geometry.ts';
import { TERRAIN_BLOCK_ALPHA, terrainOfMap } from './terrain.ts';

/** 地图转的角度：逆时针转 7°。 */
export const MAP_ANGLE = (-7 * Math.PI) / 180;

/** 画板四周比画面多留的一圈，逻辑像素。平移和抖动不会露出没画的地方。 */
export const BOARD_MARGIN = 48;

/**
 * 城市画面的随机种子的偏移。城市的样子只跟地图本身有关，不跟内容表的版本号走：
 * 内容版本因为数值、解锁条件这类与地图无关的改动而升级时，街区和屋顶不应该跟着变。
 * 取 2 时现在这张地图的街区和屋顶互不相压。地图的点位改了，再换这个数。
 */
export const CITY_SEED_OFFSET = 2;

const ORIGINAL_LANDMARKS: readonly DistrictLandmark[] = [
  { district: 0, kind: 'alleyCourt', rect: fromCenter(179, 533, 32, 24) },
  { district: 1, kind: 'officePlaza', rect: fromCenter(2097, 484, 55, 30) },
  { district: 2, kind: 'campusCourt', rect: fromCenter(1583, 1348, 46, 27) },
  { district: 3, kind: 'marketSheds', rect: fromCenter(602, 1924, 48, 23) },
];

/** 保留当前街市的空院和公园位置。地图重做时略过已被建筑或树冠占用的地标。 */
function originalLandmarks(city: City): DistrictLandmark[] {
  const parks = city.blocks.filter(({ kind }) => kind === 'park');
  return ORIGINAL_LANDMARKS.filter(({ district, rect }) => {
    const surfaces = district === 0 || district === 3 ? city.yards : parks.map((block) => block.rect);
    if (!surfaces.some((area) => contains(area, rect.x, rect.y) && contains(area, rect.x + rect.w, rect.y + rect.h))) return false;
    return !city.buildings.some((building) => overlaps(building.rect, rect, 2)) &&
      !city.trees.some(({ x, y, r }) => overlaps(fromCenter(x, y, 2 * r, 2 * r), rect, 2));
  });
}

/** 山城四个片区名的字数，tools/content 里挑充电站位置时按它估片区名的框。名称在词表的 MOUNTAIN_DISTRICTS，改名时这里同步，测试核对两边一致。 */
export const MOUNTAIN_LABEL_CHARS: readonly number[] = [4, 4, 4, 4];

/** districtName 是片区名（下标是片区序号），给了的话英文名按实际宽度留位置。 */
export function citySpecFromMap(map: MapV1, region: Rect, helipadNear?: Vec, districtName?: (district: number) => string): CitySpec {
  const spec: CitySpec = {
    seed: map.mapSeed * 7919 + CITY_SEED_OFFSET,
    region,
    districts: map.districts.map((d) => ({ x: d.x0, y: d.y0, w: d.x1 - d.x0, h: d.y1 - d.y0 })),
    river: map.river,
    shops: map.shops.map((s) => ({ x: s.x, y: s.y, district: s.district })),
    homes: map.buildings.map((b) => ({ x: b.x, y: b.y, district: b.district, kind: b.kind })),
    roofs: map.roofs.map((r) => ({ x: r.x, y: r.y, district: r.district, size: r.size })),
    ...(districtName === undefined ? {} : { labelNames: map.districts.map((_, i) => districtName(i)) }),
    ...(map.districts[0]?.id === 'innerPort' ? { labelAnywhere: true }
      : map.districts[1]?.id === 'waterMarket' ? { districtStyles: ['old', 'old', 'campus'] as const }
      : map.districts[1]?.id === 'valleyPlaza'
        ? { districtStyles: ['old', 'market', 'old', 'old'] as const, labelAnywhere: true } : {}),
  };
  return helipadNear === undefined ? spec : { ...spec, helipadNear };
}

/** 新片区各自生成后拼回原世界坐标，因此已开放的屋顶和店铺不随扩建移动。 */
export function generateMapCity(map: MapV1, region: Rect, helipadNear?: Vec, districtName?: (district: number) => string): City {
  const spec = citySpecFromMap(map, region, helipadNear, districtName);
  // 港口和岛各自铺街。海峡留空，站点、商铺和住址仍用地图里的统一编号。
  if (map.districts[0]?.id === 'innerPort') {
    const port = generateCity({
      ...spec, region: spec.districts[0]!, districts: spec.districts.slice(0, 1),
      shops: spec.shops.filter(s => s.district === 0),
      homes: spec.homes.filter(h => h.district === 0),
      roofs: spec.roofs.filter(r => r.district === 0),
    });
    const west = appendDistrict(port, spec, region, 1, 7919, 'market', spec.districts[1]!);
    const east = appendDistrict(west, spec, region, 2, 15838, 'campus', spec.districts[2]!);
    // 保留海湾的林地，给订单和店名留出空隙。
    const trees = east.trees.filter((_, i) => i < west.trees.length || i % 3 === 0);
    return { ...east, trees, harbor: spec.districts };
  }
  const south = map.districts.findIndex(({ id }) => id === 'southMarket');
  if (south < 0) {
    const city = generateCity(spec);
    const terrain = terrainOfMap(map);
    return terrain.length === 0 ? city : { ...city, terrain, blockAlpha: TERRAIN_BLOCK_ALPHA };
  }
  const mainDistricts = spec.districts.slice(0, south);
  let city = generateCity({
    ...spec,
    region: mapRegion(mainDistricts),
    districts: mainDistricts,
    shops: spec.shops.filter((shop) => shop.district < south),
    homes: spec.homes.filter((home) => home.district < south),
    roofs: spec.roofs.filter((roof) => roof.district < south),
  });
  const market = spec.districts[south]!;
  // 给街市与大学城旧街区之间留一条街，不占用原区已画出的街沿。
  city = appendDistrict(city, spec, region, south, 7919, 'market', { ...market, w: market.w - 28 });
  const east = map.districts.findIndex(({ id }) => id === 'eastStation');
  if (east < 0) return { ...city, landmarks: originalLandmarks(city) };
  const station = spec.districts[east]!;
  // 铁路和站前广场有完整的空带，商铺和楼只在其南侧生成。
  city = appendDistrict(city, spec, region, east, 15838, 'rail', {
    x: station.x + 12, y: station.y + 178, w: station.w - 24, h: station.h - 178,
  });
  const terminal: DistrictLandmark = {
    district: east, kind: 'railTerminal', rect: { x: station.x + 14, y: station.y + 24, w: station.w - 28, h: 148 },
  };
  return {
    ...city,
    labels: [...city.labels.filter((label) => label.district !== east), { district: east, x: station.x + 552, y: station.y + 163 }],
    landmarks: [...originalLandmarks(city), terminal],
  };
}

function appendDistrict(base: City, spec: CitySpec, region: Rect, district: number, seedOffset: number, style: Style, buildArea: Rect): City {
  const addon = generateCity({
    seed: spec.seed + seedOffset,
    region: buildArea,
    districts: [spec.districts[district]!],
    districtStyles: [style],
    ...(spec.labelAnywhere === true ? { labelAnywhere: true } : {}),
    ...(spec.labelNames === undefined ? {} : { labelNames: [spec.labelNames[district]!] }),
    river: spec.river,
    shops: spec.shops.filter((shop) => shop.district === district).map((shop) => ({ ...shop, district: 0 })),
    homes: spec.homes.filter((home) => home.district === district).map((home) => ({ ...home, district: 0 })),
    roofs: spec.roofs.filter((roof) => roof.district === district).map((roof) => ({ ...roof, district: 0 })),
  });
  const firstShop = spec.shops.findIndex((shop) => shop.district === district);
  const firstHome = spec.homes.findIndex((home) => home.district === district);
  const firstRoof = spec.roofs.findIndex((roof) => roof.district === district);
  const roleOffsets = { shop: firstShop, home: firstHome, roof: firstRoof };
  const offsetRole = (role: BuildingRole): BuildingRole => role.type === 'plain' ? role : { ...role, index: role.index + roleOffsets[role.type] };
  const buildingStart = base.buildings.length;
  return {
    ...base,
    region,
    streets: [...base.streets, ...addon.streets],
    blocks: [...base.blocks, ...addon.blocks],
    buildings: [...base.buildings, ...addon.buildings.map((building) => ({ ...building, id: building.id + buildingStart, role: offsetRole(building.role) }))],
    trees: [...base.trees, ...addon.trees],
    yards: [...base.yards, ...addon.yards],
    labels: [...base.labels, ...addon.labels.map((label) => ({ ...label, district }))],
    shops: [...base.shops, ...addon.shops.map((shop) => ({ ...shop, shop: shop.shop + firstShop, building: shop.building + buildingStart }))],
    stations: [...base.stations, ...addon.stations.map((roof) => ({ ...roof, roof: roof.roof + firstRoof, building: roof.building + buildingStart }))],
    appendedDistricts: [
      ...(base.appendedDistricts ?? []),
      { district, blockStart: base.blocks.length, buildingStart, treeStart: base.trees.length, yardStart: base.yards.length },
    ],
  };
}

export interface BoardPlan {
  readonly board: Board;
  /** 城市要生成的世界范围：盖住整个画板，再外扩一圈。 */
  readonly region: Rect;
}

/**
 * 画板对准世界里的 focus，画面是 viewWidth 乘 viewHeight 的逻辑像素，四周多留 BOARD_MARGIN。
 * 画板的 1 个单位就是世界的 1 个单位，镜头的缩放放在 Pixi 的容器上。
 */
export function planBoard(focus: Vec, viewWidth: number, viewHeight: number, angle = MAP_ANGLE): BoardPlan {
  const board = makeBoard(viewWidth + 2 * BOARD_MARGIN, viewHeight + 2 * BOARD_MARGIN, focus, angle);
  return { board, region: worldBoundsOfBoard(board, 40) };
}

/** 写字楼区有一栋楼顶画停机坪标记，取离这一点最近的大写字楼。 */
export const HELIPAD_NEAR: Vec = { x: 1620, y: 230 };

/** 整张地图四周比片区外框多留的一圈，世界单位。 */
export const MAP_MARGIN = 80;

export interface MapPlan {
  /** 画板正好是整张地图（片区外框加 MAP_MARGIN）转了角之后的外接框。 */
  readonly board: Board;
  /** 城市要生成的世界范围：片区外框加 MAP_MARGIN，一个正的矩形。 */
  readonly region: Rect;
  /** 所有片区都显示时镜头要放进窗口的范围，画板坐标，就是整块画板。只显示一部分片区时的范围见 mapRegion。 */
  readonly content: Rect;
}

/** 一组片区的外框加四周一圈留白，是一个正的矩形（世界坐标）。镜头框住哪几个片区，就取这几个片区的 mapRegion。 */
export function mapRegion(districts: readonly Rect[], margin = MAP_MARGIN): Rect {
  if (districts.length === 0) throw new RangeError('render: a map needs at least one district');
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const d of districts) {
    x0 = Math.min(x0, d.x);
    y0 = Math.min(y0, d.y);
    x1 = Math.max(x1, d.x + d.w);
    y1 = Math.max(y1, d.y + d.h);
  }
  return { x: x0 - margin, y: y0 - margin, w: x1 - x0 + 2 * margin, h: y1 - y0 + 2 * margin };
}

/**
 * 整张地图的画板：各片区的外框加四周一圈留白，转 angle 之后取外接框。画板的 1 个单位就是世界的 1 个单位，
 * 镜头的缩放和偏移放在 camera.ts，所以窗口大小变了，城市和画板都不用重新生成。
 */
export function planMapBoard(districts: readonly Rect[], angle = MAP_ANGLE, margin = MAP_MARGIN): MapPlan {
  const region = mapRegion(districts, margin);
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  const width = region.w * c + region.h * s;
  const height = region.w * s + region.h * c;
  const board = makeBoard(width, height, rectCenter(region), angle);
  return { board, region, content: { x: 0, y: 0, w: width, h: height } };
}
