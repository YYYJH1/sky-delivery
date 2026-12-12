// 货运无人机的画法：比普通无人机大一号的四旋翼，机身下面一个长货箱，分三格，载几份就有几格装着货。
// 每个函数画在局部坐标的原点附近，机头朝上，调用者负责平移和旋转。纹理在运行时按需画（textures.ts），运行时只是精灵。
// 颜色只用传进来的色板，货箱用小票白，和普通无人机的货箱一样。
import { BASE_COLORS } from '../../content/palette.ts';
import type { Theme } from '../look.ts';
import { CARGO_POD, CARGO_ROTOR, podCells } from '../cargo-shape.ts';
import { circle, fillWith, polyline, rect, roundRect, strokeLine, strokeWith } from './ctx.ts';
import type { Ctx } from './ctx.ts';

/** 机身六边形的顶点：和普通无人机的机身差不多大，货运无人机大在旋翼拉开的机架和机身下的货箱上。 */
const BODY_POINTS: readonly (readonly [number, number])[] = [
  [0, -9],
  [5, -4.8],
  [5, 5.4],
  [3, 8.4],
  [-3, 8.4],
  [-5, 5.4],
  [-5, -4.8],
];
/** 机臂从机身的两侧伸到旋翼：起点的位置。 */
const ARM_FROM = { x: 3.6, y: 4.6 } as const;

/** 货运无人机的外轮廓，用于纸白衬边和影子。extra 是向外扩的宽度。 */
export function cargoDroneSilhouette(ctx: Ctx, color: string, extra: number): void {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      ctx.lineWidth = 3.6 + 2 * extra;
      ctx.beginPath();
      ctx.moveTo(sx * ARM_FROM.x, sy * ARM_FROM.y);
      ctx.lineTo(sx * CARGO_ROTOR.x, sy * CARGO_ROTOR.y);
      ctx.stroke();
      circle(ctx, sx * CARGO_ROTOR.x, sy * CARGO_ROTOR.y, CARGO_ROTOR.r + extra);
      ctx.fill();
    }
  }
  polyline(ctx, BODY_POINTS, true);
  ctx.lineWidth = 2 * extra;
  ctx.fill();
  if (extra > 0) ctx.stroke();
  roundRect(ctx, -CARGO_POD.halfWidth - extra, -CARGO_POD.halfLength - extra, 2 * (CARGO_POD.halfWidth + extra), 2 * (CARGO_POD.halfLength + extra), 2 + extra);
  ctx.fill();
}

export interface CargoDroneLook {
  readonly color: string;
  /** 装着货的格数，0 到 3，从机头一端的格起装。 */
  readonly load: number;
  /** 旋翼桨叶的相位，度。 */
  readonly spin: number;
  /** 外面一圈纸白衬边。停在停机位上的飞机没有衬边。 */
  readonly casing: boolean;
  /** 电量低：机背的圆顶变成蓝黑。 */
  readonly lowBattery: boolean;
}

/**
 * 货运无人机的货箱：外框是蓝黑的细线，空的格里是一层蓝黑的淡色，装着货的格是小票白，带蓝黑的十字封带。
 * 货箱在机臂和机身下面，比机身宽，机头机尾都露出来一截。
 */
function drawPod(ctx: Ctx, theme: Theme, load: number): void {
  const { pal } = theme;
  const w = CARGO_POD.halfWidth;
  roundRect(ctx, -w, -CARGO_POD.halfLength, 2 * w, 2 * CARGO_POD.halfLength, 2);
  fillWith(ctx, pal.paper);
  podCells().forEach(([from, to], i) => {
    const full = i < load;
    rect(ctx, -w + 0.7, from + 0.7, 2 * w - 1.4, to - from - 1.4);
    if (full) fillWith(ctx, BASE_COLORS.slip);
    else fillWith(ctx, pal.ink, 0.1);
    if (!full) return;
    ctx.beginPath();
    ctx.moveTo(-w + 0.7, (from + to) / 2);
    ctx.lineTo(w - 0.7, (from + to) / 2);
    ctx.moveTo(0, from + 0.7);
    ctx.lineTo(0, to - 0.7);
    strokeWith(ctx, theme.slipInk, 0.9, 0.7);
  });
  roundRect(ctx, -w, -CARGO_POD.halfLength, 2 * w, 2 * CARGO_POD.halfLength, 2);
  strokeWith(ctx, pal.ink, 1.35);
  ctx.beginPath();
  for (const [, to] of podCells().slice(0, -1)) {
    ctx.moveTo(-w, to);
    ctx.lineTo(w, to);
  }
  strokeWith(ctx, pal.ink, 1, 0.8);
}

/** 俯视的货运无人机，原点在机身中心，机头朝上。比 drawDrone 的普通无人机大一号。 */
export function drawCargoDrone(ctx: Ctx, theme: Theme, look: CargoDroneLook): void {
  const { pal } = theme;
  const ink = pal.ink;
  if (look.casing) cargoDroneSilhouette(ctx, pal.paper, 1.9);
  drawPod(ctx, theme, look.load);
  // 机臂
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) strokeLine(ctx, sx * ARM_FROM.x, sy * ARM_FROM.y, sx * CARGO_ROTOR.x, sy * CARGO_ROTOR.y, ink, 3.1, 1, 'round');
  // 旋翼：纸白的盘，蓝黑细圈，两叶桨，桨毂。四个旋翼的桨叶角度不同
  let k = 0;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const cx = sx * CARGO_ROTOR.x;
      const cy = sy * CARGO_ROTOR.y;
      const ang = ((look.spin + 38 + 47 * k) * Math.PI) / 180;
      k += 1;
      const bx = 5.6 * Math.cos(ang);
      const by = 5.6 * Math.sin(ang);
      circle(ctx, cx, cy, CARGO_ROTOR.r);
      fillWith(ctx, pal.paper);
      strokeWith(ctx, ink, 1.25);
      strokeLine(ctx, cx - bx, cy - by, cx + bx, cy + by, ink, 1.8, 0.62, 'round');
      circle(ctx, cx, cy, 1.6);
      fillWith(ctx, ink);
    }
  }
  // 机身：站点颜色，填色相对线稿偏一点（套印）
  ctx.save();
  ctx.translate(0.6, 0.5);
  polyline(ctx, BODY_POINTS, true);
  fillWith(ctx, look.color);
  ctx.restore();
  polyline(ctx, BODY_POINTS, true);
  ctx.lineJoin = 'round';
  strokeWith(ctx, ink, 1.55);
  // 机头的折线，机背的圆顶，机尾的一道线
  ctx.beginPath();
  ctx.moveTo(-3.2, -3.8);
  ctx.lineTo(0, -6.8);
  ctx.lineTo(3.2, -3.8);
  ctx.lineJoin = 'round';
  strokeWith(ctx, pal.paper, 1.6, 1, 'round');
  circle(ctx, 0, 1.6, 2.1);
  fillWith(ctx, look.lowBattery ? ink : pal.paper);
  strokeWith(ctx, ink, 0.95);
  strokeLine(ctx, -2.6, 6.6, 2.6, 6.6, ink, 1.15, 0.7);
}

/** 影子：与货运无人机同轮廓的色块，原点在机身中心。偏移和不透明度由精灵决定。 */
export function drawCargoDroneShadow(ctx: Ctx, theme: Theme): void {
  cargoDroneSilhouette(ctx, theme.shadowColor, 0);
}
