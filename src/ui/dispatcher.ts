import { RULE_IDS, STR, fmt, ruleCard } from '../content/strings.zh.ts';
import type { RuleId } from '../content/strings.zh.ts';
import { DISPATCHER_PRICE, DISPATCH_BACKLOG_MAX, DISPATCH_PERIODS, dispatchPeriodAt, dispatcherAvailable, ruleOpen } from '../core/index.ts';
import type { Command, RuleColumn, SimState } from '../core/index.ts';
import { CAMPAIGN_RULES_V1 } from '../content/rules_v1.ts';
import { clockText } from './schedule.ts';

const TEXT = STR.dispatchPlan;
const COLUMNS = ['select', 'zone', 'pool'] as const;
export type DispatchUiCommand = Extract<Command, { type: 'hireDispatcher' | 'setDispatchPlan' | 'resumeDispatchPlan' }>;

export function dispatcherView(state: SimState) {
  if (!dispatcherAvailable(state)) return null;
  const dispatcher = state.campaign?.dispatcher;
  const period = dispatchPeriodAt(Math.max(0, dispatcher?.since ?? state.step - 1));
  const plan = dispatcher?.periods[period];
  const label = (id: string): string => RULE_IDS.includes(id as RuleId) ? ruleCard(id as RuleId, state.config.city).name : id;
  const fallback = plan?.fallback;
  const status = dispatcher?.manual === true ? TEXT.manual
    : dispatcher?.triggeredAt != null && fallback != null
      ? fmt(TEXT.triggered, { count: fallback.backlog, rule: label(fallback.select) })
      : TEXT.plan;
  const choices = Object.fromEntries(COLUMNS.map((column) => [
    column, [...CAMPAIGN_RULES_V1[column], ...(column === 'pool' && state.capacity === 1 ? ['single'] : [])]
      .filter((id) => id === 'single' || ruleOpen(state, column, id))
      .map((id) => ({ id, label: label(id) })),
  ])) as Record<RuleColumn, { id: string; label: string }[]>;
  return {
    price: DISPATCHER_PRICE,
    dim: (state.campaign?.money ?? 0) < DISPATCHER_PRICE,
    manual: dispatcher?.manual ?? false,
    active: fmt(TEXT.active, { period: TEXT.periods[period] ?? '' }),
    status,
    maxBacklog: DISPATCH_BACKLOG_MAX,
    choices,
    periods: dispatcher?.periods.map((item, index) => ({
      ...item,
      name: TEXT.periods[index] ?? '',
      clock: clockText(DISPATCH_PERIODS[index] ?? 0),
    })) ?? null,
  };
}

export type DispatcherView = NonNullable<ReturnType<typeof dispatcherView>>;
