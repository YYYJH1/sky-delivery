import { FLEET_UPGRADES_V1 } from '../content/fleet_upgrades_v1.ts';
import { BUSINESS_EXPANSION_V1 } from '../content/business_v1.ts';
import { CARGO_V1 } from '../content/cargo_v1.ts';
import { hasFlightRestriction, restrictionNear } from './airspace.ts';
import { activeBusinessEvent } from './business-conditions.ts';
import { rewardHandlingFactor, rewardSpeedFactor } from './campaign/daily-reward-effects.ts';
import { DROP_STEPS, DroneState, LAND_STEPS, PICK_STEPS, PREP_MAX_SECONDS, RANGE, SPEED, STEPS_PER_SECOND, STEP_DIST } from './constants.ts';
import type { FleetEquipment, SimState } from './types.ts';

export type FleetUpgradeKind = 'speed' | 'handling';

export function createFleetEquipment(): FleetEquipment {
  return { mechanicHired: false, speedFactor: 1, handlingFactor: 1 };
}

/** 第二座站建成后出现，站点退回不撤销招聘。 */
export function mechanicAvailable(state: SimState): boolean {
  return (state.campaign?.stations.length ?? 0) >= 2;
}

export function fleetUpgradeLevel(state: SimState, kind: FleetUpgradeKind): number {
  const factor = kind === 'speed' ? state.equipment.speedFactor : state.equipment.handlingFactor;
  const factors: readonly number[] = FLEET_UPGRADES_V1[kind].factors;
  return factors.indexOf(factor);
}

function fleetSpeedFactor(state: SimState): number {
  return state.equipment.speedFactor * (state.equipment.starterSpeedFactor ?? 1);
}

export function fleetCruiseSpeed(state: SimState): number {
  return SPEED * fleetSpeedFactor(state);
}

export function fleetFlightSpeed(state: SimState): number {
  return fleetCruiseSpeed(state) * weatherSpeedFactor(state) * rewardSpeedFactor(state);
}

export function fleetStepDistance(state: SimState): number {
  return STEP_DIST * fleetSpeedFactor(state) * weatherSpeedFactor(state) * rewardSpeedFactor(state);
}

/** 普通无人机的满电航程：基础电池乘城市续航系数和长续航电池的倍数。每架飞机各自的满电航程见 fleet-kinds.ts 的 droneBatteryCapacity。 */
export function fleetBatteryCapacity(state: SimState): number {
  return RANGE * (state.config.rangeFactor ?? 1) * (state.equipment.batteryFactor ?? 1);
}

/** 一趟飞行从起飞（或接单）到回站，除了飞行之外最多多花的步：等出餐、取餐、送达和降落。 */
const TRIP_SLACK_STEPS = PREP_MAX_SECONDS * STEPS_PER_SECOND + PICK_STEPS + DROP_STEPS + LAND_STEPS;

/**
 * 一趟飞行最长要多少步：全队里满电航程最长、速度最慢的飞机（有货运无人机时按货运无人机算）飞到电量用尽，再加上等出餐和动作的余量。
 * 比这更晚开始的限飞时段，碰不到现在开始的一趟。
 */
export function longestTripSteps(state: SimState): number {
  const cargo = state.drones.some((d) => !d.removed && d.kind === 'cargo');
  const range = fleetBatteryCapacity(state) * (cargo ? Math.max(1, CARGO_V1.rangeFactor) : 1);
  const stepDistance = fleetStepDistance(state) * (cargo ? Math.min(1, CARGO_V1.speedFactor) : 1);
  return Math.ceil(range / stepDistance) + TRIP_SLACK_STEPS;
}

/**
 * 返程接单开着，并且现在不在限飞时段里，离限飞时段开始也不近（近的意思见 longestTripSteps）。
 * 限飞时段里和快要开始时，回站途中的飞机可能正绕着限飞区飞，或者在限飞区里等着飞出去，接单之后改向、出区和预约降落站的各种情形没有逐一核对，
 * 所以这一段时间不让回站途中的飞机接单，其余时间照常。路线预测对空中的飞机和对停在停机位上的飞机用同一份运算。没有限飞的城市里这一项只看开关。
 */
export function airPickupOn(state: SimState): boolean {
  return state.equipment.airPickup === true && !(hasFlightRestriction(state) && restrictionNear(state, state.step, longestTripSteps(state)));
}

function weatherSpeedFactor(state: SimState): number {
  return activeBusinessEvent(state)?.kind === 'rain' ? BUSINESS_EXPANSION_V1.rainSpeed : 1;
}

/** 正在起飞、降落、取餐或送达，等待出餐单独统计。 */
export function isHandling(droneState: number): boolean {
  return droneState === DroneState.Takeoff || droneState === DroneState.Land || droneState === DroneState.Pick || droneState === DroneState.Drop;
}

/** 改装系数与四项作业的基准时长相乘，单位为步。 */
export function fleetActionSteps(state: SimState, baseSteps: number): number {
  return baseSteps * state.equipment.handlingFactor * rewardHandlingFactor(state);
}

/** 已经开始的作业沿用进度，仅缩短剩余时间，向上取整到下一整步。 */
export function setHandlingFactor(state: SimState, factor: number): void {
  const ratio = factor / state.equipment.handlingFactor;
  for (const drone of state.drones) {
    if (drone.removed || !isHandling(drone.state) || drone.tEnd <= state.step) continue;
    drone.tEnd = state.step + Math.ceil((drone.tEnd - state.step) * ratio);
  }
  state.equipment.handlingFactor = factor;
}
