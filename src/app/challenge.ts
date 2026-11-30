import {
  DAY_STEPS, EVENING_WINDOW, GROUP_MEAL_LINE, OrderStatus, PROMISE_STEPS, STEP_PHASES, addOrder, applyCommand, applyDispatcher,
  createState, fleetOf, landingPadCount, mapForCity, orderPromiseSteps, peakWindow, refreshShops, summaryStep, switchRuleSet,
  unlock, windowStats,
} from '../core/index.ts';
import type { Command, CommandResult, DispatchPlan, SimState } from '../core/index.ts';
import { DOUBLE_PEAK_TRAFFIC, MEAL_RUSH_TRAFFIC, PLAZA_RELAY_TRAFFIC, RAIN_SHIFT_TRAFFIC, WATER_MARKET_TRAFFIC } from './challenge-traffic.ts';
import type { ChallengeArrival } from './challenge-traffic.ts';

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

export const CHALLENGES = [DOUBLE_PEAK_CHALLENGE, WATER_MARKET_CHALLENGE, RAIN_SHIFT_CHALLENGE, MEAL_RUSH_CHALLENGE, PLAZA_RELAY_CHALLENGE] as const;
export type ChallengeDefinition = (typeof CHALLENGES)[number];
export type ChallengeId = ChallengeDefinition['id'];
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

export type ChallengeGoalView<Definition extends ChallengeDefinition = ChallengeDefinition> =
  Definition['goals'][number] & {
    readonly result: DoublePeakGoalResult | null;
    readonly missedCluster: ChallengeMissedCluster | null;
  };
export type DoublePeakGoalView = ChallengeGoalView<typeof DOUBLE_PEAK_CHALLENGE>;

export interface ChallengeView<Definition extends ChallengeDefinition = ChallengeDefinition> {
  readonly id: Definition['id'];
  readonly phase: ChallengePhase;
  readonly budget: number;
  readonly remainingBudget: number;
  readonly stretchTarget: Definition['stretchTarget'];
  readonly spent: number;
  readonly earned: number;
  readonly goals: readonly ChallengeGoalView<Definition>[];
  readonly oldStreet: DoublePeakScore | null;
  readonly passed: boolean | null;
  readonly stretch: boolean | null;
  readonly triggeredAt: number | null;
  readonly mealBatches: readonly MealBatchView[] | null;
  readonly airspace: ChallengeAirspaceView | null;
}

export type DoublePeakView = ChallengeView<typeof DOUBLE_PEAK_CHALLENGE>;

export interface Challenge<Definition extends ChallengeDefinition = ChallengeDefinition> {
  readonly definition: Definition;
  readonly state: SimState;
  phase(): ChallengePhase;
  start(): void;
  step(): void;
  commandAllowed(command: Command): boolean;
  command(command: Command): CommandResult;
  prioritizeMealBatch(batchNumber: MealBatchNumber): boolean;
  view(): ChallengeView<Definition>;
}

export type DoublePeakChallenge = Challenge<typeof DOUBLE_PEAK_CHALLENGE>;

const TRAFFIC: Readonly<Record<ChallengeId, readonly ChallengeArrival[]>> = {
  'double-peak': DOUBLE_PEAK_TRAFFIC,
  'water-market': WATER_MARKET_TRAFFIC,
  'rain-shift': RAIN_SHIFT_TRAFFIC,
  'meal-rush': MEAL_RUSH_TRAFFIC,
  'plaza-relay': PLAZA_RELAY_TRAFFIC,
};

function busiestDestinations(arrivals: readonly ChallengeArrival[], limit: number): number[] {
  const counts = new Map<number, number>();
  for (const [, , building] of arrivals) counts.set(building, (counts.get(building) ?? 0) + 1);
  return [...counts].sort(([a, aCount], [b, bCount]) => bCount - aCount || a - b)
    .slice(0, limit).map(([building]) => building);
}

/** Show early and late market stops, meal drop-offs, and the busiest scored stops elsewhere. */
export function challengeDeliveryHotspots(definition: ChallengeDefinition): number[] {
  const { buildings } = mapForCity(definition.city);
  const traffic = TRAFFIC[definition.id];
  if (definition.id === 'meal-rush') {
    return [...new Set(traffic.filter((arrival) => arrival[5] === GROUP_MEAL_LINE).map((arrival) => arrival[2]))];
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

function prepareState(definition: ChallengeDefinition): SimState {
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

function scoreLine(state: SimState, orderSpan: { readonly start: number; readonly end: number }, cutoff: number, line: number): DoublePeakScore {
  const { start, end } = orderSpan;
  const scores = { n: 0, onTime: 0, late: 0, cancelled: 0, pending: 0 };
  for (const order of state.orders) {
    if (order.line !== line || order.tOrder < start || order.tOrder >= end) continue;
    scores.n += 1;
    if (order.tDeliver >= 0 && order.tDeliver < cutoff) {
      if (order.tDeliver - order.tOrder <= orderPromiseSteps(order)) scores.onTime += 1;
      else scores.late += 1;
    } else if (order.tCancel >= 0 && order.tCancel < cutoff) scores.cancelled += 1;
    else scores.pending += 1;
  }
  return scores;
}

function retryWindow(goal: ChallengeDefinition['goals'][number], tick: number): ChallengeMissedCluster['orderSpan'] {
  const { start, end } = goal.orderSpan;
  if (goal.key === 'meal-contract') return { start: tick, end: tick };
  if (goal.key === 'market-peak') return tick < MARKET_LATE_ORDERS_START
    ? { start, end: MARKET_LATE_ORDERS_START }
    : { start: MARKET_LATE_ORDERS_START, end };
  const hour = DAY_STEPS / 12;
  const first = start + Math.floor((tick - start) / hour) * hour;
  return { start: first, end: Math.min(first + hour, end) };
}

function missedOrderCluster(state: SimState, goal: ChallengeDefinition['goals'][number]): ChallengeMissedCluster | null {
  const groups = new Map<string, ChallengeMissedCluster>();
  const { start, end } = goal.orderSpan;
  const market = goal.key === 'market-peak' ? mapForCity(state.config.city).districts[1]! : null;
  for (const order of state.orders) {
    if (order.tOrder < start || order.tOrder >= end) continue;
    if (goal.district !== null && goal.district !== order.district) continue;
    if ('line' in goal && goal.line !== order.line) continue;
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

const DELIVERY_PHASES = STEP_PHASES.filter((phase) =>
  phase.name !== 'daily' && phase.name !== 'arrivals' && phase.name !== 'tips',
);

function createSession<Definition extends ChallengeDefinition>(definition: Definition): Challenge<Definition> {
  const state = prepareState(definition);
  const campaign = state.campaign!;
  const traffic = TRAFFIC[definition.id];
  const scores = new Map<ChallengeGoalKey, { result: DoublePeakGoalResult; missedCluster: ChallengeMissedCluster | null }>();
  let phase: ChallengePhase = 'setup';
  let nextOrder = 0;
  let triggeredAt: number | null = null;
  let oldStreet: DoublePeakScore | null = null;
  let mealPriority: MealBatch | null = null;

  function commandAllowed(command: Command): boolean {
    if (phase === 'complete' || definition.id === 'meal-rush') return false;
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
      const [tick, merchant, building, portion, prepSteps, line] = traffic[nextOrder]!;
      if (tick !== state.step - definition.startStep) break;
      const order = addOrder(state, { merchant, building, portion, prepSteps, ...(line === undefined ? {} : { line }) });
      if (order.line === GROUP_MEAL_LINE && mealPriority?.step === order.tOrder) {
        applyCommand(state, { type: 'prioritizeOrder', order: order.id });
      }
      nextOrder += 1;
    }
  }

  function advance(): void {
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
    for (const goal of definition.goals) {
      if (state.step !== goal.scoreStep) continue;
      const score = 'line' in goal
        ? scoreLine(state, goal.orderSpan, goal.cutoff, goal.line)
        : scoreWindow(state, goal.orderSpan, goal.cutoff, goal.district);
      const result = gradeDoublePeakTarget(score, goal.target);
      scores.set(goal.key, { result, missedCluster: result.passed ? null : missedOrderCluster(state, goal) });
    }
    if (state.step !== definition.endStep) return;
    if (definition.id === 'double-peak') {
      const [noon, evening] = definition.goals;
      oldStreet = sumScores(scoreWindow(state, noon.orderSpan, noon.cutoff, 0), scoreWindow(state, evening.orderSpan, evening.cutoff, 0));
    }
    phase = 'complete';
  }

  return {
    definition, state,
    phase: () => phase,
    start() {
      if (phase !== 'setup') return;
      phase = 'running';
      while (state.step < definition.previewStep) advance();
    },
    step() {
      if (phase === 'running') advance();
    },
    command(command) {
      if (!commandAllowed(command)) return { ok: false, reason: 'unknownCommand' };
      const result = applyCommand(state, command);
      // Campaign unlock checks restore two presets after a purchase. This shift uses a single strategy throughout.
      if (definition.id === 'plaza-relay') campaign.ruleSets = null;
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
      const goals = definition.goals.map((goal: Definition['goals'][number]) => {
        const scored = scores.get(goal.key);
        return { ...goal, result: scored?.result ?? null, missedCluster: scored?.missedCluster ?? null };
      });
      const complete = phase === 'complete';
      const stretchTarget = definition.stretchTarget;
      const mealBatches = definition.id === 'meal-rush' ? definition.mealBatches.map((batch) => ({
        ...batch, canPrioritize: canPrioritizeMeal(batch), prioritized: mealPriority === batch,
        pending: state.orders.filter((order) => order.line === GROUP_MEAL_LINE && order.tOrder === batch.step &&
          order.status === OrderStatus.Pending).length,
      })) : null;
      let airspace: ChallengeAirspaceView | null = null;
      if (definition.id === 'plaza-relay') {
        const { start, end, ...area } = definition.airspace;
        airspace = { area, start, end, phase: state.step < start ? 'upcoming' : state.step < end ? 'active' : 'cleared' };
      }
      return {
        id: definition.id, phase, budget: definition.budget, remainingBudget: definition.budget - campaign.spent,
        stretchTarget, spent: campaign.spent, earned: campaign.income[Math.floor(definition.startStep / DAY_STEPS)] ?? 0,
        goals, oldStreet, triggeredAt, mealBatches, airspace,
        passed: complete ? goals.every((goal) => goal.result?.passed === true) : null,
        stretch: complete && stretchTarget !== null
          ? goals.every((goal) => gradeDoublePeakTarget(goal.result!, stretchTarget).passed) : null,
      };
    },
  };
}

export function createChallenge(id: ChallengeId): Challenge {
  const definition = CHALLENGES.find((stage) => stage.id === id);
  if (definition === undefined) throw new RangeError(`unknown challenge ${id}`);
  return createSession(definition);
}

export function createDoublePeakChallenge(): DoublePeakChallenge {
  return createSession(DOUBLE_PEAK_CHALLENGE);
}
