import { describe, expect, it } from 'vitest';
import {
  DAY_STEPS, DroneState, hashState, operatingWeekDonorDrones, operatingWeekFocus, weekSupportAdvice, weekSupportHistory,
} from '../src/core/index.ts';
import { operatingWeekView } from '../src/ui/operating-week.ts';
import { batchOrders, campaignOf, must } from './campaign-helpers.ts';
import { fiveDistrictCity, officeStation } from './staff-helpers.ts';

function ready(commission = true) {
  const s = fiveDistrictCity();
  const station = officeStation(s, 2);
  must(s, { type: 'buyBay', station });
  must(s, { type: 'buyDrone', station });
  const drones = operatingWeekDonorDrones(s, station, 0);
  batchOrders(s, 0, 0, { onTime: 12 });
  batchOrders(s, 1, 0, { onTime: 12 });
  s.step = DAY_STEPS + 1;
  must(s, { type: 'startOperatingWeek', ...(commission && { commission: 'support' as const }) });
  const shop = s.world.merchants[0]!;
  const setDistance = (distance: number) => Object.assign(s.stations[station]!, { x: shop.x + distance, y: shop.y });
  setDistance(100);
  return { s, station, drones, setDistance };
}

describe('林晓跨区支援候选', () => {
  it('按拟借机顺序累计本区、重点区和其他区的普通单，剔除活动、团餐、超时和取消', () => {
    const { s, station, drones } = ready();
    batchOrders(s, 2, 0, { onTime: 5, late: 1, cancelled: 1 });
    const campus = s.orders.filter(o => o.district === 2);
    for (const o of campus) o.drone = drones[0]!;
    campus[0]!.line = 0;
    campus[1]!.southMarketFair = true;
    campus[2]!.districtActivity = 2;
    for (const o of s.orders.filter(o => o.district < 2)) o.drone = drones[1]!;
    const focus = operatingWeekFocus(s, 1)!;
    const before = hashState(s);
    expect(weekSupportHistory(s, focus)?.(drones, 1)).toEqual([
      { local: 0, target: 0, other: 2 },
      { local: 12, target: 12, other: 2 },
    ]);
    const loads = (open: boolean) => operatingWeekView(s, open)?.week?.support.stationOptions.find(o => o.id === station)?.loads;
    expect(loads(false)).toBeUndefined();
    expect(loads(true)?.[1]).toContain('写字楼区 12 单');
    expect(hashState(s)).toBe(before);
    s.orders.length = 0;
    expect(loads(true)).toBeUndefined();
  });

  it('建议只读，采纳后不替换已有安排。撤回后仍需再次确认', () => {
    const { s, station, drones } = ready();
    const before = hashState(s);
    expect(weekSupportAdvice(s)).toMatchObject({ reason: 'offer', choice: { station, idle: 3 } });
    expect(operatingWeekView(s)?.week?.support.advice?.station).toBe(station);
    expect(operatingWeekView(s, false)?.week?.support.advice).toBeNull();
    expect(hashState(s)).toBe(before);
    const { district, peak } = operatingWeekFocus(s, 1)!;
    const cmd = { type: 'setWeekSupport', station, count: 1, district, peak } as const;
    must(s, cmd);
    expect(weekSupportAdvice(s)).toBeNull();
    expect(campaignOf(s).operatingWeek!.support[0]!.drones).toEqual([drones[0]]);
    must(s, { ...cmd, station: null });
    expect(weekSupportAdvice(s)?.reason).toBe('offer');
    expect(campaignOf(s).operatingWeek!.support).toEqual([]);
  });

  it('不能拿空闲同事替代实际排第一的机，保留一架空机，远站不建议', () => {
    const { s, drones, setDistance } = ready();
    const [one, two, three] = drones.map(id => s.drones[id]!);
    one!.state = DroneState.Fly;
    expect(weekSupportAdvice(s)?.reason).toBe('busy');
    one!.state = DroneState.Dock;
    two!.state = DroneState.Fly;
    three!.state = DroneState.Fly;
    expect(weekSupportAdvice(s)?.reason).toBe('busy');
    two!.state = DroneState.Dock;
    setDistance(5000);
    expect(weekSupportAdvice(s)?.reason).toBe('far');
    setDistance(100);
    expect(weekSupportAdvice(s)?.reason).toBe('offer');
  });

  it('借出上场主力会让本区低于底线时，留给玩家判断', () => {
    const { s, drones } = ready();
    for (const o of s.orders.filter(o => o.district === 1).slice(0, 3)) o.drone = drones[0]!;
    expect(weekSupportAdvice(s)?.reason).toBe('local');
    expect(operatingWeekView(s)?.week?.support.stationOptions.length).toBeGreaterThan(0);
  });

  it('没有支援委托且上场达标时不建议借机。订单不足不补成绩', () => {
    const { s } = ready(false);
    expect(weekSupportAdvice(s)?.reason).toBe('steady');
    const target = s.orders.filter(o => o.district === 0);
    for (const o of target.slice(0, 3)) o.tDeliver = o.tOrder + 500;
    expect(weekSupportAdvice(s)?.reason).toBe('offer');
    target[0]!.tOrder = 0;
    expect(weekSupportAdvice(s)?.reason).toBe('sample');
  });
});
