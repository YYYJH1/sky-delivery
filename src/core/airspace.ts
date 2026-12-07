// 限飞区：沙盒和短关里一次性的限飞（start 和 end 是绝对的步），或经营模式里每天定时的限飞（start 和 end 是天内的步）。
// 核心里判断限飞都从这里取，不直接读配置：每天定时的限飞在这里变成「现在要考虑的那一次」，其余代码照一次性限飞的做法处理。
import { DAY_STEPS } from './constants.ts';
import type { DailyRestriction, FlightRestriction, SimState } from './types.ts';

/** 每天定时的限飞最近一次算出的时段：同一天里反复取，得到同一个对象。 */
const latest = new WeakMap<DailyRestriction, { day: number; period: FlightRestriction }>();

/** 状态里有没有限飞：一次性的，或者每天定时的。有限飞时派单、飞行和降落都按限飞的做法预测。 */
export function hasFlightRestriction(state: Pick<SimState, 'config'>): boolean {
  return state.config.flightRestriction !== undefined || state.config.dailyRestriction !== undefined;
}

/** 第 day 天（从 0 数起）的限飞时段，start 和 end 换成绝对的步。 */
export function dailyWindow(daily: DailyRestriction, day: number): FlightRestriction {
  const cached = latest.get(daily);
  if (cached !== undefined && cached.day === day) return cached.period;
  const base = day * DAY_STEPS;
  const period: FlightRestriction = { x0: daily.x0, y0: daily.y0, x1: daily.x1, y1: daily.y1, start: base + daily.start, end: base + daily.end };
  latest.set(daily, { day, period });
  return period;
}

/**
 * 第 step 步要考虑的限飞：第一个还没有结束的时段。
 * 一次性的限飞照原样返回，与 step 无关。每天定时的限飞，step 在当天时段结束之前取当天的时段，之后取第二天的时段，
 * 所以「时段已经结束」和「时段还没开始」在调用的代码看来与一次性限飞完全相同。一次预测不会跨过一整天，只看这一个时段就够。
 * 没有限飞时返回 undefined。
 */
export function restrictionAt(state: Pick<SimState, 'config'>, step: number): FlightRestriction | undefined {
  const { flightRestriction, dailyRestriction } = state.config;
  if (dailyRestriction === undefined) return flightRestriction;
  const day = Math.floor(step / DAY_STEPS);
  return dailyWindow(dailyRestriction, step < day * DAY_STEPS + dailyRestriction.end ? day : day + 1);
}

/**
 * 限飞时段正在进行，或者在 ahead 步之内就要开始：限飞对这一刻开始的一趟飞行有可能起作用。
 * 取第一个还没有结束的时段（restrictionAt）：每天定时的限飞在时段结束之后看第二天的，一次性的限飞结束之后不再算。没有限飞时为 false。
 * ahead 取一趟飞行最长要多少步，这一趟开始之后限飞才可能碰到它的，就是这个窗口里的时刻。
 */
export function restrictionNear(state: Pick<SimState, 'config'>, step: number, ahead: number): boolean {
  const restriction = restrictionAt(state, step);
  return restriction !== undefined && step < restriction.end && step + ahead >= restriction.start;
}

/** 现在要考虑的限飞，即 restrictionAt(state, state.step)。 */
export function currentRestriction(state: SimState): FlightRestriction | undefined {
  return restrictionAt(state, state.step);
}
