import { STR, fmt, stationNumeral } from '../content/strings.zh.ts';
import { PROCUREMENT_V1, campusOpeningBudget, fleetOf, isLandingPad, isUnlocked, procurementAvailable, quoteCommand, specialistHiringBudget, stationBayCap } from '../core/index.ts';
import type { Command, SimState } from '../core/index.ts';

export type ProcurementCommand = Extract<Command, { type: 'hireProcurement' | 'setProcurementTarget' | 'setProcurementReserve' | 'setProcurementCampusReserve' | 'setProcurementSpecialistReserve' }>;

interface ProcurementRow {
  readonly station: number;
  readonly label: string;
  readonly current: string;
  readonly cap: number;
  readonly bays: number;
  readonly drones: number;
}

export interface ProcurementView {
  readonly hired: boolean;
  readonly price: number;
  readonly canHire: boolean;
  readonly reserve: number;
  readonly campusReserve: { readonly enabled: boolean; readonly text: string } | null;
  readonly specialistReserve: string | null;
  readonly rows: readonly ProcurementRow[];
}

export function procurementView(state: SimState): ProcurementView | null {
  const { campaign, procurement } = state;
  if (campaign === null || (!procurement.hired && !procurementAvailable(state))) return null;
  const rows: ProcurementRow[] = [];
  if (procurement.hired) {
    for (const station of state.stations) {
      if (station.removed) continue;
      const target = procurement.targets.find((entry) => entry.station === station.id);
      rows.push({
        station: station.id,
        label: fmt(isLandingPad(state, station.id) ? STR.procurement.pad : STR.procurement.station, { station: stationNumeral(station.id + 1) }),
        current: fmt(STR.procurement.current, { bays: station.bays, drones: fleetOf(state, station.id) }),
        cap: stationBayCap(state, station.id),
        bays: target?.bays ?? 0,
        drones: target?.drones ?? 0,
      });
    }
  }
  const budget = procurement.hired ? campusOpeningBudget(state) : null;
  const specialist = procurement.hired && procurement.reserveSpecialist === true ? specialistHiringBudget(state) : null;
  return {
    hired: procurement.hired,
    price: PROCUREMENT_V1.hirePrice,
    canHire: !procurement.hired && quoteCommand(state, { type: 'hireProcurement' }).ok,
    reserve: procurement.reserve,
    campusReserve: budget === null ? null : {
      enabled: procurement.reserveCampus === true,
      text: fmt(isUnlocked(state, 'showCampus') ? STR.procurement.campusReserveAfter : STR.procurement.campusReserveBefore, { price: budget }),
    },
    specialistReserve: specialist === null ? null : fmt(STR.procurement.specialistReserveHelp, { price: specialist }),
    rows,
  };
}
