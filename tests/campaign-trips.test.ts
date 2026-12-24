// 把订单归成一趟一趟（src/core/campaign/trips.ts）：同一架无人机的订单怎样连成一趟，一场高峰平均每趟带几单。
// 每趟几单写在日结小票上。没有双层货箱时一趟只带一单，写出来的数必须正好是 1，下单时段结束以后才派出的趟也要数到。
import { describe, expect, it } from 'vitest';
import { DAY_STEPS, OrderStatus, addOrder, applyCommand, ordersPerTrip, peakWindow, step, summaryStep, tripsOf } from '../src/core/index.ts';
import type { Order, SimState } from '../src/core/index.ts';
import { campaignOf, quietState, runningState, unlockAll } from './campaign-helpers.ts';

/** 放进一张订单，时刻都从午高峰的下单时段开头算起。 */
function put(state: SimState, drone: number, at: { order?: number; assign: number; deliver?: number; cancel?: number }): Order {
  const { start } = peakWindow(0, 'noon');
  const order = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 0, tOrder: start + (at.order ?? 0) });
  const status = at.deliver !== undefined ? OrderStatus.Delivered : at.cancel !== undefined ? OrderStatus.Cancelled : OrderStatus.Assigned;
  Object.assign(order, { drone, departed: 0, status, tAssign: start + at.assign, tDeliver: at.deliver === undefined ? -1 : start + at.deliver, tCancel: at.cancel === undefined ? -1 : start + at.cancel });
  return order;
}

/** 下单时段从开头到小结有多少步，和到时段结束有多少步。 */
const CUT = summaryStep(0, 'noon') - peakWindow(0, 'noon').start;
const CLOSE = peakWindow(0, 'noon').end - peakWindow(0, 'noon').start;

describe('同一架无人机的订单连成一趟', () => {
  it('送达之后再派的是新的一趟，送达之前插进来的在同一趟，派单步等于送达步也算同一趟', () => {
    const state = quietState();
    const a = put(state, 0, { assign: 10, deliver: 100 });
    const b = put(state, 0, { assign: 60, deliver: 150 });
    const c = put(state, 0, { assign: 150, deliver: 200 });
    const d = put(state, 0, { assign: 201, deliver: 300 });
    expect(tripsOf([d, c, b, a])).toEqual([[a, b, c], [d]]);
  });

  it('接的单取消以后再派的是新的一趟，取消之前插进来的在同一趟', () => {
    const state = quietState();
    const a = put(state, 0, { assign: 10, cancel: 50 });
    const b = put(state, 0, { assign: 50, deliver: 150 });
    expect(tripsOf([a, b])).toEqual([[a], [b]]);
    const c = put(state, 1, { assign: 10, cancel: 50 });
    const d = put(state, 1, { assign: 49, deliver: 150 });
    expect(tripsOf([c, d])).toEqual([[c, d]]);
  });
});

describe('一场高峰平均每趟带几单', () => {
  it('下单时段结束以后才派出的趟也数到', () => {
    const state = quietState();
    put(state, 0, { assign: 10, deliver: 100 });
    put(state, 0, { order: CLOSE - 1, assign: CLOSE + 50, deliver: CLOSE + 120 });
    expect(ordersPerTrip(state, 0, 'noon')).toBe(1);
  });

  it('一趟里别的时段下的单也算带上了，整趟都不是这场高峰的单时不数这一趟', () => {
    const state = quietState();
    put(state, 0, { order: -200, assign: 10, deliver: 100 });
    put(state, 0, { order: 20, assign: 40, deliver: 130 });
    put(state, 1, { order: -200, assign: 10, deliver: 100 });
    expect(ordersPerTrip(state, 0, 'noon')).toBe(2);
  });

  it('途中取消的不算带上，还没送达的在同一趟里算带上', () => {
    const state = quietState();
    put(state, 0, { assign: 10, deliver: 100 });
    put(state, 0, { assign: 20, cancel: 60 });
    put(state, 0, { assign: 30 });
    expect(ordersPerTrip(state, 0, 'noon')).toBe(2);
  });

  it('小结之后又插进来的单、小结之后才送达或取消的单，不改变已经算出来的数', () => {
    const state = quietState();
    put(state, 0, { assign: 10, deliver: 100 });
    const open = put(state, 0, { assign: 30 });
    put(state, 1, { assign: 10 });
    const before = ordersPerTrip(state, 0, 'noon');
    expect(before).toBe(2);
    open.tCancel = summaryStep(0, 'noon');
    put(state, 0, { assign: CUT, deliver: CUT + 100 });
    expect(ordersPerTrip(state, 0, 'noon')).toBe(before);
  });

  it('没有送达过，或者订单由配送车送，没有数', () => {
    const state = quietState();
    expect(ordersPerTrip(state, 0, 'noon')).toBeNull();
    put(state, 0, { assign: 10 });
    put(state, 0, { assign: 10, deliver: 100 }).vehicle = 0;
    expect(ordersPerTrip(state, 0, 'evening')).toBeNull();
    expect(ordersPerTrip(state, 0, 'noon')).toBeNull();
  });

  it('真实的运行：没有双层货箱时每一场都正好是 1，买了以后大于 1，按架次算的旧办法会把没买的写到 1 以上', () => {
    let inflated = 0;
    for (const seed of [3, 7, 11, 17]) {
      const state = unlockAll(runningState(seed));
      state.config.keepHistory = true;
      campaignOf(state).money = 5000;
      while (state.step < 6 * DAY_STEPS) {
        if (state.step === 3 * DAY_STEPS) expect(applyCommand(state, { type: 'buyDoubleBox' }).ok).toBe(true);
        step(state);
      }
      const peaks = campaignOf(state).peaks;
      for (const record of peaks.filter((r) => r.day < 3)) {
        const value = ordersPerTrip(state, record.day, record.peak);
        if (value !== null) expect(value, `${seed} 第 ${record.day} 天 ${record.peak}`).toBe(1);
        const sorties = record.stations.reduce((sum, row) => sum + row.sorties, 0);
        if (sorties > 0 && (record.onTime + record.late - record.lateOpen) / sorties > 1.1) inflated += 1;
      }
      expect(peaks.filter((r) => r.day >= 3).some((r) => (ordersPerTrip(state, r.day, r.peak) ?? 0) > 1), `${seed}`).toBe(true);
    }
    expect(inflated).toBeGreaterThan(0);
  });
});
