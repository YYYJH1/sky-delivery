import { describe, expect, it } from 'vitest';
import {
  DAY_STEPS, DroneState, FESTIVAL_MARKET, RANGE, addOrder, buildRound, dispatchRound, festivalMarketOffer,
  hashState, replayOnCopy, weekendWaves,
} from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { settleOperatingWeekDay } from '../src/core/campaign/operating-week.ts';
import { settleSouthMarketFair, southMarketFairArrivals } from '../src/core/campaign/south-market-fair.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { southFairView } from '../src/ui/south-fair.ts';
import { operatingWeekView } from '../src/ui/operating-week.ts';
import { mealPackerPost } from '../src/render/scene.ts';
import { campaignOf, expectRejected, must } from './campaign-helpers.ts';
import { deliverOnTime, fiveDistrictCity } from './staff-helpers.ts';

const f = FESTIVAL_MARKET;
const plan = { type: 'bookSouthMarketFair', day: 6, slot: 'early', weekend: { mode: 'festival', helper: false } } as const;

function eve() {
  const s = fiveDistrictCity();
  must(s, { type: 'startOperatingWeek' });
  for (let i = 0; i < 5; i++) settleOperatingWeekDay(s, i, []);
  s.step = 5 * DAY_STEPS;
  return s;
}
function reload(s: SimState) {
  const saved = serializeSave(s, 0);
  if (!saved.ok) throw new Error(saved.reason.message);
  const loaded = parseSave(saved.text);
  if (!loaded.ok) throw new Error(loaded.reason.message);
  expect(hashState(loaded.state)).toEqual(hashState(s));
  return loaded.state;
}
function serveBatch(s: SimState, slot: 'early' | 'late', index: number) {
  s.step = 6 * DAY_STEPS + weekendWaves(slot, 'festival')[index]!.tick;
  southMarketFairArrivals(s);
  southMarketFairArrivals(s);
}

describe('节庆夜市', () => {
  it('两家店都营业才接单，不和别的活动叠加，收费选项无效', () => {
    const s = eve();
    expect(festivalMarketOffer(s)?.shop).toBe(f.shop);
    expectRejected(s, { ...plan, weekend: {mode: 'festival', helper: true} }, 'southMarketFairUnavailable');
    const other = structuredClone(s);
    campaignOf(other).shopOpen[f.returnShop] = false;
    expect(festivalMarketOffer(other)).toBeNull();
    expectRejected(other, plan, 'southMarketFairUnavailable');
    const old = structuredClone(s);
    must(s, plan);
    expect(replayOnCopy(old, s, plan)).toBe(true);
    expect(campaignOf(s).money).toEqual(campaignOf(old).money);
    expectRejected(s, plan, 'southMarketFairUnavailable');
    expect(festivalMarketOffer(s)).toBeNull();
    expect(southFairView(s)?.scheduled).toContain('节庆夜市');
    expect(operatingWeekView(s)?.week?.activities.planned).toContain('节庆夜市');
  });

  it.each(['early','late'] as const)('两批读档、切换出餐店和单次奖励 %s', slot => {
    let s = eve();
    must(s, {...plan, slot});
    settleOperatingWeekDay(s, 5, []);
    s = reload(s);
    serveBatch(s, slot, 0);
    expect(mealPackerPost(s)?.shop).toBe(f.shop);
    expect(s.orders.filter(o=>o.festivalLeg==='out' && o.merchant===f.shop)).toHaveLength(f.waveSize);
    expect(southFairView(s)?.next).toContain('南岸饼铺');
    s = reload(s);
    serveBatch(s, slot, 0);
    serveBatch(s, slot, 1);
    expect(mealPackerPost(s)?.shop).toBe(f.returnShop);
    expect(s.orders.filter(o=>o.festivalLeg==='back' && o.merchant===f.returnShop)).toHaveLength(f.waveSize);
    const events=s.orders.filter(o=>o.festivalLeg);
    expect(new Set(events.map(o=>o.id)).size).toBe(f.count);
    const balance=campaignOf(s).money;
    events.forEach(deliverOnTime);
    s.step += 100;
    settleSouthMarketFair(s);
    s=reload(s);
    settleSouthMarketFair(s);
    expect(campaignOf(s).money).toBe(balance+f.reward);
    settleOperatingWeekDay(s, 6, []);
    const last=operatingWeekView(reload(s))!.week!.roster[6]!.details.join(' ');
    expect(last).toContain('节庆夜市');
    expect(last).toContain('夜宵');
    expect(last).toContain('返航空机');
    expect(last).not.toContain('帮工');
  });

  it('试用仅覆盖第二批，空机需满足电量和改装开关，不改普通订单的资格', () => {
    const s = eve();
    must(s,plan);
    serveBatch(s,'early',0);
    serveBatch(s,'early',1);
    const regular = addOrder(s,{merchant:f.returnShop,building:47,portion:1,prepSteps:10});
    const d=s.drones[0]!;
    const site=s.stations[d.station]!;
    site.occupied--;
    Object.assign(d,{station:-1,x:275,y:1270,tx:site.x,ty:site.y,target:d.home,departed:d.home,battery:RANGE,returning:true,state:DroneState.Fly});
    const eligible = () => {
      const r=buildRound(s);
      const i=r.free.indexOf(d);
      return i<0 ? [] : r.orders.filter((_,k)=>r.ok[i*r.orders.length+k]);
    };
    expect(eligible().map(o=>o.festivalLeg)).toEqual(Array(12).fill('back'));
    d.battery=1;
    expect(eligible()).toEqual([]);
    d.battery=RANGE;
    s.equipment.airPickup=false;
    expect(eligible()).toEqual([]);
    s.equipment.airPickup=true;
    expect(eligible()).toContain(regular);
    delete s.equipment.airPickup;
    s.pending=s.pending.filter(id=>s.orders[id-s.orderBase]!.festivalLeg==='back');
    dispatchRound(s);
    expect(campaignOf(s).southMarketFair!.weekend!.pickups).toBe(1);
    expect(s.equipment.airPickup).toBeUndefined();
  });
});
