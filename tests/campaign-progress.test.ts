import { describe, expect, it } from 'vitest';
import { DAY_STEPS, MAP_V1, advance, forecastChargeLimit, hashState, milestoneOptions, quoteCommand, replayOnCopy, settleAway, settleDay } from '../src/core/index.ts';
import { addOnTime, recordBusinessTier } from '../src/core/campaign/progress.ts';
import { creditOrder } from '../src/core/systems/settlement.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { serviceView } from '../src/ui/service.ts';
import { campaignOf, expectRejected, must, outcomeOrder, quietState, roofWhere, withMoney } from './campaign-helpers.ts';

describe('服务成绩和阶段奖励', () => {
  it('只累计准时送达，首次达成后的奖励经过离开和存读档仍可领取', () => {
    const state = quietState();
    const campaign = campaignOf(state);
    addOnTime(campaign.progress, 299, state.step);
    const late = outcomeOrder(state, { district: 0, tOrder: 20, delivered: 600 });
    creditOrder(state, late);
    expect(campaign.progress.onTime).toBe(299);
    const onTime = outcomeOrder(state, { district: 0, tOrder: 40, delivered: 180 });
    creditOrder(state, onTime);
    advance(state, 181);
    const id = 'onTime-300';
    expect(milestoneOptions(campaign.progress, id)).toEqual(['businessSlot', 'halfPrice']);
    expect(serviceView(campaign).pending).toBe(1);
    settleAway(state, 30 * 60);
    const saved = serializeSave(state, 1800_000);
    if (!saved.ok) throw new Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(hashState(loaded.state)).toBe(hashState(state));
    must(loaded.state, { type: 'claimMilestoneReward', milestone: id, reward: 'businessSlot' });
    expect(campaignOf(loaded.state).progress.rewards.businessSlots).toBe(1);
    expectRejected(loaded.state, { type: 'claimMilestoneReward', milestone: id, reward: 'halfPrice' }, 'milestoneRewardUnavailable');
  });

  it('下一次成功的改装消耗半价，退站只退实际支付的金额', () => {
    const state = withMoney(quietState(), 100_000);
    const campaign = campaignOf(state);
    addOnTime(campaign.progress, 300, state.step);
    must(state, { type: 'claimMilestoneReward', milestone: 'onTime-300', reward: 'halfPrice' });
    const roof = roofWhere((r) => r.district === 0 && !r.opening);
    const station = must(state, { type: 'buildStation', roof });
    expect(campaign.progress.rewards.discounts).toBe(1);
    const upgrade = { type: 'upgradeGate', station } as const;
    const price = quoteCommand(state, upgrade).price;
    const money = campaign.money;
    must(state, upgrade);
    expect(campaign.money).toBe(money - price);
    expect(campaign.progress.rewards.discounts).toBe(0);
    expect(quoteCommand(state, { type: 'refundStation', station }).price).toBe(price + campaign.stations[station]!.built.paid);
    expect(forecastChargeLimit(state)).toBe(4);
  });

  it('奖励也做给尚未达标的对照副本，副本仍按自己的准时单计数', () => {
    const state = quietState();
    const copy = structuredClone(state);
    addOnTime(campaignOf(state).progress, 300, 0);
    const claim = { type: 'claimMilestoneReward', milestone: 'onTime-300', reward: 'businessSlot' } as const;
    must(state, claim);
    expect(replayOnCopy(copy, state, claim)).toBe(true);
    expect(campaignOf(copy).progress.onTime).toBe(0);
    expect(campaignOf(copy).progress.rewards.businessSlots).toBe(1);
  });

  it('格式 5 按日结和当前日实绩恢复里程碑和未领取的奖励', () => {
    const state = quietState();
    const campaign = campaignOf(state);
    for (let i = 0; i < 300; i++) {
      outcomeOrder(state, { district: 0, tOrder: 0, delivered: 200 });
    }
    state.step = DAY_STEPS;
    settleDay(state, 0);
    outcomeOrder(state, { district: 0, tOrder: DAY_STEPS, delivered: DAY_STEPS + 200 });
    state.step += 201;
    recordBusinessTier(campaign, 0, 3, state.step);
    expect(campaign.progress.milestones.find((item) => item.id === 'business-0')?.roof).toBe(MAP_V1.roofs.findIndex((r) => r.opening));
    const old = { ...state, procurement: undefined, campaign: { ...campaign, progress: undefined } };
    const loaded = parseSave(JSON.stringify({ format: 'sky-delivery-save', version: 5, contentVersion: 8, savedAt: 0, state: old }));
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(loaded.migratedFrom).toBe(5);
    const progress = campaignOf(loaded.state).progress;
    expect(progress.onTime).toBe(301);
    expect(progress.milestones).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'onTime-300', reward: null }),
      expect.objectContaining({ id: 'day-95', reward: null }),
    ]));
  });
});
