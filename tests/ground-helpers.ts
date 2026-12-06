// 地面配送测试共用的小工具：一张长方形的环路、摆好店和楼的沙盒状态。
import { addOrder, attachGround, createRoadNetwork, createState, step } from '../src/core/index.ts';
import type { ConfigOverrides, FlightRestriction, GroundDispatchMode, Order, RoadNetwork, SimState } from '../src/core/index.ts';

/**
 * 长方形环路，长 330、宽 220，四段路的长度都是车每步走 5.5 的整数倍（60 步和 40 步），时间线好算：
 * 0 号节点（0, 0）是地面站，1 号节点（330, 0）挨着店 0，2 号节点（330, 220）挨着楼 0，3 号节点（0, 220）挨着店 1 和楼 1。
 * 从 2 号节点回 0 号节点有两条等长的路，最短路取经过 1 号节点的那一条。
 */
export const RECT: RoadNetwork = createRoadNetwork({
  nodes: [
    { x: 0, y: 0 },
    { x: 330, y: 0, shops: [0] },
    { x: 330, y: 220, buildings: [0] },
    { x: 0, y: 220, shops: [1], buildings: [1] },
  ],
  edges: [{ a: 0, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 3 }, { a: 3, b: 0 }],
});

export interface Setup {
  /** 无人机：removed 退回（只有车能接单），near 停在地面站旁，far 停在远处（能接，但飞过来很慢）。缺省 removed。 */
  drone?: 'removed' | 'near' | 'far';
  vehicles?: number;
  mode?: GroundDispatchMode;
  restriction?: FlightRestriction;
  /** 合单策略，缺省 any。 */
  pool?: 'single' | 'same' | 'any';
  network?: RoadNetwork;
  /** 车的载量，缺省 2。 */
  capacity?: number;
  config?: ConfigOverrides;
}

/** 沙盒状态：店 0 在 (330, 0)，店 1 在 (0, 220)，楼 0 在 (330, 220)，楼 1 在 (0, 220)，不产生订单，订单由测试自己放。 */
export function groundState(setup: Setup = {}): SimState {
  const { drone = 'removed', vehicles = 1, mode = 'eta', restriction, pool = 'any', network = RECT, capacity } = setup;
  const state = createState({
    drones: 1, orderEndStep: 0, keepHistory: true, capacity: 2, rules: { select: 'fifo', zone: 'global', pool },
    ...(restriction === undefined ? {} : { flightRestriction: restriction }), ...setup.config,
  });
  Object.assign(state.world.merchants[0]!, { x: 330, y: 0 });
  Object.assign(state.world.merchants[1]!, { x: 0, y: 220 });
  Object.assign(state.world.buildings[0]!, { x: 330, y: 220 });
  Object.assign(state.world.buildings[1]!, { x: 0, y: 220 });
  const home = drone === 'far' ? { x: 1500, y: 1500 } : { x: 0, y: 0 };
  Object.assign(state.stations[0]!, home);
  Object.assign(state.drones[0]!, home);
  if (drone === 'removed') state.drones[0]!.removed = true;
  attachGround(state, {
    network,
    stations: [0],
    vehicles: Array.from({ length: vehicles }, () => ({ station: 0, ...(capacity === undefined ? {} : { capacity }) })),
    mode,
  });
  return state;
}

export interface OrderSpec {
  merchant?: number;
  building?: number;
  portion?: number;
  /** 出餐用多少步，缺省 0（下单就出好了）。 */
  prep?: number;
}

export function orderOn(state: SimState, spec: OrderSpec = {}): Order {
  return addOrder(state, { merchant: spec.merchant ?? 0, building: spec.building ?? 0, portion: spec.portion ?? 1, prepSteps: spec.prep ?? 0 });
}

export function run(state: SimState, steps: number): void {
  for (let i = 0; i < steps; i++) step(state);
}

/** 推进到第 target 步（状态里的 step 等于 target）。 */
export function runTo(state: SimState, target: number): void {
  while (state.step < target) step(state);
}
