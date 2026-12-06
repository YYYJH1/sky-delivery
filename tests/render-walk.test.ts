// 人物换地方时走过去：直线、匀速、约 1.5 秒，只由传进来的墙上时间决定，和游戏速度、暂停无关。
import { describe, expect, it } from 'vitest';
import { WALK_MS, Walkers, walkAt } from '../src/render/walk.ts';

const A = { x: 100, y: 40 };
const B = { x: 300, y: 240 };

describe('walkAt：沿直线走', () => {
  it('起点、中点、终点，走完之后停在终点', () => {
    expect(walkAt(A, B, 0)).toEqual(A);
    expect(walkAt(A, B, WALK_MS / 2)).toEqual({ x: 200, y: 140 });
    expect(walkAt(A, B, WALK_MS)).toEqual(B);
    expect(walkAt(A, B, 10 * WALK_MS)).toEqual(B);
  });

  it('匀速：四分之一的时间走四分之一的路，每一刻都在两点的连线上', () => {
    for (const t of [0.1, 0.25, 0.5, 0.8]) {
      const p = walkAt(A, B, t * WALK_MS);
      expect(p.x).toBeCloseTo(A.x + t * (B.x - A.x), 9);
      expect(p.y).toBeCloseTo(A.y + t * (B.y - A.y), 9);
      // 在连线上：到起点的向量与连线同向
      expect((p.x - A.x) * (B.y - A.y) - (p.y - A.y) * (B.x - A.x)).toBeCloseTo(0, 6);
    }
  });

  it('时间为负时留在起点，时长为 0 时直接到终点', () => {
    expect(walkAt(A, B, -500)).toEqual(A);
    expect(walkAt(A, B, 100, 0)).toEqual(B);
  });

  it('走一段路约 1.5 秒', () => {
    expect(WALK_MS).toBe(1500);
  });
});

describe('Walkers：每个人物上一帧画在哪里', () => {
  /** 一帧：begin，依次摆人物，end。 */
  function frame(w: Walkers, nowMs: number, ...people: [id: string, place: string, target: { x: number; y: number }][]): Record<string, { x: number; y: number }> {
    w.begin();
    const out: Record<string, { x: number; y: number }> = {};
    for (const [id, place, target] of people) out[id] = w.place(id, place, target, nowMs);
    w.end();
    return out;
  }

  it('第一次出现的人物直接站在位置上，不走过来', () => {
    const w = new Walkers();
    expect(frame(w, 5000, ['林晓', 'station:0', A])['林晓']).toEqual(A);
    expect(w.walking()).toEqual([]);
  });

  it('地方不变时位置跟着目标走，没有拖尾（镜头缩放时屋顶上的位置在变）', () => {
    const w = new Walkers();
    frame(w, 0, ['林晓', 'station:0', A]);
    expect(frame(w, 16, ['林晓', 'station:0', { x: 110, y: 44 }])['林晓']).toEqual({ x: 110, y: 44 });
    expect(frame(w, 32, ['林晓', 'station:0', { x: 125, y: 50 }])['林晓']).toEqual({ x: 125, y: 50 });
    expect(w.walking()).toEqual([]);
  });

  it('换了地方，从上一帧画的位置沿直线走向新位置，走满 WALK_MS 到达', () => {
    const w = new Walkers();
    frame(w, 0, ['林晓', 'station:0', A]);
    const start = frame(w, 1000, ['林晓', 'station:1', B])['林晓'];
    expect(start).toEqual(A);
    expect(w.walking()).toEqual(['林晓']);
    expect(frame(w, 1000 + WALK_MS / 2, ['林晓', 'station:1', B])['林晓']).toEqual({ x: 200, y: 140 });
    expect(frame(w, 1000 + WALK_MS, ['林晓', 'station:1', B])['林晓']).toEqual(B);
    expect(w.walking()).toEqual([]);
  });

  it('走的途中又换了地方，从当时画的位置重新起步，不跳回原来的起点', () => {
    const w = new Walkers();
    frame(w, 0, ['林晓', 'station:0', A]);
    frame(w, 100, ['林晓', 'station:1', B]);
    const half = frame(w, 100 + WALK_MS / 2, ['林晓', 'station:1', B])['林晓'] as { x: number; y: number };
    const C = { x: 0, y: 0 };
    expect(frame(w, 100 + WALK_MS / 2, ['林晓', 'station:2', C])['林晓']).toEqual(half);
    const next = frame(w, 100 + WALK_MS / 2 + WALK_MS / 2, ['林晓', 'station:2', C])['林晓'] as { x: number; y: number };
    expect(next.x).toBeCloseTo(half.x / 2, 9);
    expect(next.y).toBeCloseTo(half.y / 2, 9);
  });

  it('走到哪里只看墙上时间：从换地方的那一帧起算，中间画了几帧不影响（暂停和游戏速度都不进来）', () => {
    const run = (between: number[]): { x: number; y: number } => {
      const w = new Walkers();
      frame(w, 0, ['何晴', 'shop:3', A]);
      frame(w, 100, ['何晴', 'shop:7', B]);
      for (const t of between) frame(w, t, ['何晴', 'shop:7', B]);
      return frame(w, 900, ['何晴', 'shop:7', B])['何晴'] as { x: number; y: number };
    };
    expect(run([])).toEqual(run([200, 500, 700]));
    const p = run([]);
    expect(p.x).toBeCloseTo(A.x + ((900 - 100) / WALK_MS) * (B.x - A.x), 9);
    expect(p.y).toBeCloseTo(A.y + ((900 - 100) / WALK_MS) * (B.y - A.y), 9);
  });

  it('这一帧没画的人物被忘掉，下次出现直接站在位置上；几个人物各走各的', () => {
    const w = new Walkers();
    frame(w, 0, ['林晓', 'station:0', A], ['何晴', 'shop:1', B]);
    frame(w, 100, ['林晓', 'station:2', B], ['何晴', 'shop:1', B]);
    expect(w.walking()).toEqual(['林晓']);
    // 林晓这一帧不在，忘掉
    frame(w, 200, ['何晴', 'shop:1', B]);
    expect(frame(w, 300, ['林晓', 'station:5', A])['林晓']).toEqual(A);
    expect(w.walking()).toEqual([]);
  });

  it('reset 之后人物直接站在位置上', () => {
    const w = new Walkers();
    frame(w, 0, ['孟川', 'east', A]);
    frame(w, 10, ['孟川', 'east2', B]);
    w.reset();
    expect(frame(w, 20, ['孟川', 'east2', B])['孟川']).toEqual(B);
  });
});
