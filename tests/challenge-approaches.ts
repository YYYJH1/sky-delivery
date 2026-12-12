// 各关的代表做法：取自各关校准记录里原来那套订单（编号 0）的已知解法，再加上开局配置。每个代表做法在编号 0 上都能通关。
// 更换订单组的编号表按它们核对：至少一种做法能通关的编号才留下。校准脚本和 challenge-orders 的测试共用这份定义。
// 每个做法由开班前的操作和值班时的操作组成，在编号对应的订单上从开班前的局面跑到结束。
import {
  createChallenge, createEastTrainsChallenge, createFirstShiftChallenge, createPlazaGroundChallenge, createTwinFerriesChallenge, createValleyNightChallenge,
} from '../src/app/index.ts';
import { fleetOf } from '../src/core/index.ts';
import type { Command, CommandResult, SimState } from '../src/core/index.ts';

/** 十个题面的会话共有的部分，做法只用这些。 */
export interface Session {
  readonly orders: number;
  readonly definition: { readonly startStep: number; readonly airspace?: { readonly end: number } };
  readonly state: SimState;
  readonly eastTrains?: { setPlan(change: Record<string, unknown>): boolean } | null;
  readonly plazaGround?: { setPlan(change: Record<string, unknown>): boolean } | null;
  readonly valleyNight?: { setPlan(change: Record<string, unknown>): boolean } | null;
  start(): void;
  step(): void;
  phase(): string;
  command(command: Command): CommandResult;
  prioritizeMealBatch(batchNumber: 1 | 2): boolean;
  view(): {
    readonly passed: boolean | null;
    readonly stretch: boolean | null;
    readonly goals: readonly { readonly result: { readonly n: number; readonly onTime: number; readonly required: number; readonly passed: boolean } | null }[];
  };
}

export interface Approach {
  readonly name: string;
  /** 开班前的操作。返回 false 表示有一步被拒绝，这个做法在这个编号上用不了。 */
  readonly prepare: (challenge: Session) => boolean;
  /** 开班后每一步之前调用，做值班时的操作。 */
  readonly during?: (challenge: Session) => void;
}

export interface StageApproaches {
  readonly id: string;
  readonly make: (orders: number) => Session;
  /** 第一个是开局配置：什么都不买、不换卡、不改选择。其余是代表做法。 */
  readonly approaches: readonly Approach[];
}

export interface ApproachResult {
  readonly passed: boolean;
  readonly stretch: boolean;
  readonly onTime: number;
  readonly total: number;
  /** 各目标的准时单数减通关线要求的单数，负数是差几单。 */
  readonly margins: readonly number[];
}

const asSession = (challenge: unknown): Session => challenge as Session;

/** 依次执行命令，有一条被拒绝就返回 false。 */
const commands = (...list: readonly Command[]): ((challenge: Session) => boolean) => (challenge) => list.every((command) => challenge.command(command).ok);

/** 有的做法由几段组成，依次执行，有一段返回 false 就返回 false。 */
const all = (...steps: readonly ((challenge: Session) => boolean)[]): ((challenge: Session) => boolean) => (challenge) => steps.every((step) => step(challenge));

const START: Approach = { name: '开局配置', prepare: () => true };

// ---- 午晚双高峰：换卡，调度员加预案，补大学城机队并升起降口 ----

const RULES = { select: 'deadline', zone: 'global', pool: 'any' } as const;
const OFFICE_RULES = { ...RULES, select: 'prioOffice' } as const;
const CAMPUS_RULES = { ...RULES, select: 'prioCampus' } as const;
const NOON_OFFICE = { type: 'setRules', peak: 'noon', rules: { select: 'prioOffice' } } as const;
const EVENING_CAMPUS = { type: 'setRules', peak: 'evening', rules: { select: 'prioCampus' } } as const;
const BACKLOG_FALLBACK = { backlog: 16, select: 'roundtrip' } as const;
const DISPATCHER_PLANS = [
  { rules: RULES, fallback: null }, { rules: OFFICE_RULES, fallback: BACKLOG_FALLBACK }, { rules: OFFICE_RULES, fallback: null },
  { rules: CAMPUS_RULES, fallback: BACKLOG_FALLBACK }, { rules: CAMPUS_RULES, fallback: null },
] as const;

const DOUBLE_PEAK: readonly Approach[] = [
  START,
  { name: '只换午高峰的片区优先卡', prepare: commands(NOON_OFFICE) },
  { name: '午晚高峰各换片区优先卡', prepare: commands(NOON_OFFICE, EVENING_CAMPUS) },
  {
    name: '招聘调度员并安排预案',
    prepare: commands({ type: 'hireDispatcher' }, ...DISPATCHER_PLANS.map((entry, period): Command => ({ type: 'setDispatchPlan', period, plan: entry }))),
  },
  {
    name: '补大学城机队并升起降口',
    prepare: commands(NOON_OFFICE, EVENING_CAMPUS, { type: 'buyBay', station: 2 }, { type: 'buyDrone', station: 2 }, { type: 'upgradeGate', station: 2 }),
  },
];

// ---- 渡口下午场：在集市的一座屋顶上建起降点，配无人机 ----

/** 买一架无人机，这一站停机位满了先加一个。 */
function buyDrone(challenge: Session, station: number): boolean {
  if (challenge.state.stations[station]!.bays <= fleetOf(challenge.state, station) && !challenge.command({ type: 'buyBay', station }).ok) return false;
  return challenge.command({ type: 'buyDrone', station }).ok;
}

/** 在屋顶上建起降点，配 drones 架，oldStreet 为真时给老街的站再补一架。 */
const landingPad = (roof: number, drones: number, oldStreet: boolean) => (challenge: Session): boolean => {
  const built = challenge.command({ type: 'buildLandingPad', roof });
  if (!built.ok) return false;
  for (let i = 0; i < drones; i++) if (!buyDrone(challenge, built.id)) return false;
  return !oldStreet || buyDrone(challenge, 0);
};

const WATER_MARKET: readonly Approach[] = [
  START,
  { name: '近店屋顶配两架，老街补一架', prepare: landingPad(3, 2, true) },
  { name: '低价屋顶配三架', prepare: landingPad(5, 3, false) },
];

// ---- 雨中晚班：晚高峰的积压预案，升起降口，就近降落 ----

const backlogPlan = (backlog: number): Command => ({
  type: 'setDispatchPlan', period: 3, plan: { rules: CAMPUS_RULES, fallback: { backlog, select: 'roundtrip' } },
});

const RAIN_SHIFT: readonly Approach[] = [
  START,
  { name: '积压满 18 单切短程优先', prepare: commands(backlogPlan(18)) },
  { name: '起降口和预案', prepare: commands({ type: 'upgradeGate', station: 2 }, backlogPlan(16)) },
  { name: '就近降落和预案', prepare: commands({ type: 'buyNearestLanding' }, backlogPlan(16)) },
];

// ---- 团餐交接：给一批团餐安排专班 ----

/** 第 batch 批团餐开放安排专班的第一步。 */
const MEAL_OPENS = [450, 680] as const;

const MEAL_RUSH: readonly Approach[] = [
  START,
  { name: '第一批安排专班', prepare: () => true, during: (c) => { if (c.state.step === MEAL_OPENS[0]) c.prioritizeMealBatch(1); } },
  { name: '第二批安排专班', prepare: () => true, during: (c) => { if (c.state.step === MEAL_OPENS[1]) c.prioritizeMealBatch(2); } },
];

// ---- 广场接驳：给写字楼站补机或升起降口，解禁时改短程优先 ----

const ROUNDTRIP = { type: 'setRules', rules: { select: 'roundtrip' } } as const;
/** 限飞解除的那一步改成短程优先。 */
const atLift = (challenge: Session): void => {
  if (challenge.state.step === challenge.definition.airspace!.end) challenge.command(ROUNDTRIP);
};

const PLAZA_RELAY: readonly Approach[] = [
  START,
  { name: '给写字楼站补一架无人机', prepare: commands({ type: 'buyDrone', station: 1 }) },
  { name: '解禁时改短程优先', prepare: () => true, during: atLift },
  { name: '升级写字楼站的起降口', prepare: commands({ type: 'upgradeGate', station: 1 }) },
  { name: '补一架并在解禁时改短程优先', prepare: commands({ type: 'buyDrone', station: 1 }), during: atLift },
];

// ---- 老街首班：换时限优先，补一个停机位和一架无人机 ----

const DEADLINE = { type: 'setRules', rules: { select: 'deadline' } } as const;
const EXTRA_BAY_AND_DRONE: readonly Command[] = [{ type: 'buyBay', station: 0 }, { type: 'buyDrone', station: 0 }];

const FIRST_SHIFT: readonly Approach[] = [
  START,
  { name: '换时限优先', prepare: commands(DEADLINE) },
  { name: '补一个停机位和一架无人机', prepare: commands(...EXTRA_BAY_AND_DRONE) },
  { name: '时限优先加补一架', prepare: commands(DEADLINE, ...EXTRA_BAY_AND_DRONE) },
];

// ---- 东站两班车：东站留机，向南岸借机，给东站或南岸补一架 ----

const EAST = 1;
const SOUTH = 2;
const plan = (change: Record<string, unknown>) => (challenge: Session): boolean => challenge.eastTrains!.setPlan(change);
/** 给东站或南岸站补一架：先加停机位再买无人机。 */
const extraDrone = (station: number) => commands({ type: 'buyBay', station }, { type: 'buyDrone', station });

const EAST_TRAINS: readonly Approach[] = [
  START,
  { name: '东站留机', prepare: plan({ staging: true }) },
  { name: '只给东站补一架', prepare: extraDrone(EAST) },
  { name: '留机加东站补一架', prepare: all(plan({ staging: true }), extraDrone(EAST)) },
  { name: '留机加南岸补一架', prepare: all(plan({ staging: true }), extraDrone(SOUTH)) },
  { name: '留机，借一架只接第二班', prepare: plan({ staging: true, loanCount: 1, loanTrains: 'second' }) },
  { name: '留机，借一架两班都接', prepare: plan({ staging: true, loanCount: 1, loanTrains: 'both' }) },
  { name: '借两架两班都接，南岸补一架', prepare: all(plan({ loanCount: 2, loanTrains: 'both' }), extraDrone(SOUTH)) },
];

// ---- 双渡口：在候选屋顶上建站配机 ----

/** 在屋顶上建站，配 drones 架。 */
const site = (roof: number, drones: number) => (challenge: Session): boolean => {
  const built = challenge.command({ type: 'buildStation', roof });
  if (!built.ok) return false;
  for (let i = 0; i < drones; i++) if (!buyDrone(challenge, built.id)) return false;
  return true;
};

// 取自校准记录里原来那套订单的全部六种通关做法。建站的先后取花费最低的一种：先大屋顶，再东岸，最后西岸。
const TWIN_FERRIES: readonly Approach[] = [
  START,
  { name: '集中 大屋顶 2 配三架', prepare: site(2, 3) },
  { name: '集中 大屋顶 2 配四架', prepare: site(2, 4) },
  { name: '两岸各配 东岸屋顶 5 配两架，西岸屋顶 1 配两架', prepare: all(site(5, 2), site(1, 2)) },
  { name: '混合 大屋顶 2 配两架，西岸屋顶 1 配一架', prepare: all(site(2, 2), site(1, 1)) },
  { name: '混合 大屋顶 2 配两架，东岸屋顶 3 配一架', prepare: all(site(2, 2), site(3, 1)) },
  { name: '混合 大屋顶 2 配两架，东岸屋顶 5 配一架', prepare: all(site(2, 2), site(5, 1)) },
];

// ---- 广场地面配送：派单方式二选一，补不补一架无人机 ----

const ground = (mode: string, extra: boolean) => (challenge: Session): boolean => challenge.plazaGround!.setPlan({ mode, extraDrone: extra });

const PLAZA_GROUND: readonly Approach[] = [
  START,
  { name: '按预计送达派单加补机', prepare: ground('eta', true) },
  { name: '限飞时只接广场内订单', prepare: ground('reserveDuringRestriction', false) },
  { name: '限飞时只接广场内订单加补机', prepare: ground('reserveDuringRestriction', true) },
];

// ---- 谷地夜市：车库的路口，派单方式，准备预算买什么 ----

const valley = (plan: Record<string, unknown>) => (challenge: Session): boolean => challenge.valleyNight!.setPlan(plan);

// 取自校准记录里原来那套订单的通关做法：车库都建在南口，北口只有加买一辆车才通关
const VALLEY_NIGHT: readonly Approach[] = [
  START,
  { name: '南口，充电站', prepare: valley({ station: 'near', reach: 'transfer' }) },
  { name: '南口，车加充电站', prepare: valley({ station: 'near', extraVehicle: true, reach: 'transfer' }) },
  { name: '南口，货运无人机', prepare: valley({ station: 'near', reach: 'cargo' }) },
  { name: '南口，限飞时只接夜市内订单，货运无人机', prepare: valley({ station: 'near', mode: 'reserveDuringRestriction', reach: 'cargo' }) },
  { name: '北口，限飞时只接夜市内订单，车加充电站', prepare: valley({ station: 'far', mode: 'reserveDuringRestriction', extraVehicle: true, reach: 'transfer' }) },
];

/** 十个题面，顺序同地图册：老街首班，六关，双渡口，广场地面配送，谷地夜市。 */
export const STAGE_APPROACHES: readonly StageApproaches[] = [
  { id: 'first-shift', make: (orders) => asSession(createFirstShiftChallenge({ orders })), approaches: FIRST_SHIFT },
  { id: 'double-peak', make: (orders) => asSession(createChallenge('double-peak', { orders })), approaches: DOUBLE_PEAK },
  { id: 'water-market', make: (orders) => asSession(createChallenge('water-market', { orders })), approaches: WATER_MARKET },
  { id: 'rain-shift', make: (orders) => asSession(createChallenge('rain-shift', { orders })), approaches: RAIN_SHIFT },
  { id: 'meal-rush', make: (orders) => asSession(createChallenge('meal-rush', { orders })), approaches: MEAL_RUSH },
  { id: 'plaza-relay', make: (orders) => asSession(createChallenge('plaza-relay', { orders })), approaches: PLAZA_RELAY },
  { id: 'east-trains', make: (orders) => asSession(createEastTrainsChallenge({ orders })), approaches: EAST_TRAINS },
  { id: 'twin-ferries', make: (orders) => asSession(createTwinFerriesChallenge({ orders })), approaches: TWIN_FERRIES },
  { id: 'plaza-ground', make: (orders) => asSession(createPlazaGroundChallenge({ orders })), approaches: PLAZA_GROUND },
  { id: 'valley-night', make: (orders) => asSession(createValleyNightChallenge({ orders })), approaches: VALLEY_NIGHT },
];

/** 在这个编号的订单上跑一个做法，从开班前跑到结束。开班前的操作被拒绝时返回 null。 */
export function runApproach(stage: StageApproaches, orders: number, approach: Approach): ApproachResult | null {
  const challenge = stage.make(orders);
  if (!approach.prepare(challenge)) return null;
  challenge.start();
  while (challenge.phase() === 'running') {
    approach.during?.(challenge);
    challenge.step();
  }
  const view = challenge.view();
  const goals = view.goals.map((goal) => goal.result!);
  return {
    passed: view.passed === true, stretch: view.stretch === true,
    onTime: goals.reduce((sum, goal) => sum + goal.onTime, 0), total: goals.reduce((sum, goal) => sum + goal.n, 0),
    margins: goals.map((goal) => goal.onTime - goal.required),
  };
}

/** 一个编号上开局配置和全部代表做法的结果，下标同 stage.approaches。被拒绝的做法是 null。 */
export function runAll(stage: StageApproaches, orders: number): readonly (ApproachResult | null)[] {
  return stage.approaches.map((approach) => runApproach(stage, orders, approach));
}
