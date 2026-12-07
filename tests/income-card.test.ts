// 「收入优先」整局里的表现：自动玩家打到业务配送过之后，卡开放，换上之后照常派单、照常结算。
// 规则本身的排序见 rules.test.ts，开放条件的推导见 campaign-business.test.ts。
import { describe, expect, it } from 'vitest';
import { ruleCard } from '../src/content/strings.zh.ts';
import { DAY_STEPS, OrderStatus, applyCommand, buildRound, businessStarted, dispatchRound, roundSequence, ruleOpen, step } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { incomeRule } from '../src/core/dispatch/select.ts';
import { ruleCommand } from '../src/ui/board.ts';
import { playGame } from '../tools/autoplay-lib.ts';
import { campaignOf } from './campaign-helpers.ts';

/** 换上「收入优先」：分成午晚两套之后两套都换。 */
function selectIncome(state: SimState): void {
  const sets = campaignOf(state).ruleSets;
  for (const peak of sets === null ? [null] : (['noon', 'evening'] as const)) {
    expect(applyCommand(state, ruleCommand('select', 'income', peak))).toMatchObject({ ok: true });
  }
}

describe('收入优先：整局里', () => {
  const played = (): SimState => playGame('balanced', 42, { days: 11, expanded: true }).state;

  it('第 1 天的局面里没有开放，第 11 天业务已经配送过，卡开放', () => {
    const early = playGame('balanced', 42, { days: 1, expanded: true }).state;
    expect(businessStarted(early)).toBe(false);
    expect(ruleOpen(early, 'select', 'income')).toBe(false);
    expect(applyCommand(early, ruleCommand('select', 'income', null))).toEqual({ ok: false, reason: 'ruleLocked' });
    const state = played();
    expect(businessStarted(state)).toBe(true);
    expect(ruleOpen(state, 'select', 'income')).toBe(true);
  });

  it('换上之后，每一轮派单先派这张卡排在最前的订单，一整天照常送达订单', () => {
    const state = played();
    const start = state.step;
    selectIncome(state);
    let compared = 0;
    while (state.step < start + DAY_STEPS) {
      if (state.step % 5 === 0 && compared < 40) {
        const round = buildRound(state);
        if (round.eligible.length > 0 && state.rules.select === 'income' && !round.orders.some((o) => o.manualAt >= 0)) {
          const first = round.ctx.pendingIds[roundSequence(round, incomeRule)[0] as number];
          expect(dispatchRound(structuredClone(state)).dispatched[0]).toBe(first);
          compared += 1;
        }
      }
      step(state);
    }
    expect(compared).toBeGreaterThan(10);
    expect(state.rules.select).toBe('income');
    const today = state.orders.filter((o) => o.tOrder >= start && o.tOrder < start + DAY_STEPS);
    expect(today.filter((o) => o.status === OrderStatus.Delivered).length).toBeGreaterThan(0);
  });
});

describe('收入优先：卡面的文字', () => {
  it('说明和代价写的就是排序的算法：按预计收入除以飞行总用时排序，收入低或用时长的订单排在后面', () => {
    const card = ruleCard('income');
    expect(card).toEqual({ name: '收入优先', desc: '按预计收入除以飞行总用时排序', cost: '收入低或用时长的订单排在后面' });
    // 「飞行总用时」和短程优先的说明是同一个词，整趟用时的算法也相同（select.ts 的 roundtripRule 和 incomeRule 都用 ctx.tripTime()）
    expect(ruleCard('roundtrip').desc).toContain('飞行总用时');
    expect(card.desc).toContain('飞行总用时');
  });
});
