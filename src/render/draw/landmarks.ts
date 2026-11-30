import type { DistrictLandmark } from '../city-types.ts';
import { circle, fillWith, rect, roundRect, strokeLine, strokeWith } from './ctx.ts';
import type { Ctx, Pal } from './ctx.ts';

function drawRail(ctx: Ctx, pal: Pal, x: number, y: number, width: number): void {
  rect(ctx, x, y - 13, width, 26);
  fillWith(ctx, pal.ink, 0.15);
  ctx.beginPath();
  for (let at = x + 4; at < x + width; at += 10) {
    ctx.moveTo(at, y - 9);
    ctx.lineTo(at, y + 9);
  }
  strokeWith(ctx, pal.ink, 1.7, 0.55);
  for (const offset of [-5, 5]) strokeLine(ctx, x, y + offset, x + width, y + offset, pal.ink, 1.7, 0.83);
}

function drawParkedTrain(ctx: Ctx, pal: Pal, x: number, y: number, cars: number, color: string): void {
  const length = 56;
  for (let i = 0; i < cars; i += 1) {
    const left = x + i * (length + 3);
    roundRect(ctx, left, y - 8, length, 16, i === 0 || i === cars - 1 ? 6 : 2);
    fillWith(ctx, pal.paper);
    strokeWith(ctx, pal.ink, 1.2, 0.82);
    strokeLine(ctx, left + 7, y + 4, left + length - 7, y + 4, color, 2.4);
    for (let at = left + 9; at < left + length - 6; at += 10) {
      rect(ctx, at, y - 4, 5, 3);
      fillWith(ctx, pal.steel, 0.9);
    }
  }
}

function drawRailTerminal(ctx: Ctx, pal: Pal, x: number, y: number, w: number, h: number): void {
  rect(ctx, x, y, w, h);
  fillWith(ctx, pal.steel, 0.13);
  strokeWith(ctx, pal.ink, 1.3, 0.42);
  drawRail(ctx, pal, x, y + 33, w);
  drawRail(ctx, pal, x, y + 86, w);
  drawParkedTrain(ctx, pal, x + 177, y + 33, 5, pal.amber);
  drawParkedTrain(ctx, pal, x + 410, y + 86, 4, pal.steel);

  // 岛式站台及雨棚，黄线沿站台边缘走。
  rect(ctx, x + 40, y + 49, w - 86, 21);
  fillWith(ctx, pal.paper, 0.95);
  strokeWith(ctx, pal.ink, 1.2, 0.64);
  for (const offset of [51, 68]) strokeLine(ctx, x + 44, y + offset, x + w - 50, y + offset, pal.amber, 1.8, 0.8);
  rect(ctx, x + 165, y + 53, 318, 13);
  fillWith(ctx, pal.steel, 0.53);
  strokeWith(ctx, pal.ink, 1, 0.64);
  for (let at = x + 172; at < x + 482; at += 20) strokeLine(ctx, at, y + 54, at, y + 65, pal.ink, 1.1, 0.52);

  // 站房和南侧铺装广场朝向站前店铺。
  rect(ctx, x + 112, y + 107, 273, 37);
  fillWith(ctx, pal.paper);
  strokeWith(ctx, pal.ink, 1.3, 0.68);
  rect(ctx, x + 136, y + 103, 224, 25);
  fillWith(ctx, pal.steel, 0.72);
  strokeWith(ctx, pal.ink, 1.4, 0.83);
  strokeLine(ctx, x + 145, y + 113, x + 351, y + 113, pal.paper, 2.6, 0.95);
  for (let at = x + 120; at < x + 379; at += 18) strokeLine(ctx, at, y + 130, at, y + 143, pal.ink, 0.8, 0.35);
}

/** 空地上的地标沿用现有的地图墨线，夜里跟随地图色表。 */
export function drawDistrictLandmark(ctx: Ctx, pal: Pal, landmark: DistrictLandmark): void {
  const { x, y, w, h } = landmark.rect;
  const cx = x + w / 2;
  const cy = y + h / 2;
  switch (landmark.kind) {
    case 'alleyCourt':
      rect(ctx, x, y, w, h);
      fillWith(ctx, pal.amber, 0.15);
      strokeWith(ctx, pal.ink, 1, 0.55);
      strokeLine(ctx, x + 2, cy, cx - 7, cy, pal.ink, 1.1, 0.5);
      strokeLine(ctx, cx + 7, cy, x + w - 2, cy, pal.ink, 1.1, 0.5);
      circle(ctx, cx, cy, 6.5);
      fillWith(ctx, pal.paper);
      strokeWith(ctx, pal.ink, 1.4, 0.8);
      circle(ctx, cx, cy, 3.5);
      fillWith(ctx, pal.steel, 0.65);
      return;

    case 'officePlaza':
      rect(ctx, x, y, w, h);
      fillWith(ctx, pal.paper);
      strokeWith(ctx, pal.ink, 1.15, 0.55);
      rect(ctx, x + 6, y + 5, w - 12, h - 10);
      fillWith(ctx, pal.steel, 0.32);
      strokeWith(ctx, pal.steel, 1.3, 0.8);
      for (const offset of [-4, 0, 4]) strokeLine(ctx, cx - 12, cy + offset, cx + 12, cy + offset, pal.ink, 1.15, 0.58);
      return;

    case 'campusCourt':
      rect(ctx, x, y, w, h);
      fillWith(ctx, pal.green, 0.32);
      strokeWith(ctx, pal.ink, 1.2, 0.8);
      strokeLine(ctx, cx, y, cx, y + h, pal.ink, 1.05, 0.72);
      circle(ctx, cx, cy, 4.5);
      strokeWith(ctx, pal.ink, 1.05, 0.8);
      for (const left of [x, x + w - 6]) {
        rect(ctx, left, cy - 6, 6, 12);
        strokeWith(ctx, pal.ink, 1, 0.7);
      }
      return;

    case 'marketSheds':
      rect(ctx, x, y, w, h);
      fillWith(ctx, pal.amber, 0.15);
      const stallWidth = 12;
      for (const [i, color] of [pal.amber, pal.green, pal.steel].entries()) {
        const left = x + 3 + i * 15;
        rect(ctx, left, y + 5, stallWidth, h - 10);
        fillWith(ctx, color, 0.6);
        strokeWith(ctx, pal.ink, 1, 0.8);
        for (const offset of [3, 6, 9]) strokeLine(ctx, left + offset, y + 6, left + offset, y + h - 6, pal.paper, 1.4, 0.92);
      }
      return;

    case 'railTerminal':
      drawRailTerminal(ctx, pal, x, y, w, h);
      return;
  }
}
