// 游戏里新出现的小结、日结和结局：界面记下已经见过的数量，每次推进之后比一下，多出来的就是新的。
// 读档的时候把已有的算作见过，不会一打开页面就把旧的小结和日结再弹一遍。
// 站长手册里新达成的目标和因此解锁的装饰同样处理，见文件末尾。
// 纯函数，不碰 DOM 和状态。
import { HANDBOOK_GOAL_IDS, HANDBOOK_V1, handbookDecorationsUnlocked, handbookDoneDay } from '../core/index.ts';
import type { HandbookDecoration, HandbookGoalId, SimState } from '../core/index.ts';

/** 界面已经见过的数量。 */
export interface Seen {
  readonly peaks: number;
  readonly days: number;
  readonly ending: boolean;
}

/** 新出现的数量。 */
export interface Fresh {
  readonly peaks: number;
  readonly days: number;
  readonly ending: boolean;
}

/** 现在状态里有的，当作都见过。 */
export function seenOf(state: SimState): Seen {
  const campaign = state.campaign;
  return { peaks: campaign?.peaks.length ?? 0, days: campaign?.days.length ?? 0, ending: campaign !== null && campaign.ending !== null };
}

/** 比已经见过的多出来的。 */
export function freshSince(seen: Seen, state: SimState): Fresh {
  const now = seenOf(state);
  return { peaks: Math.max(0, now.peaks - seen.peaks), days: Math.max(0, now.days - seen.days), ending: now.ending && !seen.ending };
}

// ---- 站长手册 ----

/** 界面已经见过的手册目标：已经达成的目标编号，按手册里的次序。 */
export type HandbookSeen = readonly HandbookGoalId[];

/** 手册里新出现的：新达成的目标，和因此解锁的屋顶装饰，各按手册里的次序。 */
export interface HandbookFresh {
  readonly goals: readonly HandbookGoalId[];
  readonly decorations: readonly HandbookDecoration[];
}

/** 现在手册里已经达成的目标，当作都见过。没有手册的状态是空的。 */
export function handbookSeenOf(state: SimState): HandbookSeen {
  return HANDBOOK_GOAL_IDS.filter((id) => handbookDoneDay(state, id) !== null);
}

/** 比已经见过的多出来的目标，以及它们让达成的项数跨过的那几档换来的装饰。 */
export function handbookFreshSince(seen: HandbookSeen, state: SimState): HandbookFresh {
  const goals = handbookSeenOf(state).filter((id) => !seen.includes(id));
  if (goals.length === 0) return { goals, decorations: [] };
  const had = Math.floor(seen.length / HANDBOOK_V1.goalsPerDecoration);
  return { goals, decorations: handbookDecorationsUnlocked(state).slice(had) };
}
