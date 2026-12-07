// 地面配送的画法：小型无人配送车，地面站的小标记，只有车送得进去的收货点的小标记。
// 每个函数画在局部坐标的原点附近，调用者负责平移和旋转。纹理在启动时画一次（textures.ts），运行时只是精灵。
// 颜色只用传进来的色板，淡色靠降低不透明度得到。
import type { Theme } from '../look.ts';
import { circle, fillWith, polyline, roundRect, strokeLine, strokeWith } from './ctx.ts';
import type { Ctx } from './ctx.ts';

/** 车身的半宽和半长，车头朝上（-y）。 */
const BODY_HALF_WIDTH = 6.5;
const BODY_HALF_LENGTH = 12;
const BODY_RADIUS = 3.4;
/** 车身外面一圈纸白衬边的宽度，和飞机一样。 */
const CASING = 1.9;

export interface VehicleLook {
  readonly color: string;
  /** 车顶的货箱数，0 到 2。 */
  readonly cargo: number;
}

/** 车顶的货箱：小票白的方块，蓝黑描边，一个箱子画十字封带。 */
function roofBox(ctx: Ctx, theme: Theme, x: number, y: number, w: number, h: number): void {
  roundRect(ctx, x, y, w, h, 1.1);
  fillWith(ctx, theme.pal.slip);
  strokeWith(ctx, theme.slipInk, 1.25);
  strokeLine(ctx, x, y + h / 2, x + w, y + h / 2, theme.slipInk, 1, 0.7);
  strokeLine(ctx, x + w / 2, y, x + w / 2, y + h, theme.slipInk, 1, 0.7);
}

/**
 * 俯视的小型无人配送车，原点在车身中心，车头朝上，13 像素宽、24 像素长。
 * 四个轮子露在车身两侧，车头有一块挡风玻璃，车顶空着，载货时车顶放一个或两个小箱。
 */
export function drawVehicle(ctx: Ctx, theme: Theme, look: VehicleLook): void {
  const { pal } = theme;
  const ink = pal.ink;
  roundRect(ctx, -BODY_HALF_WIDTH - CASING, -BODY_HALF_LENGTH - CASING, 2 * (BODY_HALF_WIDTH + CASING), 2 * (BODY_HALF_LENGTH + CASING), BODY_RADIUS + CASING);
  fillWith(ctx, pal.paper);
  for (const sx of [-1, 1]) {
    for (const [from, to] of [[-8.8, -3.6], [3.6, 8.8]] as const) strokeLine(ctx, sx * 6.6, from, sx * 6.6, to, ink, 2.6);
  }
  // 车身：站点颜色，填色相对线稿偏一点（套印）
  ctx.save();
  ctx.translate(0.55, 0.45);
  roundRect(ctx, -BODY_HALF_WIDTH, -BODY_HALF_LENGTH, 2 * BODY_HALF_WIDTH, 2 * BODY_HALF_LENGTH, BODY_RADIUS);
  fillWith(ctx, look.color);
  ctx.restore();
  roundRect(ctx, -BODY_HALF_WIDTH, -BODY_HALF_LENGTH, 2 * BODY_HALF_WIDTH, 2 * BODY_HALF_LENGTH, BODY_RADIUS);
  strokeWith(ctx, ink, 1.45);
  // 车头的挡风玻璃和尾部的一道窗线
  polyline(ctx, [[-4.3, -4.4], [-3.5, -9.4], [3.5, -9.4], [4.3, -4.4]], true);
  fillWith(ctx, pal.paper);
  ctx.lineJoin = 'round';
  strokeWith(ctx, ink, 0.9);
  strokeLine(ctx, -3.6, 9.6, 3.6, 9.6, ink, 1.1, 0.7);
  for (const sx of [-1, 1]) {
    circle(ctx, sx * 3.8, -11.1, 0.85);
    fillWith(ctx, pal.paper);
  }
  // 车顶的货箱
  if (look.cargo === 1) roofBox(ctx, theme, -4.6, -1.8, 9.2, 9);
  else if (look.cargo >= 2) {
    roofBox(ctx, theme, -5.7, -1.6, 5.1, 8.6);
    roofBox(ctx, theme, 0.6, -1.6, 5.1, 8.6);
  }
}

/**
 * 地面站的小标记：纸白的方牌，蓝黑描边，牌上一辆蓝黑的小车。画在路边，不压在路上。原点在牌的中心，18 像素见方。
 */
export function drawGroundStation(ctx: Ctx, theme: Theme): void {
  const { pal } = theme;
  roundRect(ctx, -9, -9, 18, 18, 3);
  fillWith(ctx, pal.paper);
  strokeWith(ctx, pal.ink, 1.4);
  roundRect(ctx, -3.3, -5.8, 6.6, 11.6, 1.9);
  fillWith(ctx, pal.ink);
  roundRect(ctx, -2.1, -4.5, 4.2, 2.8, 0.8);
  fillWith(ctx, pal.paper);
}

/**
 * 广场内收货点的小标记：纸白的圆，蓝黑的圈和圆心，圈外四个短刻度，像一个靶位。原点在圆心，23 像素见方。
 * 它不是屋顶上的接收垫：这个点落在限飞区里，只有车到得了。
 */
export function drawGroundDrop(ctx: Ctx, theme: Theme): void {
  const { pal } = theme;
  circle(ctx, 0, 0, 7.6);
  fillWith(ctx, pal.paper);
  strokeWith(ctx, pal.ink, 1.4);
  circle(ctx, 0, 0, 2.7);
  fillWith(ctx, pal.ink);
  for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
    strokeLine(ctx, dx * 8.8, dy * 8.8, dx * 11, dy * 11, pal.ink, 1.4, 1, 'round');
  }
}

/**
 * 选中的地面站：小标记外面一圈蓝黑的粗圈，圈外衬一圈纸白，压在街区上也看得出来。原点在圈心，34 像素见方。
 */
export function drawGroundSelection(ctx: Ctx, theme: Theme): void {
  const { pal } = theme;
  circle(ctx, 0, 0, 13.5);
  strokeWith(ctx, pal.paper, 7);
  circle(ctx, 0, 0, 13.5);
  strokeWith(ctx, pal.ink, 2.6);
}
