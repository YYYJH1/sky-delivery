// 充电站的画法：一块带充电位的小平台，充电的标记，选址时候选位置上的虚影，选中的圈。
// 充电站不是站点：平台是平的，没有站号，没有起降圈和风向袋，也没有站点的颜色，只用纸白和蓝黑。充电位是平台上的方格，不停放飞机，飞机充电时才落上去。
// 每个函数画在局部坐标的原点附近，原点在平台中心，调用者负责平移和旋转。纹理按需画（textures.ts），运行时只是精灵。
// 颜色只用传进来的色板，淡色靠降低不透明度得到。
import type { Theme } from '../look.ts';
import { SLOT_SIZE, slotOffsets, transferSize } from '../transfer.ts';
import { circle, fillWith, hatchCurrentPath, polyline, rect, strokeWith } from './ctx.ts';
import type { Ctx } from './ctx.ts';

/** 平台右下方排线阴影的偏移，和站点屋顶的阴影同一种做法。 */
export const PLATFORM_SHADOW = 3;
/** 平台纹理四周多留的边：阴影和描边。 */
export const PLATFORM_PAD = 6;
/** 选中的圈离平台边缘的距离，圈外的纸白衬边和折角要多留的边。 */
export const SELECT_GAP = 5;
export const SELECT_PAD = 11;

/** 闪电的轮廓，原点在中心，高约 11。充电的标记和空充电位上淡淡的印记用它。 */
const BOLT: readonly (readonly [number, number])[] = [
  [1.8, -5.6],
  [-2.8, 0.6],
  [-0.2, 0.6],
  [-1.8, 5.6],
  [2.8, -0.8],
  [0.2, -0.8],
];

/** 充电位上的四个角标：蓝黑，和站点屋顶上停机位的角标同样的画法，只是颜色相反。 */
function slotCorners(ctx: Ctx, theme: Theme, cx: number, alpha: number): void {
  const s = SLOT_SIZE / 2;
  const t = SLOT_SIZE * 0.3;
  ctx.beginPath();
  ctx.moveTo(cx - s, -s + t);
  ctx.lineTo(cx - s, -s);
  ctx.lineTo(cx - s + t, -s);
  ctx.moveTo(cx + s - t, -s);
  ctx.lineTo(cx + s, -s);
  ctx.lineTo(cx + s, -s + t);
  ctx.moveTo(cx + s, s - t);
  ctx.lineTo(cx + s, s);
  ctx.lineTo(cx + s - t, s);
  ctx.moveTo(cx - s + t, s);
  ctx.lineTo(cx - s, s);
  ctx.lineTo(cx - s, s - t);
  ctx.lineJoin = 'round';
  strokeWith(ctx, theme.pal.ink, 1.4, alpha, 'round');
}

/** 平台的画板外形：宽和高之外，阴影和描边要多留的边，纹理的大小和原点。 */
export function platformTexture(slots: number): { readonly w: number; readonly h: number; readonly ox: number; readonly oy: number } {
  const { w, h } = transferSize(slots);
  const pad = PLATFORM_PAD + PLATFORM_SHADOW;
  return { w: Math.ceil(w + 2 * pad), h: Math.ceil(h + 2 * pad), ox: Math.ceil(w / 2 + pad), oy: Math.ceil(h / 2 + pad) };
}

/**
 * 充电站的小平台：纸白的平板，蓝黑描边，右下方一块 45° 的排线阴影，板上两圈线表示台面，四角各一个小桩。
 * 台面上是充电位：每个一个纸白的方格，蓝黑的四个角标，格里一个淡淡的闪电。原点在平台中心。
 */
export function drawTransferPlatform(ctx: Ctx, theme: Theme, slots: number): void {
  const { pal } = theme;
  const { w, h } = transferSize(slots);
  const x = -w / 2;
  const y = -h / 2;
  // 排线阴影：偏移的整块，被平板盖住的部分看不到
  rect(ctx, x + PLATFORM_SHADOW, y + PLATFORM_SHADOW, w, h);
  hatchCurrentPath(ctx, pal, { x: x + PLATFORM_SHADOW, y: y + PLATFORM_SHADOW, w, h }, theme.hatchAlpha * 2.2, 1, 4);
  // 平板：填色相对线稿偏一点（套印）
  rect(ctx, x + 1, y + 0.8, w, h);
  fillWith(ctx, pal.paper);
  rect(ctx, x, y, w, h);
  strokeWith(ctx, pal.ink, 1.7);
  // 台面：里面一圈，比平板的底色深一点，充电位压在上面
  const inset = 3.6;
  rect(ctx, x + inset, y + inset, w - 2 * inset, h - 2 * inset);
  fillWith(ctx, pal.block, 0.9);
  ctx.lineJoin = 'miter';
  strokeWith(ctx, pal.ink, 0.9, 0.6);
  for (const [cx, cy] of [[x + 1.9, y + 1.9], [x + w - 1.9, y + 1.9], [x + 1.9, y + h - 1.9], [x + w - 1.9, y + h - 1.9]] as const) {
    circle(ctx, cx, cy, 1.1);
    fillWith(ctx, pal.ink);
  }
  for (const cx of slotOffsets(slots)) {
    rect(ctx, cx - SLOT_SIZE / 2, -SLOT_SIZE / 2, SLOT_SIZE, SLOT_SIZE);
    fillWith(ctx, pal.paper);
    slotCorners(ctx, theme, cx, 1);
    // 空着的充电位上淡淡的闪电：飞机落上去之后盖住它
    polyline(ctx, BOLT.map(([bx, by]) => [cx + bx, by] as const), true);
    fillWith(ctx, pal.ink, 0.28);
  }
}

/**
 * 选址时候选位置上的虚影：半透明的纸白底，蓝黑的虚线框，充电位只画角标。鼠标在上面时底更实，换成实线粗框。
 * 买不起的位置由精灵降低不透明度。原点在平台中心。
 */
export function drawTransferGhost(ctx: Ctx, theme: Theme, slots: number, hovered: boolean): void {
  const { pal } = theme;
  const { w, h } = transferSize(slots);
  rect(ctx, -w / 2, -h / 2, w, h);
  fillWith(ctx, pal.paper, hovered ? 0.96 : 0.74);
  ctx.lineJoin = 'miter';
  ctx.setLineDash(hovered ? [] : [7, 5]);
  strokeWith(ctx, pal.ink, hovered ? 2.6 : 1.7);
  ctx.setLineDash([]);
  for (const cx of slotOffsets(slots)) slotCorners(ctx, theme, cx, hovered ? 0.9 : 0.55);
}

/** 充电的标记：一个蓝黑的闪电，外面一圈纸白衬边，压在平台和地图上也看得清。原点在闪电中心。 */
export function drawChargeMark(ctx: Ctx, theme: Theme): void {
  const { pal } = theme;
  const bolt = BOLT.map(([bx, by]) => [bx * 1.15, by * 1.15] as const);
  polyline(ctx, bolt, true);
  ctx.lineJoin = 'round';
  strokeWith(ctx, pal.paper, 3.4);
  polyline(ctx, bolt, true);
  fillWith(ctx, pal.ink);
  strokeWith(ctx, pal.ink, 0.8);
}

/** 选中的充电站：平台外面一圈蓝黑的粗框，框外衬一圈纸白，四角再加折角，和选中站点屋顶的做法一样，只是小一号。原点在平台中心。 */
export function drawTransferSelection(ctx: Ctx, theme: Theme, slots: number): void {
  const { pal } = theme;
  const { w, h } = transferSize(slots);
  const x = -w / 2 - SELECT_GAP;
  const y = -h / 2 - SELECT_GAP;
  const bw = w + 2 * SELECT_GAP;
  const bh = h + 2 * SELECT_GAP;
  ctx.lineJoin = 'miter';
  ctx.strokeStyle = pal.paper;
  ctx.lineWidth = 6.4;
  ctx.strokeRect(x, y, bw, bh);
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 2.4;
  ctx.strokeRect(x, y, bw, bh);
  const arm = Math.min(11, bw / 3, bh / 3);
  ctx.lineWidth = 4;
  ctx.lineCap = 'square';
  ctx.beginPath();
  for (const [cx, cy, dx, dy] of [
    [x, y, 1, 1],
    [x + bw, y, -1, 1],
    [x, y + bh, 1, -1],
    [x + bw, y + bh, -1, -1],
  ] as const) {
    ctx.moveTo(cx + dx * arm, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * arm);
  }
  ctx.stroke();
}

/** 选中的圈的纹理大小和原点。 */
export function selectionTexture(slots: number): { readonly w: number; readonly h: number; readonly ox: number; readonly oy: number } {
  const { w, h } = transferSize(slots);
  const extent = SELECT_GAP + SELECT_PAD;
  return { w: Math.ceil(w + 2 * extent), h: Math.ceil(h + 2 * extent), ox: Math.ceil(w / 2 + extent), oy: Math.ceil(h / 2 + extent) };
}

/** 充电标记的纹理大小。 */
export const CHARGE_MARK_TEXTURE = { w: 16, h: 18, ox: 8, oy: 9 } as const;
