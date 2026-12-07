// 地面配送在地图上画什么：车能走的路段，地面站和只有车送得进去的收货点的小标记，每辆车这一帧的位置、朝向和车顶的货箱。
// 纯函数，只读状态，不碰画布和 Pixi，输出只由状态和参数决定，所以测试可以直接调用。渲染器（map-renderer.ts）按它给的数据摆精灵和线。
// 车的位置由核心的 vehiclePoint 给出，来自状态里的 at、offset 和 path，所以读档之后车还在原来的路段和位置。
import { DROP_STEPS, PICK_STEPS, VehicleState, currentRestriction, vehiclePoint } from '../core/index.ts';
import type { GroundVehicle, RoadNetwork, SimState } from '../core/index.ts';
import { headingOf, lerp } from './geometry.ts';
import type { Vec } from './geometry.ts';
import { nearestStationOf, stationPaletteIndex } from './scene.ts';

/** 地面站的小标记离路网节点多远，世界里的距离：在路边，不压在路上。 */
export const STATION_MARK_OFFSET = 12;
/** 车顶最多画几个货箱：车一趟最多装两份。 */
export const MAX_CARGO_BOXES = 2;

/** 一段车能走的路，两端的世界坐标。 */
export interface RoadSegment {
  readonly a: Vec;
  readonly b: Vec;
}

/**
 * 路网和收货点画不画：经营模式里，要等地面站所在的片区（规则里的 district）开通。片区没开通时地图上那一块还是空白，路网不提前画出来。
 * 没有经营状态的挑战和沙盒一直画。原城的建站片区是开局就开通的片区，所以原城的画法不变。
 */
function groundShown(state: SimState): boolean {
  const host = state.ground?.rules?.district;
  const campaign = state.campaign;
  return state.ground !== undefined && (host === undefined || campaign === null || campaign.districts[host]?.open === true);
}

/** 路网里允许地面车走的路段，按路网里的顺序。只有行人能走的路段不画。 */
export function groundRoads(state: SimState): RoadSegment[] {
  const ground = state.ground;
  if (ground === undefined || !groundShown(state)) return [];
  const { nodes, edges } = ground.network;
  const out: RoadSegment[] = [];
  for (const edge of edges) {
    if (!edge.modes.includes('vehicle')) continue;
    const a = nodes[edge.a];
    const b = nodes[edge.b];
    if (a === undefined || b === undefined) continue;
    out.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } });
  }
  return out;
}

/**
 * 节点旁边的路边：离开节点的车行路段指向的方向相加再取反，所以在拐角外侧，在路的尽头时在尽头外面。
 * 几段路共线，方向相加近于零时，取第一段路的一侧。节点上没有车行路段时，放在节点右边。
 */
export function roadsideSpot(network: RoadNetwork, node: number, offset = STATION_MARK_OFFSET): Vec {
  const at = network.nodes[node];
  if (at === undefined) throw new RangeError(`render: no road node ${node}`);
  let sumX = 0;
  let sumY = 0;
  let first: Vec | null = null;
  for (const edge of network.edges) {
    if (!edge.modes.includes('vehicle')) continue;
    const other = edge.a === node ? edge.b : edge.b === node ? edge.a : -1;
    const to = other < 0 ? undefined : network.nodes[other];
    if (to === undefined) continue;
    const length = Math.hypot(to.x - at.x, to.y - at.y);
    if (length === 0) continue;
    const ux = (to.x - at.x) / length;
    const uy = (to.y - at.y) / length;
    sumX += ux;
    sumY += uy;
    first ??= { x: ux, y: uy };
  }
  if (first === null) return { x: at.x + offset, y: at.y };
  const norm = Math.hypot(sumX, sumY);
  if (norm > 0.35) return { x: at.x - (sumX / norm) * offset, y: at.y - (sumY / norm) * offset };
  return { x: at.x - first.y * offset, y: at.y + first.x * offset };
}

/** 一座地面站的小标记：站的编号，所在的路网节点，画在哪里（世界坐标，节点旁边的路边）。 */
export interface GroundStationSpot {
  readonly station: number;
  readonly node: number;
  readonly x: number;
  readonly y: number;
}

/** 没有退回的地面站，按编号从小到大，各自的小标记画在哪里。点选地面站和选中的圈都用它。 */
export function groundStationSpots(state: SimState): GroundStationSpot[] {
  const ground = state.ground;
  if (ground === undefined) return [];
  const out: GroundStationSpot[] = [];
  ground.stations.forEach((station, id) => {
    if (station.removed === true) return;
    const at = roadsideSpot(ground.network, station.node);
    out.push({ station: id, node: station.node, x: at.x, y: at.y });
  });
  return out;
}

/** 各地面站的小标记画在哪里：站所在的节点旁边的路边，世界坐标。 */
export function groundStationMarks(state: SimState): Vec[] {
  return groundStationSpots(state).map(({ x, y }) => ({ x, y }));
}

/**
 * 只有车送得进去的收货点：路网上挨着节点、并且落在限飞区里的楼。位置读状态里的世界，不读地图表：
 * 关卡可以在自己的世界里挪动一栋楼，让它落进限飞区。没有限飞区或者没有路网时没有。
 */
export function groundDropMarks(state: SimState): Vec[] {
  const ground = state.ground;
  const area = currentRestriction(state);
  if (ground === undefined || area === undefined || !groundShown(state)) return [];
  const out: Vec[] = [];
  for (const node of ground.network.nodes) {
    for (const id of node.buildings) {
      const building = state.world.buildings[id];
      if (building === undefined) continue;
      if (building.x >= area.x0 && building.x <= area.x1 && building.y >= area.y0 && building.y <= area.y1) out.push({ x: building.x, y: building.y });
    }
  }
  return out;
}

/** 每辆车现在所处的点，世界坐标，按车的编号。画面插值用它记下上一步结束时的位置。 */
export function vehiclePositions(state: SimState): Vec[] {
  const ground = state.ground;
  return ground === undefined ? [] : ground.vehicles.map((vehicle) => vehiclePoint(ground.network, vehicle));
}

/** 一辆车这一帧的画法。 */
export interface VehicleFrame {
  readonly id: number;
  /** 世界坐标，已经在上一步和这一步之间插过值。 */
  readonly x: number;
  readonly y: number;
  /** 车头的朝向，0 朝上，顺时针为正，世界里的朝向。 */
  readonly heading: number;
  /** 车顶的货箱数：0 是空车，1 和 2 是车上有几张订单。 */
  readonly cargo: number;
  /** 站点颜色的序号，取离这辆车的地面站最近的站，和这座站的飞机同一种颜色。 */
  readonly color: number;
  /** 车的状态，VehicleState 的值。 */
  readonly state: number;
  /** 取餐或送达动作做到哪里，0 到 1。没有在做动作时为 null。 */
  readonly handover: number | null;
}

/**
 * 车没有前进方向（停着，等出餐，取餐，送达）时的朝向：沿着所在节点上的第一段车行路段，节点上没有路段时朝上。
 */
export function restingHeading(network: RoadNetwork, node: number): number {
  const at = network.nodes[node];
  if (at === undefined) return 0;
  for (const edge of network.edges) {
    if (!edge.modes.includes('vehicle')) continue;
    const other = edge.a === node ? edge.b : edge.b === node ? edge.a : -1;
    const to = other < 0 ? undefined : network.nodes[other];
    if (to !== undefined && (to.x !== at.x || to.y !== at.y)) return headingOf(at.x, at.y, to.x, to.y);
  }
  return 0;
}

function handoverProgress(vehicle: GroundVehicle, nowSteps: number): number | null {
  const duration = vehicle.state === VehicleState.Pick ? PICK_STEPS : vehicle.state === VehicleState.Drop ? DROP_STEPS : 0;
  if (duration === 0) return null;
  return Math.max(0, Math.min(1, 1 - (vehicle.tEnd - nowSteps) / duration));
}

/**
 * 这一帧要画的车。prev 是上一步结束时各车的位置（vehiclePositions），alpha 是画面时刻在上一步和这一步之间的位置，
 * 位置按它在两步之间插值，走得平滑，和飞机的画法一致。没有 prev 时（刚读档，或者刚开始）车画在现在的位置。
 * 朝向取向前进方向上的下一个节点，没有前进方向时沿用 last 里记着的上一次朝向，没有记录就按所在节点的路段定。
 */
export function vehicleFrames(
  state: SimState, prev: ArrayLike<Vec> | undefined, alpha: number, nowSteps: number, last?: ReadonlyMap<number, number>,
): VehicleFrame[] {
  const ground = state.ground;
  if (ground === undefined) return [];
  const { network } = ground;
  return ground.vehicles.filter((vehicle) => vehicle.removed !== true).map((vehicle) => {
    const now = vehiclePoint(network, vehicle);
    const before = prev?.[vehicle.id] ?? now;
    const x = lerp(before.x, now.x, alpha);
    const y = lerp(before.y, now.y, alpha);
    const next = vehicle.path[0] === undefined ? undefined : network.nodes[vehicle.path[0]];
    const heading = next !== undefined && Math.hypot(next.x - x, next.y - y) > 1e-6
      ? headingOf(x, y, next.x, next.y)
      : last?.get(vehicle.id) ?? restingHeading(network, vehicle.at);
    const home = ground.stations[vehicle.home];
    const homeNode = home === undefined ? undefined : network.nodes[home.node];
    const station = homeNode === undefined ? -1 : nearestStationOf(state, homeNode.x, homeNode.y);
    return {
      id: vehicle.id, x, y, heading,
      cargo: Math.min(MAX_CARGO_BOXES, vehicle.onboard.length),
      color: stationPaletteIndex(state, station),
      state: vehicle.state,
      handover: handoverProgress(vehicle, nowSteps),
    };
  });
}
