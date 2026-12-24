import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CityId } from '../src/content/cities_v1.ts';
import { STR } from '../src/content/strings.ts';
import { advance, createState, hashState } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { MemoryStore, SLOTS, StoreError, citySlotOptions, loadGame, readCheckpoint, saveGame, slotKey, writeCheckpoint } from '../src/save/index.ts';
import { createSavePanelFlow } from '../src/ui/save-panel-flow.ts';
import { nameToStore } from '../src/ui/save-panel-model.ts';
import type { SavePanelCommand } from '../src/ui/save-panel-model.ts';
import { savePanel } from '../src/ui/state.ts';
import { WALL } from './save-helpers.ts';

class RejectingStore extends MemoryStore {
  rejectKey: string | null = null;

  override set(key: string, value: string): Promise<void> {
    if (key === this.rejectKey) return Promise.reject(new StoreError('quota', 'fixture denied the main write'));
    return super.set(key, value);
  }
}

function setup(store: MemoryStore, game: SimState, wallMs = WALL) {
  const host = {
    city: game.config.city ?? 'original', game, store, namespace: undefined,
    career: 1 as const,
    waterTownUnlocked: () => true,
    freshState: (city: CityId) => createState({ mode: 'campaign', seed: 12, city }),
    now: () => wallMs,
    currentAuto: () => ({ auto: { step: game.step, savedAt: WALL }, status: 'saved' as const }),
    saveNow: vi.fn(async () => undefined),
    prepareReplacement: vi.fn(async (_saveCurrent: boolean) => true),
    resumeAfterFailure: vi.fn(),
    enterCity: vi.fn(),
    continueCity: vi.fn(),
    copyCode: vi.fn(async () => false),
  };
  const flow = createSavePanelFlow(host);
  const ready = async (): Promise<void> => {
    await expect.poll(() => savePanel.peek()?.loading === false && savePanel.peek()?.busy === false).toBe(true);
  };
  flow.open();
  return {
    host,
    ready,
    async command(command: SavePanelCommand) {
      flow.command(command);
      await ready();
    },
  };
}

async function saveHistory(store: MemoryStore, city: CityId): Promise<SimState> {
  const sim = createState({ mode: 'campaign', seed: 12, city });
  for (const [index] of SLOTS.entries()) {
    advance(sim, 10);
    expect((await saveGame(store, sim, WALL + index, citySlotOptions(city))).ok).toBe(true);
  }
  return sim;
}

afterEach(() => {
  savePanel.value = null;
});

describe('名称框里先填好的默认名称', () => {
  it('没有改过时存成空的，显示时按当前语言写。改过的照写', () => {
    expect(nameToStore('手动档 1', '手动档 1')).toBe('');
    expect(nameToStore(' Manual save 1 ', 'Manual save 1')).toBe('');
    expect(nameToStore(' 开店第三天 ', '手动档 1')).toBe('开店第三天');
    expect(nameToStore('手动档 2', '手动档 1')).toBe('手动档 2');
  });
});

describe('从存档页读取手动档', () => {
  it('主档写入被拒时恢复旧撤销点，保留全部自动备份并回到当前游戏', async () => {
    const store = new RejectingStore();
    const game = await saveHistory(store, 'original');
    const earlier = createState({ mode: 'campaign', seed: 12 });
    const manual = await writeCheckpoint(store, 1, earlier, { savedAt: WALL, expectedToken: null });
    advance(earlier, 20);
    const undo = await writeCheckpoint(store, 'undo', earlier, { savedAt: WALL + 1, expectedToken: null });
    const prior = store.snapshot();
    const { command, host, ready } = setup(store, game);
    await ready();
    store.rejectKey = slotKey('main');
    await command({ type: 'restore', slot: 1, token: manual.token });

    expect(savePanel.peek()?.message).toBe(STR.savePanel.writeFailed);
    expect(store.snapshot()).toEqual(prior);
    expect(await readCheckpoint(store, 'undo')).toMatchObject(undo);
    expect(host.prepareReplacement).toHaveBeenCalledWith(false);
    expect(host.resumeAfterFailure).toHaveBeenCalledOnce();
    expect(host.enterCity).not.toHaveBeenCalled();
  });

  it('恢复水乡手动档时只更新水乡主档，以恢复时刻起算离线时间', async () => {
    const store = new MemoryStore();
    const original = await saveHistory(store, 'original');
    const water = await saveHistory(store, 'waterTown');
    const earlier = createState({ mode: 'campaign', seed: 12, city: 'waterTown' });
    advance(earlier, 5);
    const waterOptions = citySlotOptions('waterTown');
    const manual = await writeCheckpoint(store, 1, earlier, { savedAt: WALL, expectedToken: null }, waterOptions);
    const before = store.snapshot();
    const restoredAt = WALL + 90 * 60_000;
    const { command, host, ready } = setup(store, original, restoredAt);
    await ready();
    await command({ type: 'city', city: 'waterTown' });
    expect(savePanel.peek()).toMatchObject({ current: 'original', selected: 'waterTown', auto: { step: water.step } });
    await command({ type: 'restore', slot: 1, token: manual.token });

    expect(host.prepareReplacement).toHaveBeenCalledWith(true);
    expect(host.resumeAfterFailure).not.toHaveBeenCalled();
    expect(host.enterCity).toHaveBeenCalledWith('waterTown', 1);
    const loaded = await loadGame(store, restoredAt, waterOptions);
    expect(loaded.save).toMatchObject({ savedAt: restoredAt, writtenAt: restoredAt });
    expect(loaded.state && hashState(loaded.state)).toBe(hashState(earlier));
    const undo = await readCheckpoint(store, 'undo', waterOptions);
    expect(undo.status === 'ready' && hashState(undo.state)).toBe(hashState(water));
    expect(await readCheckpoint(store, 1, waterOptions)).toMatchObject(manual);
    const after = store.snapshot();
    for (const [key, value] of Object.entries(before)) {
      if (key !== slotKey('main', waterOptions.namespace)) expect(after[key]).toBe(value);
    }
  });
});
