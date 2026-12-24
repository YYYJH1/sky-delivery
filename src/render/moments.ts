// 地图上几个时刻的短动作：送达，快超时，开高峰，装好升级，点了待派订单。
// 这里只算动到哪里：给出过了多久，返回放大几倍、挪多远、多不透明。不碰 Pixi 和 DOM，不读时钟，时间都由调用者给，单位是毫秒。
//
// 快慢按真实时间定，1 倍速和 3 倍速下看到的一样快，到点停在静止的样子，不留偏差。
// 时间有两种：跟着游戏走的（送达、快超时、开高峰）在游戏暂停时停住，玩家自己做的（购买、点订单）按墙上的时间走，暂停着买东西也看得到装上去。
// 系统设置了减少动态效果时不放大、不移动，直接画成静止的样子，记号和字照样留着，所以关掉动作不会少掉信息。
import { STEPS_PER_SECOND, dayOf, isLandingPad, peakAt, peakWindow } from '../core/index.ts';
import type { SimState } from '../core/index.ts';

function clamp01(t: number): number {
  return Math.max(0, Math.min(1, t));
}

/** 先快后慢，停稳。 */
export function easeOut(t: number): number {
  return 1 - (1 - clamp01(t)) ** 3;
}

/** 略微冲过头再回来：0 时是 0，1 时正好是 1，中间最多到 1.1。 */
export function backOut(t: number): number {
  const c = clamp01(t) - 1;
  return 1 + 2.7 * c * c * c + 1.7 * c * c;
}

/** 两头慢，中间快。 */
function smooth(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function between(from: number, to: number, k: number): number {
  return from + (to - from) * k;
}

/** 从 from 倍落到 to 倍，略微冲过头再停住。过了 durationMs 就是 to。 */
function settle(ageMs: number, durationMs: number, from: number, to = 1): number {
  return ageMs >= durationMs ? to : between(from, to, backOut(ageMs / durationMs));
}

// ---- 送达 ----
export const STAMP_MS = 280;
/** 对勾像盖章一样落下来，从 1.9 倍到 1 倍。 */
export function stampScale(ageMs: number): number {
  return settle(ageMs, STAMP_MS, 1.9);
}

export const COIN_MS = 1200;
const COIN_RISE_MS = 420;
const COIN_FADE_MS = 380;
/** 收入的数字：往上走一小段停住，再淡出。rise 是走了几成，过了时间为 null。 */
export function coin(ageMs: number, calm: boolean): { readonly rise: number; readonly alpha: number } | null {
  if (ageMs < 0 || ageMs >= COIN_MS) return null;
  return { rise: calm ? 1 : easeOut(ageMs / COIN_RISE_MS), alpha: clamp01((COIN_MS - ageMs) / COIN_FADE_MS) };
}

export const RIPPLE_MS = 620;
/** 一圈细线从小到大，越大越淡。过了时间，或者减少动态效果时为 null。 */
export function ripple(ageMs: number, calm: boolean): { readonly scale: number; readonly alpha: number } | null {
  if (calm || ageMs < 0 || ageMs >= RIPPLE_MS) return null;
  const t = ageMs / RIPPLE_MS;
  return { scale: between(0.3, 1, easeOut(t)), alpha: 0.9 * (1 - t) };
}

// ---- 快超时 ----
export const WARN_MS = 340;
/** 快超时的小票停在 1.3 倍，超时之后退到 1.12 倍：已经来不及的不再抢眼。 */
export const WARN_SCALE = 1.3;
export const LATE_SCALE = 1.12;
export function warnScale(ageMs: number): number {
  return settle(ageMs, WARN_MS, 1.75, WARN_SCALE);
}

/** 快超时的小票挂在票杆上左右轻摆，一秒一个来回多一点，最多 4 度。每张的起点不同，同一家店的几张不会一起摆。 */
export function warnSway(playMs: number, order: number): number {
  return 4 * Math.sin((playMs / 1000) * 2 * Math.PI * 1.15 + order * 1.7);
}

// ---- 开高峰 ----
export const RUSH_RING_MS = 1500;
/** 从站点向外走的一圈细线：半径走了几成，多不透明。匀速走，过了时间，或者减少动态效果时为 null。 */
export function rushRing(ageMs: number, calm: boolean): { readonly radius: number; readonly alpha: number } | null {
  if (calm || ageMs < 0 || ageMs >= RUSH_RING_MS) return null;
  const t = ageMs / RUSH_RING_MS;
  return { radius: t, alpha: 0.9 * (1 - t * t) };
}

const AWNING_MS = 420;
/** 圈有没有走到这家店：走到之后雨棚才换成高峰的样子。distance 是这家店离站点有几成远。 */
export function awningReached(ageMs: number, distance: number, calm: boolean): boolean {
  return calm || ageMs >= clamp01(distance) * RUSH_RING_MS;
}

/** 正在拉出来的雨棚现在有几成长，从平时的长度（rest）拉到 1，略微冲过头再停住。没有走到，或者已经停好时为 null。 */
export function awningPull(ageMs: number, distance: number, rest: number, calm: boolean): number | null {
  const passed = ageMs - clamp01(distance) * RUSH_RING_MS;
  return calm || passed < 0 || passed >= AWNING_MS ? null : settle(passed, AWNING_MS, rest);
}

// ---- 装好升级 ----
export const SLOT_MS = 700;
export const DRONE_MS = 1100;
export const GATE_MS = 700;
export const ROOF_MS = 460;
const FLEET_MS = 460;
const FLEET_STAGGER_MS = 70;
export const NOTE_MS = 2800;
const NOTE_FADE_MS = 500;

/** 停机位的角标从外面收拢到位。 */
export function slotScale(ageMs: number): number {
  return between(2.3, 1, smooth(ageMs / SLOT_MS));
}

/** 起降口新的一道环从起降圈里长出来。 */
export function gateScale(ageMs: number): number {
  return between(0.45, 1, smooth(ageMs / GATE_MS));
}

/** 新站的屋顶落到位。 */
export function roofScale(ageMs: number): number {
  return settle(ageMs, ROOF_MS, 1.22);
}

/** 新买的无人机从高处落到停机位：0 是刚出现，1 是停好。 */
export function dropIn(ageMs: number): number {
  return smooth(ageMs / DRONE_MS);
}

/** 全机队改装：无人机挨个胀大一下。index 是第几架。 */
export function fleetPulse(ageMs: number, index: number): number {
  const t = (ageMs - index * FLEET_STAGGER_MS) / FLEET_MS;
  return t <= 0 || t >= 1 ? 1 : 1 + 0.4 * Math.sin(Math.PI * t);
}

/** 站点旁写装好了什么的那一行字多不透明，过了时间为 0。 */
export function noteAlpha(ageMs: number): number {
  return ageMs < 0 || ageMs >= NOTE_MS ? 0 : clamp01((NOTE_MS - ageMs) / NOTE_FADE_MS);
}

// ---- 点了待派订单 ----
export const PRESS_MS = 320;
/** 点过的小票弹一下。 */
export function pressScale(ageMs: number): number {
  return settle(ageMs, PRESS_MS, 1.6);
}

export const QUEUED_MS = 1700;
const QUEUED_FADE_MS = 400;
/** 小票下面写排到第几的那几个字多不透明，过了时间为 0。 */
export function queuedAlpha(ageMs: number): number {
  return ageMs < 0 || ageMs >= QUEUED_MS ? 0 : clamp01((QUEUED_MS - ageMs) / QUEUED_FADE_MS);
}

// ---- 记录器 ----
/** 过了 steps 步，按现在的倍速相当于多少毫秒。游戏停着时算不出来，除了刚刚发生的都当作早就发生过。 */
export function stepsToMs(steps: number, rate: number): number {
  if (rate > 0) return (steps * 1000) / (STEPS_PER_SECOND * rate);
  return steps <= 0 ? 0 : Number.POSITIVE_INFINITY;
}

/** 第一次看见时已经过了这么久的，当作早就在那里，不补动作：读档、从后台回来、快进之后不会一下子全动起来。 */
const MISSED_MS = 250;

/** 记下每样东西第一次看见的时刻，每帧问一次它出现了多久。这一帧没有问到的就忘掉。 */
export class Births {
  private readonly born = new Map<number, number>();
  private readonly seen = new Set<number>();

  begin(): void {
    this.seen.clear();
  }

  /** 编号 id 的东西出现了多少毫秒。ageMs 是按状态算它已经过了多久，只在第一次看见时用。没有动作要补时返回无穷大。 */
  age(id: number, ageMs: number, nowMs: number): number {
    let at = this.born.get(id);
    if (at === undefined) {
      at = ageMs <= MISSED_MS ? nowMs - ageMs : Number.NEGATIVE_INFINITY;
      this.born.set(id, at);
    }
    this.seen.add(id);
    return nowMs - at;
  }

  end(): void {
    for (const id of this.born.keys()) if (!this.seen.has(id)) this.born.delete(id);
  }

  /** 还有没有在 withinMs 以内出现的东西。 */
  active(nowMs: number, withinMs: number): boolean {
    for (const at of this.born.values()) if (nowMs - at < withinMs) return true;
    return false;
  }

  reset(): void {
    this.born.clear();
    this.seen.clear();
  }
}

export type InstallKind = 'station' | 'bay' | 'drone' | 'cargo' | 'gate' | 'fleet';

export interface Install {
  readonly kind: InstallKind;
  /** 哪座站。全机队的改装是 -1。 */
  readonly station: number;
  /** 停机位是这座站的第几个，无人机是它的编号，起降口是新的等级，其余为 0。 */
  readonly index: number;
  readonly at: number;
}

interface StationParts {
  readonly bays: number;
  readonly gate: number;
}

/** 全机队的改装：载量，航速，交接，续航，返程接单，就近降落。任何一项变了就是装好了一项。 */
function fleetKey(state: SimState): string {
  const { speedFactor, handlingFactor, batteryFactor, airPickup } = state.equipment;
  return [state.capacity, speedFactor, handlingFactor, batteryFactor ?? 1, airPickup !== undefined, state.campaign?.nearestOwned === true].join('|');
}

/**
 * 从前后两帧的状态里看出刚装好了什么。只认变多：新的站，多出来的停机位和无人机，升了级的起降口，全机队的改装。
 * 退掉的、借来的无人机到期还回去的不算。第一次调用和 reset 之后的那一次只记下现状。
 */
export class InstallTracker {
  private stations: Map<number, StationParts> | null = null;
  private drones = new Set<number>();
  private fleet = '';
  private events: Install[] = [];

  update(state: SimState, nowMs: number): void {
    const campaign = state.campaign;
    if (campaign === null) return;
    const stations = new Map<number, StationParts>();
    for (const st of state.stations) {
      if (!st.removed) stations.set(st.id, { bays: st.bays, gate: campaign.stations[st.id]?.gateLevel ?? 1 });
    }
    const drones = new Set<number>();
    for (const d of state.drones) if (!d.removed) drones.add(d.id);
    const fleet = fleetKey(state);
    this.events = this.events.filter((event) => nowMs - event.at < NOTE_MS);
    if (this.stations !== null) {
      for (const [id, parts] of stations) {
        const before = this.stations.get(id);
        if (before === undefined) {
          this.events.push({ kind: 'station', station: id, index: 0, at: nowMs });
          continue;
        }
        for (let bay = before.bays; bay < parts.bays; bay++) this.events.push({ kind: 'bay', station: id, index: bay, at: nowMs });
        if (parts.gate > before.gate) this.events.push({ kind: 'gate', station: id, index: parts.gate, at: nowMs });
      }
      for (const d of state.drones) {
        // 新站自带的无人机随屋顶一起出现，不另写一行
        if (d.removed || this.drones.has(d.id) || d.loan !== undefined) continue;
        this.events.push({ kind: d.kind === 'cargo' ? 'cargo' : 'drone', station: d.home, index: d.id, at: nowMs });
      }
      if (fleet !== this.fleet) this.events.push({ kind: 'fleet', station: -1, index: 0, at: nowMs });
    }
    this.stations = stations;
    this.drones = drones;
    this.fleet = fleet;
  }

  /** 某一样东西装上多久了，没有刚装上的为 null。index 不给时不比。 */
  age(kind: InstallKind, station: number, nowMs: number, index?: number): number | null {
    for (let i = this.events.length - 1; i >= 0; i--) {
      const event = this.events[i] as Install;
      if (event.kind === kind && event.station === station && (index === undefined || event.index === index)) return nowMs - event.at;
    }
    return null;
  }

  /** 一座站旁边要写的几样，先装的在前，同一种只写一次，个数加在一起。 */
  notes(station: number, nowMs: number): { readonly kind: InstallKind; readonly count: number; readonly index: number; readonly ageMs: number }[] {
    const out: { kind: InstallKind; count: number; index: number; ageMs: number }[] = [];
    const mine = this.events.filter((event) => event.station === station);
    const fresh = mine.some((event) => event.kind === 'station');
    for (const event of mine) {
      if (fresh && event.kind !== 'station') continue;
      const ageMs = nowMs - event.at;
      const same = out.find((one) => one.kind === event.kind);
      if (same === undefined) out.push({ kind: event.kind, count: 1, index: event.index, ageMs });
      else {
        same.count += 1;
        same.index = event.index;
        same.ageMs = Math.min(same.ageMs, ageMs);
      }
    }
    return out;
  }

  get active(): boolean {
    return this.events.length > 0;
  }

  reset(): void {
    this.stations = null;
    this.drones = new Set();
    this.fleet = '';
    this.events = [];
  }
}

/** 现在这场高峰的下单时段从哪一步开始，不在里面为 null。 */
export function rushStart(nowSteps: number): number | null {
  const step = Math.max(0, Math.floor(nowSteps));
  const id = peakAt(step);
  return id < 0 ? null : peakWindow(dayOf(step), id === 0 ? 'noon' : 'evening').start;
}

/** 圈从哪座站走出去：编号最小的常规站。 */
export function rushStation(state: SimState): number | null {
  return state.stations.find((st) => !st.removed && !isLandingPad(state, st.id))?.id ?? null;
}
