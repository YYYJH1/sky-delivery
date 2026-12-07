// 调度策略卡背面示意的画法：把 card-demo.ts 算出的某一帧画在画布上。
// 小票、无人机、站点屋顶、票杆和雨棚、收货点、送达的记号都直接用地图上的画法（render/draw/objects.ts），
// 这里只负责摆放：纸色的底，收货点的屋顶，航线，计时条，序号，金额。画布的上下文由调用者给，不碰 DOM。
import type { ColorName } from '../content/palette.ts';
import { circle, fillWith, rect, roundRect, strokeLine, strokeWith } from '../render/draw/ctx.ts';
import type { Ctx } from '../render/draw/ctx.ts';
import { drawAwning, drawDestination, drawDrone, drawDroneShadow, drawLateMark, drawOnTimeMark, drawRail, drawStationRoof, drawTicket } from '../render/draw/objects.ts';
import type { Theme } from '../render/look.ts';
import { createRand } from './seeded.ts';
import { AMOUNT_BASELINE, AWNING_DEPTH, DEMO_HEIGHT, DEMO_WIDTH, DRONE_SCALE, PAD_ROOF_HEIGHT, PAD_ROOF_WIDTH, RAIL_DROP, SHOP_ROOF_HEIGHT, STATION_HEIGHT, STATION_WIDTH, TICKET_SCALE, amountText, railEnd } from './card-demo.ts';
import type { DemoFrame, DemoScript, FrameTicket } from './card-demo.ts';

/** 画布上用到的三种字体：手写体画序号，点阵体画金额（和热敏小票上的字一样），宋体画站号。字体名要先载入。 */
export interface DemoFonts {
  readonly hand: string;
  readonly pixel: string;
  readonly serif: string;
}

function colorOf(theme: Theme, name: ColorName): string {
  return theme.pal[name];
}

/** 一个圈起来的序号：纸白的底，手画的圈，手写体的数字。(x, y) 是圆心。 */
function drawBadge(ctx: Ctx, theme: Theme, fonts: DemoFonts, x: number, y: number, text: string): void {
  const radius = 6.6;
  const phase = text.charCodeAt(0) * 1.7;
  ctx.save();
  ctx.translate(x, y);
  circle(ctx, 0, 0, radius + 0.4);
  fillWith(ctx, theme.pal.paper, 0.94);
  ctx.beginPath();
  const steps = 28;
  for (let i = 0; i <= steps; i++) {
    const k = i / steps;
    const a = -2.3 + k * Math.PI * 2 * 1.07;
    const r = radius + 0.4 * Math.sin(a * 2 + phase) + 0.2 * k;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r * 0.97;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  strokeWith(ctx, theme.pal.ink, 1.15, 1, 'round');
  ctx.font = `12px ${fonts.hand}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = theme.pal.ink;
  ctx.fillText(text, 0, 4.1);
  ctx.restore();
}

/** 金额用 12 像素的点阵字，和热敏小票上的字一样，居中，基线对齐。 */
function setAmountFont(ctx: Ctx, fonts: DemoFonts): void {
  ctx.font = `12px ${fonts.pixel}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
}

/** 小票下面的金额：点阵字，外面描一圈纸白，航线压在下面也看得清。(x, y) 是文字基线的中点。 */
function drawAmountNote(ctx: Ctx, theme: Theme, fonts: DemoFonts, x: number, y: number, amount: number): void {
  const text = amountText(amount);
  ctx.save();
  setAmountFont(ctx, fonts);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = theme.pal.paper;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = theme.pal.ink;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** 送到的收货点上写的金额：一条小票白的纸条，热敏黑的点阵字，超时送到的纸条描红边。(x, y) 是纸条的中心。 */
function drawAmountSlip(ctx: Ctx, theme: Theme, fonts: DemoFonts, x: number, y: number, amount: number, late: boolean): void {
  const text = amountText(amount);
  ctx.save();
  setAmountFont(ctx, fonts);
  const width = Math.ceil(ctx.measureText(text).width) + 5;
  const height = 13;
  roundRect(ctx, x - width / 2, y - height / 2, width, height, 1.5);
  fillWith(ctx, theme.pal.slip);
  strokeWith(ctx, late ? theme.pal.red : theme.pal.ink, late ? 1.5 : 1);
  ctx.fillStyle = theme.pal.therm;
  ctx.fillText(text, x, y + 4);
  ctx.restore();
}

/** 手画的虚线框：四边略有起伏，圈住一个片区的收货点。 */
function drawRing(ctx: Ctx, theme: Theme, x: number, y: number, w: number, h: number, seed: number): void {
  const rand = createRand(seed);
  const wobble = (): number => (rand() - 0.5) * 1.6;
  const pts: [number, number][] = [];
  const side = (x0: number, y0: number, x1: number, y1: number): void => {
    const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / 14));
    for (let i = 0; i < n; i++) pts.push([x0 + ((x1 - x0) * i) / n + wobble(), y0 + ((y1 - y0) * i) / n + wobble()]);
  };
  side(x, y, x + w, y);
  side(x + w, y, x + w, y + h);
  side(x + w, y + h, x, y + h);
  side(x, y + h, x, y);
  ctx.save();
  ctx.beginPath();
  pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  ctx.closePath();
  ctx.setLineDash([5, 3.5]);
  strokeWith(ctx, theme.pal.ink, 1.3, 0.85, 'round');
  ctx.restore();
}

/** 收货点所在的屋顶：街区灰，蓝黑细边，片区着色时盖一层同色的淡色。 */
function drawPadRoof(ctx: Ctx, theme: Theme, x: number, y: number, hue: ColorName | undefined): void {
  rect(ctx, x - PAD_ROOF_WIDTH / 2, y - PAD_ROOF_HEIGHT / 2, PAD_ROOF_WIDTH, PAD_ROOF_HEIGHT);
  fillWith(ctx, theme.pal.block);
  if (hue !== undefined) {
    rect(ctx, x - PAD_ROOF_WIDTH / 2, y - PAD_ROOF_HEIGHT / 2, PAD_ROOF_WIDTH, PAD_ROOF_HEIGHT);
    fillWith(ctx, colorOf(theme, hue), 0.3);
  }
  rect(ctx, x - PAD_ROOF_WIDTH / 2, y - PAD_ROOF_HEIGHT / 2, PAD_ROOF_WIDTH, PAD_ROOF_HEIGHT);
  strokeWith(ctx, theme.pal.ink, 1);
}

/** 一家店的门面：店顶，雨棚，票杆。 */
function drawShopFront(ctx: Ctx, theme: Theme, x: number, y: number, end: number): void {
  const top = y - RAIL_DROP - SHOP_ROOF_HEIGHT;
  rect(ctx, x + 1, top, end - x - 2, SHOP_ROOF_HEIGHT);
  fillWith(ctx, theme.pal.block);
  rect(ctx, x + 1, top, end - x - 2, SHOP_ROOF_HEIGHT);
  strokeWith(ctx, theme.pal.ink, 1);
  drawAwning(ctx, theme, x + 1, y - RAIL_DROP, end - x - 2, AWNING_DEPTH);
  drawRail(ctx, theme, x + 3, y, end - 3);
}

function drawTicketAt(ctx: Ctx, theme: Theme, fonts: DemoFonts, ticket: FrameTicket): void {
  if (ticket.scale <= 0.02) return;
  ctx.save();
  ctx.translate(ticket.x, ticket.y);
  ctx.rotate((ticket.tilt * Math.PI) / 180);
  ctx.scale(ticket.scale * TICKET_SCALE, ticket.scale * TICKET_SCALE);
  drawTicket(ctx, theme, { edge: colorOf(theme, ticket.edge), state: ticket.state, bar: Math.round(ticket.bar) });
  ctx.restore();
  if (ticket.label !== null && ticket.scale >= 0.95) drawBadge(ctx, theme, fonts, ticket.x, ticket.y + 29 * TICKET_SCALE * 0.82, ticket.label);
  if (ticket.amount !== null && ticket.scale >= 0.95) drawAmountNote(ctx, theme, fonts, ticket.x, ticket.y + AMOUNT_BASELINE, ticket.amount);
  if (ticket.wait !== null) {
    const cy = ticket.y + 10.5 * TICKET_SCALE;
    circle(ctx, ticket.x, cy, 15);
    strokeWith(ctx, theme.pal.ink, 1.1, 0.28);
    ctx.beginPath();
    ctx.arc(ticket.x, cy, 15, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ticket.wait);
    strokeWith(ctx, theme.pal.ink, 2, 0.9, 'round');
  }
}

/** 把一帧画在 (0, 0) 到 (DEMO_WIDTH, DEMO_HEIGHT) 的范围里。画布的变换由调用者设好。 */
export function drawDemoFrame(ctx: Ctx, theme: Theme, script: DemoScript, frame: DemoFrame, fonts: DemoFonts): void {
  const { pal } = theme;
  ctx.fillStyle = pal.paper;
  ctx.fillRect(0, 0, DEMO_WIDTH, DEMO_HEIGHT);

  script.rings?.forEach((ring, i) => drawRing(ctx, theme, ring.x, ring.y, ring.w, ring.h, 31 + i));

  const activePads = new Set(frame.pads.filter((p) => p.active).map((p) => p.id));
  for (const pad of script.pads) {
    drawPadRoof(ctx, theme, pad.x, pad.y, pad.hue);
    ctx.save();
    ctx.translate(pad.x, pad.y);
    drawDestination(ctx, theme, activePads.has(pad.id));
    ctx.restore();
  }

  for (const station of script.stations) {
    ctx.save();
    ctx.translate(station.x, station.y);
    ctx.scale(STATION_WIDTH / 100, STATION_HEIGHT / 80);
    drawStationRoof(ctx, theme, { w: 100, h: 80, number: station.number, color: colorOf(theme, station.color), font: fonts.serif, shadow: 7 });
    ctx.restore();
  }

  for (const shop of script.shops) drawShopFront(ctx, theme, shop.x, shop.y, railEnd(shop));

  // 航线：载货的一段实线，空飞的一段虚线，和地图上一样与底色正片叠底
  ctx.save();
  ctx.globalAlpha = frame.fade;
  ctx.globalCompositeOperation = 'multiply';
  for (const trail of frame.trails) {
    const color = colorOf(theme, trail.color);
    ctx.save();
    if (!trail.loaded) ctx.setLineDash([4, 3.2]);
    strokeLine(ctx, trail.from.x, trail.from.y, trail.to.x, trail.to.y, color, trail.loaded ? 3.2 : 1.8, trail.loaded ? 0.55 : 0.6, 'round');
    ctx.restore();
  }
  ctx.restore();

  for (const ticket of frame.tickets) drawTicketAt(ctx, theme, fonts, ticket);

  ctx.save();
  ctx.globalAlpha = frame.fade;
  for (const mark of frame.marks) {
    if (mark.amount !== null) {
      drawAmountSlip(ctx, theme, fonts, mark.x, mark.y, mark.amount, mark.late);
    } else {
      ctx.save();
      ctx.translate(mark.x, mark.y);
      ctx.scale(1.15, 1.15);
      if (mark.late) drawLateMark(ctx, theme);
      else drawOnTimeMark(ctx, theme);
      ctx.restore();
    }
    if (mark.number !== null) drawBadge(ctx, theme, fonts, mark.x + PAD_ROOF_WIDTH / 2 - 1, mark.y - PAD_ROOF_HEIGHT / 2 + 1, mark.number);
  }
  ctx.restore();

  for (const drone of frame.drones) {
    const spin = (frame.t * 720) % 180;
    if (drone.flying) {
      ctx.save();
      ctx.globalAlpha = theme.shadowAlpha;
      ctx.translate(drone.x + 3, drone.y + 4);
      ctx.rotate(drone.heading);
      ctx.scale(DRONE_SCALE, DRONE_SCALE);
      drawDroneShadow(ctx, theme, drone.cargo);
      ctx.restore();
    }
    ctx.save();
    ctx.translate(drone.x, drone.y);
    ctx.rotate(drone.heading);
    ctx.scale(DRONE_SCALE, DRONE_SCALE);
    drawDrone(ctx, theme, { color: colorOf(theme, drone.color), cargo: drone.cargo, spin, casing: drone.flying, lowBattery: false });
    ctx.restore();
  }
}
