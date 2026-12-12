// 机型：每架无人机按自己的机型取占几个停机位、飞多快、满电飞多远、一趟装几份。
// 普通无人机没有机型字段，倍数全是 1，每个数都等于不分机型时的数（乘 1 不改变浮点数），所以没有货运无人机的局面与不分机型时逐位相同。
// 城市续航系数（config.rangeFactor）对每架飞机都乘，货运无人机的航程倍数再叠加在上面。
// 派单前固定保留的电量、降落优先线和充电功率按「基础航程」算，也就是基础电池乘城市系数和机型倍数，不含长续航电池：
// 长续航电池只加大电池容量，保留的电量和充电功率不变，充满要多花时间。
import { CARGO_V1 } from '../content/cargo_v1.ts';
import { DroneState, LOW_BATTERY, RANGE, RESERVE_SHARE, STEPS_PER_SECOND } from './constants.ts';
import { fleetFlightSpeed, fleetStepDistance } from './equipment.ts';
import type { Drone, DroneKind, SimState, Station } from './types.ts';

type OfKind = Pick<Drone, 'kind'>;

/**
 * 货运无人机现在能不能买：配置里这座城市开放了货运无人机（config.cargo）。原城和水乡的配置里没有这一项，所以不开放。
 * 山城的配置里有这一项，和 rangeFactor 一起由 makeConfig 按 cityConfigDefaults（cities.ts）写入，rangeFactor 取 content/mountain_v1.ts 的 MOUNTAIN_RANGE_FACTOR。
 * 结局之后原城和水乡要不要开放货运无人机，改这个函数。
 */
export function cargoAvailable(state: SimState): boolean {
  return state.config.cargo === true;
}

/** 这架飞机占几个停机位：停着、等起飞、起飞中、降落中、预约降落都按这个数占。 */
export function bayUnits(d: OfKind): number {
  return d.kind === 'cargo' ? CARGO_V1.bayUnits : 1;
}

function speedFactorOf(d: OfKind): number {
  return d.kind === 'cargo' ? CARGO_V1.speedFactor : 1;
}

function rangeFactorOf(d: OfKind): number {
  return d.kind === 'cargo' ? CARGO_V1.rangeFactor : 1;
}

/**
 * 基础航程：基础电池乘城市续航系数（config.rangeFactor，缺省 1）和机型的航程倍数，不含长续航电池。
 * 原城和水乡没有 rangeFactor，山城的配置里有，见 cargoAvailable。
 */
export function droneBaseRange(state: SimState, d: OfKind): number {
  return RANGE * (state.config.rangeFactor ?? 1) * rangeFactorOf(d);
}

/** 满电航程，也是电池的容量：基础航程乘长续航电池的倍数。 */
export function droneBatteryCapacity(state: SimState, d: OfKind): number {
  return droneBaseRange(state, d) * (state.equipment.batteryFactor ?? 1);
}

/** 派单前固定保留的电量：基础航程的一成。 */
export function droneReserve(state: SimState, d: OfKind): number {
  return RESERVE_SHARE * droneBaseRange(state, d);
}

/** 降落优先线：电量低于它的飞机在起降口的队列里先降落。 */
export function droneLowBatteryLine(state: SimState, d: OfKind): number {
  return LOW_BATTERY * droneBaseRange(state, d);
}

/** 每步充进的电量：从空电充满基础航程的用时是配置里的充电秒数，与城市系数和机型无关。 */
export function droneChargePerStep(state: SimState, d: OfKind): number {
  return droneBaseRange(state, d) / (state.config.chargeTime * STEPS_PER_SECOND);
}

/** 每步飞行距离：全队的飞行速度乘机型的速度倍数。 */
export function droneStepDistance(state: SimState, d: OfKind): number {
  return fleetStepDistance(state) * speedFactorOf(d);
}

/** 飞行速度（单位每秒）：全队的飞行速度乘机型的速度倍数。 */
export function droneFlightSpeed(state: SimState, d: OfKind): number {
  return fleetFlightSpeed(state) * speedFactorOf(d);
}

/** 一趟最多装几份：普通无人机取全队的货箱改装，货运无人机取它和货箱改装里较大的一个。 */
export function droneCapacity(state: SimState, d: OfKind): number {
  return d.kind === 'cargo' ? Math.max(CARGO_V1.capacity, state.capacity) : state.capacity;
}

/** 全队里载量最大的一架的载量，没有货运无人机时就是全队的货箱改装。载量不小于 2 才有可能合单。 */
export function maxDroneCapacity(state: SimState): number {
  if (state.capacity >= CARGO_V1.capacity) return state.capacity;
  for (const d of state.drones) if (!d.removed && d.kind === 'cargo') return CARGO_V1.capacity;
  return state.capacity;
}

/** 全城没有退回的飞机一共占几个停机位。全城的飞机不能占得比停机位总数更多。 */
export function droneBayUnits(state: SimState): number {
  let n = 0;
  for (const d of state.drones) if (!d.removed) n += bayUnits(d);
  return n;
}

/** 一座站自己的机队一共占几个停机位：归属站是这座站、没有退回的飞机，借来的不算。 */
export function fleetBayUnits(state: SimState, station: number): number {
  let n = 0;
  for (const d of state.drones) if (!d.removed && d.home === station && d.loan === undefined) n += bayUnits(d);
  return n;
}

/** 一架停在 station 停机位上、满电的新飞机。不放进 state.drones，也不改停机位的占用数，由调用的人做。 */
export function makeDrone(state: SimState, id: number, station: Station, kind?: DroneKind): Drone {
  const drone: Drone = {
    id,
    x: station.x,
    y: station.y,
    battery: 0,
    home: station.id,
    state: DroneState.Dock,
    station: station.id,
    route: [],
    onboard: [],
    load: 0,
    tx: 0,
    ty: 0,
    tEnd: 0,
    returning: false,
    target: -1,
    queuedAt: 0,
    stranded: false,
    departed: -1,
    removed: false,
    reserve: undefined,
    transfer: undefined,
    farTrip: undefined,
    ...(kind === undefined ? {} : { kind }),
  };
  drone.battery = droneBatteryCapacity(state, drone);
  return drone;
}
