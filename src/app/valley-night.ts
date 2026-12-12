// 谷地夜市：山城的短关。开班前的城市布局、车库可选的两个路口、订单分组，以及开班前的选择
// （车库建在哪个路口、派单方式、准备预算买什么）。
//
// 地图是山城，开西坡餐街、谷地广场和东坡小区三个片区，只有西坡屋顶 0 上的一座站。谷地的夜市每天定时限飞，
// 限飞区和时段取自山城的内容表，限飞期间无人机进不了夜市，只有配送车能把单送进夜市里的楼。
// 车库和第一辆车是题面给的，站建在哪个路口由玩家选。准备预算可以再买一辆车，在谷地建一座充电站，或者买一架货运无人机，
// 货运无人机花光预算，充电站和车加起来用不完。充电站和货运无人机让西坡站的无人机送得了跨谷的夜宵单，各有长短。
import {
  VehicleState, applyCommand, cargoPrice, createState, fleetOf, groundForCity, refreshShops, setGroundDispatchMode, setRules, touchesRestrictedArea, unlock,
} from '../core/index.ts';
import type { Command, FlightRestriction, GroundDispatchMode, GroundRules, Order, SimState, TransferRules } from '../core/index.ts';

/** 订单分在哪一组：夜市限飞期间下单、取餐点或送达点在限飞区里的是夜市内订单，送往东坡的是夜宵单，其余订单不计分。 */
export type ValleyNightGroup = 'inside' | 'east' | 'other';

/** 车库可以建在的两个路口：南口挨着夜市里最热的店，北口在环路的另一侧。数是谷地环路的节点编号。 */
export const VALLEY_NIGHT_NODES = { near: 5, far: 1 } as const;
export type ValleyNightStation = keyof typeof VALLEY_NIGHT_NODES;

/** 准备预算买的远途手段：充电站和货运无人机至多选一样，也可以什么都不买。再买一辆车另算。 */
export type ValleyNightReach = 'none' | 'transfer' | 'cargo';

/** 开班前的选择。 */
export interface ValleyNightPlan {
  readonly station: ValleyNightStation;
  /** eta：按预计送达派单。reserveDuringRestriction：限飞时只接夜市内订单。 */
  readonly mode: GroundDispatchMode;
  /** 准备预算再买一辆车，放在同一座车库里。 */
  readonly extraVehicle: boolean;
  readonly reach: ValleyNightReach;
}

export const VALLEY_NIGHT_DEFAULT_PLAN: ValleyNightPlan = { station: 'near', mode: 'eta', extraVehicle: false, reach: 'none' };

/** 西坡站的编号：山城开局自带的那一座。 */
export const VALLEY_NIGHT_WEST_STATION = 0;

/** 充电站建在内容表候选位置的第几处：谷地东北角的空地，离东坡的楼近。 */
export const VALLEY_NIGHT_TRANSFER_SPOT = 0;

export const VALLEY_NIGHT_LAYOUT = {
  city: 'mountain' as const, seed: 811,
  // 西坡和东坡四星，谷地五星：夜市里的店 28 要五星才开张，谷地五星时订单表里每家店都营业。
  stars: [4, 5, 4] as const,
  // 无人机这边的策略固定：先到先送，只有一座站，所以协同策略不起作用。合单卡是顺路合并：车一趟装两份，货运无人机一趟装三份，
  // 普通无人机不买双层货箱，一次只送一份。
  rules: { select: 'fifo', zone: 'global', pool: 'any' } as const,
  west: { roof: 0, bays: 6, drones: 4 },
  startStep: 2300,
};

/** 开班前的预算：刚好够买一架货运无人机，它是这座站的第 5 架飞机。 */
export const VALLEY_NIGHT_BUDGET = cargoPrice(VALLEY_NIGHT_LAYOUT.west.drones + 1, VALLEY_NIGHT_LAYOUT.city);

function nightMarket(): FlightRestriction {
  const airspace = groundForCity(VALLEY_NIGHT_LAYOUT.city)?.airspace;
  if (airspace === undefined) throw new Error('the mountain has no night market restriction');
  return airspace;
}

/** 夜市每天的限飞：区域和时段取自山城的内容表。 */
export const VALLEY_NIGHT_AIRSPACE: FlightRestriction = nightMarket();

/** 按原题的时段和区域认定夜市订单。雨天练习改变可飞时段时，计分的十单仍然相同。 */
export function valleyNightGroup(state: SimState, order: Order): ValleyNightGroup {
  const { start, end } = VALLEY_NIGHT_AIRSPACE;
  if (order.tOrder >= start && order.tOrder < end && touchesRestrictedArea(state, order)) return 'inside';
  return order.district === 2 ? 'east' : 'other';
}

// ---- 开班前的状态 ----

function station(state: SimState, id: number): SimState['stations'][number] {
  const found = state.stations[id];
  if (found === undefined) throw new Error(`missing station ${id}`);
  return found;
}

/**
 * 山城的开班前状态：西坡、谷地和东坡开通，西坡站有 6 个停机位、4 架飞机。车库和车、充电站、货运无人机都留到开班时按选择安排。
 * 飞机和停机位在预备阶段买下，预算从开班时才开始算。
 */
export function prepareValleyNightState(layout: typeof VALLEY_NIGHT_LAYOUT): SimState {
  const state = createState({ mode: 'campaign', city: layout.city, seed: layout.seed, keepHistory: true });
  const campaign = state.campaign;
  if (campaign === null) throw new Error('challenge requires a campaign map');
  const prepare = (command: Command): void => {
    const result = applyCommand(state, command);
    if (!result.ok) throw new Error(`challenge setup rejected ${command.type}: ${result.reason}`);
  };
  campaign.money = 1_000_000;
  campaign.opening = { orders: [0, 1, 2, 3, 4], done: true };
  for (const key of ['selectColumn', 'priceTags', 'showOffice', 'showCampus', 'roundtrip'] as const) unlock(state, key);
  campaign.districts[0]!.star = 3;
  prepare({ type: 'openDistrict', district: 1 });
  campaign.districts[1]!.star = 3;
  prepare({ type: 'openDistrict', district: 2 });
  layout.stars.forEach((star, district) => { campaign.districts[district]!.star = star; });
  campaign.business.lines = [];
  refreshShops(state);

  const { bays, drones } = layout.west;
  while (station(state, VALLEY_NIGHT_WEST_STATION).bays < bays) prepare({ type: 'buyBay', station: VALLEY_NIGHT_WEST_STATION });
  while (fleetOf(state, VALLEY_NIGHT_WEST_STATION) < drones) prepare({ type: 'buyDrone', station: VALLEY_NIGHT_WEST_STATION });

  setRules(state, layout.rules);
  // 解锁检查会把午晚两套策略补回来，这一关全程只用一套。
  campaign.ruleSets = null;
  state.step = layout.startStep;
  campaign.money = VALLEY_NIGHT_BUDGET;
  campaign.spent = 0;
  campaign.tips = [];
  campaign.effectWatches = [];
  return state;
}

// ---- 开班前的选择 ----

export interface ValleyNightSupport {
  plan(): ValleyNightPlan;
  /** 开班前改选择。取值不合法，或者合计花费超过准备预算时整体不生效，返回 false。 */
  setPlan(change: Partial<ValleyNightPlan>): boolean;
  /** 现在这套选择要花多少钱。 */
  cost(plan?: ValleyNightPlan): number;
  /** 各项要花多少钱：再买一辆车，建充电站，买货运无人机。 */
  prices(): { readonly vehicle: number; readonly transfer: number; readonly cargo: number };
  /** 开班时落实选择：设派单方式，建车库和第一辆车，再按选择买车、建充电站或买货运无人机。 */
  begin(): void;
}

const MODES: readonly GroundDispatchMode[] = ['eta', 'reserveDuringRestriction'];
const REACHES: readonly ValleyNightReach[] = ['none', 'transfer', 'cargo'];

function rulesOf(state: SimState): { readonly ground: GroundRules; readonly transfer: TransferRules } {
  const ground = state.ground?.rules;
  const transfer = state.transfer?.rules;
  if (ground === undefined || transfer === undefined) throw new Error('the mountain state has no ground or transfer rules');
  return { ground, transfer };
}

export function createValleyNightSupport(state: SimState): ValleyNightSupport {
  const campaign = state.campaign!;
  let current: ValleyNightPlan = VALLEY_NIGHT_DEFAULT_PLAN;
  // 价格取开班前的：开班时车库和车的规则从状态里去掉，买了货运无人机以后飞机数也变了
  const rules = rulesOf(state);
  const price = { vehicle: rules.ground.vehiclePrice, transfer: rules.transfer.price, cargo: cargoPrice(fleetOf(state, VALLEY_NIGHT_WEST_STATION) + 1, state.config.city) };
  const prices = (): ReturnType<ValleyNightSupport['prices']> => price;
  const cost = (plan: ValleyNightPlan = current): number =>
    (plan.extraVehicle ? price.vehicle : 0) + (plan.reach === 'transfer' ? price.transfer : plan.reach === 'cargo' ? price.cargo : 0);
  return {
    plan: () => current,
    setPlan(change) {
      const next = { ...current, ...change };
      if (!Object.hasOwn(VALLEY_NIGHT_NODES, next.station) || !MODES.includes(next.mode) || typeof next.extraVehicle !== 'boolean' || !REACHES.includes(next.reach)) return false;
      if (cost(next) > campaign.money - campaign.spent) return false;
      current = next;
      return true;
    },
    cost,
    prices,
    begin() {
      const ground = state.ground!;
      setGroundDispatchMode(state, current.mode);
      // 题面给的车库和第一辆车：不花钱，也不能退
      const node = VALLEY_NIGHT_NODES[current.station];
      ground.stations.push({ node });
      ground.vehicles.push({
        id: 0, home: 0, capacity: rules.ground.vehicleCapacity, state: VehicleState.Idle, at: node, offset: 0, path: [], route: [], onboard: [], load: 0, tEnd: 0,
      });
      const buy = (command: Command): void => {
        const result = applyCommand(state, command);
        if (!result.ok) throw new Error(`challenge setup rejected ${command.type}: ${result.reason}`);
      };
      if (current.extraVehicle) buy({ type: 'buyVehicle', station: 0 });
      if (current.reach === 'transfer') buy({ type: 'buildTransferStation', spot: VALLEY_NIGHT_TRANSFER_SPOT });
      if (current.reach === 'cargo') buy({ type: 'buyCargoDrone', station: VALLEY_NIGHT_WEST_STATION });
      // 买东西的命令会触发解锁检查，把午晚两套策略补回来，这一关全程只用一套。
      campaign.ruleSets = null;
      // 开班之后不再有建站和买车，界面不给车库的价签和小卡
      delete ground.rules;
    },
  };
}
