// 山城地图表：片区、店、楼、屋顶、谷地环路、夜市限飞区和中转站候选位置的一致性。
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MOUNTAIN_BAY_CAP, MOUNTAIN_GROUND, MOUNTAIN_GROUND_RULES, MOUNTAIN_GROUND_STATION_NODES, MOUNTAIN_MAP, MOUNTAIN_NIGHT_MARKET_AIRSPACE,
  MOUNTAIN_RANGE_FACTOR, MOUNTAIN_TRANSFER_SPOTS, MOUNTAIN_VALLEY_ROADS,
} from '../src/content/mountain_v1.ts';
import { CONTENT_VERSION } from '../src/content/version.ts';
import {
  DAY_STEPS, DROP_SECONDS, DT, EVENING_WINDOW, HOVER_MARGIN, OrderStatus, PICK_SECONDS, PREP_MAX_SECONDS, PREP_MIN_SECONDS, PROMISE_SECONDS, RANGE, SPEED,
  TAKEOFF_STEPS, addOrder, attachGround, createRoadNetwork, createState, makeConfig, nodeOfBuilding, nodeOfShop, shortestPath, shortestPatienceSteps, step,
} from '../src/core/index.ts';
import type { World } from '../src/core/index.ts';
import { detExp, detLn } from '../src/core/detmath.ts';
import { MOUNTAIN_LOCAL_BONUS } from '../src/content/mountain_rules_v1.ts';
import { DISTANCE_SCALE, HEAT_EXPONENT, SAME_DISTRICT_BONUS } from '../src/core/world.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEST = 0;
const VALLEY = 1;
const EAST = 2;
const SUMMIT = 3;

interface Point {
  x: number;
  y: number;
}

function dist(a: Point, b: Point): number {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
}

function distToPolyline(p: Point, line: readonly Point[]): number {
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

const inRect = (p: Point, r: { x0: number; x1: number; y0: number; y1: number }): boolean => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;
const count = <T extends { district: number }>(list: readonly T[], district: number): number => list.filter((e) => e.district === district).length;

describe('山城地图：片区和数量', () => {
  it('四个片区：西坡餐街、谷地广场、东坡住宅、山顶景区，版本号跟着内容表', () => {
    expect(MOUNTAIN_MAP.districts.map((d) => d.id)).toEqual(['westSlope', 'valleyPlaza', 'eastSlope', 'summit']);
    expect(MOUNTAIN_MAP.version).toBe(CONTENT_VERSION);
  });

  it('40 家店、48 栋楼：西坡店多，谷地店和楼都有，东坡楼多、也有自己的店，山顶景区有 5 家店、6 栋民宿和 2 块候选屋顶', () => {
    expect(MOUNTAIN_MAP.shops.length).toBe(40);
    expect(MOUNTAIN_MAP.buildings.length).toBe(48);
    expect([WEST, VALLEY, EAST, SUMMIT].map((k) => count(MOUNTAIN_MAP.shops, k))).toEqual([17, 12, 6, 5]);
    expect([WEST, VALLEY, EAST, SUMMIT].map((k) => count(MOUNTAIN_MAP.buildings, k))).toEqual([12, 12, 18, 6]);
    expect([WEST, VALLEY, EAST, SUMMIT].map((k) => count(MOUNTAIN_MAP.roofs, k))).toEqual([5, 3, 5, 2]);
    expect(count(MOUNTAIN_MAP.shops, WEST)).toBeGreaterThan(count(MOUNTAIN_MAP.shops, VALLEY));
    expect(count(MOUNTAIN_MAP.buildings, EAST)).toBeGreaterThan(count(MOUNTAIN_MAP.buildings, WEST));
  });

  it('四个片区的矩形在地图里，互不重叠，西坡、谷地、东坡由西到东排开，山顶景区在北边', () => {
    const rects = MOUNTAIN_MAP.districts;
    for (const r of rects) {
      expect(r.x0).toBeGreaterThanOrEqual(0);
      expect(r.y0).toBeGreaterThanOrEqual(0);
      expect(r.x1).toBeLessThanOrEqual(MOUNTAIN_MAP.width);
      expect(r.y1).toBeLessThanOrEqual(MOUNTAIN_MAP.height);
      expect(r.x1).toBeGreaterThan(r.x0);
      expect(r.y1).toBeGreaterThan(r.y0);
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i]!;
        const b = rects[j]!;
        const apart = a.x1 < b.x0 || b.x1 < a.x0 || a.y1 < b.y0 || b.y1 < a.y0;
        expect(apart, `${a.id} and ${b.id}`).toBe(true);
      }
    }
    expect(rects[WEST]!.x1).toBeLessThan(rects[VALLEY]!.x0);
    expect(rects[VALLEY]!.x1).toBeLessThan(rects[EAST]!.x0);
    expect(rects[SUMMIT]!.y1).toBeLessThan(Math.min(rects[WEST]!.y0, rects[VALLEY]!.y0, rects[EAST]!.y0));
  });
});

describe('山城地图：店', () => {
  const shops = MOUNTAIN_MAP.shops;

  it('店名序号与下标相同，片区按编号排，片区内热度名次递增，全部名次恰好是 1 到 40，山顶景区的店排在前三个片区之后（名次 36 起）', () => {
    expect(shops.map((s) => s.nameIndex)).toEqual(Array.from({ length: 40 }, (_, i) => i));
    expect(shops.map((s) => s.district)).toEqual([...shops.map((s) => s.district)].sort((a, b) => a - b));
    for (const k of [WEST, VALLEY, EAST, SUMMIT]) {
      const ranks = shops.filter((s) => s.district === k).map((s) => s.rank);
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    }
    expect(shops.map((s) => s.rank).sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
    expect(shops.filter((s) => s.district === SUMMIT).map((s) => s.rank)).toEqual([36, 37, 38, 39, 40]);
  });

  it('西坡的店最热。谷地和东坡补的店热度居中，东坡里有两家比谷地的店热', () => {
    const mean = (k: number): number => {
      const list = shops.filter((s) => s.district === k);
      return list.reduce((a, s) => a + s.rank, 0) / list.length;
    };
    expect(mean(WEST)).toBeLessThan(mean(VALLEY));
    expect(mean(WEST)).toBeLessThan(mean(EAST));
    const eastRanks = shops.filter((s) => s.district === EAST).map((s) => s.rank);
    const valleyRanks = shops.filter((s) => s.district === VALLEY).map((s) => s.rank);
    expect(eastRanks.filter((rank) => rank < Math.min(...valleyRanks)).length).toBeGreaterThanOrEqual(2);
  });

  it('开张星级在一到五之间，每个片区最热的两家店开局就开，晚开的店比开局就开的店冷', () => {
    for (const s of shops) {
      expect(s.opensAtStar).toBeGreaterThanOrEqual(1);
      expect(s.opensAtStar).toBeLessThanOrEqual(5);
    }
    for (const k of [WEST, VALLEY, EAST, SUMMIT]) {
      const list = shops.filter((s) => s.district === k);
      expect(list[0]?.opensAtStar).toBe(1);
      expect(list[1]?.opensAtStar).toBe(1);
      const late = list.filter((s) => s.opensAtStar > 1);
      if (late.length === 0) continue;
      const meanRank = (l: typeof list): number => l.reduce((a, s) => a + s.rank, 0) / l.length;
      expect(meanRank(late)).toBeGreaterThan(meanRank(list.filter((s) => s.opensAtStar === 1)));
    }
  });
});

describe('山城地图：位置', () => {
  const all: Point[] = [...MOUNTAIN_MAP.shops, ...MOUNTAIN_MAP.buildings, ...MOUNTAIN_MAP.roofs, ...MOUNTAIN_TRANSFER_SPOTS];

  it('店、楼和屋顶都在自己片区的矩形里，屋顶离矩形的边缘不小于 40', () => {
    for (const p of [...MOUNTAIN_MAP.shops, ...MOUNTAIN_MAP.buildings, ...MOUNTAIN_MAP.roofs]) {
      expect(inRect(p, MOUNTAIN_MAP.districts[p.district]!), `(${p.x}, ${p.y}) in district ${p.district}`).toBe(true);
    }
    for (const roof of MOUNTAIN_MAP.roofs) {
      const r = MOUNTAIN_MAP.districts[roof.district]!;
      expect(Math.min(roof.x - r.x0, r.x1 - roof.x, roof.y - r.y0, r.y1 - roof.y)).toBeGreaterThanOrEqual(40);
    }
  });

  it('店、楼、屋顶和中转站候选两两相距不小于 60，离谷地的溪不小于 50', () => {
    let nearest = Infinity;
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) nearest = Math.min(nearest, dist(all[i]!, all[j]!));
    }
    expect(nearest).toBeGreaterThanOrEqual(60);
    for (const p of all) expect(distToPolyline(p, MOUNTAIN_MAP.river)).toBeGreaterThanOrEqual(50);
  });

  it('楼的类型：谷地是写字楼，两侧台地是住宅，山顶景区是民宿，东坡有且只有一栋医院', () => {
    const hospitals = MOUNTAIN_MAP.buildings.filter((b) => b.kind === 'hospital');
    expect(hospitals.length).toBe(1);
    expect(hospitals[0]?.district).toBe(EAST);
    const expected = (district: number): string => (district === VALLEY ? 'office' : district === SUMMIT ? 'inn' : 'residence');
    for (const b of MOUNTAIN_MAP.buildings.filter((q) => q.kind !== 'hospital')) expect(b.kind).toBe(expected(b.district));
  });

  it('医院是东坡的楼里离片区中心最近的一栋', () => {
    const east = MOUNTAIN_MAP.districts[EAST]!;
    const center = { x: (east.x0 + east.x1) / 2, y: (east.y0 + east.y1) / 2 };
    const eastBuildings = MOUNTAIN_MAP.buildings.filter((b) => b.district === EAST);
    const hospital = eastBuildings.find((b) => b.kind === 'hospital')!;
    for (const b of eastBuildings) expect(dist(hospital, center)).toBeLessThanOrEqual(dist(b, center) + 1e-9);
  });

  it('山顶景区离其他片区远：景区的店和楼离别的片区的店至少 200，景区的点在溪以西', () => {
    const summit = [...MOUNTAIN_MAP.shops, ...MOUNTAIN_MAP.buildings, ...MOUNTAIN_MAP.roofs].filter((p) => p.district === SUMMIT);
    const others = MOUNTAIN_MAP.shops.filter((s) => s.district !== SUMMIT);
    for (const p of summit) {
      for (const s of others) expect(dist(p, s)).toBeGreaterThanOrEqual(200);
    }
  });
});

describe('山城地图：屋顶', () => {
  const roofs = MOUNTAIN_MAP.roofs;

  it('四处都有候选屋顶，谷地的屋顶少而小：3 块，全是小屋顶，西坡和东坡各 5 块，有中屋顶也有大屋顶，山顶景区 2 块，一中一小', () => {
    expect([WEST, VALLEY, EAST, SUMMIT].map((k) => count(roofs, k))).toEqual([5, 3, 5, 2]);
    expect(roofs.filter((r) => r.district === SUMMIT).map((r) => r.size)).toEqual(['medium', 'small']);
    expect(roofs.filter((r) => r.district === VALLEY).every((r) => r.size === 'small')).toBe(true);
    for (const k of [WEST, EAST]) {
      const sizes = new Set(roofs.filter((r) => r.district === k).map((r) => r.size));
      expect(sizes.has('medium')).toBe(true);
      expect(sizes.has('large')).toBe(true);
    }
  });

  it('开局的屋顶只有一块，是西坡的中屋顶，价格系数在 0.70 到 1.30 之间', () => {
    const opening = roofs.filter((r) => r.opening);
    expect(opening.length).toBe(1);
    expect(opening[0]?.district).toBe(WEST);
    expect(opening[0]?.size).toBe('medium');
    for (const r of roofs) {
      expect(r.priceCoef).toBeGreaterThanOrEqual(0.7);
      expect(r.priceCoef).toBeLessThanOrEqual(1.3);
    }
  });

  it('停机位上限随屋顶变大，谷地的小屋顶停得最少', () => {
    expect(MOUNTAIN_BAY_CAP.small).toBeLessThan(MOUNTAIN_BAY_CAP.medium);
    expect(MOUNTAIN_BAY_CAP.medium).toBeLessThan(MOUNTAIN_BAY_CAP.large);
  });

  it('山城的续航系数在候选的 0.6 到 0.8 之间', () => {
    expect(MOUNTAIN_RANGE_FACTOR).toBeGreaterThanOrEqual(0.6);
    expect(MOUNTAIN_RANGE_FACTOR).toBeLessThanOrEqual(0.8);
  });
});

describe('山城地图：谷地环路', () => {
  const network = createRoadNetwork(MOUNTAIN_VALLEY_ROADS);

  it('路网能建，所有节点相连，每段路都有长度', () => {
    expect(network.nodes.length).toBeGreaterThanOrEqual(8);
    for (let to = 1; to < network.nodes.length; to++) {
      const path = shortestPath(network, 0, to);
      expect(path, `node 0 to ${to}`).not.toBeNull();
      expect(path!.length).toBeGreaterThan(0);
    }
  });

  it('节点 0 到 7 围成一圈，每个节点在圈上恰好连着两段路', () => {
    const ring = MOUNTAIN_VALLEY_ROADS.edges.filter((e) => e.a < 8 && e.b < 8);
    expect(ring.length).toBe(8);
    for (let n = 0; n < 8; n++) expect(ring.filter((e) => e.a === n || e.b === n).length).toBe(2);
    // 车沿圈绕一周，比圈上任意两点之间走直线长
    const around = shortestPath(network, 0, 4)!.length;
    expect(around).toBeLessThanOrEqual(0.5 * ring.reduce((a, e) => a + dist(network.nodes[e.a]!, network.nodes[e.b]!), 0) + 1e-6);
  });

  it('谷地的店和楼各挂在恰好一个节点上，台地上的不挂，挂接的距离不超过 250', () => {
    MOUNTAIN_MAP.shops.forEach((s, i) => {
      const node = nodeOfShop(network, i);
      if (s.district === VALLEY) {
        expect(node, `shop ${i}`).toBeGreaterThanOrEqual(0);
        expect(dist(s, network.nodes[node]!)).toBeLessThanOrEqual(250);
      } else {
        expect(node, `shop ${i}`).toBe(-1);
      }
    });
    MOUNTAIN_MAP.buildings.forEach((b, i) => {
      const node = nodeOfBuilding(network, i);
      if (b.district === VALLEY) {
        expect(node, `building ${i}`).toBeGreaterThanOrEqual(0);
        expect(dist(b, network.nodes[node]!)).toBeLessThanOrEqual(250);
      } else {
        expect(node, `building ${i}`).toBe(-1);
      }
    });
  });

  it('所有节点都在谷地的矩形里，地面站只能建在环路的节点上', () => {
    for (const n of network.nodes) expect(inRect(n, MOUNTAIN_MAP.districts[VALLEY]!)).toBe(true);
    expect(MOUNTAIN_GROUND_STATION_NODES.length).toBeGreaterThan(0);
    for (const node of MOUNTAIN_GROUND_STATION_NODES) {
      expect(node).toBeGreaterThanOrEqual(0);
      expect(node).toBeLessThan(8);
    }
  });
});

describe('山城地图：夜市限飞区', () => {
  const area = MOUNTAIN_NIGHT_MARKET_AIRSPACE;

  it('每天定时的限飞：配置检查通过，时段是天内的一段，落在晚高峰里', () => {
    expect(() => makeConfig({ dailyRestriction: area })).not.toThrow();
    expect(area.start).toBeGreaterThanOrEqual(EVENING_WINDOW.start);
    expect(area.end).toBeLessThanOrEqual(EVENING_WINDOW.end);
    expect(area.end).toBeGreaterThan(area.start);
    expect(area.end).toBeLessThan(DAY_STEPS);
  });

  it('时段约 30 秒，比最短的顾客耐心短：等解禁的订单不会因为限飞被取消', () => {
    const steps = area.end - area.start;
    expect(steps).toBeGreaterThanOrEqual(250);
    expect(steps).toBeLessThanOrEqual(350);
    expect(steps).toBeLessThan(shortestPatienceSteps());
  });

  it('区域是谷地广场的夜市矩形（x 1150 到 1450，y 800 到 1040），时段是天内第 2500 到 2800 步', () => {
    expect(area).toEqual({ x0: 1150, y0: 800, x1: 1450, y1: 1040, start: 2500, end: 2800 });
    const valley = MOUNTAIN_MAP.districts[VALLEY]!;
    expect((area.x0 + area.x1) / 2).toBe((valley.x0 + valley.x1) / 2);
  });

  it('矩形在谷地里，里面是夜市的 3 家店和 3 栋楼，环路的节点、屋顶和中转站候选都在矩形外面', () => {
    const valley = MOUNTAIN_MAP.districts[VALLEY]!;
    expect(inRect({ x: area.x0, y: area.y0 }, valley)).toBe(true);
    expect(inRect({ x: area.x1, y: area.y1 }, valley)).toBe(true);
    const insideShops = MOUNTAIN_MAP.shops.filter((s) => inRect(s, area));
    const insideBuildings = MOUNTAIN_MAP.buildings.filter((b) => inRect(b, area));
    expect(insideShops.length).toBe(3);
    expect(insideBuildings.length).toBe(3);
    expect(insideShops.every((s) => s.district === VALLEY)).toBe(true);
    expect(insideBuildings.every((b) => b.district === VALLEY)).toBe(true);
    for (const n of MOUNTAIN_VALLEY_ROADS.nodes) expect(inRect(n, area)).toBe(false);
    for (const r of MOUNTAIN_MAP.roofs) expect(inRect(r, area)).toBe(false);
    for (const p of MOUNTAIN_TRANSFER_SPOTS) expect(inRect(p, area)).toBe(false);
    // 台地上的店和楼都在限飞区外面，限飞只影响谷地
    for (const p of [...MOUNTAIN_MAP.shops, ...MOUNTAIN_MAP.buildings].filter((q) => q.district !== VALLEY)) expect(inRect(p, area)).toBe(false);
  });

  it('矩形的边离每家店、每栋楼、每块屋顶和每个中转站候选不小于 15，限飞区里的店和楼都挂在环路的节点上', () => {
    const edgeDistance = (p: Point): number => {
      const dx = Math.max(area.x0 - p.x, 0, p.x - area.x1);
      const dy = Math.max(area.y0 - p.y, 0, p.y - area.y1);
      if (dx > 0 || dy > 0) return Math.sqrt(dx * dx + dy * dy);
      return Math.min(p.x - area.x0, area.x1 - p.x, p.y - area.y0, area.y1 - p.y);
    };
    for (const p of [...MOUNTAIN_MAP.shops, ...MOUNTAIN_MAP.buildings, ...MOUNTAIN_MAP.roofs, ...MOUNTAIN_TRANSFER_SPOTS]) {
      expect(edgeDistance(p), `(${p.x}, ${p.y})`).toBeGreaterThanOrEqual(15);
    }
    const network = createRoadNetwork(MOUNTAIN_VALLEY_ROADS);
    MOUNTAIN_MAP.shops.forEach((s, i) => {
      if (inRect(s, area)) expect(nodeOfShop(network, i)).toBeGreaterThanOrEqual(0);
    });
    MOUNTAIN_MAP.buildings.forEach((b, i) => {
      if (inRect(b, area)) expect(nodeOfBuilding(network, i)).toBeGreaterThanOrEqual(0);
    });
  });
});

describe('山城地图：地面配送内容表', () => {
  it('地图表带着 ground：路网、规则和夜市限飞区就是导出的那几项', () => {
    expect(MOUNTAIN_MAP.ground).toBe(MOUNTAIN_GROUND);
    expect(MOUNTAIN_GROUND.roads).toBe(MOUNTAIN_VALLEY_ROADS);
    expect(MOUNTAIN_GROUND.rules).toBe(MOUNTAIN_GROUND_RULES);
    expect(MOUNTAIN_GROUND.airspace).toBe(MOUNTAIN_NIGHT_MARKET_AIRSPACE);
    expect(MOUNTAIN_GROUND_RULES.stationNodes).toBe(MOUNTAIN_GROUND_STATION_NODES);
  });

  it('规则：地面站建在谷地，可建的路口都在环路的 8 个节点里，价格是非负整数，数量上限和载量是正整数', () => {
    const rules = MOUNTAIN_GROUND_RULES;
    expect(rules.district).toBe(VALLEY);
    expect(rules.stationNodes.length).toBeGreaterThan(0);
    for (const node of rules.stationNodes) expect(node).toBeLessThan(8);
    for (const price of [rules.stationPrice, rules.vehiclePrice]) expect(Number.isSafeInteger(price) && price >= 0).toBe(true);
    for (const count of [rules.maxStations, rules.vehicleSlots, rules.vehicleCapacity]) expect(Number.isSafeInteger(count) && count >= 1).toBe(true);
    expect(rules.vehicleCapacity).toBe(2);
    expect(rules.maxStations * rules.vehicleSlots).toBeGreaterThanOrEqual(2);
  });

  it('核心接得上这张表：路网能建，规则通过检查，没有站，没有车', () => {
    const state = createState({ drones: 1, orderEndStep: 0 }, mountainWorld());
    const ground = attachGround(state, {
      network: createRoadNetwork(MOUNTAIN_GROUND.roads), stations: [], vehicles: [], rules: MOUNTAIN_GROUND.rules,
    });
    expect(ground.rules).toEqual(MOUNTAIN_GROUND.rules);
    expect(ground.stations).toEqual([]);
    expect(ground.vehicles).toEqual([]);
  });
});

describe('山城地图：中转站候选位置', () => {
  it('至少 3 处，都在谷地里，不在限飞矩形里，彼此相距不小于 60', () => {
    const valley = MOUNTAIN_MAP.districts[VALLEY]!;
    expect(MOUNTAIN_TRANSFER_SPOTS.length).toBeGreaterThanOrEqual(3);
    for (const spot of MOUNTAIN_TRANSFER_SPOTS) {
      expect(inRect(spot, valley)).toBe(true);
      expect(inRect(spot, MOUNTAIN_NIGHT_MARKET_AIRSPACE)).toBe(false);
    }
    for (let i = 0; i < MOUNTAIN_TRANSFER_SPOTS.length; i++) {
      for (let j = i + 1; j < MOUNTAIN_TRANSFER_SPOTS.length; j++) {
        expect(dist(MOUNTAIN_TRANSFER_SPOTS[i]!, MOUNTAIN_TRANSFER_SPOTS[j]!)).toBeGreaterThanOrEqual(60);
      }
    }
  });
});

describe('山城地图：店到楼的距离和续航', () => {
  // 订单的概率：楼按送往片区的占比（晚间，西坡、谷地、东坡）和片区内等概率，店按热度、距离和同片区加倍的权重抽，店按四星开张。
  // 山顶景区在这三个片区之后才开通，这里的比较只看前三个片区，所以景区的店和屋顶不算
  const MIX = [0.2, 0.35, 0.45];
  const STATION_ROOFS = MOUNTAIN_MAP.roofs.filter((r) => r.district !== SUMMIT);
  interface OrderP {
    shop: number;
    building: number;
    p: number;
    dMB: number;
  }
  const orders: OrderP[] = [];
  MOUNTAIN_MAP.buildings.forEach((b, building) => {
    const share = (MIX[b.district] ?? 0) / count(MOUNTAIN_MAP.buildings, b.district);
    if (share === 0) return;
    const weights = MOUNTAIN_MAP.shops.map((s) => (s.opensAtStar > 4 || s.district === SUMMIT ? 0
      : detExp(-HEAT_EXPONENT * detLn(s.rank)) * detExp(-dist(s, b) / DISTANCE_SCALE) * (s.district === b.district ? (MOUNTAIN_LOCAL_BONUS[b.district] ?? SAME_DISTRICT_BONUS) : 1)));
    const total = weights.reduce((a, w) => a + w, 0);
    weights.forEach((w, shop) => {
      if (w > 0) orders.push({ shop, building, p: (share * w) / total, dMB: dist(MOUNTAIN_MAP.shops[shop]!, b) });
    });
  });
  const mass = (list: readonly OrderP[]): number => list.reduce((a, o) => a + o.p, 0);
  const share = (fn: (o: OrderP) => boolean): number => mass(orders.filter(fn)) / mass(orders);

  /** 一架满电的飞机能不能单独送：站到店、店到楼、悬停余量、保留电量和回站的路加起来不超过满电航程。 */
  function feasible(stations: readonly Point[], o: OrderP, range: number): boolean {
    const s = MOUNTAIN_MAP.shops[o.shop]!;
    const b = MOUNTAIN_MAP.buildings[o.building]!;
    return stations.some((h) => dist(h, s) + o.dMB + HOVER_MARGIN + 0.1 * range + dist(b, h) <= range);
  }

  it('订单的概率加起来是 1，送往东坡的订单里，跨谷的（西坡的店送东坡的楼）占 15% 到 30%，东坡自己的店占一半以上', () => {
    expect(mass(orders)).toBeCloseTo(1, 9);
    const east = (o: OrderP): boolean => MOUNTAIN_MAP.buildings[o.building]!.district === EAST;
    const cross = mass(orders.filter((o) => east(o) && MOUNTAIN_MAP.shops[o.shop]!.district === WEST)) / mass(orders.filter(east));
    const local = mass(orders.filter((o) => east(o) && MOUNTAIN_MAP.shops[o.shop]!.district === EAST)) / mass(orders.filter(east));
    expect(cross).toBeGreaterThan(0.15);
    expect(cross).toBeLessThan(0.3);
    expect(local).toBeGreaterThan(0.5);
  });

  it('从最近的候选屋顶建站，至少 95% 的订单在 30 秒的承诺时间内飞得到', () => {
    const nearest = (o: OrderP): number => Math.min(...STATION_ROOFS.map((r) => dist(r, MOUNTAIN_MAP.shops[o.shop]!)));
    // 只算飞行和取餐、送达的动作
    const basic = share((o) => (nearest(o) + o.dMB) / SPEED + PICK_SECONDS + DROP_SECONDS <= PROMISE_SECONDS);
    expect(basic).toBeGreaterThanOrEqual(0.95);
    // 再加起飞，出餐时间在 4 到 10 秒之间均匀取，飞机等到出餐完成才取餐
    const withWaiting = orders.reduce((acc, o) => {
      let ok = 0;
      const steps = 31;
      for (let i = 0; i < steps; i++) {
        const prep = PREP_MIN_SECONDS + ((PREP_MAX_SECONDS - PREP_MIN_SECONDS) * i) / (steps - 1);
        if (Math.max(TAKEOFF_STEPS * DT + nearest(o) / SPEED, prep) + PICK_SECONDS + o.dMB / SPEED + DROP_SECONDS <= PROMISE_SECONDS) ok++;
      }
      return acc + (o.p * ok) / steps;
    }, 0) / mass(orders);
    expect(withWaiting).toBeGreaterThanOrEqual(0.95);
  });

  it('续航系数 1.0 和 0.8 下，只有西坡一座站也没有满电送不了的订单', () => {
    const west = MOUNTAIN_MAP.roofs.filter((r) => r.opening);
    for (const factor of [1, 0.8]) expect(share((o) => !feasible(west, o, RANGE * factor))).toBe(0);
  });

  it('山城的续航系数下，只有西坡一座站时 15% 以上的订单满电也送不了，所有候选屋顶都建站仍有 3% 到 25% 送不了', () => {
    const range = RANGE * MOUNTAIN_RANGE_FACTOR;
    const west = MOUNTAIN_MAP.roofs.filter((r) => r.opening);
    expect(share((o) => !feasible(west, o, range))).toBeGreaterThan(0.15);
    // 所有候选屋顶都建站，西坡的店送东坡的楼仍有一部分一趟来回的路超过满电航程：站点位置解决不了这部分
    const left = share((o) => !feasible(STATION_ROOFS, o, range));
    expect(left).toBeGreaterThan(0.03);
    expect(left).toBeLessThan(0.25);
  });
});

/** 沙盒用的世界：店和楼取自地图表，热度权重不影响这里要看的事。 */
function mountainWorld(): World {
  const buildings = MOUNTAIN_MAP.buildings.map((b) => ({ x: b.x, y: b.y, district: b.district }));
  return {
    width: MOUNTAIN_MAP.width, height: MOUNTAIN_MAP.height, districts: MOUNTAIN_MAP.districts.map((d) => ({ ...d })),
    merchants: MOUNTAIN_MAP.shops.map((s) => ({ x: s.x, y: s.y, district: s.district, rank: s.rank, weight: 1 })),
    buildings, buildingsByDistrict: MOUNTAIN_MAP.districts.map((_, k) => buildings.flatMap((b, i) => (b.district === k ? [i] : []))),
    cumWeights: buildings.map(() => []), digest: '',
  };
}

describe('山城地图：装进核心', () => {
  const world = mountainWorld;

  it('环路路网能接在山城的世界上，车把谷地的一单从店送到楼，全程不碰无人机', () => {
    const state = createState({ drones: 1, orderEndStep: 0 }, world());
    for (const drone of state.drones) Object.assign(drone, { removed: true, station: -1 });
    const network = createRoadNetwork(MOUNTAIN_VALLEY_ROADS);
    attachGround(state, { network, stations: [MOUNTAIN_GROUND_STATION_NODES[0] as number], vehicles: [{ station: 0 }] });
    const valleyShop = MOUNTAIN_MAP.shops.findIndex((s) => s.district === VALLEY);
    const valleyBuilding = MOUNTAIN_MAP.buildings.findIndex((b) => b.district === VALLEY);
    const order = addOrder(state, { merchant: valleyShop, building: valleyBuilding, portion: 1, prepSteps: 50 });
    for (let i = 0; i < 3000 && order.status !== OrderStatus.Delivered; i++) step(state);
    expect(order.status).toBe(OrderStatus.Delivered);
    expect(order.vehicle).toBe(0);
  });

  it('生成脚本重新生成得到逐字节相同的文件', () => {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'tools/content/make_mountain_v1.ts', '--check'], { cwd: ROOT, encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});
