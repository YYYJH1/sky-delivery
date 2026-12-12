import { DELIVERY_PHASES } from './original-shift.ts';
import {
  DAY_STEPS, DISTRICT_CAMPUS, DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET, EVENING_WINDOW, FLEET_UPGRADES_V1, GROUP_MEAL_LINE, OrderStatus,
  PROMISE_STEPS, addOrder, applyCommand, applyDispatcher, bayPrice, createState, dronePrice, fleetOf, landingPadCount, mapForCity,
  orderPromiseSteps, peakWindow, refreshShops, refreshUnlocks, summaryStep, switchRuleSet, unlock, windowStats,
} from '../core/index.ts';
import type { Command, CommandResult, DispatchPlan, Order, SimState } from '../core/index.ts';
import {
  DOUBLE_PEAK_TRAFFIC, EAST_TRAINS_TRAFFIC, FIRST_SHIFT_TRAFFIC, MEAL_RUSH_TRAFFIC, PLAZA_RELAY_TRAFFIC, RAIN_SHIFT_TRAFFIC, TWIN_FERRIES_BATCH_ORDERS,
  TWIN_FERRIES_TRAFFIC, WATER_MARKET_TRAFFIC,
} from './challenge-traffic.ts';
import type { ChallengeArrival } from './challenge-traffic.ts';
import { ORIGINAL_ORDERS, challengeTraffic } from './challenge-orders.ts';
import { EAST_TRAINS_LAYOUT, EAST_TRAINS_SHOP, EAST_TRAINS_STATIONS, createEastTrainsSupport, prepareEastTrainsState } from './east-trains.ts';
import type { EastTrainsPlan, EastTrainsSupport } from './east-trains.ts';
import { FERRY_RETURN_TICK, practiceTraffic, shiftPractices } from './shift-practice.ts';
import type { ShiftPractice } from './shift-practice.ts';
import { TWIN_FERRIES_LAYOUT, TWIN_FERRIES_SHOPS, prepareTwinFerriesState, twinFerriesAllows, twinFerriesView } from './twin-ferries.ts';
import type { TwinFerriesView } from './twin-ferries.ts';
import { PLAZA_GROUND_TRAFFIC, VALLEY_NIGHT_TRAFFIC } from './challenge-traffic.ts';
import { PLAZA_GROUND_LAYOUT, createPlazaGroundSupport, plazaGroundGroup, preparePlazaGroundState } from './plaza-ground.ts';
import type { PlazaGroundGroup, PlazaGroundPlan, PlazaGroundSupport } from './plaza-ground.ts';
import { VALLEY_NIGHT_AIRSPACE, VALLEY_NIGHT_BUDGET, VALLEY_NIGHT_LAYOUT, createValleyNightSupport, prepareValleyNightState, valleyNightGroup } from './valley-night.ts';
import type { ValleyNightGroup, ValleyNightPlan, ValleyNightSupport } from './valley-night.ts';

const DOUBLE_PEAK_DAY = 3;
const NOON_END = summaryStep(DOUBLE_PEAK_DAY, 'noon');
const EVENING_END = summaryStep(DOUBLE_PEAK_DAY, 'evening');
const FIRST_ORDER_ID = 5;
const DEFAULT_RULES = { select: 'deadline', zone: 'global', pool: 'any' } as const;
const MARKET_WINDOW = { start: 1900, end: 2150 } as const;
const MARKET_LATE_ORDERS_START = 2000;
const MARKET_END = 2851;
const RAIN = { kind: 'rain', day: 0, start: 2150, end: 2800 } as const;

export const DOUBLE_PEAK_CHALLENGE = {
  id: 'double-peak', version: 2, city: 'original', seed: 524,
  stationRoofs: [6, 11], focusDistricts: [1, 2],
  budget: 1400, startStep: DOUBLE_PEAK_DAY * DAY_STEPS, previewStep: DOUBLE_PEAK_DAY * DAY_STEPS,
  endStep: EVENING_END + 1, stretchTarget: 70,
  goals: [
    { key: 'office-noon', peak: 'noon', district: 1, target: 70,
      orderSpan: peakWindow(DOUBLE_PEAK_DAY, 'noon'), scoreStep: NOON_END + 1, cutoff: NOON_END },
    { key: 'campus-evening', peak: 'evening', district: 2, target: 60,
      orderSpan: peakWindow(DOUBLE_PEAK_DAY, 'evening'), scoreStep: EVENING_END + 1, cutoff: EVENING_END },
  ],
} as const;

export const WATER_MARKET_CHALLENGE = {
  id: 'water-market', version: 2, city: 'waterTown', seed: 505,
  stationRoofs: [4, 7], focusDistricts: [0, 1],
  budget: 1430, startStep: 0, previewStep: 1500, endStep: MARKET_END, stretchTarget: null,
  goals: [
    { key: 'market-peak', district: 1, target: 55, orderSpan: MARKET_WINDOW, scoreStep: MARKET_END, cutoff: MARKET_END },
    { key: 'old-street-shift', district: 0, target: 70, orderSpan: { start: 0, end: MARKET_WINDOW.end },
      scoreStep: MARKET_END, cutoff: MARKET_END },
  ],
} as const;

export const RAIN_SHIFT_CHALLENGE = {
  id: 'rain-shift', version: 2, city: 'original', seed: 546,
  stationRoofs: [6, 15], focusDistricts: [2],
  budget: 300, startStep: 0, previewStep: 1900, endStep: DAY_STEPS, stretchTarget: null,
  rain: RAIN,
  goals: [
    { key: 'campus-rain', district: 2, target: 50, orderSpan: { start: RAIN.start, end: RAIN.end },
      scoreStep: DAY_STEPS, cutoff: DAY_STEPS },
    { key: 'city-after-rain', district: null, target: 60, orderSpan: { start: RAIN.end, end: EVENING_WINDOW.end },
      scoreStep: DAY_STEPS, cutoff: DAY_STEPS },
  ],
} as const;

const MEAL_END = 1801;
const MEAL_BATCHES = [
  { batchNumber: 1, step: 680, opensAt: 450, closesAt: 680, count: 12 },
  { batchNumber: 2, step: 1080, opensAt: 680, closesAt: 1080, count: 12 },
] as const;

export const MEAL_RUSH_CHALLENGE = {
  id: 'meal-rush', version: 2, city: 'original', seed: 585,
  stationRoofs: [8, 11], focusDistricts: [1],
  budget: 0, startStep: 0, previewStep: MEAL_BATCHES[0].opensAt, endStep: MEAL_END, stretchTarget: null,
  mealBatches: MEAL_BATCHES,
  goals: [
    { key: 'meal-contract', district: null, target: 80, line: GROUP_MEAL_LINE,
      orderSpan: { start: MEAL_BATCHES[0].step, end: MEAL_BATCHES[1].step + 1 }, scoreStep: MEAL_END, cutoff: MEAL_END },
    { key: 'meal-ordinary', district: null, target: 60, line: -1,
      orderSpan: { start: 600, end: 1500 }, scoreStep: MEAL_END, cutoff: MEAL_END },
  ],
} as const;

/** 地图预览沿用这两批团餐的出餐店。 */
export const MEAL_RUSH_SHOP_IDS: readonly number[] = [...new Set(MEAL_RUSH_TRAFFIC
  .filter((arrival) => arrival[5] === GROUP_MEAL_LINE)
  .map((arrival) => arrival[1]))];

const PLAZA_RESTRICTION = { x0: 1880, y0: 390, x1: 2160, y1: 600, start: 1750, end: 2050 } as const;
const PLAZA_RESTRICTED_SCORE = PLAZA_RESTRICTION.end + PROMISE_STEPS;
const PLAZA_RECOVERY_ARRIVALS_END = 2100;
const PLAZA_END = PLAZA_RECOVERY_ARRIVALS_END + PROMISE_STEPS + 1;

export const PLAZA_RELAY_CHALLENGE = {
  id: 'plaza-relay', version: 2, city: 'original', seed: 572,
  stationRoofs: [9, 11], focusDistricts: [1],
  budget: 300, startStep: 1550, previewStep: 1550, endStep: PLAZA_END, stretchTarget: null,
  airspace: PLAZA_RESTRICTION,
  goals: [
    { key: 'plaza-restriction', district: 1, target: 80,
      orderSpan: { start: PLAZA_RESTRICTION.start, end: PLAZA_RESTRICTION.end },
      scoreStep: PLAZA_RESTRICTED_SCORE, cutoff: PLAZA_RESTRICTED_SCORE },
    { key: 'plaza-recovery', district: 1, target: 80,
      orderSpan: { start: PLAZA_RESTRICTION.end, end: PLAZA_RECOVERY_ARRIVALS_END },
      scoreStep: PLAZA_END, cutoff: PLAZA_END },
  ],
} as const;

// 老街首班：前 6 单是第一波，后 6 单是第二波，两波按下单步分窗。
// 第一波在第 650 步判定，晚于它任何一张订单的送达。整班在第二波最后一单的承诺时间之后结束。
const FIRST_SHIFT_ROUND_ORDERS = 6;
const FIRST_SHIFT_FIRST_TICK = FIRST_SHIFT_TRAFFIC[0]![0];
const FIRST_SHIFT_FIRST_ROUND_LAST_TICK = FIRST_SHIFT_TRAFFIC[FIRST_SHIFT_ROUND_ORDERS - 1]![0];
const FIRST_SHIFT_SECOND_ROUND_TICK = FIRST_SHIFT_TRAFFIC[FIRST_SHIFT_ROUND_ORDERS]![0];
const FIRST_SHIFT_LAST_TICK = FIRST_SHIFT_TRAFFIC[FIRST_SHIFT_TRAFFIC.length - 1]![0];
const FIRST_SHIFT_FIRST_SCORE = 650;
const FIRST_SHIFT_END = FIRST_SHIFT_LAST_TICK + PROMISE_STEPS + 1;

/** 不在 CHALLENGES 里，地图册和解锁顺序读不到它，用 createFirstShiftChallenge 创建。 */
export const FIRST_SHIFT_CHALLENGE = {
  id: 'first-shift', version: 1, city: 'original', seed: 601,
  stationRoofs: [], focusDistricts: [0],
  // 开局两架飞机两个停机位。补第三架要先加第三个停机位，预算刚好够这一架。
  budget: bayPrice(3) + dronePrice(3), startStep: 0, previewStep: 0, endStep: FIRST_SHIFT_END, stretchTarget: 100,
  goals: [
    { key: 'street-center', district: 0, target: 60, orderSpan: { start: FIRST_SHIFT_FIRST_TICK, end: FIRST_SHIFT_FIRST_ROUND_LAST_TICK + 1 },
      scoreStep: FIRST_SHIFT_FIRST_SCORE, cutoff: FIRST_SHIFT_FIRST_SCORE },
    { key: 'street-edge', district: 0, target: 60, orderSpan: { start: FIRST_SHIFT_SECOND_ROUND_TICK, end: FIRST_SHIFT_LAST_TICK + 1 },
      scoreStep: FIRST_SHIFT_END, cutoff: FIRST_SHIFT_END },
  ],
} as const;

// 东站两班车：14:30 开班，下单步按天内计。列车单只看两班车的订单，南岸只看 16:00 到 18:00 下单的订单，
// 大学城晚高峰另列一项不计入通关。整班在晚高峰的小结时刻之后结束。
const EAST_TRAINS_START = EAST_TRAINS_LAYOUT.startStep;
const EAST_TRAINS_TRAIN_TICKS = EAST_TRAINS_TRAFFIC.flatMap(([tick, , , , , , activity]) => activity === undefined ? [] : [EAST_TRAINS_START + tick]);
const EAST_TRAINS_FIRST_TRAIN = Math.min(...EAST_TRAINS_TRAIN_TICKS);
const EAST_TRAINS_LAST_TRAIN = Math.max(...EAST_TRAINS_TRAIN_TICKS);
// 南岸计分的下单时段是 16:00 到 18:00。
const EAST_TRAINS_SOUTH_WINDOW = { start: 1950, end: 2550 } as const;
// 列车单在第 2200 步判定：最后一班第 1725 步到站，30 秒没人取就退单，取走的单再飞几十步就送到，到这一步每张列车单都有结局。
const EAST_TRAINS_TRAIN_SCORE = 2200;
const EAST_TRAINS_END = summaryStep(0, 'evening') + 1;

/** 第六关，排在 CHALLENGES 末尾。会话由 createChallenge 或 createEastTrainsChallenge 创建，带开班前的选择。 */
export const EAST_TRAINS_CHALLENGE = {
  id: 'east-trains', version: 1, city: EAST_TRAINS_LAYOUT.city, seed: EAST_TRAINS_LAYOUT.seed,
  stationRoofs: [EAST_TRAINS_LAYOUT.east.roof, EAST_TRAINS_LAYOUT.south.roof, EAST_TRAINS_LAYOUT.campus.roof],
  focusDistricts: [DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET],
  stations: EAST_TRAINS_STATIONS,
  budget: EAST_TRAINS_LAYOUT.budget, startStep: EAST_TRAINS_START, previewStep: EAST_TRAINS_START, endStep: EAST_TRAINS_END,
  // 进阶线按目标各取各的：列车单要求全部准时，南岸只要求达到通关线。
  stretchTarget: 100,
  goals: [
    { key: 'east-trains-orders', district: DISTRICT_EAST_STATION, target: 75, activity: DISTRICT_EAST_STATION,
      orderSpan: { start: EAST_TRAINS_FIRST_TRAIN, end: EAST_TRAINS_LAST_TRAIN + 1 },
      scoreStep: EAST_TRAINS_TRAIN_SCORE, cutoff: EAST_TRAINS_TRAIN_SCORE },
    { key: 'south-market-evening', district: DISTRICT_SOUTH_MARKET, target: 75, stretchTarget: 75,
      orderSpan: EAST_TRAINS_SOUTH_WINDOW, scoreStep: EAST_TRAINS_END, cutoff: EAST_TRAINS_END },
  ],
  // 只列出、不计入通关。
  listed: { key: 'campus-evening', district: DISTRICT_CAMPUS, orderSpan: peakWindow(0, 'evening'), scoreStep: EAST_TRAINS_END, cutoff: EAST_TRAINS_END },
} as const;

// 双渡口：15:30 开班，前 12 单是 15:50 前后两岸同时下的两批，每批 6 单，各自送往本岸的楼，按送往的片区分别计分。
// 其后是少量普通单，不计分。两批在开班后第 660 步（约 17:42）一起判定：这一步之前，任何一种做法下两批的每张订单都已送达或退单。
// 整班在最后一张普通单的承诺时间之后结束。
const TWIN_FERRIES_START = TWIN_FERRIES_LAYOUT.startStep;
const TWIN_FERRIES_BATCH_TICKS = TWIN_FERRIES_TRAFFIC.slice(0, TWIN_FERRIES_BATCH_ORDERS).map(([tick]) => TWIN_FERRIES_START + tick);
const TWIN_FERRIES_BATCH_SPAN = { start: Math.min(...TWIN_FERRIES_BATCH_TICKS), end: Math.max(...TWIN_FERRIES_BATCH_TICKS) + 1 } as const;
const TWIN_FERRIES_LAST_TICK = TWIN_FERRIES_TRAFFIC[TWIN_FERRIES_TRAFFIC.length - 1]![0];
const TWIN_FERRIES_SCORE = TWIN_FERRIES_START + 660;
const TWIN_FERRIES_END = TWIN_FERRIES_START + TWIN_FERRIES_LAST_TICK + PROMISE_STEPS + 1;

/** 不在 CHALLENGES 里，地图册和解锁顺序读不到它，用 createTwinFerriesChallenge 创建。 */
export const TWIN_FERRIES_CHALLENGE = {
  id: 'twin-ferries', version: 1, city: TWIN_FERRIES_LAYOUT.city, seed: TWIN_FERRIES_LAYOUT.seed,
  // 不预建站点：开局只有老街屋顶上的基础站，其余站由玩家在开班前建。
  stationRoofs: [],
  focusDistricts: [0, 1],
  budget: TWIN_FERRIES_LAYOUT.budget, startStep: TWIN_FERRIES_START, previewStep: TWIN_FERRIES_START, endStep: TWIN_FERRIES_END,
  stretchTarget: 100,
  goals: [
    { key: 'west-ferry', district: 0, target: 60, orderSpan: TWIN_FERRIES_BATCH_SPAN, scoreStep: TWIN_FERRIES_SCORE, cutoff: TWIN_FERRIES_SCORE },
    { key: 'east-ferry', district: 1, target: 60, orderSpan: TWIN_FERRIES_BATCH_SPAN, scoreStep: TWIN_FERRIES_SCORE, cutoff: TWIN_FERRIES_SCORE },
  ],
} as const;

// 广场地面配送：14:40 开班，限飞区和时段沿用广场接驳。限飞期间下单、取餐点或送达点在限飞区里的订单是第一项（限飞期间只有车送得进去），
// 其余订单是第二项。广场内的订单在限飞解除之后再过一个承诺时段判定，其余订单在最后一单的承诺时间之后判定，整班在这一步结束。
const PLAZA_GROUND_START = PLAZA_GROUND_LAYOUT.startStep;
const PLAZA_GROUND_LAST_ORDER = PLAZA_GROUND_START + PLAZA_GROUND_TRAFFIC[PLAZA_GROUND_TRAFFIC.length - 1]![0];
const PLAZA_GROUND_INSIDE_SCORE = PLAZA_RESTRICTION.end + PROMISE_STEPS;
const PLAZA_GROUND_END = PLAZA_GROUND_LAST_ORDER + PROMISE_STEPS + 1;

/** 不在 CHALLENGES 里，地图册和解锁顺序读不到它，用 createPlazaGroundChallenge 创建。通关 prerequisite 指的那一关之后开放，开放判定由界面做。 */
export const PLAZA_GROUND_CHALLENGE = {
  id: 'plaza-ground', version: 1, city: PLAZA_GROUND_LAYOUT.city, seed: PLAZA_GROUND_LAYOUT.seed,
  prerequisite: 'plaza-relay',
  stationRoofs: [PLAZA_GROUND_LAYOUT.office.roof], focusDistricts: [1],
  budget: PLAZA_GROUND_LAYOUT.budget, startStep: PLAZA_GROUND_START, previewStep: PLAZA_GROUND_START, endStep: PLAZA_GROUND_END, stretchTarget: 90,
  airspace: PLAZA_RESTRICTION,
  goals: [
    { key: 'plaza-ground-inside', group: 'inside', district: 1, target: 70,
      orderSpan: { start: PLAZA_RESTRICTION.start, end: PLAZA_RESTRICTION.end }, scoreStep: PLAZA_GROUND_INSIDE_SCORE, cutoff: PLAZA_GROUND_INSIDE_SCORE },
    { key: 'plaza-ground-other', group: 'other', district: 1, target: 75,
      orderSpan: { start: PLAZA_GROUND_START, end: PLAZA_GROUND_LAST_ORDER + 1 }, scoreStep: PLAZA_GROUND_END, cutoff: PLAZA_GROUND_END },
  ],
} as const;

// 谷地夜市：17:10 开班，夜市限飞 17:50 到 18:50，取自山城的内容表。限飞期间下单、取餐点或送达点在夜市里的订单是第一项（限飞期间只有车送得进去），
// 送往东坡的夜宵单是第二项。夜市内的订单在限飞解除之后再过一个承诺时段判定，夜宵单和整班在最后一单的承诺时间之后判定。
const VALLEY_NIGHT_START = VALLEY_NIGHT_LAYOUT.startStep;
const VALLEY_NIGHT_LAST_ORDER = VALLEY_NIGHT_START + VALLEY_NIGHT_TRAFFIC[VALLEY_NIGHT_TRAFFIC.length - 1]![0];
const VALLEY_NIGHT_INSIDE_SCORE = VALLEY_NIGHT_AIRSPACE.end + PROMISE_STEPS;
const VALLEY_NIGHT_END = VALLEY_NIGHT_LAST_ORDER + PROMISE_STEPS + 1;

/** 不在 CHALLENGES 里，地图册和解锁顺序读不到它，用 createValleyNightChallenge 创建。山城可以经营之后开放，开放判定由界面做。 */
export const VALLEY_NIGHT_CHALLENGE = {
  id: 'valley-night', version: 1, city: VALLEY_NIGHT_LAYOUT.city, seed: VALLEY_NIGHT_LAYOUT.seed,
  stationRoofs: [], focusDistricts: [0, 1, 2],
  budget: VALLEY_NIGHT_BUDGET, startStep: VALLEY_NIGHT_START, previewStep: VALLEY_NIGHT_START, endStep: VALLEY_NIGHT_END, stretchTarget: 90,
  airspace: VALLEY_NIGHT_AIRSPACE,
  goals: [
    { key: 'valley-night-inside', group: 'inside', district: 1, target: 70,
      orderSpan: { start: VALLEY_NIGHT_AIRSPACE.start, end: VALLEY_NIGHT_AIRSPACE.end }, scoreStep: VALLEY_NIGHT_INSIDE_SCORE, cutoff: VALLEY_NIGHT_INSIDE_SCORE },
    { key: 'valley-night-east', group: 'east', district: 2, target: 60, stretchTarget: 80,
      orderSpan: { start: VALLEY_NIGHT_START, end: VALLEY_NIGHT_LAST_ORDER + 1 }, scoreStep: VALLEY_NIGHT_END, cutoff: VALLEY_NIGHT_END },
  ],
} as const;

export const CHALLENGES = [DOUBLE_PEAK_CHALLENGE, WATER_MARKET_CHALLENGE, RAIN_SHIFT_CHALLENGE, MEAL_RUSH_CHALLENGE, PLAZA_RELAY_CHALLENGE, EAST_TRAINS_CHALLENGE] as const;
export type ChallengeDefinition = (typeof CHALLENGES)[number];
export type ChallengeId = ChallengeDefinition['id'];
export type FirstShiftDefinition = typeof FIRST_SHIFT_CHALLENGE;
export type EastTrainsDefinition = typeof EAST_TRAINS_CHALLENGE;
export type TwinFerriesDefinition = typeof TWIN_FERRIES_CHALLENGE;
export type PlazaGroundDefinition = typeof PLAZA_GROUND_CHALLENGE;
export type ValleyNightDefinition = typeof VALLEY_NIGHT_CHALLENGE;
/** 能创建会话的关卡：地图册里调度挑战的六关，加上单独一格的老街首班、双渡口、广场地面配送和谷地夜市。 */
type SessionDefinition = ChallengeDefinition | FirstShiftDefinition | TwinFerriesDefinition | PlazaGroundDefinition | ValleyNightDefinition;
export type ChallengePhase = 'setup' | 'running' | 'complete';
export type DoublePeakPhase = ChallengePhase;
export type ChallengeGoalKey = ChallengeDefinition['goals'][number]['key'];
type MealBatch = (typeof MEAL_BATCHES)[number];
export type MealBatchNumber = MealBatch['batchNumber'];

export type MealBatchView = MealBatch & {
  readonly pending: number;
  readonly canPrioritize: boolean;
  readonly prioritized: boolean;
};

export interface ChallengeAirspaceView {
  readonly area: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
  readonly start: number;
  readonly end: number;
  readonly phase: 'upcoming' | 'active' | 'cleared';
}

export interface DoublePeakScore {
  readonly n: number;
  readonly onTime: number;
  readonly late: number;
  readonly cancelled: number;
  readonly pending: number;
}

export interface DoublePeakGoalResult extends DoublePeakScore {
  readonly required: number;
  readonly shortfall: number;
  readonly passed: boolean;
}

/** The busiest group of orders that missed this goal, using its own cutoff. */
export interface ChallengeMissedCluster {
  readonly district: number;
  readonly orderSpan: { readonly start: number; readonly end: number };
  readonly missed: number;
  readonly side?: 'east' | 'west';
}

export type ChallengeGoalView<Definition extends SessionDefinition = ChallengeDefinition> =
  Definition['goals'][number] & {
    readonly result: DoublePeakGoalResult | null;
    readonly missedCluster: ChallengeMissedCluster | null;
  };
export type DoublePeakGoalView = ChallengeGoalView<typeof DOUBLE_PEAK_CHALLENGE>;

/** 另外列出、不计入通关的一项成绩。 */
export interface ChallengeListedView {
  readonly key: 'campus-evening';
  readonly district: number;
  readonly orderSpan: { readonly start: number; readonly end: number };
  readonly scoreStep: number;
  /** 判定之前为 null。 */
  readonly result: DoublePeakScore | null;
  /** 准时率，下取整的百分数。判定之前或这一时段没有订单时为 null。 */
  readonly rate: number | null;
}

/** 东站两班车开班前的选择，以及借出的飞机编号（开班之后才有）。 */
export interface EastTrainsView {
  readonly plan: EastTrainsPlan;
  readonly lent: readonly number[];
}

/** 广场地面配送开班前的选择，以及给写字楼站补一架无人机要花的钱。 */
export interface PlazaGroundView {
  readonly plan: PlazaGroundPlan;
  readonly extraDronePrice: number;
}

/** 谷地夜市开班前的选择，以及各项选择要花的钱。 */
export interface ValleyNightView {
  readonly plan: ValleyNightPlan;
  readonly prices: ReturnType<ValleyNightSupport['prices']>;
}

export interface ChallengeView<Definition extends SessionDefinition = ChallengeDefinition> {
  readonly id: Definition['id'];
  readonly phase: ChallengePhase;
  readonly budget: number;
  readonly remainingBudget: number;
  readonly stretchTarget: Definition['stretchTarget'];
  readonly spent: number;
  readonly earned: number;
  readonly goals: readonly ChallengeGoalView<Definition>[];
  readonly practice?: ShiftPractice;
  readonly ferryReturn?: { readonly onTime: number; readonly total: number };
  readonly oldStreet: DoublePeakScore | null;
  readonly passed: boolean | null;
  readonly stretch: boolean | null;
  readonly triggeredAt: number | null;
  readonly mealBatches: readonly MealBatchView[] | null;
  readonly airspace: ChallengeAirspaceView | null;
  readonly listed: ChallengeListedView | null;
  readonly eastTrains: EastTrainsView | null;
  readonly twinFerries: TwinFerriesView | null;
  readonly plazaGround: PlazaGroundView | null;
  readonly valleyNight: ValleyNightView | null;
}

export type DoublePeakView = ChallengeView<typeof DOUBLE_PEAK_CHALLENGE>;

export interface Challenge<Definition extends SessionDefinition = ChallengeDefinition> {
  readonly definition: Definition;
  setPractice(key: ShiftPractice | null): boolean;
  /** 订单编号。0 是关卡原来的固定订单，别的编号是换过的一套，见 challenge-orders.ts。 */
  readonly orders: number;
  readonly state: SimState;
  phase(): ChallengePhase;
  start(): void;
  step(): void;
  commandAllowed(command: Command): boolean;
  command(command: Command): CommandResult;
  prioritizeMealBatch(batchNumber: MealBatchNumber): boolean;
  view(): ChallengeView<Definition>;
}

/** 东站两班车开班前的选择。只在开班前改，开班之后不再生效。 */
export interface EastTrainsControls {
  plan(): EastTrainsPlan;
  /** 取值不合法或已经开班时整体不生效，返回 false。 */
  setPlan(change: Partial<EastTrainsPlan>): boolean;
}

/** 广场地面配送开班前的选择。只在开班前改，开班之后不再生效。 */
export interface PlazaGroundControls {
  plan(): PlazaGroundPlan;
  /** 取值不合法或已经开班时整体不生效，返回 false。 */
  setPlan(change: Partial<PlazaGroundPlan>): boolean;
}

/** 谷地夜市开班前的选择。只在开班前改，开班之后不再生效。 */
export interface ValleyNightControls {
  plan(): ValleyNightPlan;
  /** 取值不合法、合计花费超过准备预算或已经开班时整体不生效，返回 false。 */
  setPlan(change: Partial<ValleyNightPlan>): boolean;
}

export type DoublePeakChallenge = Challenge<typeof DOUBLE_PEAK_CHALLENGE>;
export type FirstShiftChallenge = Challenge<FirstShiftDefinition>;
export type EastTrainsChallenge = Challenge<EastTrainsDefinition> & { readonly eastTrains: EastTrainsControls };
/** createChallenge 创建的会话。只有东站两班车带开班前的选择，别的关卡为 null。 */
export type ChallengeSession = Challenge & { readonly eastTrains: EastTrainsControls | null };
export type TwinFerriesChallenge = Challenge<TwinFerriesDefinition>;
export type PlazaGroundChallenge = Challenge<PlazaGroundDefinition> & { readonly plazaGround: PlazaGroundControls };
export type ValleyNightChallenge = Challenge<ValleyNightDefinition> & { readonly valleyNight: ValleyNightControls };

const TRAFFIC: Readonly<Record<SessionDefinition['id'], readonly ChallengeArrival[]>> = {
  'double-peak': DOUBLE_PEAK_TRAFFIC,
  'water-market': WATER_MARKET_TRAFFIC,
  'rain-shift': RAIN_SHIFT_TRAFFIC,
  'meal-rush': MEAL_RUSH_TRAFFIC,
  'plaza-relay': PLAZA_RELAY_TRAFFIC,
  'first-shift': FIRST_SHIFT_TRAFFIC,
  'east-trains': EAST_TRAINS_TRAFFIC,
  'twin-ferries': TWIN_FERRIES_TRAFFIC,
  'plaza-ground': PLAZA_GROUND_TRAFFIC,
  'valley-night': VALLEY_NIGHT_TRAFFIC,
};

function busiestDestinations(arrivals: readonly ChallengeArrival[], limit: number): number[] {
  const counts = new Map<number, number>();
  for (const [, , building] of arrivals) counts.set(building, (counts.get(building) ?? 0) + 1);
  return [...counts].sort(([a, aCount], [b, bCount]) => bCount - aCount || a - b)
    .slice(0, limit).map(([building]) => building);
}

/** Show early and late market stops, meal drop-offs, and the busiest scored stops elsewhere. */
export function challengeDeliveryHotspots(definition: SessionDefinition): number[] {
  const { buildings } = mapForCity(definition.city);
  const traffic = TRAFFIC[definition.id];
  if (definition.id === 'meal-rush') {
    return [...new Set(traffic.filter((arrival) => arrival[5] === GROUP_MEAL_LINE).map((arrival) => arrival[2]))];
  }
  if (definition.id === 'first-shift') return [...new Set(traffic.map(([, , building]) => building))];
  // 双渡口只显示两批订单送往的楼，普通单散在各处不标。
  if (definition.id === 'twin-ferries') return [...new Set(traffic.slice(0, TWIN_FERRIES_BATCH_ORDERS).map(([, , building]) => building))];
  // 谷地夜市显示夜市里的楼和夜宵单送往东坡的楼，西坡的短单和谷地的普通单不标。
  if (definition.id === 'valley-night') {
    const { x0, y0, x1, y1 } = definition.airspace;
    return [...new Set(traffic.map(([, , building]) => building).filter((building) => {
      const home = buildings[building]!;
      return home.district === 2 || (home.x >= x0 && home.x <= x1 && home.y >= y0 && home.y <= y1);
    }))].sort((a, b) => a - b);
  }
  if (definition.id === 'east-trains') {
    // 两班车的送货楼全部显示，南岸再取晚间最集中的两处。
    const { start, end } = definition.goals[1].orderSpan;
    const south = traffic.filter(([tick, , building]) => {
      const step = tick + definition.startStep;
      return buildings[building]!.district === DISTRICT_SOUTH_MARKET && step >= start && step < end;
    });
    return [...new Set([...traffic.filter(([, , , , , , activity]) => activity !== undefined).map(([, , building]) => building),
      ...busiestDestinations(south, 2)])];
  }
  const scored = traffic.filter(([tick, , building]) => {
    const step = tick + definition.startStep;
    const district = buildings[building]!.district;
    return definition.goals.some((goal) =>
      step >= goal.orderSpan.start && step < goal.orderSpan.end &&
      (goal.district === null || goal.district === district));
  });
  return definition.focusDistricts.flatMap((district) => {
    const local = scored.filter(([, , building]) => buildings[building]!.district === district);
    if (definition.id === 'water-market' && district === 1) {
      const first = busiestDestinations(local.filter(([tick]) => tick < MARKET_LATE_ORDERS_START), 1);
      const second = busiestDestinations(local.filter(([tick]) => tick >= MARKET_LATE_ORDERS_START), 1);
      return [...new Set([...first, ...second])];
    }
    return busiestDestinations(local, 2);
  });
}

/**
 * 这一关实际有站的屋顶，地图册的预览按它画站点：开局自带的站点所在的屋顶，加上关卡建的站。
 * 东站两班车和广场地面配送里开局自带的站点已经退回，只有关卡建的站。
 */
export function challengeStationRoofs(definition: SessionDefinition): number[] {
  const opening = definition.id === 'east-trains' || definition.id === 'plaza-ground' ? []
    : mapForCity(definition.city).roofs.flatMap((roof, index) => roof.opening ? [index] : []);
  return [...opening, ...definition.stationRoofs];
}

/** 老街首班的开局：原城只开老街，一座预置站点和开局的两架飞机，调度策略一栏有先到先送和时限优先。 */
function prepareFirstShiftState(definition: FirstShiftDefinition): SimState {
  const state = createState({ mode: 'campaign', city: definition.city, seed: definition.seed, keepHistory: true });
  const campaign = state.campaign;
  if (campaign === null) throw new Error('challenge requires a campaign map');
  // 新开的经营档用起始机型。
  state.equipment.starterSpeedFactor = FLEET_UPGRADES_V1.starterSpeedFactor;
  campaign.opening = { orders: Array.from({ length: FIRST_ORDER_ID }, (_, id) => id), done: true };
  for (const key of ['selectColumn', 'priceTags'] as const) unlock(state, key);
  refreshUnlocks(state);
  refreshShops(state);
  state.step = definition.startStep;
  campaign.money = definition.budget;
  campaign.spent = 0;
  campaign.tips = [];
  campaign.effectWatches = [];
  return state;
}

function prepareState(definition: SessionDefinition): SimState {
  if (definition.id === 'first-shift') return prepareFirstShiftState(definition);
  if (definition.id === 'east-trains') return prepareEastTrainsState(EAST_TRAINS_LAYOUT);
  if (definition.id === 'twin-ferries') return prepareTwinFerriesState(TWIN_FERRIES_LAYOUT);
  if (definition.id === 'plaza-ground') return preparePlazaGroundState(PLAZA_GROUND_LAYOUT, definition.airspace);
  if (definition.id === 'valley-night') return prepareValleyNightState(VALLEY_NIGHT_LAYOUT);
  const plaza = definition.id === 'plaza-relay';
  const flightRestriction = plaza ? definition.airspace : undefined;
  const state = createState({ mode: 'campaign', city: definition.city, seed: definition.seed, keepHistory: true,
    ...(flightRestriction === undefined ? {} : { flightRestriction }) });
  const campaign = state.campaign;
  if (campaign === null) throw new Error('challenge requires a campaign map');
  const prepare = (command: Command): void => {
    const result = applyCommand(state, command);
    if (!result.ok) throw new Error(`challenge setup rejected ${command.type}: ${result.reason}`);
  };
  const market = definition.id === 'water-market';
  const stars = market ? 3 : 2;
  // The prebuilt assets are prepared before the challenge budget starts.
  campaign.money = 1_000_000;
  campaign.opening = { orders: Array.from({ length: FIRST_ORDER_ID }, (_, id) => id), done: true };
  state.orderBase = definition.id === 'double-peak' ? FIRST_ORDER_ID : 0;
  for (const key of ['selectColumn', 'priceTags', 'showOffice', 'showCampus', 'roundtrip'] as const) unlock(state, key);
  campaign.districts[0]!.star = 3;
  prepare({ type: 'openDistrict', district: 1 });
  campaign.districts[1]!.star = 3;
  prepare({ type: 'openDistrict', district: 2 });
  delete campaign.campusOpenedAt; // 关卡预设的片区不触发经营开业回顾。
  for (const district of campaign.districts) district.star = stars;
  campaign.business.lines = [];
  for (const roof of definition.stationRoofs) prepare({ type: 'buildStation', roof });
  const startingFleet = market ? [4, 4, 6] : plaza ? [4, 5, 4] : [8, 8, 8];
  for (const station of state.stations) {
    const target = startingFleet[station.id]!;
    while (station.bays < target) prepare({ type: 'buyBay', station: station.id });
    while (fleetOf(state, station.id) < target) prepare({ type: 'buyDrone', station: station.id });
  }
  if (market) prepare({ type: 'buyBay', station: 0 });
  if (plaza) prepare({ type: 'buyBay', station: 1 });
  prepare({ type: 'buyDoubleBox' });
  for (const peak of ['noon', 'evening'] as const) prepare({ type: 'setRules', peak, rules: DEFAULT_RULES });
  if (plaza) campaign.ruleSets = null;
  refreshShops(state);
  state.step = definition.startStep;
  // Isolated challenges may use a dispatcher without changing a career save.
  if (definition.id === 'double-peak' || definition.id === 'rain-shift') campaign.ending = { step: 0, days: 0, orders: 0 };
  if (definition.id === 'rain-shift') {
    campaign.business.expansion = { sinceDay: 0, specialistHired: false, today: { ...definition.rain }, tomorrow: null, offer: null };
    prepare({ type: 'hireDispatcher' });
    const plan: DispatchPlan = { rules: { ...DEFAULT_RULES, select: 'prioCampus' }, fallback: null };
    prepare({ type: 'setDispatchPlan', period: 3, plan });
  }
  campaign.money = definition.budget;
  campaign.spent = 0;
  campaign.tips = [];
  campaign.effectWatches = [];
  return state;
}

export function gradeDoublePeakTarget(score: DoublePeakScore, target: number): DoublePeakGoalResult {
  const required = Math.ceil(score.n * target / 100);
  const shortfall = Math.max(0, required - score.onTime);
  return { ...score, required, shortfall, passed: score.n > 0 && shortfall === 0 };
}

function scoreWindow(state: SimState, orderSpan: { readonly start: number; readonly end: number }, cutoff: number, district: number | null): DoublePeakScore {
  const { start, end } = orderSpan;
  const stats = windowStats(state, start, end, cutoff);
  if (district === null) {
    return { n: stats.nOrders, onTime: stats.nOnTime, late: stats.nLateDelivered,
      cancelled: stats.nCancelled, pending: stats.nUnresolved };
  }
  const { nOrders: n, nOnTime: onTime, nCancelled: cancelled } = stats.districts[district]!;
  let pending = 0;
  for (const order of state.orders) {
    if (order.district !== district || order.tOrder < start || order.tOrder >= end) continue;
    if (order.tDeliver >= 0 && order.tDeliver < cutoff) continue;
    if (order.tCancel >= 0 && order.tCancel < cutoff) continue;
    pending += 1;
  }
  return { n, onTime, cancelled, pending, late: n - onTime - cancelled - pending };
}

/** 统计下单步落在时段内、并且满足条件的订单。 */
function scoreMatching(
  state: SimState, orderSpan: { readonly start: number; readonly end: number }, cutoff: number, matches: (order: SimState['orders'][number]) => boolean,
): DoublePeakScore {
  const { start, end } = orderSpan;
  const scores = { n: 0, onTime: 0, late: 0, cancelled: 0, pending: 0 };
  for (const order of state.orders) {
    if (!matches(order) || order.tOrder < start || order.tOrder >= end) continue;
    scores.n += 1;
    if (order.tDeliver >= 0 && order.tDeliver < cutoff) {
      if (order.tDeliver - order.tOrder <= orderPromiseSteps(order)) scores.onTime += 1;
      else scores.late += 1;
    } else if (order.tCancel >= 0 && order.tCancel < cutoff) scores.cancelled += 1;
    else scores.pending += 1;
  }
  return scores;
}

function scoreLine(state: SimState, orderSpan: { readonly start: number; readonly end: number }, cutoff: number, line: number): DoublePeakScore {
  return scoreMatching(state, orderSpan, cutoff, (order) => order.line === line);
}

/** 片区活动订单：东站两班车的列车单带着东站的活动标记，和同一片区的普通订单分开算。 */
function scoreActivity(state: SimState, orderSpan: { readonly start: number; readonly end: number }, cutoff: number, activity: number): DoublePeakScore {
  return scoreMatching(state, orderSpan, cutoff, (order) => order.districtActivity === activity);
}

/** 订单分在哪一组：广场地面配送分广场内和其余，谷地夜市分夜市内、夜宵单和其余。 */
type OrderGroupOf = (state: SimState, order: Order) => PlazaGroundGroup | ValleyNightGroup;

const GROUP_OF: Readonly<Partial<Record<SessionDefinition['id'], OrderGroupOf>>> = {
  'plaza-ground': plazaGroundGroup,
  'valley-night': valleyNightGroup,
};

function scoreGroup(
  state: SimState, orderSpan: { readonly start: number; readonly end: number }, cutoff: number, group: string, groupOf: OrderGroupOf,
): DoublePeakScore {
  return scoreMatching(state, orderSpan, cutoff, (order) => groupOf(state, order) === group);
}

function retryWindow(goal: SessionDefinition['goals'][number], tick: number): ChallengeMissedCluster['orderSpan'] {
  const { start, end } = goal.orderSpan;
  if (goal.key === 'meal-contract' || 'activity' in goal) return { start: tick, end: tick };
  if (goal.key === 'market-peak') return tick < MARKET_LATE_ORDERS_START
    ? { start, end: MARKET_LATE_ORDERS_START }
    : { start: MARKET_LATE_ORDERS_START, end };
  const hour = DAY_STEPS / 12;
  const first = start + Math.floor((tick - start) / hour) * hour;
  return { start: first, end: Math.min(first + hour, end) };
}

function missedOrderCluster(state: SimState, goal: SessionDefinition['goals'][number], groupOf: OrderGroupOf | undefined): ChallengeMissedCluster | null {
  const groups = new Map<string, ChallengeMissedCluster>();
  const { start, end } = goal.orderSpan;
  const market = goal.key === 'market-peak' ? mapForCity(state.config.city).districts[1]! : null;
  for (const order of state.orders) {
    if (order.tOrder < start || order.tOrder >= end) continue;
    if (goal.district !== null && goal.district !== order.district) continue;
    if ('line' in goal && goal.line !== order.line) continue;
    if ('activity' in goal && goal.activity !== order.districtActivity) continue;
    if ('group' in goal && groupOf !== undefined && goal.group !== groupOf(state, order)) continue;
    if (order.tDeliver >= 0 && order.tDeliver < goal.cutoff && order.tDeliver - order.tOrder <= orderPromiseSteps(order)) continue;

    const orderSpan = retryWindow(goal, order.tOrder);
    const side = market === null ? undefined
      : state.world.buildings[order.building]!.x >= (market.x0 + market.x1) / 2 ? 'east' : 'west';
    const key = `${order.district}:${orderSpan.start}:${side ?? ''}`;
    const missed = (groups.get(key)?.missed ?? 0) + 1;
    groups.set(key, { district: order.district, orderSpan, missed, ...(side === undefined ? {} : { side }) });
  }
  let best: ChallengeMissedCluster | null = null;
  for (const group of groups.values()) {
    if (best === null || group.missed > best.missed) best = group;
  }
  return best;
}

function sumScores(first: DoublePeakScore, second: DoublePeakScore): DoublePeakScore {
  return { n: first.n + second.n, onTime: first.onTime + second.onTime, late: first.late + second.late,
    cancelled: first.cancelled + second.cancelled, pending: first.pending + second.pending };
}

function createSession<Definition extends SessionDefinition>(definition: Definition, orders: number): Challenge<Definition> & {
  readonly eastTrains: EastTrainsControls | null;
  readonly plazaGround: PlazaGroundControls | null;
  readonly valleyNight: ValleyNightControls | null;
} {
  const state = prepareState(definition);
  const campaign = state.campaign!;
  const original = challengeTraffic(definition, TRAFFIC[definition.id], state, orders);
  let practice: ShiftPractice | null = null;
  let endStep = definition.endStep;
  let traffic = original;
  let goalsForShift: readonly Definition['goals'][number][] = definition.goals;
  const support: EastTrainsSupport | null = definition.id === 'east-trains' ? createEastTrainsSupport(state, EAST_TRAINS_SHOP) : null;
  const groundSupport: PlazaGroundSupport | null = definition.id === 'plaza-ground' ? createPlazaGroundSupport(state) : null;
  const valleySupport: ValleyNightSupport | null = definition.id === 'valley-night' ? createValleyNightSupport(state) : null;
  const groupOf = GROUP_OF[definition.id];
  const scores = new Map<SessionDefinition['goals'][number]['key'], { result: DoublePeakGoalResult; missedCluster: ChallengeMissedCluster | null }>();
  let phase: ChallengePhase = 'setup';
  let nextOrder = 0;
  let triggeredAt: number | null = null;
  let oldStreet: DoublePeakScore | null = null;
  let mealPriority: MealBatch | null = null;
  let listedScore: DoublePeakScore | null = null;

  function commandAllowed(command: Command): boolean {
    if (phase === 'complete' || definition.id === 'meal-rush') return false;
    // 首班只在开班前开放：调度策略一栏，以及给这一座站加停机位和飞机。
    if (definition.id === 'first-shift') {
      if (phase !== 'setup') return false;
      if (command.type === 'setRules') return command.peak === undefined && Object.keys(command.rules ?? {}).every((column) => column === 'select');
      return (command.type === 'buyBay' || command.type === 'buyDrone') && command.station === 0;
    }
    // 东站两班车开班前只能给东站或南岸站补一架飞机，补停机位算在内。
    if (definition.id === 'east-trains') {
      if (phase !== 'setup') return false;
      const { east, south } = EAST_TRAINS_STATIONS;
      return (command.type === 'buyBay' || command.type === 'buyDrone') && (command.station === east || command.station === south);
    }
    // 双渡口开班前只能在候选屋顶上建站、给大屋顶的站加停机位、给新站配飞机，具体规则见 twin-ferries.ts。
    if (definition.id === 'twin-ferries') return phase === 'setup' && twinFerriesAllows(state, command);
    // 广场地面配送和谷地夜市的选择都在开班前的计划里，不开放别的命令。
    if (definition.id === 'plaza-ground' || definition.id === 'valley-night') return false;
    const stage = definition.id;
    switch (command.type) {
      case 'setRules':
        return stage === 'plaza-relay' ? command.peak === undefined : stage !== 'water-market';
      case 'setDispatchPlan':
      case 'resumeDispatchPlan':
        return stage !== 'water-market' && stage !== 'plaza-relay';
      case 'buyBay':
      case 'buyDrone':
        return phase === 'setup' && stage !== 'rain-shift';
      case 'upgradeGate':
        return phase === 'setup' && stage !== 'water-market';
      case 'hireDispatcher':
        return phase === 'setup' && stage === 'double-peak';
      case 'buyNearestLanding':
        return phase === 'setup' && stage === 'rain-shift';
      case 'buildLandingPad':
        return phase === 'setup' && stage === 'water-market' && landingPadCount(state) === 0 &&
          mapForCity(state.config.city).roofs[command.roof]?.district === 1;
      default:
        return false;
    }
  }

  function canPrioritizeMeal(batch: MealBatch): boolean {
    return phase === 'running' && mealPriority === null && state.step >= batch.opensAt && state.step < batch.closesAt;
  }

  function arrive(): void {
    while (nextOrder < traffic.length) {
      const [tick, merchant, building, portion, prepSteps, line, activity] = traffic[nextOrder]!;
      if (tick !== state.step - definition.startStep) break;
      const order = addOrder(state, { merchant, building, portion, prepSteps, ...(line === undefined ? {} : { line }) });
      if (activity !== undefined) {
        // 列车单按东站活动单处理：到站 30 秒没人取就退，专班飞机优先接。
        order.districtActivity = activity;
        campaign.districtActivity?.orderIds.push(order.id);
      }
      if (order.line === GROUP_MEAL_LINE && mealPriority?.step === order.tOrder) {
        applyCommand(state, { type: 'prioritizeOrder', order: order.id });
      }
      nextOrder += 1;
    }
  }

  function advance(): void {
    // 东站两班车在派单之前先做借出和归还。
    support?.tick();
    // The original campaign probe queued the two-peak orders after the day phase.
    // The later probes placed their fixed traffic before the same phase.
    if (definition.id !== 'double-peak') arrive();
    if (campaign.dispatcher === undefined) switchRuleSet(state);
    else applyDispatcher(state);
    if (definition.id === 'rain-shift' && state.step >= RAIN.start && state.step < EVENING_WINDOW.end) {
      triggeredAt ??= campaign.dispatcher?.triggeredAt ?? null;
    }
    if (definition.id === 'double-peak') arrive();
    for (const stage of DELIVERY_PHASES) stage.run(state);
    state.step += 1;
    for (const goal of goalsForShift) {
      if (state.step !== goal.scoreStep) continue;
      const score = 'line' in goal
        ? scoreLine(state, goal.orderSpan, goal.cutoff, goal.line)
        : 'activity' in goal
          ? scoreActivity(state, goal.orderSpan, goal.cutoff, goal.activity)
          : 'group' in goal && groupOf !== undefined
            ? scoreGroup(state, goal.orderSpan, goal.cutoff, goal.group, groupOf)
            : scoreWindow(state, goal.orderSpan, goal.cutoff, goal.district);
      const result = gradeDoublePeakTarget(score, goal.target);
      scores.set(goal.key, { result, missedCluster: result.passed ? null : missedOrderCluster(state, goal, groupOf) });
    }
    if (definition.id === 'east-trains' && state.step === definition.listed.scoreStep) {
      const { orderSpan, cutoff, district } = definition.listed;
      listedScore = scoreWindow(state, orderSpan, cutoff, district);
    }
    if (state.step !== endStep) return;
    if (definition.id === 'double-peak') {
      const [noon, evening] = definition.goals;
      oldStreet = sumScores(scoreWindow(state, noon.orderSpan, noon.cutoff, 0), scoreWindow(state, evening.orderSpan, evening.cutoff, 0));
    }
    phase = 'complete';
  }

  return {
    definition, orders, state,
    phase: () => phase,
    setPractice(key) {
      const choices = shiftPractices(definition.id);
      if (phase !== 'setup' || orders !== ORIGINAL_ORDERS || choices.length === 0 || (key !== null && !choices.includes(key))) return false;
      if (definition.id === 'valley-night') {
        // 时段只改本次练习。两场雨沿用同一组十张夜市单和八张东坡单，原题计分窗保持固定。
        const normal = definition.airspace;
        const offset = key === 'rainEarly' ? -100 : key === 'rainLate' ? 150 : 0;
        const start = normal.start + offset, end = normal.end + offset;
        state.config.dailyRestriction = { ...normal, start, end };
        if (offset) campaign.business.events = { today: {kind: 'rain', day: 0, start, end}, tomorrow: null };
        else delete campaign.business.events;
      }
      practice = key;
      traffic = key === null ? original : practiceTraffic(state, key, original);
      // 五张回程单提前到达，最后一单的准时窗口关闭就可结算。
      endStep = key === 'ferryReturn' ? definition.startStep + traffic.at(-1)![0] + PROMISE_STEPS + 1 : definition.endStep;
      goalsForShift = definition.goals;
      if (practice && definition.id === 'twin-ferries') {
        // 两岸分开计时。后来的六单也在计分窗内，后续普通单不计分。
        goalsForShift = definition.goals.map((goal, index) => {
          const shop = index === 0 ? TWIN_FERRIES_SHOPS.west : TWIN_FERRIES_SHOPS.east;
          const steps = traffic.slice(0, TWIN_FERRIES_BATCH_ORDERS).filter(t => t[1] === shop).map(t => definition.startStep + t[0]);
          return { ...goal, orderSpan: { start: Math.min(...steps), end: Math.max(...steps) + 1 },
            scoreStep: Math.min(goal.scoreStep, endStep), cutoff: Math.min(goal.cutoff, endStep) };
        });
      }
      return true;
    },
    start() {
      if (phase !== 'setup') return;
      phase = 'running';
      // 返程设备只供这张练习单试用，切换班次、改站位时不更改原机队。
      if (practice === 'ferryReturn') state.equipment.airPickup = true;
      support?.begin();
      groundSupport?.begin();
      valleySupport?.begin();
      while (state.step < definition.previewStep) advance();
    },
    step() {
      if (phase === 'running') advance();
    },
    command(command) {
      if (!commandAllowed(command)) return { ok: false, reason: 'unknownCommand' };
      const result = applyCommand(state, command);
      // Campaign unlock checks restore two presets after a purchase. This shift uses a single strategy throughout.
      if (definition.id === 'plaza-relay' || definition.id === 'east-trains' || definition.id === 'twin-ferries') campaign.ruleSets = null;
      return result;
    },
    commandAllowed,
    prioritizeMealBatch(batchNumber) {
      if (definition.id !== 'meal-rush') return false;
      const batch = definition.mealBatches.find((offer) => offer.batchNumber === batchNumber);
      if (batch === undefined || !canPrioritizeMeal(batch)) return false;
      mealPriority = batch;
      return true;
    },
    view() {
      const goals = goalsForShift.map((goal: Definition['goals'][number]) => {
        const scored = scores.get(goal.key);
        return { ...goal, result: scored?.result ?? null, missedCluster: scored?.missedCluster ?? null };
      });
      const complete = phase === 'complete';
      // 渡口两批仍各计六单。后续的普通单单独统计，只有返程练习要求它们全准时。
      const ferryReturn = practice === 'ferryReturn' ? {
        onTime: scoreWindow(state, {
          start: definition.startStep + FERRY_RETURN_TICK, end: endStep,
        }, state.step, null).onTime,
        total: traffic.length - TWIN_FERRIES_BATCH_ORDERS,
      } : undefined;
      const returnMet = !ferryReturn || ferryReturn.onTime === ferryReturn.total;
      const stretchTarget = definition.stretchTarget;
      // 目标可以有自己的进阶线，没有就用整关的进阶线。
      const stretchLines = goals.map((goal) => 'stretchTarget' in goal && typeof goal.stretchTarget === 'number' ? goal.stretchTarget : stretchTarget);
      const mealBatches = definition.id === 'meal-rush' ? definition.mealBatches.map((batch) => ({
        ...batch, canPrioritize: canPrioritizeMeal(batch), prioritized: mealPriority === batch,
        pending: state.orders.filter((order) => order.line === GROUP_MEAL_LINE && order.tOrder === batch.step &&
          order.status === OrderStatus.Pending).length,
      })) : null;
      let airspace: ChallengeAirspaceView | null = null;
      if (definition.id === 'plaza-relay' || definition.id === 'plaza-ground' || definition.id === 'valley-night') {
        const { start, end, ...area } = definition.id === 'valley-night' ? state.config.dailyRestriction! : definition.airspace;
        airspace = { area, start, end, phase: state.step < start ? 'upcoming' : state.step < end ? 'active' : 'cleared' };
      }
      let listed: ChallengeListedView | null = null;
      if (definition.id === 'east-trains') {
        const { key, district, orderSpan, scoreStep } = definition.listed;
        listed = { key, district, orderSpan, scoreStep, result: listedScore,
          rate: listedScore === null || listedScore.n === 0 ? null : Math.floor(100 * listedScore.onTime / listedScore.n) };
      }
      // 广场地面配送选了补机，开班时才买：开班之前，界面看到的花费和余额已经算上这一架。
      const planned = phase !== 'setup' ? 0 : groundSupport !== null && groundSupport.plan().extraDrone ? groundSupport.extraDronePrice()
        : valleySupport !== null ? valleySupport.cost() : 0;
      return {
        ...(practice ? { practice } : {}),
        ...(ferryReturn ? { ferryReturn } : {}),
        id: definition.id, phase, budget: definition.budget, remainingBudget: definition.budget - campaign.spent - planned,
        stretchTarget, spent: campaign.spent + planned, earned: campaign.income[Math.floor(definition.startStep / DAY_STEPS)] ?? 0,
        goals, oldStreet, triggeredAt, mealBatches, airspace, listed,
        eastTrains: support === null ? null : { plan: support.plan(), lent: support.lent() },
        twinFerries: definition.id === 'twin-ferries' ? twinFerriesView(state) : null,
        plazaGround: groundSupport === null ? null : { plan: groundSupport.plan(), extraDronePrice: groundSupport.extraDronePrice() },
        valleyNight: valleySupport === null ? null : { plan: valleySupport.plan(), prices: valleySupport.prices() },
        passed: complete ? returnMet && goals.every((goal) => goal.result?.passed === true) : null,
        stretch: complete && stretchLines.every((line) => line !== null)
          ? returnMet && goals.every((goal, index) => gradeDoublePeakTarget(goal.result!, stretchLines[index]!).passed) : null,
      };
    },
    eastTrains: support === null ? null : {
      plan: () => support.plan(),
      setPlan: (change) => phase === 'setup' && support.setPlan(change),
    },
    plazaGround: groundSupport === null ? null : {
      plan: () => groundSupport.plan(),
      setPlan: (change) => phase === 'setup' && groundSupport.setPlan(change),
    },
    valleyNight: valleySupport === null ? null : {
      plan: () => valleySupport.plan(),
      setPlan: (change) => phase === 'setup' && valleySupport.setPlan(change),
    },
  };
}

/** 创建会话的选项。orders 是订单编号，缺省是 0，也就是关卡原来的固定订单。 */
export interface ChallengeOptions {
  readonly orders?: number;
}

export function createChallenge(id: ChallengeId, { orders = ORIGINAL_ORDERS }: ChallengeOptions = {}): ChallengeSession {
  const definition = CHALLENGES.find((stage) => stage.id === id);
  if (definition === undefined) throw new RangeError(`unknown challenge ${id}`);
  return createSession(definition, orders);
}

export function createDoublePeakChallenge({ orders = ORIGINAL_ORDERS }: ChallengeOptions = {}): DoublePeakChallenge {
  return createSession(DOUBLE_PEAK_CHALLENGE, orders);
}

export function createFirstShiftChallenge({ orders = ORIGINAL_ORDERS }: ChallengeOptions = {}): FirstShiftChallenge {
  return createSession(FIRST_SHIFT_CHALLENGE, orders);
}

export function createEastTrainsChallenge({ orders = ORIGINAL_ORDERS }: ChallengeOptions = {}): EastTrainsChallenge {
  const challenge = createSession(EAST_TRAINS_CHALLENGE, orders);
  if (challenge.eastTrains === null) throw new Error('the east trains session has no controls');
  return challenge as EastTrainsChallenge;
}

export function createTwinFerriesChallenge({ orders = ORIGINAL_ORDERS }: ChallengeOptions = {}): TwinFerriesChallenge {
  return createSession(TWIN_FERRIES_CHALLENGE, orders);
}

export function createValleyNightChallenge({ orders = ORIGINAL_ORDERS }: ChallengeOptions = {}): ValleyNightChallenge {
  const challenge = createSession(VALLEY_NIGHT_CHALLENGE, orders);
  if (challenge.valleyNight === null) throw new Error('the valley night session has no controls');
  return challenge as ValleyNightChallenge;
}

export function createPlazaGroundChallenge({ orders = ORIGINAL_ORDERS }: ChallengeOptions = {}): PlazaGroundChallenge {
  const challenge = createSession(PLAZA_GROUND_CHALLENGE, orders);
  if (challenge.plazaGround === null) throw new Error('the plaza ground session has no controls');
  return challenge as PlazaGroundChallenge;
}
