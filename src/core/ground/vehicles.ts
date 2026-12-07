// 地面配送车：创建、沿路网移动的状态机、接单和退单、预计送达。
// 车的一趟和无人机相同：去店，等出餐，取餐，去送达点，送达，然后回地面站，
// 路线上还有订单时直接去下一个点，不回站。车沿路网走，不受限飞影响。
import { DROP_STEPS, OrderStatus, PICK_STEPS, StopKind } from '../constants.ts';
import { orderById } from '../systems/orders.ts';
import { creditOrder, deliverOrder } from '../systems/settlement.ts';
import type { Order, RouteStop, SimState } from '../types.ts';
import { GROUND_CAPACITY, GROUND_STEP_DIST, VehicleState } from './constants.ts';
import { edgeLength, nodeOfBuilding, nodeOfShop, roadDistance, shortestPath } from './network.ts';
import type { RoadNetwork } from './network.ts';
import type { GroundDispatchMode, GroundRules, GroundState, GroundVehicle } from './types.ts';

// ---- 创建 ----

export interface GroundSpec {
  network: RoadNetwork;
  /** 地面站所在的路网节点，下标就是地面站的编号。 */
  stations: readonly number[];
  /** 车：归属的地面站，以及最多装几份（缺省 GROUND_CAPACITY）。 */
  vehicles: readonly { station: number; capacity?: number }[];
  /** 派单方式，缺省按预计送达的时刻选。 */
  mode?: GroundDispatchMode;
  /** 经营模式里玩家建站和买车的规则，缺省没有：地面站和车都由题面给出。 */
  rules?: GroundRules;
}

const MODES: readonly GroundDispatchMode[] = ['eta', 'reserveDuringRestriction'];

export function isGroundDispatchMode(value: unknown): value is GroundDispatchMode {
  return typeof value === 'string' && (MODES as readonly string[]).includes(value);
}

/** 检查并复制建站和买车的规则：节点在路网上，价格是非负整数，数量上限和载量是正整数。 */
function checkedRules(rules: GroundRules, nodeCount: number): GroundRules {
  const whole = (name: string, value: number, min: number): void => {
    if (!Number.isSafeInteger(value) || value < min) throw new RangeError(`ground rule ${name} must be an integer of at least ${min}`);
  };
  whole('district', rules.district, 0);
  whole('stationPrice', rules.stationPrice, 0);
  whole('maxStations', rules.maxStations, 1);
  whole('vehiclePrice', rules.vehiclePrice, 0);
  whole('vehicleSlots', rules.vehicleSlots, 1);
  whole('vehicleCapacity', rules.vehicleCapacity, 1);
  for (const node of rules.stationNodes) {
    if (!Number.isInteger(node) || node < 0 || node >= nodeCount) throw new RangeError(`ground rule lists a station node ${String(node)} that is not on the road network`);
  }
  if (new Set(rules.stationNodes).size !== rules.stationNodes.length) throw new RangeError('ground rule lists a station node twice');
  return { ...rules, stationNodes: [...rules.stationNodes] };
}

/** 按题面数据建地面配送的状态：车都停在各自的地面站上，空着。 */
export function createGround(spec: GroundSpec): GroundState {
  const { network } = spec;
  const mode = spec.mode ?? 'eta';
  if (!isGroundDispatchMode(mode)) throw new RangeError(`unknown ground dispatch mode ${String(mode)}`);
  spec.stations.forEach((node, id) => {
    if (!Number.isInteger(node) || node < 0 || node >= network.nodes.length) throw new RangeError(`ground station ${id} is not on a road node`);
  });
  const vehicles: GroundVehicle[] = spec.vehicles.map((vehicle, id) => {
    const home = vehicle.station;
    if (!Number.isInteger(home) || home < 0 || home >= spec.stations.length) throw new RangeError(`vehicle ${id} has no ground station ${String(home)}`);
    const capacity = vehicle.capacity ?? GROUND_CAPACITY;
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError(`vehicle ${id} must carry at least one portion`);
    return {
      id,
      home,
      capacity,
      state: VehicleState.Idle,
      at: spec.stations[home] as number,
      offset: 0,
      path: [],
      route: [],
      onboard: [],
      load: 0,
      tEnd: 0,
    };
  });
  return {
    network, mode, stations: spec.stations.map((node) => ({ node })), vehicles,
    ...(spec.rules === undefined ? {} : { rules: checkedRules(spec.rules, network.nodes.length) }),
  };
}

/**
 * 给一个状态加上地面配送。路网里标的店和楼必须是这个状态的世界里有的。
 * 加上之后状态里才有 ground 字段。没有加过的状态不带这个字段，哈希和存档里都没有它。
 * 加过但是一辆车也没有时，状态的行为和没有加过相同，哈希也相同（存档里仍然写出路网和地面站）。
 */
export function attachGround(state: SimState, spec: GroundSpec): GroundState {
  if (state.ground !== undefined) throw new Error('the state already has ground delivery');
  const { nodes } = spec.network;
  for (const node of nodes) {
    for (const shop of node.shops) if (state.world.merchants[shop] === undefined) throw new RangeError(`road network refers to a missing shop ${shop}`);
    for (const building of node.buildings) {
      if (state.world.buildings[building] === undefined) throw new RangeError(`road network refers to a missing building ${building}`);
    }
  }
  const ground = createGround(spec);
  state.ground = ground;
  return ground;
}

/** 换派单方式。 */
export function setGroundDispatchMode(state: SimState, mode: GroundDispatchMode): void {
  if (state.ground === undefined) throw new Error('the state has no ground delivery');
  if (!isGroundDispatchMode(mode)) throw new RangeError(`unknown ground dispatch mode ${String(mode)}`);
  state.ground.mode = mode;
}

// ---- 位置 ----

/** 车现在所处的点：在节点上，或者在某一段路上。路段的两端和已走的距离在 at、path 和 offset 里。 */
export function vehiclePoint(network: RoadNetwork, v: Pick<GroundVehicle, 'at' | 'offset' | 'path'>): { x: number; y: number } {
  const from = network.nodes[v.at];
  if (from === undefined) throw new RangeError(`vehicle is not on a road node ${v.at}`);
  const next = v.path[0];
  if (next === undefined || v.offset === 0) return { x: from.x, y: from.y };
  const to = network.nodes[next];
  if (to === undefined) throw new RangeError(`vehicle is heading for a missing road node ${next}`);
  const length = edgeLength(network, v.at, next);
  return { x: from.x + ((to.x - from.x) * v.offset) / length, y: from.y + ((to.y - from.y) * v.offset) / length };
}

/**
 * 车改道时的出发点：在节点上就是这个节点，在路段中间就是这一段的前方节点，不在路上掉头。
 * lead 是走到出发点还要走的距离。
 */
export function anchorOf(network: RoadNetwork, v: Pick<GroundVehicle, 'at' | 'offset' | 'path'>): { node: number; lead: number } {
  const next = v.path[0];
  if (next === undefined || v.offset === 0) return { node: v.at, lead: 0 };
  return { node: next, lead: edgeLength(network, v.at, next) - v.offset };
}

/** 从车现在的位置走到节点 target 的路：先走完脚下这一段，再沿最短路走。没有路返回 null。 */
function planPath(network: RoadNetwork, v: GroundVehicle, target: number): { path: number[]; length: number } | null {
  const { node, lead } = anchorOf(network, v);
  const route = shortestPath(network, node, target);
  if (route === null) return null;
  const midEdge = v.path.length > 0 && v.offset > 0;
  return { path: midEdge ? route.nodes : route.nodes.slice(1), length: lead + route.length };
}

/** 走一段路要用的步数：每步走 GROUND_STEP_DIST，不满一步按一步算。 */
export function legSteps(length: number): number {
  return Math.ceil(length / GROUND_STEP_DIST);
}

/** 路线上的一个点所在的路网节点：取餐点是挨着店的节点，送达点是挨着楼的节点。没有为 -1。 */
export function stopNode(network: RoadNetwork, order: Pick<Order, 'merchant' | 'building'>, kind: number): number {
  return kind === StopKind.Pickup ? nodeOfShop(network, order.merchant) : nodeOfBuilding(network, order.building);
}

/** 路线开头已经定下的点数：正在等出餐、取餐或送达的那一个，动作做完之前不会改。 */
export function lockedStops(v: Pick<GroundVehicle, 'state'>): number {
  return v.state === VehicleState.Prep || v.state === VehicleState.Pick || v.state === VehicleState.Drop ? 1 : 0;
}

function orderOf(state: SimState, id: number): Order {
  return orderById(state, id) as Order;
}

// ---- 状态机 ----

/** 沿 path 走 budget 的距离，经过节点不停，剩下的距离接着走。走到了终点（path 走空）返回 true。 */
function advance(network: RoadNetwork, v: GroundVehicle, budget: number): boolean {
  let left = budget;
  while (v.path.length > 0) {
    const next = v.path[0] as number;
    const remaining = edgeLength(network, v.at, next) - v.offset;
    if (left < remaining) {
      v.offset += left;
      return false;
    }
    left -= remaining;
    v.at = next;
    v.offset = 0;
    v.path.shift();
  }
  return true;
}

function beginPick(v: GroundVehicle, order: Order, t: number): void {
  v.state = VehicleState.Pick;
  v.tEnd = t + PICK_STEPS;
  order.tPick = t;
  order.status = OrderStatus.Picked;
}

/** 到达当前目标。t 是到达的时刻（本步结束时，即下一步）。 */
function onArrive(state: SimState, v: GroundVehicle, t: number): void {
  const stop = v.route[0];
  if (stop === undefined) {
    v.state = VehicleState.Idle; // 回到地面站
    return;
  }
  const order = orderOf(state, stop.order);
  if (stop.kind === StopKind.Pickup) {
    order.tArrive = t;
    if (t >= order.prepDone) beginPick(v, order, t);
    else v.state = VehicleState.Prep;
  } else {
    v.state = VehicleState.Drop;
    v.tEnd = t + DROP_STEPS;
  }
}

/** 朝路线上的下一个点走。已经在那个点上，就当场到达。 */
function startLeg(state: SimState, ground: GroundState, v: GroundVehicle, now: number): void {
  const stop = v.route[0] as RouteStop;
  const target = stopNode(ground.network, orderOf(state, stop.order), stop.kind);
  const plan = target < 0 ? null : planPath(ground.network, v, target);
  if (plan === null) throw new Error(`vehicle ${v.id} cannot reach the stop of order ${stop.order}`);
  v.path = plan.path;
  v.state = stop.kind === StopKind.Pickup ? VehicleState.ToShop : VehicleState.ToDoor;
  if (v.path.length === 0) onArrive(state, v, now);
}

/** 手上的任务做完：回地面站。回站的路上可以接新单。 */
function finishMission(state: SimState, ground: GroundState, v: GroundVehicle, now: number): void {
  const home = (ground.stations[v.home] as { node: number }).node;
  const plan = planPath(ground.network, v, home);
  if (plan === null) throw new Error(`vehicle ${v.id} cannot get back to its station`);
  v.path = plan.path;
  v.state = VehicleState.Return;
  if (v.path.length === 0) onArrive(state, v, now);
}

function afterPick(state: SimState, ground: GroundState, v: GroundVehicle, now: number): void {
  const stop = v.route.shift() as RouteStop;
  const order = orderOf(state, stop.order);
  v.onboard.push(order.id);
  v.load += order.units;
  if (v.onboard.length >= 2) {
    for (const id of v.onboard) orderOf(state, id).shared = true; // 车上同时有两张订单：同乘
  }
  startLeg(state, ground, v, now);
}

function afterDrop(state: SimState, ground: GroundState, v: GroundVehicle, now: number): void {
  const stop = v.route.shift() as RouteStop;
  const order = orderOf(state, stop.order);
  v.onboard.splice(v.onboard.indexOf(order.id), 1);
  v.load -= order.units;
  deliverOrder(order, now);
  creditOrder(state, order);
  if (v.route.length > 0) startLeg(state, ground, v, now);
  else finishMission(state, ground, v, now);
}

/** 一辆车推进一步。动作做完后立刻进入下一个状态，同一步内可以连续转换。 */
function tickVehicle(state: SimState, ground: GroundState, v: GroundVehicle): void {
  const now = state.step;
  for (;;) {
    switch (v.state) {
      case VehicleState.Idle:
        return;
      case VehicleState.ToShop:
      case VehicleState.ToDoor:
      case VehicleState.Return:
        if (advance(ground.network, v, GROUND_STEP_DIST)) onArrive(state, v, now + 1);
        return;
      case VehicleState.Prep: {
        const order = orderOf(state, (v.route[0] as RouteStop).order);
        if (now >= order.prepDone) {
          beginPick(v, order, now);
          continue;
        }
        return;
      }
      case VehicleState.Pick:
        if (now >= v.tEnd) {
          afterPick(state, ground, v, now);
          continue;
        }
        return;
      case VehicleState.Drop:
        if (now >= v.tEnd) {
          afterDrop(state, ground, v, now);
          continue;
        }
        return;
      default:
        throw new Error(`unknown vehicle state ${v.state}`);
    }
  }
}

/** 车的阶段：按编号逐辆推进。没有地面配送的状态什么也不做。 */
export function tickVehicles(state: SimState): void {
  const ground = state.ground;
  if (ground === undefined) return;
  for (const v of ground.vehicles) tickVehicle(state, ground, v);
}

// ---- 接单和退单 ----

/**
 * 把一张待派订单交给一辆车。新路线 route 由派单算好，沿用原有的路线点，只加入这张订单的取点和送点。
 * 车空着或在路上时，立刻朝新的第一个点改道；正在等出餐、取餐或送达时，第一个点不变，动作做完之后再出发。
 */
export function assignToVehicle(state: SimState, vehicleId: number, order: Order, route: RouteStop[]): void {
  const ground = state.ground as GroundState;
  const v = ground.vehicles[vehicleId] as GroundVehicle;
  order.units = Math.min(order.portion, v.capacity);
  order.status = OrderStatus.Assigned;
  order.tAssign = state.step;
  order.vehicle = v.id;
  const waiting = state.pending.indexOf(order.id);
  if (waiting >= 0) state.pending.splice(waiting, 1);
  v.route = route;
  if (lockedStops(v) === 0) startLeg(state, ground, v, state.step);
}

/**
 * 订单在取走之前被取消：把它的取点和送点从车的路线上拿掉。
 * 没有别的任务时，正在去店里或等出餐的车回站；第一个点换了，朝新的第一个点改道。
 */
export function dropFromVehicle(state: SimState, order: Order, now: number): void {
  const ground = state.ground;
  const v = order.vehicle === undefined ? undefined : ground?.vehicles[order.vehicle];
  if (ground === undefined || v === undefined) return;
  const first = v.route[0];
  v.route = v.route.filter((stop) => stop.order !== order.id);
  const moving = v.state === VehicleState.ToShop || v.state === VehicleState.ToDoor || v.state === VehicleState.Prep;
  if (v.route.length === 0) {
    if (moving) finishMission(state, ground, v, now);
  } else if (v.route[0] !== first && moving) {
    startLeg(state, ground, v, now);
  }
}

// ---- 预计送达 ----

export interface VehicleForecast {
  /** 路线上每张订单的预计送达步。 */
  readonly deliveries: ReadonlyMap<number, number>;
  /** 路线上最后一次送达的步，路线是空的时为现在。 */
  readonly finish: number;
  /** 回到地面站的步。 */
  readonly back: number;
}

/**
 * 车沿路线 route 走完，每张订单什么时候送到、什么时候回站。route 可以是派单试算出来的路线，不要求是车手上的路线，
 * 车的位置和状态取现在的。用的是和实际移动同一套步数：每段路 legSteps 步，等出餐、取餐和送达的步数相同。
 * 路线上有点不在路网上、走不到，车装不下，或者送完回不了站，就是 null。
 */
export function predictVehicleRoute(state: SimState, v: GroundVehicle, route: readonly RouteStop[], now: number): VehicleForecast | null {
  const ground = state.ground as GroundState;
  const { network } = ground;
  const locked = route.length > 0 ? lockedStops(v) : 0;
  let t = now;
  let { node, lead } = anchorOf(network, v);
  if (locked > 0) {
    node = v.at;
    lead = 0;
    if (v.state === VehicleState.Prep) t = Math.max(now, orderOf(state, (route[0] as RouteStop).order).prepDone) + PICK_STEPS;
    else t = Math.max(now, v.tEnd);
  }
  let load = v.load;
  const deliveries = new Map<number, number>();
  for (let i = 0; i < route.length; i++) {
    const stop = route[i] as RouteStop;
    const order = orderById(state, stop.order);
    if (order === undefined) return null;
    const taking = stop.kind === StopKind.Pickup;
    if (i >= locked) {
      const target = stopNode(network, order, stop.kind);
      if (target < 0) return null;
      const length = roadDistance(network, node, target);
      if (length === Infinity) return null;
      t += legSteps(lead + length);
      node = target;
      lead = 0;
      t = taking ? Math.max(t, order.prepDone) + PICK_STEPS : t + DROP_STEPS;
    }
    const units = Math.min(order.portion, v.capacity);
    load += taking ? units : -units;
    if (load > v.capacity) return null;
    if (!taking) deliveries.set(order.id, t);
  }
  const home = (ground.stations[v.home] as { node: number }).node;
  const way = roadDistance(network, node, home);
  if (way === Infinity) return null;
  return { deliveries, finish: t, back: t + legSteps(lead + way) };
}
