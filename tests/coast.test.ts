import { describe, expect, it } from 'vitest';
import { createCoastPractice, createTwinFerriesChallenge } from '../src/app/index.ts';
import type { CoastPlan } from '../src/app/index.ts';
import { TWIN_FERRIES_TRAFFIC } from '../src/app/challenge-traffic.ts';
import { hashState } from '../src/core/index.ts';
import { COAST_ROUTES, coastPassed, coastTie, prepareCoast } from '../src/ui/coast.ts';

const plan: CoastPlan = { layout: 'port', roof: 'central', tide: 'later', shop: 'pier' };
function complete(p: CoastPlan) {
  const g = createCoastPractice(p);
  while (!g.finished) g.step();
  return g;
}

describe('滨海试线', () => {
  it('只处理练习自己的订单，换站不改取送点、分量和时刻', () => {
    const original = createTwinFerriesChallenge();
    const before = hashState(original.state);
    const map = structuredClone(original.state.world);
    for (const route of COAST_ROUTES) for (const shop of ['pier', 'outer'] as const) {
      const a = complete({ ...route, shop, roof: 'central' });
      const b = complete({ ...route, shop, roof: 'split' });
      expect(a.traffic).toEqual(b.traffic);
      expect(a.state.world).toEqual(b.state.world);
      expect(a.spent).toBeLessThan(b.spent);
      for (const run of [a, b]) {
        expect(run.budget).toBe(2651);
        expect(run.spent).toBeLessThanOrEqual(run.budget);
        expect(run.state.drones).toHaveLength(6);
        expect(run.state.drones.filter(d => d.home === 0)).toHaveLength(2);
        expect(run.state.equipment.airPickup).toBe(true);
        expect(run.state.orders).toHaveLength(17);
        expect(new Set(run.state.orders.map(o => o.building)).size).toBe(17);
        expect(run.score().pending).toBe(0);
        expect(run.score().total + run.score().missed.length).toBe(17);
        expect(run.score().pickups).toBeLessThanOrEqual(5);
        expect(run.score().base).toBeGreaterThan(0);
        expect(run.traffic.map(t => t.prepSteps).sort()).toEqual(TWIN_FERRIES_TRAFFIC.map(t => t[4]).sort());
        for (const [i, job] of run.state.orders.entries()) {
          expect(job.tOrder - run.start).toBe(run.traffic[i]!.tick);
          expect(job.prepDone - job.tOrder).toBe(run.traffic[i]!.prepSteps);
          const from = run.state.world.merchants[job.merchant]!;
          const to = run.state.world.buildings[job.building]!;
          expect(from.y > to.y).toBe(run.traffic[i]!.leg === 'back');
          expect(Math.max(job.tCancel, job.tDeliver)).toBeGreaterThanOrEqual(job.tOrder);
        }
      }
    }
    expect(original.state.world).toEqual(map);
    expect(hashState(original.state)).toEqual(before);
  });

  it('四个班次沿用同一目标，允许两种站位和两处回程店交叉选择', () => {
    const cases = COAST_ROUTES.map(route => {
      const results = [];
      for (const shop of ['pier', 'outer'] as const) {
        for (const roof of ['central', 'split'] as const) {
          const r = complete({ ...route, shop, roof }).score();
          results.push({ done: r.total, back: r.back, met: coastPassed(r) });
        }
      }
      return results;
    });
    expect(cases.map(items => items.filter(r => r.met).length)).toEqual([3, 2, 2, 1]);
    expect(cases[1]!.map(r => r.done)).toEqual([15, 16, 16, 15]);
    expect(cases[1]![0]).toEqual({ done: 15, back: 3, met: false });
    expect(cases[3]!.map(r => r.done)).toEqual([14, 13, 14, 16]);
    expect(cases[3]!.map(r => r.met)).toEqual([false, false, false, true]);
    // 四班都要可解，固定一种站店搭配不能从头用到尾。
    expect(cases[0]!.some((_, i) => cases.every(group => group[i]!.met))).toBe(false);
  });

  it('末班只把东船最西侧的一单提到最前，备餐用时随订单一起移动', () => {
    const close = complete({ ...plan, layout: 'islands', tide: 'close' });
    const later = complete({ ...plan, layout: 'islands', tide: 'later' });
    const east = (g: typeof close) => g.traffic.filter(t => t.leg === 'east');
    const ids = (g: typeof close) => east(g).map(t => [t.building, t.prepSteps]);
    const jobs = ids(close);
    expect(ids(later)).toEqual([jobs.at(-1), ...jobs.slice(0, -1)]);
    const xs = east(later).map(t => later.state.world.buildings[t.building]!.x);
    expect(xs[0]).toBe(Math.min(...xs));
    expect(east(later).map(t => t.tick)).toEqual(east(close).map(t => t.tick + 50));
    expect(later.traffic.filter(t => t.leg !== 'east')).toEqual(close.traffic.filter(t => t.leg !== 'east'));
  });

  it('达标单数相同时对照全队的空飞和起降排队，失败时先指出还差几单', () => {
    const route = COAST_ROUTES[2];
    const a = complete({ ...plan, ...route }).score();
    const b = complete({ ...plan, ...route, roof: 'split' }).score();
    expect(coastTie(a, b)).toBe('港口一站少空飞 23.3 秒。两岛分站少排队 3.5 秒。');
    expect(coastTie(a, a)).toBe('');
    expect(coastTie({ ...a, back: 3 }, { ...b, back: 3 })).toBe('');
    expect(coastTie(a, { ...b, total: 16 })).toBe('');
  });

  it('看结果与逐步试送相同，暂停或结算后不多走一步', () => {
    const run = prepareCoast(plan);
    expect(run.legs.map(l => l.time)).toEqual(['15:50', '16:00', '16:25']);
    expect(run.frame.homes).toHaveLength(17);
    expect(run.advance(0)).toEqual(run.frame);
    const frame = run.advance(205);
    expect(frame.drones.length).toBeGreaterThan(0);
    expect(frame.dispatch[2]).toMatchObject({ inFlight: 0, delivered: 0, waiting: 0 });
    expect(run.advance(0)).toEqual(frame);
    let last = frame;
    while (!last.done) last = run.advance(7);
    expect(last.dispatch.reduce((n,r) => n + r.delivered,0)).toBe(last.delivered);
    expect(last).toEqual(run.advance(30));
    expect(last).toEqual(prepareCoast(plan).advance(run.limit));
    expect(last.homes.filter(h => h.outcome === 'missed').map(h => h.building)).toEqual(last.score.missed);
  });

  it('保留取消和超时的差别，结算等到无人机回站', () => {
    const run = complete({ ...plan, shop: 'outer' });
    const { cancelled, pending, total, missed } = run.score();
    expect(cancelled).toBe(1);
    expect(total).toBe(14);
    expect(missed.length).toBe(3);
    expect(pending).toBe(0);
    expect(run.state.drones.every(d => d.station >= 0)).toBe(true);
    expect(run.state.step - run.start).toBeLessThan(run.limit);
  });
});
