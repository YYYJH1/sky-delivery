// 航线回看的数据：从状态里取出一场高峰的各趟航线。订单的范围与高峰小结一致，合单的一趟按派单步和取送的时刻连起来，
// 连线的先后是实际取送的先后，超时的一段和取消的楼有标记，订单被日结移出之后没有回看，时间线和回看条上的文字。
import { describe, expect, it } from 'vitest';
import { BASE_COLORS } from '../src/content/palette.ts';
import { STR, fmt, stationNumeral } from '../src/content/strings.zh.ts';
import { DAY_STEPS, DroneState, GROUP_MEAL_LINE, OrderStatus, StopKind, addOrder, advance, createState, dispatchRound, isLandingPad, orderPromiseSteps, peakWindow, step, summaryStep } from '../src/core/index.ts';
import type { Order, SimState } from '../src/core/index.ts';
import { stationPaletteIndex } from '../src/render/scene.ts';
import {
  REPLAY_MS,
  peakOrderCount,
  recentRoutePeaks,
  replayMoment,
  replayOverlay,
  replaySpan,
  routeReplay,
  routeReplayAvailable,
  routeReplayView,
} from '../src/ui/route-replay.ts';
import { playGame } from '../tools/autoplay-lib.ts';
import { must, quietState, withMoney } from './campaign-helpers.ts';
import { CITY, customWorld, makeOrder, placeStations } from './helpers.ts';

// 店：M0、M1 在站的东边，M2 在更远处。楼：B0 在 M0 正东，B1 在 M0 正北，B2 在 B0 以北，B3 在 B2 以北
const M: [number, number][] = [[1100, 0], [1100, 110], [2200, 110]];
const B: [number, number][] = [[2200, 0], [1100, 1100], [2200, 110], [2200, 220]];
const GAP = '　';

/** 一座站在原点、一架飞机的沙盒状态，停在高峰小结生成之后。订单自己摆，字段都写明。 */
function manual(): SimState {
  const state = createState({ scenario: 'oldStreet', drones: 1, capacity: 2, peakRate: 0, gateInterval: 0.8 }, customWorld('oldStreet', M, B));
  placeStations(state, [[0, 0]]);
  state.step = 2000;
  return state;
}

/** 已经送达的订单：派给 0 号飞机，从 0 号站起飞。 */
function done(patch: Partial<Order> & { id: number }): Order {
  return makeOrder({ status: OrderStatus.Delivered, drone: 0, departed: 0, ...patch });
}

/** 看一趟走过的点：种类和坐标。 */
const path = (trip: { readonly points: readonly { readonly kind: string; readonly x: number; readonly y: number }[] }): [string, number, number][] =>
  trip.points.map((p) => [p.kind, p.x, p.y]);

const NOON = peakWindow(0, 'noon');

describe('订单的范围：与高峰小结同一口径', () => {
  it('下单时段是左闭右开：时段开始那一步的订单算，结束那一步的不算，前后的订单都不算', () => {
    const state = manual();
    state.orders.push(
      done({ id: 0, tOrder: NOON.start - 1, tAssign: 590, tPick: 620, tDeliver: 700 }),
      done({ id: 1, tOrder: NOON.start, tAssign: 600, tPick: 640, tDeliver: 720 }),
      done({ id: 2, tOrder: NOON.end - 1, tAssign: 1490, tPick: 1500, tDeliver: 1560 }),
      done({ id: 3, tOrder: NOON.end, tAssign: 1500, tPick: 1520, tDeliver: 1580 }),
    );
    expect(peakOrderCount(state, 0, 'noon')).toBe(2);
    const data = routeReplay(state, { day: 0, peak: 'noon' });
    expect(data?.orders).toBe(2);
    expect(data?.trips.flatMap((trip) => trip.orders).sort()).toEqual([1, 2]);
    expect(peakOrderCount(state, 0, 'evening')).toBe(0);
    expect(peakOrderCount(state, 1, 'noon')).toBe(0);
  });

  it('归入午高峰小结的两批团餐（高峰前的 500 和 550 步）算在午高峰里，晚高峰里不算，别的业务线不算', () => {
    const state = manual();
    state.orders.push(
      done({ id: 0, tOrder: 500, line: GROUP_MEAL_LINE, tAssign: 500, tPick: 560, tDeliver: 640 }),
      done({ id: 1, tOrder: 550, line: GROUP_MEAL_LINE, tAssign: 550, tPick: 700, tDeliver: 780, merchant: 1, building: 2 }),
      done({ id: 2, tOrder: 520, line: GROUP_MEAL_LINE, tAssign: 520, tPick: 700, tDeliver: 780 }),
      done({ id: 3, tOrder: 500, line: 1, tAssign: 500, tPick: 560, tDeliver: 640 }),
    );
    expect(peakOrderCount(state, 0, 'noon')).toBe(2);
    expect(peakOrderCount(state, 0, 'evening')).toBe(0);
    expect(routeReplay(state, { day: 0, peak: 'noon' })?.orders).toBe(2);
  });

  it('给了小结记录里的来单数就核对：对不上说明订单已被日结移出，没有回看，没有订单也没有回看', () => {
    const state = manual();
    state.orders.push(done({ id: 0, tOrder: 700, tAssign: 700, tPick: 760, tDeliver: 900 }), done({ id: 1, tOrder: 710, tAssign: 710, tPick: 1000, tDeliver: 1100, merchant: 1, building: 3 }));
    expect(routeReplay(state, { day: 0, peak: 'noon', orders: 2 })).not.toBeNull();
    expect(routeReplay(state, { day: 0, peak: 'noon', orders: 3 })).toBeNull();
    expect(routeReplayAvailable(state, { day: 0, peak: 'noon', orders: 2 })).toBe(true);
    expect(routeReplayAvailable(state, { day: 0, peak: 'noon', orders: 3 })).toBe(false);
    expect(routeReplay(state, { day: 0, peak: 'evening' })).toBeNull();
    expect(routeReplayAvailable(state, { day: 0, peak: 'evening', orders: 0 })).toBe(false);
  });

  it('订单编号从 orderBase 起，不等于数组下标，取航线不受影响', () => {
    const state = manual();
    state.orderBase = 40;
    state.orders.push(done({ id: 40, tOrder: 700, tAssign: 700, tPick: 760, tDeliver: 900 }), done({ id: 41, tOrder: 800, tAssign: 950, tPick: 1000, tDeliver: 1090, merchant: 1, building: 3 }));
    const data = routeReplay(state, { day: 0, peak: 'noon', orders: 2 });
    expect(data?.trips.map((trip) => trip.orders)).toEqual([[40], [41]]);
  });
});

describe('一趟的连线：同一架无人机、派单步和取送的时刻', () => {
  it('合单的一趟依次连起各店各楼，先后是实际取送的先后，不是订单编号的先后', () => {
    const state = manual();
    // 先取 1 号单的餐，再取 0 号单的餐，先送 0 号单，再送 1 号单。1 号单是插进路线的，派单步晚一点
    state.orders.push(
      done({ id: 0, tOrder: 700, merchant: 0, building: 0, tAssign: 700, tArrive: 780, tPick: 800, tDeliver: 900 }),
      done({ id: 1, tOrder: 710, merchant: 2, building: 3, tAssign: 720, tArrive: 740, tPick: 745, tDeliver: 960 }),
    );
    const data = routeReplay(state, { day: 0, peak: 'noon' }) as NonNullable<ReturnType<typeof routeReplay>>;
    expect(data.trips).toHaveLength(1);
    const trip = data.trips[0]!;
    expect(path(trip)).toEqual([['station', 0, 0], ['shop', 2200, 110], ['shop', 1100, 0], ['building', 2200, 0], ['building', 2200, 220]]);
    expect(trip.orders).toEqual([1, 0]);
    expect([trip.station, trip.drone, trip.at]).toEqual([0, 0, 700]);
    expect(trip.points.map((p) => p.order)).toEqual([null, 1, 0, 0, 1]);
    expect(trip.late).toHaveLength(trip.points.length - 1);
  });

  it('同一步里先送达后取餐：送完在同一步接着取下一单', () => {
    const state = manual();
    state.orders.push(
      done({ id: 0, tOrder: 700, merchant: 0, building: 0, tAssign: 700, tArrive: 740, tPick: 760, tDeliver: 900 }),
      done({ id: 1, tOrder: 710, merchant: 2, building: 3, tAssign: 720, tArrive: 900, tPick: 900, tDeliver: 1000 }),
    );
    const trip = routeReplay(state, { day: 0, peak: 'noon' })!.trips[0]!;
    expect(path(trip)).toEqual([['station', 0, 0], ['shop', 1100, 0], ['building', 2200, 0], ['shop', 2200, 110], ['building', 2200, 220]]);
  });

  it('同一点上相邻两次停靠（同一家店取两单，同一栋楼送两单）只画一个点，两单都记在这一趟上', () => {
    const state = manual();
    state.orders.push(
      done({ id: 0, tOrder: 700, merchant: 0, building: 0, tAssign: 700, tPick: 760, tDeliver: 900 }),
      done({ id: 1, tOrder: 705, merchant: 0, building: 0, tAssign: 710, tPick: 780, tDeliver: 930 }),
    );
    const trip = routeReplay(state, { day: 0, peak: 'noon' })!.trips[0]!;
    expect(path(trip)).toEqual([['station', 0, 0], ['shop', 1100, 0], ['building', 2200, 0]]);
    expect(trip.orders).toEqual([0, 1]);
  });

  it('同一架无人机两次起飞是两趟：下一趟的派单步晚于上一趟最后一次送达', () => {
    const state = manual();
    state.orders.push(
      done({ id: 0, tOrder: 700, merchant: 0, building: 0, tAssign: 700, tPick: 760, tDeliver: 900 }),
      done({ id: 1, tOrder: 800, merchant: 1, building: 3, tAssign: 1000, tPick: 1060, tDeliver: 1150 }),
    );
    const trips = routeReplay(state, { day: 0, peak: 'noon' })!.trips;
    expect(trips.map((trip) => [trip.at, trip.orders])).toEqual([[700, [0]], [1000, [1]]]);
  });

  it('派单步等于上一单的送达步仍是同一趟（派单在一步里先于无人机送达），晚一步就是下一趟', () => {
    const same = manual();
    same.orders.push(
      done({ id: 0, tOrder: 700, merchant: 0, building: 0, tAssign: 700, tPick: 760, tDeliver: 900 }),
      done({ id: 1, tOrder: 800, merchant: 1, building: 3, tAssign: 900, tPick: 930, tDeliver: 1010 }),
    );
    expect(routeReplay(same, { day: 0, peak: 'noon' })!.trips).toHaveLength(1);
    const later = manual();
    later.orders.push(
      done({ id: 0, tOrder: 700, merchant: 0, building: 0, tAssign: 700, tPick: 760, tDeliver: 900 }),
      done({ id: 1, tOrder: 800, merchant: 1, building: 3, tAssign: 901, tPick: 930, tDeliver: 1010 }),
    );
    expect(routeReplay(later, { day: 0, peak: 'noon' })!.trips).toHaveLength(2);
  });

  it('不同的无人机各飞各的：按起飞站和无人机编号分开，同一时刻的按站、无人机排', () => {
    const state = createState({ ...CITY, peakRate: 0 });
    state.step = 2000;
    const [a, b] = state.stations;
    expect(state.stations.length).toBeGreaterThanOrEqual(2);
    const from = (station: number, drone: number): Partial<Order> => ({ drone, departed: station });
    state.orders.push(
      makeOrder({ id: 0, tOrder: 700, merchant: 1, building: 1, status: OrderStatus.Delivered, tAssign: 700, tPick: 760, tDeliver: 900, ...from(b!.id, 9) }),
      makeOrder({ id: 1, tOrder: 700, merchant: 2, building: 2, status: OrderStatus.Delivered, tAssign: 700, tPick: 760, tDeliver: 900, ...from(a!.id, 3) }),
      makeOrder({ id: 2, tOrder: 710, merchant: 3, building: 3, status: OrderStatus.Delivered, tAssign: 710, tPick: 760, tDeliver: 900, ...from(a!.id, 2) }),
    );
    const trips = routeReplay(state, { day: 0, peak: 'noon' })!.trips;
    expect(trips.map((trip) => [trip.at, trip.station, trip.drone])).toEqual([[700, a!.id, 3], [700, b!.id, 9], [710, a!.id, 2]]);
  });

  it('不在这场高峰里的订单不连线，但它让前后两张本场订单仍然连在同一趟里', () => {
    const state = manual();
    // 0 号单在时段开始之前下单，送得很慢，1 号单和 2 号单先后插进了它的路线，三张订单是同一趟
    state.orders.push(
      done({ id: 0, tOrder: NOON.start - 10, merchant: 1, building: 3, tAssign: 600, tPick: 650, tDeliver: 1200 }),
      done({ id: 1, tOrder: 620, merchant: 0, building: 0, tAssign: 1000, tPick: 1050, tDeliver: 1100 }),
      done({ id: 2, tOrder: 640, merchant: 2, building: 3, tAssign: 1150, tPick: 1170, tDeliver: 1190 }),
    );
    const data = routeReplay(state, { day: 0, peak: 'noon' })!;
    expect(data.orders).toBe(2);
    expect(data.trips).toHaveLength(1);
    const trip = data.trips[0]!;
    expect(trip.orders).toEqual([1, 2]);
    expect(trip.at).toBe(1000);
    expect(path(trip)).toEqual([['station', 0, 0], ['shop', 1100, 0], ['building', 2200, 0], ['shop', 2200, 110], ['building', 2200, 220]]);
  });
});

describe('超时的一段', () => {
  it('到楼的那一段按这张订单有没有超时标记：准时的不标，超时送达的标，取餐的几段不标', () => {
    const state = manual();
    state.orders.push(
      // 用时 200 步，准时
      done({ id: 0, tOrder: 700, merchant: 0, building: 0, tAssign: 700, tPick: 760, tDeliver: 900 }),
      // 用时 400 步，超过 300 步的承诺，超时
      done({ id: 1, tOrder: 710, merchant: 1, building: 3, tAssign: 720, tPick: 790, tDeliver: 1110 }),
    );
    const trip = routeReplay(state, { day: 0, peak: 'noon' })!.trips[0]!;
    expect(path(trip).map(([kind]) => kind)).toEqual(['station', 'shop', 'shop', 'building', 'building']);
    expect(trip.late).toEqual([false, false, false, true]);
  });

  it('刚好等于承诺时间不算超时，多一步算', () => {
    const state = manual();
    state.orders.push(done({ id: 0, tOrder: 700, merchant: 0, building: 0, tAssign: 700, tPick: 760, tDeliver: 1000 }));
    expect(routeReplay(state, { day: 0, peak: 'noon' })!.trips[0]!.late).toEqual([false, false]);
    state.orders[0]!.tDeliver = 1001;
    expect(routeReplay(state, { day: 0, peak: 'noon' })!.trips[0]!.late).toEqual([false, true]);
  });

  it('还在路上的订单按现在算：已经超过承诺时间的标超时，还没超过的不标', () => {
    const state = manual();
    state.step = 800;
    state.orders.push(makeOrder({ id: 0, tOrder: 700, merchant: 0, building: 0, status: OrderStatus.Picked, drone: 0, departed: 0, tAssign: 700, tPick: 760 }));
    state.drones[0]!.route = [{ kind: StopKind.Drop, order: 0 }];
    expect(routeReplay(state, { day: 0, peak: 'noon' })!.trips[0]!.late).toEqual([false, false]);
    state.step = 1100;
    expect(routeReplay(state, { day: 0, peak: 'noon' })!.trips[0]!.late).toEqual([false, true]);
  });

  it('还在路上的订单按无人机现在的路线排在已经发生的停靠后面', () => {
    const state = manual();
    state.step = 800;
    state.orders.push(
      makeOrder({ id: 0, tOrder: 700, merchant: 0, building: 0, status: OrderStatus.Picked, drone: 0, departed: 0, tAssign: 700, tPick: 760 }),
      makeOrder({ id: 1, tOrder: 710, merchant: 1, building: 3, status: OrderStatus.Assigned, drone: 0, departed: 0, tAssign: 720 }),
    );
    state.drones[0]!.route = [
      { kind: StopKind.Pickup, order: 1 },
      { kind: StopKind.Drop, order: 1 },
      { kind: StopKind.Drop, order: 0 },
    ];
    const trip = routeReplay(state, { day: 0, peak: 'noon' })!.trips[0]!;
    expect(path(trip)).toEqual([['station', 0, 0], ['shop', 1100, 0], ['shop', 1100, 110], ['building', 2200, 220], ['building', 2200, 0]]);
    expect(trip.orders).toEqual([0, 1]);
  });
});

describe('取消的订单和没有航线的订单', () => {
  it('取消的订单在楼上留一个小叉，时刻是取消的那一步，没有航线：没派出的和派出之后取消的都一样', () => {
    const state = manual();
    state.orders.push(
      makeOrder({ id: 0, tOrder: 700, merchant: 0, building: 2, status: OrderStatus.Cancelled, tCancel: 1300 }),
      makeOrder({ id: 1, tOrder: 710, merchant: 1, building: 3, status: OrderStatus.Cancelled, drone: 0, departed: 0, tAssign: 900, tCancel: 950 }),
      done({ id: 2, tOrder: 720, merchant: 0, building: 0, tAssign: 730, tPick: 780, tDeliver: 880 }),
    );
    const data = routeReplay(state, { day: 0, peak: 'noon' })!;
    expect(data.cancelled).toEqual([
      { order: 1, x: 2200, y: 220, at: 950 },
      { order: 0, x: 2200, y: 110, at: 1300 },
    ]);
    expect(data.trips.flatMap((trip) => trip.orders)).toEqual([2]);
    expect(data.orders).toBe(3);
  });

  it('派出之后取消的订单不拖长同一趟：派单步等于取消步的下一单是新的一趟', () => {
    const state = manual();
    state.orders.push(
      makeOrder({ id: 0, tOrder: 700, merchant: 0, building: 0, status: OrderStatus.Cancelled, drone: 0, departed: 0, tAssign: 700, tCancel: 800 }),
      done({ id: 1, tOrder: 710, merchant: 1, building: 3, tAssign: 800, tPick: 860, tDeliver: 950 }),
    );
    const data = routeReplay(state, { day: 0, peak: 'noon' })!;
    expect(data.trips.map((trip) => trip.orders)).toEqual([[1]]);
    expect(data.cancelled.map((cross) => cross.order)).toEqual([0]);
  });

  it('地面配送车送的订单不画航线，但算在这场高峰的订单数里', () => {
    const state = manual();
    state.orders.push(
      done({ id: 0, tOrder: 700, merchant: 0, building: 0, tAssign: 700, tPick: 760, tDeliver: 900 }),
      makeOrder({ id: 1, tOrder: 710, merchant: 1, building: 3, status: OrderStatus.Delivered, vehicle: 0, tAssign: 720, tPick: 800, tDeliver: 1000 }),
    );
    const data = routeReplay(state, { day: 0, peak: 'noon' })!;
    expect(data.orders).toBe(2);
    expect(data.trips.flatMap((trip) => trip.orders)).toEqual([0]);
  });

  it('还没派出的订单没有航线也没有小叉', () => {
    const state = manual();
    state.orders.push(makeOrder({ id: 0, tOrder: 1400, merchant: 0, building: 0 }), done({ id: 1, tOrder: 700, tAssign: 700, tPick: 760, tDeliver: 900 }));
    const data = routeReplay(state, { day: 0, peak: 'noon' })!;
    expect(data.orders).toBe(2);
    expect(data.trips).toHaveLength(1);
    expect(data.cancelled).toEqual([]);
  });
});

describe('各站的趟数和单数', () => {
  it('每座没有退回的站都列出，按站的编号排，趟数是起飞的趟，单数是这些趟送的订单，退回的站飞过才列', () => {
    const state = createState({ ...CITY, peakRate: 0 });
    state.step = 2000;
    expect(state.stations.length).toBeGreaterThanOrEqual(2);
    const [a, b] = state.stations as [(typeof state.stations)[number], (typeof state.stations)[number]];
    const order = (id: number, station: number, drone: number, extra: Partial<Order> = {}): Order =>
      makeOrder({ id, tOrder: 700 + id, merchant: id % 3, building: id % 3, status: OrderStatus.Delivered, drone, departed: station, tAssign: 700 + id, tPick: 760 + id, tDeliver: 900 + id, ...extra });
    state.orders.push(order(0, a.id, 0), order(1, a.id, 0), order(2, a.id, 1, { tAssign: 705, tPick: 800, tDeliver: 940 }), order(3, b.id, 5, { tAssign: 710, tPick: 810, tDeliver: 950 }));
    const data = routeReplay(state, { day: 0, peak: 'noon' })!;
    expect(data.stations.map((row) => [row.station, row.trips, row.orders])).toEqual([[a.id, 2, 3], [b.id, 1, 1], ...state.stations.slice(2).map((s) => [s.id, 0, 0])]);
    // 退回的站：没飞过就不列，飞过的照列
    b.removed = true;
    expect(routeReplay(state, { day: 0, peak: 'noon' })!.stations.map((row) => row.station)).toEqual([a.id, ...state.stations.slice(2).map((s) => s.id), b.id].sort((p, q) => p - q));
    a.removed = true;
    state.orders.splice(0, 3);
    expect(routeReplay(state, { day: 0, peak: 'noon' })!.stations.some((row) => row.station === a.id)).toBe(false);
  });

  it('航线的颜色是起飞站的颜色，同地图上站点的颜色', () => {
    const state = createState({ ...CITY, peakRate: 0 });
    state.step = 2000;
    const [a, b] = state.stations as [(typeof state.stations)[number], (typeof state.stations)[number]];
    state.orders.push(
      makeOrder({ id: 0, tOrder: 700, merchant: 0, building: 0, status: OrderStatus.Delivered, drone: 0, departed: a.id, tAssign: 700, tPick: 760, tDeliver: 900 }),
      makeOrder({ id: 1, tOrder: 700, merchant: 1, building: 1, status: OrderStatus.Delivered, drone: 4, departed: b.id, tAssign: 700, tPick: 760, tDeliver: 900 }),
    );
    const data = routeReplay(state, { day: 0, peak: 'noon' })!;
    for (const trip of data.trips) expect(trip.color).toBe(stationPaletteIndex(state, trip.station));
    expect(new Set(data.trips.map((trip) => trip.color)).size).toBe(2);
    expect(data.stations.map((row) => row.color)).toEqual(state.stations.map((s) => stationPaletteIndex(state, s.id)));
  });
});

// ---- 真的跑一场：合单的连线要和无人机实际飞过的点一致 ----

describe('真实运行里合单的一趟：连线就是无人机实际取餐和送达的点', () => {
  it('一架无人机载两单，先取先送的顺序由派单决定，连线与无人机停下取餐、送达的位置逐点相同', () => {
    const state = createState({ scenario: 'oldStreet', drones: 1, capacity: 2, peakRate: 0, gateInterval: 0.8, rules: { pool: 'any' } }, customWorld('oldStreet', M, B));
    placeStations(state, [[0, 0]]);
    advance(state, NOON.start + 100);
    const drone = state.drones[0]!;
    const a = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 10 });
    expect(dispatchRound(state).dispatched).toEqual([a.id]);
    for (let i = 0; i < 4000 && drone.state !== DroneState.Fly; i++) advance(state, 1);
    const b = addOrder(state, { merchant: 1, building: 2, portion: 1, prepSteps: 10 });
    expect(dispatchRound(state).dispatched).toEqual([b.id]);
    expect(drone.route.length).toBe(4);

    // 无人机进入取餐或送达状态时的位置，就是它实际停靠的点
    const seen: [number, number][] = [];
    let before = -1;
    for (let i = 0; i < 4000 && !(a.status === OrderStatus.Delivered && b.status === OrderStatus.Delivered); i++) {
      advance(state, 1);
      const now = drone.state;
      if ((now === DroneState.Pick || now === DroneState.Drop) && now !== before) seen.push([drone.x, drone.y]);
      before = now;
    }
    expect(seen).toHaveLength(4);
    expect([a.shared, b.shared]).toEqual([true, true]);

    const data = routeReplay(state, { day: 0, peak: 'noon', orders: 2 })!;
    expect(data.trips).toHaveLength(1);
    const trip = data.trips[0]!;
    expect(path(trip).slice(1).map(([, x, y]) => [x, y])).toEqual(seen);
    expect(trip.points[0]).toMatchObject({ kind: 'station', x: 0, y: 0 });
    expect(trip.orders.slice().sort()).toEqual([a.id, b.id]);
    expect(trip.at).toBe(a.tAssign);
    expect(data.stations).toEqual([{ station: 0, color: 0, landingPad: false, trips: 1, orders: 2 }]);
  });
});

// ---- 经营模式的一局：与小结一致，日结之后订单被移出 ----

describe('经营模式：单数与小结一致，日结之后订单被移出，入口不显示', () => {
  const { state } = playGame('balanced', 42, { days: 5 });
  const campaign = state.campaign!;
  const day = 4;
  const records = campaign.peaks.filter((record) => record.day === day);

  it('最后一天的两场高峰都能回看，各场的订单数、取消数与小结记录一致', () => {
    expect(records.map((record) => record.peak)).toEqual(['noon', 'evening']);
    for (const record of records) {
      expect(routeReplayAvailable(state, record), record.peak).toBe(true);
      const data = routeReplay(state, record)!;
      expect(data.orders, `${record.peak} 订单数`).toBe(record.orders);
      // 小结只算到生成的那一刻，之后才取消的不在记录里
      const cut = summaryStep(record.day, record.peak);
      expect(data.cancelled.filter((cross) => cross.at < cut).length, `${record.peak} 取消数`).toBe(record.cancelled);
      expect(data.trips.length, `${record.peak} 有航线`).toBeGreaterThan(0);
    }
  });

  it('各站的单数加上取消的和没有航线的订单等于这场高峰的订单，准时送达的订单都在航线上', () => {
    for (const record of records) {
      const data = routeReplay(state, record)!;
      const { start, end } = peakWindow(record.day, record.peak);
      const mine = state.orders.filter((o) => (o.tOrder >= start && o.tOrder < end) || (record.peak === 'noon' && o.line === GROUP_MEAL_LINE && [500, 550].includes(o.tOrder - record.day * DAY_STEPS)));
      const flown = data.stations.reduce((sum, row) => sum + row.orders, 0);
      const flownIds = new Set(data.trips.flatMap((trip) => trip.orders));
      expect(flown, `${record.peak} 航线上的单数`).toBe(flownIds.size);
      const mineIds = new Set(mine.map((o) => o.id));
      for (const id of flownIds) expect(mineIds.has(id), `订单 ${id} 属于这场高峰`).toBe(true);
      expect(flownIds.size + data.cancelled.length + mine.filter((o) => o.tCancel < 0 && !flownIds.has(o.id)).length, `${record.peak} 合计`).toBe(record.orders);
      const cut = summaryStep(record.day, record.peak);
      const onTime = mine.filter((o) => o.tDeliver >= 0 && o.tDeliver < cut && o.tDeliver - o.tOrder <= orderPromiseSteps(o)).length;
      expect(onTime, `${record.peak} 准时单数`).toBe(record.onTime);
      for (const o of mine.filter((order) => order.tDeliver >= 0)) expect(flownIds.has(o.id), `订单 ${o.id}`).toBe(true);
      expect(data.stations.map((row) => row.trips).reduce((a, b) => a + b, 0)).toBe(data.trips.length);
    }
  });

  it('每趟都从自己的站出发，点的种类依次是站、店、楼，没有回站那一段，每一趟的订单都派给同一架无人机', () => {
    for (const record of records) {
      const data = routeReplay(state, record)!;
      for (const trip of data.trips) {
        expect(trip.points[0]).toMatchObject({ kind: 'station', x: state.stations[trip.station]!.x, y: state.stations[trip.station]!.y });
        expect(trip.points.slice(1).every((p) => p.kind !== 'station')).toBe(true);
        expect(trip.points[1]!.kind).toBe('shop');
        expect(trip.late).toHaveLength(trip.points.length - 1);
        for (const id of trip.orders) {
          const order = state.orders.find((o) => o.id === id)!;
          expect([order.drone, order.departed]).toEqual([trip.drone, trip.station]);
        }
      }
      const times = data.trips.map((trip) => trip.at);
      expect([...times].sort((a, b) => a - b)).toEqual(times);
    }
  });

  it('前几天的订单已被日结移出：没有回看，配送数据里不列，小结的入口不显示', () => {
    for (const record of campaign.peaks.filter((r) => r.day <= 1)) {
      expect(peakOrderCount(state, record.day, record.peak), `第 ${record.day + 1} 天${record.peak}`).toBeLessThan(record.orders);
      expect(routeReplayAvailable(state, record)).toBe(false);
      expect(routeReplay(state, record)).toBeNull();
    }
    expect(state.orderBase).toBeGreaterThan(0);
    const listed = recentRoutePeaks(state);
    expect(listed.map((entry) => campaign.peaks[entry.index]!.day)).toEqual([day, day]);
    // 新的在前
    expect(listed.map((entry) => entry.index)).toEqual([records.length - 1, records.length - 2].map((i) => campaign.peaks.indexOf(records[i]!)));
  });

  it('同一局保留完整历史时，所有高峰都能回看', () => {
    const full = playGame('balanced', 42, { days: 3, keepHistory: true }).state;
    for (const record of full.campaign!.peaks) {
      expect(routeReplayAvailable(full, record), `第 ${record.day + 1} 天${record.peak}`).toBe(record.orders > 0);
      expect(peakOrderCount(full, record.day, record.peak), `第 ${record.day + 1} 天${record.peak}`).toBe(record.orders);
    }
  });

  it('刚生成小结的这一场能回看，再过两次日结订单被移出之后就不能', () => {
    const play = structuredClone(state);
    // 第 6 天午高峰小结生成之后
    while (play.step < 5 * DAY_STEPS + 1801) step(play);
    const index = play.campaign!.peaks.length - 1;
    const record = play.campaign!.peaks[index]!;
    expect([record.day, record.peak]).toEqual([5, 'noon']);
    expect(routeReplay(play, record)?.orders).toBe(record.orders);
    expect(recentRoutePeaks(play).map((entry) => entry.index)).toContain(index);
    while (play.step < 7 * DAY_STEPS + 1) step(play);
    expect(routeReplayAvailable(play, record)).toBe(false);
    expect(recentRoutePeaks(play).map((entry) => entry.index)).not.toContain(index);
  });

  it('只读：取航线不改状态', () => {
    const before = JSON.stringify(state);
    for (const record of records) routeReplay(state, record);
    recentRoutePeaks(state);
    expect(JSON.stringify(state)).toBe(before);
  });
});

// ---- 时间线 ----

describe('回看的时间线：约 8 秒按派单时刻依次画完', () => {
  const state = manual();
  state.orders.push(
    done({ id: 0, tOrder: 700, merchant: 0, building: 0, tAssign: 700, tPick: 760, tDeliver: 900 }),
    done({ id: 1, tOrder: 800, merchant: 1, building: 3, tAssign: 1000, tPick: 1060, tDeliver: 1150 }),
    makeOrder({ id: 2, tOrder: 1000, merchant: 0, building: 2, status: OrderStatus.Cancelled, tCancel: 3000 }),
  );
  const data = routeReplay(state, { day: 0, peak: 'noon' })!;
  const span = replaySpan(data);

  it('时间线从下单时段开始，到时段结束和最后一趟的派单步里晚的一个为止，最后一趟再用 reveal 步画满', () => {
    expect(span.from).toBe(NOON.start);
    expect(span.to).toBe(NOON.end);
    expect(span.reveal).toBeGreaterThanOrEqual(1);
    expect(span.total).toBe(span.to - span.from + span.reveal);
    // 派单拖到时段之后的趟把时间线往后延，第一趟早于时段的往前延
    const late = { ...data, trips: [{ ...data.trips[0]!, at: NOON.end + 120 }] };
    expect(replaySpan(late).to).toBe(NOON.end + 120);
    const early = { ...data, trips: [{ ...data.trips[0]!, at: NOON.start - 100 }] };
    expect(replaySpan(early).from).toBe(NOON.start - 100);
  });

  it('REPLAY_MS 毫秒走完：开始时在 from，走完时在 from + total，中间匀速，时刻按游戏时钟写', () => {
    expect(REPLAY_MS).toBe(8000);
    expect(replayMoment(span, 0, false)).toEqual({ step: span.from, clock: '11:30', done: false });
    const half = replayMoment(span, REPLAY_MS / 2, false);
    expect(half.step).toBeCloseTo(span.from + span.total / 2, 6);
    expect(half.done).toBe(false);
    const end = replayMoment(span, REPLAY_MS, false);
    expect(end).toMatchObject({ step: span.from + span.total, clock: '14:30', done: true });
    // 过了头也停在终点，负数当作没开始
    expect(replayMoment(span, REPLAY_MS * 3, false).step).toBe(span.from + span.total);
    expect(replayMoment(span, -50, false).step).toBe(span.from);
    let last = -1;
    for (let ms = 0; ms <= REPLAY_MS; ms += 250) {
      const moment = replayMoment(span, ms, false);
      expect(moment.step).toBeGreaterThanOrEqual(last);
      last = moment.step;
    }
  });

  it('系统设置了减少动态效果：一打开就画完，时刻停在终点', () => {
    expect(replayMoment(span, 0, true)).toEqual(replayMoment(span, REPLAY_MS, false));
    expect(replayMoment(span, 0, true).done).toBe(true);
  });

  it('时刻写到这一天的最后一步：派单拖过午夜时不绕回早上', () => {
    const night = { ...span, to: 4000, total: 4000 - span.from + span.reveal };
    expect(replayMoment(night, REPLAY_MS, false).clock).toBe('21:29');
  });

  it('交给渲染器的叠加层：航线的点是世界坐标，每趟的时刻和颜色照搬，小叉的时刻不晚于时间线的终点', () => {
    const overlay = replayOverlay(data, span);
    expect(overlay.reveal).toBe(span.reveal);
    expect(overlay.lines).toEqual(data.trips.map((trip) => ({ color: trip.color, points: trip.points.map(({ x, y }) => ({ x, y })), late: trip.late, at: trip.at })));
    expect(overlay.crosses).toEqual([{ x: 2200, y: 110, at: span.to }]);
    expect(data.cancelled[0]!.at).toBe(3000);
    // 数据里没有额外的字段泄进叠加层
    for (const line of overlay.lines) for (const p of line.points) expect(Object.keys(p).sort()).toEqual(['x', 'y']);
  });
});

describe('回看条上的文字', () => {
  it('标题写第几天哪场高峰，各站一段，站号写汉字，趟数和单数各带单位，色块用站点的颜色', () => {
    const state = createState({ ...CITY, peakRate: 0 });
    state.step = 2000;
    const [a, b] = state.stations as [(typeof state.stations)[number], (typeof state.stations)[number]];
    state.orders.push(
      makeOrder({ id: 0, tOrder: 700, merchant: 0, building: 0, status: OrderStatus.Delivered, drone: 0, departed: a.id, tAssign: 700, tPick: 760, tDeliver: 900 }),
      makeOrder({ id: 1, tOrder: 710, merchant: 1, building: 1, status: OrderStatus.Delivered, drone: 0, departed: a.id, tAssign: 720, tPick: 800, tDeliver: 940 }),
      makeOrder({ id: 2, tOrder: 700, merchant: 2, building: 2, status: OrderStatus.Delivered, drone: 4, departed: b.id, tAssign: 700, tPick: 760, tDeliver: 900 }),
    );
    const view = routeReplayView(routeReplay(state, { day: 0, peak: 'noon' })!);
    expect(view.title).toBe('第 1 天午高峰航线');
    expect(view.stations[0]).toEqual({ text: `一号站${GAP}1 趟${GAP}2 单`, color: BASE_COLORS.steel });
    expect(view.stations[1]).toEqual({ text: `二号站${GAP}1 趟${GAP}1 单`, color: BASE_COLORS.amber });
    const evening = createState({ ...CITY, peakRate: 0 });
    evening.step = 4000;
    evening.orders.push(makeOrder({ id: 0, tOrder: 2300, merchant: 0, building: 0, status: OrderStatus.Delivered, drone: 0, departed: 0, tAssign: 2300, tPick: 2360, tDeliver: 2500 }));
    expect(routeReplayView(routeReplay(evening, { day: 0, peak: 'evening' })!).title).toBe('第 1 天晚高峰航线');
  });

  it('起降点写起降点的名称，站点写站点的名称，同站点小卡的标题：「一号站」和「五号起降点」', () => {
    const state = withMoney(quietState({ orderEndStep: 0 }));
    for (const roof of [1, 2, 3]) must(state, { type: 'buildStation', roof });
    const pad = must(state, { type: 'buildLandingPad', roof: 4 });
    expect(isLandingPad(state, pad)).toBe(true);
    expect(pad).toBe(4);
    state.step = 2000;
    state.orders.push(
      makeOrder({ id: 0, tOrder: 700, merchant: 0, building: 0, status: OrderStatus.Delivered, drone: 0, departed: 0, tAssign: 700, tPick: 760, tDeliver: 900 }),
      makeOrder({ id: 1, tOrder: 710, merchant: 1, building: 1, status: OrderStatus.Delivered, drone: 9, departed: pad, tAssign: 710, tPick: 770, tDeliver: 910 }),
      makeOrder({ id: 2, tOrder: 720, merchant: 2, building: 2, status: OrderStatus.Delivered, drone: 9, departed: pad, tAssign: 940, tPick: 960, tDeliver: 1100 }),
    );
    const data = routeReplay(state, { day: 0, peak: 'noon' })!;
    expect(data.stations.map((row) => [row.station, row.landingPad])).toEqual([[0, false], [1, false], [2, false], [3, false], [4, true]]);
    expect(data.stations.filter((row) => row.landingPad).map((row) => row.station)).toEqual([pad]);
    const view = routeReplayView(data);
    expect(view.stations.map((row) => row.text)).toEqual([
      `一号站${GAP}1 趟${GAP}1 单`, `二号站${GAP}0 趟${GAP}0 单`, `三号站${GAP}0 趟${GAP}0 单`, `四号站${GAP}0 趟${GAP}0 单`, `五号起降点${GAP}2 趟${GAP}2 单`,
    ]);
    expect(view.stations[4]!.text).toBe(fmt(STR.routes.station, { name: fmt(STR.hud.card.padTitle, { station: stationNumeral(pad + 1) }), trips: 2, orders: 2 }));
    expect(view.stations[0]!.text).toBe(fmt(STR.routes.station, { name: fmt(STR.hud.card.title, { station: stationNumeral(1) }), trips: 1, orders: 1 }));
  });

  it('图例：虚线和叉的意思在每座城市里都有，有地面配送的城市（山城）末尾多一句「地面车配送的订单不显示航线。」', () => {
    const orders = [makeOrder({ id: 0, tOrder: 700, merchant: 0, building: 0, status: OrderStatus.Delivered, drone: 0, departed: 0, tAssign: 700, tPick: 760, tDeliver: 900 })];
    const original = createState({ ...CITY, peakRate: 0 });
    original.step = 2000;
    original.orders.push(...orders);
    const plain = routeReplay(original, { day: 0, peak: 'noon' })!;
    expect(plain.groundDelivery).toBe(false);
    expect(routeReplayView(plain).legend).toBe('虚线表示超时。叉表示取消。');
    const mountain = createState({ mode: 'campaign', seed: 2, city: 'mountain' });
    mountain.step = 2000;
    mountain.orders.push(...orders);
    const withCars = routeReplay(mountain, { day: 0, peak: 'noon' })!;
    expect(withCars.groundDelivery).toBe(true);
    expect(routeReplayView(withCars).legend).toBe(`${STR.routes.legend}${STR.routes.legendGround}`);
    expect(STR.routes.legendGround).toBe('地面车配送的订单不显示航线。');
  });

  it('入口和回看条的字：「回看本场航线」「重放」「收起」，都是词表里的写法', () => {
    expect(STR.routes.open).toBe('回看本场航线');
    expect(STR.routes.replay).toBe('重放');
    expect(STR.routes.close).toBe('收起');
    expect(STR.routes.station).toBe(`{name}${GAP}{trips} 趟${GAP}{orders} 单`);
  });
});
