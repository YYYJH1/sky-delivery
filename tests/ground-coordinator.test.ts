import { describe, expect, it } from 'vitest';
import {
  DAY_STEPS, VehicleState, addOrder, currentRestriction, groundDuty, groundDutyStation, hashState,
  refreshShops, touchesRestrictedArea,
} from '../src/core/index.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { staffLines, staffPaper, staffPaperOpen } from '../src/ui/staff.ts';
import { recordPeakSummary } from '../src/core/campaign/summary.ts';
import { summaryTicket } from '../src/ui/tickets.ts';
import { groundView } from '../src/ui/ground.ts';
import { miniStatus } from '../src/ui/mini-status.ts';
import { campaignOf, must, quietState, withMoney } from './campaign-helpers.ts';

function valley(vehicles = 1) {
  const s = withMoney(quietState({ city: 'mountain' }));
  campaignOf(s).districts[1]!.open = true;
  refreshShops(s);
  must(s, { type: 'buildGroundStation', node: 0 });
  for (let i = 0; i < vehicles; i++) must(s, { type: 'buyVehicle', station: 0 });
  return s;
}

describe('配送协调员程悦', () => {
  it('晚高峰按限飞时段下单统计，跨界单只算一次，取消和待送单留在分母', () => {
    const s = valley();
    const area = currentRestriction(s)!;
    const inside = (p: {x: number; y: number}) => p.x >= area.x0 && p.x <= area.x1 && p.y >= area.y0 && p.y <= area.y1;
    const shop = s.world.merchants.findIndex(inside);
    const home = s.world.buildings.findIndex(inside);
    for (const [step, m, b, resolved] of [
      [area.start - 1, shop, home, 1], [area.start, 0, home, 1], [area.start + 2, shop, 0, -1],
      [area.start + 3, shop, home, 0], [area.end - 1, 0, 0, 1], [area.end, 0, 0, 1],
    ] as const) {
      s.step = step;
      const order = addOrder(s, { merchant: m, building: b, portion: 1, prepSteps: 1 });
      if (resolved === 1) order.tDeliver = step + 1;
      if (resolved === -1) order.tCancel = step + 1;
    }
    s.step = 3400;
    const record = recordPeakSummary(s, 0, 'evening');
    expect(record.nightReview).toEqual({ market: {onTime: 1, total: 3}, outside: {onTime: 1, total: 1} });
    expect(summaryTicket(record, 0, false).night).toEqual(['夜市内准时 1/3 单', '区外准时 1/1 单']);
    s.step = DAY_STEPS + area.start;
    expect(groundView(s)?.shift?.previous).toContain('夜市 1/3');
    expect(recordPeakSummary(valley(), 0, 'noon').nightReview).toBeUndefined();
    expect(recordPeakSummary(valley(), 0, 'evening').nightReview).toBeUndefined();
  });
  it('只有有车的山城车库显示协调员，提前半小时上岗，解禁收工，次日重新上岗', () => {
    expect(groundDuty(quietState())).toBeNull();
    expect(groundDuty(quietState({city: 'waterTown'}))).toBeNull();
    const s = valley(0);
    const { start, end } = currentRestriction(s)!;
    s.step = start - 151;
    expect(groundDuty(s)).toBeNull();
    s.step++;
    expect(staffPaper('coordinator', s)).toBeNull();
    must(s, {type:'buyVehicle', station:0});
    const before = hashState(s);
    expect(groundDuty(s)).toMatchObject({ station:0, active:false, total:1, idle:1, mode:'eta' });
    expect(staffLines(s).coordinator).toContain('17:50');
    expect(miniStatus(s)).toContain('程悦');
    expect(groundView(s)?.shift?.title).toContain('18:50');
    expect(staffPaper('coordinator',s)).toEqual({kind:'garage',station:0});
    expect(hashState(s)).toBe(before);
    s.step = end;
    expect(groundDutyStation(s)).toBeNull();
    expect(groundView(s)?.shift).toBeNull();
    expect(staffLines(s).coordinator).toBeUndefined();
    s.step = DAY_STEPS + start;
    expect(groundDuty(s)).toMatchObject({active:true,start:s.step,end:end+DAY_STEPS});
  });
  it('跨车库数车，优先去车辆多的车库。出勤、退款和关窗按实际状态更新', () => {
    const s = valley();
    s.step = currentRestriction(s)!.start;
    must(s, {type:'buildGroundStation',node:2});
    must(s, {type:'buyVehicle',station:1});
    expect(groundDutyStation(s)).toBe(0);
    const last = must(s, {type:'buyVehicle',station:1});
    const paper = staffPaper('coordinator',s)!;
    expect(paper).toEqual({kind:'garage',station:1});
    const open = { activityDistrict:null, operatingWeek:false, business:false, station:1, garage:1 };
    expect(staffPaperOpen(paper,open)).toBe(true);
    expect(staffPaperOpen(paper,{...open,garage:null})).toBe(false);
    s.ground!.vehicles[1]!.state=VehicleState.Return;
    expect(groundDuty(s)).toMatchObject({station:1,total:3,idle:2});
    must(s,{type:'refundVehicle',vehicle:last});
    expect(groundDuty(s)).toMatchObject({station:0,total:2,idle:1});
  });
  it('待派按真实取餐点和目的地计算，换派单方式不扣钱，读档保留', () => {
    const s = valley(2);
    s.step = currentRestriction(s)!.start;
    const {x0,x1,y0,y1} = currentRestriction(s)!;
    const inside = (p:{x:number;y:number}) => p.x>=x0 && p.x<=x1 && p.y>=y0 && p.y<=y1;
    const shop = s.world.merchants.findIndex(inside);
    const building = s.world.buildings.findIndex(inside);
    for(const [m,b] of [[shop,0],[0,building],[shop,building],[0,0]] as const) {
      addOrder(s,{merchant:m,building:b,portion:1,prepSteps:20});
    }
    expect(s.orders.map(o=>touchesRestrictedArea(s,o))).toEqual([true,true,true,false]);
    expect(groundDuty(s)?.waiting).toBe(3);
    expect(staffLines(s).coordinator).toContain('待派 3 单');
    const money = campaignOf(s).money;
    must(s,{type:'setGroundDispatchMode',mode:'reserveDuringRestriction'});
    expect(groundView(s)?.shift?.hint).toContain('只接');
    expect(campaignOf(s).money).toBe(money);
    const file = serializeSave(s,0);
    if (!file.ok) throw new Error(file.reason.message);
    const reload = parseSave(file.text);
    if (!reload.ok) throw new Error(reload.reason.message);
    expect(groundDuty(reload.state)).toEqual(groundDuty(s));
    expect(groundDuty(reload.state)?.mode).toBe('reserveDuringRestriction');
  });
});
