// 置顶小窗画面下方的一行文字，按先后取第一条有内容的：
// 林晓、何晴、孟川、程悦当中第一个有状态的人，高峰进行中的准时数，其余时候的第几天和时刻。
// 纯函数，只读游戏状态，不碰 DOM，不读系统时钟。
import { STR, fmt, peakName } from '../content/strings.zh.ts';
import { liveRows } from '../core/index.ts';
import type { SimState } from '../core/index.ts';
import type { StaffId } from '../render/scene.ts';
import { activePeak, clockText, dayNumber } from './schedule.ts';
import { staffLines } from './staff.ts';

/** 取人物状态的先后：林晓，何晴，孟川，程悦。 */
const STAFF_ORDER: readonly (readonly [StaffId, string])[] = [
  ['stationAttendant', STR.staff.stationAttendantName],
  ['mealPacker', STR.staff.mealPackerName],
  ['eastContact', STR.staff.eastContactName],
  ['coordinator', STR.staff.coordinatorName],
];

/**
 * 高峰进行中，这一场到现在为止的准时数和总数。口径与小票下面各片区的结果相同（核心的 liveRows）：
 * 总数是已经有结果的订单，准时、超时和取消都算，还在路上又没到承诺时间的不算。不在高峰里为 null。
 */
export function peakScore(state: SimState): { readonly onTime: number; readonly total: number } | null {
  const live = liveRows(state);
  if (live === null) return null;
  let onTime = 0;
  let total = 0;
  for (const row of live.rows) {
    onTime += row.onTime;
    total += row.onTime + row.late + row.cancelled;
  }
  return { onTime, total };
}

/** 小窗里现在写什么。 */
export function miniStatus(state: SimState): string {
  const lines = staffLines(state);
  for (const [id, name] of STAFF_ORDER) {
    const status = lines[id];
    if (status !== undefined) return fmt(STR.cityLife.miniStaff, { name, status });
  }
  const peak = activePeak(state.step);
  const score = peak === null ? null : peakScore(state);
  if (peak !== null && score !== null) return fmt(STR.cityLife.miniPeak, { peak: peakName(peak), ...score });
  return fmt(STR.cityLife.miniClock, { day: dayNumber(state.step), time: clockText(state.step) });
}
