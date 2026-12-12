// 航线回放的叠加层：一趟航线在某一刻画出多少，折线按总长度切到哪一段，虚线的段从自己的起点画起，小叉的笔画。
import { describe, expect, it } from 'vitest';
import { crossStrokes, revealFraction, revealRuns } from '../src/render/route-overlay.ts';

describe('revealFraction：一趟航线到它的时刻才开始画，用 reveal 步画完', () => {
  it('在 at 之前是 0，之后线性增加，画满之后一直是 1', () => {
    expect(revealFraction(100, 40, 99)).toBe(0);
    expect(revealFraction(100, 40, 100)).toBe(0);
    expect(revealFraction(100, 40, 110)).toBeCloseTo(0.25, 12);
    expect(revealFraction(100, 40, 120)).toBeCloseTo(0.5, 12);
    expect(revealFraction(100, 40, 140)).toBe(1);
    expect(revealFraction(100, 40, 5000)).toBe(1);
  });

  it('reveal 不大于 0 时一到 at 就整条画出，不除以零', () => {
    expect(revealFraction(100, 0, 99)).toBe(0);
    expect(revealFraction(100, 0, 100)).toBe(1);
    expect(revealFraction(100, -5, 100)).toBe(1);
    expect(revealFraction(100, Number.NaN, 100)).toBe(1);
  });
});

describe('revealRuns：折线从起点画到总长度的 fraction', () => {
  // 三段：向右 100，向上 100（屏幕坐标里 y 增大是向下，这里只看数），再向右 200。总长 400
  const points = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 300, y: 100 }];
  const late = [false, true, false];

  it('画满时每一段原样给出，带着各自的超时标记', () => {
    expect(revealRuns(points, late, 1)).toEqual([
      { x0: 0, y0: 0, x1: 100, y1: 0, late: false },
      { x0: 100, y0: 0, x1: 100, y1: 100, late: true },
      { x0: 100, y0: 100, x1: 300, y1: 100, late: false },
    ]);
    expect(revealRuns(points, late, 7)).toHaveLength(3);
  });

  it('只画一部分时，画满的段原样给出，最后一段只给画到的那一截，起点不动', () => {
    // 总长 400 的 0.375 是 150：第一段画满，第二段画到一半
    expect(revealRuns(points, late, 0.375)).toEqual([
      { x0: 0, y0: 0, x1: 100, y1: 0, late: false },
      { x0: 100, y0: 0, x1: 100, y1: 50, late: true },
    ]);
    // 0.125 是 50：第一段画到一半
    expect(revealRuns(points, late, 0.125)).toEqual([{ x0: 0, y0: 0, x1: 50, y1: 0, late: false }]);
  });

  it('画出的长度随 fraction 单调增加，段的接头是连续的', () => {
    let last = 0;
    for (let f = 0.01; f <= 1.0001; f += 0.01) {
      const runs = revealRuns(points, late, f);
      const length = runs.reduce((sum, r) => sum + Math.hypot(r.x1 - r.x0, r.y1 - r.y0), 0);
      expect(length).toBeGreaterThanOrEqual(last - 1e-9);
      expect(length).toBeCloseTo(Math.min(1, f) * 400, 6);
      last = length;
      for (let i = 1; i < runs.length; i++) {
        expect([runs[i]!.x0, runs[i]!.y0]).toEqual([runs[i - 1]!.x1, runs[i - 1]!.y1]);
      }
    }
  });

  it('什么都没画出来的情形：fraction 不大于 0、不是数、点不够、总长为零', () => {
    expect(revealRuns(points, late, 0)).toEqual([]);
    expect(revealRuns(points, late, -1)).toEqual([]);
    expect(revealRuns(points, late, Number.NaN)).toEqual([]);
    expect(revealRuns([{ x: 1, y: 1 }], [], 1)).toEqual([]);
    expect(revealRuns([], [], 1)).toEqual([]);
    expect(revealRuns([{ x: 5, y: 5 }, { x: 5, y: 5 }], [true], 1)).toEqual([]);
  });

  it('长度为零的段跳过，不影响后面的段，没给标记的段按没超时', () => {
    const run = revealRuns([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }], [true], 1);
    expect(run).toEqual([{ x0: 0, y0: 0, x1: 10, y1: 0, late: false }]);
  });

  it('超时的段从它自己的起点画起：这一段画得越来越长，已经画出的那一端不挪', () => {
    const starts = [0.5, 0.6, 0.7, 0.8, 0.9, 1].map((f) => revealRuns(points, late, f).find((r) => r.late));
    for (const run of starts) expect([run!.x0, run!.y0]).toEqual([100, 0]);
    const ends = starts.map((r) => r!.y1);
    expect([...ends].sort((a, b) => a - b)).toEqual(ends);
  });
});

describe('crossStrokes：小叉是两笔对角线', () => {
  it('以 (x, y) 为中心，半臂长 arm，一笔左上到右下，一笔右上到左下', () => {
    expect(crossStrokes(10, 20, 4)).toEqual([[6, 16, 14, 24], [14, 16, 6, 24]]);
  });
});
