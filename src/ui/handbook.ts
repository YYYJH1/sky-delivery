// 成就：菜单里的一页要写的内容。十二项目标各一行，写目标和达成的游戏日，没达成的写最好的一次，
// 下面是每达成若干项解锁的三种屋顶装饰。只读核心的成就记录和内容表里的门槛，不改状态。
// 成就只在原城的经营档里有，第一次日结之后菜单里才出现「成就」。试玩版的菜单里没有「成就」。
// 玩家在经营中新达成目标时的系统提示也在这里：文字和每次推进之后比一下新达成了什么的记录。
import { DEMO } from '../content/edition.ts';
import { STR, fmt, starNumeral } from '../content/strings.ts';
import { HANDBOOK_DECORATION_IDS, HANDBOOK_GOAL_IDS, HANDBOOK_V1, handbookAvailable, handbookBest, handbookDecorationsUnlocked, handbookDoneCount, handbookDoneDay } from '../core/index.ts';
import type { HandbookDecoration, HandbookGoalId, SimState } from '../core/index.ts';
import { handbookFreshSince, handbookSeenOf } from './notices.ts';
import type { HandbookFresh } from './notices.ts';

const TEXT = STR.handbook;

export interface HandbookRow {
  readonly id: HandbookGoalId;
  /** 目标的写法，门槛取自内容表。 */
  readonly text: string;
  readonly done: boolean;
  /** 达成的那一天，从 1 数起，没达成为 null。 */
  readonly day: number | null;
  /** 右边写的：达成的游戏日，或者没达成时最好的一次，一次也没有记录时写「尚无记录」。 */
  readonly status: string;
}

export interface HandbookReward {
  readonly id: HandbookDecoration;
  readonly name: string;
  readonly unlocked: boolean;
  /** 「风向袋　已解锁」或「风向袋　达成 4 项后解锁」。 */
  readonly text: string;
}

export interface HandbookView {
  readonly title: string;
  /** 「已达成 5 项，共 12 项」。 */
  readonly progress: string;
  readonly done: number;
  readonly total: number;
  /** 「每达成 4 项，解锁一种屋顶装饰」。 */
  readonly rewardLine: string;
  readonly rewards: readonly HandbookReward[];
  readonly rows: readonly HandbookRow[];
}

/** 菜单里要不要有「成就」：原城的经营档，第一次日结之后。试玩版一直没有，成就仍照常记在存档里。 */
export function handbookShown(state: SimState): boolean {
  return !DEMO && handbookAvailable(state) && (state.campaign?.days.length ?? 0) > 0;
}

/** 一项目标的写法，门槛取自内容表。 */
export function goalText(id: HandbookGoalId): string {
  switch (id) {
    case 'noonOnTime':
      return fmt(TEXT.goals.noonOnTime, { orders: HANDBOOK_V1.noonOnTime.minOrders, pct: HANDBOOK_V1.noonOnTime.pct });
    case 'eveningOnTime':
      return fmt(TEXT.goals.eveningOnTime, { orders: HANDBOOK_V1.eveningOnTime.minOrders, pct: HANDBOOK_V1.eveningOnTime.pct });
    case 'cleanPeak':
      return fmt(TEXT.goals.cleanPeak, { orders: HANDBOOK_V1.cleanPeak.minOrders });
    case 'noCancelDay':
      return fmt(TEXT.goals.noCancelDay, { orders: HANDBOOK_V1.noCancelDay.minOrders });
    case 'onTimeDay':
      return fmt(TEXT.goals.onTimeDay, { orders: HANDBOOK_V1.onTimeDay.orders });
    case 'incomeDay':
      return fmt(TEXT.goals.incomeDay, { income: HANDBOOK_V1.incomeDay.income });
    case 'steadyDays':
      return fmt(TEXT.goals.steadyDays, { days: HANDBOOK_V1.steadyDays.days, orders: HANDBOOK_V1.steadyDays.minOrders, pct: HANDBOOK_V1.steadyDays.pct });
    case 'fewStations':
      return fmt(TEXT.goals.fewStations, { stars: starNumeral(HANDBOOK_V1.fewStations.stars), stations: HANDBOOK_V1.fewStations.maxStations });
    case 'groupMeal':
      return TEXT.goals.groupMeal;
    case 'businessTier':
      return fmt(TEXT.goals.businessTier, { count: HANDBOOK_V1.businessTier.minSigned, tier: STR.business.tiers[HANDBOOK_V1.businessTier.tier - 1] ?? '' });
    case 'droneDay':
      return fmt(TEXT.goals.droneDay, { orders: HANDBOOK_V1.droneDay.orders });
    case 'allFiveStars':
      return fmt(TEXT.goals.allFiveStars, { stars: starNumeral(HANDBOOK_V1.allFiveStars.star) });
  }
}

/** 没达成的一项，最好的一次怎么写。 */
export function bestText(id: HandbookGoalId, value: number): string {
  switch (id) {
    case 'noonOnTime':
    case 'eveningOnTime':
    case 'groupMeal':
    case 'cleanPeak':
    case 'noCancelDay':
    case 'onTimeDay':
    case 'droneDay':
    case 'steadyDays':
    case 'incomeDay':
      return fmt(TEXT.best[id], { value });
    case 'businessTier':
      return fmt(TEXT.best.businessTier, { value, tier: STR.business.tiers[HANDBOOK_V1.businessTier.tier - 1] ?? '' });
    case 'fewStations':
      return fmt(TEXT.best.fewStations, { value, stars: starNumeral(HANDBOOK_V1.fewStations.stars) });
    case 'allFiveStars':
      return fmt(TEXT.best.allFiveStars, { value, stars: starNumeral(HANDBOOK_V1.allFiveStars.star) });
  }
}

function rowOf(state: SimState, id: HandbookGoalId): HandbookRow {
  const day = handbookDoneDay(state, id);
  const best = handbookBest(state, id);
  const status = day !== null
    ? fmt(TEXT.doneDay, { day: day + 1 })
    : best === null ? TEXT.noRecord : bestText(id, best);
  return { id, text: goalText(id), done: day !== null, day: day === null ? null : day + 1, status };
}

/** 成就的内容。菜单里没有「成就」时返回 null。 */
export function handbookView(state: SimState): HandbookView | null {
  if (!handbookShown(state)) return null;
  const done = handbookDoneCount(state);
  const unlocked = handbookDecorationsUnlocked(state);
  return {
    title: TEXT.title,
    progress: fmt(TEXT.progress, { done, total: HANDBOOK_GOAL_IDS.length }),
    done,
    total: HANDBOOK_GOAL_IDS.length,
    rewardLine: fmt(TEXT.reward, { count: HANDBOOK_V1.goalsPerDecoration }),
    rewards: HANDBOOK_DECORATION_IDS.map((id, index) => {
      const name = STR.cityLife.decorations[id];
      const has = unlocked.includes(id);
      return { id, name, unlocked: has, text: has ? fmt(TEXT.rewardUnlocked, { name }) : fmt(TEXT.rewardLocked, { name, need: HANDBOOK_V1.goalsPerDecoration * (index + 1) }) };
    }),
    rows: HANDBOOK_GOAL_IDS.map((id) => rowOf(state, id)),
  };
}

// ---- 达成目标的系统提示 ----

/** 一次新达成的目标不多于这个数时写出每项目标的名称，再多只写项数。 */
const NOTICE_NAMES_MAX = 3;

function quoted(names: readonly string[]): string {
  return names.map((name) => fmt(TEXT.quote, { name })).join(TEXT.noticeJoin);
}

/**
 * 玩家在经营中新达成目标时的系统提示：一句写目标的名称（一次达成的目标多于三项时只写项数），
 * 达成的项数让一种装饰解锁时，再加一句写装饰的名称。没有新达成的目标时为 null。
 */
export function handbookNoticeText(fresh: HandbookFresh): string | null {
  if (fresh.goals.length === 0) return null;
  const goals = fresh.goals.length <= NOTICE_NAMES_MAX
    ? fmt(TEXT.noticeGoals, { goals: quoted(fresh.goals.map(goalText)) })
    : fmt(TEXT.noticeCount, { count: fresh.goals.length });
  if (fresh.decorations.length === 0) return goals;
  return goals + fmt(TEXT.noticeDecorations, { names: quoted(fresh.decorations.map((id) => STR.cityLife.decorations[id])) });
}

export interface HandbookNotices {
  /** 比一下成就里已经见过的目标：有新达成的就把提示交给 show，每一项只提示这一次。 */
  check(): void;
}

/**
 * 成就的达成提示。state 是玩家正在玩的主状态，创建时成就里已经有的目标当作见过，所以读档不提示。
 * 之后每次推进主状态之后调用 check。离线收益只加资金，不会让目标达成。推演和对照用的副本是另外的状态，不经过这里。
 */
export function createHandbookNotices(state: SimState, show: (text: string) => void): HandbookNotices {
  let seen = handbookSeenOf(state);
  return {
    check(): void {
      const fresh = handbookFreshSince(seen, state);
      if (fresh.goals.length === 0) return;
      seen = handbookSeenOf(state);
      const text = handbookNoticeText(fresh);
      if (text !== null) show(text);
    },
  };
}
