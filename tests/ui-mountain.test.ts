// 山城在界面和存档层的接入：城市编号的往返，开放条件，存档分槽，新开经营，名称表，原城独有的内容不出现在山城。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WATER_TOWN_MAP } from '../src/content/cities_v1.ts';
import { MOUNTAIN_MAP, MOUNTAIN_TRANSFER, MOUNTAIN_TRANSFER_SPOTS, MOUNTAIN_VALLEY_ROADS } from '../src/content/mountain_v1.ts';
import { MOUNTAIN_SHOP_DISH_KINDS } from '../src/content/mountain_rules_v1.ts';
import { DISTRICTS, MOUNTAIN_DISTRICTS, MOUNTAIN_SHOPS, SHOPS, STR, districtName, fmt, shopsOf } from '../src/content/strings.zh.ts';
import { createState, districtShown, hashState, isCityId, mapForCity, refreshShops, unlock } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { groundDropMarks, groundRoads } from '../src/render/ground.ts';
import { LABEL_METRICS } from '../src/render/city.ts';
import { MOUNTAIN_LABEL_CHARS, generateMapCity } from '../src/render/map-spec.ts';
import { districtModes, roofsByIndex } from '../src/render/scene.ts';
import { transferSize } from '../src/render/transfer.ts';
import {
  CAREER_SLOTS, MemoryStore, citySlotOptions, encodeSaveCode, loadGame, readCareerCatalog, saveGame, slotKey, startCareer, writeCheckpoint,
} from '../src/save/index.ts';
import {
  bootCity, newCampaign, readCityArchive, readImport, rememberCityEnding, waterTownCareerCompleted,
} from '../src/ui/boot.ts';
import { careerFromSearch, careerUrl, cityFromSearch, cityUrl } from '../src/ui/cities.ts';
import { challengeUrl } from '../src/ui/challenge-mode.ts';
import { mapLayoutFor } from '../src/ui/map-state.ts';
import { buildingNames, orderHoverText, placeOfBuilding } from '../src/ui/names.ts';
import { noteView } from '../src/ui/note.ts';
import { failureContext, failureText } from '../src/ui/reasons.ts';
import { createSavePanelFlow } from '../src/ui/save-panel-flow.ts';
import { savePanel } from '../src/ui/state.ts';
import { openDistrictLabel, openDistrictTags } from '../src/ui/tags.ts';
import { endingText, tipText } from '../src/ui/tips.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import { playGame } from '../tools/autoplay-lib.ts';
import { campaignOf } from './campaign-helpers.ts';
import { WALL } from './save-helpers.ts';

const WEST = 0;
const VALLEY = 1;
const EAST = 2;
const SUMMIT = 3;

afterEach(() => {
  savePanel.value = null;
});

function endedState(city: 'original' | 'waterTown', seed = 3): SimState {
  const state = createState({ mode: 'campaign', seed, city });
  state.step = 3600;
  campaignOf(state).ending = { step: 3600, days: 1, orders: 200 };
  return state;
}

describe('山城的网址和城市编号', () => {
  it('网址里的 city=mountain 读成山城，别的写法读成原城，换城和换档的网址往返', () => {
    expect(cityFromSearch('?city=mountain&look=night')).toBe('mountain');
    expect(cityFromSearch('?city=waterTown')).toBe('waterTown');
    expect(cityFromSearch('?city=Mountain')).toBe('original');
    expect(cityFromSearch('')).toBe('original');
    const url = cityUrl('https://example.test/game?look=night#roof', 'mountain');
    expect(url.searchParams.get('city')).toBe('mountain');
    expect(cityFromSearch(url.search)).toBe('mountain');
    expect(cityUrl(url.href, 'original').href).toBe('https://example.test/game?look=night#roof');
    const second = careerUrl('https://example.test/game', 'mountain', 2);
    expect(cityFromSearch(second.search)).toBe('mountain');
    expect(careerFromSearch(second.search)).toBe(2);
    expect(careerFromSearch(cityUrl(second.href, 'waterTown').search)).toBeUndefined();
  });

  it('挑战的网址保留来源城市：从山城进挑战、下一关和返回都回到山城', () => {
    const source = 'https://example.test/game?city=mountain&look=night';
    const challenge = challengeUrl(source, 'double-peak');
    expect(cityFromSearch(challenge.search)).toBe('mountain');
    expect(challengeUrl(challenge.href, null).href).toBe(source);
  });

  it('山城的状态经导出码往返之后仍是山城，存档的校验认得这个城市', async () => {
    const result = playGame('balanced', 3, { city: 'mountain', days: 3, newCareer: true });
    const exported = await encodeSaveCode(result.state, WALL);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const imported = await readImport(exported.code);
    expect(imported).toMatchObject({ ok: true, state: { config: { city: 'mountain' } } });
    if (!imported.ok) return;
    expect(hashState(imported.state)).toBe(hashState(result.state));
    expect(isCityId(imported.state.config.city)).toBe(true);
  });
});

describe('山城的存档分槽', () => {
  it('每座城的主档、备份和手动档各在自己的键前缀下，山城的键是 city.mountain.', async () => {
    expect(citySlotOptions('mountain').namespace).toBe('sky-delivery.city.mountain.');
    expect(citySlotOptions('mountain', 'x.').namespace).toBe('x.city.mountain.');
    expect(citySlotOptions('waterTown').namespace).toBe('sky-delivery.city.waterTown.');
    const store = new MemoryStore();
    const mountain = newCampaign(31, 'mountain');
    mountain.step = 1200;
    expect((await saveGame(store, mountain, WALL, citySlotOptions('mountain'))).ok).toBe(true);
    mountain.step = 2400;
    expect((await saveGame(store, mountain, WALL + 1, citySlotOptions('mountain'))).ok).toBe(true);
    expect(await store.get(slotKey('main', 'sky-delivery.city.mountain.'))).not.toBeNull();
    expect(await store.get(slotKey('backup1', 'sky-delivery.city.mountain.'))).not.toBeNull();
    expect(await store.get(slotKey('main'))).toBeNull();
    expect(await store.get(slotKey('main', 'sky-delivery.city.waterTown.'))).toBeNull();
    const loaded = await loadGame(store, WALL, citySlotOptions('mountain'));
    expect(loaded.status).toBe('ok');
    expect(loaded.state?.step).toBe(2400);
    expect(loaded.state?.config.city).toBe('mountain');
  });

  it('山城的存档读不进别的城市的存档位，别的城市的状态存不进山城的位', async () => {
    const store = new MemoryStore();
    expect((await saveGame(store, newCampaign(1), WALL, citySlotOptions('mountain'))).ok).toBe(false);
    expect((await saveGame(store, newCampaign(1, 'mountain'), WALL, citySlotOptions('waterTown'))).ok).toBe(false);
    expect((await saveGame(store, newCampaign(1, 'mountain'), WALL, citySlotOptions('original'))).ok).toBe(false);
    await saveGame(store, newCampaign(2, 'mountain'), WALL, citySlotOptions('mountain'));
    const wrong = await loadGame(store, WALL, { ...citySlotOptions('mountain'), expectedCity: 'waterTown' });
    expect(wrong.state).toBeNull();
  });

  it('每座城有两个经营档、三份手动档：山城的第二个经营档和手动档与第一个互不相干', async () => {
    const store = new MemoryStore();
    const first = newCampaign(41, 'mountain');
    first.step = 600;
    expect((await saveGame(store, first, WALL, citySlotOptions('mountain'))).ok).toBe(true);
    await startCareer(store, 'mountain', 2, newCampaign(42, 'mountain'), { savedAt: WALL, expectedToken: null });
    const catalog = await readCareerCatalog(store, 'mountain');
    expect(CAREER_SLOTS).toEqual([1, 2]);
    expect(catalog.slots.map((entry) => entry.occupied)).toEqual([true, true]);
    expect(catalog.last).toBe(2);
    expect(catalog.slots.map((entry) => entry.step)).toEqual([600, 0]);
    const checkpoint = await writeCheckpoint(store, 1, first, { name: '山城一', savedAt: WALL, expectedToken: null }, citySlotOptions('mountain'));
    expect(checkpoint.token).not.toBeNull();
    expect((await readCareerCatalog(store, 'original')).slots.map((entry) => entry.occupied)).toEqual([false, false]);
    expect((await readCareerCatalog(store, 'waterTown')).slots.map((entry) => entry.occupied)).toEqual([false, false]);
  });
});

describe('山城的开放条件', () => {
  it('原城结局之后能进水乡，水乡没有结局时进不了山城：请求山城回到水乡', async () => {
    const store = new MemoryStore();
    await saveGame(store, endedState('original'), WALL, citySlotOptions('original'));
    const asked = await bootCity(store, WALL, 8, 'mountain');
    expect(asked.city).toBe('waterTown');
    expect(asked.mountainReached).toBe(false);
    expect(asked.booted.savedStep).toBeNull();
    const original = await bootCity(store, WALL, 8, 'original');
    expect(original).toMatchObject({ city: 'original', waterTownReached: true, mountainReached: false });
  });

  it('什么都没通过时请求山城回到原城', async () => {
    const asked = await bootCity(new MemoryStore(), WALL, 8, 'mountain');
    expect(asked.city).toBe('original');
    expect(asked).toMatchObject({ waterTownReached: false, mountainReached: false });
  });

  it('水乡有过结局之后，山城开放，可以新开，山城的档案空着，两座城的卡也都开放', async () => {
    const store = new MemoryStore();
    await saveGame(store, endedState('original'), WALL, citySlotOptions('original'));
    await saveGame(store, endedState('waterTown', 4), WALL, citySlotOptions('waterTown'));
    expect(await waterTownCareerCompleted(store)).toBe(true);
    const fresh = await bootCity(store, WALL, 8, 'mountain');
    expect(fresh).toMatchObject({ city: 'mountain', mountainReached: true, waterTownReached: true });
    expect(fresh.booted.savedStep).toBeNull();
    expect(fresh.booted.state.config.city).toBe('mountain');
    expect(campaignOf(fresh.booted.state).money).toBe(0);
    expect(fresh.booted.state.drones.filter((d) => !d.removed)).toHaveLength(2);
    expect(await readCityArchive(store, 'mountain')).toBeNull();
    expect(await bootCity(store, WALL, 8, 'original')).toMatchObject({ mountainReached: true });
    expect(await bootCity(store, WALL, 8, 'waterTown')).toMatchObject({ city: 'waterTown', mountainReached: true });
  });

  it('水乡的结局记在存储里：存档回退或被新档替换之后山城仍然开放', async () => {
    const store = new MemoryStore();
    await saveGame(store, endedState('original'), WALL, citySlotOptions('original'));
    await saveGame(store, createState({ mode: 'campaign', seed: 5, city: 'waterTown' }), WALL, citySlotOptions('waterTown'));
    expect(await waterTownCareerCompleted(store)).toBe(false);
    await rememberCityEnding(store, 'waterTown');
    expect(await waterTownCareerCompleted(store)).toBe(true);
    expect((await bootCity(store, WALL, 8, 'mountain')).city).toBe('mountain');
    expect(await store.get('sky-delivery.water-town-ending')).toBe('1');
    expect(await store.get('sky-delivery.original-ending')).toBeNull();
  });

  it('山城已有存档的玩家总能继续玩山城，也能在地图册里看到它的进度', async () => {
    const store = new MemoryStore();
    const state = newCampaign(61, 'mountain');
    state.step = 7350;
    campaignOf(state).money = 452;
    expect((await saveGame(store, state, WALL, citySlotOptions('mountain'))).ok).toBe(true);
    const resumed = await bootCity(store, WALL, 8, 'mountain');
    expect(resumed).toMatchObject({ city: 'mountain', mountainReached: true });
    expect(resumed.booted.savedStep).toBe(7350);
    expect(campaignOf(resumed.booted.state).money).toBe(452);
    expect((await readCityArchive(store, 'mountain'))?.step).toBe(7350);
    expect(await readCityArchive(store, 'waterTown')).toBeNull();
  });

  function setupFlow(unlocked: { water: boolean; mountain: boolean | undefined }) {
    const store = new MemoryStore();
    const game = createState({ mode: 'campaign', seed: 12, city: 'waterTown' });
    const host = {
      city: 'waterTown' as const, game, store, namespace: undefined, career: 1 as const,
      waterTownUnlocked: () => unlocked.water,
      ...(unlocked.mountain === undefined ? {} : { mountainUnlocked: () => unlocked.mountain as boolean }),
      freshState: (city: 'original' | 'waterTown' | 'mountain') => createState({ mode: 'campaign', seed: 12, city }),
      now: () => WALL,
      currentAuto: () => ({ auto: { step: game.step, savedAt: WALL }, status: 'saved' as const }),
      saveNow: vi.fn(async () => undefined),
      prepareReplacement: vi.fn(async () => true),
      resumeAfterFailure: vi.fn(),
      enterCity: vi.fn(),
      continueCity: vi.fn(),
      copyCode: vi.fn(async () => false),
    };
    const flow = createSavePanelFlow(host);
    const ready = async (): Promise<void> => {
      await expect.poll(() => savePanel.peek()?.loading === false && savePanel.peek()?.busy === false).toBe(true);
    };
    return { host, flow, ready, store };
  }

  it('新开一局的城市页签：山城没有开放时不能选，不能新建经营档；开放之后可以', async () => {
    const locked = setupFlow({ water: true, mountain: false });
    locked.flow.open('new');
    await locked.ready();
    expect(savePanel.peek()).toMatchObject({ waterTownUnlocked: true, mountainUnlocked: false });
    locked.flow.command({ type: 'city', city: 'mountain' });
    await locked.ready();
    expect(savePanel.peek()?.selected).toBe('waterTown');
    locked.flow.command({ type: 'createCareer', slot: 2, replace: false, token: null });
    await locked.ready();
    locked.flow.close();

    const open = setupFlow({ water: true, mountain: true });
    open.flow.open('new');
    await open.ready();
    expect(savePanel.peek()).toMatchObject({ mountainUnlocked: true });
    open.flow.command({ type: 'city', city: 'mountain' });
    await open.ready();
    expect(savePanel.peek()?.selected).toBe('mountain');
    const token = savePanel.peek()!.careerToken;
    open.flow.command({ type: 'createCareer', slot: 1, replace: false, token });
    await open.ready();
    expect(open.host.enterCity).toHaveBeenCalledWith('mountain', 1);
    expect((await readCareerCatalog(open.store, 'mountain')).slots.map((entry) => entry.occupied)).toEqual([true, false]);
    open.flow.close();

    // 旧的调用方没有给山城的判断时，按没有开放算
    const legacy = setupFlow({ water: true, mountain: undefined });
    legacy.flow.open('new');
    await legacy.ready();
    expect(savePanel.peek()?.mountainUnlocked).toBe(false);
    legacy.flow.close();
  });

  it('替换一个有结局的水乡经营档时，把水乡的结局记下来，山城仍然开放', async () => {
    const { host, flow, ready, store } = setupFlow({ water: true, mountain: true });
    campaignOf(host.game).ending = { step: 3600, days: 1, orders: 10 };
    await saveGame(store, host.game, WALL, citySlotOptions('waterTown'));
    flow.open('new');
    await ready();
    flow.command({ type: 'career', slot: 1 });
    await ready();
    const token = savePanel.peek()!.careerToken;
    flow.command({ type: 'createCareer', slot: 1, replace: true, token });
    await ready();
    expect(await store.get('sky-delivery.water-town-ending')).toBe('1');
    flow.close();
  });
});

describe('山城的名称', () => {
  it('片区名：西坡餐街、谷地广场、东坡小区、山顶景区，原城和水乡的名字不变', () => {
    expect([0, 1, 2, 3].map((k) => districtName(k as 0 | 1 | 2 | 3, 'mountain'))).toEqual([...MOUNTAIN_DISTRICTS]);
    expect(districtName(1, 'waterTown')).toBe(STR.city.waterMarket);
    expect(districtName(1)).toBe('写字楼区');
    expect(districtName(3)).toBe(DISTRICTS[3]);
    expect(() => districtName(4, 'mountain')).toThrow(RangeError);
    expect(STR.city.mountain).toBe('山城');
    // 片区名按字数留排版宽度，名称改字数时 map-spec.ts 的 MOUNTAIN_LABEL_CHARS 要同步
    expect(MOUNTAIN_DISTRICTS.map((name) => MOUNTAIN_MAP.districts.length === 4 && [...name].length)).toEqual([4, 4, 4, 4]);
    expect(MOUNTAIN_DISTRICTS.map((name) => [...name].length)).toEqual([...MOUNTAIN_LABEL_CHARS]);
  });

  it('店名表：山城一份，33 家，名字互不相同也不与原城重名，片区和菜品类别与地图表一致', () => {
    expect(shopsOf('mountain')).toBe(MOUNTAIN_SHOPS);
    expect(shopsOf('waterTown')).toBe(SHOPS);
    expect(shopsOf()).toBe(SHOPS);
    expect(MOUNTAIN_SHOPS.length).toBe(MOUNTAIN_MAP.shops.length);
    expect(new Set(MOUNTAIN_SHOPS.map((shop) => shop.name)).size).toBe(MOUNTAIN_SHOPS.length);
    const original = new Set(SHOPS.map((shop) => shop.name));
    for (const shop of MOUNTAIN_SHOPS) {
      expect(original.has(shop.name), shop.name).toBe(false);
      expect(shop.name.length).toBeGreaterThanOrEqual(3);
      expect(shop.name.length).toBeLessThanOrEqual(6);
      expect(shop.dish.length).toBeGreaterThan(1);
    }
    MOUNTAIN_SHOPS.forEach((shop, i) => {
      expect(shop.district, shop.name).toBe(MOUNTAIN_MAP.shops[i]!.district);
      expect(shop.kind, shop.name).toBe(MOUNTAIN_SHOP_DISH_KINDS[i]);
    });
    for (const kind of ['noodle', 'riceNoodle', 'riceBowl', 'dumpling', 'coffee', 'sweetSoup', 'friedRice', 'grill', 'pancake']) {
      expect(MOUNTAIN_SHOPS.some((shop) => shop.kind === kind), kind).toBe(true);
    }
    expect(MOUNTAIN_SHOPS.some((shop) => shop.kind === 'malatang')).toBe(true);
  });

  it('楼名：西坡和东坡是「{n} 号院」，谷地是「{字母} 座」，山顶景区是「{n} 号民宿」，东坡的医院叫「医院」，片区名在前', () => {
    const names = buildingNames(MOUNTAIN_MAP.buildings);
    const hospital = MOUNTAIN_MAP.buildings.findIndex((b) => b.kind === 'hospital');
    expect(names[hospital]).toBe('医院');
    expect(placeOfBuilding(hospital, 'mountain')).toBe('东坡小区 医院');
    expect(placeOfBuilding(0, 'mountain')).toBe('西坡餐街 1 号院');
    const firstValley = MOUNTAIN_MAP.buildings.findIndex((b) => b.district === VALLEY);
    expect(placeOfBuilding(firstValley, 'mountain')).toBe('谷地广场 A 座');
    const firstSummit = MOUNTAIN_MAP.buildings.findIndex((b) => b.district === SUMMIT);
    expect(placeOfBuilding(firstSummit, 'mountain')).toBe('山顶景区 1 号民宿');
    expect(placeOfBuilding(MOUNTAIN_MAP.buildings.length - 1, 'mountain')).toBe('山顶景区 6 号民宿');
    // 东坡的住宅按住宅数序号，医院不占序号：1 号院一直排到最后一栋，中间没有缺号
    const eastNames = MOUNTAIN_MAP.buildings.flatMap((b, i) => (b.district === EAST && i !== hospital ? [names[i]] : []));
    expect(eastNames.every((name) => /^\d+ 号院$/.test(name!))).toBe(true);
    expect(eastNames).toEqual(Array.from({ length: eastNames.length }, (_, i) => `${i + 1} 号院`));
    expect(placeOfBuilding(0)).not.toBe(placeOfBuilding(0, 'mountain'));
    expect(placeOfBuilding(0, 'waterTown')).toBe('老街 1 号院');
  });

  it('订单悬停：山城的订单写山城的楼名和店名、菜名', () => {
    const order = { merchant: 0, building: 0, tOrder: 0 };
    const text = orderHoverText(order, 30, 'mountain');
    expect(text).toContain('西坡餐街 1 号院');
    expect(text).toContain(MOUNTAIN_SHOPS[0]!.dish);
    expect(orderHoverText(order, 30)).toContain(SHOPS[0]!.dish);
    expect(() => orderHoverText({ ...order, merchant: 40 }, 0, 'mountain')).toThrow(RangeError);
  });
});

describe('山城的界面文字', () => {
  it('开通价签、便签和结局的文字写山城的片区', () => {
    expect(openDistrictLabel(VALLEY, 200, 'mountain')).toContain('谷地广场');
    expect(openDistrictLabel(SUMMIT, 3200, 'mountain')).toContain('山顶景区');
    const tip = { id: 'openOffice' as const, step: 0, station: null, read: false };
    expect(tipText(tip, 'mountain')).toBe(STR.city.valleyTip);
    expect(tipText(tip, 'waterTown')).toBe(STR.city.marketTip);
    expect(tipText(tip)).toBe(STR.tips.openOffice);
    const state = createState({ mode: 'campaign', seed: 2, city: 'mountain' });
    campaignOf(state).ending = { step: 3600, days: 5, orders: 123 };
    expect(endingText(state)).toBe(fmt(STR.system.endingMountain, { orders: 123, days: 5 }));
    expect(STR.system.endingMountain).toContain('四个片区');
    const water = createState({ mode: 'campaign', seed: 2, city: 'waterTown' });
    campaignOf(water).ending = { step: 3600, days: 5, orders: 123 };
    expect(endingText(water)).toBe(fmt(STR.system.ending, { orders: 123, days: 5 }));
  });

  it('开通失败的原因写山城的片区名：需要上一个片区三星，片区还没显示，片区还没开通', () => {
    expect(failureText('needStars', { district: SUMMIT, city: 'mountain' })).toBe('需要东坡小区达到三星');
    expect(failureText('needStars', { district: VALLEY, city: 'mountain' })).toBe('需要西坡餐街达到三星');
    expect(failureText('districtHidden', { district: SUMMIT, city: 'mountain' })).toBe('东坡小区达到三星后显示');
    expect(failureText('districtHidden', { district: EAST, city: 'mountain' })).toBe('谷地广场达到四星后显示');
    expect(failureText('districtClosed', { district: SUMMIT, city: 'mountain' })).toContain('山顶景区');
    const state = createState({ mode: 'campaign', seed: 2, city: 'mountain' });
    expect(failureContext(state, { type: 'openDistrict', district: SUMMIT }, 'needStars')).toEqual({ district: SUMMIT, city: 'mountain' });
    expect(failureContext(createState({ mode: 'campaign', seed: 2 }), { type: 'openDistrict', district: 2 }, 'needStars')).toEqual({ district: 2 });
  });

  it('谷地还没开通就建车库：原因写谷地广场，原城的同一条命令仍写原城的片区名', () => {
    const command = { type: 'buildGroundStation', node: 0 } as const;
    const context = failureContext(createState({ mode: 'campaign', seed: 2, city: 'mountain' }), command, 'districtClosed');
    expect(context).toEqual({ district: VALLEY, city: 'mountain' });
    expect(failureText('districtClosed', context)).toBe(fmt(STR.reasons.districtClosed, { district: '谷地广场' }));
    expect(failureText('districtClosed', { district: VALLEY })).toBe(fmt(STR.reasons.districtClosed, { district: '写字楼区' }));
  });

  it('谷地没开通时不画路网和只有车送得进去的收货点，开通之后画：每段路一条线，夜市里的 3 栋楼各一个收货点', () => {
    const state = createState({ mode: 'campaign', seed: 2, city: 'mountain' });
    expect(groundRoads(state)).toEqual([]);
    expect(groundDropMarks(state)).toEqual([]);
    campaignOf(state).districts[VALLEY]!.open = true;
    expect(groundRoads(state)).toHaveLength(MOUNTAIN_VALLEY_ROADS.edges.length);
    expect(groundDropMarks(state)).toHaveLength(3);
  });

  it('山城的页面数据能算：开局和玩过几天之后都不抛错，片区纸条写山城的片区名', () => {
    const fresh = createState({ mode: 'campaign', seed: 2, city: 'mountain' });
    const data = computeUiData(fresh);
    expect(data).not.toBeNull();
    expect(data?.note.name).toBe('西坡餐街');
    const played = playGame('balanced', 4, { city: 'mountain', days: 14, newCareer: true }).state;
    const later = computeUiData(played);
    expect(later?.stations.length).toBeGreaterThanOrEqual(2);
    for (const district of [WEST, VALLEY]) expect(noteView(played, district).name).toBe(MOUNTAIN_DISTRICTS[district]);
    expect(later?.marketBand).toBeNull();
    expect(later?.canFocusDistricts).toBe(false);
    expect(later?.districtGuide).toBeNull();
  });

  it('开通价签：谷地显示之后有价签，写字楼区的筹备和大学城的配齐都不出现在山城', () => {
    const state = createState({ mode: 'campaign', seed: 2, city: 'mountain' });
    expect(openDistrictTags(state)).toEqual([]);
    unlock(state, 'showOffice');
    const tags = openDistrictTags(state);
    expect(tags.map((tag) => tag.district)).toEqual([VALLEY]);
    expect(tags[0]).toMatchObject({ price: 200 });
    expect(tags[0]?.office).toBeUndefined();
    expect(tags[0]?.bundle).toBeUndefined();
    const campaign = campaignOf(state);
    campaign.districts[VALLEY]!.open = true;
    campaign.districts[WEST]!.star = 4;
    unlock(state, 'showCampus');
    const east = openDistrictTags(state).find((tag) => tag.district === EAST);
    expect(east).toMatchObject({ price: 2600 });
    expect(east?.bundle).toBeUndefined();
    expect(east?.startupBudget).toBeUndefined();
  });

  it('山顶景区在东坡到过三星之后才有价签，价签不写成南岸街市', () => {
    const state = createState({ mode: 'campaign', seed: 2, city: 'mountain' });
    const campaign = campaignOf(state);
    campaign.districts.forEach((district, k) => {
      district.open = k !== SUMMIT;
    });
    campaign.districts[EAST]!.star = 2;
    expect(openDistrictTags(state).find((tag) => tag.district === SUMMIT)).toBeUndefined();
    campaign.districts[EAST]!.star = 3;
    const tag = openDistrictTags(state).find((entry) => entry.district === SUMMIT);
    expect(tag).toMatchObject({ price: 3200 });
    expect(tag?.southMarketBudget).toBeUndefined();
    expect(tag?.eastStationBudget).toBeUndefined();
  });
});

describe('山城的画面', () => {
  const layout = mapLayoutFor(MOUNTAIN_MAP);

  it('城市生成：每块候选屋顶都有对应的屋顶，每家店有门面，片区各画自己的街区，没有停机坪标记', () => {
    const city = generateMapCity(MOUNTAIN_MAP, layout.region);
    expect([...roofsByIndex(city).keys()].sort((a, b) => a - b)).toEqual(MOUNTAIN_MAP.roofs.map((_, i) => i));
    expect(city.shops.length).toBe(MOUNTAIN_MAP.shops.length);
    expect(city.labels.map((label) => label.district).sort()).toEqual([0, 1, 2, 3]);
    expect(city.buildings.some((b) => b.props.some((p) => p.kind === 'helipad'))).toBe(false);
    expect(layout.districts).toHaveLength(4);
  });

  it('充电站的四个候选位置：平台（四周留 6）不压片区名，也不压街区里的楼', () => {
    const city = generateMapCity(MOUNTAIN_MAP, layout.region);
    const { w, h } = transferSize(MOUNTAIN_TRANSFER.slots);
    const labels = city.labels.map((label) => {
      const chars = MOUNTAIN_LABEL_CHARS[label.district] ?? 4;
      const labelWidth = chars * LABEL_METRICS.font + (chars - 1) * LABEL_METRICS.spacing + 12;
      return { district: label.district, x: label.x - labelWidth / 2, y: label.y - 18, w: labelWidth, h: 36 };
    });
    const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean =>
      a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    expect(MOUNTAIN_TRANSFER_SPOTS).toHaveLength(4);
    MOUNTAIN_TRANSFER_SPOTS.forEach((spot, i) => {
      const box = { x: spot.x - w / 2 - 6, y: spot.y - h / 2 - 6, w: w + 12, h: h + 12 };
      expect(labels.filter((label) => overlaps(box, label)).map((label) => label.district), `候选 ${String(i)} 压住片区名`).toEqual([]);
      expect(city.buildings.filter((building) => overlaps(box, building.rect)).length, `候选 ${String(i)} 压住楼`).toBe(0);
    });
  });

  it('片区的显示状态：开局只有西坡，谷地到三星后淡出，开通后正常画，山顶景区最后出现', () => {
    const state = createState({ mode: 'campaign', seed: 2, city: 'mountain' });
    expect(districtModes(state)).toEqual(['open', 'hidden', 'hidden', 'hidden']);
    unlock(state, 'showOffice');
    expect(districtModes(state)).toEqual(['open', 'faded', 'hidden', 'hidden']);
    const campaign = campaignOf(state);
    campaign.districts[VALLEY]!.open = true;
    unlock(state, 'showCampus');
    expect(districtModes(state)).toEqual(['open', 'open', 'faded', 'hidden']);
    campaign.districts[EAST]!.open = true;
    campaign.districts[EAST]!.star = 3;
    refreshShops(state);
    expect(districtShown(state, SUMMIT)).toBe(true);
    expect(districtModes(state)).toEqual(['open', 'open', 'open', 'faded']);
    campaign.districts[SUMMIT]!.open = true;
    expect(districtModes(state)).toEqual(['open', 'open', 'open', 'open']);
  });

  it('水乡的地图没有受山城的新楼类型影响，山城地图的楼类型是五种里的三种以上', () => {
    expect(new Set(WATER_TOWN_MAP.buildings.map((b) => b.kind))).toEqual(new Set(['residence', 'dorm']));
    expect(new Set(MOUNTAIN_MAP.buildings.map((b) => b.kind))).toEqual(new Set(['residence', 'office', 'inn', 'hospital']));
    expect(mapForCity('mountain')).toBe(MOUNTAIN_MAP);
  });
});
