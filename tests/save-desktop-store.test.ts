// 桌面版的存储：桌面外壳提供读写删和列键，存档模块通过 DesktopStore 使用它。
// 这里用一个放在内存里的假外壳，核对存储的约定、出错时的分类、选存储的规则，以及整局存档在它上面的往返和坏档回退。
import { describe, expect, it } from 'vitest';
import { advance, hashState } from '../src/core/index.ts';
import { DEFAULT_DB_NAME, DEFAULT_STORE_NAME, DesktopStore, MemoryStore, SLOTS, StoreError, loadGame, openGameStore, saveGame, slotKey } from '../src/save/index.ts';
import type { DesktopSaveBridge, KeyValueStore } from '../src/save/index.ts';
import { FakeIdbFactory } from './fake-idb.ts';
import { BUSY, FakeStorage, WALL, readJson, runState, slotHashes } from './save-helpers.ts';

/** 放在内存里的假外壳。数据在 files 里，换一个 DesktopStore 接着用同一个假外壳，就是「关掉再打开」。 */
class FakeBridge implements DesktopSaveBridge {
  readonly files = new Map<string, string>();
  calls = 0;

  readSave(key: string): Promise<string | null> {
    this.calls += 1;
    return Promise.resolve(this.files.get(key) ?? null);
  }

  writeSave(key: string, value: string): Promise<void> {
    this.calls += 1;
    this.files.set(key, value);
    return Promise.resolve();
  }

  removeSave(key: string): Promise<void> {
    this.calls += 1;
    this.files.delete(key);
    return Promise.resolve();
  }

  listSaves(prefix = ''): Promise<string[]> {
    this.calls += 1;
    return Promise.resolve([...this.files.keys()].filter((key) => key.startsWith(prefix)).sort());
  }
}

/** 每个方法都按脚本出错的外壳，错误信息写成主进程的错误经 IPC 传回来的样子。 */
function failingBridge(message: string): DesktopSaveBridge {
  const fail = (): Promise<never> => Promise.reject(new Error(`Error invoking remote method 'sky:saves': Error: ${message}`));
  return { readSave: fail, writeSave: fail, removeSave: fail, listSaves: fail };
}

describe('键值存储的约定：桌面存储', () => {
  it('读不存在的键得到 null，写了能读到，再写覆盖旧值，删除之后读不到，删除不存在的键不出错', async () => {
    const store = new DesktopStore(new FakeBridge());
    expect(await store.get('a')).toBeNull();
    await store.set('a', '1');
    expect(await store.get('a')).toBe('1');
    await store.set('a', '二');
    expect(await store.get('a')).toBe('二');
    await store.remove('a');
    expect(await store.get('a')).toBeNull();
    await expect(store.remove('a')).resolves.toBeUndefined();
  });

  it('列出键：按前缀过滤，按字典序，不带前缀时列全部', async () => {
    const store = new DesktopStore(new FakeBridge());
    for (const key of ['b.2', 'a.1', 'b.1', 'c']) await store.set(key, 'x');
    expect(await store.keys('b.')).toEqual(['b.1', 'b.2']);
    expect(await store.keys()).toEqual(['a.1', 'b.1', 'b.2', 'c']);
    expect(await store.keys('zzz')).toEqual([]);
  });

  it('空字符串、很长的值、中文都能原样存取', async () => {
    const store = new DesktopStore(new FakeBridge());
    for (const value of ['', 'x'.repeat(2_000_000), '存档：老街，第三天']) {
      await store.set('k', value);
      expect(await store.get('k')).toBe(value);
    }
  });

  it('外壳返回的不是文字或数组时，按没有处理，不把脏数据交给存档模块', async () => {
    const odd = {
      readSave: () => Promise.resolve(42 as unknown as string),
      writeSave: () => Promise.resolve(),
      removeSave: () => Promise.resolve(),
      listSaves: () => Promise.resolve({ not: 'an array' } as unknown as string[]),
    };
    const store = new DesktopStore(odd);
    expect(await store.get('a')).toBeNull();
    expect(await store.keys()).toEqual([]);
  });

  it('外壳多返回了不以前缀开头的键，或者乱序，存储也只交出匹配的并排好序', async () => {
    const loose: DesktopSaveBridge = {
      readSave: () => Promise.resolve(null),
      writeSave: () => Promise.resolve(),
      removeSave: () => Promise.resolve(),
      listSaves: () => Promise.resolve(['b.2', 'a.1', 'b.1']),
    };
    expect(await new DesktopStore(loose).keys('b.')).toEqual(['b.1', 'b.2']);
  });
});

describe('桌面存储出错时的分类', () => {
  it('读、写、删、列键出错都抛出 StoreError，种类是 unavailable，信息里有键和原因', async () => {
    const store = new DesktopStore(failingBridge('EACCES: permission denied'));
    const reading = await store.get('k').catch((e: unknown) => e);
    const writing = await store.set('k', 'v').catch((e: unknown) => e);
    const removing = await store.remove('k').catch((e: unknown) => e);
    const listing = await store.keys('k').catch((e: unknown) => e);
    for (const error of [reading, writing, removing, listing]) {
      expect(error).toBeInstanceOf(StoreError);
      expect((error as StoreError).kind).toBe('unavailable');
      expect((error as StoreError).message).toContain('EACCES');
    }
    expect((reading as StoreError).message).toContain('reading k');
    expect((writing as StoreError).message).toContain('writing k');
  });

  it('磁盘写满（ENOSPC、EDQUOT）是 quota，界面据此提示空间不够', async () => {
    for (const message of ['ENOSPC: no space left on device, write', 'EDQUOT: disk quota exceeded', 'There is not enough space on the disk']) {
      const error = await new DesktopStore(failingBridge(message)).set('k', 'v').catch((e: unknown) => e);
      expect(error, message).toBeInstanceOf(StoreError);
      expect((error as StoreError).kind, message).toBe('quota');
    }
  });

  it('保存时写不进去，保存的结果报 store 错误并带上种类', async () => {
    const outcome = await saveGame(new DesktopStore(failingBridge('ENOSPC: no space left on device')), runState(BUSY, 100), WALL);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toBe('store');
    expect(outcome.storeKind).toBe('quota');
  });

  it('读档时外壳读不了，结果是 unavailable，不当作没有存档', async () => {
    const loaded = await loadGame(new DesktopStore(failingBridge('EIO: i/o error')), WALL);
    expect(loaded.status).toBe('unavailable');
    expect(loaded.state).toBeNull();
  });
});

describe('选存储', () => {
  it('有桌面外壳的接口时只用它：不碰 IndexedDB 和 localStorage，种类是 desktop，没有迁移', async () => {
    const bridge = new FakeBridge();
    const idb = new FakeIdbFactory();
    const storage = new FakeStorage();
    storage.setItem('sky-delivery.main', 'old web save');
    const opened = await openGameStore({ desktop: bridge, indexedDb: idb, storage, nowMs: WALL });
    expect(opened.kind).toBe('desktop');
    expect(opened.migration).toBeNull();
    expect(opened.fallback).toBeUndefined();
    await opened.store.set('sky-delivery.main', 'desktop save');
    expect(bridge.files.get('sky-delivery.main')).toBe('desktop save');
    // localStorage 里的东西原样留着，IndexedDB 没有被打开过
    expect(storage.getItem('sky-delivery.main')).toBe('old web save');
    expect(idb.peekKeys(DEFAULT_DB_NAME, DEFAULT_STORE_NAME)).toEqual([]);
  });

  it('没有桌面外壳的接口时照旧：IndexedDB 能用就用 IndexedDB', async () => {
    const opened = await openGameStore({ indexedDb: new FakeIdbFactory(), storage: new FakeStorage(), nowMs: WALL });
    expect(opened.kind).toBe('indexeddb');
  });

  it('桌面存储的接口是启动时就确定的：同一份外壳接口，换一个存储对象读到同样的数据', async () => {
    const bridge = new FakeBridge();
    const first = await openGameStore({ desktop: bridge, nowMs: WALL });
    await first.store.set('k', 'v');
    const second = await openGameStore({ desktop: bridge, nowMs: WALL + 1 });
    expect(await second.store.get('k')).toBe('v');
  });
});

describe('整局存档在桌面存储上', () => {
  async function threeGenerations(store: KeyValueStore): Promise<string[]> {
    const state = runState(BUSY, 0);
    const hashes: string[] = [];
    for (let i = 0; i < 3; i++) {
      advance(state, 360);
      expect((await saveGame(store, state, WALL + i * 1000)).ok).toBe(true);
      hashes.push(hashState(state));
    }
    return hashes;
  }

  it('存三次再读：状态一致，主存档加两份备份，关掉再打开（新的存储对象）读到同样的', async () => {
    const bridge = new FakeBridge();
    const hashes = await threeGenerations(new DesktopStore(bridge));
    expect([...bridge.files.keys()].sort()).toEqual(['main', 'backup1', 'backup2'].map((slot) => slotKey(slot as (typeof SLOTS)[number])).sort());
    const reopened = new DesktopStore(bridge);
    const loaded = await loadGame(reopened, WALL + 99_000);
    expect(loaded.status).toBe('ok');
    expect(loaded.source).toBe('main');
    expect(loaded.state && hashState(loaded.state)).toBe(hashes[2]);
    expect(await slotHashes(reopened)).toEqual([hashes[2], hashes[1], hashes[0], null]);
  });

  it('主存档被截断：回退到备份一，坏的存档原样留着，另存一份副本，副本也走桌面存储', async () => {
    const bridge = new FakeBridge();
    const store = new DesktopStore(bridge);
    const hashes = await threeGenerations(store);
    const mainKey = slotKey('main');
    const bad = (await readJson(store, 'main')).slice(0, 3000);
    bridge.files.set(mainKey, bad);
    const loaded = await loadGame(store, WALL + 5000);
    expect(loaded.status).toBe('restored');
    expect(loaded.source).toBe('backup1');
    expect(loaded.damaged).toBe(true);
    expect(loaded.state && hashState(loaded.state)).toBe(hashes[1]);
    expect(loaded.quarantined).toHaveLength(1);
    expect(bridge.files.get(loaded.quarantined[0]?.key ?? '')).toBe(bad);
    expect(bridge.files.get(mainKey)).toBe(bad);
  });

  it('主存档和备份都读到空白或乱码：状态是 corrupt，不当作没有存档', async () => {
    const bridge = new FakeBridge();
    const store = new DesktopStore(bridge);
    await threeGenerations(store);
    for (const slot of SLOTS) bridge.files.set(slotKey(slot), slot === 'main' ? '' : '\u0000\u0001garbage');
    const loaded = await loadGame(store, WALL + 5000);
    expect(loaded.status).toBe('corrupt');
    expect(loaded.state).toBeNull();
  });

  it('桌面存储和内存存储对同一局存出的文本逐字节相同', async () => {
    const bridge = new FakeBridge();
    const memory = new MemoryStore();
    const state = runState(BUSY, 600);
    await saveGame(new DesktopStore(bridge), state, WALL, { compress: false });
    await saveGame(memory, state, WALL, { compress: false });
    expect(bridge.files.get(slotKey('main'))).toBe(memory.snapshot()[slotKey('main')]);
  });
});
