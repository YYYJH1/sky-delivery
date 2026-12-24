// 地图人物的状态一行、点人物打开的纸条，以及东站两班车结束后的反馈句。
// 林晓、何晴、孟川跟随班次，周岚和许宁使用改装与采购面板的实时报价。
// 全是纯函数，只读游戏状态，不碰 DOM，不读系统时钟，输出只由状态和参数决定，测试可以直接调用。
import type { DistrictIndex } from '../content/strings.ts';
import { STR, districtName, fmt, stationNumeral } from '../content/strings.ts';
import {
  DAY_STEPS, DISTRICT_ACTIVITIES, DISTRICT_CAMPUS, DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET, GROUP_MEAL_LINE, PROMISE_STEPS, SOUTH_MARKET_FAIR, WEEKEND_MARKET, weekendWaves,
  activeDistrictActivity, activeDistrictActivityCrew, activeWeekSupport, businessSchedule, dayOf, groundDuty, groundDutyStation, districtActivityWaves, eastTrainWindows, isLandingPad,
  districtActivityRecords, operatingWeekSupportPlan, orderById, orderPromiseSteps, peakWindow, reservesDistrictActivityCrew, resultStep, scoreActivityBatches,
} from '../core/index.ts';
import type { DistrictActivity, DistrictActivityBatch, EastTrain, Order, SimState } from '../core/index.ts';
import { activityRecordOn, clerkStation, eastTrainActivity, mealPackerPost, mechanicStation, procurementStation, settledPackerActivity, stationAttendantStation } from '../render/scene.ts';
import type { EastTrainDay, StaffFrame, StaffId } from '../render/scene.ts';
import { clockText } from './schedule.ts';

const TEXT = STR.staff.status;

// ---- 远近 ----

/**
 * 现在是不是全城总览：没有选「查看本区」，并且玩家能切到本区。只开了一个片区（或者水乡）时没有「查看本区」，
 * 镜头本来就在近处，人物的名牌照常显示。
 */
export function staffOverview(focusedDistrict: number | null, canFocusDistricts: boolean): boolean {
  return focusedDistrict === null && canFocusDistricts;
}

// ---- 林晓 ----

/** 林晓今天的一件事：在哪座站留机，什么时候留，现在在岗几架，点他时开哪一张纸条。 */
interface CrewEvent {
  readonly paper: StaffPaper;
  readonly supportDistrict?: number;
  readonly station: number;
  /** 留机的时间段，绝对步，含两端。 */
  readonly windows: readonly { readonly start: number; readonly end: number }[];
  /** 现在在岗的飞机数，不在岗为 0。 */
  readonly onDuty: number;
  /** 这件事已经办完，不会再有留机。 */
  readonly settled: boolean;
}

/** 今天带专班的那场活动：片区，做法，出机的站，办完没有。 */
interface CrewActivity extends Pick<DistrictActivity, 'district' | 'mode'> {
  readonly train?: EastTrain | undefined;
  readonly station: number;
  readonly settled: boolean;
}

/**
 * 今天带专班的那场活动。预约还在 campaign.districtActivity 里并且是今天的就取预约。玩家在活动结算之后马上预约了明天的活动，
 * 槽里已经换成明天的预约时，取活动记录里今天的那一条，它一定已经办完。今天没有带专班的活动时为 null。
 */
function crewActivityToday(state: SimState, day: number): CrewActivity | null {
  const activity = state.campaign?.districtActivity;
  if (activity !== undefined && activity.day === day) {
    return activity.crew === null ? null : { district: activity.district, mode: activity.mode, train: activity.crew.train, station: activity.crew.station, settled: activity.result !== null };
  }
  const record = activityRecordOn(state, day);
  return record?.crew == null ? null : { district: record.district, mode: record.mode, train: record.crew.train, station: record.crew.station, settled: true };
}

/** 今天的片区活动专班：社团接力的专班，东站两班车的站前留机。只有这两种活动留机。 */
function activityCrewEvent(state: SimState, day: number): CrewEvent | null {
  const activity = crewActivityToday(state, day);
  if (activity === null || !reservesDistrictActivityCrew(activity.mode)) return null;
  // 出机的站已经退回，就没有留机这回事
  if (state.stations[activity.station]?.removed !== false) return null;
  const base = day * DAY_STEPS;
  const batches = districtActivityWaves(activity);
  const first = batches[0];
  const last = batches[batches.length - 1];
  if (first === undefined || last === undefined) return null;
  let windows: CrewEvent['windows'];
  if (activity.district === DISTRICT_EAST_STATION) {
    windows = eastTrainWindows(activity.train).map(({ start, end }) => ({ start: base + start, end: base + end }));
  } else if (activity.district === DISTRICT_CAMPUS) {
    windows = [{ start: base + first.tick - DISTRICT_ACTIVITIES[DISTRICT_CAMPUS].crewLead, end: base + last.tick + PROMISE_STEPS }];
  } else {
    return null;
  }
  return {
    paper: { kind: 'activity', district: activity.district },
    station: activity.station,
    windows,
    onDuty: activeDistrictActivityCrew(state)?.drones.length ?? 0,
    settled: activity.settled,
  };
}

/** 今天的经营周支援：在重点片区的高峰里，指定的站留出飞机。 */
function weekSupportEvent(state: SimState, day: number): CrewEvent | null {
  const plan = operatingWeekSupportPlan(state, day);
  if (plan === null || state.stations[plan.station]?.removed !== false) return null;
  const span = peakWindow(plan.day, plan.peak);
  return { paper: { kind: 'week' }, supportDistrict: plan.district, station: plan.station, windows: [{ start: span.start, end: span.end - 1 }], onDuty: activeWeekSupport(state)?.drones.length ?? 0, settled: false };
}

/** 站点现有的叫法：「二号站」，起降点是「二号起降点」。 */
function stationName(state: SimState, station: number): string {
  return fmt(isLandingPad(state, station) ? STR.hud.card.padTitle : STR.hud.card.title, { station: stationNumeral(station + 1) });
}

/** 林晓这一刻在办哪件事：正在办，等着办（最近的下一段从哪一步开始），都办完了（最后办完的那件）。今天什么事也没有时为 null。 */
type AttendantNow =
  | { readonly phase: 'working'; readonly event: CrewEvent }
  | { readonly phase: 'waiting'; readonly event: CrewEvent; readonly start: number }
  | { readonly phase: 'done'; readonly event: CrewEvent };

function attendantNow(state: SimState): AttendantNow | null {
  const day = dayOf(state.step);
  const events = [activityCrewEvent(state, day), weekSupportEvent(state, day)].filter((event): event is CrewEvent => event !== null);
  if (events.length === 0) return null;
  const working = events.find((event) => !event.settled && event.onDuty > 0);
  if (working !== undefined) return { phase: 'working', event: working };
  let next: { readonly event: CrewEvent; readonly start: number } | null = null;
  for (const event of events) {
    if (event.settled) continue;
    for (const slot of event.windows) {
      if (slot.start > state.step && (next === null || slot.start < next.start)) next = { event, start: slot.start };
    }
  }
  if (next !== null) return { phase: 'waiting', ...next };
  // 都办完了：看最后办完的那件
  const lastEnd = (event: CrewEvent): number => Math.max(...event.windows.map((slot) => slot.end));
  const last = events.reduce((a, b) => (lastEnd(b) > lastEnd(a) ? b : a));
  return { phase: 'done', event: last };
}

/**
 * 林晓的状态一行：今天有专班或支援时，没到时间写几点起在哪座站留机，进行中写哪座站专班几架，都办完写已收班。
 * 今天没有专班和支援，或者他没有出现时为 null。活动和支援都有时，先看正在办的，再看最近的下一段。
 */
export function stationAttendantLine(state: SimState): string | null {
  if (stationAttendantStation(state) === null) return null;
  const now = attendantNow(state);
  if (now === null) return null;
  if (now.phase === 'done') return TEXT.attendantDone;
  const station = stationName(state, now.event.station);
  const support = now.event.supportDistrict;
  if (support !== undefined) {
    const district = districtName(support as DistrictIndex);
    return now.phase === 'working'
      ? fmt(TEXT.supportWorking, { station, district, count: now.event.onDuty })
      : fmt(TEXT.supportWaiting, { time: clockText(now.start), station, district });
  }
  return now.phase === 'working'
    ? fmt(TEXT.attendantWorking, { station, count: now.event.onDuty })
    : fmt(TEXT.attendantWaiting, { time: clockText(now.start), station });
}

// ---- 何晴 ----

/** 订单是不是在承诺时间内送到的。 */
function onTime(order: Order): boolean {
  return order.tDeliver >= 0 && order.tDeliver - order.tOrder <= orderPromiseSteps(order);
}

/** 何晴今天要出的餐：每一批的出餐时刻（一天里的步）和份数，已经发出的订单编号，和一共要发出多少份。 */
interface MealPlan {
  readonly batches: readonly { readonly tick: number; readonly count: number }[];
  readonly orderIds: readonly number[];
  readonly expected: number;
  /** 片区活动已经结算时，活动记录里她这家店的各批成绩。其余情形没有。 */
  readonly recorded?: readonly DistrictActivityBatch[];
}

/** 何晴站着的这家店今天的出餐计划，来源和她站在这里的原因一致：片区活动，南岸赶集，团餐。 */
function mealPlan(state: SimState): MealPlan | null {
  const post = mealPackerPost(state);
  const campaign = state.campaign;
  if (post === null || campaign === null) return null;
  if (post.source === 'activity') {
    // 活动办完之后预约了明天的活动时，槽里的预约已经换掉，订单编号是空的，成绩只读活动记录
    const activity = activeDistrictActivity(state) ?? settledPackerActivity(state);
    if (activity === null) return null;
    // 老街两家店分单时，她所在的店只出一半
    const share = activity.mode === 'twoShops' ? 2 : 1;
    const batches = districtActivityWaves(activity).map(({ tick, count }) => ({ tick, count: count / share }));
    const orderIds = activity.orderIds.filter((id) => orderById(state, id)?.merchant === post.shop);
    const record = districtActivityRecords(state).find(({ day, district }) => day === activity.day && district === activity.district);
    return {
      batches, orderIds, expected: batches.reduce((sum, batch) => sum + batch.count, 0),
      ...(record === undefined ? {} : { recorded: record.batches.filter(({ shop }) => shop === post.shop) }),
    };
  }
  if (post.source === 'fair') {
    const fair = campaign.southMarketFair;
    if (fair === undefined) return null;
    if (fair.weekend) return {
      batches: weekendWaves(fair.slot, fair.weekend.mode), orderIds: fair.orderIds, expected: WEEKEND_MARKET.count,
    };
    return { batches: [{ tick: SOUTH_MARKET_FAIR.ticks[fair.slot], count: SOUTH_MARKET_FAIR.count }], orderIds: fair.orderIds, expected: SOUTH_MARKET_FAIR.count };
  }
  const schedule = businessSchedule(state, GROUP_MEAL_LINE);
  if (schedule === null) return null;
  // 分批时第一批是向上取整的一半，第二批是余下的
  const first = schedule.splitAt === undefined ? schedule.count : Math.ceil(schedule.count / 2);
  const batches = schedule.splitAt === undefined
    ? [{ tick: schedule.tick, count: first }]
    : [{ tick: schedule.tick, count: first }, { tick: schedule.splitAt, count: schedule.count - first }];
  const batch = campaign.business.lines[GROUP_MEAL_LINE]?.batch;
  const orderIds = batch?.day !== schedule.day ? []
    : batch.orderIds ?? Array.from({ length: batch.total }, (_, i) => batch.firstOrder + i);
  return { batches, orderIds, expected: schedule.count };
}

/** 一批订单的成绩。 */
export interface BatchScore {
  readonly onTime: number;
  readonly total: number;
}

/** 出餐的成绩：分成首批和二批，算不出分批时只有总数。 */
export interface MealScore {
  readonly batches: readonly [BatchScore, BatchScore] | null;
  readonly all: BatchScore;
}

/** 各批成绩折成首批和二批：计划分两批并且恰好有两批成绩时，早的是首批，晚的是二批，否则只有总数。 */
function mealScoreOf(plan: MealPlan, scores: readonly BatchScore[]): MealScore {
  const all = { onTime: scores.reduce((sum, score) => sum + score.onTime, 0), total: scores.reduce((sum, score) => sum + score.total, 0) };
  const [early, late] = scores;
  const batches = plan.batches.length === 2 && scores.length === 2 && early !== undefined && late !== undefined
    ? [{ onTime: early.onTime, total: early.total }, { onTime: late.onTime, total: late.total }] as const : null;
  return { batches, all };
}

/**
 * 何晴今天的出餐都送完之后的成绩。片区活动结算之后读活动记录里这家店的各批成绩，其余时候按订单的下单时刻和店分批，
 * 两处用的是同一个算法（scoreActivityBatches）：计划分两批并且订单恰好分成两组时，早的一组是首批，晚的是二批。
 * 算不出来（分不成两组，订单已经移出）时只给总数。出餐没发完或者还有订单在路上时为 null。
 */
export function mealPackerScore(state: SimState): MealScore | null {
  const plan = mealPlan(state);
  if (plan === null || plan.expected === 0) return null;
  if (plan.recorded !== undefined && plan.recorded.length > 0) return mealScoreOf(plan, plan.recorded);
  if (plan.orderIds.length < plan.expected) return null;
  const orders: Order[] = [];
  for (const id of plan.orderIds) {
    const order = orderById(state, id);
    if (order === undefined || resultStep(order) < 0) return null;
    orders.push(order);
  }
  return mealScoreOf(plan, scoreActivityBatches(orders));
}

/**
 * 何晴的状态一行：今天有出餐时写出餐的时刻和份数（分批写两批），出餐都送完之后写准时数（分批写首批和二批）。
 * 她没有出现，或者今天没有出餐时为 null。
 */
export function mealPackerLine(state: SimState): string | null {
  const plan = mealPlan(state);
  if (plan === null) return null;
  const score = mealPackerScore(state);
  if (score !== null) {
    const [early, late] = score.batches ?? [];
    return early !== undefined && late !== undefined
      ? fmt(TEXT.packerSplitResult, { firstOnTime: early.onTime, firstTotal: early.total, secondOnTime: late.onTime, secondTotal: late.total })
      : fmt(TEXT.packerResult, { onTime: score.all.onTime, total: score.all.total });
  }
  const [first, second] = plan.batches;
  if (first === undefined) return null;
  if (second === undefined) return fmt(TEXT.packerOne, { time: clockText(first.tick), count: first.count });
  // 只看今天这家店实际发出的团餐，暂停在出餐时刻、还没发单时仍然显示计划。
  const source = mealPackerPost(state)?.source;
  if (plan.orderIds.length >= first.count && (source === 'meal' || source === 'fair')) {
    const orders = plan.orderIds.map(id => orderById(state, id));
    if (orders.every(order => order !== undefined)) {
      const picked = orders.filter(order => order.tPick >= 0).length;
      if (orders.length === first.count) return fmt(TEXT.packerFirst, { picked, count: first.count, time: clockText(second.tick) });
      if (orders.length === plan.expected) return fmt(TEXT.packerBoth, { picked, count: plan.expected });
    }
  }
  return fmt(TEXT.packerSplit, { firstTime: clockText(first.tick), firstCount: first.count, secondTime: clockText(second.tick), secondCount: second.count });
}

// ---- 孟川 ----

/** 两班车每班有几单没有准时，和一共几单。 */
interface TrainLate {
  readonly late: readonly number[];
  readonly total: number;
}

/**
 * 两班车每班有几单没有准时，超时、退单和没有结果的订单都算。活动记录里有今天这一场时按记录各批的成绩算（总数减准时数），
 * 没有记录时（旧存档）按订单算。记录的批数和班次对不上时也按订单算。订单已经移出算不出来时为 null。
 */
function eastTrainLate(state: SimState, today: EastTrainDay): TrainLate | null {
  const trains = districtActivityWaves(today);
  const { activity, record } = today;
  if (record !== null && record.batches.length === trains.length) {
    return { late: record.batches.map((batch) => batch.total - batch.onTime), total: record.batches.reduce((sum, batch) => sum + batch.total, 0) };
  }
  if (activity === null) return null;
  const late: number[] = [];
  let next = 0;
  for (const train of trains) {
    let count = 0;
    for (let i = next; i < next + train.count; i++) {
      const id = activity.orderIds[i];
      const order = id === undefined ? undefined : orderById(state, id);
      if (order === undefined) return null;
      if (!onTime(order)) count += 1;
    }
    late.push(count);
    next += train.count;
  }
  return { late, total: next };
}

/**
 * 东站两班车都结算之后的反馈：八单都准时写一句，有超时时写超时较多的那班的超时单数，两班一样多时写第一班。
 * 结算当天一直有，不管槽里是不是已经换成了明天的预约：成绩取活动记录里今天这一场，没有记录时按订单算。
 * 今天没有列车接驳，还没结算，或者算不出来时为 null。
 */
export function eastTrainFeedback(state: SimState): string | null {
  const today = eastTrainActivity(state);
  if (today === null || !today.settled) return null;
  const trains = eastTrainLate(state, today);
  if (trains === null) return null;
  const worst = Math.max(0, ...trains.late);
  if (worst === 0) return fmt(TEXT.contactAllOnTime, { total: trains.total });
  return fmt(TEXT.contactLate, { ordinal: stationNumeral(trains.late.indexOf(worst) + 1), count: worst });
}

/**
 * 孟川的状态一行：列车日里，第一班车之前写两班车的时刻和每班的单数，两班之间写第二班车几点到站，
 * 两班都结算之后写反馈句。第二班车发单后写这一班送达了几单。今天没有列车接驳时为 null。
 */
export function eastContactLine(state: SimState): string | null {
  const today = eastTrainActivity(state);
  if (today === null) return null;
  const [first, second] = districtActivityWaves(today);
  if (first === undefined || second === undefined) return null;
  if (today.settled) return eastTrainFeedback(state);
  const tick = state.step % DAY_STEPS;
  if (tick < first.tick) return fmt(TEXT.contactTimetable, { firstTime: clockText(first.tick), secondTime: clockText(second.tick), count: first.count });
  if (tick < second.tick) return fmt(TEXT.contactNext, { time: clockText(second.tick) });
  const ids = today.activity?.orderIds.slice(first.count, first.count + second.count);
  if (ids?.length !== second.count) return null;
  const orders = ids.map(id => orderById(state, id));
  if (!orders.every(order => order !== undefined)) return null;
  return fmt(TEXT.contactArrived, { delivered: orders.filter(order => order.tDeliver >= 0).length, count: second.count });
}

// ---- 点人物 ----

/** 点人物要打开的工作面板。 */
export type StaffPaper =
  | { readonly kind: 'upgrades' }
  | { readonly kind: 'procurement' }
  | { readonly kind: 'stats' }
  | { readonly kind: 'garage'; readonly station: number }
  | { readonly kind: 'activity'; readonly district: number }
  | { readonly kind: 'week' }
  | { readonly kind: 'business'; readonly line: number }
  | { readonly kind: 'station'; readonly station: number };

/**
 * 点这个人物打开哪一张纸条。林晓：看他状态一行说的那件事，专班开活动纸条，经营周支援开经营周页，今天什么事也没有时开他所在站点的小卡。
 * 何晴：站在活动店时开活动纸条，站在赶集的店时开赶集纸条，其余开团餐。孟川：开列车接驳的活动纸条。数据员：开配送数据，推演在那里开启。
 * 人物没有出现，或者没有可开的纸条时为 null。
 */
export function staffPaper(id: StaffId, state: SimState): StaffPaper | null {
  switch (id) {
    case 'mechanic':
      return mechanicStation(state) === null ? null : { kind: 'upgrades' };
    case 'procurement':
      return procurementStation(state) === null ? null : { kind: 'procurement' };
    case 'clerk':
      return clerkStation(state) === null ? null : { kind: 'stats' };
    case 'coordinator': {
      const station = groundDutyStation(state);
      return station === null ? null : { kind: 'garage', station };
    }
    case 'eastContact':
      return eastTrainActivity(state) === null ? null : { kind: 'activity', district: DISTRICT_EAST_STATION };
    case 'mealPacker': {
      const post = mealPackerPost(state);
      if (post === null) return null;
      if (post.source === 'meal') return { kind: 'business', line: GROUP_MEAL_LINE };
      if (post.source === 'fair') return { kind: 'activity', district: DISTRICT_SOUTH_MARKET };
      const activity = activeDistrictActivity(state) ?? settledPackerActivity(state);
      return activity === null ? null : { kind: 'activity', district: activity.district };
    }
    case 'stationAttendant': {
      const station = stationAttendantStation(state);
      if (station === null) return null;
      return attendantNow(state)?.event.paper ?? { kind: 'station', station };
    }
  }
}

/** 界面上现在开着哪些纸条。 */
export interface OpenPapers {
  readonly upgrades?: boolean;
  readonly procurement?: boolean;
  readonly stats?: boolean;
  readonly garage?: number | null;
  readonly activityDistrict: number | null;
  readonly operatingWeek: boolean;
  readonly business: boolean;
  readonly station: number | null;
}

/** 人物点开的那张纸条现在还开着。收起之后，人物的名牌和状态也回到远近的显示规则。 */
export function staffPaperOpen(paper: StaffPaper, open: OpenPapers): boolean {
  switch (paper.kind) {
    case 'upgrades': return open.upgrades === true;
    case 'procurement': return open.procurement === true;
    case 'stats': return open.stats === true;
    case 'garage': return open.garage === paper.station;
    case 'activity': return open.activityDistrict === paper.district;
    case 'week': return open.operatingWeek;
    case 'business': return open.business;
    case 'station': return open.station === paper.station;
  }
}

// ---- 给渲染器的一帧 ----

/** 有状态一行的人物和这一行的字。 */
export function staffLines(state: SimState): Partial<Record<StaffId, string>> {
  const lines: Partial<Record<StaffId, string>> = {};
  const attendant = stationAttendantLine(state);
  if (attendant !== null) lines.stationAttendant = attendant;
  const packer = mealPackerLine(state);
  if (packer !== null) lines.mealPacker = packer;
  const contact = eastContactLine(state);
  if (contact !== null) lines.eastContact = contact;
  const shift = groundDuty(state);
  if (shift) {
    const fleet = { idle: shift.idle, total: shift.total };
    lines.coordinator = shift.active ? fmt(STR.staff.nightShift.active, { ...fleet, waiting: shift.waiting })
      : fmt(STR.staff.nightShift.before, { ...fleet, start: clockText(shift.start % DAY_STEPS) });
  }
  return lines;
}

/** 这一帧交给渲染器的人物信息：总览还是本区，被点开的人物，各人物的状态一行。 */
export function staffFrame(state: SimState, view: {
  readonly overview: boolean;
  readonly opened: StaffId | null;
  readonly mechanic?: string | null;
  readonly procurement?: string | null;
}): StaffFrame {
  const lines = staffLines(state);
  // 长期岗位没有临时待办。总览不常亮提示点，放大或点开才显示，复用面板数据，避免逐帧报价。
  for (const id of ['mechanic', 'procurement'] as const) {
    const text = view[id];
    if (text && (!view.overview || view.opened === id)) lines[id] = text;
  }
  return { overview: view.overview, opened: view.opened, lines };
}
