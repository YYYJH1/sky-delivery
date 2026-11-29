// 日结已把前一天的结果写进记录。窗口之外的订单和按秒统计可以从经营状态中移出。
import { OrderStatus, STEPS_PER_SECOND } from '../constants.ts';
import type { SimState } from '../types.ts';
import { resultStep, windowOfDay } from './rating.ts';

/** 只移出可安全移出的连续前缀，保留订单编号和数组下标之间的对应关系。 */
function finishedPrefix(state: SimState, cutoff: number): number {
  const queued = new Set(state.openQueue);
  let count = 0;
  for (const order of state.orders) {
    if (order.status !== OrderStatus.Delivered && order.status !== OrderStatus.Cancelled) break;
    const at = resultStep(order);
    if (at < 0 || at >= cutoff || queued.has(order.id)) break;
    count += 1;
  }
  return count;
}

/** 在新一天的日结之后调用。已经有结果的订单对象可与推演副本共用，只改数组。 */
export function compactHistory(state: SimState, day: number): void {
  if (state.campaign === null || state.config.keepHistory) return;

  const count = finishedPrefix(state, windowOfDay(day).from);
  if (count > 0) {
    state.orders.splice(0, count);
    state.orderBase += count;
  }

  const second = Math.floor(state.step / STEPS_PER_SECOND);
  const elapsed = second - state.secondBase;
  const stats = state.stats;
  for (const table of [stats.landWait, stats.bayEmpty, stats.bayTotal]) {
    for (const row of table) row.splice(0, elapsed);
  }
  state.secondBase = second;
  stats.early = stats.early.filter((event) => event.day >= day);
}
