// 三片陆地共用一张水面底图。岸线按街区外沿外扩，码头和船只不占可建屋顶。
import type { Rect } from '../geometry.ts';
import type { Pal } from '../look.ts';
import { palFor, withAlpha } from '../look.ts';
import type { Ctx } from './ctx.ts';
import { strokeLine, strokeWith } from './ctx.ts';

function coast(ctx: Ctx, r: Rect, depth: number, mainland: boolean): void {
  const d = 24 + depth;
  const left = r.x - d, right = r.x + r.w + d;
  const top = r.y - d - (mainland ? 650 : 0), bottom = r.y + r.h + d;
  const bend = 48 + depth;
  ctx.moveTo(left + bend, top);
  ctx.lineTo(right - bend, top);
  ctx.quadraticCurveTo(right, top, right, top + bend);
  ctx.lineTo(right, bottom - bend);
  ctx.quadraticCurveTo(right, bottom, right - bend, bottom);
  ctx.lineTo(right - 155, bottom);
  ctx.lineTo(right - 180, bottom + 14);
  ctx.lineTo(left + 180, bottom + 14);
  ctx.lineTo(left + 130, bottom);
  ctx.lineTo(left + bend, bottom);
  ctx.quadraticCurveTo(left, bottom, left, bottom - bend);
  ctx.lineTo(left, top + bend);
  ctx.quadraticCurveTo(left, top, left + bend, top);
  ctx.closePath();
}

function cutter(ctx: Ctx, pal: Pal, x: number, y: number, angle: number, lit: boolean): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  for (const side of [-1, 1]) {
    strokeLine(ctx, -18, 6 * side, -50, 13 * side, pal.paper, 2, 0.8);
    strokeLine(ctx, -30, 3 * side, -61, 6 * side, pal.paper, 1.5, 0.6);
  }
  ctx.beginPath();
  ctx.moveTo(-21, -8);
  ctx.lineTo(8, -8);
  ctx.quadraticCurveTo(19, -6, 24, 0);
  ctx.quadraticCurveTo(19, 6, 8, 8);
  ctx.lineTo(-21, 8);
  ctx.closePath();
  ctx.fillStyle = pal.paper;
  ctx.fill();
  strokeWith(ctx, pal.ink, 1.5, 0.8);
  ctx.fillStyle = pal.steel;
  ctx.fillRect(-9, -6, 10, 12);
  ctx.fillStyle = pal.amber;
  ctx.fillRect(5, -4, 7, 8);
  for (const dy of [-4, 1]) {
    ctx.fillStyle = lit ? pal.amber : pal.paper;
    ctx.fillRect(-6, dy, 4, 3);
  }
  strokeLine(ctx, -15, -6, -15, 6, pal.red, 2.2);
  strokeLine(ctx, 15, 0, 21, 0, pal.ink, 1.5, 0.65);
  if (lit) {
    strokeLine(ctx, 24, 0, 47, 0, pal.amber, 7, 0.24, 'round');
    strokeLine(ctx, 24, 0, 36, 0, pal.paper, 3, 0.6);
  }
  ctx.restore();
}

// 两道防波堤的航标分列水道两侧，入口朝北。
function jetty(ctx: Ctx, pal: Pal, x: number, y: number, side: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(side, 1);
  ctx.beginPath();
  ctx.moveTo(0, -8);
  ctx.lineTo(62, -8);
  ctx.lineTo(94, -40);
  ctx.lineTo(106, -28);
  ctx.lineTo(69, 9);
  ctx.lineTo(0, 9);
  ctx.fillStyle = pal.block;
  ctx.fill();
  strokeWith(ctx, pal.ink, 1.5, 0.65);
  for (let i = 0; i < 6; i++) strokeLine(ctx, i*10, -7, i*10, 8, pal.ink, 1, 0.36);
  ctx.translate(100, -36);
  for (const [radius, color] of [[16, pal.paper], [11, side > 0 ? pal.red : pal.green], [5, pal.paper]] as const) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();
    strokeWith(ctx, pal.ink, 1.4, 0.7);
  }
  ctx.restore();
}

export function drawHarbor(ctx: Ctx, pal: Pal, land: readonly Rect[], lit = false): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(-3000, -3000, 9000, 8000);
  land.forEach((r, i) => coast(ctx, r, 0, i === 0));
  ctx.clip('evenodd');
  ctx.fillStyle = withAlpha(pal.steel, 0.23);
  ctx.fillRect(-3000, -3000, 9000, 8000);
  for (const depth of [0, 5, 12, 28]) {
    ctx.beginPath();
    land.forEach((r, i) => coast(ctx, r, depth, i === 0));
    strokeWith(ctx, pal.steel, depth === 0 ? 5 : 1.4, depth < 6 ? 0.5 : 0.24);
  }
  for (let j = -6; j < 31; j++) {
    for (let i = -5; i < 24; i++) {
      const x = i * 137 + Math.sin(i * 41 + j) * 51;
      const y = j * 79 + Math.cos(j * 19 + i) * 18;
      strokeLine(ctx, x, y, x + 28, y, pal.paper, 2, 0.62);
      strokeLine(ctx, x + 11, y + 5, x + 21, y + 5, pal.paper, 1.5, 0.55);
    }
  }
  for (const [i, r] of land.entries()) {
    const bank = i === 0 ? r.y + r.h + 34 : r.y - 21;
    const xs = i === 0 ? [r.x + 240, r.x + r.w - 300] : [r.x + r.w * (i === 1 ? 0.68 : 0.35)];
    for (const x of xs) {
      ctx.save();
      ctx.translate(x, bank);
      ctx.scale(1, i === 0 ? 1 : -1);
      for (const dx of [0, 38, 76]) {
        ctx.fillStyle = pal.block;
        ctx.fillRect(dx, 0, 14, 39);
        ctx.strokeStyle = withAlpha(pal.ink, 0.55);
        ctx.strokeRect(dx, 0, 14, 39);
        if (lit) {
          strokeLine(ctx, dx + 2, 37, dx + 12, 37, pal.amber, 5, 0.94, 'round');
          for (let j = 0; j < 6; j++) {
            const x0 = dx + (j % 2 ? -3 : 2);
            strokeLine(ctx, x0, 45 + 6*j, x0 + 15 - j, 45 + 6*j,
              j % 3 ? pal.amber : pal.paper, 3.5, 0.8 - j * 0.11, 'round');
          }
        }
        for (let k = 8; k < 39; k += 6) strokeLine(ctx, dx, k, dx + 14, k, pal.ink, 0.8, 0.35);
      }
      ctx.restore();
    }
  }
  const west = land[1]!, east = land[2]!;
  jetty(ctx, pal, west.x + west.w, west.y + 94, 1);
  jetty(ctx, pal, east.x, east.y + 164, -1);
  const hull = lit ? palFor('day') : pal;
  cutter(ctx, hull, 422, 845, -0.12, lit);
  cutter(ctx, hull, 1440, 805, Math.PI + 0.1, lit);
  cutter(ctx, hull, 1154, 1124, -1.43, lit);
  cutter(ctx, hull, 1246, 1510, 1.68, lit);
  ctx.restore();
}
