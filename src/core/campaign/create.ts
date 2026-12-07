// 经营模式的开局状态：老街开通，其余片区未开通。老街的第一座站建在开局屋顶上，
// 2 架飞机、2 个停机位，起降口 1 级，载量 1，余额 0，各片区一星。
// 口碑的计数、各项开放、日结和小结的记录、便签都是空的，价签、调度台的栏和卡、新片区都还没有开放。
import { CONTENT_VERSION } from '../../content/version.ts';
import { ECONOMY_V1 } from '../../content/economy_v1.ts';
import { groundForCity, startingMapForCity, transferForCity } from '../cities.ts';
import { createFleetEquipment } from '../equipment.ts';
import { createBusinessRng, createRng } from '../rng.ts';
import { createDrones } from '../systems/drones.ts';
import { createStations } from '../systems/stations.ts';
import type { SimConfig, SimState } from '../types.ts';
import type { StationPlan } from '../world.ts';
import { createBusinessState } from './business.ts';
import { emptyTally } from './fleet.ts';
import { attachCampaignGround } from './ground.ts';
import { attachCampaignTransfer } from './transfer.ts';
import { buildCampaignWorld, refreshShops } from './map.ts';
import { emptyProcurement } from './procurement.ts';
import { emptyServiceProgress } from './progress.ts';
import { lockedUnlocks } from './unlocks.ts';

export function createCampaignState(config: SimConfig): SimState {
  const map = startingMapForCity(config.city);
  const world = buildCampaignWorld(config.city);
  const openingRoof = map.roofs.findIndex((r) => r.opening);
  const roof = map.roofs[openingRoof];
  if (roof === undefined) throw new Error('the map has no opening roof');
  const plans: StationPlan[] = [{ x: roof.x, y: roof.y, drones: ECONOMY_V1.openingDrones, bays: ECONOMY_V1.baysAtBuild }];
  // 新建的站起降口都是 1 级，间隔取内容表的值，不取配置里沙盒用的 gateInterval
  const stations = createStations(plans, { ...config, gateInterval: ECONOMY_V1.gateSeconds[0] as number });
  const none = { day: -1, paid: 0 };
  const state: SimState = {
    config,
    world,
    step: 0,
    rng: { orders: createRng(config.seed), dispatch: createRng(config.seed + 100000), business: createBusinessRng(config.seed) },
    rules: { ...config.rules },
    capacity: config.capacity,
    equipment: createFleetEquipment(),
    procurement: emptyProcurement(),
    returnRule: config.returnRule,
    stations,
    drones: createDrones(plans, config),
    orders: [],
    orderBase: 0,
    pending: [],
    openQueue: [],
    stats: {
      stranded: 0,
      landWait: stations.map(() => []),
      bayEmpty: stations.map(() => []),
      bayTotal: stations.map(() => []),
      early: [],
      ruleChanges: [],
      flightTotal: [],
      flightLoaded: [],
    },
    secondBase: 0,
    campaign: {
      contentVersion: CONTENT_VERSION,
      money: ECONOMY_V1.startMoney,
      spent: 0,
      refunded: 0,
      income: [],
      districts: map.districts.map((_, k) => ({ open: k === 0, star: 1 })),
      shopOpen: [],
      cumWeights: [],
      roofStation: map.roofs.map((_, i) => (i === openingRoof ? 0 : -1)),
      stations: [{ roof: openingRoof, gateLevel: 1, built: { ...none }, bays: [] }],
      drones: Array.from({ length: ECONOMY_V1.openingDrones }, () => ({ ...none })),
      opening: { orders: [], done: false },
      rating: map.districts.map(() => ({ misses: 0, noUpgrade: 0 })),
      unlocks: lockedUnlocks(),
      ruleSets: null,
      days: [],
      peaks: [],
      tips: [],
      delivered: 0,
      ending: null,
      goals: null,
      away: [],
      nearestOwned: config.returnRule === 'nearest',
      tally: emptyTally(stations.length),
      forecast: { charges: 0 },
      effectWatches: [],
      business: createBusinessState(),
      progress: emptyServiceProgress(),
    },
  };
  refreshShops(state);
  const ground = groundForCity(config.city);
  if (ground !== undefined) attachCampaignGround(state, ground);
  const transfer = transferForCity(config.city);
  if (transfer !== undefined) attachCampaignTransfer(state, transfer);
  return state;
}
