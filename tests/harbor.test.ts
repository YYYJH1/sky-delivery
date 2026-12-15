import { describe, expect, it } from 'vitest';
import { HARBOR_DISTRICTS, shopsOf } from '../src/content/strings.zh.ts';
import { CITY_IDS, STEPS_PER_SECOND, applyCommand, districtLambda, dronePrice, fleetOf, hashState, landingPadFleetPrice, mapForCity,
  openingMultiplier, quoteCommand, shopDishKind, unlock } from '../src/core/index.ts';
import { generateMapCity } from '../src/render/map-spec.ts';
import { roofsByIndex } from '../src/render/scene.ts';
import { MemoryStore, careerSlotOptions, parseSave, saveGame, serializeSave } from '../src/save/index.ts';
import { bootCity, mountainCareerReached, newCampaign, rememberCityEnding } from '../src/ui/boot.ts';
import { challengeUrl } from '../src/ui/challenge-mode.ts';
import { careerUrl, cityFromSearch, isHarborOpen } from '../src/ui/cities.ts';
import { mapLayoutFor } from '../src/ui/map-state.ts';
import { DEFAULT_VIEW, computeUiData } from '../src/ui/view-model.ts';
import { buildPadWithFleet } from '../src/ui/tags.ts';
import { playGame } from '../tools/autoplay-lib.ts';
import { campaignOf } from './campaign-helpers.ts';
import { WALL } from './save-helpers.ts';

describe('滨海经营', () => {
  it('海峡没有街区，独立生成三块陆地后仍能按原编号选择每一座屋顶和餐馆', () => {
    expect(CITY_IDS).toEqual(['original','waterTown','mountain','harbor']);
    const map = mapForCity('harbor');
    const { region, districts } = mapLayoutFor(map);
    const city = generateMapCity(map, region);
    expect(city.harbor).toEqual(districts);
    expect(city.bridges).toHaveLength(0);
    expect(city.labels.map(l => l.district)).toEqual([0,1,2]);
    expect(HARBOR_DISTRICTS).toHaveLength(3);
    for (const { rect } of city.buildings) {
      expect(districts.some(r => rect.x >= r.x-23 && rect.y >= r.y-23 &&
        rect.x+rect.w <= r.x+r.w+23 && rect.y+rect.h <= r.y+r.h+23)).toBe(true);
    }
    for (const site of [...map.shops,...map.roofs,...map.buildings]) {
      const d = map.districts[site.district]!;
      expect(site.x >= d.x0 && site.x < d.x1 && site.y >= d.y0 && site.y < d.y1).toBe(true);
    }
    expect([...roofsByIndex(city).keys()].sort((a,b)=>a-b)).toEqual(map.roofs.map((_,i)=>i));
    const menu = shopsOf('harbor');
    expect(menu).toHaveLength(map.shops.length);
    expect(city.shops.map(s=>s.shop).sort((a,b)=>a-b)).toEqual(map.shops.map((_,i)=>i));
    menu.forEach((s,i)=>{
      expect(s.district).toBe(map.shops[i]!.district);
      expect(s.kind).toBe(shopDishKind('harbor',i));
    });
  });

  it('午市西岛、晚市东岛，开业第三天开始全量', () => {
    const rate = (d:number, second:number) => districtLambda(d,second*STEPS_PER_SECOND,1,1,'harbor');
    expect(rate(1,80)).toBeGreaterThan(rate(2,80));
    expect(rate(2,245)).toBeGreaterThan(rate(1,245));
    expect([1,2,3].map(day=>openingMultiplier(2,day,'harbor'))).toEqual([0.35,0.75,1]);
    expect(openingMultiplier(1,1,'harbor')).toBe(0.35);
  });

  it('开岛前合计价等于开通费加最低站价和一架机，开通后能直接选站、配机', () => {
    const state = newCampaign(42,'harbor');
    campaignOf(state).money = 50000;
    unlock(state,'priceTags');
    for (const district of [1,2] as const) {
      unlock(state,district===1?'showOffice':'showCampus');
      campaignOf(state).districts[district-1]!.star = 4;
      const tag = computeUiData(state)!.openTags.find(t=>t.district===district)!;
      expect(tag.bundle).toBeUndefined();
      expect(applyCommand(state,tag.command).ok).toBe(true);
      const view = () => computeUiData(state,{...DEFAULT_VIEW,noteDistrict:district})!;
      const action = view().note.campusFleet?.action;
      const roofs = mapForCity('harbor').roofs.flatMap((r,i)=>r.district===district?[i]:[]);
      const price = Math.min(...roofs.map(roof=>quoteCommand(state,{type:'buildStation',roof}).price));
      expect(tag.islandBudget).toBe(tag.price+price+dronePrice(1,'harbor'));
      expect(action).toMatchObject({kind:'roof',build:'buildStation',total:tag.islandBudget!-tag.price});
      expect(view().canFocusDistricts).toBe(true);
      expect(applyCommand(state,{type:'buildStation',roof:roofs[0]!}).ok).toBe(true);
      expect(view().note.campusFleet?.action).toMatchObject({kind:'station',next:{type:'buyDrone'}});
    }
  });

  it('东岛按上场晚高峰给出起降点配机价，够钱才可配齐，零买时只给新点补机', () => {
    const {state} = playGame('balanced',42,{city:'harbor',islandFleet:4,days:15,expanded:true,newCareer:true,dailyRewards:true});
    const campaign = campaignOf(state);
    const view = () => computeUiData(state,{...DEFAULT_VIEW,noteDistrict:2})!.note.campusFleet;
    const last = campaign.peaks.findLast(p=>p.peak==='evening')!.districts.find(row=>row.district===2)!;
    const north = 7;
    const price = (roof:number) => quoteCommand(state,{type:'buildLandingPad',roof}).price + landingPadFleetPrice();
    const total = Math.min(...[7,9,10].map(price));
    campaign.money = total - 1;
    expect(view()?.action).toMatchObject({kind:'roof',build:'buildLandingPad',bundle:true,total,shortfall:1});
    expect(view()?.text).toContain(last.onTime+'/'+last.n);
    const saved = last.onTime;
    last.onTime = last.n;
    expect(view()).toBeNull();
    last.onTime = saved;
    campaign.districts[2]!.star = 4;
    expect(view()).toBeNull();
    campaign.districts[2]!.star = 3;
    campaign.money = price(north);
    const single = structuredClone(state);
    const result = buildPadWithFleet(cmd=>applyCommand(state,cmd),north);
    expect(result.done).toBe(true);
    expect(fleetOf(state,result.station!)).toBe(4);
    expect(campaign.money).toBe(0);
    expect(view()).toBeNull();
    const pad = applyCommand(single,{type:'buildLandingPad',roof:north});
    if(!pad.ok) throw Error(pad.reason);
    const before = single.drones.length;
    for(const type of ['buyDrone','buyDrone','buyBay','buyDrone','buyBay','buyDrone'] as const) {
      const action = computeUiData(single,{...DEFAULT_VIEW,noteDistrict:2})!.note.campusFleet?.action;
      expect(action).toMatchObject({kind:'station',station:pad.id,next:{type}});
      expect(applyCommand(single,{type,station:pad.id}).ok).toBe(true);
    }
    expect(single.drones).toHaveLength(before+4);
    expect(computeUiData(single,{...DEFAULT_VIEW,noteDistrict:2})!.note.campusFleet).toBeNull();
  });

  it('同一局从五张开局单跑到双岛四星，两岛都有回内港的普通单，存读一致', () => {
    const {state,record} = playGame('balanced',42,{city:'harbor',islandFleet:4,days:22,expanded:true,
      newCareer:true,dailyRewards:true,keepHistory:true});
    expect(record.nodes.ending).not.toBeNull();
    expect(campaignOf(state).districts).toHaveLength(3);
    for(const d of [1,2]){
      const source = (index:number)=>state.world.merchants[index]!.district;
      const ordinary = state.orders.filter(o=>o.line<0 && o.tDeliver>=0);
      expect(ordinary.some(o=>o.district===0 && source(o.merchant)===d)).toBe(true);
      expect(ordinary.some(o=>o.district===d && source(o.merchant)===0)).toBe(true);
    }
    const saved = serializeSave(state,WALL);
    if(!saved.ok) throw Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if(!loaded.ok) throw Error(loaded.reason.message);
    expect(hashState(loaded.state)).toBe(hashState(state));
  });

  it('山城任一档的结局和已记住的结局都能开放滨海，单独的试线不解锁', async () => {
    const store = new MemoryStore();
    expect((await bootCity(store,WALL,1,'harbor')).city).toBe('original');
    expect(isHarborOpen('waterTown',false,true)).toBe(false);
    expect(isHarborOpen('mountain',false,true)).toBe(true);
    const mountain = newCampaign(22,'mountain');
    mountain.step = 3600;
    campaignOf(mountain).ending = {step:3600, days:1, orders:200};
    const options = await careerSlotOptions(store,'mountain',2);
    expect((await saveGame(store,mountain,WALL,options)).ok).toBe(true);
    expect((await bootCity(store,WALL,7,'harbor')).city).toBe('harbor');
    const fresh = new MemoryStore();
    await rememberCityEnding(fresh,'mountain');
    expect((await bootCity(fresh,WALL,9,'original')).harborReached).toBe(true);
    expect(await mountainCareerReached(fresh)).toBe(true);
  });

  it('只有导入的滨海档也能进入谷地夜市，返回第二局，第一局独立', async () => {
    const store = new MemoryStore();
    for (const slot of [1,2] as const) {
      const options = await careerSlotOptions(store,'harbor',slot);
      expect((await saveGame(store,newCampaign(slot,'harbor'),WALL,options)).ok).toBe(true);
    }
    expect(await mountainCareerReached(store)).toBe(true);
    const url = careerUrl('https://example.test/play','harbor',2);
    expect(cityFromSearch(url.search)).toBe('harbor');
    expect(challengeUrl(challengeUrl(url.href,'valley-night').href,null).href).toBe(url.href);
    for(const slot of [2,1] as const){
      const result = await bootCity(store,WALL,17,'harbor',undefined,false,slot);
      expect(result.booted.state.config.seed).toBe(slot);
    }
  });
});
