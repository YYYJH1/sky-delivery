import { STEP_PHASES, applyCommand, createState, expandEastStation, expandSouthMarket, refreshShops, unlock } from '../core/index.ts';
import type { CityId, Command, SimState } from '../core/index.ts';

/** 挑战和选址练习使用题目订单，各自负责发单、计时与结算。 */
export const DELIVERY_PHASES = STEP_PHASES.filter(phase =>
  phase.name !== 'daily' && phase.name !== 'arrivals' && phase.name !== 'tips',
);

export interface ShiftStationLayout {
  readonly roof: number;
  readonly bays: number;
  readonly drones: number;
  readonly gate: 1 | 2 | 3;
}

/** 开班时的城市布局：各片区的口碑星级。 */
export interface OriginalShiftLayout {
  readonly city: CityId;
  readonly seed: number;
  readonly star: number;
  readonly select: 'fifo' | 'deadline';
  readonly zone: 'global' | 'hybrid' | 'strict';
  readonly budget: number;
  readonly startStep: number;
}

export function station(state: SimState, id: number) {
  const found = state.stations[id];
  if (found === undefined) throw new Error(`missing station ${id}`);
  return found;
}

export function prepareOriginalShift(layout: OriginalShiftLayout, sites: readonly ShiftStationLayout[], east: boolean): SimState {
  const state = createState({ mode: 'campaign', city: layout.city, seed: layout.seed, keepHistory: true });
  const campaign = state.campaign;
  if (campaign === null) throw new Error('challenge requires a campaign map');
  const prepare = (command: Command): void => {
    const result = applyCommand(state, command);
    if (!result.ok) throw new Error(`challenge setup rejected ${command.type}: ${result.reason}`);
  };
  // 站点和机队在开班前的预备阶段买下，预算从开班时才开始算。
  campaign.money = 1_000_000;
  campaign.opening = { orders: [0, 1, 2, 3, 4], done: true };
  for (const key of ['selectColumn', 'priceTags', 'showOffice', 'showCampus', 'roundtrip'] as const) unlock(state, key);
  // 南岸和东站只在结局之后扩进地图，片区一个接一个开通。
  campaign.ending = { step: 0, days: 0, orders: 0 };
  campaign.districts[0]!.star = 3;
  prepare({ type: 'openDistrict', district: 1 });
  campaign.districts[1]!.star = 3;
  prepare({ type: 'openDistrict', district: 2 });
  delete campaign.campusOpenedAt; // 关卡预设的片区不触发经营开业回顾。
  campaign.districts[2]!.star = 3;
  if (!expandSouthMarket(state)) throw new Error('the south market did not open');
  prepare({ type: 'openDistrict', district: 3 });
  campaign.districts[3]!.star = 3;
  if (east) {
    if (!expandEastStation(state)) throw new Error('the east station did not open');
    prepare({ type: 'openDistrict', district: 4 });
  }
  for (const district of campaign.districts) district.star = layout.star;
  campaign.business.lines = [];
  refreshShops(state);

  for (const { roof, bays, drones, gate } of sites) {
    prepare({ type: 'buildStation', roof });
    const id = state.stations.length - 1;
    while (station(state, id).bays < bays) prepare({ type: 'buyBay', station: id });
    for (let i = 0; i < drones; i++) prepare({ type: 'buyDrone', station: id });
    for (let level = 1; level < gate; level++) prepare({ type: 'upgradeGate', station: id });
  }
  // 开局自带的老街站点这一关用不上，当作已退回处理。
  const opening = station(state, 0);
  for (const drone of state.drones) {
    if (drone.home !== 0) continue;
    drone.removed = true;
    drone.station = -1;
  }
  opening.removed = true;
  opening.bays = 0;
  opening.occupied = 0;
  opening.queue = [];
  campaign.roofStation[campaign.stations[0]!.roof] = -1;

  prepare({ type: 'setRules', rules: { select: layout.select, zone: layout.zone } });
  // 解锁检查会把午晚两套策略补回来，这一关全程只用一套。
  campaign.ruleSets = null;
  state.step = layout.startStep;
  campaign.money = layout.budget;
  campaign.spent = 0;
  campaign.tips = [];
  campaign.effectWatches = [];
  return state;
}
