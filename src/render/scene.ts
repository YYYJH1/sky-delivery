// 把核心的状态换成画面要画的东西：等待中的订单怎么挂在票杆上，停机位怎么分，等降落的飞机怎么盘旋，航线的尾迹，
// 送达和退单的记号。全是纯函数和小的记录器，不碰 Pixi 和 DOM，不读系统时钟，输出只由状态和参数决定，所以测试可以直接调用。
// 画面（map-renderer.ts）每帧调用这里，拿到数据再摆精灵。
import { PAD_COLOR_INDEX } from '../content/palette.ts';
import { DAY_STEPS, FESTIVAL_MARKET, DISTRICT_ACTIVITIES, DISTRICT_EAST_STATION, DroneState, EXTENSION_TRAITS, GROUP_MEAL_LINE, OrderStatus, PROMISE_STEPS, StopKind, VehicleState, activeDistrictActivity, activeDistrictActivityCrew, activeWeekSupport, bayCap, bayUnits, businessSchedule, dayOf, districtActivityRecords, districtActivityWaves, districtShown, extensionRoof, graduationSplit, isLandingPad, isOriginalCity, isUnlocked, mapForCity, orderById, orderPromiseSteps, stationBayCap } from '../core/index.ts';
import type { DistrictActivity, DistrictActivityDistrict, DistrictActivityRecord, Drone, Order, SimState, Station } from '../core/index.ts';
import type { City, ShopFront, StationRoof } from './city-types.ts';
import { AWNING_MAX, RAIL_LENGTH } from './city.ts';
import { modeOf } from './districts.ts';
import type { DistrictMode } from './districts.ts';
import { overlapArea, overlaps } from './geometry.ts';
import type { Rect, Vec } from './geometry.ts';
import { GATE_MAX_LEVEL, bayPositions } from './layout.ts';

// ---- 订单小票 ----
/** 剩不到 8 秒（下单满 22 秒）起变成急红。 */
export const URGENT_AGE_STEPS = PROMISE_STEPS - 80;
export const TICKET_BAR_CELLS = 10;
/** 一家店的票杆上最多挂几张，挂不下的写「+n」。 */
export const MAX_TICKETS_PER_RAIL = 5;

export type TicketState = 'ok' | 'urgent' | 'late';

/** 下单后经过的步数对应的小票状态：不到 22 秒正常，22 到 30 秒（含）快超时，超过 30 秒已超时。 */
export function ticketState(ageSteps: number, promiseSteps = PROMISE_STEPS): TicketState {
  if (ageSteps > promiseSteps) return 'late';
  if (redSteps(ageSteps, promiseSteps) >= 0) return 'urgent';
  return 'ok';
}

/** 小票变红之后过了多少步，还没变红时是负数。 */
export function redSteps(ageSteps: number, promiseSteps = PROMISE_STEPS): number {
  return ageSteps - (promiseSteps - (PROMISE_STEPS - URGENT_AGE_STEPS));
}

/** 计时条的格数：离 30 秒承诺还剩多少，0 到 10。剩下的时间不为零就至少一格。 */
export function ticketBar(ageSteps: number, promiseSteps = PROMISE_STEPS): number {
  const left = 1 - ageSteps / promiseSteps;
  if (left <= 0) return 0;
  return Math.max(1, Math.min(TICKET_BAR_CELLS, Math.ceil(left * TICKET_BAR_CELLS)));
}

export interface WaitingTicket {
  readonly order: number;
  readonly age: number;
  readonly state: TicketState;
  readonly bar: number;
  /** 变红之后过了多少步，还没变红时是负数。 */
  readonly redFor: number;
  readonly businessLine?: number;
}

export interface ShopTickets {
  readonly shop: number;
  /** 挂在票杆上的，下单早的在左。 */
  readonly shown: readonly WaitingTicket[];
  /** 挂不下的张数。 */
  readonly overflow: number;
  /** 这家店离得最近的站，小票的边框用它的颜色。 */
  readonly nearestStation: number;
}

/** 离 (x, y) 最近的、还在使用的站。没有站时返回 -1。距离相同取编号小的。 */
export function nearestStationOf(state: SimState, x: number, y: number): number {
  let best = -1;
  let bestD = Infinity;
  for (const s of state.stations) {
    if (s.removed) continue;
    const d = (s.x - x) * (s.x - x) + (s.y - y) * (s.y - y);
    if (d < bestD) {
      bestD = d;
      best = s.id;
    }
  }
  return best;
}

/**
 * 等待中的订单：还没被取走的（等派单的和已派出还没取到的），按店分组，下单早的在前。
 * from 是从订单列表的哪一项开始找：订单按下单顺序排，下单太久的都已经有了结果，调用者给一个下限就不必每帧扫全部。
 */
export function waitingTickets(state: SimState, nowSteps: number, from = 0): ShopTickets[] {
  const groups = new Map<number, WaitingTicket[]>();
  for (let i = from; i < state.orders.length; i++) {
    const o = state.orders[i] as Order;
    if (o.status !== OrderStatus.Pending && o.status !== OrderStatus.Assigned) continue;
    const age = Math.max(0, nowSteps - o.tOrder);
    const promise = orderPromiseSteps(o);
    const list = groups.get(o.merchant) ?? [];
    list.push({
      order: o.id,
      age,
      state: ticketState(age, promise),
      bar: ticketBar(age, promise),
      redFor: redSteps(age, promise),
      ...(o.line >= 0 ? { businessLine: o.line } : {}),
    });
    groups.set(o.merchant, list);
  }
  const out: ShopTickets[] = [];
  for (const [shop, list] of groups) {
    list.sort((a, b) => b.age - a.age || a.order - b.order);
    const m = state.world.merchants[shop];
    out.push({
      shop,
      shown: list.slice(0, MAX_TICKETS_PER_RAIL),
      overflow: Math.max(0, list.length - MAX_TICKETS_PER_RAIL),
      nearestStation: m === undefined ? -1 : nearestStationOf(state, m.x, m.y),
    });
  }
  out.sort((a, b) => a.shop - b.shop);
  return out;
}

/** 订单列表里下单时间不早于 minStep 的第一项的下标。订单按下单时间排，二分查找。 */
export function firstOrderSince(state: SimState, minStep: number): number {
  let lo = 0;
  let hi = state.orders.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (((state.orders[mid] as Order).tOrder) < minStep) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ---- 票杆上小票的位置 ----
/** 前几张小票之间的左右倾斜，度。 */
export const TICKET_TILT: readonly number[] = [-3.5, 2.5, -1.5, 3.5, -2.5, 1.5];

export interface TicketSlot {
  /** 沿街边的位置和朝街里的位置（门面局部坐标）。 */
  readonly u: number;
  readonly v: number;
  /** 倾斜，度。 */
  readonly tilt: number;
}

/**
 * 一张票杆上 n 张小票挂在哪：以票杆中心为中心，两张时间隔大一点。
 * unit 是小票的放大倍数（镜头缩放比 1 小时小票要放大才看得清），小票之间的间隔跟着放大。
 */
export function ticketSlots(front: ShopFront, n: number, unit = 1): TicketSlot[] {
  const uc = front.awningStart + front.awningWidth / 2;
  const step = (n === 2 ? 16 : 13) * unit;
  const out: TicketSlot[] = [];
  for (let i = 0; i < n; i++) out.push({ u: uc + (i - (n - 1) / 2) * step, v: 14.2, tilt: TICKET_TILT[i % TICKET_TILT.length] as number });
  return out;
}

/** 票杆的两端，门面局部坐标里沿街边的位置。unit 同 ticketSlots：小票放大，票杆也跟着加长，挂得下。 */
export function railEnds(front: ShopFront, unit = 1): [number, number] {
  const uc = front.awningStart + front.awningWidth / 2;
  const half = (RAIL_LENGTH / 2) * unit;
  return [uc - half, uc + half];
}

/** 一张小票的中心在门面局部坐标里离夹子多远（沿 +v 方向），点选小票用它。小票画出来的大小是 15 乘 18，加下沿的锯齿。 */
export const TICKET_CENTER_DROP = 10.5;

/** 票杆上一张小票的位置：画板坐标里小票的中心，点选和悬停用。 */
export interface TicketPoint {
  readonly order: number;
  readonly x: number;
  readonly y: number;
}

/** 一张挂在票杆上的小票画在哪里：全是世界坐标，画面和点选都用它，画出来的就是点得中的。 */
export interface TicketPlacement {
  readonly ticket: WaitingTicket;
  /** 夹子的位置，小票从这里挂下去。 */
  readonly clip: Vec;
  /** 小票的中心。 */
  readonly center: Vec;
  /** 派单名次的圈画在小票下面这里。 */
  readonly rank: Vec;
  /** 左右倾斜，度。 */
  readonly tilt: number;
}

/** 一家店票杆上挂着的这几张小票，各自挂在哪里。unit 是小票的放大倍数。 */
export function placeTickets(front: ShopFront, shown: readonly WaitingTicket[], unit = 1): TicketPlacement[] {
  const slots = ticketSlots(front, shown.length, unit);
  return shown.map((ticket, i) => {
    const slot = slots[i] as TicketSlot;
    return {
      ticket,
      clip: frontPoint(front, slot.u, slot.v),
      center: frontPoint(front, slot.u, slot.v + TICKET_CENTER_DROP * unit),
      rank: frontPoint(front, slot.u, slot.v + 29 * unit),
      tilt: slot.tilt,
    };
  });
}

/**
 * 一家店的门面和小票占着的深度：从街边起，雨棚 7，票杆在 13，小票挂下去约 36，再留一点。unit 是小票的放大倍数，
 * 小票放大之后挂得更深，深度也跟着长。
 */
export function frontDepth(unit = 1): number {
  return 46 + 26 * (unit - 1);
}

/** 一家店的门面和小票占着的地方：票杆两端各多算 6，深度见 frontDepth，世界坐标里的外接框。 */
export function frontZone(front: ShopFront, unit = 1): Rect {
  const [r0, r1] = railEnds(front, unit);
  const depth = frontDepth(unit);
  const corners = [frontPoint(front, r0 - 6, 0), frontPoint(front, r1 + 6, 0), frontPoint(front, r0 - 6, depth), frontPoint(front, r1 + 6, depth)];
  const x0 = Math.min(...corners.map((p) => p.x));
  const y0 = Math.min(...corners.map((p) => p.y));
  return { x: x0, y: y0, w: Math.max(...corners.map((p) => p.x)) - x0, h: Math.max(...corners.map((p) => p.y)) - y0 };
}

/** 门面局部坐标 (u, v) 换成世界坐标：局部 +u 沿街边，+v 朝街里，整体转 front.angle 度。 */
export function frontPoint(front: ShopFront, u: number, v: number): Vec {
  const a = (front.angle * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: front.origin.x + u * c - v * s, y: front.origin.y + u * s + v * c };
}

/** 打包员优先站在店门外，门口拥挤时站到票杆两侧。 */
export function mealPackerSpots(front: ShopFront, ticketUnit: number, personScale: number): Vec[] {
  const [left, right] = railEnds(front, ticketUnit);
  const sideClearance = 8 * ticketUnit + 12 * personScale;
  return [
    frontPoint(front, front.awningStart + front.awningWidth / 2, -13 * personScale),
    frontPoint(front, right + sideClearance, 8),
    frontPoint(front, left - sideClearance, 8),
  ];
}

export { AWNING_MAX };

// ---- 停机位 ----
/** 停机位排成一行一行：每行两个，奇数个时最后一行只有一个。每项是这一行里的停机位序号。 */
export type SlotRows = readonly (readonly number[])[];

/**
 * 按各段的停机位个数排行。站点的屋顶和扩建的屋顶各是一段，每段自己两个一行，一行不跨段。
 * 货运无人机占两个停机位，要整整一行。
 */
export function slotRows(sections: readonly number[]): SlotRows {
  const rows: number[][] = [];
  let offset = 0;
  for (const n of sections) {
    for (let i = 0; i + 1 < n; i += 2) rows.push([offset + i, offset + i + 1]);
    if (n % 2 === 1) rows.push([offset + n - 1]);
    offset += n;
  }
  return rows;
}

/** 一架占着停机位的飞机：编号和占几个停机位。 */
export interface SlotOccupant {
  readonly id: number;
  readonly units: number;
}

/**
 * 一座站里占着停机位的飞机各落在哪个位置：返回 飞机编号 到 第一个位置的表。before 是上一次的结果，位置还能用的不动。
 * 普通无人机占一个位置，进来时取最小的空位。货运无人机占一整行（第一个位置和它后面相邻的一个），进来时取第一整行空着的，
 * 没有整行空着时，从只停着一架普通无人机的一行里把它挪到别处的空位，腾出这一行。放不下的不给位置，画在站点中心。
 * 没有货运无人机时，结果与每架占一个位置的排法完全相同。
 */
export function assignSlots(occupants: readonly SlotOccupant[], before: ReadonlyMap<number, number>, bays: number, rows: SlotRows): Map<number, number> {
  const now = new Map<number, number>();
  const used = new Set<number>();
  const cargo = occupants.filter((o) => o.units >= 2);
  const normal = occupants.filter((o) => o.units < 2);
  const pairs = rows.filter((row) => row.length === 2);
  const isPair = (first: number): boolean => pairs.some((row) => row[0] === first);
  for (const o of cargo) {
    const first = before.get(o.id);
    if (first === undefined || !isPair(first) || used.has(first) || used.has(first + 1)) continue;
    now.set(o.id, first);
    used.add(first);
    used.add(first + 1);
  }
  for (const o of normal) {
    const slot = before.get(o.id);
    if (slot !== undefined && slot < bays && !used.has(slot)) {
      now.set(o.id, slot);
      used.add(slot);
    }
  }
  const normalIds = new Set(normal.map((o) => o.id));
  for (const o of cargo) {
    if (now.has(o.id)) continue;
    let row = pairs.find((candidate) => !used.has(candidate[0] as number) && !used.has(candidate[1] as number));
    if (row === undefined) {
      for (const candidate of pairs) {
        const taken = candidate.filter((slot) => used.has(slot));
        const owner = taken.length === 1 ? [...now].find(([id, slot]) => slot === taken[0] && normalIds.has(id)) : undefined;
        if (owner === undefined) continue;
        let free = 0;
        while (free < bays && (used.has(free) || candidate.includes(free))) free++;
        if (free >= bays) continue;
        now.set(owner[0], free);
        used.delete(taken[0] as number);
        used.add(free);
        row = candidate;
        break;
      }
    }
    if (row === undefined) continue;
    now.set(o.id, row[0] as number);
    used.add(row[0] as number);
    used.add(row[1] as number);
  }
  for (const o of normal) {
    if (now.has(o.id)) continue;
    let slot = 0;
    while (used.has(slot)) slot++;
    now.set(o.id, slot);
    used.add(slot);
  }
  return now;
}

/**
 * 每座站里每架占着停机位的飞机落在第几个位置。占着停机位的是停着、等起飞、起飞中、降落中的飞机（状态里 station 是这座站）。
 * 飞机进来时取空位，出去时让出来，别的飞机的位置不动。排法见 assignSlots。
 */
export class SlotTracker {
  private readonly taken = new Map<number, Map<number, number>>();

  reset(): void {
    this.taken.clear();
  }

  /**
   * 按当前状态更新，返回 飞机编号 到 位置的表（只含占着停机位的飞机，货运无人机给的是占着的两个位置里的第一个）。
   * sectionsOf 给出这座站每段屋顶的停机位个数，缺省整座站是一段。
   */
  update(state: SimState, sectionsOf?: (station: Station) => readonly number[]): Map<number, number> {
    const result = new Map<number, number>();
    for (const station of state.stations) {
      if (station.removed) {
        this.taken.delete(station.id);
        continue;
      }
      const before = this.taken.get(station.id) ?? new Map<number, number>();
      const occupants = state.drones.filter((d) => !d.removed && d.station === station.id && occupiesBay(d)).map((d) => ({ id: d.id, units: bayUnits(d) }));
      const now = assignSlots(occupants, before, station.bays, slotRows(sectionsOf?.(station) ?? [station.bays]));
      this.taken.set(station.id, now);
      for (const [id, slot] of now) result.set(id, slot);
    }
    return result;
  }
}

/** 占着停机位的状态：停着、等起飞、起飞中、降落中。 */
export function occupiesBay(d: Pick<Drone, 'state'>): boolean {
  return d.state === DroneState.Dock || d.state === DroneState.TakeoffQueue || d.state === DroneState.Takeoff || d.state === DroneState.Land;
}

/** 停机位在屋顶里的位置（世界坐标）。roof 是屋顶的左上角，limit 是屋顶最多放几个停机位，含义见 bayPositions。 */
export function slotWorldPositions(roofX: number, roofY: number, roofW: number, roofH: number, bays: number, limit = bays): Vec[] {
  return bayPositions(roofW, roofH, bays, limit).map((p) => ({ x: roofX + p.x, y: roofY + p.y }));
}

// ---- 等降落的飞机 ----
export const HOLD_OMEGA = 1.2; // 绕站转圈的角速度，弧度每秒
/** 起降口空着时，飞机回到站点上空的下一步就降落，等了不满这么多步的还画在站点上，不转圈，圈才不会一闪一闪。 */
export const HOLD_GRACE_STEPS = 5;
export const HOLD_RAMP_STEPS = 4;

/** 在上空等了 ageSteps 步的飞机展开到圆周上的程度：0 还在站点中心，1 已经在圆周上。 */
export function holdEase(ageSteps: number): number {
  return Math.min(1, Math.max(0, (ageSteps - HOLD_GRACE_STEPS) / HOLD_RAMP_STEPS));
}

export interface HoldSlot {
  readonly index: number;
  readonly count: number;
}

/** 在站点上空盘旋的飞机（已经过了宽限的），按站分组，先到的排前面。返回 飞机编号 到 它在圈上的序号。 */
export function holdingSlots(state: SimState, nowSteps: number): { slots: Map<number, HoldSlot>; counts: Map<number, number> } {
  const groups = new Map<number, number[]>();
  for (const d of state.drones) {
    if (d.removed || d.state !== DroneState.LandQueue || holdEase(nowSteps - d.queuedAt) <= 0) continue;
    const list = groups.get(d.station) ?? [];
    list.push(d.id);
    groups.set(d.station, list);
  }
  const slots = new Map<number, HoldSlot>();
  const counts = new Map<number, number>();
  for (const [station, ids] of groups) {
    ids.sort((a, b) => (state.drones[a] as Drone).queuedAt - (state.drones[b] as Drone).queuedAt || a - b);
    ids.forEach((id, index) => slots.set(id, { index, count: ids.length }));
    counts.set(station, ids.length);
  }
  return { slots, counts };
}

/** 圈上第 index 架（共 count 架）在 seconds 时刻的位置，相对圆心。顺时针转，第一架从正上方起。 */
export function orbitOffset(radius: number, index: number, count: number, seconds: number): Vec {
  const angle = -Math.PI / 2 + HOLD_OMEGA * seconds + (2 * Math.PI * index) / Math.max(1, count);
  return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
}

// ---- 等起飞的飞机和起降口 ----
/**
 * 已接单、等待起降口放行的飞机：在起降口的队列里等起飞，或者已经接了单、还没排进队列（停在停机位上，路线不空）。
 * 它们的图和停着不动的飞机一样，停机位与起降口之间画一条短线，站点旁写架数，靠这两样和路线为空、停着不动的飞机分开。
 */
export function awaitsTakeoff(d: Pick<Drone, 'state' | 'route' | 'removed'>): boolean {
  if (d.removed) return false;
  return d.state === DroneState.TakeoffQueue || (d.state === DroneState.Dock && d.route.length > 0);
}

/**
 * 等起飞的飞机在队列里等了不满这么多步的不画短线，也不计进站点旁的架数。起降口空着时，派单的那一步就放行，
 * 等了一两步的飞机一闪就起飞了，短线和字会一闪一闪。等降落的宽限（HOLD_GRACE_STEPS）也是 5 步。
 */
export const TAKEOFF_GRACE_STEPS = 5;

/**
 * 等起飞的飞机要不要画出来：awaitsTakeoff，并且已经等了至少 TAKEOFF_GRACE_STEPS 步。
 * 飞机进起降口队列的那一步记在 queuedAt（assignToDockedDrone 里，状态变成 TakeoffQueue 的同一步），
 * 画面时刻 nowSteps 减 queuedAt 就是已经等了多久，渲染不需要核心另记字段。
 * 路线不空、停在停机位上没进队列的飞机，核心不会产生这种状态，它的 queuedAt 是上一次排队的步，早就过了宽限。
 */
export function showsTakeoffWait(d: Pick<Drone, 'state' | 'route' | 'removed' | 'queuedAt'>, nowSteps: number): boolean {
  return awaitsTakeoff(d) && nowSteps - d.queuedAt >= TAKEOFF_GRACE_STEPS;
}

/** 各座站里画出来的等待起飞的飞机数（过了宽限的），按站编号，没有的站不在表里。 */
export function takeoffCounts(state: SimState, nowSteps: number): Map<number, number> {
  const counts = new Map<number, number>();
  for (const d of state.drones) {
    if (d.station < 0 || !showsTakeoffWait(d, nowSteps)) continue;
    counts.set(d.station, (counts.get(d.station) ?? 0) + 1);
  }
  return counts;
}

/**
 * 数据员站在哪座站的屋顶上：数据员到岗之后，编号最小的、没有退回的站。还没到岗、没有站、不是经营模式时为 null。
 * 沙盒模式没有数据员，也没有解锁这回事（isUnlocked 一律为真），所以要先排除。
 */
export function clerkStation(state: SimState): number | null {
  if (state.campaign === null || !isUnlocked(state, 'dataClerk')) return null;
  const station = state.stations.find((s) => !s.removed);
  return station === undefined ? null : station.id;
}

/** 机务员优先站在第二座仍营业的站点，只剩一座时回到该站。 */
export function mechanicStation(state: SimState): number | null {
  if (!state.equipment.mechanicHired) return null;
  const live = state.stations.filter((s) => !s.removed);
  return (live[1] ?? live[0])?.id ?? null;
}

/** 采购员优先在第三个仍营业的普通站点，站点退回后移到余下编号最高的站点。 */
export function procurementStation(state: SimState): number | null {
  if (state.campaign === null || !state.procurement.hired) return null;
  const live = state.stations.filter((station) => !station.removed && !isLandingPad(state, station.id));
  return (live[2] ?? live[live.length - 1])?.id ?? null;
}

export function specialistStation(state: SimState): number | null {
  if (state.campaign?.business.expansion?.specialistHired !== true) return null;
  const live = state.stations.filter((station) => !station.removed && !isLandingPad(state, station.id));
  return (live[3] ?? live[live.length - 1])?.id ?? null;
}

/**
 * 东站两班车的站前留机在两班之间断开二十步，放回日常派单。这一小段里站务员仍留在东站，不走回去再走回来。
 * 只管人画在哪里，留机的飞机怎么派由核心定。不在这一小段里，或者留机已经办完时为 null。
 */
function eastGapStation(state: SimState): number | null {
  const activity = eastTrainActivity(state)?.activity;
  const crew = activity?.crew;
  if (activity == null || crew == null || crew.train !== undefined || activity.mode !== 'trainStaged' || activity.result !== null) return null;
  const [first, second] = districtActivityWaves(activity);
  if (first === undefined || second === undefined) return null;
  const { crewLead, crewTail } = DISTRICT_ACTIVITIES[DISTRICT_EAST_STATION];
  const tick = state.step % DAY_STEPS;
  if (tick <= first.tick + crewTail || tick >= second.tick - crewLead || state.stations[crew.station]?.removed !== false) return null;
  return crew.drones.some((id) => state.drones[id]?.removed === false && state.drones[id]?.home === crew.station) ? crew.station : null;
}

/** 支援期间站务员在出机站，平时在写字楼区最早建成且仍营业的普通站。 */
export function stationAttendantStation(state: SimState): number | null {
  const campaign = state.campaign;
  if (campaign === null || !isOriginalCity(state.config.city) || campaign.districts[1]?.open !== true) return null;
  const crew = activeDistrictActivityCrew(state);
  if (crew !== null) return crew.station;
  const gap = eastGapStation(state);
  if (gap !== null) return gap;
  const support = activeWeekSupport(state);
  if (support !== null) return support.station;
  const roofs = mapForCity(state.config.city).roofs;
  const station = state.stations.find(({ id, removed }) => {
    const progress = campaign.stations[id];
    return !removed && progress !== undefined && progress.kind !== 'landingPad' && roofs[progress.roof]?.district === 1;
  });
  return station?.id ?? null;
}

/** 打包员这一刻为什么站在这家店：片区活动，南岸赶集，还是团餐。 */
export type MealPackerSource = 'activity' | 'fair' | 'meal';

/** 何晴留在店里的那场活动：片区、做法、日子、活动的店和已经发出的订单编号。 */
export type PackerActivity = Pick<DistrictActivity, 'district' | 'mode' | 'day' | 'shops' | 'orderIds'>;

/**
 * 今天已由何晴办完的早市、会议午餐或毕业季分批。当天没有别的出餐安排时，何晴办完之后仍留在活动的店里，状态一行写成绩。
 * campaign.districtActivity 里是今天的活动就取它。玩家在活动结算之后马上预约了明天的活动，槽里已经换成明天的预约时，
 * 改取活动记录里今天的那一条：活动的店取记录各批里出现的店，第一家就是她站的那一家，和槽里的 shops[0] 是同一家。
 * 这时订单编号是空的，成绩只能读记录。今天的活动没有叫何晴，还没有结算，
 * 或者槽里换了预约又没有记录（旧存档）时为 null。
 */
export function settledPackerActivity(state: SimState): PackerActivity | null {
  const day = dayOf(state.step);
  const activity = state.campaign?.districtActivity;
  if (activity !== undefined && activity.day === day) return activity.result !== null && (activity.district < 2 || graduationSplit(activity.mode)) ? activity : null;
  const record = activityRecordOn(state, day);
  if (record === null || (record.district >= 2 && !graduationSplit(record.mode))) return null;
  const shops = [...new Set(record.batches.map(({ shop }) => shop))];
  return shops.length === 0 ? null : { district: record.district, mode: record.mode, day, shops, orderIds: [] };
}

/**
 * 打包员站在哪家店，以及为什么站在那里。试单和已签约团餐都使用今天日程里的实际出餐店，
 * 片区活动和赶集出餐期间改站在活动店，活动办完之后当天没有别的出餐安排时仍留在活动店，
 * 办完之后预约了明天的活动也一样。没有出餐、店没有开张时为 null。
 */
export function mealPackerPost(state: SimState): { readonly shop: number; readonly source: MealPackerSource } | null {
  const activity = activeDistrictActivity(state);
  const fair = state.campaign?.southMarketFair;
  const activityShop = activity !== null && (activity.district < 2 || graduationSplit(activity.mode)) ? activity.shops[0] : undefined;
  const fairShop = fair?.day === dayOf(state.step) && fair.result === null && fair.orderIds.length > 0
    ? fair.weekend?.mode === 'festival' && fair.orderIds.length > FESTIVAL_MARKET.waveSize ? FESTIVAL_MARKET.returnShop : fair.shop
    : undefined;
  let shop: number | null | undefined = activityShop;
  let source: MealPackerSource = 'activity';
  if (shop == null) {
    shop = fairShop;
    source = 'fair';
  }
  if (shop == null) {
    shop = businessSchedule(state, GROUP_MEAL_LINE)?.shop;
    source = 'meal';
  }
  if (shop == null) {
    shop = settledPackerActivity(state)?.shops[0];
    source = 'activity';
  }
  return shop != null && state.campaign?.shopOpen[shop] === true ? { shop, source } : null;
}

/** 试单和已签约团餐都使用今天日程里的实际出餐店。 */
export function mealPackerShop(state: SimState): number | null {
  return mealPackerPost(state)?.shop ?? null;
}

/**
 * 第 day 天结算的片区活动在活动记录里的那一条，没有时为 null。给出 district 时只看这个片区的活动。
 * 活动结算之后玩家可以马上预约明天的活动，新预约会换掉 campaign.districtActivity 里今天的这一场，今天的结果就只剩这一条。
 */
export function activityRecordOn(state: SimState, day: number, district?: DistrictActivityDistrict): DistrictActivityRecord | null {
  return districtActivityRecords(state).find((record) => record.day === day && (district === undefined || record.district === district)) ?? null;
}

/** 今天的东站列车接驳：东站联系人、他的状态一行、点他打开的纸条和活动纸条最上面的反馈句都按它。 */
export interface EastTrainDay extends Pick<DistrictActivity, 'district' | 'mode'> {
  /** 两班车都已结算。 */
  readonly settled: boolean;
  /** campaign.districtActivity 里今天的预约。槽里已经换成明天的预约时为 null。 */
  readonly activity: DistrictActivity | null;
  /** 活动结算时写下的记录。还没有结算，或者存档里没有这一条（旧存档）时为 null。 */
  readonly record: DistrictActivityRecord | null;
}

/**
 * 今天有列车接驳：东站联系人从早上起站在站前交接点，到当天结束。水乡没有东站。
 * 预约的活动当天留在 campaign.districtActivity 里，结算之后也还在。玩家结算之后马上预约了明天的活动时，
 * 这个槽换成了明天的预约，今天这一场改取活动记录里的那一条。两处都没有时为 null。
 */
export function eastTrainActivity(state: SimState): EastTrainDay | null {
  if (!isOriginalCity(state.config.city)) return null;
  const day = dayOf(state.step);
  const activity = state.campaign?.districtActivity;
  if (activity !== undefined && activity.day === day) {
    if (activity.district !== DISTRICT_EAST_STATION) return null;
    const settled = activity.result !== null;
    return { district: activity.district, mode: activity.mode, settled, activity, record: settled ? activityRecordOn(state, day, DISTRICT_EAST_STATION) : null };
  }
  const record = activityRecordOn(state, day, DISTRICT_EAST_STATION);
  return record === null ? null : { district: record.district, mode: record.mode, settled: true, activity: null, record };
}

/** 联系人的交接点在站台南边再往南多远，世界单位：站台的南边和站前街区之间有一条窄带，人站在这条带的下沿。 */
export const CONTACT_DROP = 13;
/** 交接点被占着时向两侧找空位，每次挪这么远，最多挪几次。 */
const CONTACT_STEP = 28;
const CONTACT_TRIES = 6;
/** 按最大的放大倍数算人物占的地方，再多留一点：人物原大是 11 乘 16，镜头缩小时最大放大两倍。 */
const CONTACT_BOX = { w: 2 * 11 + 4, h: 2 * 16 + 4 } as const;

/** 街占着的矩形，世界坐标。 */
function streetRect(street: City['streets'][number]): Rect {
  const half = street.w / 2;
  return street.orient === 'v'
    ? { x: street.c - half, y: street.a, w: street.w, h: street.b - street.a }
    : { x: street.a, y: street.c - half, w: street.b - street.a, h: street.w };
}

/**
 * 东站联系人站的地方（世界坐标）：站台南边的中点再往南 CONTACT_DROP，站前广场上。
 * 那里被楼、屋顶或街占着时（地图改了之后），向东西两侧找最近的空位。城市里没有站台时为 null。
 */
export function eastContactSpot(city: City): Vec | null {
  const terminal = city.landmarks?.find(({ kind }) => kind === 'railTerminal');
  if (terminal === undefined) return null;
  const { rect } = terminal;
  const baseX = rect.x + rect.w / 2;
  const y = rect.y + rect.h + CONTACT_DROP;
  const blocked = [...city.buildings.map((b) => b.rect), ...city.streets.map(streetRect)];
  for (let k = 0; k <= 2 * CONTACT_TRIES; k++) {
    const x = baseX + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * CONTACT_STEP;
    const box: Rect = { x: x - CONTACT_BOX.w / 2, y: y - CONTACT_BOX.h / 2, w: CONTACT_BOX.w, h: CONTACT_BOX.h };
    if (x < rect.x || x > rect.x + rect.w) continue;
    if (!blocked.some((other) => overlaps(box, other))) return { x, y };
  }
  return { x: baseX, y };
}

// ---- 地图人物的状态和点选 ----
/** 地图上可以点选的人物，数据员之外都有状态一行。 */
export type StaffId = 'stationAttendant' | 'mealPacker' | 'eastContact' | 'coordinator' | 'mechanic' | 'procurement' | 'clerk';

/** 人物这一帧画成什么样：只画人，人头上加小圆点，人加名牌（有事时再加状态一行）。 */
export type StaffMark = 'bare' | 'dot' | 'tag';

/**
 * 远近的显示规则：全城总览时只画人，有事的人头上加一个小圆点。查看本区，或者人物被点开时，画名牌和状态。
 * hasLine 是这个人物现在有没有状态一行，没有事的人物（或者没有状态的数据员之类）总览时没有圆点。
 */
export function staffMark(overview: boolean, opened: boolean, hasLine: boolean): StaffMark {
  if (!overview || opened) return 'tag';
  return hasLine ? 'dot' : 'bare';
}

/** 界面每帧交给渲染器的人物信息。 */
export interface StaffFrame {
  /** 现在是全城总览。 */
  readonly overview: boolean;
  /** 被点开的人物，总览时也画它的名牌和状态。 */
  readonly opened: StaffId | null;
  /** 有状态一行的人物和这一行的字，没有事的人物不在里面。 */
  readonly lines: Readonly<Partial<Record<StaffId, string>>>;
}

/** 上一帧画出来的、可以点选的人物：画板坐标里的中心和大小，以及画成了什么样。 */
export interface StaffPoint {
  readonly id: StaffId;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly mark: StaffMark;
  readonly line: string | null;
}

/** 一座站起降口的等级，1 到 GATE_MAX_LEVEL。经营模式取 campaign.stations 里这座站的 gateLevel，沙盒模式没有升级，一律按一级。 */
export function gateLevelOf(state: SimState, station: number): number {
  const level = state.campaign?.stations[station]?.gateLevel;
  if (level === undefined || !Number.isFinite(level)) return 1;
  return Math.min(GATE_MAX_LEVEL, Math.max(1, Math.round(level)));
}

/**
 * 起降口的环这一刻转了一圈里的多少：每放行一架飞机（起飞和降落都算）转一整圈，转一圈的时长是这座站现在的起降间隔。
 * 上一次放行的步是 gateFree 减 gateInterval，nowSteps 是画面时刻，带插值的步数。
 * 返回 0 到 1：刚放行是 0，过了一个间隔是 1。没有新的放行时一直是 1，也就是转满一圈停在起点，环不动。
 */
export function gateTurn(station: Pick<Station, 'gateFree' | 'gateInterval'>, nowSteps: number): number {
  const interval = station.gateInterval;
  if (!(interval > 0)) return 1;
  const lastRelease = station.gateFree - interval;
  return Math.min(1, Math.max(0, (nowSteps - lastRelease) / interval));
}

// ---- 站点旁的字 ----
/** 站点旁的字围着哪个圈摆：圈心和半径，画板坐标。 */
export interface LabelAnchor {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
}

/** 叠成一块的几行字：整块的大小，和每一行的中心相对整块中心的位置。 */
export interface LabelBlock {
  readonly w: number;
  readonly h: number;
  readonly centers: readonly Vec[];
}

/** 把几行字上下叠成一块，各行居中对齐，行与行之间空 gap。一行时就是这一行本身。 */
export function stackLines(lines: readonly { readonly w: number; readonly h: number }[], gap = 0): LabelBlock {
  const w = lines.reduce((m, l) => Math.max(m, l.w), 0);
  const h = lines.reduce((sum, l) => sum + l.h, 0) + gap * Math.max(0, lines.length - 1);
  const centers: Vec[] = [];
  let top = -h / 2;
  for (const l of lines) {
    centers.push({ x: 0, y: top + l.h / 2 });
    top += l.h + gap;
  }
  return { w, h, centers };
}

/**
 * 一块字（宽 w）候选的位置，是这块字的中心：先试圈的正上方，再试右上、左上、下面、两侧，最后是右下、左下。
 * k 是地图上字的放大倍数，镜头缩得越小字越大，偏移跟着放大。
 * extra 是这块字比单独一行多出来的高度：多行叠成一块时，在圈上方和下方的几个位置往外多挪 extra 的一半，
 * 这样靠着圈的那一边和单独一行时一样近，多出来的行长在远离圈的一边。单独一行时是 0，位置和只有一行时完全相同。
 */
export function labelSpots(a: LabelAnchor, w: number, k: number, extra = 0): Vec[] {
  const { cx, cy, radius: r } = a;
  const e = extra / 2;
  return [
    { x: cx - 6 * k, y: cy - r - 14 * k - e },
    { x: cx + r * 0.75 + w / 2 - 20 * k, y: cy - r * 0.9 - 8 * k - e },
    { x: cx - r * 0.75 - w / 2 + 20 * k, y: cy - r * 0.9 - 8 * k - e },
    { x: cx - 6 * k, y: cy + r + 16 * k + e },
    { x: cx + r + w / 2 + 6 * k, y: cy },
    { x: cx - r - w / 2 - 6 * k, y: cy },
    { x: cx + r * 0.75 + w / 2 - 20 * k, y: cy + r * 0.9 + 10 * k + e },
    { x: cx - r * 0.75 - w / 2 + 20 * k, y: cy + r * 0.9 + 10 * k + e },
  ];
}

/**
 * 候选位置有一头伸到界面物件（covered）底下时，在它后面补一个左右挪开的位置，刚好不压，再空 gap。
 * 要挪开半块字以上的不补，那样字离站点太远，看不出说的是谁。w 和 h 是整块字的大小。
 */
export function slideClear(spots: readonly Vec[], w: number, h: number, covered: readonly Rect[], gap: number): Vec[] {
  return spots.flatMap((c) => {
    const box: Rect = { x: c.x - w / 2, y: c.y - h / 2, w, h };
    const over = covered.find((r) => overlapArea(box, r) > 0);
    if (over === undefined) return [c];
    const dx = c.x < over.x + over.w / 2 ? over.x - gap - (box.x + w) : over.x + over.w + gap - box.x;
    return Math.abs(dx) > w / 2 ? [c] : [c, { x: c.x + dx, y: c.y }];
  });
}

/**
 * 在候选位置里挑压住别的东西最少的一个。压着 occupied（站点屋顶、店的门面、店名、界面物件）按面积算，
 * 压着已经放好的字 placed 按三倍算，出了 view 的部分按四倍算。碰到一个什么也不压的就直接取，都压着时取总分最低的。
 * w 和 h 是整块字的大小，位置是块的中心。
 */
export function pickLabelSpot(spots: readonly Vec[], w: number, h: number, occupied: readonly Rect[], placed: readonly Rect[], view: Rect): Vec {
  let best = spots[0] as Vec;
  let bestScore = Infinity;
  for (const c of spots) {
    const box: Rect = { x: c.x - w / 2, y: c.y - h / 2, w, h };
    let score = 0;
    for (const o of occupied) score += overlapArea(box, o);
    for (const o of placed) score += 3 * overlapArea(box, o);
    score += 4 * (w * h - overlapArea(box, view));
    if (score < bestScore) {
      bestScore = score;
      best = c;
      if (score === 0) break;
    }
  }
  return best;
}

// ---- 航线的尾迹 ----
export const TRAIL_STEPS = 40; // 约 4 秒

/**
 * 每架飞机最近 TRAIL_STEPS 步的位置（世界坐标）和有没有载货，按步记，环形缓冲。
 * 航线的尾迹由它画：机身后方约四秒，分三段逐段变淡。载货的一段实线，空飞的一段虚线。
 */
export class TrailTracker {
  private readonly xs = new Map<number, Float32Array>();
  private readonly ys = new Map<number, Float32Array>();
  private readonly loaded = new Map<number, Uint8Array>();
  private readonly heads = new Map<number, number>();
  private readonly counts = new Map<number, number>();

  reset(): void {
    this.xs.clear();
    this.ys.clear();
    this.loaded.clear();
    this.heads.clear();
    this.counts.clear();
  }

  /** 每个模拟步之后调用一次，记下各飞机现在的位置。 */
  record(state: SimState): void {
    for (const d of state.drones) {
      if (d.removed) continue;
      let xs = this.xs.get(d.id);
      let ys = this.ys.get(d.id);
      let ld = this.loaded.get(d.id);
      if (xs === undefined || ys === undefined || ld === undefined) {
        xs = new Float32Array(TRAIL_STEPS);
        ys = new Float32Array(TRAIL_STEPS);
        ld = new Uint8Array(TRAIL_STEPS);
        this.xs.set(d.id, xs);
        this.ys.set(d.id, ys);
        this.loaded.set(d.id, ld);
        this.heads.set(d.id, 0);
        this.counts.set(d.id, 0);
      }
      const head = this.heads.get(d.id) as number;
      xs[head] = d.x;
      ys[head] = d.y;
      ld[head] = d.onboard.length > 0 ? 1 : 0;
      this.heads.set(d.id, (head + 1) % TRAIL_STEPS);
      this.counts.set(d.id, Math.min(TRAIL_STEPS, (this.counts.get(d.id) as number) + 1));
    }
  }

  /** 这架飞机最近的位置，从旧到新。 */
  history(id: number): { x: number; y: number; loaded: boolean }[] {
    const xs = this.xs.get(id);
    const ys = this.ys.get(id);
    const ld = this.loaded.get(id);
    if (xs === undefined || ys === undefined || ld === undefined) return [];
    const n = this.counts.get(id) as number;
    const head = this.heads.get(id) as number;
    const out: { x: number; y: number; loaded: boolean }[] = [];
    for (let k = 0; k < n; k++) {
      const i = (head - n + k + TRAIL_STEPS * 2) % TRAIL_STEPS;
      out.push({ x: xs[i] as number, y: ys[i] as number, loaded: ld[i] === 1 });
    }
    return out;
  }
}

/** 折线上相邻的几乎共线的点合并掉，保留首尾和拐点。 */
export function simplify(points: readonly Vec[], tolerance = 0.6): Vec[] {
  if (points.length <= 2) return points.slice();
  const out: Vec[] = [points[0] as Vec];
  let anchor = points[0] as Vec;
  for (let i = 1; i < points.length - 1; i++) {
    const next = points[i + 1] as Vec;
    const p = points[i] as Vec;
    const dx = next.x - anchor.x;
    const dy = next.y - anchor.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    const off = len < 1e-9 ? Math.hypot(p.x - anchor.x, p.y - anchor.y) : Math.abs((p.x - anchor.x) * dy - (p.y - anchor.y) * dx) / len;
    if (off > tolerance) {
      out.push(p);
      anchor = p;
    }
  }
  out.push(points[points.length - 1] as Vec);
  return out;
}

// ---- 送达和退单的记号 ----
export const DELIVERY_MARK_STEPS = 45; // 4.5 秒
export const CANCEL_MARK_STEPS = 35; // 3.5 秒
export const MARK_FADE_FRACTION = 0.4; // 最后这一段淡出

export interface Mark {
  readonly kind: 'ontime' | 'late' | 'cancel';
  /** 世界坐标：送达在楼上，退单在店上。 */
  readonly x: number;
  readonly y: number;
  /** 不透明度，0 到 1。 */
  readonly alpha: number;
  /** 退单的记号是哪家店的，其余为 -1。退单的记号画在这家店的票杆旁边，不压在屋顶中心的小票下面。 */
  readonly shop: number;
  readonly order: number;
  /** 出现了多少步。 */
  readonly age: number;
  /** 这一单的收入，退单的是 0。 */
  readonly income: number;
}

function fadeAlpha(age: number, duration: number): number {
  const keep = duration * (1 - MARK_FADE_FRACTION);
  return age <= keep ? 1 : Math.max(0, 1 - (age - keep) / (duration - keep));
}

/** 现在还看得见的送达和退单记号。from 同 waitingTickets。 */
export function activeMarks(state: SimState, nowSteps: number, from = 0): Mark[] {
  const out: Mark[] = [];
  for (let i = from; i < state.orders.length; i++) {
    const o = state.orders[i] as Order;
    if (o.tDeliver >= 0) {
      const age = nowSteps - o.tDeliver;
      const b = state.world.buildings[o.building];
      if (age >= 0 && age < DELIVERY_MARK_STEPS && b !== undefined) {
        out.push({ kind: o.tDeliver - o.tOrder <= orderPromiseSteps(o) ? 'ontime' : 'late', x: b.x, y: b.y, alpha: fadeAlpha(age, DELIVERY_MARK_STEPS), shop: -1, order: o.id, age, income: o.rev });
      }
    } else if (o.tCancel >= 0) {
      const age = nowSteps - o.tCancel;
      const m = state.world.merchants[o.merchant];
      if (age >= 0 && age < CANCEL_MARK_STEPS && m !== undefined) out.push({ kind: 'cancel', x: m.x, y: m.y, alpha: fadeAlpha(age, CANCEL_MARK_STEPS), shop: o.merchant, order: o.id, age, income: 0 });
    }
  }
  return out;
}

// ---- 送餐目的地 ----
export interface Destination {
  readonly x: number;
  readonly y: number;
  /** 有飞机正飞来：外面多一圈虚线。 */
  readonly active: boolean;
}

/** 载着货的飞机和配送车要去的楼：屋顶上的接收垫。楼的位置读状态里的世界，关卡挪过的楼也画在挪后的位置。 */
export function destinations(state: SimState): Destination[] {
  const out: Destination[] = [];
  for (const d of state.drones) {
    if (d.removed || d.onboard.length === 0) continue;
    const stop = d.route.find((r) => r.kind === StopKind.Drop);
    if (stop === undefined) continue;
    const order = orderById(state, stop.order) as Order;
    const b = state.world.buildings[order.building];
    if (b === undefined) continue;
    out.push({ x: b.x, y: b.y, active: d.state === DroneState.Fly || d.state === DroneState.Drop });
  }
  for (const v of state.ground?.vehicles ?? []) {
    if (v.onboard.length === 0) continue;
    const stop = v.route.find((r) => r.kind === StopKind.Drop);
    const order = stop === undefined ? undefined : orderById(state, stop.order);
    const b = order === undefined ? undefined : state.world.buildings[order.building];
    if (b === undefined) continue;
    out.push({ x: b.x, y: b.y, active: v.state === VehicleState.ToDoor || v.state === VehicleState.Drop });
  }
  return out;
}

// ---- 片区 ----
/** 各片区现在的样子，下标是片区序号。沙盒模式没有解锁和开通，片区一律开通。 */
export function districtModes(state: SimState): DistrictMode[] {
  const campaign = state.campaign;
  return state.world.districts.map((_, index) => {
    if (campaign === null) return 'open';
    return modeOf({ shown: districtShown(state, index), open: campaign.districts[index]?.open === true });
  });
}

// ---- 站点的屋顶 ----
/** 站点屋顶的默认大小：站点没有建在候选屋顶上时（沙盒模式）用它。 */
export const DEFAULT_ROOF: readonly [number, number] = [124, 96];

/**
 * 一座站的屋顶在世界里的矩形和中心。建在候选屋顶上的取城市里那块屋顶，没有对应屋顶的在站的坐标上另画一块默认大小的。
 * roofIndex 是站建在哪块候选屋顶上（地图里 roofs 的下标）。
 */
export function stationRoofRect(stationRoofs: ReadonlyMap<number, StationRoof>, state: SimState, station: number, roofIndex: number | null): { rect: Rect; center: Vec } {
  const s = state.stations[station] as { x: number; y: number };
  const roof = roofIndex === null ? undefined : stationRoofs.get(roofIndex);
  const center = { x: s.x, y: s.y };
  const rect = roof?.rect ?? { x: s.x - DEFAULT_ROOF[0] / 2, y: s.y - DEFAULT_ROOF[1] / 2, w: DEFAULT_ROOF[0], h: DEFAULT_ROOF[1] };
  if (!isLandingPad(state, station)) return { rect, center };
  const inset = 0.14;
  return { rect: { x: rect.x + rect.w * inset, y: rect.y + rect.h * inset, w: rect.w * 0.72, h: rect.h * 0.72 }, center };
}

/** 共用起降口的第二块屋顶。停机位按主屋顶和扩建屋顶分别布置。 */
export function stationRoofSections(roofRects: ReadonlyMap<number, StationRoof>, state: SimState, station: Station, primary: Rect, limit: number) {
  const extension = state.campaign?.stations[station.id]?.extension;
  const roof = extensionRoof(state, station.id);
  const rect = extension === undefined ? undefined : roofRects.get(extension.roof)?.rect;
  const home = { rect: primary, bays: station.bays, limit, annex: false };
  if (roof === undefined || rect === undefined) return [home];
  const extraLimit = bayCap(roof.size, state.config.city);
  const primaryLimit = stationBayCap(state, station.id) - extraLimit;
  const primaryBays = Math.min(primaryLimit, station.bays - EXTENSION_TRAITS[roof.size].installedBays);
  return [
    { ...home, bays: primaryBays, limit: primaryLimit },
    { rect, bays: station.bays - primaryBays, limit: extraLimit, annex: true },
  ];
}

export function stationPaletteIndex(state: SimState, station: number): number {
  return isLandingPad(state, station) ? PAD_COLOR_INDEX : Math.max(0, station) % PAD_COLOR_INDEX;
}

/** 城市里的候选屋顶，按候选屋顶的序号（地图里 roofs 的下标）取。 */
export function roofsByIndex(city: City): Map<number, StationRoof> {
  const map = new Map<number, StationRoof>();
  for (const r of city.stations) map.set(r.roof, r);
  return map;
}
