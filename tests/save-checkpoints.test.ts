import { describe, expect, it } from 'vitest';
import { advance, createState, hashState } from '../src/core/index.ts';
import { CHECKPOINT_SLOTS, MemoryStore, SLOTS, citySlotOptions, listCheckpoints, readCheckpoint, renameCheckpoint, rollbackCheckpoint, saveGame, slotKey, writeCheckpoint } from '../src/save/index.ts';
import { FaultyStore, WALL } from './save-helpers.ts';

describe('手动档与读档恢复点', () => {
  it('三份具名留档的时间各自固定，两座城的同一档位互不影响', async () => {
    const store = new MemoryStore();
    const original = createState({ mode: 'campaign', seed: 42 });
    const water = createState({ mode: 'campaign', seed: 12, city: 'waterTown' });
    const waterOptions = citySlotOptions('waterTown');
    for (let index = 0; index < SLOTS.length; index++) {
      expect((await saveGame(store, original, WALL + index)).ok).toBe(true);
      advance(original, 3);
    }
    const automatic = await Promise.all(SLOTS.map((slot) => store.get(slotKey(slot))));
    const steps: number[] = [];
    for (const key of CHECKPOINT_SLOTS) {
      const before = original.step;
      const pending = writeCheckpoint(store, key, original, { name: `留档 ${key}`, expectedToken: null, savedAt: WALL + key });
      advance(original, 10);
      expect((await pending).step).toBe(before);
      steps.push(before);
    }
    const waterSave = await writeCheckpoint(store, 1, water, { name: '渡口', expectedToken: null, savedAt: WALL }, waterOptions);
    expect(await Promise.all(SLOTS.map((slot) => store.get(slotKey(slot))))).toEqual(automatic);
    const reopened = new MemoryStore(store.snapshot());
    const originalList = await listCheckpoints(reopened);
    expect(originalList).toMatchObject([
      { key: 1, status: 'ready', name: '留档 1', step: steps[0], savedAt: WALL + 1 },
      { key: 2, status: 'ready', name: '留档 2', step: steps[1], savedAt: WALL + 2 },
      { key: 3, status: 'ready', name: '留档 3', step: steps[2], savedAt: WALL + 3 },
      { key: 'undo', status: 'empty', token: null },
    ]);
    expect(originalList[0]).not.toHaveProperty('state');
    const waterRead = await readCheckpoint(reopened, 1, waterOptions);
    expect(waterRead).toMatchObject(waterSave);
    if (waterRead.status !== 'ready') throw new Error('water checkpoint missing');
    expect(hashState(waterRead.state)).toBe(hashState(water));
  });

  it('改名只影响名称，并按字数裁剪。失效的确认不能覆盖改名后的档', async () => {
    const store = new MemoryStore();
    const state = createState({ mode: 'campaign', seed: 42 });
    const original = await writeCheckpoint(store, 1, state, { savedAt: WALL, expectedToken: null });
    await listCheckpoints(store);
    const renamed = await renameCheckpoint(store, 1, `  准备\n扩区 ${'队'.repeat(30)}  `, original.token);
    expect(renamed).toMatchObject({ key: 1, name: `准备 扩区 ${'队'.repeat(18)}`, savedAt: WALL, step: state.step });
    expect(renamed.token).not.toBe(original.token);
    await expect(writeCheckpoint(store, 1, state, { savedAt: WALL + 1, expectedToken: original.token })).rejects.toMatchObject({ kind: 'conflict' });
    const after = await readCheckpoint(store, 1);
    expect(after).toMatchObject(renamed);
    if (after.status !== 'ready') throw new Error('renamed checkpoint missing');
    expect(hashState(after.state)).toBe(hashState(state));
  });

  it('同时写入同一个空档位时只有一次成功', async () => {
    const store = new MemoryStore();
    const state = createState({ mode: 'campaign', seed: 4 });
    const [first, second] = await Promise.allSettled([
      writeCheckpoint(store, 1, state, { name: '先写', savedAt: WALL, expectedToken: null }),
      writeCheckpoint(store, 1, state, { name: '后写', savedAt: WALL + 1, expectedToken: null }),
    ]);
    expect(first).toMatchObject({ status: 'fulfilled', value: { name: '先写' } });
    expect(second).toMatchObject({ status: 'rejected', reason: { kind: 'conflict' } });
    expect(await readCheckpoint(store, 1)).toMatchObject({ status: 'ready', name: '先写' });
  });

  it('坏档单独显示，校验和写入失败保留其他档', async () => {
    const store = new MemoryStore();
    const state = createState({ mode: 'campaign', seed: 5 });
    const record = await writeCheckpoint(store, 2, state, { savedAt: WALL, expectedToken: null });
    await listCheckpoints(store);
    await store.set('sky-delivery.checkpoint.1', '{"format":"sky-delivery-checkpoint-1","name":"","save":"cut"}');
    expect((await listCheckpoints(store)).map(({ status }) => status)).toEqual(['corrupt', 'ready', 'empty', 'empty']);
    const wrongCity = createState({ mode: 'campaign', seed: 2, city: 'waterTown' });
    await expect(writeCheckpoint(store, 2, wrongCity, { savedAt: WALL, expectedToken: record.token })).rejects.toMatchObject({ kind: 'invalid-state' });
    const blocked = new FaultyStore(store);
    blocked.failAt = 0;
    await expect(writeCheckpoint(blocked, 2, state, { savedAt: WALL + 1, expectedToken: record.token })).rejects.toThrow('injected failure');
    expect(await readCheckpoint(store, 2)).toMatchObject(record);
  });

  it('撤回未完成的读档操作时保留已有恢复点，拒绝覆盖更新的恢复点', async () => {
    const store = new MemoryStore();
    const state = createState({ mode: 'campaign', seed: 17 });
    const earlier = await writeCheckpoint(store, 'undo', state, { savedAt: WALL, expectedToken: null });
    advance(state, 6);
    const newer = await writeCheckpoint(store, 'undo', state, { savedAt: WALL + 1, expectedToken: earlier.token });
    await expect(rollbackCheckpoint(store, 'undo', earlier.token, null)).rejects.toMatchObject({ kind: 'conflict' });
    await rollbackCheckpoint(store, 'undo', newer.token, earlier.token);
    expect(await readCheckpoint(new MemoryStore(store.snapshot()), 'undo')).toMatchObject(earlier);
    await rollbackCheckpoint(store, 'undo', earlier.token, null);
    expect(await readCheckpoint(store, 'undo')).toMatchObject({ status: 'empty' });
  });
});
