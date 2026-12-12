// 片区活动的记录在界面上的两处：活动纸条里这一片区最近 3 场，经营周页的「本周的片区活动」和约活动的按钮。
import { describe, expect, it } from 'vitest';
import { STR, fmt, stationNumeral } from '../src/content/strings.zh.ts';
import { districtActivityOffer, districtActivityRecords, isDistrictActivityDistrict, operatingWeekFocus } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { districtActivitiesView } from '../src/ui/district-activities.ts';
import { operatingWeekView } from '../src/ui/operating-week.ts';
import { runActivity } from './activity-log-helpers.ts';
import { campaignOf, must } from './campaign-helpers.ts';
import { at, bookActivity, fiveDistrictCity, officeStation } from './staff-helpers.ts';

const SPACE = '　';
const card = (state: SimState, district: number) => districtActivitiesView(state)!.cards.find((item) => item.district === district)!;

describe('活动纸条：这一片区最近 3 场', () => {
  /** 老街办了四场，写字楼区一场分批、一场集中，大学城一场专班。 */
  function busyCity() {
    const state = fiveDistrictCity();
    const office = officeStation(state, 2);
    const days = {
      old1: runActivity(state, 0, 'singleShop', ['onTime']),
      office1: runActivity(state, 1, 'split', ['onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'late', 'cancelled']),
      old2: runActivity(state, 0, 'twoShops', ['onTime', 'late']),
      campus: runActivity(state, 2, 'dedicated', ['onTime', 'cancelled'], { station: office, count: 2 }),
      old3: runActivity(state, 0, 'singleShop', ['onTime', 'onTime', 'late']),
      old4: runActivity(state, 0, 'twoShops', ['cancelled']),
      office2: runActivity(state, 1, 'compact', ['onTime']),
    };
    return { state, office, days };
  }

  it('只列这一片区的，新的在前，最多 3 场', () => {
    const { state, days } = busyCity();
    expect(districtActivityRecords(state)).toHaveLength(7);
    const old = card(state, 0).recent;
    expect(old.title).toBe('最近几场');
    expect(old.rows.map(({ day }) => day)).toEqual([days.old4, days.old3, days.old2]);
    expect(card(state, 1).recent.rows.map(({ day }) => day)).toEqual([days.office2, days.office1]);
    expect(card(state, 2).recent.rows.map(({ day }) => day)).toEqual([days.campus]);
  });

  it('每场两行：日期、做法、准时数，超时和取消数', () => {
    const { state, days } = busyCity();
    const [latest, , earliest] = card(state, 0).recent.rows;
    // 第四场：老街两店分单，六单都退单
    expect(latest).toMatchObject({
      first: `第 ${days.old4 + 1} 天${SPACE}两店分单${SPACE}准时 0/6`,
      second: `超时 0${SPACE}取消 6`,
      batches: null,
    });
    // 第二场：两店分单，按「准时、超时」轮流，六单里三单准时三单超时
    expect(earliest).toMatchObject({
      first: `第 ${days.old2 + 1} 天${SPACE}两店分单${SPACE}准时 3/6`,
      second: `超时 3${SPACE}取消 0`,
    });
  });

  it('林晓抽调了无人机时，第一行后面接站号和架数', () => {
    const { state, office, days } = busyCity();
    expect(card(state, 2).recent.rows[0]).toMatchObject({
      first: `第 ${days.campus + 1} 天${SPACE}安排社团专班${SPACE}准时 3/6${SPACE}${stationNumeral(office + 1)}号站 2 架`,
      second: `超时 0${SPACE}取消 3`,
    });
    // 没有抽调的活动，第一行不带这一段
    expect(card(state, 0).recent.rows[0]!.first).not.toContain('号站');
  });

  it('晚高峰的准时率补上之后，第二行写相邻片区的名字和准时率；没有时不写这一项', () => {
    const { state, days } = busyCity();
    const records = districtActivityRecords(state);
    const campus = records.find(({ day }) => day === days.campus)!;
    expect(campus.peakDistrict).toBe(1);
    campus.peakPct = 83;
    expect(card(state, 2).recent.rows[0]!.second).toBe(`超时 0${SPACE}取消 3${SPACE}写字楼区晚高峰准时率 83%`);
    campus.peakPct = 0;
    expect(card(state, 2).recent.rows[0]!.second).toBe(`超时 0${SPACE}取消 3${SPACE}写字楼区晚高峰准时率 0%`);
    campus.peakPct = null;
    expect(card(state, 2).recent.rows[0]!.second).toBe(`超时 0${SPACE}取消 3`);

    const old = records.find(({ day }) => day === days.old3)!;
    old.peakPct = 100;
    expect(card(state, 0).recent.rows[1]!.second).toBe(`超时 2${SPACE}取消 0${SPACE}老街晚高峰准时率 100%`);
  });

  it('何晴分批出餐时多一行，写首批和二批的准时数；其他做法没有这一行', () => {
    const { state, days } = busyCity();
    const rows = card(state, 1).recent.rows;
    expect(rows.find(({ day }) => day === days.office1)!.batches).toBe(`首批准时 4/4${SPACE}二批准时 2/4`);
    expect(rows.find(({ day }) => day === days.office2)!.batches).toBeNull();
    expect(card(state, 0).recent.rows.every(({ batches }) => batches === null)).toBe(true);
  });

  it('这一片区还没有办过活动时写一句话', () => {
    const state = fiveDistrictCity();
    for (const district of [0, 1, 2, 4]) {
      const { recent } = card(state, district);
      expect(recent.rows).toEqual([]);
      expect(recent.empty).toBe('这个片区还没有办过活动。');
    }
    runActivity(state, 0, 'singleShop', ['onTime']);
    expect(card(state, 0).recent.rows).toHaveLength(1);
    expect(card(state, 1).recent.rows).toEqual([]);
  });

  it('东站的列车接驳记在东站的片区里', () => {
    const state = fiveDistrictCity();
    runActivity(state, 4, 'trainShared', ['onTime', 'onTime', 'late', 'onTime']);
    expect(card(state, 4).recent.rows[0]).toMatchObject({ first: expect.stringContaining('用日常机队接驳'), batches: '首班准时 3/4　次班准时 3/4' });
    expect(card(state, 4).recent.rows[0]!.first).toContain(`准时 6/8`);
  });
});

describe('经营周页：本周的片区活动', () => {
  const week = (state: SimState) => operatingWeekView(state)!.week!.activities;

  function startedWeek() {
    const state = fiveDistrictCity();
    officeStation(state, 2);
    must(state, { type: 'startOperatingWeek' });
    return state;
  }

  it('行标题和没有活动时的一句话；还没有开始经营周时没有这一行', () => {
    const state = fiveDistrictCity();
    expect(operatingWeekView(state)!.week).toBeNull();
    must(state, { type: 'startOperatingWeek' });
    expect(week(state)).toMatchObject({ title: '本周的片区活动', empty: '本周还没有安排片区活动。', rows: [] });
  });

  it('明天的重点片区能约活动时给「安排{活动}」的按钮，指向这个片区', () => {
    const state = startedWeek();
    const focus = operatingWeekFocus(state, 1)!;
    expect(focus.district).toBe(1);
    expect(week(state).offer).toEqual({ district: 1, label: '安排会议午餐' });
    expect(districtActivityOffer(state, 1)).not.toBeNull();

    at(state, 3, 100);
    expect(operatingWeekFocus(state, 4)).toMatchObject({ district: 4 });
    expect(week(state).offer).toEqual({ district: 4, label: '安排列车接驳' });
    at(state, 1, 100);
    expect(operatingWeekFocus(state, 2)).toMatchObject({ district: 2 });
    expect(week(state).offer).toEqual({ district: 2, label: '安排毕业季或社团接力' });
    at(state, 0, 100);
    expect(operatingWeekFocus(state, 1)).toMatchObject({ district: 1 });
    expect(week(state).offer?.label).toBe(fmt(STR.operatingWeek.bookActivity, { activity: STR.districtActivities.officeLunch.title }));
  });

  it('按钮的有无完全由 districtActivityOffer 决定：不能约时没有按钮', () => {
    const state = startedWeek();
    for (let today = 0; today < 7; today++) {
      at(state, today, 100);
      const focus = operatingWeekFocus(state, today + 1);
      const offered = focus !== null && isDistrictActivityDistrict(focus.district) && districtActivityOffer(state, focus.district) !== null;
      expect(week(state).offer !== null, `今天是第 ${today + 1} 天`).toBe(offered);
    }
    // 南岸的重点日没有常规活动，不给按钮
    at(state, 2, 100);
    expect(operatingWeekFocus(state, 3)).toMatchObject({ district: 3 });
    expect(week(state).offer).toBeNull();
    // 经营周的七天过完，明天没有重点片区
    at(state, 7, 100);
    expect(operatingWeekFocus(state, 8)).toBeNull();
    expect(week(state).offer).toBeNull();
    // 片区没有开通，也没有按钮
    at(state, 0, 100);
    expect(week(state).offer).not.toBeNull();
    campaignOf(state).districts[1]!.open = false;
    expect(week(state).offer).toBeNull();
  });

  it('已经约了明天的活动：列「已安排」，不再给按钮，全城每天仍只能约一场', () => {
    const state = startedWeek();
    expect(week(state).offer).not.toBeNull();
    bookActivity(state, 0, 'singleShop');
    expect(districtActivityOffer(state, 1)).toBeNull();
    expect(week(state)).toMatchObject({ rows: [{ day: 1, settled: false, text: `第 2 天${SPACE}邻里早市${SPACE}已安排` }], offer: null });
  });

  it('办完的活动列出准时数，办完之后可以约下一天的重点片区', () => {
    const state = startedWeek();
    runActivity(state, 1, 'compact', ['onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'onTime', 'late', 'cancelled']);
    expect(week(state).rows).toEqual([{ day: 1, settled: true, text: `第 2 天${SPACE}会议午餐${SPACE}准时 6/8` }]);
    expect(operatingWeekFocus(state, 2)).toMatchObject({ district: 2 });
    expect(week(state).offer).toEqual({ district: 2, label: '安排毕业季或社团接力' });
  });

  it('按日期排：办完的在前，已安排的在后；本周之外的活动不列', () => {
    const state = fiveDistrictCity();
    officeStation(state, 2);
    runActivity(state, 0, 'singleShop', ['onTime']);
    at(state, 3, 100);
    must(state, { type: 'startOperatingWeek' });
    expect(campaignOf(state).operatingWeek!.startDay).toBe(3);
    expect(week(state).rows).toEqual([]);
    runActivity(state, 1, 'compact', ['onTime']);
    bookActivity(state, 2, 'shared');
    expect(week(state).rows).toEqual([
      { day: 4, settled: true, text: `第 5 天${SPACE}会议午餐${SPACE}准时 8/8` },
      { day: 5, settled: false, text: `第 6 天${SPACE}社团接力${SPACE}已安排` },
    ]);
  });

  it('七天过完之后仍列这一周的活动，没有按钮', () => {
    const state = startedWeek();
    runActivity(state, 1, 'compact', ['onTime']);
    at(state, 8, 100);
    const { rows, offer } = week(state);
    expect(rows.map(({ day }) => day)).toEqual([1]);
    expect(offer).toBeNull();
  });
});
