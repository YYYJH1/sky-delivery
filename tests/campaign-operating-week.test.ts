import { describe, expect, it } from 'vitest';
import {
  AFTERNOON_TEA_LINE, DAY_STEPS, NOON_WINDOW, OPERATING_WEEK_DAYS, OPERATING_WEEK_MEAL_FIRST_TICK,
  activeWeekSupport, addOrder, advance, buildRound, dispatchRound, hashState,
  operatingWeekFocus, operatingWeekMealEditDay, operatingWeekMealPlan, operatingWeekStartDay,
  operatingWeekSupportEditDay, operatingWeekSupportPlan, peakWindow, refreshShops, settleDay,
} from '../src/core/index.ts';
import { fiveDistrictCity } from './staff-helpers.ts';
import { settleOperatingWeekDay } from '../src/core/campaign/operating-week.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, expectRejected, must, outcomeOrder, quietState, roofWhere, withMoney } from './campaign-helpers.ts';

function completedCity() {
  const state = withMoney(quietState({ rules: { select: 'fifo', pool: 'single', zone: 'strict' } }));
  const campaign = campaignOf(state);
  campaign.districts.forEach((district) => { district.open = true; district.star = 4; });
  state.step = DAY_STEPS + 1;
  campaign.ending = { step: DAY_STEPS, days: 1, orders: 0 };
  refreshShops(state);
  return state;
}

describe('经营周', () => {
  it('留存支援站片区、赶集、下午茶和南岸普通单的独立分母。活动不计入周目标', () => {
    const s = fiveDistrictCity();
    must(s, { type: 'startOperatingWeek' });
    const week = s.campaign!.operatingWeek!;
    const day = week.startDay + 1;
    must(s, { type: 'bookSouthMarketFair', day, slot: 'early' });
    settleOperatingWeekDay(s, day - 1, []);
    s.step = day * DAY_STEPS;
    const focus = operatingWeekFocus(s, day)!;
    must(s, { type: 'setWeekSupport', ...focus, station: 0, count: 1 });
    const { start } = peakWindow(day, 'evening');
    const add = (d: number, t: number, delay = 40) => outcomeOrder(s, { district: d, tOrder: t, delivered: t + delay });
    add(3, s.step + 1550).southMarketFair = true;
    add(3, s.step + 1650).line = AFTERNOON_TEA_LINE;
    add(0, start);
    add(0, start, 500);
    add(3, start);
    add(3, start).districtActivity = 4;
    add(1, start).weekSupport = true;
    settleOperatingWeekDay(s, day, []);
    expect(week.days[1]).toMatchObject({
      total: 1, otherTotal: 3, supportTotal: 1,
      donor: { district: 0, ordinary: { onTime: 1, total: 2 } },
      fair: { slot: 'early', market: { onTime: 1, total: 1 }, tea: { onTime: 1, total: 1 }, south: { onTime: 1, total: 1 } },
    });
  });

  it('仅在原城结局后自愿参加，11:10 前从当天开始，之后从明天开始', () => {
    expectRejected(quietState(), { type: 'startOperatingWeek' }, 'operatingWeekUnavailable');
    const water = quietState({ city: 'waterTown' });
    campaignOf(water).ending = { step: 0, days: 1, orders: 0 };
    expectRejected(water, { type: 'startOperatingWeek' }, 'operatingWeekUnavailable');

    const state = completedCity();
    state.step = DAY_STEPS + OPERATING_WEEK_MEAL_FIRST_TICK - 1;
    expect(operatingWeekStartDay(state)).toBe(1);
    state.step++;
    expect(operatingWeekStartDay(state)).toBe(2);
    must(state, { type: 'startOperatingWeek' });
    expect(campaignOf(state).operatingWeek).toMatchObject({ number: 1, startDay: 2, days: [], mealPlan: 'concentrated' });
    expect(operatingWeekFocus(state, 1)).toBeNull();
    expect(operatingWeekFocus(state, 2)).toEqual({ day: 2, district: 0, peak: 'noon' });
    expect(operatingWeekFocus(state, 3)).toEqual({ day: 3, district: 1, peak: 'evening' });
    expectRejected(state, { type: 'startOperatingWeek' }, 'operatingWeekActive');
  });

  it('支援机实际跨区派出，在这场高峰放弃其他片区订单，班后恢复', () => {
    const state = completedCity();
    const station = must(state, { type: 'buildStation', roof: roofWhere((roof) => roof.district === 1) });
    const drone = must(state, { type: 'buyDrone', station });
    must(state, { type: 'startOperatingWeek' });
    const focus = operatingWeekFocus(state, 1)!;
    expect(operatingWeekSupportEditDay(state)).toBe(1);
    expectRejected(state, { type: 'setWeekSupport', ...focus, station: 0, count: 1 }, 'weekSupportInvalid');
    expectRejected(state, { type: 'setWeekSupport', ...focus, station, count: 2 }, 'weekSupportInvalid');
    must(state, { type: 'setWeekSupport', ...focus, station, count: 1 });
    expect(operatingWeekSupportPlan(state, 1)).toEqual({ ...focus, station, drones: [drone] });
    expect(activeWeekSupport(state)).toBeNull();

    const merchant = state.world.merchants.findIndex((shop) => shop.district === 1);
    state.step = DAY_STEPS + NOON_WINDOW.start;
    const focusOrder = addOrder(state, { merchant: 0, building: state.world.buildingsByDistrict[0]![0]!, prepSteps: 10, portion: 1 });
    const donorOrder = addOrder(state, { merchant, building: state.world.buildingsByDistrict[1]![0]!, prepSteps: 10, portion: 1 });
    expect([focusOrder.home, donorOrder.home]).toEqual([0, station]);
    expect(operatingWeekSupportEditDay(state)).toBe(2);
    expect(activeWeekSupport(state)?.drones).toEqual([drone]);
    const upcomingFocus = operatingWeekFocus(state, 2)!;
    expectRejected(state, { type: 'setWeekSupport', ...focus, station: null, count: 1 }, 'weekSupportInvalid');
    must(state, { type: 'setWeekSupport', ...upcomingFocus, station: 0, count: 2 });
    expect(activeWeekSupport(state)?.station).toBe(station);

    const round = buildRound(state);
    const row = round.free.findIndex((member) => member.id === drone);
    expect(Array.from(round.ok.slice(row * 2, row * 2 + 2))).toEqual([1, 0]);
    const outsideShift = structuredClone(state);
    outsideShift.step = DAY_STEPS + NOON_WINDOW.end;
    const ordinaryRound = buildRound(outsideShift);
    expect(activeWeekSupport(outsideShift)).toBeNull();
    expect(Array.from(ordinaryRound.ok.slice(row * 2, row * 2 + 2))).toEqual([0, 1]);

    // 本站的飞机电量不足时，指定的支援机接单并按正常飞行流程送达。
    for (const member of state.drones) if (member.home === 0) member.battery = 0;
    expect(dispatchRound(state).dispatched).toEqual([focusOrder.id]);
    expect(focusOrder).toMatchObject({ drone, weekSupport: true });
    expect(donorOrder.weekSupport).toBeUndefined();
    advance(state, 250);
    expect(focusOrder.tDeliver).toBeGreaterThan(focusOrder.tAssign);
  });

  it('午前和晚峰的排班窗口分开，团餐当日锁定后改为明日，存档能恢复两者', () => {
    const state = completedCity();
    must(state, { type: 'startOperatingWeek' });
    must(state, { type: 'setWeekMealPlan', mode: 'split' });
    state.step = DAY_STEPS + OPERATING_WEEK_MEAL_FIRST_TICK;
    expect(operatingWeekMealEditDay(state)).toBe(2);
    must(state, { type: 'setWeekMealPlan', mode: 'concentrated' });
    expect(operatingWeekMealPlan(state, 1)).toBe('split');
    expect(operatingWeekMealPlan(state, 2)).toBe('concentrated');
    state.step = 2 * DAY_STEPS + NOON_WINDOW.end;
    expect(operatingWeekSupportEditDay(state)).toBe(2);
    const focus = operatingWeekFocus(state, 2)!;
    must(state, { type: 'setWeekSupport', ...focus, station: 0, count: 1 });
    const save = serializeSave(state, 0);
    if (!save.ok) throw new Error(save.reason.message);
    const restored = parseSave(save.text);
    if (!restored.ok) throw new Error(restored.reason.message);
    expect(hashState(restored.state)).toBe(hashState(state));
    expect(operatingWeekSupportPlan(restored.state, 2)).toEqual({ ...focus, station: 0, drones: [0] });
    expect(operatingWeekMealPlan(restored.state, 2)).toBe('concentrated');
  });

  it('七个日结后保留真实成绩，只有样本和服务都过线才算达标，下一周从新排班开始', () => {
    const state = completedCity();
    must(state, { type: 'startOperatingWeek' });
    const week = campaignOf(state).operatingWeek!;
    for (let day = week.startDay; day < week.startDay + OPERATING_WEEK_DAYS; day++) {
      const focus = operatingWeekFocus(state, day)!;
      const { start } = peakWindow(day, focus.peak);
      for (let i = 0; i < (day <= 2 ? 32 : 12); i++) {
        const district = i < 12 ? focus.district : (focus.district + 1) % 3;
        const tOrder = start + i;
        const onTime = day === 1 || i < 12;
        const order = outcomeOrder(state, { district, tOrder, delivered: tOrder + (onTime ? 95 : 400) });
        if (i < 2 && day === 1) order.weekSupport = true;
      }
      state.step = (day + 1) * DAY_STEPS;
      settleDay(state, day);
    }
    expect(week.days).toHaveLength(7);
    expect(week.days[0]).toMatchObject({ total: 12, onTime: 12, otherTotal: 20, otherOnTime: 20, supportTotal: 2, supportOnTime: 2, met: true });
    expect(week.days[1]).toMatchObject({ onTime: 12, otherTotal: 20, otherOnTime: 0, met: false });
    expect(week.days[2]).toMatchObject({ total: 12, otherTotal: 0, met: false });
    expect(operatingWeekFocus(state, 8)).toBeNull();
    expect(operatingWeekMealEditDay(state)).toBeNull();
    expect(activeWeekSupport(state)).toBeNull();
    must(state, { type: 'startOperatingWeek' });
    expect(campaignOf(state).operatingWeek).toMatchObject({ number: 2, startDay: 8, days: [], support: [], mealPlan: 'concentrated' });
    expect(operatingWeekFocus(state, 8)).toEqual({ day: 8, district: 1, peak: 'evening' });
  });
});
