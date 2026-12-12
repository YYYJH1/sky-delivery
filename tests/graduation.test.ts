import { describe, expect, it } from 'vitest';
import {
  DAY_STEPS, DISTRICT_ACTIVITIES, GRADUATION, GROUP_MEAL_LINE, districtActivityOffer, districtActivityWaves,
  graduationOffer, hashState, orderById,
} from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { districtActivityArrivals, settleDistrictActivity } from '../src/core/campaign/district-activities.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { districtActivitiesView } from '../src/ui/district-activities.ts';
import { orderHoverText } from '../src/ui/names.ts';
import { mealPackerLine, staffPaper } from '../src/ui/staff.ts';
import { operatingWeekView } from '../src/ui/operating-week.ts';
import { campaignOf, expectRejected, must } from './campaign-helpers.ts';
import { at, bookActivity, deliverLate, deliverOnTime, fiveDistrictCity, signGroupMeal } from './staff-helpers.ts';

function reload(s: SimState) {
  const file = serializeSave(s, 0);
  if (!file.ok) throw new Error(file.reason.message);
  const parsed = parseSave(file.text);
  if (!parsed.ok) throw new Error(parsed.reason.message);
  expect(hashState(parsed.state)).toEqual(hashState(s));
  return parsed.state;
}
function ready(meal = true) {
  const s = fiveDistrictCity();
  if (meal) signGroupMeal(s);
  must(s, { type: 'startOperatingWeek' });
  return s;
}
const campus = (s: SimState) => districtActivitiesView(s)!.cards.find(card => card.district === 2)!;
const first = DISTRICT_ACTIVITIES[2].tick;
const plan = {type: 'bookDistrictActivity', district: 2, mode: 'gradWest', day: 1} as const;

describe('大学城毕业季', () => {
  it('只有经营周前五天可送，社团接力仍能照常安排', () => {
    const s = fiveDistrictCity();
    expect(graduationOffer(s)).toBeNull();
    expectRejected(s, plan, 'districtActivityUnavailable');
    must(s, {type:'startOperatingWeek'});
    at(s, 3, 20);
    expect(graduationOffer(s)?.day).toBe(4);
    at(s, 4, 20);
    expect(graduationOffer(s)).toBeNull();
    expectRejected(s, {...plan, day: 5, mode: 'gradTogether'}, 'districtActivityUnavailable');
    expect(districtActivityOffer(s,2)?.day).toBe(5);
    expect(districtActivityWaves({district:2,mode:'shared'})).toHaveLength(3);
    expect(campus(s).ready?.options.map(o=>o.mode)).toEqual(['shared','dedicated']);
  });
  it('团餐班组还没到岗或已约定停单，只能整批。不能借专班名额或抢占列车与南岸的预约', () => {
    const s = ready(false);
    expect(campus(s).ready?.graduation?.options.map(o=>o.mode)).toEqual(['gradTogether']);
    expectRejected(s,plan,'districtActivityUnavailable');
    const shop = signGroupMeal(s);
    expect(graduationOffer(s)?.split).toBe(true);
    campaignOf(s).business.lines[GROUP_MEAL_LINE]!.pending = { paused: true, shop, day: 1, tier: 1 };
    expect(graduationOffer(s)?.split).toBe(false);
    expectRejected(s,plan,'districtActivityUnavailable');
    expectRejected(s,{...plan,mode:'gradTogether',donor:{station:0,count:1}},'districtActivityUnavailable');
    expectRejected(s,{...plan,district:4,mode:'gradTogether'},'districtActivityUnavailable');
    bookActivity(s,4,'trainShared');
    expect(graduationOffer(s)).toBeNull();
    expectRejected(s,{...plan,mode:'gradTogether'},'districtActivityUnavailable');
    const other = ready();
    must(other,{type:'bookSouthMarketFair',day:1,slot:'early'});
    expect(graduationOffer(other)).toBeNull();
    expectRejected(other,plan,'districtActivityUnavailable');
  });
  it('两楼的出餐样本不随先后顺序变化，整批照常送六份', () => {
    const variants = GRADUATION.modes.map(mode => {
      const s = ready();
      const day = bookActivity(s,2,mode);
      for (const {tick} of districtActivityWaves({district:2,mode})) {
        at(s,day,tick);
        districtActivityArrivals(s);
        districtActivityArrivals(s);
      }
      const orders = s.orders.filter(o=>o.graduation);
      expect(orders).toHaveLength(6);
      expect(orders[0]!.building).toBe(GRADUATION.homes[mode==='gradEast'?1:0]);
      expect(orderHoverText(orders[0]!,s.step)).toContain('毕业季');
      return orders.map(o=>[o.merchant,o.building,o.prepDone-o.tOrder]).sort();
    });
    expect(variants[1]).toEqual(variants[0]);
    expect(variants[2]).toEqual(variants[0]);
  });
  it.each(['gradEast','gradWest'] as const)('首批后读档、两楼成绩、奖金与周报 %s', mode => {
    let s=ready();
    const day=bookActivity(s,2,mode);
    expectRejected(s,plan,'districtActivityUnavailable');
    expectRejected(s,{type:'bookSouthMarketFair',day,slot:'early'},'southMarketFairUnavailable');
    at(s,day,first);
    districtActivityArrivals(s);
    expect(staffPaper('mealPacker',s)).toEqual({kind:'activity',district:2});
    expect(mealPackerLine(s)).toContain('14:50');
    expect(districtActivitiesView(s)?.marker?.label).toContain('毕业季');
    expect(campus(s).nextDorm).toContain(mode==='gradEast'?'西楼':'东楼');
    expect(campaignOf(s).districtActivity!.orderIds).toHaveLength(3);
    s=reload(s);
    at(s,day,GRADUATION.splitTick);
    districtActivityArrivals(s);
    const ids=campaignOf(s).districtActivity!.orderIds;
    expect(new Set(ids).size).toBe(6);
    const orders=ids.map(id=>orderById(s,id)!);
    deliverLate(orders[0]!);
    orders.slice(1).forEach(deliverOnTime);
    const balance=campaignOf(s).money;
    settleDistrictActivity(s);
    settleDistrictActivity(s);
    expect(campaignOf(s).money).toBe(balance+DISTRICT_ACTIVITIES[2].reward);
    const record=campus(s).recent.rows[0]!;
    expect(record.batches).toContain(mode==='gradEast'?'东楼准时 2/3':'西楼准时 2/3');
    expect(operatingWeekView(s)?.week?.activities.rows[0]?.text).toContain('毕业季');
    const activity = campaignOf(s).districtActivity!;
    const results = campaignOf(s).operatingWeek!.days;
    results.push({day: activity.day, district: 1, peak: 'evening', onTime: 12, total: 12, otherOnTime: 14, otherTotal: 20,
      supportOnTime: 0, supportTotal: 0, mealOnTime: 0, mealTotal: 0, met: false});
    const details = () => operatingWeekView(s)!.week!.roster[activity.day]!.details.join(' ');
    expect(details()).toContain('其余片区准时率低于 78%');
    results[0]!.total = 11;
    expect(details()).toContain('写字楼区不足 12 单');
    results.pop();
    expect(graduationOffer(s)).toBeNull();
    expect(operatingWeekView(s)?.week?.activities.offer?.label).toBe('安排社团接力');
    bookActivity(s,2,'shared');
    expect(campus(s).recent.rows[0]?.batches).toBe(record.batches);
    expect(campaignOf(s).districtActivity?.day).toBe(Math.floor(s.step/DAY_STEPS)+1);
  });
});
