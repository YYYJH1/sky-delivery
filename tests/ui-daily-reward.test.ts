import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DAILY_REWARD_V1 } from '../src/content/daily_reward_v1.ts';
import { STR, fmt } from '../src/content/strings.zh.ts';
import { DAY_STEPS, NOON_WINDOW, applyCommand, lockDailyReward, settleDay } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { newCampaign } from '../src/ui/boot.ts';
import { latestDayEnd, rewardView } from '../src/ui/tickets.ts';
import { campaignOf, must, quietState, withMoney } from './campaign-helpers.ts';

/** 开通了日结二选一、刚做完第 3 天日结的状态：第 4 天的两张卡是 cards。 */
function settled(cards: ('loan' | 'price' | 'speed' | 'handover')[]): SimState {
  const state = withMoney(quietState({ orderEndStep: 0 }));
  const campaign = campaignOf(state);
  campaign.dailyReward = { day: -1, cards: [], choice: null, locked: true, lent: 0 };
  for (let day = 0; day < 3; day++) {
    state.step = (day + 1) * DAY_STEPS;
    settleDay(state, day);
  }
  state.step = 4 * DAY_STEPS - DAY_STEPS + 1;
  campaign.dailyReward = { day: 3, cards, choice: null, locked: false, lent: 0 };
  return state;
}

describe('日结小票上的奖励卡', () => {
  it('新开的经营档开通这项内容，沙盒和没有开通的状态没有这一项', () => {
    expect(newCampaign(7).campaign?.dailyReward).toEqual({ day: -1, cards: [], choice: null, locked: true, lent: 0 });
    expect(quietState().campaign?.dailyReward).toBeUndefined();
    expect(rewardView(quietState())).toBeNull();
  });

  it('两张卡的名称、卡面说明和适用条件取自词表，数取自内容表，没挑时第一张写默认', () => {
    const state = settled(['price', 'handover']);
    const view = rewardView(state);
    expect(view).not.toBeNull();
    const text = STR.dayEnd.reward;
    expect(view?.heading).toBe(text.heading);
    expect(view?.hint).toBe(text.hint);
    expect(view?.cards.map((c) => c.kind)).toEqual(['price', 'handover']);
    expect(view?.cards[0]).toEqual({
      kind: 'price', name: text.cards.price.name, when: text.cards.price.when,
      effect: fmt(text.cards.price.effect, { percent: Math.round((DAILY_REWARD_V1.priceFactor - 1) * 100) }),
    });
    expect(view?.cards[1]?.effect).toBe(fmt(text.cards.handover.effect, { percent: Math.round((1 - DAILY_REWARD_V1.handoverFactor) * 100) }));
    expect(view).toMatchObject({ selected: 0, picked: false, locked: false, note: null });
  });

  it('挑了第二张之后选中第二张，改回来再选第一张，午高峰开始之后只读', () => {
    const state = settled(['speed', 'price']);
    must(state, { type: 'chooseDailyReward', card: 1 });
    expect(rewardView(state)).toMatchObject({ selected: 1, picked: true, locked: false });
    must(state, { type: 'chooseDailyReward', card: 0 });
    expect(rewardView(state)).toMatchObject({ selected: 0, picked: true, locked: false });
    state.step = 3 * DAY_STEPS + NOON_WINDOW.start;
    lockDailyReward(state);
    const locked = rewardView(state);
    expect(locked).toMatchObject({ selected: 0, picked: true, locked: true });
    expect(locked?.hint).toBe(STR.dayEnd.reward.locked);
    expect(applyCommand(state, { type: 'chooseDailyReward', card: 1 })).toEqual({ ok: false, reason: 'dailyRewardUnavailable' });
  });

  it('借用卡生效之后写借了几架，没借到写原因，别的卡没有这一句', () => {
    const none = settled(['loan', 'price']);
    must(none, { type: 'chooseDailyReward', card: 0 });
    none.step = 3 * DAY_STEPS + NOON_WINDOW.start;
    lockDailyReward(none);
    expect(rewardView(none)?.note).toBe(STR.dayEnd.reward.notLent);
    const some = settled(['loan', 'price']);
    must(some, { type: 'buyBay', station: 0 });
    must(some, { type: 'buyBay', station: 0 });
    must(some, { type: 'chooseDailyReward', card: 0 });
    some.step = 3 * DAY_STEPS + NOON_WINDOW.start;
    lockDailyReward(some);
    expect(rewardView(some)?.note).toBe(fmt(STR.dayEnd.reward.lent, { count: DAILY_REWARD_V1.loanCount }));
    const other = settled(['price', 'loan']);
    other.step = 3 * DAY_STEPS + NOON_WINDOW.start;
    lockDailyReward(other);
    expect(rewardView(other)?.note).toBeNull();
  });

  it('没有卡可出、不是这一天的卡时不写奖励', () => {
    expect(rewardView(settled([]))).toBeNull();
    const stale = settled(['price', 'speed']);
    stale.step = 5 * DAY_STEPS + 10;
    expect(rewardView(stale)).toBeNull();
  });

  it('日结小票只在最近一次日结上带奖励卡', () => {
    const state = settled(['price', 'speed']);
    const ticket = latestDayEnd(state);
    expect(ticket?.reward?.cards).toHaveLength(2);
    expect(ticket?.index).toBe(campaignOf(state).days.length - 1);
    // 没有开通这项内容的局面，小票上没有这一块
    expect(latestDayEnd(withMoney(quietState({ orderEndStep: 0 })))).toBeNull();
    const off = withMoney(quietState({ orderEndStep: 0 }));
    off.step = DAY_STEPS;
    settleDay(off, 0);
    expect(latestDayEnd(off)?.reward).toBeNull();
  });
});

describe('奖励卡上的文字', () => {
  const text = STR.dayEnd.reward;

  it('提示写出改选的入口，名称同入口的按钮和页面标题，没选时生效的是写「默认」的那一张，到下一次日结时失效', () => {
    expect(text.hint).toBe('二选一。加成从明日午高峰起生效，到下一次日结失效。午高峰开始前可在「配送数据」里点「查看最近日结」改选。未选时，标「默认」的一张生效。');
    expect(text.locked).toBe('加成已生效，到下一次日结失效。');
    expect(text.hint).toContain(`「${STR.service.page}」`);
    expect(text.hint).toContain(`「${STR.dayEnd.reopen}」`);
    expect(text.hint).toContain(`「${text.defaulted}」`);
    expect(text.notLent).toBe('未能借用无人机。各站点均无空闲停机位。');
  });

  it('入口是配送数据页里的「查看最近日结」，按钮的字和页面标题与提示里写的一致', () => {
    const components = readFileSync(join(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui'), 'components.tsx'), 'utf8');
    expect(components).toContain('data-part="service-open-day-end" onClick={actions.openDayEnd}>{STR.dayEnd.reopen}</button>');
    expect(components).toContain('<strong class="business-title">{STR.service.page}</strong>');
  });

  it('飞行加速和交接加速的适用条件沿用改装单里机型提速和快速交接的写法，借用无人机和午高峰加价仍写运力', () => {
    const when = (condition: string): string => fmt(STR.hud.upgradeLines.when, { text: condition });
    expect(text.cards.speed.when).toBe(when(STR.upgrades.flightSpeed1.when));
    expect(text.cards.speed.when).toBe(when(STR.upgrades.flightSpeed3.when));
    expect(text.cards.handover.when).toBe(when(STR.upgrades.quickHandover1.when));
    expect(text.cards.handover.when).toBe(when(STR.upgrades.quickHandover2.when));
    expect(text.cards.loan.when).toBe('适用条件　订单多于运力');
    expect(text.cards.price.when).toBe('适用条件　运力有余');
  });

  it('卡名：借用无人机、午高峰加价、飞行加速、交接加速', () => {
    expect(Object.values(text.cards).map((card) => card.name)).toEqual(['借用无人机', '午高峰加价', '飞行加速', '交接加速']);
  });
});
