// 打开页面：读档（没有存档、读到备份、全坏了、存档里有效果跟踪）、打开页面时的提示、同一个浏览器两个页面的运行权、调试参数。
import { describe, expect, it } from 'vitest';
import { createPlay } from '../src/app/index.ts';
import { STR, fmt } from '../src/content/strings.ts';
import { DAY_STEPS, DroneState, advance, hashState } from '../src/core/index.ts';
import type { EffectLine, SimState } from '../src/core/index.ts';
import { LocalStorageStore, MemoryStore, SLOTS, encodeSaveCode, loadGame, quarantinePrefix, saveGame, slotKey } from '../src/save/index.ts';
import { boot, bootNotes, formatSavedAt, newCampaign, randomSeed, readImport } from '../src/ui/boot.ts';
import type { BootResult } from '../src/ui/boot.ts';
import { DEBUG_NAMESPACE, applyDebug, fastForward, forceHolding, parseGameParams } from '../src/ui/debug-params.ts';
import { RUN_LOCK_NAME, RUN_LOCK_WAIT_MS, acquireRunLock } from '../src/ui/lock.ts';
import type { LockManagerLike } from '../src/ui/lock.ts';
import { campaignOf, runningState, unlockAll } from './campaign-helpers.ts';
import { WALL, readJson } from './save-helpers.ts';

/** 走了一段的经营模式状态，里面有订单、余额和买过的东西。 */
function playedState(seed = 7) {
  const state = newCampaign(seed);
  fastForward(state, 120);
  return state;
}

describe('新开局', () => {
  it('经营模式，订单种子由调用方给，只有老街开通，一座站两架飞机', () => {
    const state = newCampaign(123);
    expect(state.config.mode).toBe('campaign');
    expect(state.config.seed).toBe(123);
    expect(state.stations).toHaveLength(1);
    expect(state.drones).toHaveLength(2);
    expect(state.campaign?.districts.map((d) => d.open)).toEqual([true, false, false]);
    expect(state.step).toBe(0);
  });

  it('同一个种子开出同样的局', () => {
    const a = newCampaign(9);
    const b = newCampaign(9);
    expect(hashState(a)).toBe(hashState(b));
  });

  it('随机种子是整数，落在 0 到 2^31 - 1 之间', () => {
    expect(randomSeed(() => 0)).toBe(0);
    expect(randomSeed(() => 0.5)).toBe(1_073_741_823);
    expect(randomSeed(() => 0.999999999)).toBeLessThan(2_147_483_647);
    expect(Number.isInteger(randomSeed(() => 0.123456789))).toBe(true);
  });
});

describe('打开页面时读档', () => {
  it('手动读档后的页面切换不结算离开进账，普通打开仍照常结算', async () => {
    const store = new MemoryStore();
    const state = newCampaign(1);
    state.step = DAY_STEPS;
    campaignOf(state).income[0] = 7200;
    expect((await saveGame(store, state, WALL)).ok).toBe(true);

    const restored = await boot(store, WALL + 500, { seed: 1, fromCheckpoint: true });
    const reopened = await boot(store, WALL + 500, { seed: 1 });
    expect(restored.away).toBeNull();
    expect(campaignOf(restored.state).money).toBe(campaignOf(state).money);
    expect(reopened.away?.amount).toBe(3);
  });

  it('没有存档：开新的经营模式，没有提示，没存过', async () => {
    const result = await boot(new MemoryStore(), WALL, { seed: 5 });
    expect(result.status).toBe('empty');
    expect(result.notice).toBeNull();
    expect(result.savedStep).toBeNull();
    expect(result.state.config.seed).toBe(5);
    expect(result.state.step).toBe(0);
  });

  it('有存档：接着玩，状态和存的时候完全相同，记下已存过的步，没有提示', async () => {
    const store = new MemoryStore();
    const state = playedState();
    expect((await saveGame(store, state, WALL)).ok).toBe(true);
    const result = await boot(store, WALL + 1000, { seed: 999 });
    expect(result.status).toBe('ok');
    expect(result.notice).toBeNull();
    expect(result.savedStep).toBe(state.step);
    expect(hashState(result.state)).toBe(hashState(state));
    expect(result.state.config.seed).toBe(7);
  });

  it('主存档坏了：换成最新的备份，提示里带备份的保存时间，坏档留着不删', async () => {
    const store = new MemoryStore();
    const first = playedState();
    await saveGame(store, first, WALL);
    advance(first, 600);
    await saveGame(store, first, WALL + 60_000); // 第二次保存：第一份挪成备份一
    const mainKey = slotKey('main');
    const good = await readJson(store, 'main');
    await store.set(mainKey, good.replace('"money"', '"money":NaN,"x"'));

    const result = await boot(store, WALL + 120_000, { seed: 1 });
    expect(result.status).toBe('restored');
    expect(result.notice).toEqual({ kind: 'restored', savedAt: WALL });
    expect(result.savedStep).toBe(1200);
    expect(result.state.campaign).not.toBeNull();
    // 坏的主存档没有被删或覆盖，另存了一份副本
    expect(await store.get(mainKey)).not.toBeNull();
    expect((await store.keys(quarantinePrefix())).length).toBeGreaterThan(0);
  });

  it('四份存档全坏：开新游戏，给出提示，坏档不删', async () => {
    const store = new MemoryStore();
    for (const slot of SLOTS) await store.set(slotKey(slot), 'not a save');
    const result = await boot(store, WALL, { seed: 11 });
    expect(result.status).toBe('corrupt');
    expect(result.notice).toEqual({ kind: 'allBad' });
    expect(result.savedStep).toBeNull();
    expect(result.state.config.seed).toBe(11);
    expect(result.state.step).toBe(0);
    for (const slot of SLOTS) expect(await store.get(slotKey(slot))).toBe('not a save');
    expect((await store.keys(quarantinePrefix())).length).toBeGreaterThan(0);
  });

  it('把存档里的一个数值改成 NaN：回退到上一份备份', async () => {
    const store = new MemoryStore();
    const state = playedState();
    await saveGame(store, state, WALL);
    advance(state, 300);
    await saveGame(store, state, WALL + 1);
    const mainKey = slotKey('main');
    const text = await readJson(store, 'main');
    const broken = text.replace(/"money":[-\d.e]+/, '"money":NaN');
    expect(broken).not.toBe(text);
    await store.set(mainKey, broken);
    const result = await boot(store, WALL + 5, { seed: 1 });
    expect(result.status).toBe('restored');
    expect(result.savedStep).toBe(1200);
    expect(result.notice?.kind).toBe('restored');
  });

  it('存储用不了：开新游戏，不报错也不提示，之后保存失败时再提示', async () => {
    // 浏览器禁用了本地存储：读也会抛错
    const denied = (): never => {
      throw new Error('SecurityError: access is denied');
    };
    const store = new LocalStorageStore({ length: 0, key: () => null, getItem: denied, setItem: denied, removeItem: denied });
    const result = await boot(store, WALL, { seed: 3 });
    expect(result.status).toBe('unavailable');
    expect(result.notice).toBeNull();
    expect(result.savedStep).toBeNull();
    expect(result.state.step).toBe(0);
  });

  it('存档里是别的模式的状态：当作读不出来，开新游戏并提示', async () => {
    const store = new MemoryStore();
    const sandbox = playedState();
    sandbox.campaign = null;
    sandbox.config = { ...sandbox.config, mode: 'sandbox' };
    expect((await saveGame(store, sandbox, WALL)).ok).toBe(true);
    const result = await boot(store, WALL, { seed: 2 });
    expect(result.state.campaign).not.toBeNull();
    expect(result.notice).toEqual({ kind: 'allBad' });
  });

  it('调试开局用单独的存档位置，不读也不写正常的存档', async () => {
    const store = new MemoryStore();
    await saveGame(store, playedState(), WALL);
    const debug = await boot(store, WALL, { seed: 4, save: { namespace: DEBUG_NAMESPACE } });
    expect(debug.status).toBe('empty');
    await saveGame(store, newCampaign(4), WALL, { namespace: DEBUG_NAMESPACE });
    expect((await loadGame(store, WALL)).state?.config.seed).toBe(7);
    expect((await loadGame(store, WALL, { namespace: DEBUG_NAMESPACE })).state?.config.seed).toBe(4);
  });
});

/** 一局里写出的全部效果行。 */
function allLines(state: SimState): EffectLine[] {
  return campaignOf(state).days.flatMap((d) => d.effects);
}

/**
 * 买了双层货箱和起降口升级的一局，各有一条效果跟踪：购买在第 0 天午高峰的小结之后，经过会话层，副本在跟踪里记了数，
 * 一直走到第 2 天开头，第 1 天的日结已经写过效果行。
 */
function boughtState(seed = 7): SimState {
  const state = unlockAll(runningState(seed));
  campaignOf(state).money = 50_000;
  const play = createPlay(state);
  for (let i = 0; i < 2000; i++) play.step();
  expect(play.command({ type: 'buyDoubleBox' }).ok).toBe(true);
  expect(play.command({ type: 'upgradeGate', station: 0 }).ok).toBe(true);
  while (state.step < 2 * DAY_STEPS + 100) play.step();
  return state;
}

describe('打开页面时读到效果跟踪', () => {
  const SENTENCE = '重新打开页面后，日结不再对照之前购买的改装。';

  it('提示是词表里的一句完整的话', () => {
    expect(STR.system.effectsDropped).toBe(SENTENCE);
  });

  it('存档里有效果跟踪：读档时全部删掉，状态的其余部分和存的时候相同，提示里有这句话', async () => {
    const store = new MemoryStore();
    const state = boughtState();
    expect(campaignOf(state).effectWatches.map((w) => w.kind)).toEqual(['doubleBox', 'gate']);
    expect(allLines(state).length).toBeGreaterThan(0);
    expect((await saveGame(store, state, WALL)).ok).toBe(true);
    const result = await boot(store, WALL, { seed: 999 });
    expect(result.status).toBe('ok');
    expect(result.effectsDropped).toBe(2);
    expect(campaignOf(result.state).effectWatches).toEqual([]);
    expect(bootNotes(result)).toEqual([SENTENCE]);
    // 只少了这些跟踪：同一局清掉跟踪之后与读到的状态逐位相同，日结记录里已经写出的效果行都在
    const expected = structuredClone(state);
    campaignOf(expected).effectWatches = [];
    expect(hashState(result.state)).toBe(hashState(expected));
    expect(allLines(result.state)).toEqual(allLines(state));
    // 存档里的原件没有动：要等保存才写回去
    expect(campaignOf((await loadGame(store, WALL)).state!).effectWatches).toHaveLength(2);
  });

  it('存档里没有效果跟踪：什么也不删，状态和存的时候完全相同，提示里没有这句话', async () => {
    const store = new MemoryStore();
    const state = playedState();
    expect(campaignOf(state).effectWatches).toEqual([]);
    expect((await saveGame(store, state, WALL)).ok).toBe(true);
    const result = await boot(store, WALL, { seed: 999 });
    expect(result.status).toBe('ok');
    expect(result.effectsDropped).toBe(0);
    expect(hashState(result.state)).toBe(hashState(state));
    expect(bootNotes(result)).toEqual([]);
  });

  it('新开局、四份存档全坏、调试开局的空存档位置：没有跟踪可删，提示里没有这句话', async () => {
    const fresh = await boot(new MemoryStore(), WALL, { seed: 5 });
    expect(fresh.status).toBe('empty');
    expect(fresh.effectsDropped).toBe(0);
    expect(bootNotes(fresh)).toEqual([]);

    const bad = new MemoryStore();
    for (const slot of SLOTS) await bad.set(slotKey(slot), 'not a save');
    const corrupt = await boot(bad, WALL, { seed: 11 });
    expect(corrupt.status).toBe('corrupt');
    expect(corrupt.effectsDropped).toBe(0);
    expect(bootNotes(corrupt)).toEqual([STR.system.saveAllBad]);

    // 调试开局用单独的存档位置，正常的存档位置里有跟踪也不去读，不去动
    const normal = new MemoryStore();
    await saveGame(normal, boughtState(), WALL);
    const debug = await boot(normal, WALL, { seed: 4, save: { namespace: DEBUG_NAMESPACE } });
    expect(debug.status).toBe('empty');
    expect(debug.effectsDropped).toBe(0);
    expect(bootNotes(debug)).toEqual([]);
    expect(campaignOf((await loadGame(normal, WALL)).state!).effectWatches).toHaveLength(2);
  });

  it('调试开局的存档位置里有跟踪：照常读档，删掉，提示里有这句话', async () => {
    const store = new MemoryStore();
    expect((await saveGame(store, boughtState(), WALL, { namespace: DEBUG_NAMESPACE })).ok).toBe(true);
    const result = await boot(store, WALL, { seed: 4, save: { namespace: DEBUG_NAMESPACE } });
    expect(result.status).toBe('ok');
    expect(result.effectsDropped).toBe(2);
    expect(campaignOf(result.state).effectWatches).toEqual([]);
    expect(bootNotes(result)).toEqual([SENTENCE]);
  });

  it('读到的是备份：备份里的效果跟踪也删，提示里先是读到备份，再是这句话', async () => {
    const store = new MemoryStore();
    const first = boughtState();
    await saveGame(store, first, WALL);
    await saveGame(store, first, WALL + 60_000); // 第二次保存：第一份挪成备份一
    const good = await readJson(store, 'main');
    await store.set(slotKey('main'), good.replace('"money"', '"money":NaN,"x"'));
    const result = await boot(store, WALL, { seed: 1 }); // 离开的时间从备份的保存时间算起，这里是 0 秒
    expect(result.status).toBe('restored');
    expect(result.effectsDropped).toBe(2);
    expect(campaignOf(result.state).effectWatches).toEqual([]);
    expect(bootNotes(result)).toEqual([fmt(STR.system.saveCorrupt, { savedAt: formatSavedAt(WALL) }), SENTENCE]);
  });

  it('导入存档：导出码读成的状态里跟踪还在，存进存档、页面重新载入之后，读档时删掉，提示里有这句话', async () => {
    const theirs = boughtState();
    const code = await encodeSaveCode(theirs, WALL - 86_400_000); // 一天前导出的
    if (!code.ok) throw new Error('export failed');
    const imported = await readImport(code.code);
    if (!imported.ok) throw new Error('import failed');
    expect(campaignOf(imported.state).effectWatches).toHaveLength(2); // 导入只读不改，状态原样读出
    expect(hashState(imported.state)).toBe(hashState(theirs));
    const store = new MemoryStore();
    const now = WALL + 5000;
    expect((await saveGame(store, imported.state, now)).ok).toBe(true);
    // 页面重新载入：和打开页面读档走同一条路，保存时间取导入的这一刻，离开 0 秒
    const result = await boot(store, now, { seed: 1 });
    expect(result.status).toBe('ok');
    expect(result.effectsDropped).toBe(2);
    expect(campaignOf(result.state).effectWatches).toEqual([]);
    expect(bootNotes(result)).toEqual([SENTENCE]);
  });

  it('读档之后接着玩：这些改装不再写效果行，读档之前写出的行留着；读档之后再买的，照常有副本，照常写', async () => {
    const state = boughtState();
    const before = allLines(state);
    expect(before.length).toBeGreaterThan(0);
    const store = new MemoryStore();
    expect((await saveGame(store, state, WALL)).ok).toBe(true);

    const next = (await boot(store, WALL, { seed: 1 })).state;
    const resumed = createPlay(next);
    while (next.step < 8 * DAY_STEPS) resumed.step();
    expect(allLines(next)).toEqual(before); // 读档之后一行也没有多
    expect(campaignOf(next).effectWatches).toEqual([]);

    const again = (await boot(store, WALL, { seed: 1 })).state;
    const play = createPlay(again);
    expect(play.command({ type: 'upgradeGate', station: 0 }).ok).toBe(true); // 起降口 3 级
    const watch = campaignOf(again).effectWatches[0]!;
    expect(campaignOf(again).effectWatches).toHaveLength(1);
    expect(play.twinWatches()).toEqual([watch]);
    while (again.step < 8 * DAY_STEPS) play.step();
    const added = allLines(again).slice(before.length);
    expect(allLines(again).slice(0, before.length)).toEqual(before);
    expect(added.length).toBeGreaterThan(0);
    expect(added.every((line) => line.kind === 'gate' && line.station === 0 && line.level === 3)).toBe(true);
  });
});

describe('打开页面时的提示：bootNotes', () => {
  /** 读到备份、有离开期间的进账、删掉了效果跟踪，三句话都有的一次读档。 */
  function everything(): BootResult {
    return {
      state: newCampaign(1),
      savedStep: 0,
      notice: { kind: 'restored', savedAt: new Date(2026, 10, 12, 21, 30).getTime() },
      status: 'restored',
      contentChanged: false,
      away: { step: 7200, seconds: 600, amount: 12 },
      effectsDropped: 2,
    };
  }

  it('三句话都有时，按读到备份、离线收益、效果跟踪的顺序，每一句是完整的一句', () => {
    expect(bootNotes(everything())).toEqual([
      '存档已损坏，已恢复为 2026-11-12 21:30 的备份。',
      '获得离线收益 ¥12。',
      '重新打开页面后，日结不再对照之前购买的改装。',
    ]);
  });

  it('各句话互不依赖：缺哪一句就没有哪一句，别的照旧', () => {
    expect(bootNotes({ ...everything(), effectsDropped: 0 })).toHaveLength(2);
    expect(bootNotes({ ...everything(), away: null })).toEqual([expect.stringContaining('备份'), STR.system.effectsDropped]);
    expect(bootNotes({ ...everything(), notice: null })).toEqual(['获得离线收益 ¥12。', STR.system.effectsDropped]);
    expect(bootNotes({ ...everything(), notice: { kind: 'allBad' }, away: null, effectsDropped: 0 })).toEqual([STR.system.saveAllBad]);
    expect(bootNotes({ ...everything(), notice: null, away: null, effectsDropped: 0 })).toEqual([]);
    expect(bootNotes({ ...everything(), notice: null, away: null })).toEqual([STR.system.effectsDropped]);
  });
});

describe('提示里的时间', () => {
  it('备份的保存时间写成本地时间 年-月-日 时:分，补零', () => {
    expect(formatSavedAt(new Date(2026, 10, 12, 21, 30).getTime())).toBe('2026-11-12 21:30');
    expect(formatSavedAt(new Date(2027, 0, 5, 7, 4).getTime())).toBe('2027-01-05 07:04');
  });

  it('填进词表的「存档已损坏，已恢复为 {时间} 的备份。」', () => {
    const text = fmt(STR.system.saveCorrupt, { savedAt: formatSavedAt(new Date(2026, 10, 12, 21, 30).getTime()) });
    expect(text).toBe(fmt(STR.system.saveCorrupt, { savedAt: '2026-11-12 21:30' }));
  });
});

describe('同一个浏览器开两个页面：运行权', () => {
  /** 一个假的锁管理器：同一个名字只有一个持有者，持有者的回调返回的承诺不结束就一直持有。 */
  function fakeLocks(): LockManagerLike & { held: Set<string>; requests: string[] } {
    const held = new Set<string>();
    const requests: string[] = [];
    return {
      held,
      requests,
      request(name, options, callback) {
        requests.push(name);
        expect(options).toEqual({ ifAvailable: true });
        if (held.has(name)) return Promise.resolve(callback(null));
        held.add(name);
        return Promise.resolve(callback({}));
      },
    };
  }

  it('第一个页面拿到，第二个页面没拿到', async () => {
    const locks = fakeLocks();
    expect(await acquireRunLock(locks)).toBe('granted');
    expect(await acquireRunLock(locks)).toBe('taken');
    expect(locks.requests).toEqual([RUN_LOCK_NAME, RUN_LOCK_NAME]);
  });

  it('拿到之后一直持有，不会因为回调结束而放掉', async () => {
    const locks = fakeLocks();
    expect(await acquireRunLock(locks)).toBe('granted');
    expect(locks.held.has(RUN_LOCK_NAME)).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    expect(await acquireRunLock(locks)).toBe('taken');
  });

  it('桌面版换窗口：旧页面的锁过一会儿才放出来，新页面等到它，不停在提示上', async () => {
    const locks = fakeLocks();
    expect(await acquireRunLock(locks)).toBe('granted');
    let waited = 0;
    const lock = await acquireRunLock(locks, async (ms) => {
      waited += ms;
      if (waited >= 1500) locks.held.delete(RUN_LOCK_NAME);
    });
    expect(lock).toBe('granted');
    // 放出来以后马上拿到，不多等，也一直持有
    expect(waited).toBe(1500);
    expect(locks.held.has(RUN_LOCK_NAME)).toBe(true);
  });

  it('锁没有被拿着时不等', async () => {
    let waited = 0;
    expect(await acquireRunLock(fakeLocks(), async (ms) => void (waited += ms))).toBe('granted');
    expect(await acquireRunLock(undefined, async (ms) => void (waited += ms))).toBe('unsupported');
    expect(waited).toBe(0);
  });

  it('等满了时间还是拿不到：按另有页面在运行处理，不一直等下去', async () => {
    const locks = fakeLocks();
    expect(await acquireRunLock(locks)).toBe('granted');
    let waited = 0;
    expect(await acquireRunLock(locks, async (ms) => void (waited += ms))).toBe('taken');
    expect(waited).toBe(RUN_LOCK_WAIT_MS);
  });

  it('浏览器没有 Web Locks：没有办法限制，按不支持处理，页面照常运行', async () => {
    expect(await acquireRunLock(undefined)).toBe('unsupported');
  });

  it('申请时出错：按不支持处理，不让页面卡住', async () => {
    const throwing: LockManagerLike = {
      request() {
        throw new Error('SecurityError');
      },
    };
    const rejecting: LockManagerLike = { request: () => Promise.reject(new Error('NotSupportedError')) };
    expect(await acquireRunLock(throwing)).toBe('unsupported');
    expect(await acquireRunLock(rejecting)).toBe('unsupported');
  });

  it('提示文字取自词表', () => {
    expect(STR.system.otherPage).toBe('游戏已在其他页面打开。');
  });
});

/** 解锁、开通、星级、连续未达到的次数、已读便签、补飞机和画面状态这几个调试参数没给时的样子。 */
const NO_EXTRA = { unlock: [], open: [], stars: [], misses: [], readTips: false, drones: 0, look: null };

describe('调试参数', () => {
  it('不给参数：不是调试开局，没有错误', () => {
    expect(parseGameParams('')).toEqual({ seed: null, ff: 0, money: null, pause: false, ...NO_EXTRA, debug: false, errors: [] });
  });

  it('seed、ff、money、pause 都能读出来，给了前三个中的任何一个就是调试开局', () => {
    const p = parseGameParams('?seed=42&ff=100&money=500&pause=1');
    expect(p).toEqual({ seed: 42, ff: 100, money: 500, pause: true, ...NO_EXTRA, debug: true, errors: [] });
    expect(parseGameParams('?pause=1').debug).toBe(false);
    expect(parseGameParams('?ff=30').debug).toBe(true);
    expect(parseGameParams('?money=0')).toMatchObject({ money: 0, debug: true });
  });

  it('写错的参数按没给处理，并记下错误', () => {
    const p = parseGameParams('?seed=1.5&ff=abc&money=-3&x=1');
    expect(p).toMatchObject({ seed: null, ff: 0, money: null, debug: false });
    expect(p.errors).toHaveLength(4);
  });

  it('unlock 参数：all 是全部开放项（午晚两套策略除外），也可以逐个写名字；写错的名字整个参数不生效', () => {
    const all = parseGameParams('?unlock=all');
    expect(all.unlock).toContain('priceTags');
    expect(all.unlock).toContain('showCampus');
    expect(all.unlock).not.toContain('ruleSets');
    expect(all.debug).toBe(true);
    expect(parseGameParams('?unlock=priceTags,doubleBox').unlock).toEqual(['priceTags', 'doubleBox']);
    const bad = parseGameParams('?unlock=priceTags,nope');
    expect(bad.unlock).toEqual([]);
    expect(bad.errors).toHaveLength(1);
    expect(parseGameParams('?unlock=ruleSets').errors).toHaveLength(1);
  });

  it('open、stars、misses 是逗号隔开的整数，stars 在 1 到 5 之间，open 是片区编号', () => {
    const p = parseGameParams('?open=1,2&stars=3,2,1&misses=1,0,0&readtips=1');
    expect(p).toMatchObject({ open: [1, 2], stars: [3, 2, 1], misses: [1, 0, 0], readTips: true, debug: true, errors: [] });
    expect(parseGameParams('?stars=0').errors).toHaveLength(1);
    expect(parseGameParams('?stars=6').stars).toEqual([]);
    expect(parseGameParams('?open=3').open).toEqual([]);
    expect(parseGameParams('?open=1,,2').errors).toHaveLength(1);
    expect(parseGameParams('?misses=x').misses).toEqual([]);
  });

  it('只给 readtips 也是调试开局；readtips 不是 1 时不生效', () => {
    expect(parseGameParams('?readtips=1').debug).toBe(true);
    expect(parseGameParams('?readtips=0').debug).toBe(false);
  });

  it('applyDebug：先开通片区，再改星级，再打开开放项，再改日结次数，标已读，最后改余额', () => {
    const state = newCampaign(42);
    applyDebug(state, parseGameParams('?ff=100&open=1&stars=3,2&unlock=selectColumn,priceTags&misses=1&readtips=1&money=250'));
    const campaign = state.campaign!;
    expect(campaign.districts.map((d) => [d.open, d.star])).toEqual([[true, 3], [true, 2], [false, 1]]);
    expect(campaign.unlocks.selectColumn).toBeGreaterThanOrEqual(0);
    expect(campaign.unlocks.priceTags).toBeGreaterThanOrEqual(0);
    expect(campaign.unlocks.ruleSets).toBeGreaterThanOrEqual(0); // 开通写字楼区时分成午晚两套
    expect(campaign.ruleSets).not.toBeNull();
    expect(campaign.rating[0]!.misses).toBe(1);
    expect(campaign.tips.length).toBeGreaterThan(0);
    expect(campaign.tips.every((t) => t.read)).toBe(true);
    expect(campaign.money).toBe(250);
    // 开通之后写字楼区开张星级够的店
    expect(campaign.shopOpen.some((open, i) => open && state.world.merchants[i]!.district === 1)).toBe(true);
  });

  it('没带调试参数时 applyDebug 什么也不改', () => {
    const state = newCampaign(42);
    const before = hashState(state);
    applyDebug(state, parseGameParams(''));
    expect(hashState(state)).toBe(before);
  });

  it('快进到指定的秒，替玩家点完开局的五张订单，自动派单随后打开', () => {
    const state = newCampaign(42);
    fastForward(state, 100);
    expect(state.step).toBe(1000);
    const campaign = state.campaign!;
    expect(campaign.opening.orders).toHaveLength(5);
    expect(campaign.opening.done).toBe(true);
    expect(state.orders.slice(0, 5).every((o) => o.manualAt >= 0)).toBe(true);
    expect(state.orders.length).toBeGreaterThan(5); // 随机订单开始产生
  });

  it('第一张订单的编号不是 0 时，开局的五张订单也按编号找到并点击', () => {
    const state = newCampaign(42);
    state.orderBase = 7;
    fastForward(state, 100);
    const campaign = state.campaign!;
    expect(campaign.opening.orders).toEqual([7, 8, 9, 10, 11]);
    expect(campaign.opening.done).toBe(true);
    expect(state.orders.slice(0, 5).every((o) => o.manualAt >= 0)).toBe(true);
  });

  it('快进是确定的：同一个种子，同样的参数，状态的哈希相同', () => {
    const a = newCampaign(42);
    const b = newCampaign(42);
    fastForward(a, 150);
    fastForward(b, 150);
    expect(hashState(a)).toBe(hashState(b));
  });

  it('已经走过的步不再快进，也不会倒退', () => {
    const state = newCampaign(42);
    fastForward(state, 30);
    const step = state.step;
    fastForward(state, 10);
    expect(state.step).toBe(step);
  });

  it('applyDebug：先快进，再改余额', () => {
    const state = newCampaign(42);
    applyDebug(state, parseGameParams('?ff=60&money=777'));
    expect(state.step).toBe(600);
    expect(state.campaign?.money).toBe(777);
  });

  it('调试开局的存档位置和正常的不同', () => {
    expect(DEBUG_NAMESPACE).not.toBe('sky-delivery.');
    expect(DAY_STEPS).toBe(3600);
  });
});

describe('调试用：让飞机回到站点上空等降落', () => {
  it('把站上停着的飞机改成排队等降落，起降口的队列里有它们，占用数少了对应的数', () => {
    const state = newCampaign(42);
    advance(state, 100);
    const station = state.stations[0]!;
    const occupied = station.occupied;
    expect(forceHolding(state, 2)).toBe(2);
    expect(state.drones.filter((d) => d.state === DroneState.LandQueue)).toHaveLength(2);
    expect(station.queue).toHaveLength(2);
    expect(station.occupied).toBe(occupied - 2);
    for (const d of state.drones) {
      expect(d.returning).toBe(true);
      expect(d.target).toBe(0);
      expect(d.queuedAt).toBeLessThan(state.step);
    }
  });

  it('停着的飞机不够时只改能改的，返回实际的架数；没有站时返回 0', () => {
    const state = newCampaign(42);
    expect(forceHolding(state, 9)).toBe(2);
    expect(forceHolding(state, 1)).toBe(0); // 已经没有停着的了
    const other = newCampaign(1);
    other.stations[0]!.removed = true;
    expect(forceHolding(other, 2)).toBe(0);
  });

  it('改过的状态是自洽的：能存档读档，接着走会一架一架降落回停机位，占用数回到原来的数', async () => {
    const state = newCampaign(42);
    advance(state, 100);
    forceHolding(state, 2);
    const store = new MemoryStore();
    expect((await saveGame(store, state, WALL)).ok).toBe(true);
    const loaded = await boot(store, WALL, { seed: 1 });
    expect(loaded.status).toBe('ok');
    expect(hashState(loaded.state)).toBe(hashState(state));
    advance(state, 200);
    expect(state.drones.every((d) => d.state === DroneState.Dock)).toBe(true);
    expect(state.stations[0]!.occupied).toBe(2);
    expect(state.stations[0]!.queue).toHaveLength(0);
  });
});
