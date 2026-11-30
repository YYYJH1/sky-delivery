import { describe, expect, it } from 'vitest';
import { STR } from '../src/content/strings.zh.ts';
import { applyCommand, createState, districtLambda, hashState, quoteCommand, stationBayCap, unlock, mapForCity } from '../src/core/index.ts';
import { generateCity } from '../src/render/city.ts';
import { citySpecFromMap } from '../src/render/map-spec.ts';
import { roofsByIndex } from '../src/render/scene.ts';
import { MemoryStore, citySlotOptions, encodeSaveCode, saveGame, slotKey, startCareer } from '../src/save/index.ts';
import { bootCity, newCampaign, readCityArchive, readImport } from '../src/ui/boot.ts';
import { challengeUrl } from '../src/ui/challenge-mode.ts';
import { careerFromSearch, careerUrl, cityFromSearch, cityUrl } from '../src/ui/cities.ts';
import { MAP_PLAN } from '../src/ui/map-state.ts';
import { openDistrictLabel } from '../src/ui/tags.ts';
import { campaignOf } from './campaign-helpers.ts';
import { WALL } from './save-helpers.ts';

describe('城市和经营规则', () => {
  it('缺省开原城，水乡的渡口集市在下午来单更多，屋顶的布局和停机位上限不同', () => {
    const original = createState({ mode: 'campaign', seed: 21 });
    const namedOriginal = createState({ mode: 'campaign', seed: 21, city: 'original' });
    const water = createState({ mode: 'campaign', seed: 21, city: 'waterTown' });
    expect(namedOriginal).toEqual(original);
    expect(hashState(namedOriginal)).toBe(hashState(original));
    expect(water.world.digest).not.toBe(original.world.digest);
    expect(water.world.districts[1]?.id).toBe('waterMarket');
    expect(campaignOf(water).roofStation).toHaveLength(9);
    expect(campaignOf(original).roofStation).toHaveLength(16);
    expect(stationBayCap(water, 0)).toBe(6);
    expect(stationBayCap(original, 0)).toBe(9);
    expect(districtLambda(1, 1900, 1, 1, 'waterTown')).toBeGreaterThan(districtLambda(1, 1000, 1, 1, 'waterTown'));
    expect(districtLambda(1, 1900, 1)).toBeLessThan(districtLambda(1, 1000, 1));

    unlock(water, 'priceTags');
    campaignOf(water).money = 10_000;
    for (let index = 2; index < 6; index++) {
      expect(applyCommand(water, { type: 'buyBay', station: 0 }).ok).toBe(true);
    }
    expect(quoteCommand(water, { type: 'buyBay', station: 0 })).toMatchObject({ ok: false, reason: 'bayLimit' });
    expect(quoteCommand(water, { type: 'buildStation', roof: 9 })).toMatchObject({ ok: false, reason: 'unknownTarget' });
  });

  it('画出的候选屋顶与水乡的运营屋顶一一对应，水乡出现集市价签', () => {
    const map = mapForCity('waterTown');
    const city = generateCity(citySpecFromMap(map, MAP_PLAN.region));
    const roofs = roofsByIndex(city);
    expect([...roofs.keys()].sort((a, b) => a - b)).toEqual(map.roofs.map((_, index) => index));
    expect(openDistrictLabel(1, 200, 'waterTown')).toContain(STR.city.waterMarket);
  });
});

describe('城市存档槽', () => {
  it('地图预览只读取与城市匹配的经营档，主档损坏时查看备份且不写隔离副本', async () => {
    const store = new MemoryStore();
    const scope = citySlotOptions('waterTown', 'map-test.');
    const water = createState({ mode: 'campaign', city: 'waterTown', seed: 43 });
    water.step = 7350;
    campaignOf(water).money = 452;
    expect((await saveGame(store, water, WALL, scope)).ok).toBe(true);
    water.step += 1;
    expect((await saveGame(store, water, WALL + 100, scope)).ok).toBe(true);
    const key = slotKey('main', scope.namespace);
    await store.set(key, 'unreadable main file');
    const keys = await store.keys('map-test.');
    const raw = await Promise.all(keys.map((slot) => store.get(slot)));

    const preview = await readCityArchive(store, 'waterTown', 'map-test.');
    expect(preview?.step).toBe(7350);
    expect(preview?.campaign?.money).toBe(452);
    expect(await readCityArchive(store, 'original', 'map-test.')).toBeNull();
    expect(await store.keys('map-test.')).toEqual(keys);
    expect(await Promise.all(keys.map((slot) => store.get(slot)))).toEqual(raw);
  });

  it('挑战允许在自己的地图运行，进入、下一关与返回的网址分别保留来源城市', () => {
    const source = 'https://example.test/game?city=waterTown&look=night#roof';
    const challenge = challengeUrl(source, 'double-peak');
    expect(challenge.searchParams.get('challenge')).toBe('double-peak');
    expect(cityFromSearch(challenge.search)).toBe('waterTown');
    const next = challengeUrl(challenge.href, 'water-market');
    expect(challengeUrl(next.href, null).href).toBe(source);
    expect(challengeUrl('https://example.test/game?challenge=water-market', null).href).toBe('https://example.test/game');
  });

  it('同城第二档成为默认续玩的进度，明确选第一档及挑战返回仍指向原档', async () => {
    const store = new MemoryStore();
    const older = newCampaign(17);
    older.step = 3600;
    campaignOf(older).ending = { step: 3600, days: 1, orders: 200 };
    await saveGame(store, older, WALL, citySlotOptions('original'));
    const untouched = await store.get(slotKey('main'));
    await startCareer(store, 'original', 2, newCampaign(91), { savedAt: WALL, expectedToken: null });

    const latest = await bootCity(store, WALL, 7, 'original');
    expect(latest).toMatchObject({ slot: 2, originalCompleted: true, waterTownReached: true, booted: { savedStep: 0 } });
    expect(latest.booted.state.config.seed).toBe(91);
    expect((await bootCity(store, WALL, 7, 'original', undefined, false, 1)).booted.savedStep).toBe(3600);
    expect(await store.get(slotKey('main'))).toBe(untouched);

    const first = careerUrl('https://example.test/game?look=night', 'original', 1);
    const challenge = challengeUrl(first.href, 'double-peak');
    const next = challengeUrl(challenge.href, 'water-market');
    expect(challengeUrl(next.href, null).href).toBe(first.href);
    expect(careerFromSearch(cityUrl(first.href, 'waterTown').search)).toBeUndefined();
  });

  it('经营档目录有损坏时不把临时开局指定为自动档', async () => {
    const store = new MemoryStore();
    await saveGame(store, newCampaign(17), WALL);
    const old = await store.get(slotKey('main'));
    await store.set('sky-delivery.careers', '{');
    const temporary = await bootCity(store, WALL, 91, 'original');
    expect(temporary).toMatchObject({ slot: 1, save: null, booted: { status: 'unavailable' } });
    expect(await store.get(slotKey('main'))).toBe(old);
  });

  it('原城结局后可以另开水乡，两个城市的资金、奖励、主档和备份各自保留', async () => {
    const store = new MemoryStore();
    const original = createState({ mode: 'campaign', seed: 17 });
    const originalScope = citySlotOptions('original');
    const waterScope = citySlotOptions('waterTown');
    const originalKey = slotKey('main');
    const waterKey = slotKey('main', waterScope.namespace);
    expect((await saveGame(store, original, WALL, originalScope)).ok).toBe(true);
    expect((await bootCity(store, WALL, 8, 'waterTown')).city).toBe('original');

    original.step = 3600;
    const originalCampaign = campaignOf(original);
    originalCampaign.ending = { step: 3600, days: 1, orders: 200 };
    originalCampaign.money = 8765;
    originalCampaign.progress.rewards.discounts = 2;
    unlock(original, 'priceTags');
    expect((await saveGame(store, original, WALL, originalScope)).ok).toBe(true);
    const originalBefore = await store.get(originalKey);
    const originalBackup = await store.get(slotKey('backup1'));

    const fresh = await bootCity(store, WALL, 8, 'waterTown');
    expect(fresh.city).toBe('waterTown');
    expect(fresh.booted.savedStep).toBeNull();
    const water = fresh.booted.state;
    expect(water.drones).toHaveLength(2);
    expect(campaignOf(water).money).toBe(0);
    expect(campaignOf(water).progress.rewards.discounts).toBe(0);
    expect(campaignOf(water).unlocks.priceTags).toBe(-1);

    water.step = 37;
    campaignOf(water).money = 52;
    expect((await saveGame(store, water, WALL, waterScope)).ok).toBe(true);
    water.step = 100;
    expect((await saveGame(store, water, WALL, waterScope)).ok).toBe(true);
    expect((await saveGame(store, water, WALL, originalScope)).ok).toBe(false);
    await store.set(waterKey, 'bad water save');
    const restored = await bootCity(store, WALL, 888, 'waterTown');
    expect(restored.booted.status).toBe('restored');
    expect(restored.booted.savedStep).toBe(37);
    expect(campaignOf(restored.booted.state).money).toBe(52);
    const previous = await bootCity(store, WALL, 999, 'original');
    expect(previous.booted.savedStep).toBe(3600);
    expect(campaignOf(previous.booted.state).money).toBe(8765);
    expect(await store.get(originalKey)).toBe(originalBefore);
    expect(await store.get(slotKey('backup1'))).toBe(originalBackup);
  });

  it('导出的水乡记录能带原城市恢复，明确的水乡存档可以独立于原城进度访问', async () => {
    const water = createState({ mode: 'campaign', seed: 6, city: 'waterTown' });
    const store = new MemoryStore();
    const exportResult = await encodeSaveCode(water, WALL);
    expect(exportResult.ok).toBe(true);
    if (!exportResult.ok) return;
    const imported = await readImport(exportResult.code);
    expect(imported).toMatchObject({ ok: true, state: { config: { city: 'waterTown' } } });
    if (!imported.ok) return;
    expect((await saveGame(store, imported.state, WALL, citySlotOptions('waterTown'))).ok).toBe(true);
    expect((await bootCity(store, WALL, 5, 'original')).waterTownReached).toBe(true);
    expect((await bootCity(store, WALL, 5, 'waterTown')).booted.state.config.seed).toBe(6);
    expect(await store.get(slotKey('main'))).toBeNull();
    const waterUrl = cityUrl('https://example.test/game?look=night#roof', 'waterTown');
    expect(cityFromSearch(waterUrl.search)).toBe('waterTown');
    expect(cityUrl(waterUrl.href, 'original').href).toBe('https://example.test/game?look=night#roof');
  });
});
