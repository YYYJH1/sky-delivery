// 站点屋顶上的三种装饰：风向袋、鸽笼、晾衣绳，由站长手册换来。
// 原点是装饰的左上角，和盆栽、灯串、条纹遮阳棚、信号旗在同一个位置（屋顶右上角，停机位上方的空地）：
// 宽不超过 24 像素，从原点上方 2 像素到下方 9 像素。画在小票白上的线用 slipInk，夜间不变。
import { circle, fillWith, polyline, rect, strokeLine, strokeWith } from './ctx.ts';
import type { Ctx } from './ctx.ts';
import type { Theme } from '../look.ts';

/** 装饰占的宽度，像素。 */
export const DECORATION_WIDTH = 24;

/** 沿锥的上下两条边取一点，t 从锥口 0 到锥尾 1。 */
function sockEdge(x: number, y: number, t: number): { top: number; bottom: number; at: number } {
  return { at: x + 2.8 + t * 19.4, top: y - 1.7 + t * 2.3, bottom: y + 3.7 - t * 1.4 };
}

/**
 * 风向袋：一根杆立在小底座上，杆顶挂着顺风飘开的锥形袋，琥珀和小票白的横条相间。
 * 屋顶上本来就有一个小风向袋，这一个更大，有自己的杆，颜色不同。
 */
export function drawWindsockDecoration(ctx: Ctx, theme: Theme, x: number, y: number): void {
  const { pal, slipInk } = theme;
  rect(ctx, x + 1, y - 2, 1.8, 10.4);
  fillWith(ctx, pal.ink);
  rect(ctx, x - 0.4, y + 6.4, 5, 2);
  fillWith(ctx, pal.ink);
  const cuts = [0, 0.26, 0.52, 0.78, 1];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = sockEdge(x, y, cuts[i] as number);
    const b = sockEdge(x, y, cuts[i + 1] as number);
    polyline(ctx, [[a.at, a.top], [b.at, b.top], [b.at, b.bottom], [a.at, a.bottom]], true);
    fillWith(ctx, i % 2 === 0 ? pal.amber : pal.slip);
  }
  const mouth = sockEdge(x, y, 0);
  const tail = sockEdge(x, y, 1);
  polyline(ctx, [[mouth.at, mouth.top], [tail.at, tail.top], [tail.at, tail.bottom], [mouth.at, mouth.bottom]], true);
  strokeWith(ctx, slipInk, 0.8);
}

/**
 * 鸽笼：两根短腿撑着一个带竖条的笼子，蓝黑的尖屋顶，笼子右边站着一只鸽子。
 * 笼身和鸽子是小票白，竖条和轮廓是蓝黑。屋顶用蓝黑，在任何一种站点颜色上都分得开。
 */
export function drawDovecoteDecoration(ctx: Ctx, theme: Theme, x: number, y: number): void {
  const { pal, slipInk } = theme;
  for (const legX of [x + 5.8, x + 14.8]) {
    rect(ctx, legX, y + 6.8, 1.8, 2.2);
    fillWith(ctx, pal.ink);
  }
  rect(ctx, x + 3.8, y + 1.8, 15.2, 5.2);
  fillWith(ctx, pal.slip);
  strokeWith(ctx, slipInk, 0.9);
  for (const barX of [x + 7.6, x + 11.4, x + 15.2]) strokeLine(ctx, barX, y + 2, barX, y + 6.8, slipInk, 0.7);
  polyline(ctx, [[x + 2, y + 2.2], [x + 11.4, y - 1.8], [x + 20.8, y + 2.2]], true);
  fillWith(ctx, pal.ink);
  // 鸽子：小票白的椭圆身子，圆头，蓝黑的一点尾巴
  polyline(ctx, [[x + 20.2, y + 5.4], [x + 19.4, y + 4.2], [x + 20.9, y + 4.6]], true);
  fillWith(ctx, pal.ink);
  ctx.beginPath();
  ctx.ellipse(x + 21.8, y + 5.8, 1.7, 1.1, -0.2, 0, Math.PI * 2);
  fillWith(ctx, pal.slip);
  strokeWith(ctx, slipInk, 0.6);
  circle(ctx, x + 23.2, y + 4.6, 0.9);
  fillWith(ctx, pal.slip);
  strokeWith(ctx, slipInk, 0.6);
}

/**
 * 晾衣绳：两根杆撑着一条微微下垂的绳，绳上挂四件大小不同的衣物，用小票白、琥珀、球场绿和蓝黑，不用红色。
 * 每件衣物有一圈细的蓝黑边，站点颜色和衣物同色时也分得开。
 */
export function drawClotheslineDecoration(ctx: Ctx, theme: Theme, x: number, y: number): void {
  const { pal } = theme;
  for (const poleX of [x + 0.6, x + 22]) {
    rect(ctx, poleX, y - 1.6, 1.4, 9.8);
    fillWith(ctx, pal.ink);
  }
  ctx.beginPath();
  ctx.moveTo(x + 2, y - 1);
  ctx.quadraticCurveTo(x + 12, y + 1.4, x + 22, y - 1);
  strokeWith(ctx, pal.ink, 0.8);
  const colors = [pal.slip, pal.amber, pal.green, pal.ink];
  const xs = [3.8, 8.6, 13.4, 18];
  const widths = [3.8, 4.2, 3.4, 3.2];
  const heights = [5.2, 3.8, 4.8, 3.4];
  for (let i = 0; i < 4; i++) {
    const left = x + (xs[i] as number);
    // 衣物挂在绳上：绳在这一段的高度近似取抛物线
    const t = ((xs[i] as number) + (widths[i] as number) / 2 - 2) / 20;
    const sag = 4 * t * (1 - t) * 1.2;
    rect(ctx, left, y - 1 + sag + 0.2, widths[i] as number, heights[i] as number);
    fillWith(ctx, colors[i] as string);
    strokeWith(ctx, pal.ink, 0.5);
  }
}
