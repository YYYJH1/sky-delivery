// 每天定时的限飞：时段每天重复，区域不变。第一天和一次性的限飞完全相同，之后每一天在天内的同一段时间里生效。
import { describe, expect, it } from 'vitest';
import {
  DAY_STEPS, DroneState, OrderStatus, addOrder, createState, currentRestriction, dailyWindow, hasFlightRestriction, hashState, makeConfig, orderReason,
  planFlightLeg, restrictionAt, step,
} from '../src/core/index.ts';
import type { DailyRestriction, FlightRestriction, SimState } from '../src/core/index.ts';
import { insideFlightRestriction } from '../src/core/flight-path.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { WALL } from './save-helpers.ts';

const bounds = { x0: 80, y0: 40, x1: 120, y1: 100 };
const DAILY: DailyRestriction = { ...bounds, start: 100, end: 200 };
const west = { x: 20, y: 70 };
const east = { x: 200, y: 70 };

function stateWith(restriction: { dailyRestriction?: DailyRestriction; flightRestriction?: FlightRestriction }): SimState {
  const state = createState({ drones: 1, orderEndStep: 0, keepHistory: true, ...restriction, rules: { pool: 'any' }, capacity: 2 });
  Object.assign(state.drones[0]!, west);
  Object.assign(state.stations[0]!, west);
  Object.assign(state.world.merchants[0]!, west);
  Object.assign(state.world.buildings[0]!, east);
  Object.assign(state.world.buildings[1]!, { x: 100, y: 70 }); // 限飞区里的楼
  return state;
}

function dailyState(daily: DailyRestriction = DAILY): SimState {
  return stateWith({ dailyRestriction: daily });
}

function runTo(state: SimState, target: number): void {
  while (state.step < target) step(state);
}

describe('每天定时的限飞：现在要考虑哪一次', () => {
  it('当天的时段结束之前取当天的，结束之后取第二天的，区域每天相同，步数换成绝对的步', () => {
    const state = dailyState();
    expect(hasFlightRestriction(state)).toBe(true);
    expect(restrictionAt(state, 0)).toEqual({ ...bounds, start: 100, end: 200 });
    expect(restrictionAt(state, 100)).toEqual({ ...bounds, start: 100, end: 200 });
    expect(restrictionAt(state, 199)).toEqual({ ...bounds, start: 100, end: 200 });
    expect(restrictionAt(state, 200)).toEqual({ ...bounds, start: DAY_STEPS + 100, end: DAY_STEPS + 200 });
    expect(restrictionAt(state, DAY_STEPS - 1)).toEqual({ ...bounds, start: DAY_STEPS + 100, end: DAY_STEPS + 200 });
    expect(restrictionAt(state, DAY_STEPS)).toEqual({ ...bounds, start: DAY_STEPS + 100, end: DAY_STEPS + 200 });
    expect(restrictionAt(state, 5 * DAY_STEPS + 150)).toEqual({ ...bounds, start: 5 * DAY_STEPS + 100, end: 5 * DAY_STEPS + 200 });
    expect(restrictionAt(state, 5 * DAY_STEPS + 200)).toEqual({ ...bounds, start: 6 * DAY_STEPS + 100, end: 6 * DAY_STEPS + 200 });
  });

  it('currentRestriction 取状态现在的步，同一段时间里取到同一个对象', () => {
    const state = dailyState();
    expect(currentRestriction(state)).toBe(currentRestriction(state));
    expect(currentRestriction(state)).toEqual(restrictionAt(state, 0));
    runTo(state, 250);
    expect(currentRestriction(state)!.start).toBe(DAY_STEPS + 100);
    expect(dailyWindow(DAILY, 2)).toEqual({ ...bounds, start: 2 * DAY_STEPS + 100, end: 2 * DAY_STEPS + 200 });
  });

  it('一次性的限飞原样返回，与步数无关；没有限飞时什么也没有', () => {
    const once: FlightRestriction = { ...bounds, start: 700, end: 900 };
    const state = stateWith({ flightRestriction: once });
    expect(hasFlightRestriction(state)).toBe(true);
    for (const at of [0, 699, 700, 899, 900, 10 * DAY_STEPS]) expect(restrictionAt(state, at)).toBe(once);
    const none = createState({ drones: 1, orderEndStep: 0 });
    expect(hasFlightRestriction(none)).toBe(false);
    expect(restrictionAt(none, 150)).toBeUndefined();
    expect(currentRestriction(none)).toBeUndefined();
  });

  it('时段可以延伸到一天的最后一步，结束之后取第二天的', () => {
    const state = dailyState({ ...bounds, start: DAY_STEPS - 100, end: DAY_STEPS });
    expect(restrictionAt(state, DAY_STEPS - 1)).toEqual({ ...bounds, start: DAY_STEPS - 100, end: DAY_STEPS });
    expect(restrictionAt(state, DAY_STEPS)).toEqual({ ...bounds, start: 2 * DAY_STEPS - 100, end: 2 * DAY_STEPS });
  });
});

describe('每天定时的限飞：配置', () => {
  it('合法的时段能建状态，沙盒和经营模式都行', () => {
    expect(() => makeConfig({ dailyRestriction: DAILY })).not.toThrow();
    expect(() => makeConfig({ mode: 'campaign', dailyRestriction: DAILY })).not.toThrow();
    expect(() => makeConfig({ dailyRestriction: { ...bounds, start: 0, end: DAY_STEPS } })).not.toThrow();
  });

  it.each([
    ['区域是空的', { ...DAILY, x1: DAILY.x0 }],
    ['区域是倒的', { ...DAILY, y1: DAILY.y0 - 1 }],
    ['区域不是有限的数', { ...DAILY, x0: Number.NaN }],
    ['开始的步是负数', { ...DAILY, start: -1 }],
    ['结束不晚于开始', { ...DAILY, end: DAILY.start }],
    ['结束超过一天', { ...DAILY, end: DAY_STEPS + 1 }],
    ['开始的步不是整数', { ...DAILY, start: 100.5 }],
    ['结束的步不是整数', { ...DAILY, end: 200.5 }],
  ] as const)('配置检查拒绝：%s', (_name, daily) => {
    expect(() => makeConfig({ dailyRestriction: daily })).toThrow(RangeError);
  });

  it('一次性的限飞和每天定时的限飞不能同时有', () => {
    expect(() => makeConfig({ dailyRestriction: DAILY, flightRestriction: { ...bounds, start: 700, end: 900 } })).toThrow(RangeError);
  });

  it('每天定时的限飞算进状态哈希，与同样区域和时间的一次性限飞也不同；没有它的状态哈希不变', () => {
    const daily = hashState(dailyState());
    const once = hashState(stateWith({ flightRestriction: { ...bounds, start: 100, end: 200 } }));
    const none = hashState(stateWith({}));
    expect(new Set([daily, once, none]).size).toBe(3);
    expect(hashState(dailyState({ ...DAILY, end: 201 }))).not.toBe(daily);
    expect(hashState(dailyState())).toBe(daily);
  });
});

describe('每天定时的限飞：飞行', () => {
  it('每天的时段里穿过区域的航线要绕飞，时段之外直飞，第二天和第一天一样', () => {
    const state = dailyState();
    for (const day of [0, 1, 2, 9]) {
      const base = day * DAY_STEPS;
      expect(planFlightLeg(state, west, east, base + 50)?.kind, `day ${day} before`).toBe('direct');
      expect(planFlightLeg(state, west, east, base + 91)?.kind, `day ${day} during`).toBe('detour');
      expect(planFlightLeg(state, west, east, base + 195)?.kind, `day ${day} end`).toBe('direct');
      expect(planFlightLeg(state, west, east, base + 194)?.kind, `day ${day} end`).toBe('detour');
      expect(planFlightLeg(state, west, east, base + 1000)?.kind, `day ${day} after`).toBe('direct');
      expect(planFlightLeg(state, west, { x: 100, y: 70 }, base + 100), `day ${day} into the area`).toBeNull();
    }
  });

  it('第一天和同一个时段的一次性限飞逐步相同：飞机、订单、统计都一样', () => {
    const daily = dailyState();
    const once = stateWith({ flightRestriction: { ...bounds, start: 100, end: 200 } });
    for (const state of [daily, once]) {
      runTo(state, 90);
      addOrder(state, { merchant: 0, building: 0, prepSteps: 0, portion: 1 });
    }
    for (let i = 0; i < 700; i++) {
      step(daily);
      step(once);
      expect(JSON.stringify(daily.drones), `step ${daily.step}`).toBe(JSON.stringify(once.drones));
    }
    expect(JSON.stringify(daily.orders)).toBe(JSON.stringify(once.orders));
    expect(JSON.stringify(daily.stats)).toBe(JSON.stringify(once.stats));
    expect(daily.orders[0]!.status).toBe(OrderStatus.Delivered);
  });

  it('每天同一刻下的同一张订单，每天绕飞的次数和用时相同：区域每天都起作用', () => {
    const state = dailyState();
    const results: { days: number; detours: number; seconds: number; flightMoved: number }[] = [];
    for (let day = 0; day < 4; day++) {
      const base = day * DAY_STEPS;
      runTo(state, base + 90);
      const order = addOrder(state, { merchant: 0, building: 0, prepSteps: 0, portion: 1 });
      const moved = state.stats.flightTotal[day] ?? 0;
      let detours = 0;
      while (state.step < base + 600) {
        step(state);
        const drone = state.drones[0]!;
        if (drone.state === DroneState.Fly && (drone.ty !== west.y || drone.y !== west.y)) detours += 1;
        if (state.step >= base + 100 && state.step < base + 200) expect(insideFlightRestriction(currentRestriction(state)!, drone)).toBe(false);
      }
      expect(order.status).toBe(OrderStatus.Delivered);
      results.push({ days: day, detours, seconds: order.tDeliver - order.tOrder, flightMoved: (state.stats.flightTotal[day] ?? 0) - moved });
    }
    expect(results[0]!.detours).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.detours).toBe(results[0]!.detours);
      expect(r.seconds).toBe(results[0]!.seconds);
      expect(r.flightMoved).toBeCloseTo(results[0]!.flightMoved, 6);
    }
    // 不限飞时直飞，用时更短：限飞确实让这一单变慢
    const free = stateWith({});
    runTo(free, 90);
    const direct = addOrder(free, { merchant: 0, building: 0, prepSteps: 0, portion: 1 });
    runTo(free, 600);
    expect(direct.tDeliver - direct.tOrder).toBeLessThan(results[0]!.seconds);
  });

  it('取餐点或送达点在区域里的订单，每天的时段里不派，时段结束后派出；订单原因每天都是等待解禁', () => {
    const state = dailyState();
    for (const day of [0, 1, 2]) {
      const base = day * DAY_STEPS;
      runTo(state, base + 110);
      const order = addOrder(state, { merchant: 0, building: 1, prepSteps: 0, portion: 1 });
      runTo(state, base + 150);
      expect(order.status, `day ${day} in the window`).toBe(OrderStatus.Pending);
      expect(orderReason(state, order.id), `day ${day} in the window`).toBe('waitingForLift');
      runTo(state, base + 210);
      expect(order.status, `day ${day} after the window`).not.toBe(OrderStatus.Pending);
      expect(orderReason(state, order.id)).not.toBe('waitingForLift');
      runTo(state, base + 700);
      expect(order.status).toBe(OrderStatus.Delivered);
      // 派单要等到送达点的到达落在时段结束之后：取餐、起飞的用时已经算进去，所以比时段结束早不了多少
      expect(order.tAssign).toBeGreaterThan(base + 150);
      expect(order.tDeliver).toBeGreaterThanOrEqual(base + 200);
    }
  });

  it('时段还没到的时候，限飞区里的订单照常派出，不用等', () => {
    const state = dailyState();
    runTo(state, 20);
    const order = addOrder(state, { merchant: 0, building: 1, prepSteps: 0, portion: 1 });
    runTo(state, 40);
    expect(order.status).not.toBe(OrderStatus.Pending);
    expect(orderReason(state, order.id)).toBeNull();
    runTo(state, 400);
    expect(order.status).toBe(OrderStatus.Delivered);
    expect(order.tDeliver).toBeLessThan(200);
  });

  it('时段开始时已经飞在区域里的飞机先飞出去，每天都是', () => {
    const state = dailyState({ ...bounds, start: 100, end: 400 });
    for (const day of [0, 1]) {
      const base = day * DAY_STEPS;
      runTo(state, base + 60);
      const order = addOrder(state, { merchant: 0, building: 1, prepSteps: 200, portion: 1 });
      let inside = 0;
      while (state.step < base + 900) {
        step(state);
        if (state.step > base + 100 && state.step < base + 400 && insideFlightRestriction(currentRestriction(state)!, state.drones[0]!)) inside += 1;
      }
      expect(order.status, `day ${day}`).toBe(OrderStatus.Delivered);
      expect(inside, `day ${day}`).toBeLessThan(15);
    }
  });
});

describe('每天定时的限飞：存档', () => {
  /** 存档再读档。 */
  function resume(state: SimState): SimState {
    const saved = serializeSave(state, WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    const parsed = parseSave(saved.text);
    if (!parsed.ok) throw new Error(parsed.reason.message);
    return parsed.state;
  }

  it('第二天的时段里、绕飞的途中存档读档，之后逐步一致', () => {
    const state = dailyState();
    runTo(state, DAY_STEPS + 90);
    addOrder(state, { merchant: 0, building: 0, prepSteps: 0, portion: 1 });
    runTo(state, DAY_STEPS + 130);
    const restored = resume(state);
    expect(restored.config.dailyRestriction).toEqual(DAILY);
    expect(restored.config.flightRestriction).toBeUndefined();
    expect(hashState(restored)).toBe(hashState(state));
    for (let i = 0; i < 400; i++) {
      step(state);
      step(restored);
      expect(hashState(restored), `step ${state.step}`).toBe(hashState(state));
    }
    expect(restored).toEqual(state);
    expect(state.orders[0]!.status).toBe(OrderStatus.Delivered);
  });

  it('每天定时的限飞写进存档，不写时存档里没有这一项', () => {
    const saved = serializeSave(dailyState(), WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    const withDaily = JSON.parse(saved.text) as { state: { config: Record<string, unknown> } };
    expect(withDaily.state.config.dailyRestriction).toEqual(DAILY);
    const plain = serializeSave(stateWith({}), WALL);
    expect(plain.ok && plain.text.includes('dailyRestriction')).toBe(false);
  });

  it('存档里的每天限飞写坏了会被拒绝', () => {
    const base = serializeSave(dailyState(), WALL);
    if (!base.ok) throw new Error(base.reason.message);
    for (const [name, patch] of [
      ['结束超过一天', { end: DAY_STEPS + 5 }],
      ['结束不晚于开始', { end: 100 }],
      ['区域是倒的', { x1: 10 }],
      ['时段不是数', { start: 'a' }],
    ] as const) {
      const data = JSON.parse(base.text) as { state: { config: { dailyRestriction: Record<string, unknown> } } };
      Object.assign(data.state.config.dailyRestriction, patch);
      const result = parseSave(JSON.stringify(data));
      expect(result.ok, name).toBe(false);
      if (!result.ok) expect(result.reason.code, name).toBe('schema');
    }
  });
});
