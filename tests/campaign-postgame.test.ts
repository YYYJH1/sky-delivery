import { describe, expect, it } from 'vitest';
import { NOON_WINDOW, addOrder, creditOrder, hashState, openShadow, quoteCommand, splitRuleSets } from '../src/core/index.ts';
import { applyDispatcher } from '../src/core/campaign/dispatcher.ts';
import { regularArrivals } from '../src/core/campaign/neighborhood.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import { campaignOf, expectRejected, must, outcomeOrder, quietState, withMoney } from './campaign-helpers.ts';

function completedCity() {
  const state = withMoney(quietState());
  splitRuleSets(state);
  state.capacity = 2;
  campaignOf(state).ending = { step: 0, days: 1, orders: 0 };
  return state;
}

describe('达成经营目标后的玩法', () => {
  it('调度员按时段执行积压预案，手动覆盖持续到下一时段', () => {
    expectRejected(quietState(), { type: 'hireDispatcher' }, 'dispatcherUnavailable');
    const state = completedCity();
    const campaign = campaignOf(state);
    must(state, { type: 'hireDispatcher' });
    const preset = { select: 'fifo', zone: 'global', pool: 'any' };
    must(state, { type: 'setDispatchPlan', period: 0, plan: { rules: preset, fallback: { select: 'deadline', backlog: 2 } } });
    expect(quoteCommand(state, { type: 'setDispatchPlan', period: 5, plan: { rules: preset, fallback: null } }).ok).toBe(false);
    expect(state.rules).toEqual(preset);
    for (let i = 0; i < 2; i++) addOrder(state, { merchant: 0, building: 0, prepSteps: 1, portion: 1 });
    state.step = 10;
    applyDispatcher(state);
    expect(state.rules.select).toBe('deadline');
    expect(campaign.dispatcher?.triggeredAt).toBe(10);
    state.pending = [];
    state.step = 20;
    applyDispatcher(state);
    expect(state.rules.select).toBe('deadline');
    must(state, { type: 'setRules', rules: { select: 'roundtrip' } });
    expect(campaign.dispatcher?.manual).toBe(true);
    applyDispatcher(state);
    expect(state.rules.select).toBe('roundtrip');
    state.step = NOON_WINDOW.start;
    applyDispatcher(state);
    expect(campaign.dispatcher).toMatchObject({ manual: false, since: NOON_WINDOW.start, triggeredAt: null });
    const comparison = openShadow(structuredClone(state), 0, 'noon');
    expect(comparison.state.campaign?.dispatcher).toBeUndefined();
    expect(computeUiData(state)?.board?.tabs).toBeNull();
    const save = serializeSave(state, 0);
    if (!save.ok) throw new Error(save.reason.message);
    const loaded = parseSave(save.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(hashState(loaded.state)).toBe(hashState(state));
  });

  it('达标楼宇生成复购，装饰随存档保存且不改资金和运力', () => {
    const state = completedCity();
    const campaign = campaignOf(state);
    expectRejected(state, { type: 'decorateStation', station: 0, decoration: 'plants' }, 'decorationLocked');
    campaign.districts[0]!.star = 5;
    const money = campaign.money;
    const bays = state.stations[0]?.bays;
    must(state, { type: 'decorateStation', station: 0, decoration: 'lantern' });
    expect(campaign.money).toBe(money);
    expect(state.stations[0]?.bays).toBe(bays);
    must(state, { type: 'enableRegulars' });
    for (let i = 0; i < 8; i++) creditOrder(state, outcomeOrder(state, { district: 0, tOrder: i, delivered: i + 100 }));
    state.config.orderEndStep = null;
    state.step = 420;
    regularArrivals(state);
    const order = state.orders.find((item) => item.regular === true);
    expect(order).toMatchObject({ line: -1, tOrder: 420 });
    expect(computeUiData(state, { noteDistrict: 0, boardPeak: null, dayEndOpen: false, reportOpen: true })?.neighborhood?.entries).toHaveLength(1);
    const save = serializeSave(state, 0);
    if (!save.ok) throw new Error(save.reason.message);
    const loaded = parseSave(save.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(hashState(loaded.state)).toBe(hashState(state));
  });
});
