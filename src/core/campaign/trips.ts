// 把订单归成一趟一趟。核心不另记航迹，只看每张订单由哪架无人机送、派单和有结果的步。
// 航线回放按它连线，效果记录里货箱的「每趟几单」按它数趟。
import { peakWindow, summaryStep } from '../systems/schedule.ts';
import type { PeakName } from '../systems/schedule.ts';
import type { Order, SimState } from '../types.ts';
import { isBusinessPeakOrder } from './business.ts';

/**
 * 同一架无人机的订单按派单步排好，连成一趟。下一张订单的派单步不晚于这一趟里已有订单的送达步，
 * 或者早于已有订单的取消步，就是插进了同一条路线：派单在一步里先退单、再派单、最后才是无人机送达，
 * 所以派单步等于送达步仍在同一趟，等于取消步已经是新的一趟。还在路上的订单一直算这一趟没结束。
 */
export function tripsOf(orders: readonly Order[]): Order[][] {
  const sorted = [...orders].sort((a, b) => a.tAssign - b.tAssign || a.id - b.id);
  const out: Order[][] = [];
  let group: Order[] = [];
  let delivered = -1;
  let cancelled = -1;
  for (const order of sorted) {
    if (group.length > 0 && !(order.tAssign <= delivered || order.tAssign < cancelled)) {
      out.push(group);
      group = [];
      delivered = -1;
      cancelled = -1;
    }
    group.push(order);
    if (order.tDeliver >= 0) delivered = Math.max(delivered, order.tDeliver);
    else if (order.tCancel >= 0) cancelled = Math.max(cancelled, order.tCancel);
    else delivered = Number.POSITIVE_INFINITY;
  }
  if (group.length > 0) out.push(group);
  return out;
}

/**
 * 一场高峰平均每趟带几单。数的是送过这场高峰的订单、并且在小结时刻之前送达过的那些趟，每趟按带上的全部订单算，途中取消的不算。
 * 不用起飞的架次当分母：下单时段结束以后才派出的趟不计入架次，积压越多，算出来的数越偏大。
 * 只看小结时刻之前派出的订单，所以小结时和日结时算出来的数相同。配送车送的订单没有趟。
 * 没有送达过，或者这场高峰的订单已经移出状态时为 null。
 */
export function ordersPerTrip(state: SimState, day: number, peak: PeakName): number | null {
  const { start, end } = peakWindow(day, peak);
  const cut = summaryStep(day, peak);
  const byDrone = new Map<number, Order[]>();
  for (const order of state.orders) {
    if (order.drone < 0 || order.tAssign < 0 || order.tAssign >= cut || order.vehicle !== undefined) continue;
    const list = byDrone.get(order.drone);
    if (list === undefined) byDrone.set(order.drone, [order]);
    else list.push(order);
  }
  let trips = 0;
  let carried = 0;
  for (const orders of byDrone.values()) {
    for (const trip of tripsOf(orders)) {
      const counted = trip.some((o) => o.tDeliver >= 0 && o.tDeliver < cut && ((o.tOrder >= start && o.tOrder < end) || isBusinessPeakOrder(o, day, peak)));
      if (!counted) continue;
      trips += 1;
      for (const o of trip) if (o.tCancel < 0 || o.tCancel >= cut) carried += 1;
    }
  }
  return trips === 0 ? null : carried / trips;
}
