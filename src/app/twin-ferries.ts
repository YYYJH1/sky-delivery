// 双渡口：开班前的城市布局、开班前能建的站和做法的归类。
// 水乡只开老街和渡口集市，开局只有老街屋顶上的一座基础站，离西岸取件点 425，离东岸取件点 954。河两岸各有一家出餐的店当渡口取件点。
// 开班前在候选屋顶上建站配机，有三种做法：两岸各建一处小屋顶的站，在大屋顶集中建一座站，或者大屋顶加一处小屋顶。
// 这里只管开班前的布局和规则，订单与计分在 challenge.ts 和 challenge-traffic.ts。
import { applyCommand, createState, refreshShops, unlock } from '../core/index.ts';
import type { CityId, Command, SimState } from '../core/index.ts';

/** 站点的角色：西岸的小屋顶、东岸的小屋顶、大屋顶。 */
export type TwinFerriesRole = 'west' | 'east' | 'big';

/** 开班前能建站的屋顶编号（水乡内容表里的屋顶序号），按角色分。老街屋顶 0 是基础站，不在其中。 */
export const TWIN_FERRIES_ROOFS: Readonly<Record<TwinFerriesRole, readonly number[]>> = { west: [1], east: [3, 5], big: [2, 4] };

/** 每处站最多配几架：小屋顶两架，大屋顶四架。 */
export const TWIN_FERRIES_SITE_CAP: Readonly<Record<TwinFerriesRole, number>> = { west: 2, east: 2, big: 4 };

/** 大屋顶和小屋顶两处都建时，两处合计最多配几架。 */
export const TWIN_FERRIES_MIXED_CAP = 3;

/** 大屋顶的站最多加到几个停机位。小屋顶的站只有开站自带的两个，不能再加。 */
export const TWIN_FERRIES_BIG_BAYS = 4;

/** 开局自带的基础站。 */
export const TWIN_FERRIES_BASE_STATION = 0;

/** 两个渡口取件点的店编号：西岸是小周炒饭（老街，离河 163），东岸是楼下炒饭（集市，离河 333），两批订单从这两家店出餐。 */
export const TWIN_FERRIES_SHOPS = { west: 5, east: 19 } as const;

export interface TwinFerriesLayout {
  readonly city: CityId;
  readonly seed: number;
  /** 老街和渡口集市的口碑星级。星级决定哪些店营业，也决定退单耐心。 */
  readonly star: number;
  readonly select: 'fifo' | 'deadline';
  readonly zone: 'global' | 'hybrid' | 'strict';
  readonly budget: number;
  readonly startStep: number;
}

export const TWIN_FERRIES_LAYOUT: TwinFerriesLayout = {
  city: 'waterTown', seed: 700, star: 4, select: 'deadline', zone: 'global',
  budget: 2651, startStep: 1800,
};

/** 水乡只开老街和渡口集市，大学城不开。基础站留在开局的老街屋顶上，其余屋顶都空着。 */
export function prepareTwinFerriesState(layout: TwinFerriesLayout): SimState {
  const state = createState({ mode: 'campaign', city: layout.city, seed: layout.seed, keepHistory: true });
  const campaign = state.campaign;
  if (campaign === null) throw new Error('challenge requires a campaign map');
  const prepare = (command: Command): void => {
    const result = applyCommand(state, command);
    if (!result.ok) throw new Error(`challenge setup rejected ${command.type}: ${result.reason}`);
  };
  // 开通集市和调度策略在开班前的预备阶段完成，预算从开班时才开始算。
  campaign.money = 1_000_000;
  campaign.opening = { orders: [0, 1, 2, 3, 4], done: true };
  for (const key of ['selectColumn', 'priceTags', 'showOffice', 'showCampus', 'roundtrip', 'zoneColumn'] as const) unlock(state, key);
  campaign.districts[0]!.star = 3;
  prepare({ type: 'openDistrict', district: 1 });
  for (const district of campaign.districts) district.star = layout.star;
  campaign.business.lines = [];
  refreshShops(state);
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

/** 屋顶所属的角色，不是候选屋顶时为 null。 */
export function twinFerriesRole(roof: number): TwinFerriesRole | null {
  for (const role of ['west', 'east', 'big'] as const) {
    if (TWIN_FERRIES_ROOFS[role].includes(roof)) return role;
  }
  return null;
}

export interface TwinFerriesSite {
  readonly station: number;
  readonly roof: number;
  readonly role: TwinFerriesRole;
  readonly bays: number;
  readonly drones: number;
}

/** 开班前建起来的站，按建站先后排。基础站和已退回的站不算。 */
export function twinFerriesSites(state: SimState): TwinFerriesSite[] {
  const campaign = state.campaign;
  if (campaign === null) return [];
  const sites: TwinFerriesSite[] = [];
  for (const station of state.stations) {
    if (station.id === TWIN_FERRIES_BASE_STATION || station.removed) continue;
    const roof = campaign.stations[station.id]?.roof;
    const role = roof === undefined ? null : twinFerriesRole(roof);
    if (roof === undefined || role === null) continue;
    let drones = 0;
    for (const drone of state.drones) if (!drone.removed && drone.home === station.id) drones += 1;
    sites.push({ station: station.id, roof, role, bays: station.bays, drones });
  }
  return sites;
}

/**
 * 做法的归类：没建站、只建一处小屋顶、两岸各建一处小屋顶、只建大屋顶，或者大屋顶加一处小屋顶。
 */
export type TwinFerriesKind = 'none' | 'single' | 'split' | 'central' | 'mixed';

export function twinFerriesKind(sites: readonly TwinFerriesSite[]): TwinFerriesKind {
  const big = sites.some((site) => site.role === 'big');
  const small = sites.filter((site) => site.role !== 'big').length;
  if (big) return small === 0 ? 'central' : 'mixed';
  return small === 0 ? 'none' : small === 1 ? 'single' : 'split';
}

/** 这类做法最多能配几架新飞机。大屋顶加小屋顶合计三架，其余四架。 */
export function twinFerriesKindCap(kind: TwinFerriesKind): number {
  return kind === 'mixed' ? TWIN_FERRIES_MIXED_CAP : 4;
}

/** 已建的站上新配的飞机合计数。 */
export function twinFerriesDroneCount(sites: readonly TwinFerriesSite[]): number {
  return sites.reduce((total, site) => total + site.drones, 0);
}

/** 现在这套站最多能配几架新飞机。 */
export function twinFerriesDroneCap(sites: readonly TwinFerriesSite[]): number {
  return twinFerriesKindCap(twinFerriesKind(sites));
}

/** 开班前建好的站：每处的屋顶、停机位和飞机数，做法的归类，以及新配的飞机合计数和这套做法下的上限。 */
export interface TwinFerriesView {
  readonly kind: TwinFerriesKind;
  readonly sites: readonly TwinFerriesSite[];
  readonly drones: number;
  readonly droneCap: number;
}

export function twinFerriesView(state: SimState): TwinFerriesView {
  const sites = twinFerriesSites(state);
  return { kind: twinFerriesKind(sites), sites, drones: twinFerriesDroneCount(sites), droneCap: twinFerriesDroneCap(sites) };
}

/**
 * 开班前这一关允许的命令：在候选屋顶上建站，给大屋顶的站加停机位，给新站配飞机。
 * 每个角色最多建一处，合计最多两处。小屋顶的站只有自带的两个停机位，所以最多两架。
 * 已经配的飞机超过新做法的合计上限时，不能再建第二处。
 */
export function twinFerriesAllows(state: SimState, command: Command): boolean {
  const sites = twinFerriesSites(state);
  switch (command.type) {
    case 'buildStation': {
      const role = twinFerriesRole(command.roof);
      if (role === null || sites.length >= 2 || sites.some((site) => site.role === role)) return false;
      const next: TwinFerriesSite[] = [...sites, { station: -1, roof: command.roof, role, bays: 2, drones: 0 }];
      return twinFerriesDroneCount(sites) <= twinFerriesKindCap(twinFerriesKind(next));
    }
    case 'buyBay': {
      const site = sites.find((candidate) => candidate.station === command.station);
      return site !== undefined && site.role === 'big' && site.bays < TWIN_FERRIES_BIG_BAYS;
    }
    case 'buyDrone': {
      const site = sites.find((candidate) => candidate.station === command.station);
      if (site === undefined || site.drones >= TWIN_FERRIES_SITE_CAP[site.role]) return false;
      return twinFerriesDroneCount(sites) < twinFerriesDroneCap(sites);
    }
    default:
      return false;
  }
}
