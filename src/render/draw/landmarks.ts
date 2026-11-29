import type { DistrictLandmark } from '../city-types.ts';
import { circle, fillWith, rect, strokeLine, strokeWith } from './ctx.ts';
import type { Ctx, Pal } from './ctx.ts';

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
  }
}
