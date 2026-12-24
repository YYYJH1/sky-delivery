import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DAY_STEPS, MAP_V1, advance, forecastChargeLimit, hashState, milestoneOptions, quoteCommand, regularStationCount, replayOnCopy, settleAway, settleDay } from '../src/core/index.ts';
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
    expect(milestoneOptions(campaign.progress, id, regularStationCount(state))).toEqual(['businessSlot', 'halfPrice']);
    expect(serviceView(campaign, state.config.city, regularStationCount(state)).pending).toBe(1);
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

  it('累计单数上面先写近处的一项奖励：先三星，再四星，再全天准时率，累计单数快到时不写', () => {
    const state = quietState();
    const campaign = campaignOf(state);
    const nearest = () => serviceView(campaign, state.config.city, 1).nearest;
    const earn = (id: string) => campaign.progress.milestones.push({ id, step: 0, roof: 0, reward: null });
    // 开局：老街三星最近，300 单还远
    expect(nearest()).toBe('下一项奖励　老街首次达到三星');
    // 写字楼区开通了，星级低的排在后面
    campaign.districts[1]!.open = true;
    campaign.districts[0]!.star = 2;
    expect(nearest()).toBe('下一项奖励　老街首次达到三星');
    earn('district-0-3');
    expect(nearest()).toBe('下一项奖励　写字楼区首次达到三星');
    earn('district-1-3');
    campaign.districts[0]!.star = 3;
    expect(nearest()).toBe('下一项奖励　老街首次达到四星');
    earn('district-0-4');
    earn('district-1-4');
    expect(nearest()).toBe('下一项奖励　全天准时率首次达到 95%');
    // 累计准时到了 300 单的八成，下面那一行就是最近的目标
    campaign.progress.onTime = 239;
    expect(nearest()).not.toBeNull();
    campaign.progress.onTime = 240;
    expect(nearest()).toBeNull();
    // 过了 300 单，下一个目标是 1,000 单，又远了
    campaign.progress.onTime = 301;
    expect(nearest()).toBe('下一项奖励　全天准时率首次达到 95%');
    earn('day-95');
    expect(nearest()).toBeNull();
  });

  it('常规站不到两座时起降点名额换成下一个长期奖励，界面列出的和命令接受的一致，领过的不受影响', () => {
    const state = withMoney(quietState(), 100_000);
    const campaign = campaignOf(state);
    addOnTime(campaign.progress, 1000, 0);
    // 第二个里程碑轮到起降点名额
    const id = 'onTime-1000';
    const pad = { type: 'claimMilestoneReward', milestone: id, reward: 'padSlot' } as const;
    const offered = () => serviceView(campaign, state.config.city, regularStationCount(state)).milestones.find((item) => item.id === id)!.options;
    const note = (reward: string) => offered().find((option) => option.command.reward === reward)?.note;

    expect(regularStationCount(state)).toBe(1);
    expect(milestoneOptions(campaign.progress, id, 1)).toEqual(['forecastSlot', 'halfPrice']);
    expect(offered().map((option) => option.command.reward)).toEqual(['forecastSlot', 'halfPrice']);
    for (const option of offered()) expect(quoteCommand(state, option.command).ok).toBe(true);
    expectRejected(state, pad, 'milestoneRewardUnavailable');
    expect(note('forecastSlot')).toBe('没用完的推演可以多存 1 次，每场高峰小结后仍加 1 次');
    expect(note('halfPrice')).toBe('下一次升级起降口或购买改装，价格自动减半');

    const roof = roofWhere((r) => r.district === 0 && !r.opening);
    const station = must(state, { type: 'buildStation', roof });
    expect(offered().map((option) => option.command.reward)).toEqual(['padSlot', 'halfPrice']);
    for (const option of offered()) expect(quoteCommand(state, option.command).ok).toBe(true);
    expect(note('padSlot')).toBe('可以多建一座起降点，建造费用另付。起降点最多 4 个停机位，适合建在店铺旁边');

    // 第二座站当天退掉，名额又不给了
    const returned = structuredClone(state);
    must(returned, { type: 'refundStation', station });
    expectRejected(returned, pad, 'milestoneRewardUnavailable');

    // 已经领过的不受退站影响
    must(state, pad);
    must(state, { type: 'refundStation', station });
    expect(campaign.progress.rewards.padSlots).toBe(1);
    expect(campaign.progress.milestones.find((item) => item.id === id)!.reward).toBe('padSlot');
  });

  it('奖励按钮下面画出说明', () => {
    const source = readFileSync(new URL('../src/ui/components.tsx', import.meta.url), 'utf8');
    expect(source).toContain('{option.note === null ? null : <small class="service-reward-note"');
    // 英文里服务页的小字默认不折行，说明要能折行，否则超出纸张的半句看不见
    const css = readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.service-row small\.service-reward-note \{[^}]*white-space: normal;/);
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
