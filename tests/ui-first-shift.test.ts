// 老街首班接进界面：开放条件（原城任一经营档第一次日结之后，换经营档和刷新之后仍在），首个日结小票上的入口只给一次，
// 地图册里的卡单独放在六关前面，成绩按现有方式记录，调度台只列先到先送和时限优先，开班后值班纸条和结算纸条上写现在的调度策略。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FIRST_SHIFT_CHALLENGE, challengeDeliveryHotspots, createFirstShiftChallenge } from '../src/app/index.ts';
import type { FirstShiftChallenge } from '../src/app/index.ts';
import { STR, fmt, ruleCard, ruleName } from '../src/content/strings.zh.ts';
import { DEFAULT_NAMESPACE, MemoryStore, citySlotOptions, saveGame, startCareer } from '../src/save/index.ts';
import { computeBoard, ruleCommand } from '../src/ui/board.ts';
import { newCampaign } from '../src/ui/boot.ts';
import {
  FIRST_SHIFT_BOARD, FIRST_SHIFT_CLOSED, FIRST_SHIFT_ID, atDayEnd, challengeIds, challengeMapCards, challengeUnlocked, challengeUrl, firstShiftCardLine, firstShiftMapCard, hasDayEnd,
  readChallengeRecords, readFirstShiftAccess, resolveFirstShiftAccess, saveChallengeRecord, shiftUnlocked, stageEntries, writeFirstShiftAccess,
} from '../src/ui/challenge-mode.ts';
import type { ChallengeRecord, ChallengeRecords, FirstShiftAccess } from '../src/ui/challenge-mode.ts';
import { careerUrl } from '../src/ui/cities.ts';
import { fastForward } from '../src/ui/debug-params.ts';
import { showsTitle } from '../src/ui/title.ts';
import { DEFAULT_VIEW, computeUiData } from '../src/ui/view-model.ts';
import { campaignOf } from './campaign-helpers.ts';
import { WALL } from './save-helpers.ts';

const ACCESS_KEY = `${DEFAULT_NAMESPACE}challenge.first-shift.access`;
const RECORD_KEY = `${DEFAULT_NAMESPACE}challenge.first-shift.v${FIRST_SHIFT_CHALLENGE.version}`;

/** 走完第一天、已经有一条日结记录的原城经营档。 */
function dayEnded(seed = 7, city: 'original' | 'waterTown' = 'original') {
  const state = newCampaign(seed, city);
  fastForward(state, 361);
  return state;
}

describe('老街首班的开放条件', () => {
  it('原城的经营档有了日结才算，新开局和水乡的经营档都不算', () => {
    expect(hasDayEnd(newCampaign(7))).toBe(false);
    expect(hasDayEnd(dayEnded())).toBe(true);
    const water = dayEnded(7, 'waterTown');
    expect(campaignOf(water).days.length).toBeGreaterThan(0);
    expect(hasDayEnd(water)).toBe(false);
  });

  it('第一次日结之前不开放，之后开放，并且写进存储：重新读取、换成没日结过的新经营档之后仍然开放', async () => {
    const store = new MemoryStore();
    const fresh = newCampaign(11);
    await saveGame(store, fresh, WALL, citySlotOptions('original'));
    expect(await resolveFirstShiftAccess(store)).toEqual(FIRST_SHIFT_CLOSED);
    expect(await store.get(ACCESS_KEY)).toBeNull();

    // 玩家玩完第一天，存档里有了日结
    const played = dayEnded(11);
    await saveGame(store, played, WALL + 1, citySlotOptions('original'));
    expect(await resolveFirstShiftAccess(store)).toEqual({ open: true, offered: false });
    expect(JSON.parse((await store.get(ACCESS_KEY))!)).toEqual({ open: true, offered: false });

    // 刷新页面：存储里已经记着开放
    expect(await readFirstShiftAccess(store)).toEqual({ open: true, offered: false });
    // 原来的经营档换成没有日结的新局，开放状态不收回
    await saveGame(store, newCampaign(12), WALL + 2, citySlotOptions('original'));
    expect(await resolveFirstShiftAccess(store)).toEqual({ open: true, offered: false });
  });

  it('另一个经营档日结过也开放，换到空的或没日结的经营档仍然开放', async () => {
    const store = new MemoryStore();
    await saveGame(store, newCampaign(21), WALL, citySlotOptions('original'));
    expect((await resolveFirstShiftAccess(store)).open).toBe(false);
    await startCareer(store, 'original', 2, dayEnded(22), { savedAt: WALL, expectedToken: null });
    expect(await store.get(ACCESS_KEY)).toBeNull();
    expect(await resolveFirstShiftAccess(store)).toEqual({ open: true, offered: false });
  });

  it('水乡经营档的日结不开放老街首班', async () => {
    const store = new MemoryStore();
    await saveGame(store, dayEnded(31, 'waterTown'), WALL, citySlotOptions('waterTown'));
    expect(await resolveFirstShiftAccess(store)).toEqual(FIRST_SHIFT_CLOSED);
  });

  it('存储里的记录读不出来时当作没开放，再按经营档重新判断', async () => {
    const store = new MemoryStore({ [ACCESS_KEY]: '{' });
    expect(await readFirstShiftAccess(store)).toEqual(FIRST_SHIFT_CLOSED);
    expect(await resolveFirstShiftAccess(store)).toEqual(FIRST_SHIFT_CLOSED);
    await saveGame(store, dayEnded(41), WALL, citySlotOptions('original'));
    expect((await resolveFirstShiftAccess(store)).open).toBe(true);
    await store.set(ACCESS_KEY, '5');
    expect(await readFirstShiftAccess(store)).toEqual(FIRST_SHIFT_CLOSED);
  });

  it('调试用的存储空间互不相通', async () => {
    const store = new MemoryStore();
    await writeFirstShiftAccess(store, { open: true, offered: true }, 'debug.');
    expect(await readFirstShiftAccess(store, 'debug.')).toEqual({ open: true, offered: true });
    expect(await readFirstShiftAccess(store)).toEqual(FIRST_SHIFT_CLOSED);
  });
});

describe('首个日结小票上的入口', () => {
  it('经营档的第一个日结：开放，并给一次入口，同时记下已经给过', () => {
    const state = dayEnded();
    expect(campaignOf(state).days).toHaveLength(1);
    expect(atDayEnd(FIRST_SHIFT_CLOSED, state)).toEqual({ access: { open: true, offered: true }, offer: true });
  });

  it('给过之后，别的经营档的第一个日结不再给，不点也不再提示', () => {
    const offered: FirstShiftAccess = { open: true, offered: true };
    expect(atDayEnd(offered, dayEnded(8))).toEqual({ access: offered, offer: false });
  });

  it('没有日结时什么都不变，水乡的日结也不变', () => {
    expect(atDayEnd(FIRST_SHIFT_CLOSED, newCampaign(9))).toEqual({ access: FIRST_SHIFT_CLOSED, offer: false });
    expect(atDayEnd(FIRST_SHIFT_CLOSED, dayEnded(9, 'waterTown'))).toEqual({ access: FIRST_SHIFT_CLOSED, offer: false });
  });

  it('不是第一个日结的小票不给入口，但老街首班照样开放', () => {
    const state = dayEnded();
    fastForward(state, 721);
    expect(campaignOf(state).days.length).toBeGreaterThan(1);
    expect(atDayEnd(FIRST_SHIFT_CLOSED, state)).toEqual({ access: { open: true, offered: false }, offer: false });
  });

  it('按钮和地图册的文字照词表', () => {
    expect(STR.challenge.firstShiftEntry).toBe('试试老街首班');
    expect(STR.challenge.firstShiftLocked).toBe('原城第一次日结后开放');
  });
});

describe('老街首班的网址', () => {
  const base = 'https://example.test/game/index.html?v=123';

  it('进入时带经营档，挑战页面不显示标题画面，返回经营时回到出发时的经营档，那个网址靠一次性标记跳过标题画面', () => {
    for (const slot of [1, 2] as const) {
      const entered = challengeUrl(base, FIRST_SHIFT_ID, 'original', slot);
      expect(entered.searchParams.get('challenge')).toBe('first-shift');
      expect(entered.searchParams.get('career')).toBe(String(slot));
      expect(showsTitle(entered.search)).toBe(false);
      const back = challengeUrl(entered.href, null);
      expect(back.href).toBe(careerUrl(base, 'original', slot).href);
      // 返回经营的网址只带 career，没有标记时按 F5 就是标题画面。游戏自己跳回来时带标记，新页面不显示
      expect(showsTitle(back.search)).toBe(true);
      expect(showsTitle(back.search, true)).toBe(false);
    }
  });
});

describe('地图册里的老街首班', () => {
  const records = (rest: ChallengeRecords = {}): ChallengeRecords => rest;
  const done: ChallengeRecord = { stretch: false, rates: [80, 80], onTime: 10 };

  it('卡单独放在六关前面，前五关还是原来的五张、原来的顺序，东站两班车排在最后', () => {
    expect(challengeMapCards.map(({ id }) => id)).toEqual(['double-peak', 'water-market', 'rain-shift', 'meal-rush', 'plaza-relay', 'east-trains']);
    expect(challengeIds).toEqual(challengeMapCards.map(({ id }) => id));
    const { firstShift, sequence } = stageEntries(records(), false, false);
    expect([firstShift, ...sequence].map(({ card }) => card.id)).toEqual(['first-shift', ...challengeIds]);
    expect(sequence.map(({ part }) => part)).toEqual([
      'menu-challenge', 'menu-challenge-water-market', 'menu-challenge-rain-shift', 'menu-challenge-meal-rush', 'menu-challenge-plaza-relay', 'menu-challenge-east-trains',
    ]);
    expect(firstShift.part).toBe('menu-challenge-first-shift');
  });

  it('卡的预览对准老街：原城，片区 0，站点是开局自带的那一座，收货热点取自这一关的固定订单', () => {
    expect(firstShiftMapCard).toMatchObject({ id: 'first-shift', city: 'original', focusDistricts: [0], stationRoofs: [0] });
    expect(firstShiftMapCard.deliveryHotspots).toEqual(challengeDeliveryHotspots(FIRST_SHIFT_CHALLENGE));
    expect(firstShiftMapCard.deliveryHotspots).toHaveLength(12);
  });

  it('没开放时按钮写「原城第一次日结后开放」，开放之后可以进', () => {
    const closed = stageEntries(records(), false, false).firstShift;
    expect(closed).toMatchObject({ unlocked: false, lockedText: '原城第一次日结后开放' });
    expect(stageEntries(records(), true, false).firstShift.unlocked).toBe(true);
  });

  it('开放和六关的解锁互不影响：老街首班开放不解锁六关，六关的成绩不开放老街首班，老街首班的成绩也不算在六关的顺序里', () => {
    // 老街首班开放，原城还没完成：六关全锁着
    expect(stageEntries(records(), true, false).sequence.map(({ unlocked }) => unlocked)).toEqual([false, false, false, false, false, false]);
    // 原城完成了，但老街首班没开放（旧档没有日结的记录）：六关照常按顺序解锁
    const chain = records({ 'double-peak': done });
    expect(stageEntries(chain, false, true).sequence.map(({ unlocked }) => unlocked)).toEqual([true, true, false, false, false, false]);
    expect(stageEntries(chain, false, true).firstShift.unlocked).toBe(false);
    // 只有老街首班的成绩：六关里只有第一关开放
    const only = records({ 'first-shift': done });
    expect(challengeUnlocked(only, 'water-market')).toBe(false);
    expect(stageEntries(only, true, true).sequence.map(({ unlocked }) => unlocked)).toEqual([true, false, false, false, false, false]);
    expect(shiftUnlocked(only, false, 'first-shift')).toBe(false);
    expect(shiftUnlocked(only, true, 'first-shift')).toBe(true);
    expect(shiftUnlocked(chain, false, 'water-market')).toBe(true);
  });

  it('六关未完成原城时按钮写原来的话，老街首班不受影响', () => {
    const { firstShift, sequence } = stageEntries(records(), true, false);
    expect(sequence.every(({ lockedText }) => lockedText === STR.mapPicker.locked)).toBe(true);
    expect(firstShift.unlocked).toBe(true);
    expect(stageEntries(records(), true, true).sequence.slice(1).every(({ lockedText }) => lockedText === STR.challenge.locked)).toBe(true);
  });

  it('最佳成绩跟着自己的卡', () => {
    const best: ChallengeRecord = { stretch: true, rates: [100, 100], onTime: 12 };
    const { firstShift, sequence } = stageEntries(records({ 'first-shift': best }), true, true);
    expect(firstShift.record).toEqual(best);
    expect(sequence.every(({ record }) => record === undefined)).toBe(true);
  });
});

type Card = 'fifo' | 'deadline';

/** 开班前换一张卡、补一架飞机，然后值完一班。 */
function play(card: Card, drone: boolean): FirstShiftChallenge {
  const challenge = createFirstShiftChallenge();
  const run = (command: Parameters<FirstShiftChallenge['command']>[0]): void => {
    expect(challenge.command(command)).toMatchObject({ ok: true });
  };
  if (card !== 'fifo') run({ type: 'setRules', rules: { select: card } });
  if (drone) {
    run({ type: 'buyBay', station: 0 });
    run({ type: 'buyDrone', station: 0 });
  }
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  return challenge;
}

describe('老街首班的成绩', () => {
  it('没通关不记，通关按现有方式记最佳一班：先比进阶，再比准时单量，用定义里的版本号', async () => {
    const store = new MemoryStore();
    await saveChallengeRecord(store, play('fifo', false).view());
    expect(await store.get(RECORD_KEY)).toBeNull();

    await saveChallengeRecord(store, play('deadline', false).view());
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: false, rates: [83, 83], onTime: 10 });
    // 同样是通关而且准时单数不更多：不改
    await saveChallengeRecord(store, play('fifo', true).view());
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: false, rates: [83, 83], onTime: 10 });
    // 两样都用，两波全准时：进阶
    const best = play('deadline', true).view();
    expect(best).toMatchObject({ id: 'first-shift', passed: true, stretch: true });
    await saveChallengeRecord(store, best);
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: true, rates: [100, 100], onTime: 12 });
    // 进阶之后，普通通关不覆盖
    await saveChallengeRecord(store, play('deadline', false).view());
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: true, rates: [100, 100], onTime: 12 });

    expect(await readChallengeRecords(store)).toEqual({ 'first-shift': { stretch: true, rates: [100, 100], onTime: 12 } });
  });

  it('成绩记在自己的键下，六关的解锁看不到它', async () => {
    const store = new MemoryStore();
    await saveChallengeRecord(store, play('deadline', true).view());
    const records = await readChallengeRecords(store);
    expect(Object.keys(records)).toEqual(['first-shift']);
    for (const id of challengeIds.slice(1)) expect(challengeUnlocked(records, id)).toBe(false);
  });

  it('题面版本变了，旧版本的成绩不当作新版的', async () => {
    const store = new MemoryStore({ [`${DEFAULT_NAMESPACE}challenge.first-shift.v${FIRST_SHIFT_CHALLENGE.version + 1}`]: JSON.stringify({ stretch: true, rates: [100, 100], onTime: 12 }) });
    expect(await readChallengeRecords(store)).toEqual({});
  });

  it('目标的键改名之后旧成绩照常读：成绩里只存进阶与否、两项准时率和准时单量，不存目标的键', async () => {
    // 改名之前写下的成绩，格式与现在相同，同一个键、同一个版本号
    const before = '{"stretch":true,"rates":[100,100],"onTime":12}';
    const store = new MemoryStore({ [RECORD_KEY]: before });
    expect(await readChallengeRecords(store)).toEqual({ 'first-shift': { stretch: true, rates: [100, 100], onTime: 12 } });
    expect(await store.get(RECORD_KEY)).toBe(before);
    // 现在写下的成绩也只有这三项
    const fresh = new MemoryStore();
    await saveChallengeRecord(fresh, play('deadline', true).view());
    const raw = (await fresh.get(RECORD_KEY))!;
    expect(Object.keys(JSON.parse(raw) as object).sort()).toEqual(['onTime', 'rates', 'stretch']);
    for (const { key } of FIRST_SHIFT_CHALLENGE.goals) expect(raw).not.toContain(key);
    // 读成绩只认这三项：成绩里多出按目标存的内容时也照常认出来，多出的内容不改变读到的成绩
    const extra = new MemoryStore({ [RECORD_KEY]: JSON.stringify({ stretch: false, rates: [83, 83], onTime: 10, goals: { first: 5, second: 5 } }) });
    expect(await readChallengeRecords(extra)).toEqual({ 'first-shift': { stretch: false, rates: [83, 83], onTime: 10 } });
  });
});

describe('老街首班的调度台', () => {
  it('只列「调度策略」一栏里的先到先送和时限优先，别的栏和卡都不显示', () => {
    const { state } = createFirstShiftChallenge();
    // 没限定时，界面会列出三栏和锁着的卡
    const full = computeBoard(state, null);
    expect(full?.columns.map(({ key }) => key)).toEqual(['select', 'pool', 'zone']);
    expect(full?.columns[0]?.cards.some(({ locked }) => locked)).toBe(true);

    const board = computeBoard(state, null, undefined, FIRST_SHIFT_BOARD);
    expect(board?.columns.map(({ key }) => key)).toEqual(['select']);
    expect(board?.columns[0]?.cards.map(({ key, name }) => [key, name])).toEqual([['fifo', '先到先送'], ['deadline', '时限优先']]);
    expect(board?.columns[0]?.cards.every(({ locked }) => !locked)).toBe(true);
    expect(board?.columns[0]?.cards.find(({ selected }) => selected)?.key).toBe('fifo');
    expect(board?.picked).toEqual(['先到先送']);
    expect(board?.picker).toEqual([]);
  });

  it('界面数据按关卡的限定算调度台，换卡的命令只带这一栏并被这一关接受', () => {
    const challenge = createFirstShiftChallenge();
    const data = computeUiData(challenge.state, { ...DEFAULT_VIEW, boardOffer: FIRST_SHIFT_BOARD });
    expect(data?.board?.columns).toHaveLength(1);
    expect(computeUiData(challenge.state, DEFAULT_VIEW)?.board?.columns).toHaveLength(3);
    const command = ruleCommand('select', 'deadline', data?.board?.shownPeak ?? null);
    expect(command).toEqual({ type: 'setRules', rules: { select: 'deadline' } });
    expect(challenge.commandAllowed(command)).toBe(true);
    expect(challenge.command(command)).toMatchObject({ ok: true });
    const after = computeBoard(challenge.state, null, undefined, FIRST_SHIFT_BOARD);
    expect(after?.picked).toEqual(['时限优先']);
    expect(after?.columns[0]?.cards.find(({ selected }) => selected)?.key).toBe('deadline');
  });

  it('开班后调度台的换卡命令不再被接受', () => {
    const challenge = createFirstShiftChallenge();
    challenge.start();
    expect(challenge.commandAllowed(ruleCommand('select', 'deadline', null))).toBe(false);
  });
});

describe('老街首班值班纸条和结算纸条上的调度策略', () => {
  const SP = '　';
  const UI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui');
  const code = (name: string): string => readFileSync(join(UI, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  it('词表里的文字：调度策略，全角空格，卡名', () => {
    expect(STR.challenge.dispatchCard).toBe(`调度策略${SP}{card}`);
    expect(STR.challenge.dispatchCard).toContain('\u3000');
    expect(fmt(STR.challenge.dispatchCard, { card: '先到先送' })).toBe(`调度策略${SP}先到先送`);
  });

  it('开班前默认是先到先送，卡名取自词表里取卡名的函数', () => {
    const { state } = createFirstShiftChallenge();
    expect(firstShiftCardLine(state)).toBe(`调度策略${SP}先到先送`);
    expect(firstShiftCardLine(state)).toBe(fmt(STR.challenge.dispatchCard, { card: ruleName('fifo') }));
    expect(ruleName('fifo')).toBe(ruleCard('fifo').name);
    expect(ruleName('deadline')).toBe('时限优先');
  });

  it('开班前换成时限优先：这一行跟着换，换回来也跟着换', () => {
    const challenge = createFirstShiftChallenge();
    expect(challenge.command({ type: 'setRules', rules: { select: 'deadline' } })).toMatchObject({ ok: true });
    expect(firstShiftCardLine(challenge.state)).toBe(`调度策略${SP}时限优先`);
    expect(challenge.command({ type: 'setRules', rules: { select: 'fifo' } })).toMatchObject({ ok: true });
    expect(firstShiftCardLine(challenge.state)).toBe(`调度策略${SP}先到先送`);
  });

  it('值班中和结算时仍是开班时选的那张卡：开班后不能换，这一行从开班写到结算', () => {
    for (const card of ['fifo', 'deadline'] as const) {
      const challenge = createFirstShiftChallenge();
      if (card !== 'fifo') expect(challenge.command({ type: 'setRules', rules: { select: card } })).toMatchObject({ ok: true });
      const expected = `调度策略${SP}${ruleName(card)}`;
      expect(firstShiftCardLine(challenge.state)).toBe(expected);
      challenge.start();
      expect(challenge.phase()).toBe('running');
      expect(firstShiftCardLine(challenge.state)).toBe(expected);
      expect(challenge.commandAllowed(ruleCommand('select', card === 'fifo' ? 'deadline' : 'fifo', null))).toBe(false);
      while (challenge.phase() === 'running') challenge.step();
      expect(challenge.phase()).toBe('complete');
      expect(firstShiftCardLine(challenge.state)).toBe(expected);
    }
  });

  it('选中的不是调度台里列出的卡时没有这一行', () => {
    const { state } = createFirstShiftChallenge();
    for (const id of ['roundtrip', 'prioOld', 'prioOffice', 'single', 'not-a-card']) {
      state.rules.select = id;
      expect(firstShiftCardLine(state), id).toBeNull();
    }
  });

  it('只有老街首班带这一行：game.ts 按关卡编号写进挑战面板的数据，别的关卡为 null', () => {
    expect(code('game.ts')).toMatch(/dispatchLine: view\.id === FIRST_SHIFT_ID \? firstShiftCardLine\(game\) : null,/);
  });

  it('值班纸条和结算纸条上有这一行，开班前的准备纸条上没有（那时调度台开着）', () => {
    const panel = code('challenge-panel.tsx');
    const at = (text: string): number => {
      const index = panel.indexOf(text);
      expect(index, text).toBeGreaterThanOrEqual(0);
      return index;
    };
    const slice = (from: string, until: string): string => panel.slice(at(from), at(until));
    const prep = slice('function ChallengePrep(', 'function ChallengeRunning(');
    const running = slice('function ChallengeRunning(', 'function retryAction(');
    const result = slice('function ChallengeResult(', 'export function ChallengePanel(');
    expect(prep).not.toContain('<DispatchCard');
    expect(running).toContain('<DispatchCard view={view} />');
    expect(result).toContain('<DispatchCard view={view} />');
    // 这一行是只读的文字，没有按钮和点击；没有数据时什么也不画
    const line = slice('function DispatchCard(', 'function RainTrigger(');
    expect(line).toContain('if (view.dispatchLine === null) return null;');
    expect(line).toContain('data-part="challenge-dispatch-card"');
    expect(line).not.toMatch(/onClick|<button/);
    expect(line).toContain('{view.dispatchLine}');
  });
});

describe('老街首班的文字', () => {
  const text = STR.challenge;

  it('题面、目标和重试建议照作者给的写法', () => {
    expect(text.stages['first-shift']).toEqual({
      title: '老街首班',
      area: '原城 · 老街',
      brief: '一座站、两架无人机，两波各 6 单。第一波送往街心，第二波送往老街边缘的楼。',
      help: '开班前可以换一张调度策略卡，也可以用预算加一个停机位、补一架无人机。换策略主要帮第一波，补机主要帮第二波。',
    });
    expect(text.goals['street-center']).toBe('第一波　街心');
    expect(text.goals['street-edge']).toBe('第二波　老街边缘');
    expect(text.retryHint.goals['street-center']).toBe('开班前试把调度策略换成「时限优先」。');
    expect(text.retryHint.goals['street-edge']).toBe('开班前用预算加一个停机位，再补一架无人机。');
  });

  it('进阶目标是 100，用现有的进阶说明', () => {
    expect(FIRST_SHIFT_CHALLENGE.stretchTarget).toBe(100);
    expect(createFirstShiftChallenge().view().stretchTarget).toBe(100);
  });

  it('每个目标都有目标名和重试建议', () => {
    for (const { key } of FIRST_SHIFT_CHALLENGE.goals) {
      expect(text.goals[key]).toBeTruthy();
      expect(text.retryHint.goals[key]).toBeTruthy();
    }
  });
});
