import { describe, expect, it } from 'vitest';
import { DAY_STEPS, STEPS_PER_SECOND, dailyPhase, orderById, stationStats, step } from '../src/core/index.ts';
import { playGame } from '../tools/autoplay-lib.ts';
import { outcomeOrder, quietState } from './campaign-helpers.ts';

describe('经营模式的历史压缩', () => {
  it.each(['unresolved', 'onBoundary', 'queued'] as const)('保留第一个受保护的订单及其之后的订单：%s', (condition) => {
    const state = quietState();
    const settled = outcomeOrder(state, { district: 0, tOrder: 25, delivered: 200 });
    const protectedOrder = outcomeOrder(state, {
      district: 0,
      tOrder: 30,
      cancelled: condition === 'unresolved' ? undefined : condition === 'onBoundary' ? DAY_STEPS : 230,
    });
    const later = outcomeOrder(state, { district: 0, tOrder: 35, delivered: 240 });
    if (condition === 'queued') state.openQueue.push(protectedOrder.id);
    state.step = 2 * DAY_STEPS;

    dailyPhase(state);

    expect(state.orderBase).toBe(1);
    expect(state.orders).toEqual([protectedOrder, later]);
    expect(orderById(state, settled.id)).toBeUndefined();
    expect(orderById(state, later.id)).toBe(later);
  });

  it('日结清理按秒统计和提前派出的事件，下一步从新的秒表起点累计', () => {
    const state = quietState();
    const oldSecond = DAY_STEPS / STEPS_PER_SECOND;
    state.step = DAY_STEPS;
    state.stats.landWait[0] = new Array<number>(oldSecond).fill(1);
    state.stats.bayEmpty[0] = new Array<number>(oldSecond).fill(2);
    state.stats.bayTotal[0] = new Array<number>(oldSecond).fill(3);
    state.stats.early.push({ day: 0, peak: 0, step: 620, order: 0, rule: 'deadline' });

    for (let i = 0; i < STEPS_PER_SECOND; i++) step(state);

    expect(state.secondBase).toBe(oldSecond);
    expect(state.stats.early).toEqual([]);
    expect(state.stats.landWait[0]).toEqual([0]);
    expect(state.stats.bayTotal[0]).toEqual([STEPS_PER_SECOND * state.stations[0]!.bays]);
    expect(stationStats(state, DAY_STEPS, DAY_STEPS + STEPS_PER_SECOND)).toEqual([{ landWaitAvg: 0, bayEmptyShare: 0 }]);
  });

  it('开启和关闭完整历史都得到相同的节奏表、小结和日结', () => {
    const compact = playGame('balanced', 42, { days: 8, shadow: true, twins: true });
    const full = playGame('balanced', 42, { days: 8, shadow: true, twins: true, keepHistory: true });

    expect(compact.state.orderBase).toBeGreaterThan(0);
    expect(compact.state.secondBase).toBe(8 * DAY_STEPS / STEPS_PER_SECOND);
    expect(compact.state.orders).toEqual(full.state.orders.slice(compact.state.orderBase));
    expect(compact.state.campaign).toEqual(full.state.campaign);
    expect({ ...compact.record, hash: full.record.hash }).toEqual(full.record);
  });
});
