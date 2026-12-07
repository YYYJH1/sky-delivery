// 地面配送的状态类型。状态是可以直接 JSON 序列化的普通对象：没有类实例、函数、Infinity、NaN 和 undefined。
import type { Purchase, RouteStop } from '../types.ts';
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
  /** 经营模式里玩家建的站：建站的那一天和实付的钱，当天可以原价退回。开局自带的站和短关里的站没有这一项。 */
  built?: Purchase;
  /** 已退回：编号不回收，不放车，不参与派单。 */
  removed?: true;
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
  /** 经营模式里玩家买的车：买的那一天和实付的钱，当天可以原价退回。短关里的车没有这一项。 */
  bought?: Purchase;
  /** 已退回：编号不回收，不参与派单，不画出来。 */
  removed?: true;
}

/**
 * 经营模式里玩家建地面站和买车的规则，由城市的内容表给出，创建时放进状态。短关里的地面配送没有这一项，玩家不能建站和买车。
 */
export interface GroundRules {
  /** 地面站所在的片区：这个片区没有开通时不能建站。 */
  district: number;
  /** 地面站可以建在哪些路口（路网节点的编号）。 */
  stationNodes: readonly number[];
  /** 建一座地面站的价格。 */
  stationPrice: number;
  /** 最多几座地面站。 */
  maxStations: number;
  /** 买一辆车的价格。 */
  vehiclePrice: number;
  /** 每座地面站最多放几辆车。 */
  vehicleSlots: number;
  /** 一辆车最多装几份。 */
  vehicleCapacity: number;
}

export interface GroundState {
  /** 路网，创建之后不再改变。 */
  network: RoadNetwork;
  mode: GroundDispatchMode;
  stations: GroundStation[];
  vehicles: GroundVehicle[];
  /** 玩家建站和买车的规则。没有这一项的状态里，地面站和车都由关卡定义给出，玩家不能增减。 */
  rules?: GroundRules;
}

/** 说明一张订单当前为什么这样处理：地面配送、等待解禁、绕飞中。 */
export type OrderReason = 'ground' | 'waitingForLift' | 'detour';
