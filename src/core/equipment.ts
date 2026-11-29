import { FLEET_UPGRADES_V1 } from '../content/fleet_upgrades_v1.ts';
import { BUSINESS_EXPANSION_V1 } from '../content/business_v1.ts';
import { activeBusinessEvent } from './business-conditions.ts';
import { DroneState, RANGE, SPEED, STEP_DIST } from './constants.ts';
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
  return fleetCruiseSpeed(state) * weatherSpeedFactor(state);
}

export function fleetStepDistance(state: SimState): number {
  return STEP_DIST * fleetSpeedFactor(state) * weatherSpeedFactor(state);
}

export function fleetBatteryCapacity(state: SimState): number {
  return RANGE * (state.equipment.batteryFactor ?? 1);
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
  return baseSteps * state.equipment.handlingFactor;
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
