import { expect, it } from 'vitest';
import { GROUP_MEAL_LINE } from '../src/core/index.ts';
import { challengeUrl } from '../src/ui/challenge-mode.ts';
import { fiveDistrictCity, officeStation } from './staff-helpers.ts';
import { LUNCH_STOPS, canPracticeLunch, createLunchPractice } from '../src/ui/lunch-practice.ts';

it('午餐练习只比较实际跑过的两班。重试默认改选，开班后不可改', () => {
  const first = createLunchPractice();
  expect(first.plan().previous).toBeNull();
  first.select(2);
  expect(first.plan().batch).toBe(2);
  first.select(1);
  first.start();
  first.select(2);
  expect(first.score()).toBeNull();
  while (first.phase() === 'running') first.step();
  expect(first.score()).toEqual({ batch: 1, meals: 20, ordinary: 64 });
  for (const [index, batch] of first.view().mealBatches!.entries()) {
    const orders = first.state.orders.filter(o => o.line === GROUP_MEAL_LINE && o.tOrder === batch.step);
    expect(orders).toHaveLength(12);
    expect(new Set(orders.map(o => o.merchant))).toEqual(new Set([LUNCH_STOPS[index]!.shop]));
    expect(new Set(orders.map(o => o.building))).toEqual(new Set(LUNCH_STOPS[index]!.buildings));
  }
  const second = createLunchPractice(first.score());
  expect(second.plan()).toEqual({ batch: 2, previous: first.score() });
  second.start();
  while (second.phase() === 'running') second.step();
  expect(second.score()).toEqual({ batch: 2, meals: 22, ordinary: 59 });
  expect(second.view().passed).toBe(true);
  expect(createLunchPractice({ batch: 1, meals: 25, ordinary: 50 }).plan().previous).toBeNull();
});

it('原城两站开放练习，原来的经营档位跟着返回链接，练习不累计离线收益', () => {
  const state = fiveDistrictCity();
  expect(canPracticeLunch(state)).toBe(false);
  officeStation(state);
  expect(canPracticeLunch(state)).toBe(true);
  state.campaign!.districts[1]!.open = false;
  expect(canPracticeLunch(state)).toBe(false);
  const url = challengeUrl('https://example.org/?career=2&orders=42', 'lunch-practice');
  expect(url.searchParams.has('orders')).toBe(false);
  const back = challengeUrl(url.href, null);
  expect(back.searchParams.get('career')).toBe('2');
  expect(back.searchParams.get('fromCheckpoint')).toBe('1');
  expect(back.searchParams.has('challenge')).toBe(false);
  expect(challengeUrl('https://example.org/?challenge=meal-rush', null).searchParams.has('fromCheckpoint')).toBe(false);
});
