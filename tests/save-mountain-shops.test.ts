// 山城有 40 家店，比原城（36 家）多。店编号 36 以上的业务批次、合同店和店庆事件都要能存能读。
import { describe, expect, it } from 'vitest';
import { DAY_STEPS, hashState, mapForCity } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, dayRecordStub, quietState } from './campaign-helpers.ts';

/** 山城的一局：业务批次、合同店、候选店、事件日程和日结记录里的预报，用到的都是店编号最大的那家店。 */
function mountainWith(shop: number): SimState {
  const state = quietState({ city: 'mountain' });
  const campaign = campaignOf(state);
  const line = campaign.business.lines[1]!;
  Object.assign(line, {
    phase: 'active', startDay: 1, candidates: [shop], shop,
    batch: { day: 3, shop, tier: 1, trial: false, firstOrder: 0, total: 1, planned: [{ tick: 1650, shop, building: 0, prepSteps: 50 }], orderIds: [] },
  });
  const festival = { kind: 'festival', day: 4, start: 600, end: 1500, shop } as const;
  campaign.business.events = { today: null, tomorrow: festival, last: 'festival' };
  campaign.days.push({ ...dayRecordStub(3), businessNotice: festival });
  state.step = 3 * DAY_STEPS + 100;
  return state;
}

function saved(state: SimState): ReturnType<typeof parseSave> {
  const result = serializeSave(state, 0);
  if (!result.ok) throw new Error(result.reason.message);
  return parseSave(result.text);
}

describe('山城的店编号', () => {
  const top = mapForCity('mountain').shops.length - 1;

  it('山城的店比原城多，店编号的上限取店最多的城市', () => {
    expect(top).toBeGreaterThan(mapForCity('original').shops.length - 1);
    expect(mapForCity('waterTown').shops.length).toBeLessThanOrEqual(top + 1);
  });

  it('店编号最大的那家店出现在业务批次、合同店、事件日程和日结预报里，存档能存能读，状态和哈希不变', () => {
    const state = mountainWith(top);
    const loaded = saved(state);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(hashState(loaded.state)).toBe(hashState(state));
  });

  it('比最大的店编号再大一号的存档仍然拦下', () => {
    const state = mountainWith(top + 1);
    expect(serializeSave(state, 0).ok).toBe(false);
  });
});
