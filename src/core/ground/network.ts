// 路网：节点、路段、最短路。路网是题面数据，由关卡定义给出，核心不内置哪一张图的路网。
// 节点有坐标，并标出挨着它的店（车在这里取餐）和楼（车在这里送达，楼下收货点或楼门口）。
// 路段连着两个节点，长度按两端的坐标算，并写明允许通行的方式。路网创建之后不再改变，可以被多个状态共用。
import { dist } from '../world.ts';

/** 通行方式：地面配送车走 vehicle，行人走 foot。 */
export type RoadMode = 'vehicle' | 'foot';

export const ROAD_MODES: readonly RoadMode[] = ['vehicle', 'foot'];

export interface RoadNode {
  readonly x: number;
  readonly y: number;
  /** 挨着这个节点的店（世界里 merchants 的下标）。车在这里取餐。 */
  readonly shops: readonly number[];
  /** 挨着这个节点的楼（世界里 buildings 的下标）。车在这里送达。 */
  readonly buildings: readonly number[];
}

export interface RoadEdge {
  /** 两端的节点编号，a 小于 b。 */
  readonly a: number;
  readonly b: number;
  /** 允许通行的方式，按 ROAD_MODES 的顺序，不重复，至少一种。 */
  readonly modes: readonly RoadMode[];
}

export interface RoadNetwork {
  /** 节点的编号就是它在数组里的下标。 */
  readonly nodes: readonly RoadNode[];
  readonly edges: readonly RoadEdge[];
}

export interface RoadNodeSpec {
  x: number;
  y: number;
  shops?: readonly number[];
  buildings?: readonly number[];
}

export interface RoadEdgeSpec {
  a: number;
  b: number;
  /** 缺省为只有地面车能走。 */
  modes?: readonly RoadMode[];
}

export interface RoadNetworkSpec {
  nodes: readonly RoadNodeSpec[];
  edges: readonly RoadEdgeSpec[];
}

function isIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** 一个节点上标的店或楼：非负整数，不重复，按从小到大排。 */
function attached(kind: string, node: number, list: readonly number[] | undefined): number[] {
  const out: number[] = [];
  for (const id of list ?? []) {
    if (!isIndex(id)) throw new RangeError(`road node ${node} lists an invalid ${kind} ${String(id)}`);
    if (out.includes(id)) throw new RangeError(`road node ${node} lists ${kind} ${id} twice`);
    out.push(id);
  }
  return out.sort((p, q) => p - q);
}

/**
 * 按题面数据建路网，检查数据并整理成固定的写法：
 * 节点坐标是有限的数；路段的两端是不同的节点、坐标不重合、两个节点之间至多一段；
 * 每家店和每栋楼最多挨着一个节点；通行方式至少一种。返回的路网整个冻结，可以放心共用。
 */
export function createRoadNetwork(spec: RoadNetworkSpec): RoadNetwork {
  if (spec.nodes.length === 0) throw new RangeError('a road network needs at least one node');
  const shopAt = new Map<number, number>();
  const buildingAt = new Map<number, number>();
  const nodes: RoadNode[] = spec.nodes.map((node, id) => {
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) throw new RangeError(`road node ${id} has an invalid position`);
    const shops = attached('shop', id, node.shops);
    const buildings = attached('building', id, node.buildings);
    for (const shop of shops) {
      if (shopAt.has(shop)) throw new RangeError(`shop ${shop} is attached to road nodes ${shopAt.get(shop)} and ${id}`);
      shopAt.set(shop, id);
    }
    for (const building of buildings) {
      if (buildingAt.has(building)) throw new RangeError(`building ${building} is attached to road nodes ${buildingAt.get(building)} and ${id}`);
      buildingAt.set(building, id);
    }
    return Object.freeze({ x: node.x, y: node.y, shops: Object.freeze(shops), buildings: Object.freeze(buildings) });
  });
  const seen = new Set<number>();
  const edges: RoadEdge[] = spec.edges.map((edge, id) => {
    const { a, b } = edge;
    if (!isIndex(a) || !isIndex(b) || a >= nodes.length || b >= nodes.length) throw new RangeError(`road edge ${id} refers to a missing node`);
    if (a === b) throw new RangeError(`road edge ${id} connects node ${a} to itself`);
    const low = Math.min(a, b);
    const high = Math.max(a, b);
    const key = low * nodes.length + high;
    if (seen.has(key)) throw new RangeError(`road edge ${id} repeats the road between nodes ${low} and ${high}`);
    seen.add(key);
    const from = nodes[low] as RoadNode;
    const to = nodes[high] as RoadNode;
    if (from.x === to.x && from.y === to.y) throw new RangeError(`road edge ${id} joins two nodes at the same position`);
    const given: readonly RoadMode[] = edge.modes ?? ['vehicle'];
    for (const mode of given) if (!ROAD_MODES.includes(mode)) throw new RangeError(`road edge ${id} has an unknown mode ${String(mode)}`);
    const modes = ROAD_MODES.filter((mode) => given.includes(mode));
    if (modes.length === 0) throw new RangeError(`road edge ${id} allows no way of travelling`);
    return Object.freeze({ a: low, b: high, modes: Object.freeze(modes) });
  });
  return Object.freeze({ nodes: Object.freeze(nodes), edges: Object.freeze(edges) });
}

// ---- 派生的查找表 ----
// 路网小，查找表在第一次用到时建好，按路网对象缓存。表只由路网的内容算出，不进状态，读档之后按读回来的路网重新建，内容相同。

interface Link {
  readonly to: number;
  readonly length: number;
  readonly modes: readonly RoadMode[];
}

interface RoadIndex {
  /** 每个节点的相邻路段，按对面节点的编号从小到大排。 */
  readonly links: readonly (readonly Link[])[];
  readonly shopNode: ReadonlyMap<number, number>;
  readonly buildingNode: ReadonlyMap<number, number>;
}

const indexes = new WeakMap<RoadNetwork, RoadIndex>();

function indexOf(network: RoadNetwork): RoadIndex {
  const cached = indexes.get(network);
  if (cached !== undefined) return cached;
  const links: Link[][] = network.nodes.map(() => []);
  for (const edge of network.edges) {
    const from = network.nodes[edge.a] as RoadNode;
    const to = network.nodes[edge.b] as RoadNode;
    const length = dist(from.x, from.y, to.x, to.y);
    (links[edge.a] as Link[]).push({ to: edge.b, length, modes: edge.modes });
    (links[edge.b] as Link[]).push({ to: edge.a, length, modes: edge.modes });
  }
  for (const list of links) list.sort((p, q) => p.to - q.to);
  const shopNode = new Map<number, number>();
  const buildingNode = new Map<number, number>();
  network.nodes.forEach((node, id) => {
    for (const shop of node.shops) shopNode.set(shop, id);
    for (const building of node.buildings) buildingNode.set(building, id);
  });
  const index: RoadIndex = { links, shopNode, buildingNode };
  indexes.set(network, index);
  return index;
}

/** 挨着这家店的节点，没有为 -1。 */
export function nodeOfShop(network: RoadNetwork, shop: number): number {
  return indexOf(network).shopNode.get(shop) ?? -1;
}

/** 挨着这栋楼的节点，没有为 -1。 */
export function nodeOfBuilding(network: RoadNetwork, building: number): number {
  return indexOf(network).buildingNode.get(building) ?? -1;
}

/** 两个相邻节点之间的路段长度（按坐标算）。不相邻时为 Infinity。 */
export function edgeLength(network: RoadNetwork, a: number, b: number): number {
  for (const link of indexOf(network).links[a] ?? []) if (link.to === b) return link.length;
  return Infinity;
}

/** 一串相连的节点走下来的总长度。不相邻的两个节点之间按不通处理，返回 Infinity。 */
export function pathLength(network: RoadNetwork, nodes: readonly number[]): number {
  let total = 0;
  for (let i = 1; i < nodes.length; i++) total += edgeLength(network, nodes[i - 1] as number, nodes[i] as number);
  return total;
}

export interface RoadPath {
  /** 从起点到终点依次经过的节点，含两端。起点就是终点时只有一个节点。 */
  readonly nodes: number[];
  readonly length: number;
}

// 最短路的结果按路网对象缓存：路网创建之后不再改变，同一对节点同一种通行方式的最短路永远相同，
// 地面车派单对每张订单、每辆车、每个插入位置都要问距离，不缓存时是派单耗时的大头。表按路网的内容算出，不进状态，读档和复制状态之后按新的路网对象重新建。
const pathCaches = new WeakMap<RoadNetwork, Map<number, RoadPath | null>>();

/** 最短路的算法本身（Dijkstra）。 */
function computeShortestPath(network: RoadNetwork, from: number, to: number, mode: RoadMode): RoadPath | null {
  const n = network.nodes.length;
  const { links } = indexOf(network);
  const best = new Array<number>(n).fill(Infinity);
  const previous = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  best[from] = 0;
  for (let round = 0; round < n; round++) {
    let u = -1;
    for (let i = 0; i < n; i++) {
      if (!done[i] && best[i] !== Infinity && (u < 0 || (best[i] as number) < (best[u] as number))) u = i;
    }
    if (u < 0) break;
    if (u === to) break;
    done[u] = true;
    for (const link of links[u] as readonly Link[]) {
      if (done[link.to] || !link.modes.includes(mode)) continue;
      const through = (best[u] as number) + link.length;
      if (through < (best[link.to] as number)) {
        best[link.to] = through;
        previous[link.to] = u;
      }
    }
  }
  if (best[to] === Infinity) return null;
  const nodes: number[] = [];
  for (let at = to; at >= 0; at = previous[at] as number) nodes.push(at);
  nodes.reverse();
  return { nodes, length: best[to] as number };
}

/** 缓存里的最短路，不复制，调用方不得修改。节点编号不合法时为 null。 */
function cachedShortestPath(network: RoadNetwork, from: number, to: number, mode: RoadMode): RoadPath | null {
  const n = network.nodes.length;
  if (!isIndex(from) || !isIndex(to) || from >= n || to >= n) return null;
  const modeIndex = ROAD_MODES.indexOf(mode);
  if (modeIndex < 0) return computeShortestPath(network, from, to, mode);
  let cache = pathCaches.get(network);
  if (cache === undefined) {
    cache = new Map();
    pathCaches.set(network, cache);
  }
  const key = (from * n + to) * ROAD_MODES.length + modeIndex;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const path = computeShortestPath(network, from, to, mode);
  cache.set(key, path);
  return path;
}

/**
 * 最短路（Dijkstra），只走允许这种通行方式的路段。没有路返回 null。
 * 每次从还没定下的节点里取距离最小的，距离相同取编号小的。一个节点的距离只有变得严格更短才改写前驱，
 * 所以等长的路取先找到的那一条，同一张路网上的结果是固定的。返回的节点表是新数组，可以随意修改。
 */
export function shortestPath(network: RoadNetwork, from: number, to: number, mode: RoadMode = 'vehicle'): RoadPath | null {
  const path = cachedShortestPath(network, from, to, mode);
  return path === null ? null : { nodes: path.nodes.slice(), length: path.length };
}

/** 最短路的长度。没有路为 Infinity。 */
export function roadDistance(network: RoadNetwork, from: number, to: number, mode: RoadMode = 'vehicle'): number {
  return cachedShortestPath(network, from, to, mode)?.length ?? Infinity;
}
