import { describe, expect, it } from 'vitest';
import { DAY_STEPS, settleDay } from '../src/core/index.ts';
import { cityProgress, serviceView } from '../src/ui/service.ts';
import { latestDayEnd } from '../src/ui/tickets.ts';
import { operatingWeekView } from '../src/ui/operating-week.ts';
import { campaignOf, must } from './campaign-helpers.ts';
import { fiveDistrictCity } from './staff-helpers.ts';

function closeDays(s: ReturnType<typeof fiveDistrictCity>, n: number) {
  const c = campaignOf(s);
  for (let i = 0; i < n; i++) {
    const day = c.days.length;
    s.step = (day + 1) * DAY_STEPS;
    c.income[day] = day + 0.75;
    settleDay(s, day);
  }
}

describe('经营周对照只取同样多的完整日结', () => {
  const review = (s: ReturnType<typeof fiveDistrictCity>) => operatingWeekView(s)!.week!.review;

  it('开班前后不并入当天收入，旧记录不足七天时只给当前一列', () => {
    const state = fiveDistrictCity();
    must(state, { type: 'startOperatingWeek' });
    expect(review(state)).toMatchObject({ current: null, prior: null });
    closeDays(state, 1);
    expect(review(state)).toMatchObject({ current: '第 1 天　收入 ¥0　准时 无', prior: null });
    closeDays(state, 6);
    expect(review(state).milestone).toContain('已完成 1 周');
    closeDays(state, 2);
    must(state, { type: 'startOperatingWeek' });
    closeDays(state, 2);
    expect(review(state)).toMatchObject({
      current: '第 10 至 11 天　收入 ¥20　准时 无',
      prior: '第 3 至 4 天　收入 ¥6　准时 无',
    });
    campaignOf(state).days.splice(2, 1);
    expect(review(state).prior).toBeNull();
  });

  it('满七天才累计，未过周目标也保留经营进度，第四周以后可以继续', () => {
    const state = fiveDistrictCity();
    for (let n = 1; n <= 4; n++) {
      must(state, { type: 'startOperatingWeek' });
      closeDays(state, 6);
      expect(review(state).milestone).toContain(`已完成 ${n - 1} 周`);
      closeDays(state, 1);
    }
    expect(review(state).milestone).toContain('累计经营 4 周');
    must(state, { type: 'startOperatingWeek' });
    expect(review(state).milestone).toContain('累计经营 4 周');
    closeDays(state, 7);
    expect(review(state).milestone).toContain('累计经营 5 周');
  });
});

describe('城市营业纪念', () => {
  it.each([30, 60, 100])('只在第 %i 天日结记录一次，次日配送数据保留', day => {
    const state = fiveDistrictCity();
    const campaign = campaignOf(state);
    closeDays(state, day - 1);
    expect(latestDayEnd(state)?.anniversary).toBeNull();
    expect(cityProgress(campaign.days.length).next).toBe(day);
    closeDays(state, 1);
    expect(latestDayEnd(state)?.anniversary).toContain(`满 ${day} 天`);
    closeDays(state, 1);
    expect(latestDayEnd(state)?.anniversary).toBeNull();
    expect(serviceView(campaign, undefined, 1).anniversary).toContain(`第 ${day} 天`);
    expect(cityProgress(campaign.days.length).next).toBe(day === 100 ? null : day === 60 ? 100 : 60);
    expect(cityProgress(campaignOf(fiveDistrictCity()).days.length).last).toBeNull();
  });
});
