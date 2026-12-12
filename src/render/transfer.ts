// 充电站在地图上画什么：每座站的小平台（位置和大小），平台上的充电位，旁边排队的位置，每架充电或排队的飞机落在哪里，
// 选址时候选位置上的虚影。纯函数和一个小的跟踪器，只读状态，不碰画布和 Pixi，输出只由状态和参数决定，所以测试可以直接调用。
// 平台和飞机的位置都是世界坐标。平台是正的矩形，转角由画板带上，和站点屋顶一样。
import { DroneState } from '../core/index.ts';
import type { SimState, TransferStation } from '../core/index.ts';
import { lerp } from './geometry.ts';
import type { Rect, Vec } from './geometry.ts';

/** 充电位的边长，比站点屋顶里停机位的最大边长（17）大一点：平台是地图上单独的一块，不和屋顶挤。 */
export const SLOT_SIZE = 20;
/** 相邻两个充电位的中心距。 */
export const SLOT_PITCH = 24;
/** 平台边缘到最外面一个充电位的边：左右各留这么多。 */
export const PLATFORM_MARGIN = 9;
/** 平台的高：一个充电位加上下的留边。 */
export const PLATFORM_HEIGHT = 38;
/** 排队的飞机离平台下沿的距离（到飞机的中心），和每一排之间的距离。 */
export const QUEUE_GAP = 16;
export const QUEUE_ROW = 22;
/** 充电标记离平台上沿的距离（到标记的中心）。 */
export const MARK_RISE = 10;
/** 飞机从平台中心落到充电位或排队位置，用多少步：10 步是一秒。 */
export const LANDING_STEPS = 6;
/** 落在平台上的飞机画多大：普通无人机在 20 的充电位里，货运无人机比它长，占一个充电位的宽，所以画小一点。 */
export const SEAT_SCALE = 0.5;
export const SEAT_SCALE_CARGO = 0.45;

/** 平台的大小，世界里的单位，随充电位数。 */
export function transferSize(slots: number): { readonly w: number; readonly h: number } {
  return { w: (Math.max(1, slots) - 1) * SLOT_PITCH + SLOT_SIZE + 2 * PLATFORM_MARGIN, h: PLATFORM_HEIGHT };
}

/** 各充电位的中心离平台中心的横向距离，从左到右，纵向都是 0。 */
export function slotOffsets(slots: number): number[] {
  const n = Math.max(1, slots);
  return Array.from({ length: n }, (_, k) => (k - (n - 1) / 2) * SLOT_PITCH);
}

/** 排队的飞机：第 k 位离平台中心的位置。在平台下面，每排和充电位一样多，下一排再往下。 */
export function queueOffset(slots: number, k: number): Vec {
  const n = Math.max(1, slots);
  const column = slotOffsets(n)[k % n] as number;
  return { x: column, y: PLATFORM_HEIGHT / 2 + QUEUE_GAP + Math.floor(k / n) * QUEUE_ROW };
}

/** 一座充电站在地图上的样子：编号，中心，充电位数，平台的大小。 */
export interface TransferSite {
  readonly station: number;
  readonly x: number;
  readonly y: number;
  readonly slots: number;
  readonly w: number;
  readonly h: number;
}

function siteOf(t: Pick<TransferStation, 'id' | 'x' | 'y' | 'slots'>): TransferSite {
  const { w, h } = transferSize(t.slots);
  return { station: t.id, x: t.x, y: t.y, slots: t.slots, w, h };
}

/** 没有退回的充电站，按编号从小到大。没有充电站的状态没有。 */
export function transferSites(state: SimState): TransferSite[] {
  const out: TransferSite[] = [];
  for (const t of state.transfer?.stations ?? []) if (t.removed !== true) out.push(siteOf(t));
  return out;
}

/** 平台在世界里的矩形，点选和躲开用。 */
export function transferRect(site: Pick<TransferSite, 'x' | 'y' | 'w' | 'h'>): Rect {
  return { x: site.x - site.w / 2, y: site.y - site.h / 2, w: site.w, h: site.h };
}

/** 一个候选位置的虚影：候选位置的下标，中心，充电位数，大小。 */
export interface CandidateSite {
  readonly spot: number;
  readonly x: number;
  readonly y: number;
  readonly slots: number;
  readonly w: number;
  readonly h: number;
}

/**
 * 选址时要画虚影的候选位置：规则里还没有站的那几处。没有规则（沙盒里直接给的充电站）或者站数到了上限时没有。
 * 站数到上限时虽然位置空着，但是不能建，选址也进不去，所以不画。
 */
export function candidateSites(state: SimState): CandidateSite[] {
  const transfer = state.transfer;
  const rules = transfer?.rules;
  if (transfer === undefined || rules === undefined) return [];
  const taken = new Set<number>();
  let live = 0;
  for (const t of transfer.stations) {
    if (t.removed === true) continue;
    live += 1;
    if (t.spot !== undefined) taken.add(t.spot);
  }
  if (live >= rules.maxStations) return [];
  const { w, h } = transferSize(rules.slots);
  const out: CandidateSite[] = [];
  rules.spots.forEach((at, spot) => {
    if (!taken.has(spot)) out.push({ spot, x: at.x, y: at.y, slots: rules.slots, w, h });
  });
  return out;
}

/** 一架飞机在充电站里的位置：在充电位上，或者在旁边排队。 */
export interface TransferSeat {
  readonly kind: 'charge' | 'queue';
  readonly station: number;
  /** 这座充电站的充电位数。 */
  readonly slots: number;
  /** 充电位或排队位置的序号，从 0 起。 */
  readonly index: number;
  /** 落脚的位置，世界坐标。 */
  readonly x: number;
  readonly y: number;
  /** 平台中心，飞机是从这里落下来的。 */
  readonly cx: number;
  readonly cy: number;
  /** 从落下来起过了多少步，不满 LANDING_STEPS 时飞机还在落。 */
  readonly age: number;
}

/**
 * 充电和排队的飞机各落在哪里。充电的飞机取充电位：进来时取编号最小的空位，补完离开时让出来，别的飞机的位置不动。
 * 排队的飞机按队列里的先后排，前面的走了，后面的往前挪一位。
 * 落下来的过程只给看着飞过来的飞机：先看到它飞往这座站，再看到它充电或排队，到达的那一刻起算。读档之后或者第一次看的时候飞机已经在平台上，就当它早已落定。
 */
export class TransferSeats {
  private readonly slotOf = new Map<number, Map<number, number>>();
  private readonly since = new Map<number, number>();
  /** 看到过正飞往充电站的飞机。 */
  private readonly inbound = new Set<number>();

  reset(): void {
    this.slotOf.clear();
    this.since.clear();
    this.inbound.clear();
  }

  /** 按现在的状态更新，返回 飞机编号 到 位置 的表。nowSteps 是画面时刻，步，可以带小数。 */
  update(state: SimState, nowSteps: number): Map<number, TransferSeat> {
    const out = new Map<number, TransferSeat>();
    const seen = new Set<number>();
    for (const d of state.drones) if (!d.removed && d.transfer !== undefined && d.state === DroneState.Fly) this.inbound.add(d.id);
    for (const t of state.transfer?.stations ?? []) {
      if (t.removed === true) {
        this.slotOf.delete(t.id);
        continue;
      }
      const site = siteOf(t);
      const offsets = slotOffsets(t.slots);
      const before = this.slotOf.get(t.id) ?? new Map<number, number>();
      const now = new Map<number, number>();
      const used = new Set<number>();
      const chargers = state.drones.filter((d) => !d.removed && d.state === DroneState.Charge && d.transfer === t.id);
      for (const d of chargers) {
        const slot = before.get(d.id);
        if (slot !== undefined && slot < t.slots && !used.has(slot)) {
          now.set(d.id, slot);
          used.add(slot);
        }
      }
      for (const d of chargers) {
        if (now.has(d.id)) continue;
        let slot = 0;
        while (used.has(slot) && slot < t.slots) slot++;
        now.set(d.id, slot);
        used.add(slot);
      }
      this.slotOf.set(t.id, now);
      for (const d of chargers) {
        const slot = now.get(d.id) as number;
        const x = slot < t.slots ? site.x + (offsets[slot] as number) : site.x;
        out.set(d.id, this.seat('charge', site, slot, x, site.y, d.id, nowSteps, seen));
      }
      t.queue.forEach((id, k) => {
        const d = state.drones[id];
        if (d === undefined || d.removed || d.state !== DroneState.TransferQueue) return;
        const at = queueOffset(t.slots, k);
        out.set(id, this.seat('queue', site, k, site.x + at.x, site.y + at.y, id, nowSteps, seen));
      });
    }
    for (const id of [...this.since.keys()]) if (!seen.has(id)) this.since.delete(id);
    for (const id of [...this.inbound]) {
      const d = state.drones[id];
      if (d === undefined || d.removed || d.transfer === undefined) this.inbound.delete(id);
    }
    return out;
  }

  private seat(kind: 'charge' | 'queue', site: TransferSite, index: number, x: number, y: number, id: number, nowSteps: number, seen: Set<number>): TransferSeat {
    seen.add(id);
    let first = this.since.get(id);
    if (first === undefined) {
      first = this.inbound.has(id) ? nowSteps : nowSteps - LANDING_STEPS;
      this.since.set(id, first);
    }
    this.inbound.delete(id);
    return { kind, station: site.station, slots: site.slots, index, x, y, cx: site.x, cy: site.y, age: Math.max(0, nowSteps - first) };
  }
}

/** 飞机落下来的进度，0 是刚到平台中心，1 是落定。 */
export function landingProgress(seat: Pick<TransferSeat, 'age'>): number {
  return Math.max(0, Math.min(1, seat.age / LANDING_STEPS));
}

/** 落下来的过程中飞机在哪里：从平台中心按进度挪到落脚的位置。落定之后就是落脚的位置。 */
export function seatPosition(seat: TransferSeat): Vec {
  const p = landingProgress(seat);
  return { x: lerp(seat.cx, seat.x, p), y: lerp(seat.cy, seat.y, p) };
}

/** 充电标记的位置，世界坐标：在平台上沿的外面，正对着飞机停的那个充电位。 */
export function chargeMarkSpot(seat: Pick<TransferSeat, 'cx' | 'cy' | 'slots' | 'index'>): Vec {
  const offsets = slotOffsets(seat.slots);
  return { x: seat.cx + (offsets[Math.min(seat.index, offsets.length - 1)] as number), y: seat.cy - PLATFORM_HEIGHT / 2 - MARK_RISE };
}
