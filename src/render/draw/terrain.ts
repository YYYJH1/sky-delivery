// 地形的画法：谷地的底色，台地的台阶填色，每一级台阶的等高线，朝向谷地一侧的陡坎短线。
// 填色和线分开画：填色在套印的那一层里，边缘带一点毛边，线是清晰的细线。线画在街区的下面，只在街区之间和片区外围露出来。
// 颜色只用传进来的色板，淡色靠降低不透明度得到。坐标是世界坐标，调用者已经设好变换。
import type { TerrainPiece } from '../city-types.ts';
import { TERRAIN_TINT, stepAlpha } from '../terrain.ts';
import { fillWith, strokeWith } from './ctx.ts';
import type { Ctx, Pal } from './ctx.ts';

function outlinePath(ctx: Ctx, piece: TerrainPiece): void {
  ctx.beginPath();
  piece.outline.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
}

/** 填色：谷地用球场绿的淡色，台阶用琥珀的淡色，一级压一级。 */
export function drawTerrainTints(ctx: Ctx, pal: Pal, pieces: readonly TerrainPiece[]): void {
  for (const piece of pieces) {
    outlinePath(ctx, piece);
    if (piece.kind === 'floor') fillWith(ctx, pal.green, TERRAIN_TINT.floor);
    else fillWith(ctx, pal.amber, stepAlpha(piece.level));
  }
}

/** 线：每一块的轮廓是等高线，越里面的台阶越粗一点。陡坎的短线用同样的线色。 */
export function drawTerrainLines(ctx: Ctx, pal: Pal, pieces: readonly TerrainPiece[]): void {
  for (const piece of pieces) {
    outlinePath(ctx, piece);
    strokeWith(ctx, pal.ink, piece.kind === 'floor' ? 0.8 : 0.7 + 0.15 * piece.level, piece.kind === 'floor' ? 0.3 : 0.3 + 0.06 * piece.level);
    if (piece.hachures.length === 0) continue;
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of piece.hachures) {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    }
    strokeWith(ctx, pal.ink, 0.9, 0.5, 'round');
  }
}
