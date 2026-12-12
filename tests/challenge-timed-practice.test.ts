import { describe, expect, it } from 'vitest';
import { createPlazaGroundChallenge, createTwinFerriesChallenge, createValleyNightChallenge } from '../src/app/challenge.ts';
import { currentRestriction, fleetFlightSpeed, fleetOf } from '../src/core/index.ts';

function finish(g: ReturnType<typeof createValleyNightChallenge | typeof createTwinFerriesChallenge | typeof createPlazaGroundChallenge>) {
  g.start();
  expect(g.setPractice(null)).toBe(false);
  while (g.phase() === 'running') g.step();
  expect(g.phase()).toBe('complete');
  return g.view().goals.map(goal => [goal.result!.onTime, goal.result!.n]);
}

describe('加练单独计分，开班前改选保留预算和站位', () => {
  it.each([['rainEarly',2400],['rainLate',2650]] as const)('山城 %s 改变实际限飞窗口和雨速，原题预算和订单保持一致', (key,start) => {
    const g = createValleyNightChallenge();
    const base = createValleyNightChallenge();
    for (const game of [g, base]) expect(game.valleyNight.setPlan({ extraVehicle: true, reach: 'transfer' })).toBe(true);
    const budget = g.view().remainingBudget;
    expect(g.setPractice(key)).toBe(true);
    expect(g.view().airspace).toMatchObject({start,end:start+300});
    expect(g.view().remainingBudget).toBe(budget);
    expect(base.view().airspace?.start).toBe(2500);
    const dry = fleetFlightSpeed(g.state);
    g.start();
    expect(g.setPractice(null)).toBe(false);
    while (g.phase()==='running') {
      const now=g.state.step;
      if (now === start - 1 || now === start+300) expect(fleetFlightSpeed(g.state)).toBe(dry);
      if (now === start || now === start+299) {
        expect(fleetFlightSpeed(g.state)).toBeLessThan(dry);
        expect(g.view().airspace?.phase).toBe('active');
        expect(currentRestriction(g.state)?.start).toBe(start);
      }
      if (now === start+300) expect(g.view().airspace?.phase).toBe('cleared');
      g.step();
    }
    finish(base);
    const orders = (game: typeof g) => game.state.orders.map(o => [o.merchant,o.building,o.tOrder,o.prepDone-o.tOrder]);
    expect(orders(g)).toEqual(orders(base));
    expect(g.view().goals.map(goal=>goal.result!.n)).toEqual([10,8]);
    expect(g.state.orders.some(o=>o.vehicle!==undefined)).toBe(true);
  });
  it('改回收摊或正式班次时，恢复每日时段并清除练习天气', () => {
    const g = createValleyNightChallenge();
    expect(g.setPractice('rainLate')).toBe(true);
    expect(g.setPractice('nightClose')).toBe(true);
    expect(g.state.campaign!.business.events).toBeUndefined();
    expect(g.view().airspace?.start).toBe(2500);
    expect(g.setPractice('rainEarly')).toBe(true);
    expect(g.setPractice(null)).toBe(true);
    expect(g.state.campaign!.business.events).toBeUndefined();
    expect(g.view().practice).toBeUndefined();
    expect(finish(g)).toEqual(finish(createValleyNightChallenge()));
  });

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

  it('返程取餐只在开班后启用，最后五张普通单单独结算，切回正式班次不带设备', () => {
    for (const split of [false, true]) {
      const g = createTwinFerriesChallenge();
      for (const roof of split ? [1, 5] : [2]) {
        const built = g.command({ type: 'buildStation', roof });
        if (!built.ok) throw Error(built.reason);
        const station = built.id;
        for (let i = 0; i < (split ? 2 : 4); i++) {
          if (i >= 2) expect(g.command({ type: 'buyBay', station }).ok).toBe(true);
          expect(g.command({ type: 'buyDrone', station }).ok).toBe(true);
        }
      }
      const before = g.view().remainingBudget;
      expect(g.setPractice('ferryReturn')).toBe(true);
      expect(g.state.equipment.airPickup).toBeUndefined();
      expect(g.view().remainingBudget).toBe(before);
      expect(finish(g)).toEqual([[6, 6], [6, 6]]);
      expect(g.state.equipment.airPickup).toBe(true);
      expect(g.state.step).toBe(g.definition.startStep + 581);
      expect(g.state.orders.slice(12).map(o => o.tOrder - g.definition.startStep)).toEqual([180, 205, 230, 255, 280]);
      expect(g.view().ferryReturn).toEqual({ onTime: split ? 5 : 4, total: 5 });
      expect(g.view().passed).toBe(split);
      expect(g.view().stretch).toBe(split);
    }
    const normal = createTwinFerriesChallenge();
    expect(normal.setPractice('ferryReturn')).toBe(true);
    expect(normal.setPractice(null)).toBe(true);
    finish(normal);
    expect(normal.state.equipment.airPickup).toBeUndefined();
    expect(normal.state.step).toBe(normal.definition.endStep);
    expect(normal.view().ferryReturn).toBeUndefined();
    expect(normal.state.orders[12]!.tOrder - normal.definition.startStep).toBe(450);
    expect(createTwinFerriesChallenge({ orders: 1234 }).setPractice('ferryReturn')).toBe(false);
  });

  it('不能把普通的换单编号当作练习，也不会往别的班次写入题目', () => {
    expect(createTwinFerriesChallenge({ orders: 1234 }).setPractice('eastFirst')).toBe(false);
    expect(createValleyNightChallenge().setPractice('plazaExit')).toBe(false);
    expect(createValleyNightChallenge().view().practice).toBeUndefined();
  });
});
