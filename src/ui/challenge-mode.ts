import {
  CHALLENGES, FIRST_SHIFT_CHALLENGE, MEAL_RUSH_SHOP_IDS, PLAZA_GROUND_CHALLENGE, TWIN_FERRIES_CHALLENGE, TWIN_FERRIES_SHOPS, VALLEY_NIGHT_CHALLENGE,
  WATER_MARKET_CHALLENGE, challengeDeliveryHotspots, challengeStationRoofs, decodeChallengeCode, isOrderNumber,
} from '../app/index.ts';
import type { ChallengeId, ChallengeView, FirstShiftDefinition, PlazaGroundDefinition, TwinFerriesDefinition, ValleyNightDefinition } from '../app/index.ts';
import type { CityId } from '../content/cities_v1.ts';
import { STR, fmt, ruleName } from '../content/strings.zh.ts';
import type { SimState } from '../core/index.ts';
import { CAREER_SLOTS, DEFAULT_NAMESPACE, readCareerEvidence } from '../save/index.ts';
import type { CareerSlot, KeyValueStore } from '../save/index.ts';
import { isRuleId } from './board.ts';
import type { BoardOffer } from './board.ts';
import { originalCareerCompleted } from './boot.ts';
import { LUNCH_PRACTICE } from './lunch-practice.ts';
export { shiftPractices } from '../app/index.ts';
export type { ShiftPractice } from '../app/index.ts';
import { careerFromSearch, careerUrl, cityFromSearch, cityUrl } from './cities.ts';
import { plazaGroundHotspots, plazaGroundMapGround } from './challenge-plaza-ground.ts';
import type { ChallengeMapGround } from './challenge-plaza-ground.ts';
import { valleyNightMapGround } from './challenge-valley-night.ts';

export interface ChallengeRecord {
  readonly stretch: boolean;
  readonly rates: readonly [number, number];
  readonly onTime: number;
  readonly previousVersion?: true;
  /** 第一次通过的日期，玩家本机的日期，写成 2026-12-05。第一次写成绩时记下，成绩刷新时保留。旧成绩没有这一项。 */
  readonly passedOn?: string;
}

/** 老街首班不在六关的顺序里，有自己的编号、成绩和开放状态。 */
export const FIRST_SHIFT_ID = FIRST_SHIFT_CHALLENGE.id;
/** 双渡口也不在六关的顺序里：它单独一格，通过「渡口下午场」后开放。 */
export const TWIN_FERRIES_ID = TWIN_FERRIES_CHALLENGE.id;
/** 通过这一关（有成绩）之后，双渡口开放。 */
export const TWIN_FERRIES_AFTER = WATER_MARKET_CHALLENGE.id;
/** 广场地面配送也不在六关的顺序里：它单独一格，通过「广场接驳」后开放。 */
export const PLAZA_GROUND_ID = PLAZA_GROUND_CHALLENGE.id;
/** 通过这一关（有成绩）之后，广场地面配送开放。取自关卡定义里的前置关。 */
export const PLAZA_GROUND_AFTER = PLAZA_GROUND_CHALLENGE.prerequisite;
/** 谷地夜市也不在六关的顺序里：它单独一格，山城可以经营之后（水乡有过结局，或者山城已有存档）开放。 */
export const VALLEY_NIGHT_ID = VALLEY_NIGHT_CHALLENGE.id;
/** 地图册里能进的题面：老街首班、六关、双渡口、广场地面配送和谷地夜市。 */
export type ShiftId = ChallengeId | typeof FIRST_SHIFT_ID | typeof TWIN_FERRIES_ID | typeof PLAZA_GROUND_ID | typeof VALLEY_NIGHT_ID;
/** 结算时的成绩：六关、老街首班、双渡口、广场地面配送或谷地夜市。 */
export type ShiftView = ChallengeView | ChallengeView<FirstShiftDefinition> | ChallengeView<TwinFerriesDefinition> | ChallengeView<PlazaGroundDefinition>
  | ChallengeView<ValleyNightDefinition>;

export type ChallengeRecords = Partial<Record<ShiftId, ChallengeRecord>>;
/** 六关，按解锁的顺序。 */
export const challengeIds = CHALLENGES.map(({ id }) => id);
/** 有成绩记录的题面，版本取自关卡定义。顺序同地图册：老街首班，六关，双渡口，广场地面配送，谷地夜市。 */
const RECORDED: readonly { readonly id: ShiftId; readonly version: number }[] = [
  FIRST_SHIFT_CHALLENGE, ...CHALLENGES, TWIN_FERRIES_CHALLENGE, PLAZA_GROUND_CHALLENGE, VALLEY_NIGHT_CHALLENGE,
];

/** 地图册里一张题面卡：预览要画的城市、片区、站点屋顶和收货楼。stationRoofs 是这一关实际有站的屋顶。 */
export interface ChallengeMapCard {
  readonly id: ShiftId;
  readonly city: CityId;
  readonly stationRoofs: readonly number[];
  readonly focusDistricts: readonly number[];
  readonly deliveryHotspots: readonly number[];
  readonly airspace?: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
  /** 预览上标出的店，取这座城市地图里的店编号。双渡口画两岸渡口取件的两家店。 */
  readonly shopIds?: readonly number[];
  /** 预览上画的地面配送：车能走的环路和广场内收货点，坐标是世界坐标。只有广场地面配送有。 */
  readonly ground?: ChallengeMapGround;
}

/** 六关的卡，按解锁的顺序。 */
export const challengeMapCards: readonly ChallengeMapCard[] = CHALLENGES.map((stage) => ({
  id: stage.id, city: stage.city, stationRoofs: challengeStationRoofs(stage), focusDistricts: stage.focusDistricts,
  deliveryHotspots: challengeDeliveryHotspots(stage),
  airspace: stage.id === 'plaza-relay' ? stage.airspace : undefined,
}));
/** 老街首班的卡，地图册里单独放在六关前面。预览对准老街，收货热点取自这一关的固定订单。 */
export const firstShiftMapCard: ChallengeMapCard = {
  id: FIRST_SHIFT_ID, city: FIRST_SHIFT_CHALLENGE.city, stationRoofs: challengeStationRoofs(FIRST_SHIFT_CHALLENGE),
  focusDistricts: FIRST_SHIFT_CHALLENGE.focusDistricts, deliveryHotspots: challengeDeliveryHotspots(FIRST_SHIFT_CHALLENGE),
};
/**
 * 双渡口的卡，地图册里单独放在六关后面。预览对准老街和渡口集市，画两岸渡口取件的两家店、两批订单送往的楼，
 * 站点是开局自带的那一座，别的站由玩家在开班前建。
 */
export const twinFerriesMapCard: ChallengeMapCard = {
  id: TWIN_FERRIES_ID, city: TWIN_FERRIES_CHALLENGE.city, stationRoofs: challengeStationRoofs(TWIN_FERRIES_CHALLENGE),
  focusDistricts: TWIN_FERRIES_CHALLENGE.focusDistricts, deliveryHotspots: challengeDeliveryHotspots(TWIN_FERRIES_CHALLENGE),
  shopIds: [TWIN_FERRIES_SHOPS.west, TWIN_FERRIES_SHOPS.east],
};
/**
 * 广场地面配送的卡，地图册里单独放在双渡口后面。预览对准写字楼区，画写字楼站、车能走的环路、广场内收货点、限飞区和主要收货楼，
 * 开局自带的老街站点在这一关已经退回，不画。主要收货楼是环路上车送货的楼。楼 24 在这一关里挪进了广场，
 * 收货点的位置取自关卡，不读地图表，也不当作收货楼画。
 */
export const plazaGroundMapCard: ChallengeMapCard = {
  id: PLAZA_GROUND_ID, city: PLAZA_GROUND_CHALLENGE.city, stationRoofs: challengeStationRoofs(PLAZA_GROUND_CHALLENGE),
  focusDistricts: PLAZA_GROUND_CHALLENGE.focusDistricts, deliveryHotspots: plazaGroundHotspots(),
  airspace: PLAZA_GROUND_CHALLENGE.airspace, ground: plazaGroundMapGround(),
};
/**
 * 谷地夜市的卡，地图册里单独放在广场地面配送后面。预览对准山城的西坡、谷地和东坡，画西坡站、谷地的环路、夜市限飞区，
 * 以及夜市里的楼和夜宵单送往东坡的楼。
 */
export const valleyNightMapCard: ChallengeMapCard = {
  id: VALLEY_NIGHT_ID, city: VALLEY_NIGHT_CHALLENGE.city, stationRoofs: challengeStationRoofs(VALLEY_NIGHT_CHALLENGE),
  focusDistricts: VALLEY_NIGHT_CHALLENGE.focusDistricts, deliveryHotspots: challengeDeliveryHotspots(VALLEY_NIGHT_CHALLENGE),
  airspace: VALLEY_NIGHT_CHALLENGE.airspace, ground: valleyNightMapGround(),
};
export const mealShopIds = MEAL_RUSH_SHOP_IDS;

/** 老街首班的调度台只列「调度策略」一栏里的先到先送和时限优先，别的栏和卡不显示。 */
export const FIRST_SHIFT_BOARD: BoardOffer = { select: ['fifo', 'deadline'] };

/**
 * 老街首班值班纸条和结算纸条上只读的一行「调度策略　{卡名}」：卡名是现在选中的那张卡，取自词表里取卡名的函数。
 * 开班后调度台收起，玩家看不到自己选了哪张卡，纸条上就写一行。选中的不是调度台里列出的卡时没有这一行。
 */
export function firstShiftCardLine(state: SimState): string | null {
  const id = state.rules.select;
  if (!isRuleId(id) || !(FIRST_SHIFT_BOARD.select?.includes(id) ?? false)) return null;
  return fmt(STR.challenge.dispatchCard, { card: ruleName(id) });
}

/**
 * 网址保留原来的城市与经营档。挑战地图仍由关卡定义决定。
 * orders 是订单编号，写成 orders 参数，0 是关卡原来的订单，不写参数。
 */
export function challengeUrl(
  href: string,
  id: ShiftId | typeof LUNCH_PRACTICE | null,
  origin: CityId = cityFromSearch(new URL(href).search),
  slot: CareerSlot | undefined = careerFromSearch(new URL(href).search),
  orders = 0,
): URL {
  const url = slot === undefined ? cityUrl(href, origin) : careerUrl(href, origin, slot);
  // 练习期间不累计离线收益。与手动读档共用一次性标记，进入经营后清除。
  if (id === null && url.searchParams.get('challenge') === LUNCH_PRACTICE) url.searchParams.set('fromCheckpoint', '1');
  if (id !== null) url.searchParams.set('challenge', id);
  else url.searchParams.delete('challenge');
  if (id !== null && orders > 0) url.searchParams.set('orders', String(orders));
  else url.searchParams.delete('orders');
  return url;
}

/** 网址里的订单编号。没有这个参数、写的不是四位以内的整数时为 0，也就是关卡原来的订单。 */
export function ordersFromSearch(search: string): number {
  const raw = new URLSearchParams(search).get('orders');
  const value = raw !== null && /^\d{1,4}$/.test(raw) ? Number(raw) : 0;
  return isOrderNumber(value) ? value : 0;
}

/** 核对是否已完成原城，读回早期存档后仍保留挑战入口。 */
export async function canEnterChallenge(store: KeyValueStore, namespace?: string): Promise<boolean> {
  return originalCareerCompleted(store, namespace);
}

/** 六关按顺序解锁：前面的关都有成绩才开放，东站两班车要通关广场接驳。老街首班的成绩不算在内。 */
export function challengeUnlocked(records: ChallengeRecords, id: ChallengeId): boolean {
  const index = challengeIds.indexOf(id);
  return index >= 0 && challengeIds.slice(0, index).every((earlier) => records[earlier] !== undefined);
}

// ---- 老街首班的开放 ----

/**
 * 老街首班的开放状态。它存在经营档之外，所有经营档共用，换经营档和重新载入页面之后仍在。
 * open 是已经开放，offered 是首个日结小票上的入口已经出现过。
 */
export interface FirstShiftAccess {
  readonly open: boolean;
  readonly offered: boolean;
}

export const FIRST_SHIFT_CLOSED: FirstShiftAccess = { open: false, offered: false };

function accessKey(namespace = DEFAULT_NAMESPACE): string {
  return `${namespace}challenge.${FIRST_SHIFT_ID}.access`;
}

export async function readFirstShiftAccess(store: KeyValueStore, namespace?: string): Promise<FirstShiftAccess> {
  try {
    const raw = await store.get(accessKey(namespace));
    if (raw === null) return FIRST_SHIFT_CLOSED;
    const value = JSON.parse(raw) as Partial<Record<keyof FirstShiftAccess, unknown>> | null;
    return { open: value?.open === true, offered: value?.offered === true };
  } catch {
    return FIRST_SHIFT_CLOSED;
  }
}

export async function writeFirstShiftAccess(store: KeyValueStore, access: FirstShiftAccess, namespace?: string): Promise<void> {
  await store.set(accessKey(namespace), JSON.stringify(access));
}

/** 这局是原城的经营，并且已经有过日结。 */
export function hasDayEnd(state: SimState): boolean {
  return (state.config.city ?? 'original') === 'original' && (state.campaign?.days.length ?? 0) > 0;
}

/** 原城的两个经营档里有没有已经日结过的。读法见 readCareerEvidence。不改存档。 */
async function anyOriginalDayEnd(store: KeyValueStore, namespace?: string): Promise<boolean> {
  for (const slot of CAREER_SLOTS) {
    const archive = await readCareerEvidence(store, 'original', slot, namespace).catch(() => null);
    if (archive !== null && hasDayEnd(archive.state)) return true;
  }
  return false;
}

/**
 * 打开页面时老街首班的开放状态。已经记过开放就直接用，否则看原城的经营档里有没有日结过的，有就记下来。
 * 这样早先的经营档日结过也算，换到没有日结过的新经营档，老街首班仍然开放。
 */
export async function resolveFirstShiftAccess(store: KeyValueStore, namespace?: string): Promise<FirstShiftAccess> {
  const stored = await readFirstShiftAccess(store, namespace);
  if (stored.open || !await anyOriginalDayEnd(store, namespace)) return stored;
  const access: FirstShiftAccess = { ...stored, open: true };
  await writeFirstShiftAccess(store, access, namespace).catch(() => undefined);
  return access;
}

export interface FirstDayEnd {
  readonly access: FirstShiftAccess;
  /** 这一次的日结小票要不要在「继续」旁给出「试试老街首班」。 */
  readonly offer: boolean;
}

/**
 * 新的日结出现之后，老街首班的开放状态，以及小票要不要给入口。
 * 原城经营档有了日结，老街首班就开放。入口只给这个经营档的第一个日结，而且全局只给一次，给过之后不再提示。
 */
export function atDayEnd(access: FirstShiftAccess, state: SimState): FirstDayEnd {
  if (!hasDayEnd(state)) return { access, offer: false };
  const offer = state.campaign?.days.length === 1 && !access.offered;
  return { access: { open: true, offered: access.offered || offer }, offer };
}

/** 双渡口开放：「渡口下午场」有成绩。别的关的成绩不算，旧版本的成绩也算有成绩。 */
export function twinFerriesUnlocked(records: ChallengeRecords): boolean {
  return records[TWIN_FERRIES_AFTER] !== undefined;
}

/** 广场地面配送开放：「广场接驳」有成绩。别的关的成绩不算，旧版本的成绩也算有成绩，自己的成绩不开放自己。 */
export function plazaGroundUnlocked(records: ChallengeRecords): boolean {
  return records[PLAZA_GROUND_AFTER] !== undefined;
}

/**
 * 谷地夜市开放：山城可以经营了，也就是水乡有过结局，或者山城已经有存档。这个条件在经营档里，不在挑战成绩里，由界面读出来传进来。
 * 别的关的成绩不算，旧版本的成绩也不影响它。
 */
export function valleyNightUnlocked(mountainOpen: boolean): boolean {
  return mountainOpen;
}

/**
 * 一个题面现在能不能进：六关按顺序解锁，老街首班只看它自己开放了没有，双渡口只看「渡口下午场」有没有成绩，
 * 广场地面配送只看「广场接驳」有没有成绩，谷地夜市只看山城能不能经营（mountainOpen）。
 */
export function shiftUnlocked(records: ChallengeRecords, firstShiftOpen: boolean, id: ShiftId, mountainOpen = false): boolean {
  if (id === FIRST_SHIFT_ID) return firstShiftOpen;
  if (id === TWIN_FERRIES_ID) return twinFerriesUnlocked(records);
  if (id === PLAZA_GROUND_ID) return plazaGroundUnlocked(records);
  if (id === VALLEY_NIGHT_ID) return valleyNightUnlocked(mountainOpen);
  return challengeUnlocked(records, id);
}

/** 地图册里的一项：一张题面卡，以及它现在能不能进、没开放时按钮上写什么。 */
export interface StageEntry {
  readonly card: ChallengeMapCard;
  readonly record: ChallengeRecord | undefined;
  readonly unlocked: boolean;
  readonly lockedText: string;
  /** 按钮的 data-part，最佳成绩那一行在它后面加 -best。 */
  readonly part: string;
  /** 这一关换过订单的成绩，最近玩的在前。没换过为空。 */
  readonly orderRecords: readonly OrderSetRecord[];
}

/**
 * 地图册里调度挑战的各项。老街首班单独放在六关前面：它开放与否只看原城有没有日结过，不看六关的成绩。
 * 六关要先完成原城（available），再按顺序解锁，老街首班的成绩不算在顺序里。
 * 双渡口单独放在六关后面：它只看「渡口下午场」有没有成绩，自己的成绩也不算在六关的顺序里。
 * 广场地面配送接在双渡口后面，也单独一格：它只看「广场接驳」有没有成绩，同样不进六关的顺序。
 * 谷地夜市再接在后面，单独一格：它只看山城能不能经营（mountainOpen），也不进六关的顺序。
 */
export function stageEntries(records: ChallengeRecords, firstShiftOpen: boolean, available: boolean, orderRecords: OrderSetRecords = {}, mountainOpen = false): {
  readonly firstShift: StageEntry;
  readonly sequence: readonly StageEntry[];
  readonly twinFerries: StageEntry;
  readonly plazaGround: StageEntry;
  readonly valleyNight: StageEntry;
} {
  const own = (id: ShiftId): readonly OrderSetRecord[] => orderRecords[id] ?? [];
  return {
    firstShift: {
      card: firstShiftMapCard, record: records[FIRST_SHIFT_ID], unlocked: shiftReachable(records, firstShiftOpen, available, FIRST_SHIFT_ID),
      lockedText: STR.challenge.firstShiftLocked, part: `menu-challenge-${FIRST_SHIFT_ID}`, orderRecords: own(FIRST_SHIFT_ID),
    },
    twinFerries: {
      card: twinFerriesMapCard, record: records[TWIN_FERRIES_ID], unlocked: shiftReachable(records, firstShiftOpen, available, TWIN_FERRIES_ID),
      lockedText: STR.challenge.twinFerriesLocked, part: `menu-challenge-${TWIN_FERRIES_ID}`, orderRecords: own(TWIN_FERRIES_ID),
    },
    plazaGround: {
      card: plazaGroundMapCard, record: records[PLAZA_GROUND_ID], unlocked: shiftReachable(records, firstShiftOpen, available, PLAZA_GROUND_ID),
      lockedText: STR.challenge.plazaGroundLocked, part: `menu-challenge-${PLAZA_GROUND_ID}`, orderRecords: own(PLAZA_GROUND_ID),
    },
    valleyNight: {
      card: valleyNightMapCard, record: records[VALLEY_NIGHT_ID], unlocked: shiftReachable(records, firstShiftOpen, available, VALLEY_NIGHT_ID, mountainOpen),
      lockedText: STR.challenge.valleyNightLocked, part: `menu-challenge-${VALLEY_NIGHT_ID}`, orderRecords: own(VALLEY_NIGHT_ID),
    },
    sequence: challengeMapCards.map((card, index) => ({
      card, record: records[card.id], unlocked: shiftReachable(records, firstShiftOpen, available, card.id),
      lockedText: available ? STR.challenge.locked : STR.mapPicker.locked,
      part: index === 0 ? 'menu-challenge' : `menu-challenge-${card.id}`, orderRecords: own(card.id),
    })),
  };
}

// ---- 成绩 ----

function recordKey(id: ShiftId, version: number, namespace = DEFAULT_NAMESPACE): string {
  return `${namespace}challenge.${id}.v${version}`;
}

function isRate(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100;
}

const PASSED_ON = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 首次通过的日期读成年月日。写法不是 2026-12-05 这样，或者月、日不可能时为 null。 */
export function parsePassedOn(text: unknown): { readonly year: number; readonly month: number; readonly day: number } | null {
  const match = typeof text === 'string' ? PASSED_ON.exec(text) : null;
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? { year, month, day } : null;
}

async function readChallengeRecord(store: KeyValueStore, key: string, id: ShiftId): Promise<ChallengeRecord | null> {
  try {
    const raw = await store.get(key);
    if (raw === null) return null;
    const record = JSON.parse(raw) as (Partial<ChallengeRecord> & { noon?: number; evening?: number }) | null;
    if (record === null || typeof record.stretch !== 'boolean' || typeof record.onTime !== 'number'
        || !Number.isInteger(record.onTime) || record.onTime < 0) return null;
    const rates = id === 'double-peak' ? [record.noon, record.evening] : record.rates;
    if (!Array.isArray(rates) || rates.length !== 2 || !isRate(rates[0]) || !isRate(rates[1])) return null;
    const passedOn = parsePassedOn(record.passedOn) === null ? undefined : record.passedOn;
    return { stretch: record.stretch, rates: [rates[0], rates[1]], onTime: record.onTime, ...(passedOn === undefined ? {} : { passedOn }) };
  } catch {
    return null;
  }
}

export async function readChallengeRecords(store: KeyValueStore, namespace?: string): Promise<ChallengeRecords> {
  const records = await Promise.all(RECORDED.map(async ({ id, version }) => {
    for (let revision: number = version; revision >= 1; revision -= 1) {
      const record = await readChallengeRecord(store, recordKey(id, revision, namespace), id);
      if (record !== null) return revision === version ? record : { ...record, previousVersion: true as const };
    }
    return null;
  }));
  const out: ChallengeRecords = {};
  RECORDED.forEach(({ id }, i) => {
    const record = records[i];
    if (record != null) out[id] = record;
  });
  return out;
}

/**
 * 整关的进阶说明（两项目标准时率都达到同一个数）只在每个目标都用整关的进阶线时才成立。
 * 东站两班车的南岸目标有自己的进阶线，这时纸条上不写整关的那一句。
 */
export function stretchLineShared(view: { readonly stretchTarget: number | null; readonly goals: readonly object[] }): boolean {
  return view.goals.every((goal) => !('stretchTarget' in goal) || goal.stretchTarget === view.stretchTarget);
}

/**
 * 各项目标的进阶线不同时，开班纸条上逐项写出进阶要求，例如东站两班车的列车单 100%、南岸普通单 75%。
 * 目标自己没有进阶线时用整关的进阶线。整关没有进阶线时返回 null。
 */
export function stretchEachText(view: { readonly stretchTarget: number | null; readonly goals: readonly { readonly key: string }[] }): string | null {
  const line = view.stretchTarget;
  if (line === null) return null;
  const labels: Record<string, string> = STR.challenge.goals;
  const parts = view.goals.map((goal) => {
    const own = 'stretchTarget' in goal && typeof goal.stretchTarget === 'number' ? goal.stretchTarget : null;
    return fmt(STR.challenge.stretchGoalPart, { label: labels[goal.key] ?? goal.key, target: own ?? line });
  });
  return fmt(STR.challenge.stretchGoalEach, { goals: parts.join(STR.challenge.stretchGoalJoin) });
}

/**
 * 同一题面内，先比进阶目标，再比两项目标合计的准时单量。
 * passedOn 是今天的日期（玩家本机，2026-12-05 这样）：这一版第一次写成绩时记进去，成绩刷新时保留原来的日期，原来没有日期就仍然没有。
 */
export async function saveChallengeRecord(store: KeyValueStore, view: ShiftView, namespace?: string, passedOn?: string): Promise<void> {
  if (view.practice || !view.passed) return;
  const first = view.goals[0]?.result;
  const second = view.goals[1]?.result;
  if (first == null || second == null) return;
  const { version } = RECORDED.find(({ id }) => id === view.id)!;
  const key = recordKey(view.id, version, namespace);
  const previous = await readChallengeRecord(store, key, view.id);
  const stretch = view.stretch === true;
  const onTime = first.onTime + second.onTime;
  if (previous !== null && (previous.stretch !== stretch ? previous.stretch : previous.onTime >= onTime)) return;
  const a = Math.floor(100 * first.onTime / first.n);
  const b = Math.floor(100 * second.onTime / second.n);
  const day = previous === null ? passedOn : previous.passedOn;
  const dated = day !== undefined && parsePassedOn(day) !== null ? { passedOn: day } : {};
  const record = view.id === 'double-peak' ? { stretch, noon: a, evening: b, onTime, ...dated } : { stretch, rates: [a, b], onTime, ...dated };
  await store.set(key, JSON.stringify(record));
}

/** 有成绩记录的题面，按地图册里的顺序：老街首班，再是各关。以后加进来的关写进成绩记录，就自动在里面。 */
export function recordedShiftIds(): readonly ShiftId[] {
  return RECORDED.map(({ id }) => id);
}

/**
 * 屋顶装饰「信号旗」是否解锁：任何一关有成绩就算，包括旧版本的成绩。看成绩本身，不另存解锁记录。
 * 成绩不属于哪个经营档，两城两档都一样。
 */
export function flagUnlocked(records: ChallengeRecords): boolean {
  return recordedShiftIds().some((id) => records[id] !== undefined);
}

/** 这一班是第一次通过：通过了，并且通过之前没有任何一关的成绩。要在保存这一班的成绩之前判。 */
export function isFirstClear(records: ChallengeRecords, passed: boolean | null): boolean {
  return passed === true && !flagUnlocked(records);
}

// ---- 更换订单组 ----

/** 这一班用的订单：编号、挑战码，以及开班纸条上能不能换一套。 */
export interface ChallengeOrdersView {
  /** 订单编号，0 是关卡原来的订单。 */
  readonly number: number;
  /** 挑战码，写成 XXXX-XXXX。 */
  readonly code: string;
  /** 这一关通关过，而且有可换的编号：开班纸条上才有「更换订单组」。 */
  readonly canSwitch: boolean;
}

/** 能不能进这一关：六关要先完成原城再按顺序解锁，别的四个题面只看自己的开放条件。 */
export function shiftReachable(records: ChallengeRecords, firstShiftOpen: boolean, available: boolean, id: ShiftId, mountainOpen = false): boolean {
  const own = id === FIRST_SHIFT_ID || id === TWIN_FERRIES_ID || id === PLAZA_GROUND_ID || id === VALLEY_NIGHT_ID;
  return (own || available) && shiftUnlocked(records, firstShiftOpen, id, mountainOpen);
}

/** 这一关没开放时要写的开放条件。六关在原城没完成时，条件是完成原城经营。 */
function lockedCondition(id: ShiftId, available: boolean): string {
  if (id === FIRST_SHIFT_ID) return STR.challenge.firstShiftLocked;
  if (id === TWIN_FERRIES_ID) return STR.challenge.twinFerriesLocked;
  if (id === PLAZA_GROUND_ID) return STR.challenge.plazaGroundLocked;
  if (id === VALLEY_NIGHT_ID) return STR.challenge.valleyNightLocked;
  return available ? STR.challenge.locked : STR.mapPicker.unlock;
}

export type ChallengeCodeEntry =
  | { readonly ok: true; readonly id: ShiftId; readonly orders: number }
  | { readonly ok: false; readonly message: string };

/**
 * 玩家在地图册里输入的挑战码：读出关卡和订单编号。码输错或来自另一个版本时给出提示。
 * 关卡还没开放时也给出提示，写这一关的开放条件，不能靠挑战码绕过解锁。
 */
export function resolveChallengeCode(text: string, records: ChallengeRecords, firstShiftOpen: boolean, available: boolean, mountainOpen = false): ChallengeCodeEntry {
  const decoded = decodeChallengeCode(text);
  if (!decoded.ok) return { ok: false, message: STR.challenge.code[decoded.reason] };
  const { id, orders } = decoded;
  if (shiftReachable(records, firstShiftOpen, available, id, mountainOpen)) return { ok: true, id, orders };
  return { ok: false, message: fmt(STR.challenge.code.locked, { stage: STR.challenge.stages[id].title, condition: lockedCondition(id, available) }) };
}

// ---- 换过订单的成绩 ----

/**
 * 换过订单的一次成绩：订单编号、准时单数、计分的订单数，以及有没有达到通关线。
 * 换过的订单单独记，不进关卡的成绩记录，所以不计入通关、进阶和首通奖励。同一套订单只留准时单数最多的一次。
 */
export interface OrderSetRecord {
  readonly orders: number;
  readonly onTime: number;
  readonly total: number;
  readonly passed: boolean;
}

/** 各关换过订单的成绩，最近玩的在前。 */
export type OrderSetRecords = Partial<Record<ShiftId, readonly OrderSetRecord[]>>;

/** 每一关最多记这么多套订单，超出的从最早玩的开始去掉。 */
const MAX_ORDER_SET_RECORDS = 24;

function orderSetKey(id: ShiftId, version: number, namespace = DEFAULT_NAMESPACE): string {
  return `${namespace}challenge.${id}.v${version}.orders`;
}

function isCount(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0;
}

async function readOrderSetList(store: KeyValueStore, key: string): Promise<OrderSetRecord[]> {
  try {
    const raw = await store.get(key);
    const list = raw === null ? null : (JSON.parse(raw) as unknown);
    if (!Array.isArray(list)) return [];
    const out: OrderSetRecord[] = [];
    for (const item of list as readonly Partial<Record<keyof OrderSetRecord, unknown>>[]) {
      if (item === null || typeof item !== 'object') continue;
      const { orders, onTime, total, passed } = item;
      if (!isOrderNumber(orders) || orders === 0 || !isCount(onTime) || !isCount(total) || onTime > total || typeof passed !== 'boolean') continue;
      if (!out.some((entry) => entry.orders === orders)) out.push({ orders, onTime, total, passed });
    }
    return out.slice(0, MAX_ORDER_SET_RECORDS);
  } catch {
    return [];
  }
}

/** 读各关换过订单的成绩。只读当前版本的关卡，旧版本的订单对不上。存储里的内容读不出来时当作没有。 */
export async function readOrderSetRecords(store: KeyValueStore, namespace?: string): Promise<OrderSetRecords> {
  const lists = await Promise.all(RECORDED.map(({ id, version }) => readOrderSetList(store, orderSetKey(id, version, namespace))));
  const out: OrderSetRecords = {};
  RECORDED.forEach(({ id }, index) => {
    const list = lists[index]!;
    if (list.length > 0) out[id] = list;
  });
  return out;
}

/** 这一班在这套订单上的成绩：各目标的准时单数和订单数各自相加。 */
export function orderSetScore(view: ShiftView): Pick<OrderSetRecord, 'onTime' | 'total' | 'passed'> {
  let onTime = 0;
  let total = 0;
  for (const goal of view.goals) {
    onTime += goal.result?.onTime ?? 0;
    total += goal.result?.n ?? 0;
  }
  return { onTime, total, passed: view.passed === true };
}

/**
 * 记下换过订单的一班：这套订单排到最前，成绩取这一班和以前准时单数更多的一个。写成功后返回新的列表。
 * 订单编号 0 是关卡原来的订单，不在这里记。
 */
export async function saveOrderSetRecord(store: KeyValueStore, view: ShiftView, orders: number, namespace?: string): Promise<readonly OrderSetRecord[]> {
  if (view.practice || !isOrderNumber(orders) || orders === 0) return [];
  const { version } = RECORDED.find(({ id }) => id === view.id)!;
  const key = orderSetKey(view.id, version, namespace);
  const list = await readOrderSetList(store, key);
  const score = orderSetScore(view);
  const before = list.find((entry) => entry.orders === orders);
  const best = before !== undefined && before.onTime >= score.onTime ? before : { orders, ...score };
  const next = [best, ...list.filter((entry) => entry.orders !== orders)].slice(0, MAX_ORDER_SET_RECORDS);
  await store.set(key, JSON.stringify(next));
  return next;
}

/** 一套订单的成绩写成「订单 4821　准时 18/24」。 */
export function orderSetScoreText(record: Pick<OrderSetRecord, 'orders' | 'onTime' | 'total'>): string {
  const { orders, onTime, total } = record;
  return fmt(STR.challenge.orders.score, { orders, onTime, total });
}
