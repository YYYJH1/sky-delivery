// 站长手册换来的三种屋顶装饰的画法：在记录画笔的假画布上画一遍，核对它们都画在装饰的位置里，
// 只用色表里的颜色，不用红色，三种装饰各有各的颜色和笔画，在四种状态下都能画出来。
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BASE_COLORS, LOOK_NAMES } from '../src/content/palette.ts';
import { themeFor } from '../src/render/look.ts';
import type { Theme } from '../src/render/look.ts';

/** 画笔的类型要浏览器的类型库，这里的类型检查没有，所以画法的模块用路径载入，只在这里写它的形状。 */
type Ctx = Record<string, unknown>;
type Draw = (ctx: Ctx, theme: Theme, x: number, y: number) => void;
interface DecorationModule {
  DECORATION_WIDTH: number;
  drawWindsockDecoration: Draw;
  drawDovecoteDecoration: Draw;
  drawClotheslineDecoration: Draw;
}
const MODULE = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'src', 'render', 'draw', 'decorations.ts');
const { DECORATION_WIDTH, drawWindsockDecoration, drawDovecoteDecoration, drawClotheslineDecoration } = (await import(/* @vite-ignore */ MODULE)) as DecorationModule;

interface Drawn {
  /** 画过的点的范围。 */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** 填充和描边用过的颜色。 */
  fills: Set<string>;
  strokes: Set<string>;
  /** 画了几次填充和描边。 */
  paints: number;
  /** 用过的画笔方法，按出现的先后。 */
  calls: string[];
}

/** 一块只记录、不出图的画布：记下画过的点的范围、用过的颜色和方法。 */
function recorder(): { ctx: Ctx; drawn: Drawn } {
  const drawn: Drawn = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, fills: new Set(), strokes: new Set(), paints: 0, calls: [] };
  const state: Record<string, unknown> = { fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt' };
  const reach = (x: number, y: number, dx = 0, dy = 0): void => {
    drawn.minX = Math.min(drawn.minX, x - dx);
    drawn.maxX = Math.max(drawn.maxX, x + dx);
    drawn.minY = Math.min(drawn.minY, y - dy);
    drawn.maxY = Math.max(drawn.maxY, y + dy);
  };
  const methods: Record<string, (...args: number[]) => void> = {
    beginPath: () => undefined,
    closePath: () => undefined,
    moveTo: (x, y) => reach(x as number, y as number),
    lineTo: (x, y) => reach(x as number, y as number),
    rect: (x, y, w, h) => {
      reach(x as number, y as number);
      reach((x as number) + (w as number), (y as number) + (h as number));
    },
    arc: (x, y, r) => reach(x as number, y as number, r as number, r as number),
    ellipse: (x, y, rx, ry) => reach(x as number, y as number, rx as number, ry as number),
    quadraticCurveTo: (cx, cy, x, y) => {
      reach(cx as number, cy as number);
      reach(x as number, y as number);
    },
    fill: () => {
      drawn.paints += 1;
      drawn.fills.add(String(state.fillStyle));
    },
    stroke: () => {
      drawn.paints += 1;
      drawn.strokes.add(String(state.strokeStyle));
    },
  };
  const ctx = new Proxy(state, {
    get(target, key: string) {
      const method = methods[key];
      if (method !== undefined) {
        return (...args: number[]) => {
          drawn.calls.push(key);
          method(...args);
        };
      }
      return target[key];
    },
    set(target, key: string, value) {
      target[key] = value;
      return true;
    },
  }) as Ctx;
  return { ctx, drawn };
}

const ORIGIN = { x: 90, y: 5 };
const DRAWS = [
  ['风向袋', drawWindsockDecoration],
  ['鸽笼', drawDovecoteDecoration],
  ['晾衣绳', drawClotheslineDecoration],
] as const;

function paint(draw: Draw, look: (typeof LOOK_NAMES)[number] = 'day'): Drawn {
  const { ctx, drawn } = recorder();
  draw(ctx, themeFor(look), ORIGIN.x, ORIGIN.y);
  return drawn;
}

describe('三种装饰画在装饰的位置里', () => {
  it.each(DRAWS)('%s：宽度不超过 24 像素，高度在原点上方 2 像素到下方 9 像素之间，不碰屋顶的上边线', (_name, draw) => {
    const drawn = paint(draw);
    expect(DECORATION_WIDTH).toBe(24);
    expect(drawn.minX).toBeGreaterThanOrEqual(ORIGIN.x - 0.5);
    expect(drawn.maxX).toBeLessThanOrEqual(ORIGIN.x + DECORATION_WIDTH + 0.5);
    expect(drawn.minY).toBeGreaterThanOrEqual(ORIGIN.y - 2.5);
    expect(drawn.maxY).toBeLessThanOrEqual(ORIGIN.y + 9.5);
  });

  it.each(DRAWS)('%s：整体占满这个位置的大部分，不会小到看不见', (_name, draw) => {
    const drawn = paint(draw);
    expect(drawn.maxX - drawn.minX).toBeGreaterThanOrEqual(18);
    expect(drawn.maxY - drawn.minY).toBeGreaterThanOrEqual(8);
    expect(drawn.paints).toBeGreaterThanOrEqual(6);
  });
});

describe('颜色只来自色表', () => {
  const palette = new Set(Object.values(BASE_COLORS).map((hex) => hex.toUpperCase()));
  const all = LOOK_NAMES.flatMap((look) => Object.values(themeFor(look).pal).map((hex) => hex.toUpperCase()));
  for (const hex of all) palette.add(hex);

  it.each(DRAWS)('%s：四种状态下填充和描边的颜色都在色表里，不用急红', (_name, draw) => {
    for (const look of LOOK_NAMES) {
      const drawn = paint(draw, look);
      const pal = themeFor(look).pal;
      for (const color of [...drawn.fills, ...drawn.strokes]) {
        expect(palette.has(color.toUpperCase()), `${look}：${color}`).toBe(true);
        expect(color.toUpperCase(), look).not.toBe(pal.red.toUpperCase());
        expect(color.toUpperCase(), look).not.toBe(BASE_COLORS.red.toUpperCase());
      }
    }
  });

  it('风向袋用琥珀和小票白，鸽笼用小票白和蓝黑，晾衣绳用小票白、琥珀、球场绿和蓝黑', () => {
    const pal = themeFor('day').pal;
    const [windsock, dovecote, clothesline] = DRAWS.map(([, draw]) => paint(draw).fills);
    expect([...(windsock as Set<string>)].sort()).toEqual([pal.amber, pal.ink, pal.slip].sort());
    expect([...(dovecote as Set<string>)].sort()).toEqual([pal.ink, pal.slip].sort());
    expect([...(clothesline as Set<string>)].sort()).toEqual([pal.amber, pal.green, pal.ink, pal.slip].sort());
  });

  it('画在小票白上的线用白天的蓝黑，夜间不变：风向袋、鸽笼的描边在夜间和白天相同', () => {
    for (const [, draw] of [DRAWS[0], DRAWS[1]]) {
      expect([...paint(draw, 'night').strokes].filter((color) => color === BASE_COLORS.ink).length).toBeGreaterThan(0);
      expect([...paint(draw, 'night').strokes]).toEqual([...paint(draw, 'day').strokes]);
    }
  });
});

describe('三种装饰各有各的笔画', () => {
  it('画法互不相同，同一个装饰画两遍的结果一样', () => {
    const sequences = DRAWS.map(([, draw]) => paint(draw).calls.join(','));
    expect(new Set(sequences).size).toBe(3);
    for (const [, draw] of DRAWS) expect(paint(draw).calls).toEqual(paint(draw).calls);
  });

  it('晾衣绳画了四件衣物，风向袋的袋身分成四段', () => {
    // 衣物是四个有填充有描边的矩形：除了两根杆，矩形的次数是 2 + 4
    expect(paint(drawClotheslineDecoration).calls.filter((call) => call === 'rect').length).toBe(6);
    // 袋身四段，每段一个四边形，再加整个袋身的外框
    expect(paint(drawWindsockDecoration).calls.filter((call) => call === 'closePath').length).toBe(5);
  });
});
