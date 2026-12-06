// 东站两班车：开班前的城市布局、东站留机和南岸临时支援。
// 留机复用片区活动的专班：专班飞机在每班前后的窗口里只接列车单，派单的限制由核心现成的专班规则负责。
// 临时支援把南岸站的飞机借到东站站前，窗口内它们算东站的专班机。窗口结束后改回南岸站的飞机，飞回南岸站。
// 借出和归还只改飞机的归属、位置和停机位，不改核心的派单和飞行规则。
import {
  DISTRICT_ACTIVITIES, DISTRICT_EAST_STATION, DroneState, applyCommand, bayPrice, createState, dayOf, dronePrice, expandEastStation,
  expandSouthMarket, refreshShops, unlock,
} from '../core/index.ts';
import type { CityId, Command, SimState } from '../core/index.ts';

export type EastTrainsLoanTrains = 'first' | 'second' | 'both';

/** 开班前的选择。loanCount 为 0 时 loanTrains 不起作用。 */
export interface EastTrainsPlan {
  readonly staging: boolean;
  readonly loanCount: 0 | 1 | 2;
  readonly loanTrains: EastTrainsLoanTrains;
}

export const EAST_TRAINS_DEFAULT_PLAN: EastTrainsPlan = { staging: false, loanCount: 0, loanTrains: 'both' };

export interface EastTrainsStationLayout {
  readonly roof: number;
  readonly bays: number;
  readonly drones: number;
  readonly gate: 1 | 2 | 3;
}

/** 开班时的城市布局：三座站的屋顶、停机位、飞机和起降口，以及各片区的口碑星级。 */
export interface EastTrainsLayout {
  readonly city: CityId;
  readonly seed: number;
  readonly star: number;
  readonly select: 'fifo' | 'deadline';
  readonly zone: 'global' | 'hybrid' | 'strict';
  readonly east: EastTrainsStationLayout;
  readonly south: EastTrainsStationLayout;
  readonly campus: EastTrainsStationLayout;
  readonly budget: number;
  readonly startStep: number;
}

/** 建站之后的站点编号。开局自带的老街站点退回，编号 0 空着。 */
export const EAST_TRAINS_STATIONS = { east: 1, south: 2, campus: 3 } as const;

/** 东站站前的出餐店。两班车的订单都从这家店出餐。 */
export const EAST_TRAINS_SHOP = 32;

export const EAST_TRAINS_LAYOUT: EastTrainsLayout = {
  city: 'original', seed: 640, star: 3, select: 'deadline', zone: 'strict',
  east: { roof: 19, bays: 2, drones: 2, gate: 1 },
  south: { roof: 17, bays: 4, drones: 4, gate: 1 },
  campus: { roof: 11, bays: 3, drones: 3, gate: 1 },
  // 南岸站补一架要先加第 5 个停机位再买第 5 架飞机，预算刚好够这一架。东站站前小屋顶补一架更便宜。
  budget: bayPrice(5) + dronePrice(5), startStep: 1500,
};

const TRAIN_RULE = DISTRICT_ACTIVITIES[DISTRICT_EAST_STATION];

/** 两班车各自的留机窗口，含两端。 */
export const EAST_TRAINS_WINDOWS = [
  { start: TRAIN_RULE.tick - TRAIN_RULE.crewLead, end: TRAIN_RULE.tick + TRAIN_RULE.crewTail },
  { start: TRAIN_RULE.splitTick - TRAIN_RULE.crewLead, end: TRAIN_RULE.splitTick + TRAIN_RULE.crewTail },
] as const;

/** 借出的飞机在东站待到哪一步：所选最后一班的窗口结束的下一步。 */
export function loanSpan(trains: EastTrainsLoanTrains): { readonly start: number; readonly end: number } {
  const [first, second] = EAST_TRAINS_WINDOWS;
  if (trains === 'first') return { start: first.start, end: first.end + 1 };
  if (trains === 'second') return { start: second.start, end: second.end + 1 };
  return { start: first.start, end: second.end + 1 };
}

function station(state: SimState, id: number) {
  const found = state.stations[id];
  if (found === undefined) throw new Error(`missing station ${id}`);
  return found;
}

/** 原城五个片区都开通：东站一座站在站前小屋顶，南岸一座，大学城一座。 */
export function prepareEastTrainsState(layout: EastTrainsLayout): SimState {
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
  campaign.districts[2]!.star = 3;
  if (!expandSouthMarket(state)) throw new Error('the south market did not open');
  prepare({ type: 'openDistrict', district: 3 });
  campaign.districts[3]!.star = 3;
  if (!expandEastStation(state)) throw new Error('the east station did not open');
  prepare({ type: 'openDistrict', district: 4 });
  for (const district of campaign.districts) district.star = layout.star;
  campaign.business.lines = [];
  refreshShops(state);

  for (const { roof, bays, drones, gate } of [layout.east, layout.south, layout.campus]) {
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

type LoanPhase = 'waiting' | 'east' | 'leaving' | 'home';

interface Loan {
  readonly id: number;
  phase: LoanPhase;
  /** 这架飞机在东站占着一个临时停机位。 */
  bay: boolean;
}

export interface EastTrainsSupport {
  plan(): EastTrainsPlan;
  /** 开班前改选择。取值不合法时整体不生效，返回 false。 */
  setPlan(change: Partial<EastTrainsPlan>): boolean;
  /** 开班时按选择安排留机和借机。 */
  begin(): void;
  /** 每步在派单之前调用：到时候把飞机借到东站，窗口结束后送回南岸站。 */
  tick(): void;
  /** 借出的飞机编号，开班之后才有。 */
  lent(): readonly number[];
}

function docked(drone: SimState['drones'][number]): boolean {
  return drone.state === DroneState.Dock && drone.route.length === 0;
}

export function createEastTrainsSupport(state: SimState, eastShop: number): EastTrainsSupport {
  const { east: eastId, south: southId } = EAST_TRAINS_STATIONS;
  const campaign = state.campaign!;
  let current: EastTrainsPlan = EAST_TRAINS_DEFAULT_PLAN;
  let loans: Loan[] = [];
  let span = loanSpan('both');

  function transfer(loan: Loan): void {
    const drone = state.drones[loan.id]!;
    const to = station(state, eastId);
    station(state, southId).occupied -= 1;
    // 借来的飞机在站前屋顶上临时占一个停机位，离开东站时一并撤掉。
    to.bays += 1;
    to.occupied += 1;
    loan.bay = true;
    drone.x = to.x;
    drone.y = to.y;
    drone.station = eastId;
    drone.home = eastId;
    loan.phase = 'east';
  }

  function release(loan: Loan): void {
    const drone = state.drones[loan.id]!;
    const east = station(state, eastId);
    const south = station(state, southId);
    if (docked(drone)) {
      if (drone.station === southId) {
        loan.phase = 'home';
      } else if (drone.station === eastId) {
        // 停在东站：排队起飞，空载飞回南岸站。
        drone.home = southId;
        drone.state = DroneState.TakeoffQueue;
        drone.queuedAt = state.step;
        drone.departed = eastId;
        east.queue.push(drone.id);
      }
    } else if (drone.state === DroneState.Fly && drone.returning && drone.target === eastId) {
      // 正在飞回东站的，直接改飞南岸站。
      drone.home = southId;
      drone.target = southId;
      drone.tx = south.x;
      drone.ty = south.y;
    } else {
      // 手上有任务的，做完之后按归属站飞回南岸站。
      drone.home = southId;
    }
    if (loan.bay && drone.station !== eastId && !(drone.returning && drone.target === eastId)) {
      east.bays -= 1;
      loan.bay = false;
    }
  }

  return {
    plan: () => current,
    setPlan(change) {
      const next = { ...current, ...change };
      const counts: readonly number[] = [0, 1, 2];
      const trains: readonly EastTrainsLoanTrains[] = ['first', 'second', 'both'];
      if (typeof next.staging !== 'boolean' || !counts.includes(next.loanCount) || !trains.includes(next.loanTrains)) return false;
      current = next;
      return true;
    },
    begin() {
      const now = state.step;
      const south = state.drones.filter((drone) => !drone.removed && drone.home === southId);
      // 南岸站至少留一架，借出的取编号最小的几架。
      const count = Math.min(current.loanCount, Math.max(0, south.length - 1));
      loans = south.slice(0, count).map((drone) => ({ id: drone.id, phase: 'waiting', bay: false }));
      span = loanSpan(current.loanTrains);
      const crew = [
        ...(current.staging ? state.drones.filter((drone) => !drone.removed && drone.home === eastId).map((drone) => drone.id) : []),
        ...loans.map((loan) => loan.id),
      ];
      if (crew.length === 0) return;
      campaign.districtActivity = {
        district: DISTRICT_EAST_STATION, day: dayOf(now), shops: [eastShop], mode: 'trainStaged',
        crew: { station: eastId, drones: crew }, orderIds: [], result: null,
      };
    },
    tick() {
      const now = state.step;
      for (const loan of loans) {
        if (loan.phase === 'waiting') {
          if (now >= span.end) loan.phase = 'home';
          else if (now >= span.start && docked(state.drones[loan.id]!) && state.drones[loan.id]!.station === southId) transfer(loan);
        } else if (loan.phase === 'east' && now >= span.end) {
          loan.phase = 'leaving';
        }
        if (loan.phase === 'leaving') release(loan);
      }
    },
    lent: () => loans.map((loan) => loan.id),
  };
}
