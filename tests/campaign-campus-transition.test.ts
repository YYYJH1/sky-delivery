import { describe, expect, it } from 'vitest';
import { advance, currentOpeningMultiplier, DAY_STEPS, districtLambda, mapForCity, openingPhase } from '../src/core/index.ts';
import { campusFleet } from '../src/core/campaign/delivery-review.ts';
import { staggerOfficeOrders } from '../src/core/campaign/arrivals.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { playGame } from '../tools/autoplay-lib.ts';
import { campaignOf, must, quietState, withMoney } from './campaign-helpers.ts';
import { officeStation } from './staff-helpers.ts';

function opening() {
  const s = withMoney(quietState());
  const a = campaignOf(s);
  a.districts[0]!.star = 3;
  must(s, { type: 'openDistrict', district: 1 });
  a.districts[1]!.star = 4;
  officeStation(s);
  must(s, { type: 'openDistrict', district: 2 });
  return s;
}

describe('原城大学城开业一周', () => {
  it('写字楼的午峰变缓，完整一天的期望订单量不变', () => {
    for (const day of [1, 5, 6, 7]) {
      let expected = 0, staggered = 0;
      for (let t = 0; t < DAY_STEPS; t++) {
        expected += districtLambda(1, t, 4);
        staggered += staggerOfficeOrders(t, 4, 1, day);
      }
      expect(staggered).toBeCloseTo(expected, 9);
      expect(staggerOfficeOrders(900, 4, 1, day)).toBeLessThan(districtLambda(1, 900, 4));
    }
  });

  it.each([true, false])('均衡经营，提前预留配机费 %s，头十次日结中写字楼没有连续三次低于四星', (campusSetup) => {
    const {state, record} = playGame('balanced', 42, {days: 28, decideEvery: 10, expanded: true, dailyRewards: true, newCareer: true, campusSetup});
    const start = record.nodes.campusOpened!;
    expect(start).toBe(campusSetup ? 48030 : 44400);
    const day = Math.floor(start / DAY_STEPS);
    const stars = campaignOf(state).days.slice(day, day+10).map(d => d.districts.find(row => row.district === 1)!.star);
    expect(stars).toHaveLength(10);
    expect(stars.join('')).not.toMatch(/[123]{3}/);
    expect(record.nodes.ending).not.toBeNull();
  });

  it.each([110, 114])('只开通后有无起降点名额都能在前四天配上本地机队，种子 %i', (seed) => {
    let opened = -1;
    let first = -1;
    let four = -1;
    const { record } = playGame('balanced', seed, {
      days: 21, decideEvery: 10, expanded: true, dailyRewards: true, newCareer: true, campusSetup: false,
      onStep(s) {
        if (!s.campaign!.districts[2]!.open || four >= 0) return;
        if (opened < 0) opened = s.step - 1;
        const count = campusFleet(s);
        if (count && first < 0) first = s.step - 1;
        if (count >= 4) four = s.step - 1;
      },
    });
    expect(opened).toBe(seed === 110 ? 60320 : 40580);
    const site = record.purchases.find(p => p.step > opened)!;
    expect(site.type).toBe(seed === 110 ? 'buildStation' : 'buildLandingPad');
    expect(first).toBeGreaterThanOrEqual(site.step);
    expect(four).toBeGreaterThanOrEqual(first);
    expect(four).toBeLessThan((Math.floor(opened / DAY_STEPS) + 4) * DAY_STEPS);
  });

  it('头两天按原比例，第三天看实有机队，建空站不增加接单量，读档后仍记得开业日', () => {
    const s = opening();
    expect(currentOpeningMultiplier(s, 2)).toBe(0.35);
    advance(s, DAY_STEPS + 1);
    expect(currentOpeningMultiplier(s, 2)).toBe(0.65);
    advance(s, DAY_STEPS);
    expect(openingPhase(s, 2)).toEqual({day: 3, multiplier: 0.65});
    const roof = mapForCity(s.config.city).roofs.findIndex(r => r.district === 2 && !r.opening);
    const station = must(s, {type: 'buildLandingPad', roof});
    expect(currentOpeningMultiplier(s, 2)).toBe(0.65);
    for (let n = 1; n <= 4; n++) {
      if (s.stations[station]!.bays < n) must(s, {type: 'buyBay', station});
      must(s, {type: 'buyDrone', station});
      expect(currentOpeningMultiplier(s, 2)).toBeCloseTo(0.65 + n * 0.35 / 4);
      if (n === 2) {
        const file = serializeSave(s, 0);
        if (!file.ok) throw Error(file.reason.message);
        const copy = parseSave(file.text);
        if (!copy.ok) throw Error(copy.reason.message);
        expect(openingPhase(copy.state, 2)).toEqual(openingPhase(s, 2));
      }
    }
    expect(openingPhase(s, 2)).toBeNull();
  });

  it('没有本地机队，第七天仍在试营业，第八天恢复正常订单量', () => {
    const s = opening();
    advance(s, 6 * DAY_STEPS + 1);
    expect(currentOpeningMultiplier(s, 2)).toBe(0.65);
    advance(s, DAY_STEPS);
    expect(openingPhase(s, 2)).toBeNull();
    expect(currentOpeningMultiplier(s, 2)).toBe(1);
  });
});
