// 飞行路径里两个给派单预测用的小函数：
// segmentTouchesRestriction 与 intersection 是否为空逐位一致，只是不分配数组。
// detourAround 是 planFlightLeg 里绕飞那一支去掉出发的步之后的部分，距离、步数和经过的点都相同。
import { describe, expect, it } from 'vitest';
import { createState, planFlightLeg } from '../src/core/index.ts';
import type { FlightRestriction } from '../src/core/index.ts';
import { detourAround, intersection, segmentTouchesRestriction } from '../src/core/flight-path.ts';

const AREA: FlightRestriction = { x0: 80, y0: 40, x1: 120, y1: 100, start: 100, end: 400 };

/** 种子固定的随机数。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('segmentTouchesRestriction', () => {
  it('与 intersection 是否为空逐位一致：整数格点上的线段（竖线、横线、点、擦着边和角的线段）', () => {
    const xs = [0, 40, 79, 80, 81, 100, 119, 120, 121, 160, 200];
    const ys = [0, 20, 39, 40, 41, 70, 99, 100, 101, 140];
    let touching = 0;
    let total = 0;
    for (const ax of xs) {
      for (const ay of ys) {
        for (const bx of xs) {
          for (const by of ys) {
            const from = { x: ax, y: ay };
            const to = { x: bx, y: by };
            const expected = intersection(AREA, from, to) !== null;
            expect(segmentTouchesRestriction(AREA, from, to), `${ax},${ay} 到 ${bx},${by}`).toBe(expected);
            total += 1;
            if (expected) touching += 1;
          }
        }
      }
    }
    // 两种结果都有足够多，格点真的覆盖了边界情形
    expect(touching).toBeGreaterThan(total * 0.1);
    expect(touching).toBeLessThan(total * 0.9);
  });

  it('与 intersection 是否为空逐位一致：随机的实数线段', () => {
    const random = lcg(3);
    let touching = 0;
    for (let n = 0; n < 20000; n++) {
      const from = { x: random() * 220 - 10, y: random() * 150 - 10 };
      const to = { x: random() * 220 - 10, y: random() * 150 - 10 };
      const expected = intersection(AREA, from, to) !== null;
      expect(segmentTouchesRestriction(AREA, from, to)).toBe(expected);
      if (expected) touching += 1;
    }
    expect(touching).toBeGreaterThan(1000);
  });
});

describe('detourAround', () => {
  it('与 planFlightLeg 绕飞的结果相同：经过的点、距离相同，到达的步是出发的步加上沿路线飞完要的步数', () => {
    const state = createState({ drones: 1, orderEndStep: 0, dailyRestriction: AREA });
    const random = lcg(5);
    let detours = 0;
    for (let n = 0; n < 4000; n++) {
      const from = { x: random() * 200, y: random() * 140 };
      const to = { x: random() * 200, y: random() * 140 };
      const step = 90 + Math.floor(random() * 30);
      const speed = 5 + random() * 20;
      const leg = planFlightLeg(state, from, to, step, speed);
      if (leg === null || leg.kind !== 'detour') continue;
      const detour = detourAround(AREA, from, to, speed);
      expect(detour).not.toBeNull();
      expect(detour!.points).toEqual(leg.points);
      expect(Object.is(detour!.distance, leg.distance)).toBe(true);
      expect(Object.is(step + detour!.time, leg.arrival)).toBe(true);
      detours += 1;
    }
    expect(detours).toBeGreaterThan(200);
  });

  it('一端在限飞区里时没有绕飞的路线', () => {
    expect(detourAround(AREA, { x: 100, y: 70 }, { x: 200, y: 70 }, 11)).toBeNull();
    expect(detourAround(AREA, { x: 20, y: 70 }, { x: 100, y: 70 }, 11)).toBeNull();
  });
});
