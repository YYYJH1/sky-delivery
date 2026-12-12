// 存档页遇到更新的版本写的存档：导入存档码、经营档列表、手动档。
// 版本号比这个游戏认识的新的存档不算损坏。预览和读档的读法一致。这样的存档不能读也不能往里写。
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CityId } from '../src/content/cities_v1.ts';
import { STR } from '../src/content/strings.zh.ts';
import { advance, createState } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import {
  MemoryStore, careerSlotOptions, citySlotOptions, encodeSaveCode, encodeSaveText, listQuarantine, loadGame, readCareerCatalog, readCheckpoint,
  saveGame, serializeSave, slotKey, startCareer, writeCheckpoint,
} from '../src/save/index.ts';
import type { CareerSlot, SlotOptions } from '../src/save/index.ts';
import { bootCity, bootNotes, originalCareerCompleted, readImport } from '../src/ui/boot.ts';
import { createSavePanelFlow } from '../src/ui/save-panel-flow.ts';
import type { SavePanelCommand } from '../src/ui/save-panel-model.ts';
import { savePanel } from '../src/ui/state.ts';
import { campaignOf } from './campaign-helpers.ts';
import { BUSY, WALL, asNewer, readJson, runState, threeSaves } from './save-helpers.ts';

const COPY = STR.savePanel;
/** 手动档在存储里的键，默认命名空间下的第一经营档。 */
const manualKey = (slot: 1 | 2 | 3): string => `sky-delivery.checkpoint.${slot}`;

afterEach(() => {
  savePanel.value = null;
});

interface SetupOptions {
  /** 正在经营的游戏。默认是一局新的原城经营。 */
  game?: SimState;
  /** 正在经营的是第几个经营档。 */
  career?: CareerSlot;
  /** 正在经营的这一局有没有自动存档。存档来自更新的版本时这一局不存档。 */
  autoSaved?: boolean;
  mode?: 'saves' | 'new';
}

/** 打开存档页，宿主用假的：不进城、不换页，只记下被调用了没有。 */
function setup(store: MemoryStore, { game = createState({ mode: 'campaign', seed: 12 }), career = 1, autoSaved = true, mode = 'saves' }: SetupOptions = {}) {
  const host = {
    city: 'original' as const, game, store, namespace: undefined, career,
    waterTownUnlocked: () => true,
    freshState: (city: CityId) => createState({ mode: 'campaign', seed: 12, city }),
    now: () => WALL + 500_000,
    currentAuto: () => ({ auto: autoSaved ? { step: game.step, savedAt: WALL } : null, status: autoSaved ? 'saved' as const : 'none' as const }),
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
  flow.open(mode);
  return {
    host,
    ready,
    view: () => savePanel.peek()!,
    async command(command: SavePanelCommand) {
      flow.command(command);
      await ready();
    },
  };
}

/** 状态的存档文本压缩成导出码，edit 可以改文本。 */
async function codeOf(state: SimState, edit: (json: string) => string = (json) => json): Promise<string> {
  const saved = serializeSave(state, WALL);
  if (!saved.ok) throw new Error('serialize failed');
  return encodeSaveText(edit(saved.text));
}

/**
 * 第一经营档读得出来。第二经营档存了三次。它的主存档是更新的版本写的压缩存档，备份一和备份二读得出来。
 * 返回第二档的存储位置和它三次存档时的步数（由新到旧）。
 */
async function newerCareerStore(): Promise<{ store: MemoryStore; second: SlotOptions; steps: number[] }> {
  const store = new MemoryStore();
  await threeSaves(store, citySlotOptions('original'), 12);
  await startCareer(store, 'original', 2, createState({ mode: 'campaign', seed: 21 }), { savedAt: WALL, expectedToken: null });
  const second = await careerSlotOptions(store, 'original', 2);
  const steps = await threeSaves(store, second, 21);
  await store.set(slotKey('main', second.namespace), await encodeSaveText(asNewer(await readJson(store, 'main', second.namespace))));
  return { store, second, steps };
}

describe('导入存档：存档码来自较新的游戏版本', () => {
  it('预览显示 importNewer 且不进入预览', async () => {
    const store = new MemoryStore();
    await threeSaves(store);
    const before = store.snapshot();
    const page = setup(store);
    await page.ready();
    const newerCode = await codeOf(createState({ mode: 'campaign', seed: 5 }), asNewer);
    await page.command({ type: 'preview', code: newerCode });
    expect(page.view().message).toBe(COPY.importNewer);
    expect(page.view().message).toBe('存档码来自较新的游戏版本，无法导入。');
    expect(page.view().preview).toBeNull();
    // 版本号更新而内容读不懂的码也这样说，版本检查在读内容之前
    await page.command({ type: 'preview', code: await encodeSaveText('{"format":"sky-delivery-save","version":99}') });
    expect(page.view().message).toBe(COPY.importNewer);
    expect(store.snapshot()).toEqual(before);
    expect(await listQuarantine(store)).toEqual([]);
  });

  it('坏码仍显示 importBad：写法不对、复制不全、改过校验和、内容不通过、不是经营模式', async () => {
    const store = new MemoryStore();
    const page = setup(store);
    await page.ready();
    const valid = await codeOf(createState({ mode: 'campaign', seed: 5 }));
    const dot = valid.lastIndexOf('.');
    const sandbox = await encodeSaveCode(runState(BUSY, 100), WALL);
    if (!sandbox.ok) throw new Error('export failed');
    const bad = [
      '', 'hello', valid.slice(0, 200), `${valid.slice(0, dot + 1)}${valid.slice(dot + 1).replace(/^./, (digit) => (digit === '0' ? '1' : '0'))}`,
      await encodeSaveText('{"format":"sky-delivery-save","version":9}'), await encodeSaveText('not json'), sandbox.code,
    ];
    for (const code of bad) {
      await page.command({ type: 'preview', code });
      expect(page.view().message, code.slice(0, 30)).toBe(COPY.importBad);
      expect(page.view().preview, code.slice(0, 30)).toBeNull();
    }
    expect(COPY.importBad).toBe('存档码无效。请核对是否完整复制。');
  });

  it('读得懂的存档码照常进入预览', async () => {
    const store = new MemoryStore();
    const page = setup(store);
    await page.ready();
    await page.command({ type: 'preview', code: await codeOf(createState({ mode: 'campaign', seed: 5 })) });
    expect(page.view().message).toBeNull();
    expect(page.view().preview).not.toBeNull();
  });

  it('readImport 把较新的版本和别的失败分开说', async () => {
    expect(await readImport(await codeOf(createState({ mode: 'campaign', seed: 5 }), asNewer))).toEqual({ ok: false, reason: 'newer' });
    expect(await readImport('hello')).toEqual({ ok: false, reason: 'code' });
    const sandbox = await encodeSaveCode(runState(BUSY, 100), WALL);
    if (!sandbox.ok) throw new Error('export failed');
    expect(await readImport(sandbox.code)).toEqual({ ok: false, reason: 'mode' });
  });
});

describe('经营档列表：主存档是更新的版本写的而备份可读', () => {
  it('这一档标出 newer 且不显示备份的进度', async () => {
    const { store, steps } = await newerCareerStore();
    const page = setup(store);
    await page.ready();
    await page.command({ type: 'career', slot: 2 });
    const view = page.view();
    expect(view.selectedCareer).toBe(2);
    expect(view.careers[1]).toMatchObject({ slot: 2, occupied: true, damaged: false, newer: true, step: null });
    expect(view.careers[0]).toMatchObject({ slot: 1, occupied: true, newer: false });
    expect(view.auto).toBeNull();
    expect(view.status).toBe('none');
    // 备份一的进度是 steps[1]，这一档的任何地方都不给它
    expect(JSON.stringify(view.careers[1])).not.toContain(String(steps[1]));
    expect(STR.savePanel.newer).toBe('存档来自较新的版本');
  });

  it('开局读这一档的结果仍是 newer-version', async () => {
    const { store, second } = await newerCareerStore();
    const before = store.snapshot();
    const career = await bootCity(store, WALL + 1000, 5, 'original', undefined, false, 2);
    expect(career.slot).toBe(2);
    expect(career.booted.status).toBe('newer-version');
    expect(career.booted.notice).toEqual({ kind: 'newerVersion' });
    expect(career.booted.savedStep).toBeNull();
    expect(career.save).toBeNull();
    expect(bootNotes(career.booted)).toEqual([STR.system.saveNewerVersion]);
    expect((await loadGame(new MemoryStore(before), WALL + 1000, second)).status).toBe('newer-version');
    expect(store.snapshot()).toEqual(before);
    expect(await listQuarantine(store, second.namespace)).toEqual([]);
  });

  it('继续、改名、用手动档读档和导出都被拒绝', async () => {
    const { store, second } = await newerCareerStore();
    const manual = await writeCheckpoint(store, 1, createState({ mode: 'campaign', seed: 21 }), { savedAt: WALL, expectedToken: null }, second);
    const before = store.snapshot();
    const page = setup(store);
    await page.ready();
    await page.command({ type: 'career', slot: 2 });
    expect(page.view().slots[0]).toMatchObject({ slot: 1, token: manual.token, details: { step: 0 } });
    const attempts: SavePanelCommand[] = [
      { type: 'continueCity', city: 'original', career: 2 },
      { type: 'renameCareer', slot: 2, name: '新名字', token: page.view().careerToken },
      { type: 'restore', slot: 1, token: manual.token },
      { type: 'export' },
    ];
    for (const attempt of attempts) {
      await page.command(attempt);
      expect(page.view().message, attempt.type).toBe(COPY.newer);
      expect(store.snapshot(), attempt.type).toEqual(before);
    }
    expect(page.host.continueCity).not.toHaveBeenCalled();
    expect(page.host.prepareReplacement).not.toHaveBeenCalled();
    expect(page.host.enterCity).not.toHaveBeenCalled();
    expect(page.host.copyCode).not.toHaveBeenCalled();
  });

  it('新开一局时只有读得出来的一档能被替换', async () => {
    const { store } = await newerCareerStore();
    const before = store.snapshot();
    const page = setup(store, { mode: 'new' });
    await page.ready();
    await page.command({ type: 'career', slot: 2 });
    await page.command({ type: 'createCareer', slot: 2, replace: true, token: page.view().careerToken });
    expect(page.view().message).toBe(COPY.newer);
    expect(store.snapshot()).toEqual(before);
    expect(page.host.prepareReplacement).not.toHaveBeenCalled();
    expect(page.host.enterCity).not.toHaveBeenCalled();
    await page.command({ type: 'career', slot: 1 });
    await page.command({ type: 'createCareer', slot: 1, replace: true, token: page.view().careerToken });
    expect(page.host.enterCity).toHaveBeenCalledWith('original', 1);
  });

  it('正在经营的这一档主存档是更新的版本写的：改名和用手动档读档被拒绝', async () => {
    const store = new MemoryStore();
    await threeSaves(store);
    await store.set(slotKey('main'), asNewer(await readJson(store, 'main')));
    const manual = await writeCheckpoint(store, 1, createState({ mode: 'campaign', seed: 12 }), { savedAt: WALL, expectedToken: null });
    const before = store.snapshot();
    const page = setup(store, { autoSaved: false });
    await page.ready();
    expect(page.view().careers[0]).toMatchObject({ slot: 1, occupied: true, newer: true });
    expect(page.view().auto).toBeNull();
    await page.command({ type: 'renameCareer', slot: 1, name: '新名字', token: page.view().careerToken });
    expect(page.view().message).toBe(COPY.newer);
    await page.command({ type: 'restore', slot: 1, token: manual.token });
    expect(page.view().message).toBe(COPY.newer);
    expect(page.host.saveNow).not.toHaveBeenCalled();
    expect(page.host.prepareReplacement).not.toHaveBeenCalled();
    expect(store.snapshot()).toEqual(before);
  });
});

describe('经营档列表：其余的档位照旧', () => {
  it('主存档读得出来：显示进度且可以继续、改名和用手动档读档', async () => {
    const store = new MemoryStore();
    await threeSaves(store);
    await startCareer(store, 'original', 2, createState({ mode: 'campaign', seed: 21 }), { savedAt: WALL, expectedToken: null });
    const second = await careerSlotOptions(store, 'original', 2);
    const steps = await threeSaves(store, second, 21);
    const manual = await writeCheckpoint(store, 1, createState({ mode: 'campaign', seed: 21 }), { savedAt: WALL, expectedToken: null }, second);
    const page = setup(store);
    await page.ready();
    await page.command({ type: 'career', slot: 2 });
    expect(page.view().careers[1]).toMatchObject({ slot: 2, newer: false, damaged: false, step: steps[0] });
    expect(page.view().auto).toMatchObject({ step: steps[0], recovered: false });
    await page.command({ type: 'continueCity', city: 'original', career: 2 });
    expect(page.host.continueCity).toHaveBeenCalledWith('original', 2);
    await page.command({ type: 'renameCareer', slot: 2, name: '新名字', token: page.view().careerToken });
    expect(page.view().message).toBe(COPY.careerRenamed);
    expect((await readCareerCatalog(store, 'original')).slots[1]?.name).toBe('新名字');
    await page.command({ type: 'restore', slot: 1, token: manual.token });
    expect(page.host.enterCity).toHaveBeenCalledWith('original', 2);
    expect((await loadGame(store, WALL + 600_000, second)).status).toBe('ok');
  });

  it('主存档读不出来而备份可读：仍显示备份的进度并标明已从备份读档', async () => {
    const { store, second, steps } = await newerCareerStore();
    await store.set(slotKey('main', second.namespace), 'garbage');
    const page = setup(store);
    await page.ready();
    await page.command({ type: 'career', slot: 2 });
    expect(page.view().careers[1]).toMatchObject({ slot: 2, newer: false, damaged: true, step: steps[1] });
    expect(page.view().auto).toMatchObject({ step: steps[1], recovered: true });
    await page.command({ type: 'continueCity', city: 'original', career: 2 });
    expect(page.host.continueCity).toHaveBeenCalledWith('original', 2);
    const loaded = await loadGame(new MemoryStore(store.snapshot()), WALL + 1000, second);
    expect(loaded.status).toBe('restored');
    expect(loaded.state?.step).toBe(steps[1]);
  });

  it('主存档读不出来而备份一是更新的版本写的：和读档一样不去用备份二', async () => {
    const { store, second, steps } = await newerCareerStore();
    await store.set(slotKey('main', second.namespace), 'garbage');
    await store.set(slotKey('backup1', second.namespace), asNewer(await readJson(store, 'backup1', second.namespace)));
    const page = setup(store);
    await page.ready();
    await page.command({ type: 'career', slot: 2 });
    expect(page.view().careers[1]).toMatchObject({ slot: 2, newer: true, damaged: true, step: null });
    expect(page.view().auto).toBeNull();
    expect(JSON.stringify(page.view().careers[1])).not.toContain(String(steps[2]));
    expect((await loadGame(new MemoryStore(store.snapshot()), WALL + 1000, second)).status).toBe('newer-version');
  });
});

describe('手动档里放着更新的版本写的存档', () => {
  /** 第一档是更新的版本写的，第二档正常，第三档是空的。 */
  async function manualStore(): Promise<{ store: MemoryStore; newerToken: string; normalToken: string }> {
    const store = new MemoryStore();
    await threeSaves(store);
    const state = createState({ mode: 'campaign', seed: 12 });
    advance(state, 5);
    const newerToken = JSON.stringify({ format: 'sky-delivery-checkpoint-1', name: '旧档', save: await codeOf(state, asNewer) });
    await store.set(manualKey(1), newerToken);
    const normal = await writeCheckpoint(store, 2, state, { name: '正常', savedAt: WALL, expectedToken: null });
    return { store, newerToken, normalToken: normal.token };
  }

  it('列表里这一档标出 newer 并且不算损坏', async () => {
    const { store, newerToken, normalToken } = await manualStore();
    const page = setup(store);
    await page.ready();
    expect(page.view().slots).toMatchObject([
      { slot: 1, token: newerToken, details: null, damaged: false, newer: true },
      { slot: 2, token: normalToken, details: { name: '正常' }, damaged: false, newer: false },
      { slot: 3, token: null, details: null, damaged: false, newer: false },
    ]);
  });

  it('读档、改名、覆盖和导入存入这一档都被拒绝', async () => {
    const { store, newerToken } = await manualStore();
    const before = store.snapshot();
    const page = setup(store);
    await page.ready();
    const attempts: SavePanelCommand[] = [
      { type: 'restore', slot: 1, token: newerToken },
      { type: 'rename', slot: 1, name: '改名', token: newerToken },
      { type: 'write', slot: 1, name: '覆盖', token: newerToken },
    ];
    for (const attempt of attempts) {
      await page.command(attempt);
      expect(page.view().message, attempt.type).toBe(COPY.newer);
      expect(store.snapshot(), attempt.type).toEqual(before);
    }
    await page.command({ type: 'preview', code: await codeOf(createState({ mode: 'campaign', seed: 5 })) });
    expect(page.view().preview).not.toBeNull();
    await page.command({ type: 'import', slot: 1, token: newerToken });
    expect(page.view().message).toBe(COPY.newer);
    expect(store.snapshot()).toEqual(before);
    expect(page.host.prepareReplacement).not.toHaveBeenCalled();
    expect(page.host.enterCity).not.toHaveBeenCalled();
  });

  it('其余的手动档照旧：正常的可读档，空档可另存，坏档可覆盖', async () => {
    const { store, normalToken } = await manualStore();
    await store.set(manualKey(3), '{"format":"sky-delivery-checkpoint-1","name":"","save":"cut"}');
    const page = setup(store);
    await page.ready();
    expect(page.view().slots.map(({ damaged, newer }) => [damaged, newer])).toEqual([[false, true], [false, false], [true, false]]);
    await page.command({ type: 'write', slot: 3, name: '覆盖坏档', token: page.view().slots[2]!.token });
    expect(page.view().message).toBe(COPY.checkpointSaved);
    expect(await readCheckpoint(store, 3)).toMatchObject({ status: 'ready', name: '覆盖坏档' });
    await page.command({ type: 'restore', slot: 2, token: normalToken });
    expect(page.host.enterCity).toHaveBeenCalledWith('original', 1);
  });
});

describe('城市开放的判断不受影响', () => {
  it('原城的主存档是更新的版本写的而备份里有结局：水乡仍算开放', async () => {
    const store = new MemoryStore();
    const state = createState({ mode: 'campaign', seed: 9 });
    state.step = 3600;
    campaignOf(state).ending = { step: 3600, days: 1, orders: 20 };
    expect((await saveGame(store, state, WALL)).ok).toBe(true);
    advance(state, 20);
    expect((await saveGame(store, state, WALL + 1)).ok).toBe(true);
    await store.set(slotKey('main'), asNewer(await readJson(store, 'main')));
    expect(await originalCareerCompleted(store)).toBe(true);
    const water = await bootCity(store, WALL + 5, 8, 'waterTown');
    expect(water).toMatchObject({ city: 'waterTown', waterTownReached: true });
    // 原城自己仍然读不了这一档：开新游戏，不存档
    const original = await bootCity(store, WALL + 5, 8, 'original');
    expect(original.booted.status).toBe('newer-version');
    expect(original.save).toBeNull();
    expect(original.waterTownReached).toBe(true);
  });
});
