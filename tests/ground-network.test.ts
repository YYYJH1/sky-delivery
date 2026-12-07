import { describe, expect, it } from 'vitest';
import {
  GROUND_CAPACITY, GROUND_SPEED_RATIO, GROUND_STEP_DIST, STEP_DIST, createRng, createRoadNetwork, edgeLength, nextInt, nextRange, nodeOfBuilding,
  nodeOfShop, pathLength, roadDistance, shortestPath,
} from '../src/core/index.ts';
import type { RoadEdgeSpec, RoadNetwork, RoadNetworkSpec } from '../src/core/index.ts';
import { RECT } from './ground-helpers.ts';

describe('路网：建立和检查', () => {
  it('节点编号是下标，路段两端从小到大排，通行方式按固定顺序，店和楼从小到大排', () => {
    const network = createRoadNetwork({
      nodes: [{ x: 0, y: 0 }, { x: 30, y: 40, shops: [5, 2], buildings: [9, 1] }, { x: 60, y: 0 }],
      edges: [{ a: 1, b: 0, modes: ['foot', 'vehicle'] }, { a: 2, b: 1 }],
    });
    expect(network.nodes[1]).toEqual({ x: 30, y: 40, shops: [2, 5], buildings: [1, 9] });
    expect(network.edges).toEqual([{ a: 0, b: 1, modes: ['vehicle', 'foot'] }, { a: 1, b: 2, modes: ['vehicle'] }]);
  });

  it('长度按两端的坐标算，两个方向相同，不相邻为 Infinity', () => {
    expect(edgeLength(RECT, 0, 1)).toBe(330);
    expect(edgeLength(RECT, 1, 0)).toBe(330);
    expect(edgeLength(RECT, 1, 2)).toBe(220);
    expect(edgeLength(RECT, 0, 2)).toBe(Infinity);
    const slanted = createRoadNetwork({ nodes: [{ x: 0, y: 0 }, { x: 30, y: 40 }], edges: [{ a: 0, b: 1 }] });
    expect(edgeLength(slanted, 0, 1)).toBe(50);
    expect(pathLength(slanted, [0, 1, 0])).toBe(100);
    expect(pathLength(RECT, [0, 2])).toBe(Infinity);
  });

  it('找得到挨着店和楼的节点，没有挨着的为 -1', () => {
    expect(nodeOfShop(RECT, 0)).toBe(1);
    expect(nodeOfShop(RECT, 1)).toBe(3);
    expect(nodeOfShop(RECT, 2)).toBe(-1);
    expect(nodeOfBuilding(RECT, 0)).toBe(2);
    expect(nodeOfBuilding(RECT, 1)).toBe(3);
    expect(nodeOfBuilding(RECT, 7)).toBe(-1);
  });

  it('建好的路网整个冻结，可以被多个状态共用', () => {
    expect(Object.isFrozen(RECT)).toBe(true);
    expect(Object.isFrozen(RECT.nodes)).toBe(true);
    expect(Object.isFrozen(RECT.nodes[1])).toBe(true);
    expect(Object.isFrozen(RECT.nodes[1]?.shops)).toBe(true);
    expect(Object.isFrozen(RECT.edges[0])).toBe(true);
    expect(() => {
      (RECT.nodes[0] as { x: number }).x = 1;
    }).toThrow(TypeError);
  });

  const nodes = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];

  it.each<[string, RoadNetworkSpec]>([
    ['没有节点', { nodes: [], edges: [] }],
    ['节点的坐标不是有限的数', { nodes: [{ x: Number.NaN, y: 0 }], edges: [] }],
    ['路段连着不存在的节点', { nodes, edges: [{ a: 0, b: 3 }] }],
    ['路段两端是同一个节点', { nodes, edges: [{ a: 1, b: 1 }] }],
    ['两个节点之间有两段路', { nodes, edges: [{ a: 0, b: 1 }, { a: 1, b: 0 }] }],
    ['路段两端的坐标重合', { nodes: [{ x: 0, y: 0 }, { x: 0, y: 0 }], edges: [{ a: 0, b: 1 }] }],
    ['路段没有写通行方式', { nodes, edges: [{ a: 0, b: 1, modes: [] }] }],
    ['通行方式不认识', { nodes, edges: [{ a: 0, b: 1, modes: ['boat' as never] }] }],
    ['同一家店挨着两个节点', { nodes: [{ x: 0, y: 0, shops: [3] }, { x: 10, y: 0, shops: [3] }], edges: [] }],
    ['同一栋楼挨着两个节点', { nodes: [{ x: 0, y: 0, buildings: [3] }, { x: 10, y: 0, buildings: [3] }], edges: [] }],
    ['一个节点把同一家店写了两次', { nodes: [{ x: 0, y: 0, shops: [3, 3] }], edges: [] }],
    ['店的编号不是非负整数', { nodes: [{ x: 0, y: 0, shops: [-1] }], edges: [] }],
  ])('数据不对就拒绝：%s', (_name, spec) => {
    expect(() => createRoadNetwork(spec)).toThrow(RangeError);
  });
});

describe('路网：最短路', () => {
  /** 一个方格：0 到 3 在上面一排，4 到 7 在下面一排，7 号节点稍稍偏下，所以 0 到 7 走下面一排更短，不会和上面一排等长。 */
  const grid: RoadNetwork = createRoadNetwork({
    nodes: [0, 1, 2, 3].map((i) => ({ x: i * 100, y: 0 })).concat([0, 1, 2].map((i) => ({ x: i * 100, y: 60 })), [{ x: 300, y: 80 }]),
    edges: [
      { a: 0, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 3 },
      { a: 4, b: 5 }, { a: 5, b: 6 }, { a: 6, b: 7 },
      { a: 0, b: 4 }, { a: 1, b: 5 }, { a: 2, b: 6 }, { a: 3, b: 7 },
    ],
  });

  it('起点就是终点：只有这个节点，长度为 0', () => {
    expect(shortestPath(RECT, 2, 2)).toEqual({ nodes: [2], length: 0 });
  });

  it('沿路走，长度是各段之和', () => {
    const path = shortestPath(grid, 0, 7);
    const expected = 60 + 100 + 100 + Math.sqrt(100 * 100 + 20 * 20);
    expect(path?.nodes).toEqual([0, 4, 5, 6, 7]);
    expect(path?.length).toBe(expected);
    expect(path !== null && pathLength(grid, path.nodes)).toBe(expected);
    expect(roadDistance(grid, 0, 7)).toBe(expected);
  });

  it('两个方向的长度相同，不存在的节点没有路', () => {
    expect(roadDistance(grid, 7, 0)).toBe(roadDistance(grid, 0, 7));
    expect(shortestPath(grid, 0, 99)).toBeNull();
    expect(shortestPath(grid, -1, 0)).toBeNull();
    expect(roadDistance(grid, 0, 99)).toBe(Infinity);
  });

  it('两条路等长时取先找到的那一条，同一张路网上结果固定', () => {
    // 从 2 号节点回 0 号节点：经 1 号节点和经 3 号节点都是 550，取经过编号小的 1 号节点的那条
    expect(shortestPath(RECT, 2, 0)?.nodes).toEqual([2, 1, 0]);
    expect(shortestPath(RECT, 0, 2)?.nodes).toEqual([0, 3, 2]);
    for (let i = 0; i < 3; i++) expect(shortestPath(RECT, 2, 0)?.nodes).toEqual([2, 1, 0]);
  });

  it('只走允许这种通行方式的路段', () => {
    const bridge = createRoadNetwork({
      nodes: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }, { x: 100, y: 300 }],
      edges: [{ a: 0, b: 1, modes: ['vehicle', 'foot'] }, { a: 1, b: 2, modes: ['foot'] }, { a: 0, b: 3 }, { a: 3, b: 2 }],
    });
    expect(shortestPath(bridge, 0, 2, 'foot')?.nodes).toEqual([0, 1, 2]);
    expect(shortestPath(bridge, 0, 2, 'vehicle')?.nodes).toEqual([0, 3, 2]);
    expect(shortestPath(bridge, 0, 2)?.length).toBeGreaterThan(600);
    const footOnly = createRoadNetwork({ nodes: [{ x: 0, y: 0 }, { x: 5, y: 0 }], edges: [{ a: 0, b: 1, modes: ['foot'] }] });
    expect(shortestPath(footOnly, 0, 1)).toBeNull();
    expect(shortestPath(footOnly, 0, 1, 'foot')?.length).toBe(5);
  });

  it('不连通的两个节点没有路', () => {
    const split = createRoadNetwork({ nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 5, y: 5 }], edges: [{ a: 0, b: 1 }] });
    expect(shortestPath(split, 0, 2)).toBeNull();
  });

  /** 枚举全部简单路，取最短的长度，给 Dijkstra 当参照。 */
  function bruteForce(network: RoadNetwork, from: number, to: number): number {
    let best = Infinity;
    const seen = new Set<number>([from]);
    const walk = (at: number, length: number): void => {
      if (length >= best) return;
      if (at === to) {
        best = length;
        return;
      }
      for (let next = 0; next < network.nodes.length; next++) {
        const step = edgeLength(network, at, next);
        if (seen.has(next) || step === Infinity) continue;
        seen.add(next);
        walk(next, length + step);
        seen.delete(next);
      }
    };
    walk(from, 0);
    return best;
  }

  it('随机的小路网上，最短路和枚举全部路得到的长度相同，路本身连得上', () => {
    const rng = createRng(2026);
    for (let round = 0; round < 40; round++) {
      const n = 4 + nextInt(rng, 5);
      const points = Array.from({ length: n }, () => ({ x: Math.round(nextRange(rng, 0, 500)), y: Math.round(nextRange(rng, 0, 500)) }));
      const used = new Set<string>();
      const specs: RoadEdgeSpec[] = [];
      for (let a = 0; a < n; a++) {
        for (let b = a + 1; b < n; b++) {
          const same = points[a]!.x === points[b]!.x && points[a]!.y === points[b]!.y;
          if (!same && nextInt(rng, 100) < 45 && !used.has(`${a},${b}`)) {
            used.add(`${a},${b}`);
            specs.push({ a, b });
          }
        }
      }
      const network = createRoadNetwork({ nodes: points, edges: specs });
      for (let from = 0; from < n; from++) {
        for (let to = 0; to < n; to++) {
          const expected = bruteForce(network, from, to);
          const path = shortestPath(network, from, to);
          if (expected === Infinity) {
            expect(path).toBeNull();
            continue;
          }
          expect(path).not.toBeNull();
          expect(path!.length).toBeCloseTo(expected, 9);
          expect(path!.nodes[0]).toBe(from);
          expect(path!.nodes.at(-1)).toBe(to);
          expect(pathLength(network, path!.nodes)).toBeCloseTo(path!.length, 9);
        }
      }
    }
  });
});

describe('路网：最短路的缓存', () => {
  const spec: RoadNetworkSpec = {
    nodes: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }, { x: 200, y: 40 }],
    edges: [{ a: 0, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 3 }, { a: 3, b: 0 }, { a: 1, b: 4, modes: ['foot'] }, { a: 2, b: 4 }],
  };

  it('同一对节点问两次，结果相同。换一个内容相同的新路网（没有缓存）结果也相同，所有节点对、两种通行方式都一样', () => {
    const cached = createRoadNetwork(spec);
    const fresh = createRoadNetwork(spec);
    for (const mode of ['vehicle', 'foot'] as const) {
      for (let from = 0; from < 5; from++) {
        for (let to = 0; to < 5; to++) {
          const first = shortestPath(cached, from, to, mode);
          const second = shortestPath(cached, from, to, mode);
          const other = shortestPath(fresh, from, to, mode);
          expect(second).toEqual(first);
          expect(other).toEqual(first);
          expect(roadDistance(cached, from, to, mode)).toBe(first === null ? Infinity : first.length);
          expect(roadDistance(fresh, from, to, mode)).toBe(roadDistance(cached, from, to, mode));
        }
      }
    }
  });

  it('返回的节点表是新数组，改它不影响以后问到的结果', () => {
    const network = createRoadNetwork(spec);
    const path = shortestPath(network, 0, 2)!;
    const copy = [...path.nodes];
    path.nodes.reverse();
    path.nodes.push(99);
    expect(shortestPath(network, 0, 2)!.nodes).toEqual(copy);
  });

  it('车和行人的最短路分开缓存：先问车，再问行人，两者各是各的。不合法的节点编号不进缓存，也不报错', () => {
    const network = createRoadNetwork(spec);
    expect(shortestPath(network, 0, 4, 'vehicle')!.nodes).toEqual([0, 3, 2, 4]); // 经 1 号和经 3 号等长，取先找到的
    expect(shortestPath(network, 0, 4, 'foot')).toBeNull(); // 通往 4 号节点的路段里只有 1 到 4 是行人走的，0 到 1 是车走的
    expect(shortestPath(network, 1, 4, 'foot')!.nodes).toEqual([1, 4]);
    expect(shortestPath(network, 0, 4, 'vehicle')!.nodes).toEqual([0, 3, 2, 4]); // 经 1 号和经 3 号等长，取先找到的
    expect(shortestPath(network, 0, 9)).toBeNull();
    expect(shortestPath(network, -1, 2)).toBeNull();
    expect(shortestPath(network, 0.5, 2)).toBeNull();
    expect(roadDistance(network, 0, 9)).toBe(Infinity);
    expect(shortestPath(network, 0, 2)).not.toBeNull();
  });
});

describe('车速', () => {
  it('每步走的路是无人机每步飞行距离的一半，是 5.5', () => {
    expect(GROUND_SPEED_RATIO).toBe(0.5);
    expect(GROUND_STEP_DIST).toBe(5.5);
    expect(GROUND_STEP_DIST / STEP_DIST).toBe(GROUND_SPEED_RATIO);
    expect(GROUND_CAPACITY).toBe(2);
  });
});
