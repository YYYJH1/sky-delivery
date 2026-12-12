// 航线回放的叠加层：一场高峰的各趟航线和取消订单的小叉，叠在地图上。这个文件只有数据的形状和纯函数，
// 画到屏幕上的部分在 map-renderer.ts。坐标由调用者给，同一份数据里用同一种坐标（世界坐标或画板坐标），这里不换算。
import type { Vec } from './geometry.ts';

/**
 * 一趟航线：依次连起起飞的站、取餐的店和送达的楼，回站那一段不画。
 * late[i] 为真时，第 i 段（points[i] 到 points[i + 1]）画成虚线，也就是这一段送达的订单超时了。
 */
export interface OverlayLine {
  /** 起飞站的颜色序号，同站点的颜色：站的编号按序取，起降点用最后一种。 */
  readonly color: number;
  readonly points: readonly Vec[];
  readonly late: readonly boolean[];
  /** 画出这一趟的时刻，游戏步。 */
  readonly at: number;
}

/** 取消的订单留在楼上的小叉。 */
export interface OverlayCross {
  readonly x: number;
  readonly y: number;
  /** 画出小叉的时刻，游戏步。 */
  readonly at: number;
}

export interface RouteOverlay {
  readonly lines: readonly OverlayLine[];
  readonly crosses: readonly OverlayCross[];
  /** 一趟航线从开始画到画完用多少游戏步。 */
  readonly reveal: number;
}

/** 回看进行到哪一刻：叠加层加上当前的游戏步。 */
export interface RouteFrame {
  readonly overlay: RouteOverlay;
  readonly step: number;
}

/** 折线上画出来的一小段。late 为真时画成虚线。 */
export interface OverlayRun {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly late: boolean;
}

/** 在 step 这一刻，一趟航线画出的比例，0 到 1：到 at 才开始画，用 reveal 步画完。reveal 不大于 0 时一到 at 就整条画出。 */
export function revealFraction(at: number, reveal: number, step: number): number {
  if (step < at) return 0;
  if (!(reveal > 0)) return 1;
  return Math.min(1, (step - at) / reveal);
}

/**
 * 折线从起点画到总长度的 fraction（0 到 1）为止，按段切开：画满的段原样给出，最后一段只给画到的那一截。
 * 虚线的段从它自己的起点画起，所以一段慢慢画出来时已经画出的虚线不会挪动。长度为零的段不给。
 */
export function revealRuns(points: readonly Vec[], late: readonly boolean[], fraction: number): OverlayRun[] {
  const runs: OverlayRun[] = [];
  if (!(fraction > 0) || points.length < 2) return runs;
  const lengths: number[] = [];
  let total = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i] as Vec;
    const b = points[i + 1] as Vec;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    lengths.push(length);
    total += length;
  }
  if (total <= 0) return runs;
  let left = Math.min(1, fraction) * total;
  for (let i = 0; i + 1 < points.length && left > 1e-9; i++) {
    const a = points[i] as Vec;
    const b = points[i + 1] as Vec;
    const length = lengths[i] as number;
    if (length <= 0) continue;
    const share = Math.min(1, left / length);
    runs.push({ x0: a.x, y0: a.y, x1: a.x + (b.x - a.x) * share, y1: a.y + (b.y - a.y) * share, late: late[i] === true });
    left -= length;
  }
  return runs;
}

/** 小叉的四个端点：左上到右下、右上到左下两笔，半臂长 arm。 */
export function crossStrokes(x: number, y: number, arm: number): readonly [readonly [number, number, number, number], readonly [number, number, number, number]] {
  return [
    [x - arm, y - arm, x + arm, y + arm],
    [x + arm, y - arm, x - arm, y + arm],
  ];
}
