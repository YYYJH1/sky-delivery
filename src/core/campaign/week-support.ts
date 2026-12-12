import { DroneState, PROMISE_STEPS } from '../constants.ts';
import { droneStepDistance } from '../fleet-kinds.ts';
import { dist } from '../world.ts';
import { dayOf } from '../systems/schedule.ts';
import type { DeliveryCount, SimState } from '../types.ts';
import { deliveryCount, peakOrdinary, stationArea } from './delivery-review.ts';
import {
  OPERATING_WEEK_OTHER_RATE, OPERATING_WEEK_TARGET_RATE, WEEK_COMMISSION_DAYS, commissionProgress,
  operatingWeekDonorDrones, operatingWeekFocus, operatingWeekSupportEditDay, operatingWeekSupportPlan, operatingWeekTargetMinOrders,
} from './operating-week.ts';

interface Candidate {
  station: number;
  district: number;
  idle: number;
  local: DeliveryCount;
  pickupSteps: number;
}

/** 建议只读。跨日预约也只参考已结束的同一时段，不拿今天未送完的单估算准时率。 */
export function weekSupportAdvice(state: SimState) {
  const week = state.campaign?.operatingWeek;
  const day = operatingWeekSupportEditDay(state);
  if (!week || day === null || operatingWeekSupportPlan(state, day)) return null;
  const { district, peak } = operatingWeekFocus(state, day)!;
  const previous = dayOf(state.step) - 1;
  const orders = peakOrdinary(state, previous, peak, district);
  if (previous < 0 || orders.length < operatingWeekTargetMinOrders(district)) return { reason: 'sample' } as const;
  const target = deliveryCount(orders);
  const needsShift = week.commission === 'support' && commissionProgress(week) < WEEK_COMMISSION_DAYS;
  if (!needsShift && target.onTime * 100 >= target.total * OPERATING_WEEK_TARGET_RATE) return { reason: 'steady', target } as const;

  const candidates: Candidate[] = [];
  let eligible = false;
  let spare = false;
  for (const site of state.stations) {
    const ids = operatingWeekDonorDrones(state, site.id, district);
    if (ids.length < 3) continue;
    const from = stationArea(state, site.id)!;
    const ordinary = peakOrdinary(state, previous, peak, from);
    const local = deliveryCount(ordinary);
    if (local.total < operatingWeekTargetMinOrders(from)) continue;
    // 按其余飞机上场实际准时数检查底线，不预支它们接手新任务后的成绩。
    const kept = deliveryCount(ordinary.filter(o => o.drone !== ids[0]));
    if (kept.onTime * 100 < local.total * OPERATING_WEEK_OTHER_RATE) continue;
    eligible = true;
    // setWeekSupport 按编号取第一架。它必须已回本站，并且本站至少还留一架空机。
    const idle = ids.filter(id => {
      const drone = state.drones[id]!;
      return drone.state === DroneState.Dock && drone.station === site.id && drone.transfer === undefined;
    });
    if (idle.length < 2 || idle[0] !== ids[0]) continue;
    spare = true;
    // 高峰第一段飞往商家，按上次重点区各取餐点的实际单量加权。
    const distance = orders.reduce((sum, order) => {
      const shop = state.world.merchants[order.merchant]!;
      return sum + dist(shop.x, shop.y, site.x, site.y);
    }, 0) / orders.length;
    const pickupSteps = distance / droneStepDistance(state, state.drones[ids[0]!]!);
    // 取餐空飞预计就要用掉一半时限时，留给排队、取送的时间太少。
    if (pickupSteps * 2 >= PROMISE_STEPS) continue;
    candidates.push({ station: site.id, district: from, local, idle: idle.length, pickupSteps });
  }
  const choice = candidates.sort((a, b) => a.pickupSteps - b.pickupSteps || b.idle - a.idle || a.station - b.station)[0];
  if (!choice) return { reason: spare ? 'far' : eligible ? 'busy' : 'local' } as const;
  return { reason: 'offer', choice, target } as const;
}
