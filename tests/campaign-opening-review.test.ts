import { expect, it } from 'vitest';
import { DAY_STEPS, GROUP_MEAL_LINE, addOrder, peakWindow, recordPeakSummary } from '../src/core/index.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, must, quietState, withMoney } from './campaign-helpers.ts';
import { officeStation } from './staff-helpers.ts';

function opening(at: number, reviewDay: number) {
  const state = withMoney(quietState());
  const campaign = campaignOf(state);
  campaign.districts[0]!.star = 3;
  must(state, { type: 'openDistrict', district: 1 });
  campaign.districts[1]!.star = 3;
  const office = officeStation(state);
  state.step = at;
  must(state, { type: 'openDistrict', district: 2 });
  const { start, end } = peakWindow(reviewDay, 'evening');
  for (const [area, from, time, line] of [
    [1, office, start, -1], [1, office, start + 2, -1], [2, office, start + 3, -1],
    [2, office, start + 3, -1], [2, 0, start + 3, -1], [2, office, end, -1],
    [2, office, start + 3, GROUP_MEAL_LINE],
  ] as const) {
    const o = addOrder(state, { merchant: 0, building: state.world.buildingsByDistrict[area]![0]!, line, portion: 1, prepSteps: 10, tOrder: time });
    o.departed = from;
    o.tDeliver = time === start + 2 ? -1 : time + 100;
  }
  state.step = end + 300;
  return state;
}

it('大学城在晚高峰开始时开业。合单按单数算，按出机站归区，排除业务与时段外的单', () => {
  const s = opening(peakWindow(0, 'evening').start, 0);
  const record = recordPeakSummary(s, 0, 'evening');
  expect(record.campusReview).toEqual({ local: 0, campus: 3, fromOffice: 2, office: { onTime: 1, total: 2 } });
  expect(s.campaign!.campusOpenedAt).toBeUndefined();
  const file = serializeSave(s, 0);
  if (!file.ok) throw new Error(file.reason.message);
  const loaded = parseSave(file.text);
  if (!loaded.ok) throw new Error(loaded.reason.message);
  expect(loaded.state.campaign!.peaks[0]!.campusReview).toEqual(record.campusReview);
});

it('中途开业等到第二天。已有大学城的旧档没有开通时刻，跳过回顾', () => {
  const late = peakWindow(0, 'evening').start + 1;
  const partial = opening(late, 0);
  expect(recordPeakSummary(partial, 0, 'evening').campusReview).toBeUndefined();
  const full = opening(late, 1);
  expect(full.step).toBeGreaterThan(DAY_STEPS);
  expect(recordPeakSummary(full, 1, 'evening').campusReview?.fromOffice).toBe(2);
  const old = opening(late, 1);
  delete old.campaign!.campusOpenedAt;
  expect(recordPeakSummary(old, 1, 'evening').campusReview).toBeUndefined();
});
