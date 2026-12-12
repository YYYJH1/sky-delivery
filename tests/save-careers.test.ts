import { describe, expect, it } from 'vitest';
import { advance, createState, hashState } from '../src/core/index.ts';
import { CHECKPOINT_SLOTS, MemoryStore, SLOTS, careerSlotOptions, citySlotOptions, encodeSaveText, inspectCareer, lastCareerSlot, listCheckpoints,
  loadGame, readCareerCatalog, readCareerEvidence, readCareerProgress, rememberCareer, renameCareer, saveGame, slotKey, startCareer, writeCheckpoint } from '../src/save/index.ts';
import { campaignOf } from './campaign-helpers.ts';
import { FaultyStore, WALL, asNewer, readJson, threeSaves } from './save-helpers.ts';

describe('独立经营档', () => {
  it('两城旧档仍是第一份，主档、备份和手动档不改动', async () => {
    const store = new MemoryStore();
    const original = createState({ mode: 'campaign', seed: 42 });
    const waterTown = createState({ mode: 'campaign', city: 'waterTown', seed: 75 });
    const cities = ['original', 'waterTown'] as const;
    for (const [i, game] of [original, waterTown].entries()) {
      const city = cities[i]!;
      const legacy = citySlotOptions(city);
      expect(await careerSlotOptions(store, city, 1)).toEqual(legacy);
      for (let n = 0; n < SLOTS.length; n++) {
        expect((await saveGame(store, game, WALL + n, legacy)).ok).toBe(true);
        if (n < SLOTS.length - 1) advance(game, 3);
      }
      await writeCheckpoint(store, 1, game, { name: '留档', savedAt: WALL, expectedToken: null }, legacy);
    }
    const previous = store.snapshot();
    const fresh = createState({ mode: 'campaign', seed: 102 });
    await startCareer(store, 'original', 2, fresh, { savedAt: WALL + 100, expectedToken: null });
    for (const [key, raw] of Object.entries(previous)) expect(await store.get(key)).toBe(raw);

    const reopened = new MemoryStore(store.snapshot());
    expect(await lastCareerSlot(reopened, 'original')).toBe(2);
    expect(await lastCareerSlot(reopened, 'waterTown')).toBe(1);
    expect(await readCareerCatalog(reopened, 'original')).toMatchObject({ last: 2, slots: [
      { slot: 1, occupied: true, step: original.step }, { slot: 2, occupied: true, step: 0 },
    ] });
    expect(await readCareerCatalog(reopened, 'waterTown')).toMatchObject({ last: 1, slots: [
      { slot: 1, occupied: true, step: waterTown.step }, { slot: 2, occupied: false, step: null },
    ] });
    const originalSecond = await careerSlotOptions(reopened, 'original', 2);
    expect((await listCheckpoints(reopened, originalSecond)).every(({ status }) => status === 'empty')).toBe(true);
    advance(fresh, 25);
    expect((await saveGame(reopened, fresh, WALL + 125, originalSecond)).ok).toBe(true);
    const active = await readCareerProgress(reopened, 'original', 2);
    expect(active && hashState(active.state)).toBe(hashState(fresh));
    expect((await readCareerProgress(reopened, 'original', 1))?.state.step).toBe(original.step);
    expect((await readCareerProgress(reopened, 'waterTown', 1))?.state.step).toBe(waterTown.step);
  });

  it('选择和改名只更新对应城市目录，拒绝基于旧目录的替换', async () => {
    const store = new MemoryStore();
    const base = createState({ mode: 'campaign', seed: 2 });
    expect((await saveGame(store, base, WALL)).ok).toBe(true);
    await startCareer(store, 'original', 2, createState({ mode: 'campaign', seed: 3 }), { savedAt: WALL + 1, expectedToken: null });
    const first = await readCareerCatalog(store, 'original');
    await renameCareer(store, 'original', 2, '  新\n班次  ', first.token);
    await rememberCareer(store, 'original', 1);
    expect(await readCareerCatalog(store, 'original')).toMatchObject({ last: 1, slots: [{ name: '' }, { name: '新 班次' }] });
    expect(await lastCareerSlot(store, 'waterTown')).toBe(1);
    await expect(startCareer(store, 'original', 2, base, { savedAt: WALL + 2, expectedToken: first.token, replace: true }))
      .rejects.toMatchObject({ kind: 'conflict' });
    expect((await readCareerProgress(store, 'original', 2))?.state.config.seed).toBe(3);
  });

  it('创建或替换写入被拒绝时，保留原主档、备份和全部手动档', async () => {
    const store = new MemoryStore();
    const existing = createState({ mode: 'campaign', seed: 11 });
    const fresh = createState({ mode: 'campaign', seed: 99 });
    for (let i = 0; i < SLOTS.length; ++i) expect((await saveGame(store, existing, WALL + i)).ok).toBe(true);
    for (const key of [...CHECKPOINT_SLOTS, 'undo'] as const) {
      await writeCheckpoint(store, key, existing, { savedAt: WALL, expectedToken: null });
    }
    await startCareer(store, 'original', 2, fresh, { savedAt: WALL + 10, expectedToken: null });
    const water = createState({ mode: 'campaign', city: 'waterTown', seed: 12 });
    await startCareer(store, 'waterTown', 2, water, { savedAt: WALL + 10, expectedToken: null });
    const catalog = await readCareerCatalog(store, 'original');
    const options = { savedAt: WALL + 20, expectedToken: catalog.token, replace: true };
    const before = store.snapshot();
    await expect(startCareer(store, 'original', 1, fresh, { ...options, replace: false })).rejects.toMatchObject({ kind: 'occupied' });
    for (const failAt of [0, 1]) {
      const faulty = new FaultyStore(store);
      faulty.failAt = failAt;
      await expect(startCareer(faulty, 'original', 1, fresh, options)).rejects.toThrow('injected failure');
      expect(store.snapshot()).toEqual(before);
    }
    await startCareer(store, 'original', 1, fresh, options);
    const newOptions = await careerSlotOptions(store, 'original', 1);
    const mainKey = slotKey('main', newOptions.namespace);
    expect(mainKey).not.toBe(slotKey('main'));
    expect((await loadGame(store, WALL, newOptions)).state?.config.seed).toBe(99);
    expect((await listCheckpoints(store, newOptions)).every(({ status }) => status === 'empty')).toBe(true);
    const retired = [...SLOTS.map((slot) => slotKey(slot)), ...[...CHECKPOINT_SLOTS, 'undo'].map((key) => `sky-delivery.checkpoint.${key}`)];
    for (const key of retired) expect(await store.get(key)).toBeNull();
    for (const [key, raw] of Object.entries(before)) {
      if (key !== 'sky-delivery.careers' && !retired.includes(key)) expect(await store.get(key)).toBe(raw);
    }
    await store.set(mainKey, 'broken');
    expect((await loadGame(store, WALL, newOptions)).status).toBe('corrupt');
  });

  it('手动档和受损旧档也占位，未提交的数据不进入可继续的列表', async () => {
    const store = new MemoryStore();
    const fresh = createState({ mode: 'campaign', seed: 22 });
    const options = { savedAt: WALL, expectedToken: null };
    await writeCheckpoint(store, 1, fresh, options);
    const orphan = { namespace: 'sky-delivery.career.2.run-1.', expectedCity: 'original' as const };
    expect((await saveGame(store, fresh, WALL, orphan)).ok).toBe(true);
    expect(await readCareerCatalog(store, 'original')).toMatchObject({ slots: [
      { occupied: true, damaged: false, step: null }, { occupied: false, damaged: false, step: null },
    ] });
    await store.set(slotKey('main'), 'broken');
    expect((await readCareerCatalog(store, 'original')).slots[0]).toMatchObject({ occupied: true, damaged: true });
    await expect(startCareer(store, 'original', 1, fresh, options)).rejects.toMatchObject({ kind: 'occupied' });
    await startCareer(store, 'original', 2, fresh, options);
    expect((await careerSlotOptions(store, 'original', 2)).namespace).toBe('sky-delivery.career.2.run-2.');
    expect(await store.get(slotKey('main', orphan.namespace))).not.toBeNull();
    expect(await store.get(slotKey('main'))).toBe('broken');
  });

  it('同时开始一份空档时只提交一次，损坏的目录始终原样保留', async () => {
    const store = new MemoryStore();
    const fresh = createState({ mode: 'campaign', seed: 42 });
    const outcomes = await Promise.allSettled([
      startCareer(store, 'original', 2, fresh, { savedAt: WALL, expectedToken: null }),
      startCareer(store, 'original', 2, fresh, { savedAt: WALL + 1, expectedToken: null }),
    ]);
    expect(outcomes.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    await store.set('sky-delivery.careers', '{');
    const before = store.snapshot();
    await expect(lastCareerSlot(store, 'original')).rejects.toMatchObject({ kind: 'invalid' });
    await expect(rememberCareer(store, 'original', 1)).rejects.toMatchObject({ kind: 'invalid' });
    await expect(startCareer(store, 'original', 2, fresh, { savedAt: WALL, expectedToken: '{', replace: true }))
      .rejects.toMatchObject({ kind: 'invalid' });
    expect(store.snapshot()).toEqual(before);
  });
});

// ---- 预览与读档一致 ----

describe('经营档的预览与读档一致', () => {
  const LAYOUTS: readonly [string, (store: MemoryStore) => Promise<void>, string][] = [
    ['主存档读得出来', async () => undefined, 'ok'],
    ['主存档缺失', async (store) => store.remove(slotKey('main')), 'restored'],
    ['主存档读不出来', async (store) => store.set(slotKey('main'), 'garbage'), 'restored'],
    ['主存档是更新的版本写的', async (store) => store.set(slotKey('main'), asNewer(await readJson(store, 'main'))), 'newer-version'],
    ['主存档是更新的版本写的且存成压缩的写法', async (store) => store.set(slotKey('main'), await encodeSaveText(asNewer(await readJson(store, 'main')))), 'newer-version'],
    ['主存档读不出来且备份一是更新的版本写的', async (store) => {
      await store.set(slotKey('main'), 'garbage');
      await store.set(slotKey('backup1'), asNewer(await readJson(store, 'backup1')));
    }, 'newer-version'],
    ['主存档读得出来且备份一是更新的版本写的', async (store) => store.set(slotKey('backup1'), asNewer(await readJson(store, 'backup1'))), 'ok'],
    ['主存档是更新的版本写的且备份一读不出来', async (store) => {
      await store.set(slotKey('main'), asNewer(await readJson(store, 'main')));
      await store.set(slotKey('backup1'), 'garbage');
    }, 'newer-version'],
    ['每一份都读不出来', async (store) => {
      for (const slot of SLOTS) await store.set(slotKey(slot), 'garbage');
    }, 'corrupt'],
    ['一份存档也没有', async (store) => {
      for (const slot of SLOTS) await store.remove(slotKey(slot));
    }, 'empty'],
  ];

  it.each(LAYOUTS)('%s：预览得到的进度、损坏和较新的判断与读档的结果一致', async (_name, apply, status) => {
    const store = new MemoryStore();
    await threeSaves(store);
    await apply(store);
    // 读档会另存坏档的副本，所以预览和读档各用一份存储的拷贝
    const seen = await inspectCareer(new MemoryStore(store.snapshot()), 'original', 1);
    const loaded = await loadGame(new MemoryStore(store.snapshot()), WALL + 100, citySlotOptions('original'));
    expect(loaded.status).toBe(status);
    expect(seen.newer).toBe(loaded.status === 'newer-version');
    expect(seen.damaged).toBe(loaded.damaged);
    expect(seen.progress?.state.step ?? null).toBe(loaded.state?.step ?? null);
    expect(seen.progress?.recovered ?? null).toBe(loaded.state === null ? null : loaded.source !== 'main');
  });

  it('主存档是更新的版本写的而备份可读：目录标出 newer 且没有进度', async () => {
    const store = new MemoryStore();
    const [, second] = await threeSaves(store);
    await store.set(slotKey('main'), asNewer(await readJson(store, 'main')));
    const catalog = await readCareerCatalog(store, 'original');
    expect(catalog.slots[0]).toEqual({ slot: 1, name: '', occupied: true, damaged: false, newer: true, step: null, savedAt: null });
    expect(catalog.slots[1]).toMatchObject({ occupied: false, newer: false });
    expect(await readCareerProgress(store, 'original', 1)).toBeNull();
    // 对照：主存档读不出来（版本没有问题）时，目录和读档都用备份一。这一档不算 newer
    await store.set(slotKey('main'), 'garbage');
    expect((await readCareerCatalog(store, 'original')).slots[0]).toMatchObject({ occupied: true, damaged: true, newer: false, step: second });
    expect((await readCareerProgress(store, 'original', 1))?.state.step).toBe(second);
  });

  it('玩家到没到过的判断越过较新的存档去看备份', async () => {
    const store = new MemoryStore();
    const state = createState({ mode: 'campaign', seed: 9 });
    state.step = 3600;
    campaignOf(state).ending = { step: 3600, days: 1, orders: 20 };
    expect((await saveGame(store, state, WALL)).ok).toBe(true);
    advance(state, 20);
    expect((await saveGame(store, state, WALL + 1)).ok).toBe(true);
    await store.set(slotKey('main'), asNewer(await readJson(store, 'main')));
    const evidence = await readCareerEvidence(store, 'original', 1);
    expect(evidence?.state.campaign?.ending).not.toBeNull();
    expect(evidence?.recovered).toBe(true);
    // 读档和预览用的读法不越过它
    expect(await readCareerProgress(store, 'original', 1)).toBeNull();
    expect((await inspectCareer(store, 'original', 1)).newer).toBe(true);
    // 主存档读得出来时两种读法给的是同一份
    const healthy = new MemoryStore();
    await threeSaves(healthy);
    expect((await readCareerEvidence(healthy, 'original', 1))?.state.step).toBe((await readCareerProgress(healthy, 'original', 1))?.state.step);
  });

  it('第二经营档的主存档是更新的版本写的：只有这一档标为 newer', async () => {
    const store = new MemoryStore();
    const [first] = await threeSaves(store);
    await startCareer(store, 'original', 2, createState({ mode: 'campaign', seed: 3 }), { savedAt: WALL, expectedToken: null });
    const second = await careerSlotOptions(store, 'original', 2);
    await threeSaves(store, second, 3);
    await store.set(slotKey('main', second.namespace), asNewer(await readJson(store, 'main', second.namespace)));
    const catalog = await readCareerCatalog(store, 'original');
    expect(catalog.slots.map((slot) => slot.newer)).toEqual([false, true]);
    expect(catalog.slots[0]).toMatchObject({ step: first, occupied: true });
    expect(catalog.slots[1]).toMatchObject({ step: null, savedAt: null, occupied: true });
    expect((await loadGame(store, WALL + 10, second)).status).toBe('newer-version');
  });
});
