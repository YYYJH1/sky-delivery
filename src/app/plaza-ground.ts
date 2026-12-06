// 广场地面配送：开班前的城市布局、地面站和环路、广场内的收货点，以及开班前的选择（派单方式、是否给写字楼站补一架无人机）。
//
// 地面路网是这一关的题面数据，由关卡定义给出，核心不内置它。环路的节点和路段取自原城地图上实际的街道中线
// （render/streets.ts 按地图数据生成的街，app 和 core 不引用 render，所以把坐标写在这里，测试对着生成的街核对），
// 车沿街走，画出来贴着街道。环路由四条街围成：
//   北边是横街 y=537.2，一条长巷，从 x=1315 一直通到 x=2380，穿过限飞区，在广场南侧。
//   东边是竖街 x=2183.3，从北边的横街往南到 y=964。
//   南边是横街 y=823.7，东边竖街和西边竖街之间的一段。
//   西边是竖街 x=1759.6，从北边的横街往南到 y=1159。
// 环路长 1420.4，车走完一圈要 259 步。
import {
  applyCommand, attachGround, createRoadNetwork, createState, dronePrice, refreshShops, setGroundDispatchMode, setRules, touchesRestrictedArea, unlock,
} from '../core/index.ts';
import type { Command, FlightRestriction, GroundDispatchMode, Order, RoadNetwork, SimState } from '../core/index.ts';

/** 订单分在哪一组：限飞期间下单、取餐点或送达点在限飞区里的订单是广场内订单，其余订单是其余。两个目标各计一组。 */
export type PlazaGroundGroup = 'inside' | 'other';

export function plazaGroundGroup(state: SimState, order: Order): PlazaGroundGroup {
  const restriction = state.config.flightRestriction;
  const inside = restriction !== undefined && order.tOrder >= restriction.start && order.tOrder < restriction.end &&
    touchesRestrictedArea(state, order);
  return inside ? 'inside' : 'other';
}

/** 开班前的选择：派单方式二选一，以及要不要给写字楼站补一架无人机。 */
export interface PlazaGroundPlan {
  /** eta：按预计送达派单，车和无人机一起比，谁预计先到给谁。reserveDuringRestriction：限飞时车留给广场内订单，限飞期间车只接广场内的单。 */
  readonly mode: GroundDispatchMode;
  readonly extraDrone: boolean;
}

export const PLAZA_GROUND_DEFAULT_PLAN: PlazaGroundPlan = { mode: 'eta', extraDrone: false };

/** 建站之后写字楼站的编号。开局自带的老街站点退回，编号 0 空着。 */
export const PLAZA_GROUND_OFFICE_STATION = 1;

/**
 * 广场内的收货点：楼 24 在原地图上是写字楼站东北边的一栋楼，这一关把它挪进广场，坐标落在限飞区里，
 * 限飞期间无人机进不去，只有车送得到。地图表和别的关卡里它的位置不变，只有这一关的世界里挪了。
 */
export const PLAZA_GROUND_DROP = { building: 24, x: 2146, y: 516 } as const;

/** 订单表里取餐的两家店：店 19 在写字楼站旁边，店 14 在写字楼区的西南角。 */
export const PLAZA_GROUND_SHOPS = { east: 19, west: 14 } as const;

export const PLAZA_GROUND_LAYOUT = {
  city: 'original' as const, seed: 655,
  // 写字楼区四星：店 19 四星才开张，订单表里每家店都营业。
  star: 4,
  // 无人机这边的策略固定：先到先送，只有一座站，所以协同策略不起作用，合单卡是顺路合并。
  // 车要能一趟装两份，合单卡不能是单独配送。无人机不买双层货箱，一次只送一份，所以合单只有车做。
  rules: { select: 'fifo', zone: 'global', pool: 'any' } as const,
  office: { roof: 9, bays: 5, drones: 4 },
  // 预算刚好够给写字楼站补第 5 架无人机：站里留了一个空停机位。
  budget: dronePrice(5),
  startStep: 1550,
};

// ---- 环路 ----

interface NodeSpec {
  readonly x: number;
  readonly y: number;
  readonly shops?: readonly number[];
  readonly buildings?: readonly number[];
}

/**
 * 环路的节点，顺时针，从西北角开始：
 * 0 西北角（北边横街和西边竖街相交），楼 23、25 的楼下。
 * 1 广场的东南角（北边横街和竖街 x=2160.7 相交，在限飞区外 0.7），广场内收货点的楼下。
 * 2 东北角（北边横街和东边竖街相交），地面站在这里：广场南侧的街边。
 * 3 东边竖街上，楼 21 的楼下。
 * 4 东边竖街上，店 19 的门口。
 * 5 东南角。
 * 6 南边横街上，楼 20 的楼下。
 * 7 南边横街上，楼 29 的楼下。
 * 8 西南角，店 14 的门口。
 */
export const PLAZA_GROUND_NODES: readonly NodeSpec[] = [
  { x: 1759.6, y: 537.2, buildings: [23, 25] },
  { x: 2160.7, y: 537.2, buildings: [PLAZA_GROUND_DROP.building] },
  { x: 2183.3, y: 537.2 },
  { x: 2183.3, y: 611.1, buildings: [21] },
  { x: 2183.3, y: 723, shops: [19] },
  { x: 2183.3, y: 823.7 },
  { x: 2117.9, y: 823.7, buildings: [20] },
  { x: 1863.3, y: 823.7, buildings: [29] },
  { x: 1759.6, y: 823.7, shops: [14] },
];

/** 地面站所在的节点：东北角，广场南侧的街边。 */
export const PLAZA_GROUND_STATION_NODE = 2;

/** 广场内收货点所在的节点。 */
export const PLAZA_GROUND_DROP_NODE = 1;

/** 环路：每个节点和下一个节点之间一段路，最后一段回到西北角。路段都只有车能走。 */
export const PLAZA_GROUND_NETWORK: RoadNetwork = createRoadNetwork({
  nodes: PLAZA_GROUND_NODES,
  edges: PLAZA_GROUND_NODES.map((_, i) => ({ a: i, b: (i + 1) % PLAZA_GROUND_NODES.length })),
});

// ---- 开班前的状态 ----

function station(state: SimState, id: number): SimState['stations'][number] {
  const found = state.stations[id];
  if (found === undefined) throw new Error(`missing station ${id}`);
  return found;
}

/**
 * 原城写字楼区：开局自带的老街站点退回，只留写字楼站。限飞区由关卡定义给出，路网、地面站和一辆车接在状态上，派单方式取默认选择。
 * 广场内收货点的楼挪到广场里。写字楼站的飞机和停机位在预备阶段买下，预算从开班时才开始算。
 */
export function preparePlazaGroundState(layout: typeof PLAZA_GROUND_LAYOUT, airspace: FlightRestriction): SimState {
  const state = createState({ mode: 'campaign', city: layout.city, seed: layout.seed, keepHistory: true, flightRestriction: airspace });
  const campaign = state.campaign;
  if (campaign === null) throw new Error('challenge requires a campaign map');
  const prepare = (command: Command): void => {
    const result = applyCommand(state, command);
    if (!result.ok) throw new Error(`challenge setup rejected ${command.type}: ${result.reason}`);
  };
  campaign.money = 1_000_000;
  campaign.opening = { orders: [0, 1, 2, 3, 4], done: true };
  for (const key of ['selectColumn', 'priceTags', 'showOffice', 'roundtrip'] as const) unlock(state, key);
  campaign.districts[0]!.star = 3;
  prepare({ type: 'openDistrict', district: 1 });
  for (const district of campaign.districts) district.star = layout.star;
  campaign.business.lines = [];
  // 广场内的收货点
  const drop = state.world.buildings[PLAZA_GROUND_DROP.building];
  if (drop === undefined) throw new Error('the plaza drop-off building is missing');
  Object.assign(drop, { x: PLAZA_GROUND_DROP.x, y: PLAZA_GROUND_DROP.y });
  refreshShops(state);

  const { roof, bays, drones } = layout.office;
  prepare({ type: 'buildStation', roof });
  const office = state.stations.length - 1;
  if (office !== PLAZA_GROUND_OFFICE_STATION) throw new Error(`the office station is number ${office}`);
  while (station(state, office).bays < bays) prepare({ type: 'buyBay', station: office });
  for (let i = 0; i < drones; i++) prepare({ type: 'buyDrone', station: office });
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

  setRules(state, layout.rules);
  // 解锁检查会把午晚两套策略补回来，这一关全程只用一套。
  campaign.ruleSets = null;
  attachGround(state, {
    network: PLAZA_GROUND_NETWORK, stations: [PLAZA_GROUND_STATION_NODE], vehicles: [{ station: 0 }], mode: PLAZA_GROUND_DEFAULT_PLAN.mode,
  });
  state.step = layout.startStep;
  campaign.money = layout.budget;
  campaign.spent = 0;
  campaign.tips = [];
  campaign.effectWatches = [];
  return state;
}

// ---- 开班前的选择 ----

export interface PlazaGroundSupport {
  plan(): PlazaGroundPlan;
  /** 开班前改选择。取值不合法时整体不生效，返回 false。 */
  setPlan(change: Partial<PlazaGroundPlan>): boolean;
  /** 补一架无人机要花多少钱：写字楼站的下一架。 */
  extraDronePrice(): number;
  /** 开班时落实选择：设派单方式，选了补机就给写字楼站买一架。 */
  begin(): void;
}

const MODES: readonly GroundDispatchMode[] = ['eta', 'reserveDuringRestriction'];

export function createPlazaGroundSupport(state: SimState): PlazaGroundSupport {
  const campaign = state.campaign!;
  let current: PlazaGroundPlan = PLAZA_GROUND_DEFAULT_PLAN;
  return {
    plan: () => current,
    setPlan(change) {
      const next = { ...current, ...change };
      if (!MODES.includes(next.mode) || typeof next.extraDrone !== 'boolean') return false;
      current = next;
      return true;
    },
    extraDronePrice: () => dronePrice(PLAZA_GROUND_LAYOUT.office.drones + 1),
    begin() {
      setGroundDispatchMode(state, current.mode);
      if (!current.extraDrone) return;
      const result = applyCommand(state, { type: 'buyDrone', station: PLAZA_GROUND_OFFICE_STATION });
      if (!result.ok) throw new Error(`challenge setup rejected buyDrone: ${result.reason}`);
      // 买飞机的命令会触发解锁检查，把午晚两套策略补回来，这一关全程只用一套。
      campaign.ruleSets = null;
    },
  };
}
