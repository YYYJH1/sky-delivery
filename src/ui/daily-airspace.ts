// 每天定时的限飞在界面上的样子：日程纸条上的一段，地图上限飞区的轮廓。山城的夜市限飞就是这样一项，配置里的 dailyRestriction 给出区域和天内的起止步。
// 纸条上的三种状态同广场接驳：限飞前是虚线，生效时是实线，解禁之后淡下去。纯函数，只由状态决定，不改状态，不碰 DOM。
import { STR } from '../content/strings.zh.ts';
import { DAY_STEPS } from '../core/index.ts';
import type { SimState } from '../core/index.ts';

export type DailyAirspacePhase = 'upcoming' | 'active' | 'cleared';

/** 挑战的编号，同词表 challenge.stages 的键。 */
type StageId = keyof typeof STR.challenge.stages;

/** 限飞区是夜市的挑战。 */
const NIGHT_MARKET_STAGES: readonly StageId[] = ['valley-night'];

/**
 * 日程纸条上限飞时段的段名。stage 是现在的挑战，不在挑战里（经营模式）时为 null。
 * 山城经营里每天定时的限飞和谷地夜市这一关限飞的都是夜市，写「夜市限飞」，别的挑战（广场接驳、广场地面配送）限飞的是广场，写「广场限飞」。
 */
export function airspaceLabel(stage: StageId | null): string {
  return stage === null || NIGHT_MARKET_STAGES.includes(stage) ? STR.hud.schedule.nightMarket : STR.challenge.airspace.label;
}

/** 限飞区的矩形，世界坐标。 */
export interface AirspaceArea {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export interface DailyAirspaceView {
  /** 今天的时段：还没开始，正在限飞，已经解禁。 */
  readonly phase: DailyAirspacePhase;
  /** 天内的起止步，日程纸条上的位置和时刻都由它换算。 */
  readonly start: number;
  readonly end: number;
  readonly area: AirspaceArea;
}

/** 限飞开始之前提前多少步在地图上画出限飞区的轮廓：30 秒。再早的时候只在日程纸条上标时段，不占地图。 */
export const AIRSPACE_PREVIEW_STEPS = 300;

/** 状态里每天定时的限飞今天的样子。没有每天定时的限飞（原城、水乡、挑战）时为 null。 */
export function dailyAirspace(state: SimState): DailyAirspaceView | null {
  const daily = state.config.dailyRestriction;
  if (daily === undefined) return null;
  const t = state.step % DAY_STEPS;
  const phase: DailyAirspacePhase = t < daily.start ? 'upcoming' : t < daily.end ? 'active' : 'cleared';
  return { phase, start: daily.start, end: daily.end, area: { x0: daily.x0, y0: daily.y0, x1: daily.x1, y1: daily.y1 } };
}

/**
 * 地图上要不要画限飞区的轮廓，画成什么样：正在限飞时画实线，限飞开始前 AIRSPACE_PREVIEW_STEPS 步内画虚线，
 * 别的时候不画。step 是现在的步，用来算离开始还有多久。
 */
export function airspaceOnMap(view: DailyAirspaceView | null, step: number): 'upcoming' | 'active' | null {
  if (view === null) return null;
  if (view.phase === 'active') return 'active';
  if (view.phase === 'upcoming' && view.start - (step % DAY_STEPS) <= AIRSPACE_PREVIEW_STEPS) return 'upcoming';
  return null;
}
