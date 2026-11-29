import { describe, expect, it } from 'vitest';
import { STR } from '../src/content/strings.zh.ts';
import { applyCommand, createState, districtLambda, hashState, quoteCommand, stationBayCap, unlock, mapForCity } from '../src/core/index.ts';
import { generateCity } from '../src/render/city.ts';
import { citySpecFromMap } from '../src/render/map-spec.ts';
import { roofsByIndex } from '../src/render/scene.ts';
import { MemoryStore, citySlotOptions, encodeSaveCode, saveGame, slotKey } from '../src/save/index.ts';
import { bootCity, readImport } from '../src/ui/boot.ts';
import { cityFromSearch, cityUrl } from '../src/ui/cities.ts';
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
