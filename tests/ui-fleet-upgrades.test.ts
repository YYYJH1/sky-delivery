import { describe, expect, it } from 'vitest';
import { STR, fmt } from '../src/content/strings.zh.ts';
import { FLEET_UPGRADES_V1, fleetFlightSpeed } from '../src/core/index.ts';
import { mechanicStation } from '../src/render/scene.ts';
import { forecastCommand, forecastOptionName, upgradeForecast } from '../src/ui/forecast.ts';
import { candidateRoofs } from '../src/ui/roofs.ts';
import { fleetUpgradeRows, mechanicOffer } from '../src/ui/tags.ts';
import { effectText } from '../src/ui/tickets.ts';
import { campaignOf, must, quietState, withMoney } from './campaign-helpers.ts';

describe('改装单的机务员和机队改装', () => {
  it('第二座站建成后才列出 ¥500 的招聘，人员到岗后出现在屋顶', () => {
    const state = withMoney(quietState());
    expect(mechanicOffer(state)).toBeNull();
    expect(mechanicStation(state)).toBeNull();
    const [starter, ...advanced] = fleetUpgradeRows(state);
    expect(starter).toMatchObject({ key: 'flightSpeed1', price: 480, note: 'desc' });
    expect(upgradeForecast(starter!)).toEqual({ kind: 'flightSpeed', level: 1 });
    expect(advanced.every((row) => row.lockText === STR.reasons.mechanicUnavailable && upgradeForecast(row) === null)).toBe(true);
    const second = must(state, { type: 'buildStation', roof: 1 });
    expect(mechanicOffer(state)).toEqual({ hired: false, price: 500, dim: false });
    expect(fleetUpgradeRows(state).slice(1).every((row) => row.lockText === STR.reasons.mechanicRequired)).toBe(true);
    const money = campaignOf(state).money;
    must(state, { type: 'hireMechanic' });
    expect(campaignOf(state).money).toBe(money - 500);
    expect(mechanicOffer(state)?.hired).toBe(true);
    expect(mechanicStation(state)).toBe(second);
    must(state, { type: 'refundStation', station: second });
    expect(mechanicStation(state)).toBe(0);
  });

  it('逐级开放两条改装线，已开放时可推演，余额不足也可推演', () => {
    const state = withMoney(quietState());
    must(state, { type: 'buildStation', roof: 1 });
    must(state, { type: 'hireMechanic' });
    const rows = fleetUpgradeRows(state);
    expect(rows.map(({ price }) => price)).toEqual([480, 2200, 4800, 1200, 3600, 1400]);
    expect(rows.map(({ note }) => note)).toEqual(['desc', 'locked', 'locked', 'desc', 'locked', 'desc']);
    expect(rows.at(-1)?.click).toEqual({ kind: 'run', command: { type: 'upgradeBattery' } });
    expect(rows[1]?.lockText).toBe(fmt(STR.reasons.needPreviousFlightSpeed, { level: 1 }));
    expect(rows[4]?.lockText).toBe(fmt(STR.reasons.needPreviousQuickHandover, { level: 1 }));
    for (const row of [rows[0]!, rows[3]!]) {
      const forecast = upgradeForecast(row)!;
      expect(forecastCommand(forecast)).toEqual(row.click.kind === 'run' ? row.click.command : undefined);
      expect(forecastOptionName(forecast)).toContain('1 级');
      must(state, forecastCommand(forecast));
    }
    campaignOf(state).money = 0;
    const next = fleetUpgradeRows(state);
    expect(next.map(({ note }) => note)).toEqual(['owned', 'desc', 'locked', 'owned', 'desc', 'desc']);
    expect(next[1]?.dim).toBe(true);
    expect(upgradeForecast(next[1]!)).toEqual({ kind: 'flightSpeed', level: 2 });
    expect(upgradeForecast(next[4]!)).toEqual({ kind: 'quickHandover', level: 2 });
  });

  it('改装单用基础系数描述效果，日结按同场高峰配对指标显示', () => {
    const keys = ['flightSpeed1', 'flightSpeed2', 'flightSpeed3', 'quickHandover1', 'quickHandover2'] as const;
    const factors = [...FLEET_UPGRADES_V1.speed.factors.slice(1), ...FLEET_UPGRADES_V1.handling.factors.slice(1)];
    for (const [i, key] of keys.entries()) expect(STR.upgrades[key].desc).toContain(`${Math.round(factors[i]! * 100)}%`);
    const flight = { kind: 'flightSpeed', station: null, level: 2, peak: 'noon', beforeDay: 2, afterDay: 3, before: 4, after: 3.45, twin: 4.25 } as const;
    expect(effectText(flight)).toBe('机型提速 2 级。每单在途 3.5 秒，不升级时 4.3 秒。');
    expect(effectText({ ...flight, kind: 'handling', level: 1, after: 1.4, twin: 2.2 })).toBe('快速交接 1 级。每单作业 1.4 秒，不升级时 2.2 秒。');
  });

  it('新屋顶的飞行提示使用购买后的机队速度', () => {
    const state = withMoney(quietState());
    must(state, { type: 'buildStation', roof: 1 });
    must(state, { type: 'hireMechanic' });
    const original = candidateRoofs(state)[0]!.flight;
    const initialSpeed = fleetFlightSpeed(state);
    must(state, { type: 'upgradeFlightSpeed', level: 1 });
    const upgraded = candidateRoofs(state)[0]!.flight;
    expect(upgraded.buildings).toBeCloseTo(original.buildings! * initialSpeed / fleetFlightSpeed(state));
    expect(upgraded.shops).toBeCloseTo(original.shops! * initialSpeed / fleetFlightSpeed(state));
  });
});
