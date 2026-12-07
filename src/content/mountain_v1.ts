// 山城地图：两侧台地夹一条谷地。西坡餐街（片区 0）店多楼少，谷地广场（片区 1）店和楼都有，东坡住宅（片区 2）楼多店少，其中一栋是医院，
// 山顶景区（片区 3）有店、民宿和两块候选屋顶。店在每个片区内按热度从高到低排，nameIndex 与下标相同，店名在词表里按山城自己的一份取。
// 本文件由 tools/content/make_mountain_v1.ts 生成，不要手改，要改就改脚本再重新生成。生成的做法写在 tools/content/mountain-layout.ts 的开头。
import type { RoadNetworkSpec } from '../core/ground/network.ts';
import type { GroundRules } from '../core/ground/types.ts';
import type { TransferRules } from '../core/transfer/types.ts';
import type { DailyRestriction } from '../core/types.ts';
import type { CityGroundV1, MapPointV1, MapV1, RoofSize } from './table_types.ts';
import { CONTENT_VERSION } from './version.ts';

/**
 * 谷地的环路路网，用核心的 createRoadNetwork 建。节点 0 到 7 是环路，顺时针，从西北角开始，围着广场的夜市；
 * 节点 8、9 是向北的支路，10、11 是向南的支路。每家谷地的店和每栋谷地的楼挂在离它最近的节点上，台地上的店和楼不挂，地面车上不去。路段都只有车能走。
 */
export const MOUNTAIN_VALLEY_ROADS: RoadNetworkSpec = {
  nodes: [
    { x: 1110, y: 760, shops: [20] },
    { x: 1300, y: 760, shops: [28] },
    { x: 1490, y: 760, shops: [23], buildings: [19] },
    { x: 1490, y: 920, buildings: [22] },
    { x: 1490, y: 1080, shops: [17, 21, 24] },
    { x: 1300, y: 1080, shops: [18, 19], buildings: [13, 14, 23] },
    { x: 1110, y: 1080, shops: [27], buildings: [18] },
    { x: 1110, y: 920, shops: [25], buildings: [12, 16] },
    { x: 1300, y: 630, buildings: [21] },
    { x: 1300, y: 500, buildings: [20] },
    { x: 1300, y: 1210, shops: [22, 26], buildings: [15] },
    { x: 1300, y: 1340, buildings: [17] },
  ],
  edges: [
    { a: 0, b: 1 },
    { a: 1, b: 2 },
    { a: 2, b: 3 },
    { a: 3, b: 4 },
    { a: 4, b: 5 },
    { a: 5, b: 6 },
    { a: 6, b: 7 },
    { a: 7, b: 0 },
    { a: 1, b: 8 },
    { a: 8, b: 9 },
    { a: 5, b: 10 },
    { a: 10, b: 11 },
  ],
};

/** 地面站可以建在环路的哪些节点上。 */
export const MOUNTAIN_GROUND_STATION_NODES: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7];

/**
 * 谷地广场的夜市限飞区，格式同广场接驳的限飞区。矩形就是夜市的范围，里面有 3 家店和 3 栋楼。
 * start 和 end 是天内的步（一天 3600 步，晚高峰是第 2150 到 3100 步），每天重复，共 30 秒。核心的 dailyRestriction 直接用这一项。
 */
export const MOUNTAIN_NIGHT_MARKET_AIRSPACE: DailyRestriction = {
  x0: 1150, y0: 800, x1: 1450, y1: 1040, start: 2500, end: 2800,
};

/** 经营模式里玩家建地面站和买车的规则：地面站建在谷地的环路节点上。谷地建站是地面车的底座，价格取谷地开通后头几天里攒得起的数。 */
export const MOUNTAIN_GROUND_RULES: GroundRules = {
  district: 1, stationNodes: MOUNTAIN_GROUND_STATION_NODES, stationPrice: 300, maxStations: 2,
  vehiclePrice: 180, vehicleSlots: 2, vehicleCapacity: 2,
};

/** 山城的地面配送内容表：环路路网、玩家建站和买车的规则，每天定时的夜市限飞。 */
export const MOUNTAIN_GROUND: CityGroundV1 = {
  roads: MOUNTAIN_VALLEY_ROADS,
  rules: MOUNTAIN_GROUND_RULES,
  airspace: MOUNTAIN_NIGHT_MARKET_AIRSPACE,
};

/** 中转站的候选位置：谷地四个角上的空地，只记坐标。 */
export const MOUNTAIN_TRANSFER_SPOTS: readonly MapPointV1[] = [
  { x: 1618.5, y: 560.4 },
  { x: 1610.4, y: 1232 },
  { x: 1127, y: 455.7 },
  { x: 894.7, y: 1222.3 },
];

/** 经营模式里玩家建中转站的规则：建在谷地的候选位置上，每座 2 个充电位。中转站是便宜、早期的办法，价格取东坡开通时一个游戏日进账的十分之一以内。 */
export const MOUNTAIN_TRANSFER: TransferRules = {
  district: 1, spots: MOUNTAIN_TRANSFER_SPOTS, price: 150, slots: 2, maxStations: 4,
};

export const MOUNTAIN_MAP: MapV1 = {
  version: CONTENT_VERSION,
  mapSeed: 24,
  width: 2600,
  height: 1700,
  districts: [
    { id: 'westSlope', x0: 100, x1: 700, y0: 420, y1: 1420 },
    { id: 'valleyPlaza', x0: 850, x1: 1750, y0: 400, y1: 1440 },
    { id: 'eastSlope', x0: 1900, x1: 2500, y0: 420, y1: 1420 },
    { id: 'summit', x0: 950, x1: 1650, y0: 60, y1: 330 },
  ],
  shops: [
    { nameIndex: 0, x: 310.15, y: 650.72, district: 0, rank: 1, opensAtStar: 1 },
    { nameIndex: 1, x: 491.81, y: 878.61, district: 0, rank: 2, opensAtStar: 1 },
    { nameIndex: 2, x: 359.97, y: 1026.84, district: 0, rank: 3, opensAtStar: 1 },
    { nameIndex: 3, x: 376.75, y: 1103.52, district: 0, rank: 4, opensAtStar: 1 },
    { nameIndex: 4, x: 403.22, y: 556.79, district: 0, rank: 5, opensAtStar: 1 },
    { nameIndex: 5, x: 444.31, y: 1267.3, district: 0, rank: 6, opensAtStar: 1 },
    { nameIndex: 6, x: 410.05, y: 913.01, district: 0, rank: 7, opensAtStar: 2 },
    { nameIndex: 7, x: 537.95, y: 1298.67, district: 0, rank: 8, opensAtStar: 1 },
    { nameIndex: 8, x: 525.66, y: 798.21, district: 0, rank: 11, opensAtStar: 1 },
    { nameIndex: 9, x: 370.35, y: 643.42, district: 0, rank: 12, opensAtStar: 2 },
    { nameIndex: 10, x: 495.45, y: 497.52, district: 0, rank: 14, opensAtStar: 1 },
    { nameIndex: 11, x: 565.1, y: 928.61, district: 0, rank: 15, opensAtStar: 3 },
    { nameIndex: 12, x: 478.91, y: 1094.19, district: 0, rank: 16, opensAtStar: 1 },
    { nameIndex: 13, x: 308.52, y: 1099.12, district: 0, rank: 18, opensAtStar: 4 },
    { nameIndex: 14, x: 441.82, y: 685.92, district: 0, rank: 22, opensAtStar: 1 },
    { nameIndex: 15, x: 340.12, y: 763.95, district: 0, rank: 26, opensAtStar: 5 },
    { nameIndex: 16, x: 270.35, y: 793, district: 0, rank: 29, opensAtStar: 1 },
    { nameIndex: 17, x: 1487.62, y: 1202.66, district: 1, rank: 13, opensAtStar: 1 },
    { nameIndex: 18, x: 1390.63, y: 1111.99, district: 1, rank: 17, opensAtStar: 1 },
    { nameIndex: 19, x: 1348.66, y: 972.66, district: 1, rank: 20, opensAtStar: 1 },
    { nameIndex: 20, x: 999.43, y: 796.51, district: 1, rank: 21, opensAtStar: 2 },
    { nameIndex: 21, x: 1612.49, y: 1061.04, district: 1, rank: 24, opensAtStar: 1 },
    { nameIndex: 22, x: 1406.99, y: 1217.26, district: 1, rank: 25, opensAtStar: 1 },
    { nameIndex: 23, x: 1395.32, y: 720.94, district: 1, rank: 27, opensAtStar: 3 },
    { nameIndex: 24, x: 1436.63, y: 1152.18, district: 1, rank: 28, opensAtStar: 1 },
    { nameIndex: 25, x: 1185.66, y: 851.31, district: 1, rank: 30, opensAtStar: 2 },
    { nameIndex: 26, x: 1206.58, y: 1199.29, district: 1, rank: 31, opensAtStar: 4 },
    { nameIndex: 27, x: 1163.64, y: 1155.51, district: 1, rank: 32, opensAtStar: 1 },
    { nameIndex: 28, x: 1335.11, y: 848.81, district: 1, rank: 33, opensAtStar: 5 },
    { nameIndex: 29, x: 2288.43, y: 1135.77, district: 2, rank: 9, opensAtStar: 1 },
    { nameIndex: 30, x: 2455.1, y: 636.45, district: 2, rank: 10, opensAtStar: 1 },
    { nameIndex: 31, x: 2111.55, y: 1358.14, district: 2, rank: 19, opensAtStar: 1 },
    { nameIndex: 32, x: 2189.86, y: 1329.57, district: 2, rank: 23, opensAtStar: 2 },
    { nameIndex: 33, x: 2069.31, y: 1174.35, district: 2, rank: 34, opensAtStar: 3 },
    { nameIndex: 34, x: 2359.06, y: 666.27, district: 2, rank: 35, opensAtStar: 4 },
    { nameIndex: 35, x: 1330.35, y: 208.74, district: 3, rank: 36, opensAtStar: 1 },
    { nameIndex: 36, x: 1118.17, y: 200.84, district: 3, rank: 37, opensAtStar: 1 },
    { nameIndex: 37, x: 1098.95, y: 261.44, district: 3, rank: 38, opensAtStar: 1 },
    { nameIndex: 38, x: 1444.35, y: 289.23, district: 3, rank: 39, opensAtStar: 2 },
    { nameIndex: 39, x: 1195.93, y: 162.68, district: 3, rank: 40, opensAtStar: 3 },
  ],
  buildings: [
    { x: 297.37, y: 1363.31, district: 0, kind: 'residence' },
    { x: 613.07, y: 1005.44, district: 0, kind: 'residence' },
    { x: 659.11, y: 1141.53, district: 0, kind: 'residence' },
    { x: 226.47, y: 926.64, district: 0, kind: 'residence' },
    { x: 402.39, y: 487.85, district: 0, kind: 'residence' },
    { x: 611.08, y: 1311.75, district: 0, kind: 'residence' },
    { x: 270.68, y: 984.51, district: 0, kind: 'residence' },
    { x: 627.44, y: 1204.3, district: 0, kind: 'residence' },
    { x: 599.26, y: 721.41, district: 0, kind: 'residence' },
    { x: 328.6, y: 587.32, district: 0, kind: 'residence' },
    { x: 505.58, y: 1223.56, district: 0, kind: 'residence' },
    { x: 275.1, y: 1266.43, district: 0, kind: 'residence' },
    { x: 1195.71, y: 979.83, district: 1, kind: 'office' },
    { x: 1276.27, y: 1004.93, district: 1, kind: 'office' },
    { x: 1277.17, y: 920.26, district: 1, kind: 'office' },
    { x: 1298.98, y: 1178.14, district: 1, kind: 'office' },
    { x: 1121.19, y: 884.64, district: 1, kind: 'office' },
    { x: 1449.72, y: 1278.95, district: 1, kind: 'office' },
    { x: 993.73, y: 1068.18, district: 1, kind: 'office' },
    { x: 1610.23, y: 812.72, district: 1, kind: 'office' },
    { x: 1223.54, y: 504.08, district: 1, kind: 'office' },
    { x: 1215.1, y: 577.97, district: 1, kind: 'office' },
    { x: 1477.51, y: 847.47, district: 1, kind: 'office' },
    { x: 1259.46, y: 1076.25, district: 1, kind: 'office' },
    { x: 1974.54, y: 1329.74, district: 2, kind: 'residence' },
    { x: 2365.34, y: 1146.66, district: 2, kind: 'residence' },
    { x: 2451.24, y: 506.55, district: 2, kind: 'residence' },
    { x: 2047.71, y: 1348.47, district: 2, kind: 'residence' },
    { x: 2438.72, y: 870.27, district: 2, kind: 'residence' },
    { x: 2280.6, y: 947.03, district: 2, kind: 'hospital' },
    { x: 2080.31, y: 741.4, district: 2, kind: 'residence' },
    { x: 1995.54, y: 555.59, district: 2, kind: 'residence' },
    { x: 2444.64, y: 723.5, district: 2, kind: 'residence' },
    { x: 2195.55, y: 1005.68, district: 2, kind: 'residence' },
    { x: 2084.27, y: 1062.35, district: 2, kind: 'residence' },
    { x: 2323.19, y: 826.35, district: 2, kind: 'residence' },
    { x: 2255.03, y: 829.89, district: 2, kind: 'residence' },
    { x: 2256.48, y: 609.16, district: 2, kind: 'residence' },
    { x: 1941.02, y: 983.02, district: 2, kind: 'residence' },
    { x: 2161.9, y: 546.13, district: 2, kind: 'residence' },
    { x: 2262.33, y: 755.19, district: 2, kind: 'residence' },
    { x: 2313.04, y: 708.31, district: 2, kind: 'residence' },
    { x: 1402.28, y: 239.18, district: 3, kind: 'inn' },
    { x: 1443.27, y: 108.67, district: 3, kind: 'inn' },
    { x: 1287.04, y: 165.73, district: 3, kind: 'inn' },
    { x: 1210.01, y: 252.78, district: 3, kind: 'inn' },
    { x: 1378, y: 131.06, district: 3, kind: 'inn' },
    { x: 1039.16, y: 161.31, district: 3, kind: 'inn' },
  ],
  roofs: [
    { x: 430, y: 850, district: 0, size: 'medium', priceCoef: 1.11, opening: true },
    { x: 366.6, y: 1350.6, district: 0, size: 'small', priceCoef: 0.78, opening: false },
    { x: 142.1, y: 621.4, district: 0, size: 'large', priceCoef: 1.1, opening: false },
    { x: 641.8, y: 467, district: 0, size: 'small', priceCoef: 0.74, opening: false },
    { x: 143.7, y: 940.4, district: 0, size: 'medium', priceCoef: 1.02, opening: false },
    { x: 1399.4, y: 604, district: 1, size: 'small', priceCoef: 0.86, opening: false },
    { x: 1151.4, y: 1272.5, district: 1, size: 'small', priceCoef: 0.83, opening: false },
    { x: 1590.7, y: 920.5, district: 1, size: 'small', priceCoef: 0.87, opening: false },
    { x: 2210, y: 870, district: 2, size: 'medium', priceCoef: 1.12, opening: false },
    { x: 2437.1, y: 1367, district: 2, size: 'small', priceCoef: 0.74, opening: false },
    { x: 1984.7, y: 1234.6, district: 2, size: 'large', priceCoef: 1.1, opening: false },
    { x: 1980.7, y: 492.3, district: 2, size: 'small', priceCoef: 0.75, opening: false },
    { x: 2308.5, y: 556.6, district: 2, size: 'medium', priceCoef: 0.95, opening: false },
    { x: 1160, y: 290, district: 3, size: 'medium', priceCoef: 1.01, opening: false },
    { x: 1530.8, y: 124.7, district: 3, size: 'small', priceCoef: 0.81, opening: false },
  ],
  // 谷地东侧的溪，只供画面用，飞机可以直接飞过。
  river: [
    { x: 1678, y: 0 },
    { x: 1660, y: 330 },
    { x: 1696, y: 640 },
    { x: 1669, y: 940 },
    { x: 1705, y: 1240 },
    { x: 1678, y: 1480 },
    { x: 1696, y: 1700 },
  ],
  ground: MOUNTAIN_GROUND,
  transfer: MOUNTAIN_TRANSFER,
};

/** 屋顶大小对应的停机位上限。谷地的屋顶都是小的，只能停 4 架。 */
export const MOUNTAIN_BAY_CAP: Readonly<Record<RoofSize, number>> = { small: 4, medium: 8, large: 12 };

/** 山城里普通无人机的续航系数：满电航程是基础电池的这么多倍。 */
export const MOUNTAIN_RANGE_FACTOR = 0.6;
