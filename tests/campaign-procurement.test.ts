import { describe, expect, it } from 'vitest';
import { advanceTo, createPlay } from '../src/app/index.ts';
import { twinCommand } from '../src/app/twins.ts';
import { BUSINESS_EXPANSION_V1, DAY_STEPS, MAP_V1, PROCUREMENT_V1, STEPS_PER_SECOND, advance, campusOpeningBudget, fleetOf, isForwarded, procurementAvailable, procurementCommand, quoteCommand, unlock } from '../src/core/index.ts';
import type { ProcurementPurchase } from '../src/core/index.ts';
import { businessDayStart } from '../src/core/campaign/business.ts';
import { procurementStation } from '../src/render/scene.ts';
import { procurementView } from '../src/ui/procurement.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, expectRejected, must, quietState, withMoney } from './campaign-helpers.ts';

const roofs = MAP_V1.roofs.flatMap((roof, i) => !roof.opening && roof.district === 0 ? [i] : []);

function developed() {
  const state = withMoney(quietState());
  must(state, { type: 'buildStation', roof: roofs[0]! });
  const pad = must(state, { type: 'buildLandingPad', roof: roofs[1]! });
  const third = must(state, { type: 'buildStation', roof: roofs[2]! });
  return { state, pad, third };
}

describe('采购员', () => {
  it('第三个普通站点建成才开放，起降点不计入，只招聘一次', () => {
    const state = withMoney(quietState());
    expect(procurementView(state)).toBeNull();
    expectRejected(state, { type: 'hireProcurement' }, 'procurementUnavailable');
    must(state, { type: 'buildStation', roof: roofs[0]! });
    const pad = must(state, { type: 'buildLandingPad', roof: roofs[1]! });
    expect(procurementAvailable(state)).toBe(false);
    const third = must(state, { type: 'buildStation', roof: roofs[2]! });
    expect(procurementView(state)?.canHire).toBe(true);
    expectRejected(withMoney(state, 1_999), { type: 'hireProcurement' }, 'notEnoughMoney');
    withMoney(state, PROCUREMENT_V1.hirePrice);
    must(state, { type: 'hireProcurement' });
    expect(campaignOf(state).money).toBe(0);
    expectRejected(state, { type: 'hireProcurement' }, 'alreadyOwned');
    expect(procurementStation(state)).toBe(third);
    expect(procurementView(state)?.rows.find((row) => row.station === pad)?.cap).toBe(4);
  });

  it('限制目标范围，清零或退回站点后删除该目标', () => {
    const { state, pad } = developed();
    expectRejected(state, { type: 'setProcurementReserve', reserve: 0 }, 'procurementRequired');
    must(state, { type: 'hireProcurement' });
    expectRejected(state, { type: 'setProcurementReserve', reserve: -1 }, 'procurementReserveInvalid');
    expectRejected(state, { type: 'setProcurementReserve', reserve: 1.5 }, 'procurementReserveInvalid');
    expectRejected(state, { type: 'setProcurementTarget', station: pad, bays: 5, drones: 4 }, 'procurementTargetInvalid');
    expectRejected(state, { type: 'setProcurementTarget', station: pad, bays: 2, drones: 3 }, 'procurementTargetInvalid');
    must(state, { type: 'setProcurementTarget', station: pad, bays: 2, drones: 2 });
    expect(procurementView(state)?.rows.find((row) => row.station === pad)).toMatchObject({ bays: 2, drones: 2 });
    must(state, { type: 'setProcurementTarget', station: pad, bays: 0, drones: 0 });
    expect(state.procurement.targets).toEqual([]);
    must(state, { type: 'setProcurementTarget', station: pad, bays: 2, drones: 1 });
    must(state, { type: 'refundStation', station: pad });
    expect(state.procurement.targets).toEqual([]);
  });

  it('资金不足时等待，一秒内只采购一项，推演和会话使用同一计划', () => {
    const { state, pad } = developed();
    must(state, { type: 'hireProcurement' });
    must(state, { type: 'setProcurementReserve', reserve: 500 });
    must(state, { type: 'setProcurementTarget', station: pad, bays: 3, drones: 0 });
    const price = quoteCommand(state, { type: 'buyBay', station: pad }).price;
    withMoney(state, 500 + price - 1);
    const purchases: ProcurementPurchase[] = [];
    const play = createPlay(state, { onProcurement: (purchase) => purchases.push(purchase) });
    for (let i = 0; i < STEPS_PER_SECOND; i++) play.step();
    expect(purchases).toEqual([]);
    withMoney(state, 500 + price);
    play.step();
    expect(purchases).toEqual([{ type: 'buyBay', station: pad }]);
    expect(campaignOf(state).money).toBe(500);
    expect(fleetOf(state, pad)).toBe(0);
    must(state, { type: 'setProcurementTarget', station: pad, bays: 3, drones: 2 });
    withMoney(state, 5_000);
    const forecast = structuredClone(state);
    const end = 4 * STEPS_PER_SECOND;
    advanceTo(forecast, end, true);
    while (state.step < end) play.step();
    expect(fleetOf(state, pad)).toBe(2);
    expect(purchases).toEqual([
      { type: 'buyBay', station: pad }, { type: 'buyDrone', station: pad }, { type: 'buyDrone', station: pad },
    ]);
    expect(forecast).toEqual(state);
    expect(procurementCommand(state)).toBeNull();
  });

  it('自动购买以常规命令转发到两种对照，只跳过被比较的起降点上的购买', () => {
    const drill = { type: 'buyBay', station: 2 } as const;
    const drone = { type: 'buyDrone', station: 2 } as const;
    const target = { type: 'setProcurementTarget', station: 2, bays: 3, drones: 3 } as const;
    for (const command of [drill, drone, target]) {
      expect(isForwarded(command)).toBe(true);
      expect(twinCommand({ kind: 'gate', station: 0 }, command)).toBe(command);
      expect(twinCommand({ kind: 'landingPad', station: 2 }, command)).toBeNull();
    }
  });

  it('大学城首周只优先补已设置的本区目标，先用空位，再补停机位，照常保留资金', () => {
    const { state, pad } = developed();
    must(state, { type: 'hireProcurement' });
    Object.assign(campaignOf(state).districts[1]!, { open: true, star: 4 });
    must(state, { type: 'openDistrict', district: 2 });
    const station = must(state, { type: 'buildStation', roof: MAP_V1.roofs.findIndex(r => r.district === 2 && r.size === 'large') });
    const other = { type: 'buyDrone', station: pad } as const;
    must(state, { type: 'setProcurementTarget', station: pad, bays: 2, drones: 2 });
    expect(procurementCommand(state)).toEqual(other);
    const bays = state.stations[station]!.bays;
    must(state, { type: 'setProcurementTarget', station, bays: bays + 1, drones: bays + 1 });
    const local = { type: 'buyDrone', station } as const;
    expect(procurementCommand(state)).toEqual(local);
    expect(procurementView(state)?.campusFirst).toBe(true);
    const expired = structuredClone(state);
    advance(expired, 7 * DAY_STEPS);
    expect(procurementCommand(expired)).toEqual(other);
    expect(procurementView(expired)?.campusFirst).toBe(false);
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw Error(saved.reason.message);
    const restored = parseSave(saved.text);
    if (!restored.ok) throw Error(restored.reason.message);
    expect(procurementCommand(restored.state)).toEqual(local);
    must(state, { type: 'setProcurementReserve', reserve: 500 });
    const price = quoteCommand(state, local).price;
    withMoney(state, 500 + price - 1);
    expect(procurementCommand(state)).toBeNull();
    withMoney(state, 500 + price);
    const play = createPlay(state);
    play.step();
    expect(campaignOf(state).money).toBe(500);
    expect(fleetOf(state, station)).toBe(1);
    withMoney(state);
    for (let i = 1; i < bays; i++) must(state, local);
    while (state.step % STEPS_PER_SECOND !== 0) play.step();
    expect(procurementCommand(state)).toEqual({ type: 'buyBay', station });
    must(state, { type: 'buyBay', station });
    expect(procurementCommand(state)).toEqual(local);
    must(state, local);
    expect(procurementCommand(state)).toEqual(other);
    must(state, { type: 'setProcurementTarget', station, bays: 5, drones: 5 });
    expect(procurementCommand(state)).toEqual({ type: 'buyBay', station });
    must(state, { type: 'buyBay', station });
    must(state, local);
    expect(fleetOf(state, station)).toBe(4);
    expect(procurementCommand(state)).toEqual(other);
  });

  it('大学城留款随存档恢复，等片区显示才扣留，开通后自动取消', () => {
    const { state, pad } = developed();
    campaignOf(state).unlocks.showCampus = -1;
    const campusPrice = campusOpeningBudget(state)!;
    const bay = { type: 'buyBay', station: pad } as const;
    const bayCost = quoteCommand(state, bay).price;
    const enable = { type: 'setProcurementCampusReserve', enabled: true } as const;
    expectRejected(state, enable, 'procurementRequired');
    must(state, { type: 'hireProcurement' });
    must(state, { type: 'setProcurementReserve', reserve: 500 });
    must(state, { type: 'setProcurementTarget', station: pad, bays: 3, drones: 0 });
    must(state, enable);
    withMoney(state, bayCost + 500);
    expect(procurementCommand(state)).toEqual(bay);
    expect(procurementView(state)?.campusReserve).toMatchObject({ enabled: true });

    const save = serializeSave(state, 100);
    if (!save.ok) throw new Error(save.reason.message);
    const loaded = parseSave(save.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    const restored = loaded.state;
    expect(restored.procurement.reserveCampus).toBe(true);
    expect(unlock(restored, 'showCampus')).toBe(true);
    expect(procurementCommand(restored)).toBeNull();
    withMoney(restored, campusPrice + bayCost);
    expect(procurementCommand(restored)).toEqual(bay);
    must(restored, { type: 'setProcurementReserve', reserve: campusPrice + 1 });
    expect(procurementCommand(restored)).toBeNull();
    must(restored, { type: 'setProcurementReserve', reserve: 500 });

    Object.assign(campaignOf(restored).districts[1]!, { open: true, star: 4 });
    withMoney(restored, campusPrice + bayCost + 500);
    must(restored, { type: 'openDistrict', district: 2 });
    expect(restored.procurement).toMatchObject({ reserve: 500 });
    expect(restored.procurement.reserveCampus).toBeUndefined();
    expect(procurementView(restored)?.campusReserve).toBeNull();
    expect(procurementCommand(restored)).toEqual(bay);
    expectRejected(restored, enable, 'alreadyOpen');
    expect(isForwarded(enable)).toBe(true);
    expect(twinCommand({ kind: 'gate', station: 0 }, enable)).toBe(enable);
  });

  it('商务专员的专项留款可取消和读档恢复，招聘只解除专项留款', () => {
    const { state, pad } = developed();
    const enable = { type: 'setProcurementSpecialistReserve', enabled: true } as const;
    const bay = { type: 'buyBay', station: pad } as const;
    const specialist = BUSINESS_EXPANSION_V1.specialistPrice;
    const bayPrice = quoteCommand(state, bay).price;
    expectRejected(state, enable, 'procurementRequired');
    must(state, { type: 'hireProcurement' });
    expectRejected(state, enable, 'businessSpecialistLocked');
    campaignOf(state).ending = { step: state.step, days: 1, orders: 1200 };
    businessDayStart(state, 0);
    must(state, { type: 'setProcurementReserve', reserve: 500 });
    must(state, { type: 'setProcurementTarget', station: pad, bays: 3, drones: 0 });
    withMoney(state, specialist + bayPrice - 1);
    must(state, enable);
    expect(procurementCommand(state)).toBeNull();
    expect(procurementView(state)?.specialistReserve).not.toBeNull();
    must(state, { ...enable, enabled: false });
    expect(procurementCommand(state)).toEqual(bay);
    must(state, enable);

    const save = serializeSave(state, 100);
    if (!save.ok) throw new Error(save.reason.message);
    const loaded = parseSave(save.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    const restored = loaded.state;
    expect(restored.procurement.reserveSpecialist).toBe(true);
    expect(procurementCommand(restored)).toBeNull();
    withMoney(restored, specialist + bayPrice);
    expect(procurementCommand(restored)).toEqual(bay);
    must(restored, { type: 'setProcurementReserve', reserve: specialist + 1 });
    expect(procurementCommand(restored)).toBeNull();
    must(restored, { type: 'setProcurementReserve', reserve: 500 });
    withMoney(restored, specialist + bayPrice + 500);
    must(restored, { type: 'hireBusinessSpecialist' });
    expect(restored.procurement.reserve).toBe(500);
    expect(restored.procurement.reserveSpecialist).toBeUndefined();
    expect(procurementView(restored)?.specialistReserve).toBeNull();
    expect(procurementCommand(restored)).toEqual(bay);
    expectRejected(restored, enable, 'alreadyOwned');
    expect(isForwarded(enable)).toBe(true);
  });
});
