// 窄条界面：窗口又宽又矮时，整套界面换成一条。用在贴着屏幕底边的桌面版，也用在被玩家压矮的浏览器窗口。
// 这里定什么形状算窄条，字和按钮多大，地图占哪一段，镜头对着哪里。纯函数，不碰 DOM。
// 部件在 strip-panel.tsx，样式在 strip.css。桌面版的窗口怎样贴边由外壳决定。
//
// 地图不整张放进来：老街在画板上有 1200 高，压进 270 高的窄条里楼和字都看不清。所以缩放按窄条的高度定死，
// 上下只看见 STRIP_REACH 高的一段，滚轮和拖动把镜头挪到别处，默认对着有站点的地方。
import { MAX_ZOOM, snapToDevice, visibleBoardRect } from '../render/camera.ts';
import type { Camera } from '../render/camera.ts';
import { clamp } from '../render/geometry.ts';
import type { Rect, Vec } from '../render/geometry.ts';

/** 高度到这个数就不算窄条，画完整的界面。桌面版里窄条最高 440，总在它以内。 */
export const STRIP_MAX_HEIGHT = 460;
/** 宽至少是高的这么多倍，并且不低于 STRIP_MIN_WIDTH。手机横过来的屏幕达不到这个宽度。 */
export const STRIP_RATIO = 2.4;
export const STRIP_MIN_WIDTH = 1000;

/** 界面按这个高度画，别的高度等比缩放，夹在两个倍数之间：最矮的窄条里字也有 12 像素。 */
export const STRIP_DESIGN_HEIGHT = 270;
const STRIP_SCALE = [0.82, 1.63] as const;

/** 左右两栏的宽，设计高度下的像素。中间是地图。 */
export const STRIP_LEFT = 262;
export const STRIP_RIGHT = 312;

/** 窄条里上下能看见多高的一段地图，画板单位。 */
export const STRIP_REACH = 640;

/** 这个形状的窗口用不用窄条界面。桌面版贴在屏幕底边的窗口一定用，不看形状，见 state.ts 的 windowViewFor。 */
export function isStrip(width: number, height: number): boolean {
  return height < STRIP_MAX_HEIGHT && width >= STRIP_MIN_WIDTH && width >= height * STRIP_RATIO;
}

/** 窄条里字和按钮的缩放，只跟高度有关。 */
export function stripScale(height: number): number {
  return clamp(height / STRIP_DESIGN_HEIGHT, STRIP_SCALE[0], STRIP_SCALE[1]);
}

/** 地图占窄条的哪一段，镜头中心对着画板上的哪一点。 */
export interface StripPane {
  /** 左右两栏的宽，窗口里的像素。 */
  readonly left: number;
  readonly right: number;
  readonly focus: Vec;
}

export function stripPane(scale: number, focus: Vec): StripPane {
  return { left: STRIP_LEFT * scale, right: STRIP_RIGHT * scale, focus };
}

export interface StripWindow {
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
}

function zoomOf(height: number): number {
  return Math.min(MAX_ZOOM, height / STRIP_REACH);
}

function axis(at: number, start: number, size: number, seen: number): number {
  return size <= seen ? start + size / 2 : clamp(at, start + seen / 2, start + size - seen / 2);
}

/**
 * 镜头中心最远能挪到哪里：地图比看得见的一段大，地图的边就不离开这一段的边。地图小的方向居中，挪不动。
 * content 是地图的范围，画板坐标。
 */
export function clampFocus(content: Rect, view: StripWindow, pane: StripPane): Vec {
  const zoom = zoomOf(view.height);
  const seenWidth = Math.max(1, view.width - pane.left - pane.right) / zoom;
  return { x: axis(pane.focus.x, content.x, content.w, seenWidth), y: axis(pane.focus.y, content.y, content.h, view.height / zoom) };
}

/** 窄条的镜头：缩放只跟窗口高度有关，中心对着 pane.focus，挪出地图的边时收回来。 */
export function stripCamera(content: Rect, view: StripWindow, pane: StripPane): Camera {
  const scale = zoomOf(view.height);
  const at = clampFocus(content, view, pane);
  const middle = pane.left + Math.max(1, view.width - pane.left - pane.right) / 2;
  return { scale, x: snapToDevice(middle - at.x * scale, view.dpr), y: snapToDevice(view.height / 2 - at.y * scale, view.dpr) };
}

/** 镜头挪到头的各处，窗口一共会看到画板上的哪一块。地图的底层一次铺够，拖动的时候不用再画。 */
export function stripCover(content: Rect, view: StripWindow, pane: StripPane): Rect {
  const corner = (x: number, y: number): Rect => visibleBoardRect(stripCamera(content, view, { ...pane, focus: { x, y } }), view.width, view.height);
  const a = corner(content.x, content.y);
  const b = corner(content.x + content.w, content.y + content.h);
  return { x: a.x, y: a.y, w: b.x + b.w - a.x, h: b.y + b.h - a.y };
}

/** 拖动或滚轮让地图在窗口里挪了 (dx, dy) 像素之后，镜头中心对着哪里。地图往右挪，镜头就往左看。 */
export function panFocus(content: Rect, view: StripWindow, pane: StripPane, dx: number, dy: number): Vec {
  const zoom = zoomOf(view.height);
  const from = clampFocus(content, view, pane);
  return clampFocus(content, view, { ...pane, focus: { x: from.x - dx / zoom, y: from.y - dy / zoom } });
}

/** 右栏现在放什么。 */
export type StripBody = 'title' | 'elsewhere' | 'demoEnd' | 'station' | 'dayEnd' | 'opening' | 'live' | 'summary' | 'idle';

export interface StripFacts {
  /** 停在标题画面：刚打开程序，还没有开始。 */
  readonly title: boolean;
  /** 开着一页只有完整界面才画得下的东西。 */
  readonly elsewhere: boolean;
  /** 试玩版已经走完，日结小票也收起了。 */
  readonly demoEnd: boolean;
  /** 玩家点选了一座站点。 */
  readonly picked: boolean;
  readonly dayEnd: boolean;
  /** 开局的几张订单还没有都送完，自动派单没有打开，要玩家自己点订单。 */
  readonly opening: boolean;
  /** 高峰进行中，有各片区的结果可写。 */
  readonly live: boolean;
  /** 高峰刚结束，小结送出来的十几秒。 */
  readonly summary: boolean;
  /** 价签已经开放，没有点选站点时也有一座可以买东西的站点。 */
  readonly shop: boolean;
}

/**
 * 右栏一次只放一样。玩家自己点开的站点排在日结和高峰前面，点「关闭」就换回来。
 * 平时没有事要说时放可以购买的几项，买东西不用先找站点。
 */
export function stripBody(facts: StripFacts): StripBody {
  if (facts.title) return 'title';
  if (facts.elsewhere) return 'elsewhere';
  if (facts.demoEnd) return 'demoEnd';
  if (facts.picked) return 'station';
  if (facts.dayEnd) return 'dayEnd';
  if (facts.opening) return 'opening';
  if (facts.live) return 'live';
  if (facts.summary) return 'summary';
  return facts.shop ? 'station' : 'idle';
}
