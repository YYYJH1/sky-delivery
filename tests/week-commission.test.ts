import { describe, expect, it } from 'vitest';
import {
  DAY_STEPS, GROUP_MEAL_LINE, OPERATING_WEEK_MEAL_FIRST_TICK, operatingWeekMealPlan, OPERATING_WEEK_DAYS, WEEK_COMMISSION_DAYS, commissionDayMet, commissionProgress,
  hashState, weekCommissions, weekStamps,
} from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { settleOperatingWeekDay } from '../src/core/campaign/operating-week.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { operatingWeekView } from '../src/ui/operating-week.ts';
import { campaignOf, expectRejected, must } from './campaign-helpers.ts';
import { fiveDistrictCity, signGroupMeal } from './staff-helpers.ts';

function reload(state: SimState) {
  const save = serializeSave(state, 0);
  if (!save.ok) throw Error(save.reason.message);
  const parsed = parseSave(save.text);
  if (!parsed.ok) throw Error(parsed.reason.message);
  expect(hashState(parsed.state)).toBe(hashState(state));
  return parsed.state;
}

const weekOf = (s: SimState) => campaignOf(s).operatingWeek!;
function close(s: SimState) {
  const day = weekOf(s).startDay + weekOf(s).days.length;
  s.step = (day + 1) * DAY_STEPS;
  settleOperatingWeekDay(s, day, []);
  return weekOf(s).days.at(-1)!;
}

describe('每周活动建议', () => {
  const view = (s: SimState) => operatingWeekView(s)!.week!.activities;
  it('收起只影响本周建议，不占用预约、不扣费，读档保留，次周恢复', () => {
    const s = fiveDistrictCity();
    const cmd = { type: 'skipWeekActivity' } as const;
    expectRejected(s, cmd, 'operatingWeekUnavailable');
    must(s, { type: 'startOperatingWeek' });
    const money = campaignOf(s).money;
    const before = hashState(s);
    expect(view(s).suggestion?.district).toBe(1);
    expect(hashState(s)).toBe(before);
    must(s, cmd);
    expectRejected(s, cmd, 'operatingWeekUnavailable');
    const saved = reload(s);
    expect(view(saved).suggestion).toBeNull();
    expect(view(saved).offer?.district).toBe(1);
    expect(view(saved).empty).toContain('仍可手动预约');
    expect(campaignOf(saved).money).toBe(money);
    expect(view(saved).rows).toEqual([]);
    for (let i = 0; i < OPERATING_WEEK_DAYS; i++) close(saved);
    expect(view(saved).empty).toBe('本周建议已收起。');
    must(saved, { type: 'startOperatingWeek' });
    expect(view(saved).suggestion?.district).toBe(2);
  });
  it('普通赶集从预约起就进周报，活动建议让位给预约', () => {
    const s = fiveDistrictCity();
    must(s, { type: 'startOperatingWeek' });
    must(s, { type: 'bookSouthMarketFair', day: 1, slot: 'early' });
    expect(view(s).suggestion).toBeNull();
    expect(view(s).rows).toMatchObject([{ day: 1, settled: false }]);
    expect(view(s).rows[0]!.text).toContain('南岸赶集');
  });
});

describe('何晴开周分批', () => {
  function finish(s: SimState) {
    for (let i = 0; i < OPERATING_WEEK_DAYS; i++) close(s);
  }

  it('勾选仅在团餐周生效。跳过和跨区委托照常集中出餐，回到团餐可以取消沿用', () => {
    const s = fiveDistrictCity();
    signGroupMeal(s);
    const cash = campaignOf(s).money;
    expect(operatingWeekView(s)?.autoSplit).toBe(false);
    must(s, { type: 'startOperatingWeek', commission: 'meals', autoSplit: true });
    expect(weekOf(s)).toMatchObject({ autoSplit: true, mealPlan: 'split' });
    finish(s);
    must(s, { type: 'startOperatingWeek' });
    expect(weekOf(s)).toMatchObject({ autoSplit: true, mealPlan: 'concentrated' });
    finish(s);
    must(s, { type: 'startOperatingWeek', commission: 'support' });
    expect(weekOf(s)).toMatchObject({ autoSplit: true, mealPlan: 'concentrated' });
    finish(s);
    const restored = reload(s);
    must(restored, { type: 'startOperatingWeek', commission: 'meals' });
    expect(weekOf(restored).mealPlan).toBe('split');
    finish(restored);
    must(restored, { type: 'startOperatingWeek', commission: 'meals', autoSplit: false });
    expect(weekOf(restored).mealPlan).toBe('concentrated');
    expect(weekOf(restored)).not.toHaveProperty('autoSplit');
    expect(campaignOf(restored).money).toBe(cash);
    expect(weekOf(s).autoSplit).toBe(true);
  });

  it('首批开始后改回集中，保留今天第二批，取消以后的偏好', () => {
    const s = fiveDistrictCity();
    signGroupMeal(s);
    must(s, { type: 'startOperatingWeek', commission: 'meals', autoSplit: true });
    s.step += OPERATING_WEEK_MEAL_FIRST_TICK;
    must(s, { type: 'setWeekMealPlan', mode: 'concentrated' });
    expect(operatingWeekMealPlan(s, 0)).toBe('split');
    expect(operatingWeekMealPlan(s, 1)).toBe('concentrated');
    expect(operatingWeekView(reload(s))?.autoSplit).toBe(false);
    finish(s);
    must(s, { type: 'startOperatingWeek', commission: 'meals' });
    expect(weekOf(s).mealPlan).toBe('concentrated');
    must(s, { type: 'setWeekMealPlan', mode: 'split' });
    expect(weekOf(s)).not.toHaveProperty('autoSplit');
  });

  it('未签约、停单预告、错误类型和其他委托不能打开沿用', () => {
    const s = fiveDistrictCity();
    const cmd = { type: 'startOperatingWeek', commission: 'meals', autoSplit: true } as const;
    expectRejected(s, cmd, 'operatingWeekUnavailable');
    signGroupMeal(s);
    expectRejected(s, { ...cmd, commission: 'support' }, 'weekMealInvalid');
    expectRejected(s, { ...cmd, autoSplit: 1 as unknown as boolean }, 'weekMealInvalid');
    campaignOf(s).business.lines[GROUP_MEAL_LINE]!.pending = { day: 1, paused: true, shop: null, tier: 1 };
    expectRejected(s, cmd, 'operatingWeekUnavailable');
    expect(campaignOf(s).operatingWeek).toBeUndefined();
  });
});

describe('自选经营周委托', () => {
  it('首周可以跳过，只提供能承接的工作。不从旧周追认印章', () => {
    const state = fiveDistrictCity();
    expect(weekCommissions(state)).toEqual(['support']);
    expectRejected(state, { type: 'startOperatingWeek', commission: 'meals' }, 'operatingWeekUnavailable');
    signGroupMeal(state);
    expect(weekCommissions(state)).toEqual(['support', 'meals']);
    campaignOf(state).business.lines[GROUP_MEAL_LINE]!.phase = 'paused';
    expect(weekCommissions(state)).toEqual(['support']);
    must(state, { type: 'startOperatingWeek' });
    expect(weekOf(state)).not.toHaveProperty('commission');
    for (let i = 0; i < OPERATING_WEEK_DAYS; i++) {
      close(state).mealBatches = [{ total: 1, onTime: 1 }, { total: 2, onTime: 2 }];
    }
    const saved = reload(state);
    expect(operatingWeekView(saved)?.week?.commission).toBeNull();
    expect(weekStamps(weekOf(saved))).toEqual({ support: 0, meals: 0 });
    must(saved, { type: 'startOperatingWeek' });
    expect(weekOf(saved)).not.toHaveProperty('previousStamps');
  });

  it('支援单必须全部准时，出借区至少有一单且恰好达线算通过', () => {
    const state = fiveDistrictCity();
    must(state, { type: 'startOperatingWeek', commission: 'support' });
    const row = close(state);
    row.supportOnTime = row.supportTotal = 1;
    row.donor = { district: 1, ordinary: { onTime: 39, total: 50 } };
    expect(commissionDayMet('support', row)).toBe(true);
    row.supportTotal++;
    expect(commissionDayMet('support', row)).toBe(false);
    row.supportOnTime++;
    row.donor.ordinary.onTime--;
    expect(commissionDayMet('support', row)).toBe(false);
    expect(operatingWeekView(state)?.week?.roster[0]?.details.at(-1)).toContain('出借区');
    row.donor.ordinary = { onTime: 0, total: 0 };
    expect(commissionDayMet('support', row)).toBe(false);
    while (weekOf(state).days.length < OPERATING_WEEK_DAYS) close(state);
    expect(operatingWeekView(state)?.week?.commission?.status).toContain('差 3 天');
    must(state, { type: 'startOperatingWeek' });
    expect(weekOf(state).number).toBe(2);
    expect(weekStamps(weekOf(state)).support).toBe(0);
  });

  it('不计集中出餐、空批和迟到。跨周、重读和重复看周报只计一枚章，不发钱', () => {
    let state = fiveDistrictCity();
    signGroupMeal(state);
    const funds = campaignOf(state).money;
    must(state, { type: 'startOperatingWeek', commission: 'meals' });
    expectRejected(state, { type: 'startOperatingWeek', commission: 'support' }, 'operatingWeekActive');
    const good = { total: 2, onTime: 2 };
    close(state).mealBatches = [good];
    close(state).mealBatches = [good, { total: 0, onTime: 0 }];
    close(state).mealBatches = [good, { total: 2, onTime: 1 }];
    expect(commissionProgress(weekOf(state))).toBe(0);
    for (let i = 0; i < WEEK_COMMISSION_DAYS; i++) close(state).mealBatches = [good, good];
    expect(commissionProgress(weekOf(state))).toBe(WEEK_COMMISSION_DAYS);
    expect(weekStamps(weekOf(state)).meals).toBe(0);
    state = reload(state);
    close(state);
    const before = hashState(state);
    expect(operatingWeekView(state)?.week?.commission?.status).toContain('收到一枚纪念章');
    expect(operatingWeekView(state)?.week?.review.record).toContain('团餐分批 1 枚');
    expect(hashState(state)).toBe(before);
    state = reload(state);
    must(state, { type: 'startOperatingWeek', commission: 'support' });
    expect(weekStamps(weekOf(reload(state)))).toEqual({ support: 0, meals: 1 });
    expect(campaignOf(state).money).toBe(funds);
    expect(serializeSave({ ...state, campaign: { ...campaignOf(state), operatingWeek: {
      ...weekOf(state), commission: 'unknown' as 'support',
    } } }, 0).ok).toBe(false);
  });
});
