// 存档是更新的版本写的：打开页面时读不了，提示的种类和文字，开一局不存档的新游戏，主存档和备份的原文一字不动，自动存档不写主存档。
// 版本比这个游戏认识的新的存档不算损坏：不回退到备份，提示里也不说损坏。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createSession } from '../src/app/index.ts';
import type { SessionHost } from '../src/app/index.ts';
import { STR } from '../src/content/strings.zh.ts';
import { advance } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { MemoryStore, SAVE_VERSION, citySlotOptions, listQuarantine, loadGame, saveGame, slotKey } from '../src/save/index.ts';
import { boot, bootCity, bootNotes, newCampaign } from '../src/ui/boot.ts';
import { fastForward } from '../src/ui/debug-params.ts';
import { WALL, readJson } from './save-helpers.ts';

/** 比存档的版本小一的游戏：它认识的存档版本比文件里写的小，读到就是更新的版本写的。 */
const OLDER = { currentVersion: SAVE_VERSION - 1 } as const;

/** 玩过一段、存了两次的存储：主存档是第二次存的，备份一是第一次存的。 */
async function playedStore(seed = 7): Promise<{ store: MemoryStore; state: SimState }> {
  const store = new MemoryStore();
  const state = newCampaign(seed);
  fastForward(state, 120);
  expect((await saveGame(store, state, WALL)).ok).toBe(true);
  advance(state, 600);
  expect((await saveGame(store, state, WALL + 60_000)).ok).toBe(true);
  return { store, state };
}

/** 版本号改成比现在的游戏新的，原文是 JSON（读档时压缩的和没有压缩的都能读）。 */
function asNewer(json: string): string {
  const text = json.replace(`"version":${SAVE_VERSION}`, `"version":${SAVE_VERSION + 90}`);
  expect(text).not.toBe(json);
  return text;
}

describe('提示的文字', () => {
  it('说明存档来自较新的版本，这个版本读不了，开了新游戏，这一局不保存，请用较新版本打开存档；不说损坏', () => {
    const text = STR.system.saveNewerVersion;
    expect(text).toBe('存档来自较新的版本，无法读取。已开始新游戏。本局无法保存。请用较新版本打开存档。');
    // 提示条一行放得下：版面上一行能排 41 个全角字符（正文宽 912，字号 22），这里按不超过 40 个字留出余量
    expect(Array.from(text).length).toBeLessThanOrEqual(40);
    expect(text).not.toContain('损坏');
    expect(text).not.toMatch(/[；;—–]/);
    expect(text.endsWith('。')).toBe(true);
  });
});

describe('打开页面：读到更新版本写的存档', () => {
  it('提示的种类是 newerVersion，开一局新游戏，没有存过，提示文字取自词表', async () => {
    const { store } = await playedStore();
    const result = await boot(store, WALL + 120_000, { seed: 77, save: OLDER });
    expect(result.status).toBe('newer-version');
    expect(result.notice).toEqual({ kind: 'newerVersion' });
    expect(result.savedStep).toBeNull();
    expect(result.state.config.seed).toBe(77);
    expect(result.state.step).toBe(0);
    expect(result.away).toBeNull();
    expect(bootNotes(result)).toEqual([STR.system.saveNewerVersion]);
  });

  it('不回退到备份：主存档是更新的版本写的，备份一读得出来，也不用它开局', async () => {
    const { store } = await playedStore();
    const backupBefore = await store.get(slotKey('backup1'));
    expect(backupBefore).not.toBeNull();
    // 对照：主存档读不出来（不是版本问题）时用的是备份一
    const damaged = new MemoryStore(store.snapshot());
    await damaged.set(slotKey('main'), 'not a save');
    expect((await boot(damaged, WALL + 120_000, { seed: 1 })).status).toBe('restored');
    // 主存档是更新的版本写的：不回退
    const result = await boot(store, WALL + 120_000, { seed: 1, save: OLDER });
    expect(result.status).toBe('newer-version');
    expect(result.savedStep).toBeNull();
    expect(result.notice?.kind).toBe('newerVersion');
  });

  it('存储里一个字也没变：主存档和备份的原文不动，没有为新开的一局存任何东西，也没有另存副本', async () => {
    const { store } = await playedStore();
    const before = store.snapshot();
    await boot(store, WALL + 120_000, { seed: 1, save: OLDER });
    expect(store.snapshot()).toEqual(before);
    expect(await listQuarantine(store)).toEqual([]);
  });

  it('读档的结果说明原因是 newer-version，不算损坏', async () => {
    const { store } = await playedStore();
    const outcome = await loadGame(store, WALL + 120_000, OLDER);
    expect(outcome.status).toBe('newer-version');
    expect(outcome.damaged).toBe(false);
    expect(outcome.state).toBeNull();
    expect(outcome.failures).toEqual([{ slot: 'main', kind: 'invalid', reason: expect.objectContaining({ code: 'newer-version' }) }]);
  });
});

describe('这一局不往主存档写：bootCity 给的存档位置为 null，自动存档不开', () => {
  /** 主存档是更新的版本写的真实存档文本（版本号 99）。 */
  async function newerStore(): Promise<{ store: MemoryStore; mainText: string; backupText: string }> {
    const { store } = await playedStore();
    const backupText = (await store.get(slotKey('backup1')))!;
    const mainText = asNewer(await readJson(store, 'main'));
    await store.set(slotKey('main'), mainText);
    return { store, mainText, backupText };
  }

  it('原城：提示是 newerVersion，开新游戏，存档位置为 null；主存档和备份一原样', async () => {
    const { store, mainText, backupText } = await newerStore();
    const career = await bootCity(store, WALL + 120_000, 5, 'original');
    expect(career.save).toBeNull();
    expect(career.slot).toBe(1);
    expect(career.booted.status).toBe('newer-version');
    expect(career.booted.notice).toEqual({ kind: 'newerVersion' });
    expect(career.booted.savedStep).toBeNull();
    expect(career.booted.state.step).toBe(0);
    expect(await store.get(slotKey('main'))).toBe(mainText);
    expect(await store.get(slotKey('backup1'))).toBe(backupText);
  });

  it('对照：同样的存储，主存档读得出来时存档位置不为 null，接着玩', async () => {
    const { store } = await playedStore();
    const career = await bootCity(store, WALL + 120_000, 5, 'original');
    expect(career.save).not.toBeNull();
    expect(career.booted.status).toBe('ok');
    expect(career.booted.notice).toBeNull();
  });

  it('另一个经营档读得出来时不受影响：它自己的存档位置照常，主存档所在的第一档不被碰', async () => {
    const { store, mainText } = await newerStore();
    const other = newCampaign(31);
    fastForward(other, 40);
    // 第二经营档：目录里第二档的代数是 1，存档放在它自己的键前缀下
    const options = { ...citySlotOptions('original'), namespace: 'sky-delivery.career.2.run-1.' };
    await store.set('sky-delivery.careers', JSON.stringify({ last: 2, slots: [{ name: '', generation: 0 }, { name: '', generation: 1 }] }));
    expect((await saveGame(store, other, WALL, options)).ok).toBe(true);
    const career = await bootCity(store, WALL + 1000, 5, 'original');
    expect(career.slot).toBe(2);
    expect(career.save).not.toBeNull();
    expect(career.booted.status).toBe('ok');
    expect(career.booted.state.config.seed).toBe(31);
    expect(await store.get(slotKey('main'))).toBe(mainText);
  });

  it('自动存档不写主存档：照 game.ts 的接法开会话（存档位置为 null 就不自动保存），推进几个保存间隔、隐藏、关闭之后，存储里的内容一个字也没变', async () => {
    const { store, mainText } = await newerStore();
    const career = await bootCity(store, WALL + 120_000, 5, 'original');
    const booted = career.booted;
    const snapshot = store.snapshot();
    const state = booted.state;
    const reports: unknown[] = [];
    const host: SessionHost = { state: () => state, advance: (steps) => advance(state, steps), saved: (report) => reports.push(report) };
    const session = createSession({ store, host, savedStep: booted.savedStep, save: career.save ?? undefined, autosave: career.save != null, loop: { catchUpWhenVisible: true } });
    let now = 0;
    session.frame(now, WALL + 200_000);
    while (state.step < 1500) {
      now += 50;
      session.frame(now, WALL + 200_000 + now);
    }
    session.noteChange();
    session.hide(WALL + 200_000 + now);
    session.close(WALL + 200_000 + now);
    await session.saveNow(WALL + 200_000 + now);
    await session.flush();
    expect(state.step).toBeGreaterThanOrEqual(1500);
    expect(reports).toEqual([]);
    expect(store.snapshot()).toEqual(snapshot);
    expect(await store.get(slotKey('main'))).toBe(mainText);
  });

  it('对照：没有存档的新页面，同样的会话照常自动保存，写主存档', async () => {
    const store = new MemoryStore();
    const career = await bootCity(store, WALL, 5, 'original');
    expect(career.save).not.toBeNull();
    const state = career.booted.state;
    const host: SessionHost = { state: () => state, advance: (steps) => advance(state, steps) };
    const session = createSession({ store, host, savedStep: career.booted.savedStep, save: career.save ?? undefined, autosave: career.save != null, loop: { catchUpWhenVisible: true } });
    let now = 0;
    session.frame(now, WALL);
    while (state.step < 400) {
      now += 50;
      session.frame(now, WALL + now);
    }
    await session.flush();
    expect(await store.get(slotKey('main'))).not.toBeNull();
  });

  it('备份一是更新的版本写的、主存档读不出来时同样处理：不回退，不开自动存档', async () => {
    const { store } = await playedStore();
    const newerBackup = asNewer(await readJson(store, 'backup1'));
    await store.set(slotKey('backup1'), newerBackup);
    await store.set(slotKey('main'), 'not a save');
    const career = await bootCity(store, WALL + 120_000, 5, 'original');
    expect(career.save).toBeNull();
    expect(career.booted.notice).toEqual({ kind: 'newerVersion' });
    expect(await store.get(slotKey('main'))).toBe('not a save');
    expect(await store.get(slotKey('backup1'))).toBe(newerBackup);
  });
});

describe('game.ts 的接线：存档位置为 null 时的提示和拒绝', () => {
  const UI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui');
  /** 去掉注释的界面源码。 */
  const game = readFileSync(join(UI, 'game.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const between = (from: string, to: string): string => game.slice(game.indexOf(from), game.indexOf(to));

  it('存档位置为 null 就不开自动保存，会话的存档位置也不给', () => {
    expect(game).toContain('save: career?.save ?? undefined,');
    expect(game).toContain('autosave: career?.save != null,');
  });

  it('打开页面的提示：存档来自更新的版本时只说这一句，不接「保存失败」', () => {
    expect(game).toContain("const newerSave = booted?.notice?.kind === 'newerVersion';");
    expect(game).toContain('if (career?.save === null && !newerSave) notes.push(STR.system.saveFailed);');
    expect(game).toContain('const saveBlockedText = newerSave ? STR.system.saveNewerVersion : STR.system.saveFailed;');
  });

  it('保存、切换城市、换存档、保存并暂停被拒绝时，提示写原因；存档页里这一局写「尚未保存」，不写「保存失败」', () => {
    expect(between('async function prepareSaveChange', 'const canVisitWaterTown')).toContain('showToast(saveBlockedText);');
    expect(between('actions.runSavePanel = ', 'actions.openChallenge = ')).toContain("(command.type === 'write' || command.type === 'saveNow') && career?.save == null");
    expect(between('actions.runSavePanel = ', 'actions.openChallenge = ')).toContain('showToast(saveBlockedText);');
    expect(between('actions.quit = ', '// ---- 标题画面和设置页 ----')).toContain('else if (career?.save == null) showToast(saveBlockedText);');
    expect(game).toContain("status: lastSaveOk === false && !newerSave ? 'failed' : lastAutoSave === null ? 'none' : 'saved'");
  });
});
