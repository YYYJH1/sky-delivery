import { BUSINESS_EXPANSION_V1, CROSS_DISTRICT_LINE, EXPRESS_LINE } from '../content/business_v1.ts';
import { DAY_STEPS, PROMISE_STEPS } from './constants.ts';
import type { BusinessEvent, EventSchedule, Order, SimState } from './types.ts';

/** 事件日程：结局之后记在业务扩展里，结局之前记在 business.events 里。还没有排过事件时为 undefined。 */
export function eventSchedule(state: SimState): EventSchedule | undefined {
  const business = state.campaign?.business;
  return business?.expansion ?? business?.events;
}

export function activeBusinessEvent(state: SimState, step = state.step): BusinessEvent | null {
  const event = eventSchedule(state)?.today;
  if (event == null || Math.floor(step / DAY_STEPS) !== event.day) return null;
  const tick = step % DAY_STEPS;
  return tick >= event.start && tick < event.end ? event : null;
}

export function orderPromiseSteps(order: Pick<Order, 'line'>): number {
  if (order.line === CROSS_DISTRICT_LINE) return BUSINESS_EXPANSION_V1.crossPromise;
  return order.line === EXPRESS_LINE ? BUSINESS_EXPANSION_V1.expressPromise : PROMISE_STEPS;
}
