// 地面配送的状态类型。状态是可以直接 JSON 序列化的普通对象：没有类实例、函数、Infinity、NaN 和 undefined。
import type { RouteStop } from '../types.ts';
import type { RoadNetwork } from './network.ts';

/**
 * 派单方式。有车时，每张订单在无人机和车之间选一个承运：
 * eta：按预计送达的时刻选先到的，时刻相同给无人机。
 * reserveDuringRestriction：限飞期间（start 起，end 前），车只接无人机送不进去的单，也就是取餐点或送达点在限飞区里的单，
 * 其余的单都交给无人机，即使车更快。限飞之前和解除之后按 eta 选。
 */
export type GroundDispatchMode = 'eta' | 'reserveDuringRestriction';

/** 地面站：车在这里待命，送完回到这里。 */
export interface GroundStation {
  /** 站所在的路网节点。 */
  node: number;
}

/** 一辆地面配送车。 */
export interface GroundVehicle {
  id: number;
  /** 归属的地面站（GroundState.stations 的下标）。 */
  home: number;
  /** 最多装几份。 */
  capacity: number;
  state: number; // VehicleState
  /**
   * 在路网上的位置：车最近离开的节点是 at，正沿着 at 到 path[0] 这一段走，已经走了 offset。
   * path 是接下来要经过的节点，最后一个是这一趟行程的终点；path 为空时车停在节点 at 上，offset 为 0。
   * 车在节点上时 offset 为 0，path 里可以还有后面的节点。
   */
  at: number;
  offset: number;
  path: number[];
  /** 路线：要取和要送的订单，次序与无人机的路线相同。 */
  route: RouteStop[];
  onboard: number[]; // 车上的订单编号
  load: number; // 车上的份量
  tEnd: number; // 取餐、送达动作的结束步
}

export interface GroundState {
  /** 路网，创建之后不再改变。 */
  network: RoadNetwork;
  mode: GroundDispatchMode;
  stations: GroundStation[];
  vehicles: GroundVehicle[];
}

/** 说明一张订单当前为什么这样处理：地面配送、等待解禁、绕飞中。 */
export type OrderReason = 'ground' | 'waitingForLift' | 'detour';
