import { DAY_STEPS, EVENING_WINDOW, NOON_WINDOW, STEPS_PER_SECOND } from '../constants.ts';
import type { DispatchPlan, DispatcherState, RuleSet, SimState } from '../types.ts';

export const DISPATCHER_PRICE = 1400;
export const DISPATCH_PERIODS = [0, NOON_WINDOW.start, NOON_WINDOW.end, EVENING_WINDOW.start, EVENING_WINDOW.end] as const;
export const DISPATCH_BACKLOG_MAX = 40;

export function dispatchPeriodAt(step: number): number {
  const firstFuture = DISPATCH_PERIODS.findIndex((start) => start > step % DAY_STEPS);
  return (firstFuture < 0 ? DISPATCH_PERIODS.length : firstFuture) - 1;
}

export function dispatcherAvailable(state: SimState): boolean {
  return state.campaign?.ending != null && state.campaign.ruleSets !== null;
}

export function createDispatcher(state: SimState): DispatcherState {
  const presets = state.campaign?.ruleSets;
  const periods = DISPATCH_PERIODS.map((_, period): DispatchPlan => ({
    rules: { ...((period < 3 ? presets?.noon : presets?.evening) ?? state.rules) },
    fallback: null,
  }));
  return { periods, since: -1, triggeredAt: null, manual: false };
}

function copyRules(state: SimState, rules: RuleSet): void {
  for (const column of ['select', 'zone', 'pool'] as const) {
    const to = rules[column];
    const from = state.rules[column];
    if (from === to) continue;
    state.stats.ruleChanges.push({ step: state.step, column, from, to });
    state.rules[column] = to;
  }
}

/** 触发积压预案后持续到下一时段，或由玩家调整。 */
export function applyDispatcher(state: SimState, refresh = false): void {
  const dispatcher = state.campaign?.dispatcher;
  if (dispatcher === undefined) return;
  const period = dispatchPeriodAt(state.step);
  const plan = dispatcher.periods[period];
  if (plan === undefined) return;
  const since = state.step - state.step % DAY_STEPS + (DISPATCH_PERIODS[period] as number);
  if (dispatcher.since !== since) {
    dispatcher.since = since;
    dispatcher.triggeredAt = null;
    dispatcher.manual = false;
    copyRules(state, plan.rules);
  }
  if (dispatcher.manual) return;
  if (refresh) copyRules(state, plan.rules);
  if (plan.fallback !== null && dispatcher.triggeredAt === null &&
      (refresh || state.step % STEPS_PER_SECOND === 0) && state.pending.length >= plan.fallback.backlog) {
    dispatcher.triggeredAt = state.step;
    copyRules(state, { ...plan.rules, select: plan.fallback.select });
  }
}
