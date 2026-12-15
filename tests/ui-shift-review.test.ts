import { expect, it } from 'vitest';
import { DAY_STEPS } from '../src/core/index.ts';
import type { PeakRecord, SimState } from '../src/core/index.ts';
import { cityWeek, shiftReview } from '../src/ui/shift-review.ts';
import { quietState } from './campaign-helpers.ts';

function peak(day: number, period: 'noon' | 'evening', ...scores: number[]) {
  return { day, peak: period, districts: scores.map((onTime, district) => ({district, onTime, n: 100})) } as PeakRecord;
}
function sample(city: 'original' | 'waterTown' | 'mountain' | 'harbor', peaks: PeakRecord[], today = 4): SimState {
  const s = quietState({city});
  s.campaign!.ending = {days: 3} as NonNullable<typeof s.campaign>['ending'];
  s.campaign!.peaks = peaks;
  s.step = today * DAY_STEPS;
  return s;
}

it('结局前不抢占新手入口，没有高峰时不虚构比较', () => {
  expect(cityWeek(quietState())).toBeNull();
  expect(shiftReview(quietState())).toEqual([]);
});
it('原城按失约单量排序，空片区和断档不产生上次记录', () => {
  const p = peak(3,'noon',80,65,0);
  p.districts[2]!.n = 0;
  const s = sample('original',[peak(1,'noon',100), p, peak(3,'evening',70)]);
  const rows = shiftReview(s)[1]!.rows;
  expect(rows).toHaveLength(2);
  expect(rows[0]!.text).toContain('65/100');
  expect(rows[1]!.previous).toBeNull();
  expect(cityWeek(s)?.passed).toBe(1);
  expect(p.districts[0]!.district).toBe(0);
});
it('渡口按两场分别判断，区外成绩按单数合并，缺一场未统计', () => {
  const s = sample('waterTown',[peak(3,'noon',95,69,85)]);
  expect(shiftReview(s)[0]!.rows[1]!.text).toContain('180/200');
  expect(cityWeek(s)?.count).toBe(0);
  s.campaign!.peaks.push(peak(3,'evening',93,71));
  expect(cityWeek(s)).toMatchObject({passed:0,count:1});
});
it('山城不拿整晚订单填限飞成绩，上一晚的范围不同也不对比', () => {
  const p = peak(3,'evening',100,100);
  const s = sample('mountain',[peak(2,'evening',100,88),p]);
  expect(cityWeek(s)?.count).toBe(0);
  p.nightReview = {market:{onTime:4,total:8},outside:{onTime:5,total:8}} as PeakRecord['nightReview'];
  expect(shiftReview(s)[0]!.rows[0]).toMatchObject({previous:null});
  expect(cityWeek(s)?.passed).toBe(1);
});
it('滨海两岛各看一场，结局次日从零计，七天换周，当天尚未结算', () => {
  const peaks = Array.from({length:9},(_,i)=>[peak(i+2,'noon',60,98,65),peak(i+2,'evening',60,65,98)]).flat();
  const s = sample('harbor',peaks,3);
  expect(cityWeek(s)).toMatchObject({count:0,previous:null});
  s.step = 10*DAY_STEPS;
  expect(cityWeek(s)).toMatchObject({count:0,previous:expect.stringContaining('达标 7 天')});
  s.step += DAY_STEPS;
  expect(cityWeek(s)).toMatchObject({count:1,passed:1});
});
