import { BUSINESS_EXPANSION_V1, CROSS_DISTRICT_LINE, EXPRESS_LINE } from '../content/business_v1.ts';
import { DAY_STEPS, PROMISE_STEPS } from './constants.ts';
import type { BusinessEvent, Order, SimState } from './types.ts';

export function activeBusinessEvent(state: SimState, step = state.step): BusinessEvent | null {
  const event = state.campaign?.business.expansion?.today;
  if (event == null || Math.floor(step / DAY_STEPS) !== event.day) return null;
  const tick = step % DAY_STEPS;
  return tick >= event.start && tick < event.end ? event : null;
}

export function orderPromiseSteps(order: Pick<Order, 'line'>): number {
  if (order.line === CROSS_DISTRICT_LINE) return BUSINESS_EXPANSION_V1.crossPromise;
  return order.line === EXPRESS_LINE ? BUSINESS_EXPANSION_V1.expressPromise : PROMISE_STEPS;
}
