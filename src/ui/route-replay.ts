// 航线回放的数据：从状态里取出一场高峰的各趟航线，排成回看的时间线，和回放条上写的文字。
// 核心里不另记航迹，这里只读状态里的订单：每张订单有派单的步、用哪架无人机、从哪座站起飞，取餐、送达和取消的步。
// 同一架无人机的订单按派单步和取送的时刻连成一趟（合单的一趟依次连起各店各楼），回站那一段不画。
// 订单的范围与高峰小结相同，也就是在这场高峰的下单时段内下的单，加上归入午高峰小结的两批团餐。
// 经营模式每天日结后会把旧订单移出状态，这场高峰的订单取不全时（单数和小结记录的来单数对不上）没有回看。
// 纯函数，不改状态，不碰 DOM 和 Pixi，不读系统时钟，时间由调用者传进来。
import { BASE_COLORS, MAP_STATION_COLOR_NAMES } from '../content/palette.ts';
import { STR, fmt, peakName, stationNumeral } from '../content/strings.zh.ts';
import { DAY_STEPS, GROUP_MEAL_LINE, OPERATING_WEEK_MEAL_FIRST_TICK, OPERATING_WEEK_MEAL_SECOND_TICK, StopKind, isLandingPad, orderPromiseSteps, peakWindow } from '../core/index.ts';
import type { Order, PeakName, PeakRecord, SimState } from '../core/index.ts';
import { stationPaletteIndex } from '../render/scene.ts';
import { clockText } from './schedule.ts';

/** 回看从头画到尾用多久，毫秒。 */
export const REPLAY_MS = 8000;

/** 配送数据里列出最近几场高峰。 */
export const REPLAY_RECENT = 4;

/** 一趟航线的第一张订单到最后一张订单画满所用的时间占整条时间线的比例。 */
const REVEAL_SHARE = 0.07;

/** 航线上的一个点：起飞的站，取餐的店，送达的楼。坐标是世界坐标。 */
export interface ReplayPoint {
  readonly kind: 'station' | 'shop' | 'building';
  readonly x: number;
  readonly y: number;
  /** 这个点是为哪张订单停的，站为 null。 */
  readonly order: number | null;
}

/** 一趟：一架无人机从一座站起飞，依次取餐、送达，回站那一段不画。 */
export interface ReplayTrip {
  /** 起飞站的编号，核心里从 0 起。 */
  readonly station: number;
  readonly drone: number;
  /** 画出这一趟的时刻：这一趟里本场订单最早的派单步。 */
  readonly at: number;
  /** 站点的颜色序号，同地图上的站点和航线。 */
  readonly color: number;
  /** 这一趟送的本场订单，按取餐的先后。 */
  readonly orders: readonly number[];
  /** 站，店，楼，依次。取送的先后取自实际的取餐和送达时刻，还在路上的订单按无人机路线上的先后排在最后。 */
  readonly points: readonly ReplayPoint[];
  /** points[i] 到 points[i + 1] 这一段是否超时：这一段到达的是楼，并且这张订单超时送达或者已经超过承诺时间还没送到。 */
  readonly late: readonly boolean[];
}

/** 取消的订单：楼上画一个小叉。 */
export interface ReplayCancel {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  /** 取消的步。 */
  readonly at: number;
}

/** 一座站在这场高峰里飞了几趟，送了几单。landingPad 为真时这一座是起降点，回放条上写「{站号}号起降点」。 */
export interface ReplayStation {
  readonly station: number;
  readonly color: number;
  readonly landingPad: boolean;
  readonly trips: number;
  readonly orders: number;
}

export interface RouteReplay {
  readonly day: number;
  readonly peak: PeakName;
  /** 这场高峰的下单时段，游戏步 [start, end)。 */
  readonly start: number;
  readonly end: number;
  /** 这场高峰的订单，包括取消的、没有派出的和已经送达的，与小结里的接单数同一口径。 */
  readonly orders: number;
  /** 按画出的时刻排，同一时刻按站、无人机排。 */
  readonly trips: readonly ReplayTrip[];
  readonly cancelled: readonly ReplayCancel[];
  /** 各站的趟数和单数，按站的编号排。没有退回的站都列出，退回的站飞过才列。 */
  readonly stations: readonly ReplayStation[];
  /** 这座城市有地面配送（山城的谷地环路）。配送车送的订单没有航线，回放条的图例里写明。 */
  readonly groundDelivery: boolean;
}

/** 要回看哪一场高峰。orders 是小结记录里的接单数，给了就核对：取到的订单数对不上说明订单已被移出，没有回看。 */
export interface ReplayTarget {
  readonly day: number;
  readonly peak: PeakName;
  readonly orders?: number;
}

/** 订单是否算在这场高峰里：与高峰小结同一口径，在下单时段内下的单，加上归入午高峰小结的两批团餐。 */
function inPeak(order: Order, day: number, peak: PeakName, start: number, end: number): boolean {
  if (order.tOrder >= start && order.tOrder < end) return true;
  if (peak !== 'noon' || order.line !== GROUP_MEAL_LINE) return false;
  const tick = order.tOrder - day * DAY_STEPS;
  return tick === OPERATING_WEEK_MEAL_FIRST_TICK || tick === OPERATING_WEEK_MEAL_SECOND_TICK;
}

/** 状态里这场高峰的订单数。订单被移出之后比小结记录里的少。 */
export function peakOrderCount(state: SimState, day: number, peak: PeakName): number {
  const { start, end } = peakWindow(day, peak);
  let count = 0;
  for (const order of state.orders) if (inPeak(order, day, peak, start, end)) count += 1;
  return count;
}

/** 这场高峰的订单还都在状态里，并且至少有一张：可以回看。 */
export function routeReplayAvailable(state: SimState, record: Pick<PeakRecord, 'day' | 'peak' | 'orders'>): boolean {
  return record.orders > 0 && peakOrderCount(state, record.day, record.peak) === record.orders;
}

/** 超时：送达用时超过承诺时间，还没送到的按现在算。 */
function isLate(order: Order, now: number): boolean {
  return (order.tDeliver >= 0 ? order.tDeliver : now) - order.tOrder > orderPromiseSteps(order);
}

/** 一趟里的一个停靠：取餐或送达。已经发生的 at 是发生的步，还在无人机路线上的 at 是 -1。 */
interface Stop {
  readonly kind: 'pick' | 'drop';
  readonly order: Order;
  readonly at: number;
}

/**
 * 同一架无人机的订单按派单步排好，连成一趟。下一张订单的派单步不晚于这一趟里已有订单的送达步，
 * 或者早于已有订单的取消步，就是插进了同一条路线：派单在一步里先退单、再派单、最后才是无人机送达，
 * 所以派单步等于送达步仍在同一趟，等于取消步已经是新的一趟。还在路上的订单一直算这一趟没结束。
 */
function sorties(orders: readonly Order[]): Order[][] {
  const sorted = [...orders].sort((a, b) => a.tAssign - b.tAssign || a.id - b.id);
  const out: Order[][] = [];
  let group: Order[] = [];
  let delivered = -1;
  let cancelled = -1;
  for (const order of sorted) {
    if (group.length > 0 && !(order.tAssign <= delivered || order.tAssign < cancelled)) {
      out.push(group);
      group = [];
      delivered = -1;
      cancelled = -1;
    }
    group.push(order);
    if (order.tDeliver >= 0) delivered = Math.max(delivered, order.tDeliver);
    else if (order.tCancel >= 0) cancelled = Math.max(cancelled, order.tCancel);
    else delivered = Number.POSITIVE_INFINITY;
  }
  if (group.length > 0) out.push(group);
  return out;
}

/**
 * 一趟的停靠顺序：已经发生的按时刻排，同一步里先送达后取餐（送达之后在同一点接着取餐就是这样），
 * 还没发生的按无人机现在的路线排在后面，路线里找不到的（不会出现）按订单编号补在最后，取餐在送达之前。
 */
function orderedStops(state: SimState, drone: number, orders: readonly Order[]): Stop[] {
  const done: Stop[] = [];
  const open = new Map<string, Stop>();
  for (const order of orders) {
    if (order.tPick >= 0) done.push({ kind: 'pick', order, at: order.tPick });
    else open.set(`pick:${order.id}`, { kind: 'pick', order, at: -1 });
    if (order.tDeliver >= 0) done.push({ kind: 'drop', order, at: order.tDeliver });
    else open.set(`drop:${order.id}`, { kind: 'drop', order, at: -1 });
  }
  done.sort((a, b) => a.at - b.at || (a.kind === b.kind ? 0 : a.kind === 'drop' ? -1 : 1) || a.order.id - b.order.id);
  const planned: Stop[] = [];
  for (const stop of state.drones[drone]?.route ?? []) {
    const key = `${stop.kind === StopKind.Pickup ? 'pick' : 'drop'}:${stop.order}`;
    const found = open.get(key);
    if (found === undefined) continue;
    planned.push(found);
    open.delete(key);
  }
  const rest = [...open.values()].sort((a, b) => a.order.id - b.order.id || (a.kind === b.kind ? 0 : a.kind === 'pick' ? -1 : 1));
  return [...done, ...planned, ...rest];
}

/**
 * 一趟的折线：起飞的站，再依次是各张订单的店和楼。别的高峰的订单和取消的订单不画，一趟里一张本场订单也没有就没有这一趟。
 * 还没送到的订单按无人机现在的路线画出要去的店和楼。
 */
function buildTrip(state: SimState, drone: number, group: readonly Order[], mine: ReadonlySet<number>): ReplayTrip | null {
  const drawn = group.filter((order) => mine.has(order.id) && order.tCancel < 0);
  const first = drawn[0];
  if (first === undefined) return null;
  const station = state.stations[first.departed];
  if (station === undefined) return null;
  const points: ReplayPoint[] = [{ kind: 'station', x: station.x, y: station.y, order: null }];
  const late: boolean[] = [];
  const stops = orderedStops(state, drone, drawn);
  for (const stop of stops) {
    const place = stop.kind === 'pick' ? state.world.merchants[stop.order.merchant] : state.world.buildings[stop.order.building];
    if (place === undefined) continue;
    const last = points[points.length - 1] as ReplayPoint;
    // 同一点上的相邻两次停靠（同一家店取两单，同一栋楼送两单）没有线段可画
    if (last.x === place.x && last.y === place.y) continue;
    points.push({ kind: stop.kind === 'pick' ? 'shop' : 'building', x: place.x, y: place.y, order: stop.order.id });
    late.push(stop.kind === 'drop' && isLate(stop.order, state.step));
  }
  if (points.length < 2) return null;
  return {
    station: station.id,
    drone,
    at: Math.min(...drawn.map((order) => order.tAssign)),
    color: stationPaletteIndex(state, station.id),
    orders: stops.flatMap((stop) => (stop.kind === 'pick' ? [stop.order.id] : [])),
    points,
    late,
  };
}

/**
 * 取出一场高峰的各趟航线、取消的订单和各站的趟数单数。没有这场高峰的订单，
 * 或者给了 target.orders 而状态里取到的订单数对不上（订单已经被日结移出），返回 null。
 * 取消的订单没有航线，只在楼上留小叉，派出之后取消的也一样。地面配送车送的订单不画。
 */
export function routeReplay(state: SimState, target: ReplayTarget): RouteReplay | null {
  const { day, peak } = target;
  const { start, end } = peakWindow(day, peak);
  const mine = new Set<number>();
  for (const order of state.orders) if (inPeak(order, day, peak, start, end)) mine.add(order.id);
  if (mine.size === 0 || (target.orders !== undefined && target.orders !== mine.size)) return null;

  const byDrone = new Map<number, Order[]>();
  const cancelled: ReplayCancel[] = [];
  for (const order of state.orders) {
    if (mine.has(order.id) && order.tCancel >= 0) {
      const building = state.world.buildings[order.building];
      if (building !== undefined) cancelled.push({ order: order.id, x: building.x, y: building.y, at: order.tCancel });
    }
    if (order.drone < 0 || order.tAssign < 0 || order.vehicle !== undefined) continue;
    const list = byDrone.get(order.drone);
    if (list === undefined) byDrone.set(order.drone, [order]);
    else list.push(order);
  }
  cancelled.sort((a, b) => a.at - b.at || a.order - b.order);

  const trips: ReplayTrip[] = [];
  for (const [drone, orders] of byDrone) {
    if (!orders.some((order) => mine.has(order.id))) continue;
    for (const group of sorties(orders)) {
      const trip = buildTrip(state, drone, group, mine);
      if (trip !== null) trips.push(trip);
    }
  }
  trips.sort((a, b) => a.at - b.at || a.station - b.station || a.drone - b.drone);

  const count = new Map<number, { trips: number; orders: number }>();
  for (const station of state.stations) if (!station.removed) count.set(station.id, { trips: 0, orders: 0 });
  for (const trip of trips) {
    const row = count.get(trip.station) ?? { trips: 0, orders: 0 };
    row.trips += 1;
    row.orders += trip.orders.length;
    count.set(trip.station, row);
  }
  const stations: ReplayStation[] = [...count.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([station, row]) => ({ station, color: stationPaletteIndex(state, station), landingPad: isLandingPad(state, station), trips: row.trips, orders: row.orders }));
  return { day, peak, start, end, orders: mine.size, trips, cancelled, stations, groundDelivery: state.ground !== undefined };
}

// ---- 配送数据里列出的最近几场高峰 ----

export interface RoutePeakEntry {
  /** 这一场高峰在 campaign.peaks 里的位置。 */
  readonly index: number;
  readonly label: string;
}

/** 最近几场高峰里还能回看的，新的在前。订单已被日结移出的不列。 */
export function recentRoutePeaks(state: SimState, limit = REPLAY_RECENT): RoutePeakEntry[] {
  const peaks = state.campaign?.peaks ?? [];
  const out: RoutePeakEntry[] = [];
  for (let i = peaks.length - 1; i >= Math.max(0, peaks.length - limit); i--) {
    const record = peaks[i] as PeakRecord;
    if (!routeReplayAvailable(state, record)) continue;
    out.push({ index: i, label: fmt(STR.routes.recentRow, { day: record.day + 1, peak: peakName(record.peak), orders: record.orders }) });
  }
  return out;
}

// ---- 时间线 ----

/** 回看的时间线：从 from 到 to 是各趟航线开始画的时刻，最后一趟还要 reveal 步才画满。游戏步。 */
export interface ReplaySpan {
  readonly from: number;
  readonly to: number;
  readonly reveal: number;
  /** 整条时间线的长度，等于 to - from 加 reveal。 */
  readonly total: number;
}

/**
 * 时间线从高峰的下单时段开始到结束，航线或小叉的时刻落在时段外就往外延，所以第一趟总有地方画。
 * 小叉的时刻取到 to 为止：取消可以发生在时段结束很久以后，不为它拉长时间线。
 */
export function replaySpan(data: RouteReplay): ReplaySpan {
  let from = data.start;
  let to = data.end;
  for (const trip of data.trips) {
    from = Math.min(from, trip.at);
    to = Math.max(to, trip.at);
  }
  for (const cancel of data.cancelled) from = Math.min(from, cancel.at);
  const reveal = Math.max(1, Math.round((to - from) * REVEAL_SHARE));
  return { from, to, reveal, total: to - from + reveal };
}

/** 回看某一刻的样子：画到的游戏步，角上写的游戏时刻，是否已经画完。 */
export interface ReplayMoment {
  readonly step: number;
  readonly clock: string;
  readonly done: boolean;
}

/**
 * 开始之后过了 elapsedMs 毫秒时回看画到哪里：REPLAY_MS 里匀速走完整条时间线。
 * 系统设置了减少动态效果时（reducedMotion）一打开就画完。
 */
export function replayMoment(span: ReplaySpan, elapsedMs: number, reducedMotion: boolean): ReplayMoment {
  const progress = reducedMotion ? 1 : Math.min(1, Math.max(0, elapsedMs / REPLAY_MS));
  const step = span.from + progress * span.total;
  // 时钟只写到这一天的最后一步：派单拖到第二天时，时刻不绕回早上
  const lastOfDay = (Math.floor(span.from / DAY_STEPS) + 1) * DAY_STEPS - 1;
  return { step, clock: clockText(Math.min(Math.floor(step), span.to, lastOfDay)), done: progress >= 1 };
}

/** 交给地图渲染器的叠加层：航线的点是世界坐标，小叉的时刻不晚于时间线的 to。形状与渲染模块的 RouteOverlay 一致。 */
export interface ReplayOverlay {
  readonly lines: readonly { readonly color: number; readonly points: readonly { readonly x: number; readonly y: number }[]; readonly late: readonly boolean[]; readonly at: number }[];
  readonly crosses: readonly { readonly x: number; readonly y: number; readonly at: number }[];
  readonly reveal: number;
}

export function replayOverlay(data: RouteReplay, span: ReplaySpan = replaySpan(data)): ReplayOverlay {
  return {
    lines: data.trips.map((trip) => ({ color: trip.color, points: trip.points.map(({ x, y }) => ({ x, y })), late: trip.late, at: trip.at })),
    crosses: data.cancelled.map((cancel) => ({ x: cancel.x, y: cancel.y, at: Math.min(cancel.at, span.to) })),
    reveal: span.reveal,
  };
}

// ---- 回放条上的文字 ----

export interface RouteStationView {
  readonly text: string;
  /** 站点的颜色，#RRGGBB，回放条上站名前的色块用它。 */
  readonly color: string;
}

export interface RouteReplayView {
  readonly title: string;
  readonly stations: readonly RouteStationView[];
  /** 回放条末尾的图例：虚线和叉的意思，有地面配送的城市再写一句配送车送的订单不画。 */
  readonly legend: string;
}

/** 站的叫法，同站点小卡的标题：站点是「二号站」，起降点是「二号起降点」。站号是核心里的编号加一，写成汉字。 */
function stationName(row: ReplayStation): string {
  return fmt(row.landingPad ? STR.hud.card.padTitle : STR.hud.card.title, { station: stationNumeral(row.station + 1) });
}

/** 回放条上的标题和各站的趟数、单数。 */
export function routeReplayView(data: RouteReplay): RouteReplayView {
  return {
    title: fmt(STR.routes.title, { day: data.day + 1, peak: peakName(data.peak) }),
    stations: data.stations.map((row) => ({
      text: fmt(STR.routes.station, { name: stationName(row), trips: row.trips, orders: row.orders }),
      color: BASE_COLORS[MAP_STATION_COLOR_NAMES[row.color] ?? 'pad'],
    })),
    legend: data.groundDelivery ? `${STR.routes.legend}${STR.routes.legendGround}` : STR.routes.legend,
  };
}
