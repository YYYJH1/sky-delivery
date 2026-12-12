// 开业配机和配送回顾。片区按送达地计算，支援来源按这张单起飞的站点计算。
import { orderPromiseSteps } from '../business-conditions.ts';
import { isOriginalCity, mapForCity } from '../cities.ts';
import { dayOf, peakWindow } from '../systems/schedule.ts';
import { fleetOf } from '../systems/stations.ts';
import type { PeakName } from '../systems/schedule.ts';
import type { DeliveryCount, Order, PeakRecord, SimState } from '../types.ts';
import { DISTRICT_CAMPUS, DISTRICT_OFFICE } from '../world.ts';

export function stationArea(state: SimState, station: number): number | undefined {
  const site = state.campaign?.stations[station];
  return site && mapForCity(state.config.city).roofs[site.roof]?.district;
}

/** 只数本区自有机队，空机位、借来的飞机和已退回的飞机都不算。 */
export function campusFleet(state: SimState): number {
  return state.stations.reduce((total, site) => total + (!site.removed &&
    stationArea(state, site.id) === DISTRICT_CAMPUS ? fleetOf(state, site.id) : 0), 0);
}

export function deliveryCount(orders: readonly Order[]): DeliveryCount {
  const onTime = orders.filter(o => o.tDeliver >= 0 && o.tDeliver - o.tOrder <= orderPromiseSteps(o)).length;
  return { onTime, total: orders.length };
}

export function peakOrdinary(state: SimState, day: number, peak: PeakName, district: number): Order[] {
  const { start, end } = peakWindow(day, peak);
  return state.orders.filter(o => o.district === district && o.line < 0 && !o.southMarketFair &&
    o.districtActivity === undefined && o.tOrder >= start && o.tOrder < end);
}

export function recordCampusOpening(state: SimState, record: PeakRecord): void {
  const opened = state.campaign?.campusOpenedAt;
  if (opened === undefined || !isOriginalCity(state.config.city) || record.peak !== 'evening') return;
  const day = dayOf(opened);
  if (record.day !== day + Number(opened > peakWindow(day, 'evening').start)) return;
  delete state.campaign!.campusOpenedAt;
  const orders = peakOrdinary(state, record.day, record.peak, DISTRICT_CAMPUS);
  const office = deliveryCount(peakOrdinary(state, record.day, record.peak, DISTRICT_OFFICE));
  if (!orders.length || !office.total) return;
  const local = campusFleet(state);
  const fromOffice = orders.filter(o => stationArea(state, o.departed) === DISTRICT_OFFICE).length;
  record.campusReview = { local, fromOffice, campus: orders.length, office };
}
