import { describe, expect, it } from 'vitest';
import { createPlazaGroundChallenge, createTwinFerriesChallenge, createValleyNightChallenge } from '../src/app/challenge.ts';
import { fleetOf } from '../src/core/index.ts';

function finish(g: ReturnType<typeof createValleyNightChallenge | typeof createTwinFerriesChallenge | typeof createPlazaGroundChallenge>) {
  g.start();
  expect(g.setPractice(null)).toBe(false);
  while (g.phase() === 'running') g.step();
  expect(g.phase()).toBe('complete');
  return g.view().goals.map(goal => [goal.result!.onTime, goal.result!.n]);
}

describe('加练单独计分，开班前改选保留预算和站位', () => {
  it('夜市收摊保留十张夜市单，八张东坡单在解禁前后各四张', () => {
    const g = createValleyNightChallenge();
    expect(g.valleyNight.setPlan({ extraVehicle: true, reach: 'transfer' })).toBe(true);
    const balance = g.view().remainingBudget;
    expect(g.setPractice('nightClose')).toBe(true);
    expect(g.view().remainingBudget).toBe(balance);
    expect(g.setPractice('westFirst')).toBe(false);
    expect(g.view().practice).toBe('nightClose');
    expect(finish(g)).toEqual([[8, 10], [5, 8]]);
    const east = g.state.orders.filter(o => o.district === 2);
    expect(east.filter(o => o.tOrder < g.definition.airspace.end)).toHaveLength(4);
    expect(east.filter(o => o.tOrder >= g.definition.airspace.end)).toHaveLength(4);
    expect(g.state.orders).toHaveLength(28);
    expect(g.view().passed).toBe(true);
  });

  it('广场散场保留已接订单，限飞结束后发第二波，练习可恢复原订单', () => {
    const g = createPlazaGroundChallenge();
    const base = createPlazaGroundChallenge();
    expect(g.setPractice('plazaExit')).toBe(true);
    expect(g.setPractice(null)).toBe(true);
    expect(finish(g)).toEqual(finish(base));
    expect(g.state.orders).toEqual(base.state.orders);
    const practice = createPlazaGroundChallenge();
    practice.plazaGround.setPlan({ mode: 'reserveDuringRestriction', extraDrone: true });
    expect(practice.setPractice('plazaExit')).toBe(true);
    practice.start();
    while (practice.state.step < practice.definition.airspace.end - 1) practice.step();
    const onBoard = () => practice.state.orders.filter(o => o.vehicle !== undefined && o.tPick >= 0 && o.tDeliver < 0)
      .map(o => [o.id, o.tAssign, o.vehicle, o.tPick]);
    const before = onBoard();
    expect(before).toHaveLength(2);
    practice.step();
    expect(onBoard()).toEqual(before);
    practice.step();
    expect(onBoard()).toEqual(before);
    expect(finish(practice)).toEqual([[10, 10], [25, 30]]);
    const orders = practice.state.orders;
    expect(new Set(orders.map(o => o.id)).size).toBe(40);
    expect(orders.filter(o => o.tOrder >= practice.definition.airspace.end)).toHaveLength(12);
  });

  it('两岸先后到达时按各自的六单计分，其他订单不混入，已选的大屋顶保留', () => {
    for (const key of ['westFirst', 'eastFirst'] as const) {
      const g = createTwinFerriesChallenge();
      const site = g.command({ type: 'buildStation', roof: 2 });
      if (!site.ok) throw Error(site.reason);
      for (let i = 0; i < 4; i++) {
        const station = site.id;
        if (g.state.stations[station]!.bays === i) expect(g.command({ type: 'buyBay', station }).ok).toBe(true);
        expect(g.command({ type: 'buyDrone', station }).ok).toBe(true);
      }
      expect(g.setPractice(key)).toBe(true);
      expect(fleetOf(g.state, site.id)).toBe(4);
      expect(finish(g)).toEqual(key === 'westFirst' ? [[5, 6], [4, 6]] : [[6, 6], [6, 6]]);
      expect(g.state.orders).toHaveLength(17);
      expect(g.state.orders[0]!.district).toBe(key === 'westFirst' ? 0 : 1);

      const split = createTwinFerriesChallenge();
      for (const roof of [1, 5]) {
        const built = split.command({ type: 'buildStation', roof });
        if (!built.ok) throw Error(built.reason);
        for (let i = 0; i < 2; i++) expect(split.command({ type: 'buyDrone', station: built.id }).ok).toBe(true);
      }
      expect(split.setPractice(key)).toBe(true);
      expect(finish(split)).toEqual(key === 'westFirst' ? [[5, 6], [5, 6]] : [[2, 6], [6, 6]]);
    }
  });

  it('不能把普通的换单编号当作练习，也不会往别的班次写入题目', () => {
    expect(createTwinFerriesChallenge({ orders: 1234 }).setPractice('eastFirst')).toBe(false);
    expect(createValleyNightChallenge().setPractice('plazaExit')).toBe(false);
    expect(createValleyNightChallenge().view().practice).toBeUndefined();
  });
});
