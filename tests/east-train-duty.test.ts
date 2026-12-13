import { describe, expect, it } from 'vitest';
import {
  DAY_STEPS, GROUP_MEAL_LINE, activeDistrictActivityCrew, dayOf, districtActivityRecords, eastTrainWindows,
  hashState, operatingWeekPeakResult, summaryStep,
} from '../src/core/index.ts';
import type { EastTrain, SimState } from '../src/core/index.ts';
import { settleOperatingWeekDay } from '../src/core/campaign/operating-week.ts';
import { recordDistrictActivityPeaks } from '../src/core/campaign/district-activities.ts';
import { stationAttendantStation } from '../src/render/scene.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { eastTrainAdvice, trainOrdinaryLine } from '../src/ui/train-advice.ts';
import { weekActivityChoice } from '../src/ui/week-activity-choice.ts';
import { stationAttendantLine } from '../src/ui/staff.ts';
import { districtActivitiesView } from '../src/ui/district-activities.ts';
import { eveningOrders, runActivity, type Outcome } from './activity-log-helpers.ts';
import { campaignOf, expectRejected, must, outcomeOrder } from './campaign-helpers.ts';
import { east, at, eastStationWithFleet, fiveDistrictCity, officeStation } from './staff-helpers.ts';

function setup() {
  const state = fiveDistrictCity();
  const office = officeStation(state, 1);
  const station = eastStationWithFleet(state);
  return { state, office, station, day: dayOf(state.step) + 1 };
}

const card = (state: SimState) => districtActivitiesView(state)!.cards.find(c => c.district === east)!;

describe('东站按到站班次留机', () => {
  it.each([undefined, 'first', 'second'] as const)('读取预约 %s，林晓只在留机时段到岗', train => {
    const { state, office, station, day } = setup();
    must(state, { type: 'bookDistrictActivity', day, district: east, mode: 'trainStaged', donor: { station, count: 1, ...(train ? { train } : {}) } });
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw Error(JSON.stringify(saved));
    const read = parseSave(saved.text);
    if (!read.ok) throw Error(JSON.stringify(read));
    const s = read.state;
    expect(card(s).crewPlan).toContain(train === 'first' ? '只留首班' : train === 'second' ? '只留次班' : '两班都留');
    expect(card(s).plan).toContain('14:45、15:15');
    for (const { train: id, start, end } of eastTrainWindows()) {
      const onDuty = !train || train === id;
      for (const tick of [start - 1, start, end, end + 1]) {
        at(s, day, tick);
        expect(activeDistrictActivityCrew(s)?.station ?? null).toBe(onDuty && tick >= start && tick <= end ? station : null);
      }
      at(s, day, start);
      expect(stationAttendantStation(s)).toBe(onDuty ? station : office);
      if (id === 'first' && train === 'second') expect(stationAttendantLine(s)).toContain('15:02');
      if (id === 'second' && train === 'first') expect(stationAttendantLine(s)).toContain('收班');
    }
  });

  it('班次只适用于东站留机，非法班次不能写进订单或存档', () => {
    const { state, office, station, day } = setup();
    expectRejected(state, { type: 'bookDistrictActivity', day, district: 2, mode: 'dedicated',
      donor: { station: office, count: 1, train: 'first' } }, 'districtActivityUnavailable');
    expectRejected(state, { type: 'bookDistrictActivity', day, district: east, mode: 'trainStaged',
      donor: { station, count: 1, train: 'third' as EastTrain } }, 'districtActivityUnavailable');
    must(state, { type: 'bookDistrictActivity', day, district: east, mode: 'trainStaged', donor: { station, count: 1, train: 'first' } });
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw Error(JSON.stringify(saved));
    expect(saved.text).toContain('"train":"first"');
    expect(parseSave(saved.text.replace('"train":"first"', '"train":"third"')).ok).toBe(false);
  });

  it('两段普通单按全城下单时刻计，排除业务、活动、集市和间隔里的订单', () => {
    const { state } = setup();
    const day = runActivity(state, east, 'trainShared', ['onTime']);
    const [row] = districtActivityRecords(state);
    expect(trainOrdinaryLine(row!)).toBeNull();
    const add = (tick: number, delay = 100) => {
      const t = day * DAY_STEPS + tick;
      return outcomeOrder(state, { district: tick % 2 === 0 ? 0 : 1, tOrder: t, delivered: t + delay });
    };
    add(1509);
    add(1510);
    add(1553).line = GROUP_MEAL_LINE;
    add(1640, 500);
    add(1641);
    add(1659);
    add(1660);
    add(1675).southMarketFair = true;
    add(1790);
    add(1791);
    recordDistrictActivityPeaks(state, day, null);
    expect(row!.trainOrdinary).toEqual({ first: { onTime: 1, total: 2 }, second: { onTime: 2, total: 2 } });
    expect(card(state).recent.rows[0]?.ordinary).toContain('首班前后 1/2　次班前后 2/2');
  });
});

describe('孟川根据上一场提出建议', () => {
  it.each([
    ['首班', [0, 1], 'first'],
    ['次班', [6, 7], 'second'],
    ['两班', [1, 5], undefined],
  ] as const)('上次未达标，%s有漏单时才建议留机，经营周用同一建议', (name, missed, train) => {
    const { state, station } = setup();
    const results: Outcome[] = Array.from({ length: 8 }, (_, i) => missed.some(v => v === i) ? 'late' : 'onTime');
    must(state, { type: 'startOperatingWeek' });
    const week = campaignOf(state).operatingWeek!;
    week.number = 4;
    runActivity(state, east, 'trainShared', results);
    const advice = eastTrainAdvice(state);
    expect(advice).toMatchObject({ mode: 'trainStaged', train, station });
    expect(advice.text).toContain(name + '留 1 架');
    expect(weekActivityChoice(state, week)?.mode).toBe('trainStaged');
    expect(card(state).ready?.trainAdvice).toEqual(advice);
    state.drones.find(drone => drone.home === station)!.removed = true;
    expect(eastTrainAdvice(state).mode).toBe('trainShared');
    expect(weekActivityChoice(state, week)?.mode).toBe('trainShared');
  });

  it.each([
    [58, 71, 20, 20, '南岸街市普通单准时 58/71，还差 1 单达标'],
    [59, 71, 15, 20, '其余片区普通单准时 15/20，还差 1 单达标'],
    [59, 71, 16, 20, '首班留 1 架'],
    [1, 2, 10, 19, '首班留 1 架'],
  ] as const)('重点区 %i/%i，其余 %i/%i，高峰小结与日结使用同一批普通单', (done, total, others, all, expected) => {
    const { state } = setup();
    must(state, { type: 'startOperatingWeek' });
    const week = campaignOf(state).operatingWeek!;
    const day = runActivity(state, east, 'trainShared', ['late', 'late', ...Array<Outcome>(6).fill('onTime')]);
    week.startDay = day;
    week.number = 4;
    eveningOrders(state, day, 3, { onTime: done, late: total - done });
    eveningOrders(state, day, 1, { onTime: others, cancelled: all - others });
    state.step = summaryStep(day, 'evening') - 1;
    expect(operatingWeekPeakResult(state, day)).toBeNull();
    expect(eastTrainAdvice(state).train).toBe('first');
    state.step++;
    const before = hashState(state);
    const result = operatingWeekPeakResult(state, day);
    expect(result).toMatchObject({ district: 3, peak: 'evening', onTime: done, total, otherOnTime: others, otherTotal: all });
    const advice = eastTrainAdvice(state);
    expect(advice.text).toContain(expected);
    expect(advice.mode).toBe(expected.startsWith('首班') ? 'trainStaged' : 'trainShared');
    expect(week.days).toHaveLength(0);
    expect(hashState(state)).toBe(before);
    settleOperatingWeekDay(state, day, []);
    expect(week.days[0]).toMatchObject(result!);
    state.step = (day + 1) * DAY_STEPS + 1;
    state.orders = [];
    expect(eastTrainAdvice(state)).toEqual(advice);
    // 换周以后旧的高峰成绩不再约束下一周。
    week.startDay = day + 1;
    week.days = [];
    expect(eastTrainAdvice(state).train).toBe('first');
  });

  it('准时七单就达标，不会因为有空位多留机', () => {
    const { state } = setup();
    runActivity(state, east, 'trainShared', ['late', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime']);
    expect(eastTrainAdvice(state).mode).toBe('trainShared');
    expect(card(state).ready?.trainAdvice?.text).toContain('准时 7 单');
  });
});
