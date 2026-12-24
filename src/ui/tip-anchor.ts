// 便签贴在哪里：每张便签说的是一样具体的东西，就贴在那样东西的旁边。
// 订单的小票画在地图上，位置由地图场景给出（窗口坐标），页面上的部件（价签、调度台、开通价签）由页面量出来。
// 这里放两样东西：便签对应的目标，以及在目标旁边挑位置的函数（不压住目标、站、别的小票和页面上的物件，尽量不压地图上的字）。
// 纯函数加一个信号，不碰 DOM。
import { signal } from '@preact/signals';
import { boardToScreen } from '../render/camera.ts';
import type { Camera } from '../render/camera.ts';
import type { TicketPoint } from '../render/scene.ts';
import { hasHan, textEm } from '../render/text-width.ts';
import { ticketReach } from './map-hit.ts';
import { placeLabels } from './map-layout.ts';
import type { Rect } from './map-layout.ts';

/** 便签说的东西：地图上的小票或站点，或者页面上带 data-part 的部件。 */
export type TipTarget =
  | { readonly kind: 'order'; readonly urgent: boolean }
  | { readonly kind: 'station' }
  | { readonly kind: 'part'; readonly part: string };

/**
 * 每张便签对应的目标，键是便签的 id。
 * 点订单、自动派单贴在小票旁边，变红的订单那一张贴在变红的小票旁边。
 * 其余提示贴在所用的价签、菜单或面板旁边。
 * 没有对应目标的 id 返回 null，便签贴在日程纸条旁边。
 */
export function tipTarget(id: string): TipTarget | null {
  switch (id) {
    case 'firstOrder':
    case 'autoDispatchOn':
      return { kind: 'order', urgent: false };
    case 'firstRedOrder':
      return { kind: 'order', urgent: true };
    case 'boardReady':
      return { kind: 'part', part: 'menu' };
    case 'canAddBay':
    case 'gateBusy':
      return { kind: 'station' };
    case 'dataClerk':
      return { kind: 'part', part: 'service-score' };
    case 'openOffice':
      return { kind: 'part', part: 'open-tag-1' };
    case 'businessOpened':
    case 'businessTrialPassed':
    case 'businessTrialFailed':
    case 'businessTierUnlocked':
    case 'businessDowngraded':
    case 'businessPaused':
      return { kind: 'part', part: 'tag-business' };
    case 'clock':
      return { kind: 'part', part: 'pause' };
    case 'harbor':
    case 'waterTown':
      return { kind: 'part', part: 'schedule' };
    case 'buildPad':
      return { kind: 'part', part: 'pad-forecast' };
    case 'transferStation':
      return { kind: 'part', part: 'transfer-build-mode' };
    case 'business':
      return { kind: 'part', part: 'business' };
    case 'procurement':
      return { kind: 'part', part: 'procurement' };
    case 'dispatchPlan':
      return { kind: 'part', part: 'dispatcher' };
    case 'operatingWeek':
      return { kind: 'part', part: 'operating-week' };
    case 'activities':
      return { kind: 'part', part: 'city-activities' };
    case 'maps':
      return { kind: 'part', part: 'map-picker' };
    default:
      return null;
  }
}

/** 便签上的字一个汉字占多宽，加上左右的内边距，设计像素。 */
const TIP_EM = 22;
const TIP_PAD = 36;
/** 便签最窄、最宽多少设计像素。 */
export const TIP_MIN_WIDTH = 204;
export const TIP_MAX_WIDTH = 304;
/** 便签折行的地方：逗号、句号、顿号、分号、冒号、叹号、问号之后。 */
const BREAK_AFTER = String.fromCodePoint(0xff0c, 0x3002, 0x3001, 0xff1b, 0xff1a, 0xff01, 0xff1f);

/**
 * 便签的宽度：十一个字以内一行写完，再长的折成几行，宽度刚好放得下最长的一段（一段到逗号或句号为止）。
 * 这样短的便签窄，贴在窄的地方也放得下，长的便签折在标点后面，不把一个词拆开。
 * 英文没有中文标点可以断开，一行写得完就按实际宽度，写不完直接用最宽的，让它少折几行。
 */
export function tipWidth(text: string): number {
  const clamp = (width: number): number => Math.min(TIP_MAX_WIDTH, Math.max(TIP_MIN_WIDTH, width));
  if (!hasHan(text)) return clamp(Math.ceil(textEm(text, 'SkyHand') * TIP_EM) + TIP_PAD + 4);
  const chars = [...text].length;
  const longest = Math.max(...text.split(new RegExp(`(?<=[${BREAK_AFTER}])`, 'u')).map((part) => [...part].length));
  const cells = chars <= 11 ? chars : longest;
  return clamp(cells * TIP_EM + TIP_PAD + 4);
}

/** 便签歪几度：按 id 取，每张便签总是歪同样的角度，不同的便签歪法不一样。 */
const TILTS: readonly number[] = [-2.2, 1.8, -1.2, 2.6, -2.8, 1.2, 2.2];

export function tipTilt(id: string): number {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TILTS[h % TILTS.length] ?? 1.6;
}

/** 订单便签要贴的地方：小票在窗口里的框，不能压的东西（站、别的小票），尽量不压的东西（地图上的字）。 */
export interface TipSpot {
  readonly anchor: Rect;
  readonly avoid: readonly Rect[];
  readonly soft: readonly Rect[];
}

/** 订单便签的位置，没有订单便签或者找不到小票时为 null。地图场景每帧更新。 */
export const tipSpot = signal<TipSpot | null>(null);

function sameRects(a: readonly Rect[], b: readonly Rect[]): boolean {
  return a.length === b.length && a.every((r, i) => r.x === b[i]?.x && r.y === b[i]?.y && r.w === b[i]?.w && r.h === b[i]?.h);
}

export function sameSpot(a: TipSpot | null, b: TipSpot | null): boolean {
  if (a === null || b === null) return a === b;
  return sameRects([a.anchor], [b.anchor]) && sameRects(a.avoid, b.avoid) && sameRects(a.soft, b.soft);
}

/**
 * 订单便签贴在哪张小票旁边。urgent 为假时贴最早的一张。
 * urgent 为真时便签说的是点订单提优先级，圈住的那张点了要有变化：还在待派，并且派单名次大于 1，
 * 按名次从小到大取第一张挂出来的小票。名次由 rankOf 给，从 1 起，和小票上标的是同一份，已经派出的订单没有名次。
 * 名次拿不到的不圈。没有可圈的返回 null，便签按没有目标的办法贴。
 * points 是票杆上等待中的小票在画板上的位置，订单 id 小的下单早。站和别的小票不能压，店名和片区名尽量不压。没有小票时返回 null。
 */
export function orderSpot(
  points: readonly TicketPoint[],
  camera: Camera,
  urgent: boolean,
  stations: readonly Rect[],
  texts: readonly Rect[],
  rankOf?: (order: number) => number | undefined,
): TipSpot | null {
  if (points.length === 0) return null;
  const sorted = [...points].sort((a, b) => a.order - b.order);
  let target = sorted[0] as TicketPoint;
  if (urgent) {
    let best: { point: TicketPoint; rank: number } | null = null;
    for (const point of sorted) {
      const rank = rankOf?.(point.order);
      if (rank !== undefined && rank > 1 && (best === null || rank < best.rank)) best = { point, rank };
    }
    if (best === null) return null;
    target = best.point;
  }
  const reach = ticketReach(camera);
  const box = (p: TicketPoint): Rect => {
    const at = boardToScreen(camera, p.x, p.y);
    return { x: at.x - reach, y: at.y - reach, w: 2 * reach, h: 2 * reach };
  };
  return {
    anchor: box(target),
    avoid: [...stations, ...sorted.filter((p) => p.order !== target.order).map(box)],
    soft: texts,
  };
}

/** 便签离目标的几档距离，窗口像素，紧贴的四个位置都放不下时由近到远试。菜单按钮下面有小结时要到第四、第五档才让得开。 */
const RINGS: readonly number[] = [24, 48, 90, 150, 230];

/**
 * 在目标旁边给一张 w 乘 h 的便签挑位置：先试目标的下方、上方、右边、左边，再试离开一段的八个方向，
 * 取第一个不压住目标和 avoid 的，也尽量不压 soft。位置夹在 bounds 里面。返回便签左上角在窗口里的位置。
 */
export function placeTip(w: number, h: number, anchor: Rect, avoid: readonly Rect[], soft: readonly Rect[], bounds: Rect, gap = 10, rings = RINGS): { left: number; top: number } {
  const placed = placeLabels([{ id: 0, anchor, w, h }], [anchor, ...avoid], bounds, gap, rings, soft)[0];
  return placed === undefined ? { left: anchor.x + anchor.w + gap, top: anchor.y } : { left: placed.x, top: placed.y };
}
