// 调度策略卡背面的示意：每张卡一段几秒钟的循环动画，画一座站（协同策略画两座）、几张订单小票和无人机。
// 这里是脚本的格式和播放时间的算法：脚本写明站、店、收货点、订单和每架无人机的行程，compile 把行程按速度排成时间，
// frameAt 算出某一时刻每样东西在哪里、什么状态，runDemo 按时钟一帧一帧地放。每张卡的脚本在 card-demo-scripts.ts。
// 纯函数，不碰 DOM、画布和定时器，画法在 card-demo-draw.ts，播放在 board-panel.tsx。
// 画面按地图上的东西画（小票、站点、无人机、票杆和雨棚、收货点），位置和时间都是示意，不是模拟的结果。
import type { ColorName } from '../content/palette.ts';
import { STR, fmt } from '../content/strings.zh.ts';

/** 示意画面的逻辑尺寸，画布按它的两倍分辨率画。 */
export const DEMO_WIDTH = 210;
export const DEMO_HEIGHT = 100;

/** 站点屋顶按地图上最小的屋顶（100×80）缩小一半画。无人机停在屋顶右侧的停机位上，起落都从这里算。 */
export const STATION_WIDTH = 50;
export const STATION_HEIGHT = 40;
export const STATION_HOME: DemoPoint = { x: 39, y: 20 };

/** 票杆上相邻两张小票的间距，小票比地图上放大的倍数。 */
export const SLOT_GAP = 20;
export const TICKET_SCALE = 1.25;
/** 无人机比地图上缩小的倍数。 */
export const DRONE_SCALE = 0.8;

/** 收货点屋顶的大小。 */
export const PAD_ROOF_WIDTH = 26;
export const PAD_ROOF_HEIGHT = 22;
/** 店的门面：店顶的高度，雨棚的深度，雨棚上沿到票杆的距离，小票从票杆挂下去占的高度。 */
export const SHOP_ROOF_HEIGHT = 14;
export const AWNING_DEPTH = 7;
export const RAIL_DROP = 13;
export const TICKET_HANG = 27;

/** 小票下面的金额：文字基线在夹子下面多少像素，点阵字的字高，三个字符的金额大约多宽。小票的下沿在夹子下面 26 像素左右。 */
export const AMOUNT_BASELINE = 38;
export const AMOUNT_TEXT_HEIGHT = 9;
export const AMOUNT_TEXT_WIDTH = 20;

/** 小票的计时条一共 10 格。剩余不超过这一格数时画成快超时，用完是已超时。 */
export const BAR_CELLS = 10;
export const URGENT_CELLS = 3.5;

/** 示意里的站点颜色：一号站彩钢蓝，二号站琥珀。 */
export type DemoStationColor = 'steel' | 'amber';

export interface DemoPoint {
  readonly x: number;
  readonly y: number;
}

export interface DemoStation {
  readonly id: string;
  /** 屋顶的左上角。 */
  readonly x: number;
  readonly y: number;
  readonly color: DemoStationColor;
  readonly number: string;
}

export interface DemoDrone {
  readonly id: string;
  /** 停在哪座站。 */
  readonly station: string;
}

/** 一家店：票杆左端的位置，能挂几张小票。雨棚和店顶在票杆上方。 */
export interface DemoShop {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly slots: number;
  /** 相邻两张小票的间距，不给就是 SLOT_GAP。小票下面要写金额时放宽，金额才不会挤在一起。 */
  readonly gap?: number;
}

/** 一个收货点：屋顶上的接收垫，坐标是中心。hue 给片区着色。 */
export interface DemoPad {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly hue?: ColorName;
}

export interface DemoOrder {
  readonly id: string;
  readonly shop: string;
  /** 挂在票杆上第几个位置，从 0 起。 */
  readonly slot: number;
  readonly pad: string;
  /** 小票出现的时刻，秒。 */
  readonly placedAt: number;
  /** 计时条开始的格数，每秒减少 drain 格。 */
  readonly bar: number;
  readonly drain: number;
  /** 小票下面标的序号。 */
  readonly label?: string;
  /** 订单金额，元。标了金额的订单，小票下面写着金额，送到以后收货点上写的也是这个金额。 */
  readonly amount?: number;
  /** 小票边框的颜色：按片区着色时给出，不给就是送它的那座站的颜色。 */
  readonly hue?: ColorName;
  /** 等到这个时刻才开放别的站支援：之前小票边框是蓝黑，周围的圈一点点画满。 */
  readonly holdUntil?: number;
}

export interface DemoStop {
  readonly kind: 'pick' | 'drop';
  readonly order: string;
}

/** 一趟：无人机从站里起飞，依次到各个小票和收货点，最后回站。 */
export interface DemoTrip {
  readonly drone: string;
  readonly start: number;
  readonly stops: readonly DemoStop[];
}

/** 手画的虚线框，圈住一个片区的收货点。 */
export interface DemoRing {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 收货点上标的序号：按取走的先后，或者按行程的先后，或者不标。 */
export type DemoNumbering = 'pick' | 'trip' | 'none';

export interface DemoScript {
  readonly stations: readonly DemoStation[];
  readonly drones: readonly DemoDrone[];
  readonly shops: readonly DemoShop[];
  readonly pads: readonly DemoPad[];
  readonly orders: readonly DemoOrder[];
  readonly trips: readonly DemoTrip[];
  readonly numbering: DemoNumbering;
  /** 无人机的速度，像素每秒。 */
  readonly speed: number;
  /** 航线：keep 一直画到循环结束，fade 每一趟回站以后很快淡掉，趟数多、航线互相压着的示意用它。 */
  readonly trails: 'keep' | 'fade';
  readonly rings?: readonly DemoRing[];
}

// ---- 编译：脚本变成每架无人机的分段和每张订单的时刻 ----

/** 取走小票时在票杆前停留的时间，和在收货点停留的时间，秒。 */
const DWELL_PICK = 0.1;
const DWELL_DROP = 0.07;
/** 转向用的时间，秒。 */
const TURN_SECONDS = 0.09;
/** 所有行程走完以后画面停住的时间，和最后淡出的时间，秒。 */
const HOLD_SECONDS = 0.75;
const FADE_SECONDS = 0.25;
/** 小票出现时放大到位用的时间，秒。 */
const POP_SECONDS = 0.2;
/** fade 方式的航线：一趟回站以后停留的时间，和淡掉用的时间，秒。 */
const TRAIL_LINGER = 0.15;
const TRAIL_FADE = 0.3;

interface Segment {
  readonly t0: number;
  readonly t1: number;
  readonly from: DemoPoint;
  readonly to: DemoPoint;
  /** 这一段上带着几张订单。 */
  readonly loaded: number;
  /** 机头朝向，弧度，0 是朝上。停着的时候保持上一段的朝向，回到站里以后朝上。 */
  readonly heading: number;
  /** 属于第几趟（全部行程按出发先后排，从 1 起）。等着出发的一段是 0。 */
  readonly trip: number;
}

interface DroneTrack {
  readonly drone: DemoDrone;
  readonly station: DemoStation;
  readonly home: DemoPoint;
  readonly segments: readonly Segment[];
  /** 每一趟回到站里的时刻。 */
  readonly tripEnds: ReadonlyMap<number, number>;
}

interface OrderTrack {
  readonly order: DemoOrder;
  readonly drone: string;
  readonly station: DemoStation;
  readonly pickedAt: number;
  readonly droppedAt: number;
  readonly trip: number;
  /** 取走的先后，从 1 起。 */
  readonly ordinal: number;
  /** 送到时已经超时。 */
  readonly late: boolean;
}

export interface DemoTimeline {
  /** 一个循环的长度，秒。 */
  readonly seconds: number;
  /** 最后一张订单送到、无人机回站的时刻。 */
  readonly settledAt: number;
  readonly drones: readonly DroneTrack[];
  readonly orders: ReadonlyMap<string, OrderTrack>;
}

function distance(a: DemoPoint, b: DemoPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function need<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`card demo: missing ${what}`);
  return value;
}

/** 票杆上相邻两张小票的间距。 */
function slotGap(shop: DemoShop): number {
  return shop.gap ?? SLOT_GAP;
}

/** 小票挂在票杆上的位置：夹子的中心。 */
export function slotPoint(shop: DemoShop, slot: number): DemoPoint {
  const gap = slotGap(shop);
  return { x: shop.x + 4 + gap / 2 + slot * gap, y: shop.y };
}

/** 无人机在票杆前取小票时停在哪里：小票的中间。 */
export function pickPoint(shop: DemoShop, slot: number): DemoPoint {
  const clip = slotPoint(shop, slot);
  return { x: clip.x, y: clip.y + 12 };
}

export function railEnd(shop: DemoShop): number {
  return shop.x + shop.slots * slotGap(shop) + 8;
}

export function homeOf(station: DemoStation): DemoPoint {
  return { x: station.x + STATION_HOME.x, y: station.y + STATION_HOME.y };
}

/** 金额的写法，取词表里的「¥{amount}」，小票下面和收货点上都用它。 */
export function amountText(amount: number): string {
  return fmt(STR.common.money, { amount });
}

/** 一样东西在画面里占的矩形。 */
export interface DemoBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export function stationBox(station: DemoStation): DemoBox {
  return { left: station.x, top: station.y, right: station.x + STATION_WIDTH, bottom: station.y + STATION_HEIGHT };
}

/** 店的门面连同挂着的小票：从店顶到小票的下沿，从票杆左端到右端。 */
export function shopBox(shop: DemoShop): DemoBox {
  return { left: shop.x, top: shop.y - RAIL_DROP - SHOP_ROOF_HEIGHT, right: railEnd(shop), bottom: shop.y + TICKET_HANG };
}

/** 票杆上第 slot 张小票下面的金额占的矩形：比字多留出描边的一圈。 */
export function amountBox(shop: DemoShop, slot: number): DemoBox {
  const clip = slotPoint(shop, slot);
  return {
    left: clip.x - AMOUNT_TEXT_WIDTH / 2 - 1.5,
    top: clip.y + AMOUNT_BASELINE - AMOUNT_TEXT_HEIGHT - 1.5,
    right: clip.x + AMOUNT_TEXT_WIDTH / 2 + 1.5,
    bottom: clip.y + AMOUNT_BASELINE + 1.5,
  };
}

export function padBox(pad: DemoPad): DemoBox {
  return { left: pad.x - PAD_ROOF_WIDTH / 2, top: pad.y - PAD_ROOF_HEIGHT / 2, right: pad.x + PAD_ROOF_WIDTH / 2, bottom: pad.y + PAD_ROOF_HEIGHT / 2 };
}

export function boxesOverlap(a: DemoBox, b: DemoBox): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

function barAt(order: DemoOrder, t: number): number {
  return Math.max(0, Math.min(BAR_CELLS, order.bar - order.drain * Math.max(0, t - order.placedAt)));
}

const timelines = new WeakMap<DemoScript, DemoTimeline>();

/** 把脚本里的行程按速度排成时间。同一个脚本只算一次。 */
export function compile(script: DemoScript): DemoTimeline {
  const cached = timelines.get(script);
  if (cached !== undefined) return cached;
  const stations = new Map(script.stations.map((s) => [s.id, s] as const));
  const shops = new Map(script.shops.map((s) => [s.id, s] as const));
  const pads = new Map(script.pads.map((p) => [p.id, p] as const));
  const orders = new Map(script.orders.map((o) => [o.id, o] as const));
  const tracks: DroneTrack[] = [];
  const picked = new Map<string, { drone: string; at: number; trip: number }>();
  const dropped = new Map<string, number>();

  const tripOrder = [...script.trips].sort((a, b) => a.start - b.start);
  const tripIndex = new Map(tripOrder.map((trip, i) => [trip, i + 1] as const));

  for (const drone of script.drones) {
    const station = need(stations.get(drone.station), `station ${drone.station}`);
    const home = homeOf(station);
    const mine = script.trips.filter((trip) => trip.drone === drone.id).sort((a, b) => a.start - b.start);
    const segments: Segment[] = [];
    const tripEnds = new Map<number, number>();
    let heading = 0;
    let t = 0;
    let at = home;
    let current = 0;
    const carried = new Set<string>();
    /** 加一段飞行，飞到 to，到了以后先做 arrive，停 dwell 秒，再做 leave。 */
    const go = (to: DemoPoint, dwell: number, arrive?: () => void, leave?: () => void): void => {
      const d = distance(at, to);
      if (d > 0.01) {
        heading = Math.atan2(to.y - at.y, to.x - at.x) + Math.PI / 2;
        segments.push({ t0: t, t1: t + d / script.speed, from: at, to, loaded: carried.size, heading, trip: current });
        t += d / script.speed;
      }
      at = to;
      arrive?.();
      if (dwell > 0) {
        segments.push({ t0: t, t1: t + dwell, from: to, to, loaded: carried.size, heading, trip: current });
        t += dwell;
      }
      leave?.();
    };
    for (const trip of mine) {
      if (trip.start > t) {
        segments.push({ t0: t, t1: trip.start, from: at, to: at, loaded: 0, heading: 0, trip: 0 });
        t = trip.start;
      }
      const index = need(tripIndex.get(trip), 'trip index');
      current = index;
      for (const stop of trip.stops) {
        const order = need(orders.get(stop.order), `order ${stop.order}`);
        if (stop.kind === 'pick') {
          const shop = need(shops.get(order.shop), `shop ${order.shop}`);
          go(pickPoint(shop, order.slot), DWELL_PICK, undefined, () => {
            carried.add(order.id);
            picked.set(order.id, { drone: drone.id, at: t, trip: index });
          });
        } else {
          const pad = need(pads.get(order.pad), `pad ${order.pad}`);
          go({ x: pad.x, y: pad.y }, DWELL_DROP, () => {
            carried.delete(order.id);
            dropped.set(order.id, t);
          });
        }
      }
      go(home, 0);
      tripEnds.set(index, t);
      // 回到站里以后机头转回朝上
      segments.push({ t0: t, t1: t + TURN_SECONDS, from: home, to: home, loaded: 0, heading: 0, trip: index });
      t += TURN_SECONDS;
      heading = 0;
      current = 0;
    }
    tracks.push({ drone, station, home, segments, tripEnds });
  }

  const settledAt = Math.max(0, ...tracks.flatMap((track) => track.segments.map((s) => s.t1)), ...script.orders.map((o) => o.placedAt + POP_SECONDS));
  const byPick = [...picked.entries()].sort((a, b) => a[1].at - b[1].at || a[0].localeCompare(b[0]));
  const ordinals = new Map(byPick.map(([id], i) => [id, i + 1] as const));
  const trackOf = new Map(tracks.map((track) => [track.drone.id, track] as const));
  const orderTracks = new Map<string, OrderTrack>();
  for (const order of script.orders) {
    const taken = picked.get(order.id);
    const dropAt = dropped.get(order.id);
    if (taken === undefined || dropAt === undefined) throw new Error(`card demo: order ${order.id} is never delivered`);
    const track = need(trackOf.get(taken.drone), `drone ${taken.drone}`);
    orderTracks.set(order.id, {
      order,
      drone: taken.drone,
      station: track.station,
      pickedAt: taken.at,
      droppedAt: dropAt,
      trip: taken.trip,
      ordinal: need(ordinals.get(order.id), 'ordinal'),
      late: barAt(order, dropAt) <= 0,
    });
  }
  const timeline: DemoTimeline = { seconds: settledAt + HOLD_SECONDS, settledAt, drones: tracks, orders: orderTracks };
  timelines.set(script, timeline);
  return timeline;
}

// ---- 某一时刻的画面 ----

export type TicketState = 'ok' | 'urgent' | 'late';

export interface FrameDrone {
  readonly id: string;
  readonly color: DemoStationColor;
  readonly x: number;
  readonly y: number;
  /** 机头朝向，弧度，0 是朝上。 */
  readonly heading: number;
  /** 带着几张订单，0 表示空机。 */
  readonly cargo: number;
  /** 离开了停机的位置：画影子和纸白衬边。 */
  readonly flying: boolean;
}

export interface FrameTicket {
  readonly id: string;
  /** 夹子的位置。 */
  readonly x: number;
  readonly y: number;
  readonly tilt: number;
  /** 出现时从小放大到 1，略有回弹。 */
  readonly scale: number;
  readonly state: TicketState;
  /** 计时条的格数。 */
  readonly bar: number;
  /** 边框的颜色：站点的颜色名，片区的颜色名，或者还没定下由谁送时的蓝黑。 */
  readonly edge: ColorName;
  readonly label: string | null;
  /** 订单金额，元，画在小票下面。没标金额为 null。 */
  readonly amount: number | null;
  /** 等待支援的圈画了多少，0 到 1。没有圈为 null。 */
  readonly wait: number | null;
}

export interface FrameMark {
  readonly x: number;
  readonly y: number;
  readonly late: boolean;
  readonly number: string | null;
  /** 订单金额，元：送到以后收货点上写的是它，不画对勾，超时送到的描红边。没标金额为 null。 */
  readonly amount: number | null;
}

export interface FrameTrail {
  readonly from: DemoPoint;
  readonly to: DemoPoint;
  readonly loaded: boolean;
  readonly color: DemoStationColor;
  /** 不透明度，0 到 1。 */
  readonly alpha: number;
}

export interface FramePad {
  readonly id: string;
  /** 有无人机正带着送给它的订单飞来。 */
  readonly active: boolean;
}

export interface DemoFrame {
  readonly t: number;
  /** 航线和送达的记号随循环快结束时淡出，1 是完全显示。 */
  readonly fade: number;
  readonly drones: readonly FrameDrone[];
  readonly tickets: readonly FrameTicket[];
  readonly marks: readonly FrameMark[];
  readonly trails: readonly FrameTrail[];
  readonly pads: readonly FramePad[];
}

/** 票杆上小票的左右倾斜，度。 */
const TILT: readonly number[] = [-3.5, 2.5, -1.5, 3.5, -2.5, 1.5];

function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

/** 起步和停下时稍微缓一点，中间匀速。 */
function ease(k: number): number {
  const s = Math.max(0, Math.min(1, k));
  return 0.5 * s + 0.5 * (s * s * (3 - 2 * s));
}

/** 两个朝向之间走最短的转法。 */
function turn(from: number, to: number, k: number): number {
  let d = to - from;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return from + d * Math.max(0, Math.min(1, k));
}

/** 小票出现时的放大：略微冲过头再回到 1。 */
function pop(k: number): number {
  if (k <= 0) return 0;
  if (k >= 1) return 1;
  const c = 1.9;
  return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2;
}

function droneAt(track: DroneTrack, t: number): { x: number; y: number; heading: number; flying: boolean; cargo: number } {
  const { segments, home } = track;
  let previous = 0;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i] as Segment;
    if (t < s.t0) break;
    if (t >= s.t1) {
      previous = s.heading;
      continue;
    }
    const moving = distance(s.from, s.to) > 0.01;
    const k = ease((t - s.t0) / (s.t1 - s.t0));
    const heading = turn(previous, s.heading, (t - s.t0) / TURN_SECONDS);
    const x = moving ? lerp(s.from.x, s.to.x, k) : s.from.x;
    const y = moving ? lerp(s.from.y, s.to.y, k) : s.from.y;
    const atHome = distance({ x, y }, home) < 0.5 && s.loaded === 0;
    return { x, y, heading, flying: !atHome, cargo: s.loaded };
  }
  return { x: home.x, y: home.y, heading: 0, flying: false, cargo: 0 };
}

/** 某一时刻（0 到循环长度，超出的部分按循环取余）的画面。 */
export function frameAt(script: DemoScript, time: number): DemoFrame {
  const line = compile(script);
  const t = ((time % line.seconds) + line.seconds) % line.seconds;
  const fadeStart = line.seconds - FADE_SECONDS;
  const fade = t <= fadeStart ? 1 : Math.max(0, (line.seconds - t) / FADE_SECONDS);
  const shops = new Map(script.shops.map((s) => [s.id, s] as const));
  const pads = new Map(script.pads.map((p) => [p.id, p] as const));

  const drones: FrameDrone[] = line.drones.map((track) => {
    const at = droneAt(track, t);
    return { id: track.drone.id, color: track.station.color, x: at.x, y: at.y, heading: at.heading, cargo: at.cargo, flying: at.flying };
  });

  const slotCount = new Map<string, number>();
  const tickets: FrameTicket[] = [];
  const marks: FrameMark[] = [];
  const active = new Set<string>();
  for (const order of script.orders) {
    const track = need(line.orders.get(order.id), `order ${order.id}`);
    const shop = need(shops.get(order.shop), `shop ${order.shop}`);
    const pad = need(pads.get(order.pad), `pad ${order.pad}`);
    slotCount.set(order.shop, (slotCount.get(order.shop) ?? 0) + 1);
    if (t >= track.pickedAt && t < track.droppedAt) active.add(order.pad);
    if (t >= track.droppedAt) {
      const number = script.numbering === 'pick' ? String(track.ordinal) : script.numbering === 'trip' ? String(track.trip) : null;
      marks.push({ x: pad.x, y: pad.y, late: track.late, number, amount: order.amount ?? null });
    }
    if (t < order.placedAt || t >= track.pickedAt) continue;
    const bar = barAt(order, t);
    const state: TicketState = bar <= 0 ? 'late' : bar <= URGENT_CELLS ? 'urgent' : 'ok';
    const holding = order.holdUntil !== undefined && t < order.holdUntil;
    const clip = slotPoint(shop, order.slot);
    tickets.push({
      id: order.id,
      x: clip.x,
      y: clip.y,
      tilt: TILT[order.slot % TILT.length] as number,
      scale: pop((t - order.placedAt) / POP_SECONDS),
      state,
      bar,
      edge: holding ? 'ink' : (order.hue ?? track.station.color),
      label: order.label ?? null,
      amount: order.amount ?? null,
      wait: order.holdUntil === undefined || !holding ? null : Math.max(0, Math.min(1, (t - order.placedAt) / (order.holdUntil - order.placedAt))),
    });
  }

  const trails: FrameTrail[] = [];
  for (const track of line.drones) {
    for (const s of track.segments) {
      if (distance(s.from, s.to) <= 0.01 || t <= s.t0) continue;
      const k = t >= s.t1 ? 1 : ease((t - s.t0) / (s.t1 - s.t0));
      const end = track.tripEnds.get(s.trip);
      const alpha = script.trails === 'keep' || end === undefined ? 1 : 1 - Math.max(0, Math.min(1, (t - end - TRAIL_LINGER) / TRAIL_FADE));
      if (alpha <= 0) continue;
      trails.push({ from: s.from, to: { x: lerp(s.from.x, s.to.x, k), y: lerp(s.from.y, s.to.y, k) }, loaded: s.loaded > 0, color: track.station.color, alpha });
    }
  }

  return {
    t,
    fade,
    drones,
    tickets,
    marks,
    trails,
    pads: script.pads.map((p) => ({ id: p.id, active: active.has(p.id) })),
  };
}

// ---- 播放 ----

/** 系统设置了减少动态效果时匹配的媒体查询。 */
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** 一个循环的长度，秒。 */
export function demoSeconds(script: DemoScript): number {
  return compile(script).seconds;
}

/** 最后一帧的时刻：所有订单都送到了，无人机停在站里，航线和记号还没开始淡出。 */
export function finalTime(script: DemoScript): number {
  return compile(script).seconds - FADE_SECONDS;
}

export interface Playback {
  /** 现在画哪一时刻。 */
  readonly t: number;
  /** 要不要接着往下播：减少动态效果时只画最后一帧，不再动。 */
  readonly animating: boolean;
}

/** 播放了 elapsed 秒时该画哪一帧。减少动态效果时永远是最后一帧。 */
export function playbackAt(script: DemoScript, elapsed: number, reduced: boolean): Playback {
  if (reduced) return { t: finalTime(script), animating: false };
  const seconds = demoSeconds(script);
  return { t: ((elapsed % seconds) + seconds) % seconds, animating: true };
}

/** 翻面的状态：同一时间只有一张卡在背面。再点已经翻着的那张就翻回去，点另一张就换成那一张。 */
export function toggleShown(current: string | null, key: string): string | null {
  return current === key ? null : key;
}

/** 帧循环用的时钟，由调用者给：请求下一帧，取消。时间戳的单位是毫秒。 */
export interface DemoClock {
  readonly schedule: (callback: (now: number) => void) => number;
  readonly cancel: (handle: number) => void;
}

export interface DemoRun {
  /** 停止播放：取消已经请求的下一帧，之后不再画。 */
  readonly stop: () => void;
  /** 按现在的时刻重画一遍，字体载入完以后用。 */
  readonly redraw: () => void;
}

/**
 * 开始播放一段示意：先画第一帧，之后每一帧用 draw 画出来。start 是开始播放时的时间戳。
 * 减少动态效果时只画最后一帧，不请求任何帧。
 */
export function runDemo(script: DemoScript, reduced: boolean, draw: (frame: DemoFrame) => void, clock: DemoClock, start: number): DemoRun {
  let stopped = false;
  let handle: number | null = null;
  let elapsed = 0;
  const paint = (): void => draw(frameAt(script, playbackAt(script, elapsed, reduced).t));
  const tick = (now: number): void => {
    handle = null;
    if (stopped) return;
    elapsed = (now - start) / 1000;
    paint();
    handle = clock.schedule(tick);
  };
  paint();
  if (!reduced) handle = clock.schedule(tick);
  return {
    stop: () => {
      stopped = true;
      if (handle !== null) clock.cancel(handle);
      handle = null;
    },
    redraw: () => {
      if (!stopped) paint();
    },
  };
}
