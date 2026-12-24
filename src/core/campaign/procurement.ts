import { BUSINESS_EXPANSION_V1 } from '../../content/business_v1.ts';
import { DEMO } from '../../content/edition.ts';
import { LANDING_PADS_V1 } from '../../content/landing_pads_v1.ts';
import { PROCUREMENT_V1 } from '../../content/procurement_v1.ts';
import { STEPS_PER_SECOND } from '../constants.ts';
import { fleetOf } from '../systems/stations.ts';
import type { ProcurementState, SimState } from '../types.ts';
import { DISTRICT_CAMPUS } from '../world.ts';
import { districtOpenPrice } from './city-rules.ts';
import { quoteCommand } from './commands.ts';
import type { Command } from './commands.ts';
import { campusFleet, stationArea } from './delivery-review.ts';
import { campusLaunchDay } from './opening.ts';
import { isUnlocked } from './unlocks.ts';

export type ProcurementPurchase = Extract<Command, { type: 'buyBay' | 'buyDrone' }>;

export function emptyProcurement(): ProcurementState {
  return { hired: false, reserve: 0, targets: [] };
}

export function procurementAvailable(state: SimState): boolean {
  const stations = state.campaign?.stations;
  return stations !== undefined && stations.filter((station) => station.kind !== 'landingPad').length >= PROCUREMENT_V1.stationsRequired;
}

/** 大学城尚未开通时，可让采购员在它出现在地图后留出开通费。试玩版没有大学城，不提供这一项。 */
export function campusOpeningBudget(state: SimState): number | null {
  if (DEMO) return null;
  return state.campaign?.districts[DISTRICT_CAMPUS]?.open === false ? districtOpenPrice(state.config.city, DISTRICT_CAMPUS) : null;
}

/** 商务专员可招聘但未到岗时可保留招聘费。 */
export function specialistHiringBudget(state: SimState): number | null {
  return state.campaign?.business.expansion?.specialistHired === false ? BUSINESS_EXPANSION_V1.specialistPrice : null;
}

/** 大学城试营业首周，在玩家指定的目标内先补本地机队。空位能用时先买机。 */
export function campusPriorityPurchase(state: SimState): ProcurementPurchase | null {
  const { hired, targets } = state.procurement;
  if (!hired || targets.length === 0 || campusLaunchDay(state) === null ||
      campusFleet(state) >= LANDING_PADS_V1.bayLimit) return null;
  let bay: ProcurementPurchase | null = null;
  for (const target of targets) {
    const station = state.stations[target.station];
    if (!station || station.removed || target.drones === 0 || stationArea(state, station.id) !== DISTRICT_CAMPUS) continue;
    const drones = fleetOf(state, station.id);
    if (drones >= target.drones) continue;
    if (drones < station.bays) {
      const drone = { type: 'buyDrone', station: station.id } as const;
      const quote = quoteCommand(state, drone);
      if (quote.ok || quote.reason === 'notEnoughMoney') return drone;
    } else if (bay === null && station.bays < target.bays) {
      bay = { type: 'buyBay', station: station.id };
    }
  }
  return bay;
}

function* purchaseQueue(state: SimState): Generator<ProcurementPurchase> {
  const priority = campusPriorityPurchase(state);
  if (priority !== null) yield priority;
  for (const target of state.procurement.targets) {
    const station = state.stations[target.station];
    if (!station || station.removed) continue;
    if (station.bays < target.bays) yield { type: 'buyBay', station: station.id };
    if (fleetOf(state, station.id) < target.drones) yield { type: 'buyDrone', station: station.id };
  }
}

export interface ProcurementPlan {
  command: ProcurementPurchase;
  reserve: number;
  price: number;
  status: 'ready' | 'saving' | 'blocked';
}

/** 地图和采购表共用实际购买顺序。能买的优先，都不够时解释队首在等什么。 */
export function procurementPlan(state: SimState): ProcurementPlan | null {
  const { campaign, procurement } = state;
  if (campaign === null || !procurement.hired) return null;
  const campus = procurement.reserveCampus === true && isUnlocked(state, 'showCampus') ? campusOpeningBudget(state) : null;
  const specialist = procurement.reserveSpecialist === true ? specialistHiringBudget(state) : null;
  const reserve = Math.max(procurement.reserve, campus ?? 0, specialist ?? 0);
  const available = campaign.money - reserve;
  let first: ProcurementPlan | null = null;
  for (const command of purchaseQueue(state)) {
    const { ok, reason, price } = quoteCommand(state, command);
    if (ok && available > 0 && price <= available) return { command, reserve, price, status: 'ready' };
    first ??= { command, reserve, price, status: ok || reason === 'notEnoughMoney' ? 'saving' : 'blocked' };
  }
  return first;
}

/** 每个模拟秒最多买一项。先检查大学城首周的配机目标，其余按站点编号检查。 */
export function procurementCommand(state: SimState): ProcurementPurchase | null {
  if (state.step % STEPS_PER_SECOND !== 0) return null;
  const next = procurementPlan(state);
  return next?.status === 'ready' ? next.command : null;
}
