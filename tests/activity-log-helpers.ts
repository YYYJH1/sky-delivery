// 片区活动记录的测试共用的小工具：办完一场活动、放晚高峰的订单。
import { DAY_STEPS, EVENING_WINDOW, districtActivityWaves, orderById } from '../src/core/index.ts';
import type { DistrictActivityDistrict, DistrictActivityMode, Order, SimState } from '../src/core/index.ts';
import { businessArrivals, businessTrials } from '../src/core/campaign/business.ts';
import { campaignOf, outcomeOrder } from './campaign-helpers.ts';
import { at, bookActivity, cancelOrder, deliverLate, deliverOnTime } from './staff-helpers.ts';

export type Outcome = 'onTime' | 'late' | 'cancelled';

const OUTCOMES: Record<Outcome, (order: Order) => void> = {
  onTime: deliverOnTime,
  late: deliverLate,
  cancelled: (order) => cancelOrder(order, order.tOrder + 100),
};

/** 现在这场活动已经发出的订单，按出现的先后。 */
export function activityOrders(state: SimState): Order[] {
  return campaignOf(state).districtActivity!.orderIds.map((id) => orderById(state, id)!);
}

/** 预约一场活动，到每一批出餐的时刻发单，返回出餐日。订单还没有结果。 */
export function issueActivity(
  state: SimState, district: DistrictActivityDistrict, mode: DistrictActivityMode, donor?: { station: number; count: 1 | 2 },
): number {
  const day = bookActivity(state, district, mode, donor);
  for (const { tick } of districtActivityWaves({ district, mode })) {
    at(state, day, tick);
    businessArrivals(state);
  }
  return day;
}

/** 给订单依次定结局：outcomes 不够长时从头再来。 */
export function decide(orders: readonly Order[], outcomes: readonly Outcome[]): void {
  orders.forEach((order, i) => OUTCOMES[outcomes[i % outcomes.length]!](order));
}

/**
 * 预约并办完一场活动：每一批出餐的时刻发单，订单按 outcomes 的顺序（不够时从头再来）送达、送晚或退单，然后结算。
 * 结算之后时钟停在活动日的最后一批出餐之后。返回出餐日。
 */
export function runActivity(
  state: SimState, district: DistrictActivityDistrict, mode: DistrictActivityMode, outcomes: readonly Outcome[],
  donor?: { station: number; count: 1 | 2 },
): number {
  const day = issueActivity(state, district, mode, donor);
  decide(activityOrders(state), outcomes);
  at(state, day, districtActivityWaves({ district, mode }).at(-1)!.tick + 100);
  businessTrials(state);
  return day;
}

/** 活动日晚高峰里送往 district 的订单：onTime 张准时，late 张超时，cancelled 张退单。 */
export function eveningOrders(state: SimState, day: number, district: number, counts: { onTime?: number; late?: number; cancelled?: number }): void {
  let tOrder = day * DAY_STEPS + EVENING_WINDOW.start + 10 + state.orders.length;
  for (const [key, n] of Object.entries(counts) as [Outcome, number][]) {
    for (let i = 0; i < n; i++, tOrder++) {
      outcomeOrder(state, key === 'cancelled' ? { district, tOrder, cancelled: tOrder + 900 } : { district, tOrder, delivered: tOrder + (key === 'onTime' ? 200 : 400) });
    }
  }
}
