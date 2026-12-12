import { describe, expect, it } from 'vitest';
import {
  DAY_STEPS, EVENING_WINDOW, NOON_WINDOW, PROMISE_STEPS, SOUTH_MARKET_FAIR, WEEKEND_MARKET, deliverOrder,
  districtActivityOffer, hashState, quoteCommand, replayOnCopy, southMarketFairOffer, weekendMarketOffer,
} from '../src/core/index.ts';
import type { SimState, WeekendMarketPlan } from '../src/core/index.ts';
import { businessArrivals, businessTrials } from '../src/core/campaign/business.ts';
import { assistMarketPickup } from '../src/core/campaign/south-market-fair.ts';
import { settleOperatingWeekDay } from '../src/core/campaign/operating-week.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { southFairView } from '../src/ui/south-fair.ts';
import { mealPackerLine } from '../src/ui/staff.ts';
import { operatingWeekView } from '../src/ui/operating-week.ts';
import { campaignOf, expectRejected, must, withMoney } from './campaign-helpers.ts';
import { fiveDistrictCity } from './staff-helpers.ts';

const { ticks, waveEvery, count, fee, reward, required, homes } = WEEKEND_MARKET;
const day = 6;
const orders = (s: SimState) => s.orders.filter(o => o.southMarketFair);

function offer() {
  const s = fiveDistrictCity();
  must(s, { type: 'startOperatingWeek' });
  for (let i = 0; i < day - 1; i++) settleOperatingWeekDay(s, i, []);
  s.step = (day - 1) * DAY_STEPS;
  return s;
}

const request = (helper: boolean, mode: WeekendMarketPlan['mode'] = 'split') => ({
  type: 'bookSouthMarketFair' as const, day, slot: 'late' as const, weekend: { mode, helper },
});

function reload(s: SimState) {
  const encoded = serializeSave(s, 0);
  if (!encoded.ok) throw Error(encoded.reason.message);
  const result = parseSave(encoded.text);
  if (!result.ok) throw Error(result.reason.message);
  expect(hashState(result.state)).toBe(hashState(s));
  return result.state;
}

function at(s: SimState, tick: number) {
  s.step = day * DAY_STEPS + tick;
  businessArrivals(s);
}

describe('经营周最后一天的南岸集市', () => {
  it('只在第六天预告，互斥预约和普通赶集间隔照常生效', () => {
    const s = offer();
    s.step--;
    expect(weekendMarketOffer(s)).toBeNull();
    expectRejected(s, { ...request(true), day: day - 1 }, 'southMarketFairUnavailable');
    s.step++;
    expect(weekendMarketOffer(s)).toEqual(southMarketFairOffer(s));
    expect(operatingWeekView(s)?.week?.activities.weekend).toBe(true);
    const other = structuredClone(s);
    must(other, { type: 'bookDistrictActivity', day, district: 4, mode: 'trainShared' });
    expect(weekendMarketOffer(other)).toBeNull();
    expectRejected(other, request(true), 'southMarketFairUnavailable');
    const cooling = structuredClone(s);
    campaignOf(cooling).southMarketFair = {
      day: day - 2, shop: 28, orderIds: [], slot: 'early', result: { onTime: 0, total: 6, bonus: 0 },
    };
    expect(weekendMarketOffer(cooling)).toBeNull();
    must(s, request(false));
    expect(districtActivityOffer(s, 4)).toBeNull();
    expect(operatingWeekView(s)?.week?.activities.rows).toHaveLength(1);
    expect(operatingWeekView(s)?.week?.activities.weekend).toBe(false);
  });

  it('不付钱也能参加，普通赶集仍按旧版每批两份出餐', () => {
    const s = withMoney(offer(), 0);
    expectRejected(s, request(true), 'notEnoughMoney');
    expectRejected(s, request(false, 'invalid' as WeekendMarketPlan['mode']), 'southMarketFairUnavailable');
    expect(southFairView(s)?.ready?.weekend?.affordable).toBe(false);
    const regular = structuredClone(s);
    must(regular, { type: 'bookSouthMarketFair', day, slot: 'late' });
    for (let i = 0; i < 3; i++) at(regular, SOUTH_MARKET_FAIR.ticks.late + i * SOUTH_MARKET_FAIR.waveEvery);
    expect(orders(reload(regular))).toHaveLength(6);
    expect(campaignOf(regular).southMarketFair).not.toHaveProperty('weekend');
    must(s, request(false, 'concentrated'));
    at(s, ticks.late);
    expect(orders(s)).toHaveLength(count);
    expect(campaignOf(s).money).toBe(0);
    expect(orders(s).map(o => o.building)).toEqual(Array.from({ length: count }, (_, i) => homes[i % 2]));
  });

  it('只扣一次帮工费，首批后重读仍由何晴出第二批，周报按实收计算', () => {
    let s = withMoney(offer(), fee);
    const original = structuredClone(s);
    const spent = campaignOf(s).spent;
    const cmd = request(true);
    expect(quoteCommand(s, cmd)).toMatchObject({ ok: true, price: fee, kind: 'buy' });
    expect(hashState(s)).toBe(hashState(original));
    must(s, cmd);
    expect(replayOnCopy(original, s, cmd)).toBe(true);
    expect(campaignOf(original).money).toBe(0);
    expectRejected(s, cmd, 'southMarketFairUnavailable');
    settleOperatingWeekDay(s, day - 1, []);
    at(s, ticks.late);
    expect(orders(s)).toHaveLength(count / 2);
    expect(mealPackerLine(s)).toContain('15:25');
    s = reload(s);
    businessArrivals(s);
    expect(orders(s)).toHaveLength(count / 2);
    at(s, ticks.late + waveEvery);
    expect(orders(s)).toHaveLength(count);
    expect(campaignOf(s).spent).toBe(spent + fee);
    orders(s).forEach((o, i) => deliverOrder(o, o.tOrder + PROMISE_STEPS + Number(i >= required)));
    s.step += PROMISE_STEPS + 1;
    businessTrials(s);
    businessTrials(s);
    expect(campaignOf(s).money).toBe(reward);
    settleOperatingWeekDay(s, day, []);
    const row = campaignOf(reload(s)).operatingWeek!.days.at(-1)!;
    expect(row.fair?.weekend).toEqual({
      batches: [{ onTime: 12, total: 12 }, { onTime: 11, total: 12 }], fee,
      assisted: 0, net: reward + orders(s).reduce((n, o) => n + o.rev, 0) - fee,
    });
    expect(operatingWeekView(s)?.week?.activities.rows).toHaveLength(1);
  });

  it('到店前按相同的备餐时刻派单，保留旧档已付的提前备餐安排', () => {
    const free = offer();
    const paid = structuredClone(free);
    expect(ticks.early).toBeGreaterThanOrEqual(NOON_WINDOW.end);
    expect(ticks.late + waveEvery + PROMISE_STEPS).toBeLessThan(EVENING_WINDOW.start);
    for (const s of [free, paid]) {
      must(s, request(s === paid));
      at(s, ticks.late);
      at(s, ticks.late + waveEvery);
    }
    expect(paid.rng).toEqual(free.rng);
    const signature = (s: SimState, factor: number) => orders(s).map(o =>
      [o.merchant, o.building, o.tOrder, o.amount, Math.ceil((o.prepDone - o.tOrder) * factor)]);
    expect(signature(paid, 1)).toEqual(signature(free, 1));
    const legacy = offer();
    must(legacy, request(true));
    const plan = campaignOf(legacy).southMarketFair!.weekend!;
    delete plan.assisted;
    const saved = reload(legacy);
    at(saved, ticks.late);
    at(saved, ticks.late + waveEvery);
    expect(signature(saved, 1)).toEqual(signature(free, 0.5));
    paid.step += PROMISE_STEPS + 1;
    businessTrials(paid);
    expect(campaignOf(paid).southMarketFair?.result).toEqual({ total: count, onTime: 0, bonus: 0 });
  });

  it('只给到店等餐的本场订单加急，读档保留已省的等待和累计份数', () => {
    const s = offer();
    must(s, request(true));
    at(s, ticks.late);
    const [early, later, ready] = orders(s);
    const expected = early!.tOrder + Math.ceil((early!.prepDone - early!.tOrder) / 2);
    const done = ready!.prepDone;
    const arrival = later!.prepDone - 1;
    const ordinary = { ...early!, id: -1 };
    assistMarketPickup(s, ordinary, ordinary.tOrder);
    expect(ordinary.prepDone).toBe(early!.prepDone);
    assistMarketPickup(s, early!, early!.tOrder);
    assistMarketPickup(s, later!, arrival);
    assistMarketPickup(s, ready!, done + 1);
    const saved = reload(s);
    expect(orders(saved).slice(0, 3).map(o => o.prepDone)).toEqual([expected, arrival, done]);
    expect(campaignOf(saved).southMarketFair!.weekend!.assisted).toBe(2);
  });

  it('拒绝破损的分批存档', () => {
    const s = offer();
    must(s, request(true));
    at(s, ticks.late);
    const fair = campaignOf(s).southMarketFair!;
    fair.weekend!.mode = 'concentrated';
    expect(serializeSave(s, 0).ok).toBe(false);
    fair.weekend!.mode = 'split';
    fair.orderIds.pop();
    expect(serializeSave(s, 0).ok).toBe(false);
  });
});
