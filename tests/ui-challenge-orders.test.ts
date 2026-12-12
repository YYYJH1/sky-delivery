// 更换订单组和挑战码的界面：网址里的编号，输入挑战码（输错、版本不符、关卡没开放时的提示，不能绕过解锁），
// 换过订单的成绩单独记（不计入通关、进阶和首通奖励），开班纸条和结算纸条上的挑战码和按钮，地图册和班次记录里的成绩，以及 game.ts 的接法。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHALLENGES, FIRST_SHIFT_CHALLENGE, WATER_MARKET_CHALLENGE, createChallenge, createFirstShiftChallenge, createValleyNightChallenge, gradeDoublePeakTarget } from '../src/app/challenge.ts';
import { CODE_ALPHABET, encodeChallengeCode, encodeChallengeFields } from '../src/app/challenge-code.ts';
import { CHALLENGE_ORDER_NUMBERS } from '../src/app/challenge-order-numbers.ts';
import { STR, fmt } from '../src/content/strings.zh.ts';
import { DEFAULT_NAMESPACE, MemoryStore } from '../src/save/index.ts';
import {
  FIRST_SHIFT_ID, PLAZA_GROUND_ID, TWIN_FERRIES_ID, challengeIds, challengeUnlocked, challengeUrl, flagUnlocked, isFirstClear, ordersFromSearch,
  readChallengeRecords, readOrderSetRecords, recordedShiftIds, resolveChallengeCode, saveChallengeRecord, saveOrderSetRecord, shiftReachable, shiftUnlocked, stageEntries,
} from '../src/ui/challenge-mode.ts';
import type { ChallengeOrdersView, ChallengeRecord, ChallengeRecords, OrderSetRecord, ShiftId, ShiftView } from '../src/ui/challenge-mode.ts';
import { SHIFT_ORDER_ROWS, shiftRecordRows } from '../src/ui/shift-records.ts';

const SP = '　';
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui');
const code = (file: string): string => readFileSync(join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/** 挑战面板是 .tsx，测试用的 tsconfig 没有 jsx 设置，不能静态引用，这里用变量路径在运行时载入。 */
const PANEL_PATH = '../src/ui/challenge-panel.tsx';
const { ChallengePanel } = (await import(/* @vite-ignore */ PANEL_PATH)) as { ChallengePanel: (props: Record<string, unknown>) => unknown };

const done: ChallengeRecord = { stretch: false, rates: [80, 83], onTime: 10 };
const base = 'https://example.test/game/index.html?v=1';

// ---- 网址 ----

describe('网址里的订单编号', () => {
  it('换过订单的挑战网址带 orders 参数，编号 0 和没有编号都不写这个参数', () => {
    expect(challengeUrl(base, 'double-peak', 'original', undefined, 4821).searchParams.get('orders')).toBe('4821');
    expect(challengeUrl(base, 'double-peak', 'original', undefined, 4821).searchParams.get('challenge')).toBe('double-peak');
    expect(challengeUrl(base, 'double-peak', 'original', undefined, 0).searchParams.has('orders')).toBe(false);
    expect(challengeUrl(base, 'double-peak').searchParams.has('orders')).toBe(false);
  });

  it('回到经营的网址去掉 challenge 和 orders，换一个编号时旧的编号被替换', () => {
    const inChallenge = challengeUrl(base, 'rain-shift', 'original', undefined, 1234).href;
    expect(challengeUrl(inChallenge, null).searchParams.has('orders')).toBe(false);
    expect(challengeUrl(inChallenge, null).searchParams.has('challenge')).toBe(false);
    expect(challengeUrl(inChallenge, 'rain-shift', undefined, undefined, 5678).searchParams.getAll('orders')).toEqual(['5678']);
    expect(challengeUrl(inChallenge, 'rain-shift', undefined, undefined, 0).searchParams.has('orders')).toBe(false);
  });

  it('保留原来的城市和经营档', () => {
    const url = challengeUrl(`${base}&city=waterTown&career=2`, 'water-market', undefined, undefined, 4821);
    expect(url.searchParams.get('career')).toBe('2');
    expect(url.searchParams.get('orders')).toBe('4821');
  });

  it('读网址：四位以内的整数是编号，其余都按 0，也就是原来的订单', () => {
    expect(ordersFromSearch('?challenge=double-peak&orders=4821')).toBe(4821);
    expect(ordersFromSearch('?orders=0')).toBe(0);
    expect(ordersFromSearch('?orders=7')).toBe(7);
    expect(ordersFromSearch('?orders=9999')).toBe(9999);
    for (const text of ['', '?challenge=double-peak', '?orders=', '?orders=10000', '?orders=-5', '?orders=12.5', '?orders=abc', '?orders=1e3', '?orders=%204821', '?orders=04821']) {
      expect(ordersFromSearch(text), text).toBe(0);
    }
  });
});

// ---- 输入挑战码 ----

describe('输入挑战码', () => {
  const stages = (id: ShiftId, orders = 4821): string => encodeChallengeCode(id, orders);
  const allDone = (): ChallengeRecords => Object.fromEntries(recordedShiftIds().map((id) => [id, done]));

  it('关卡开放时读出关卡和订单编号，原订单的码也能用', () => {
    expect(resolveChallengeCode(stages('double-peak'), {}, false, true)).toEqual({ ok: true, id: 'double-peak', orders: 4821 });
    expect(resolveChallengeCode(stages('double-peak', 0), {}, false, true)).toEqual({ ok: true, id: 'double-peak', orders: 0 });
    expect(resolveChallengeCode(stages('rain-shift').toLowerCase(), { 'double-peak': done, 'water-market': done }, false, true)).toEqual({ ok: true, id: 'rain-shift', orders: 4821 });
    expect(resolveChallengeCode(stages('first-shift'), {}, true, false)).toEqual({ ok: true, id: 'first-shift', orders: 4821 });
  });

  it('没有通关过的关卡，只要开放，也能用挑战码打换过订单的一班', () => {
    expect(resolveChallengeCode(stages('water-market'), { 'double-peak': done }, false, true)).toEqual({ ok: true, id: 'water-market', orders: 4821 });
    expect(resolveChallengeCode(stages('twin-ferries'), { 'water-market': done }, false, false)).toEqual({ ok: true, id: 'twin-ferries', orders: 4821 });
    expect(resolveChallengeCode(stages('plaza-ground'), { 'plaza-relay': done }, false, false)).toEqual({ ok: true, id: 'plaza-ground', orders: 4821 });
  });

  it('关卡还没开放：提示这一关的开放条件，不能靠挑战码绕过解锁', () => {
    const titleOf = (id: ShiftId): string => STR.challenge.stages[id].title;
    const locked = (id: ShiftId, records: ChallengeRecords, firstShiftOpen: boolean, available: boolean): string => {
      const entry = resolveChallengeCode(stages(id), records, firstShiftOpen, available);
      expect(entry.ok, `${id}`).toBe(false);
      return entry.ok ? '' : entry.message;
    };
    // 六关按顺序解锁：前一关没有成绩
    expect(locked('rain-shift', { 'double-peak': done }, false, true)).toBe(`「${titleOf('rain-shift')}」在${STR.challenge.locked}。`);
    expect(locked('east-trains', {}, false, true)).toBe(`「${titleOf('east-trains')}」在${STR.challenge.locked}。`);
    // 原城还没完成：六关都没开放，条件是完成原城经营
    expect(locked('double-peak', {}, false, false)).toBe(`「${titleOf('double-peak')}」在${STR.mapPicker.unlock}。`);
    expect(locked('rain-shift', allDone(), true, false)).toBe(`「${titleOf('rain-shift')}」在${STR.mapPicker.unlock}。`);
    // 三个单独的题面各看自己的条件
    expect(locked('first-shift', allDone(), false, true)).toBe(`「${titleOf('first-shift')}」在${STR.challenge.firstShiftLocked}。`);
    expect(locked('twin-ferries', { 'double-peak': done }, true, true)).toBe(`「${titleOf('twin-ferries')}」在${STR.challenge.twinFerriesLocked}。`);
    expect(locked('plaza-ground', { 'water-market': done }, true, true)).toBe(`「${titleOf('plaza-ground')}」在${STR.challenge.plazaGroundLocked}。`);
  });

  it('没开放的提示拼成一句通顺的话：「{关卡}」在{条件}，每个题面、每种条件都以「后开放」结尾，不再有「尚未开放」', () => {
    expect(STR.challenge.code.locked).toBe('「{stage}」在{condition}。');
    const conditions = [STR.challenge.locked, STR.mapPicker.unlock, STR.challenge.firstShiftLocked, STR.challenge.twinFerriesLocked, STR.challenge.plazaGroundLocked, STR.challenge.valleyNightLocked];
    for (const condition of conditions) expect(condition.endsWith('后开放'), condition).toBe(true);
    // 十个题面，原城完成与否各一遍，没有任何成绩，山城也没有开放
    const none: ChallengeRecords = {};
    for (const id of ['first-shift', ...challengeIds, 'twin-ferries', 'plaza-ground', 'valley-night'] as const) {
      for (const available of [false, true]) {
        const entry = resolveChallengeCode(encodeChallengeCode(id, 4821), none, false, available, false);
        if (entry.ok) continue;
        expect(entry.message, `${id} ${String(available)}`).toMatch(/^「[^」]+」在.+后开放。$/);
        expect(entry.message).not.toContain('尚未开放');
        expect(entry.message).not.toMatch(/[，；—]/);
      }
    }
    expect(resolveChallengeCode(encodeChallengeCode('valley-night', 4821), none, false, false, false)).toEqual({ ok: false, message: '「谷地夜市」在完成水乡经营后开放。' });
    expect(resolveChallengeCode(encodeChallengeCode('twin-ferries', 4821), none, false, false, false)).toEqual({ ok: false, message: '「双渡口」在通过「渡口下午场」后开放。' });
  });

  it('开放与否和地图册里的卡一致：每个题面在各种成绩组合下，挑战码能不能进和卡上的按钮能不能点是同一个结果', () => {
    const samples: ChallengeRecords[] = [
      {}, { 'double-peak': done }, { 'double-peak': done, 'water-market': done }, { 'water-market': done }, { 'plaza-relay': done },
      { [FIRST_SHIFT_ID]: done }, allDone(),
    ];
    for (const records of samples) {
      for (const firstShiftOpen of [false, true]) {
        for (const available of [false, true]) {
          const { firstShift, sequence, twinFerries, plazaGround } = stageEntries(records, firstShiftOpen, available);
          for (const entry of [firstShift, ...sequence, twinFerries, plazaGround]) {
            const id = entry.card.id;
            expect(resolveChallengeCode(stages(id), records, firstShiftOpen, available).ok, `${id}`).toBe(entry.unlocked);
            expect(shiftReachable(records, firstShiftOpen, available, id), `${id}`).toBe(entry.unlocked);
          }
        }
      }
    }
    // 六关的开放和 shiftUnlocked 一致，再加上原城要先完成
    for (const id of challengeIds) expect(shiftReachable({}, false, true, id)).toBe(shiftUnlocked({}, false, id));
    expect(challengeUnlocked({}, 'double-peak')).toBe(true);
  });

  it('输错：格式不对、校验位对不上、关卡不存在都提示请核对', () => {
    expect(resolveChallengeCode('', {}, true, true)).toEqual({ ok: false, message: STR.challenge.code.format });
    expect(resolveChallengeCode('ABC', {}, true, true)).toEqual({ ok: false, message: STR.challenge.code.format });
    expect(resolveChallengeCode('XXXX-XXXX', {}, true, true)).toEqual({ ok: false, message: STR.challenge.code.invalid });
    const real = stages('double-peak').replace('-', '');
    const typo = `${real.slice(0, 3)}${real[3] === '2' ? '3' : '2'}${real.slice(4)}`;
    expect(resolveChallengeCode(typo, {}, true, true)).toEqual({ ok: false, message: STR.challenge.code.invalid });
    expect(resolveChallengeCode(encodeChallengeFields(14, 1, 5), {}, true, true)).toEqual({ ok: false, message: STR.challenge.code.invalid });
  });

  it('关卡版本对不上：提示这个码来自另一个版本，即使关卡没开放也先提示版本', () => {
    const other = encodeChallengeFields(1, CHALLENGES[0].version + 1, 4821);
    expect(resolveChallengeCode(other, {}, true, true)).toEqual({ ok: false, message: STR.challenge.code.version });
    expect(resolveChallengeCode(other, {}, false, false)).toEqual({ ok: false, message: STR.challenge.code.version });
  });

  it('提示的文字：句号收尾，不用分号、破折号和逗号连接两个完整的句子', () => {
    expect(STR.challenge.code.format).toBe('挑战码共 8 位，不含 0、1 和字母 A、E、I、L、O、U。');
    // 提示里写的字符和字符表一致：不含的就是字符表里没有的
    for (const symbol of ['0', '1', 'A', 'E', 'I', 'L', 'O', 'U']) expect(CODE_ALPHABET).not.toContain(symbol);
    expect(CODE_ALPHABET).toHaveLength(28);
    expect(STR.challenge.code.invalid).toBe('挑战码无效。请核对后重新输入。');
    expect(STR.challenge.code.version).toBe('挑战码来自其他游戏版本，无法使用。');
    expect(fmt(STR.challenge.code.locked, { stage: '雨中晚班', condition: '上一关通过后开放' })).toBe('「雨中晚班」在上一关通过后开放。');
    for (const text of [...Object.values(STR.challenge.code), ...Object.values(STR.challenge.orders)]) expect(text).not.toMatch(/[；—]|;/);
  });
});

// ---- 换过订单的成绩 ----

function finished(id: 'water-market' | 'double-peak', orders: number, onTimes: [number, number], total = 10): ShiftView {
  const view = createChallenge(id, { orders }).view();
  const goals = view.goals.map((goal, index) => ({
    ...goal, result: gradeDoublePeakTarget({ n: total, onTime: onTimes[index]!, late: total - onTimes[index]!, cancelled: 0, pending: 0 }, goal.target),
  }));
  return { ...view, phase: 'complete' as const, goals, passed: goals.every(({ result }) => result.passed), stretch: false };
}

describe('换过订单的成绩单独记', () => {
  const namespace = 'orders-records.';
  const orderKey = `${namespace}challenge.water-market.v${WATER_MARKET_CHALLENGE.version}.orders`;

  it('记在关卡和版本各自的键里，只写订单编号、准时单数、订单数和有没有达到通关线，不动关卡的成绩记录', async () => {
    const store = new MemoryStore();
    await saveOrderSetRecord(store, finished('water-market', 4821, [7, 8]), 4821, namespace);
    expect(store.snapshot()).toEqual({ [orderKey]: JSON.stringify([{ orders: 4821, onTime: 15, total: 20, passed: true }]) });
    expect(await store.get(`${namespace}challenge.water-market.v${WATER_MARKET_CHALLENGE.version}`)).toBeNull();
    expect(await readChallengeRecords(store, namespace)).toEqual({});
  });

  it('不计入通关、进阶和首通奖励：成绩记录、解锁、信号旗和首次通过都不受影响', async () => {
    const store = new MemoryStore();
    await saveOrderSetRecord(store, finished('double-peak', 3000, [9, 9]), 3000, namespace);
    const records = await readChallengeRecords(store, namespace);
    expect(records).toEqual({});
    expect(challengeUnlocked(records, 'water-market')).toBe(false);
    expect(flagUnlocked(records)).toBe(false);
    expect(isFirstClear(records, true)).toBe(true);
    expect(twinFerriesStillLocked(records)).toBe(true);
    // 同一关的原订单照常记
    await saveChallengeRecord(store, finished('double-peak', 0, [9, 9]), namespace, '2026-12-06');
    const after = await readChallengeRecords(store, namespace);
    expect(after['double-peak']).toMatchObject({ onTime: 18, passedOn: '2026-12-06' });
    expect(challengeUnlocked(after, 'water-market')).toBe(true);
    expect((await readOrderSetRecords(store, namespace))['double-peak']).toEqual([{ orders: 3000, onTime: 18, total: 20, passed: true }]);
  });

  it('同一套订单只留准时单数最多的一次，最近玩的排在前面', async () => {
    const store = new MemoryStore();
    await saveOrderSetRecord(store, finished('water-market', 1111, [4, 4]), 1111, namespace);
    await saveOrderSetRecord(store, finished('water-market', 2222, [6, 6]), 2222, namespace);
    expect((await readOrderSetRecords(store, namespace))['water-market']!.map(({ orders }) => orders)).toEqual([2222, 1111]);
    // 1111 再玩一次，更差：成绩不变，排到最前
    await saveOrderSetRecord(store, finished('water-market', 1111, [2, 3]), 1111, namespace);
    expect((await readOrderSetRecords(store, namespace))['water-market']).toEqual([
      { orders: 1111, onTime: 8, total: 20, passed: false }, { orders: 2222, onTime: 12, total: 20, passed: false },
    ]);
    // 1111 再玩一次，更好：成绩换成这一次的
    await saveOrderSetRecord(store, finished('water-market', 1111, [8, 9]), 1111, namespace);
    expect((await readOrderSetRecords(store, namespace))['water-market']![0]).toEqual({ orders: 1111, onTime: 17, total: 20, passed: true });
  });

  it('每一关最多记 24 套，超出的去掉最早玩的', async () => {
    const store = new MemoryStore();
    for (let orders = 1001; orders <= 1030; orders++) await saveOrderSetRecord(store, finished('water-market', orders, [5, 5]), orders, namespace);
    const list = (await readOrderSetRecords(store, namespace))['water-market']!;
    expect(list).toHaveLength(24);
    expect(list[0]!.orders).toBe(1030);
    expect(list.at(-1)!.orders).toBe(1007);
  });

  it('夜市收摊达标也不覆盖正式成绩和换单成绩', async () => {
    const store = new MemoryStore();
    const game = createValleyNightChallenge();
    expect(game.valleyNight.setPlan({ extraVehicle: true, reach: 'transfer' })).toBe(true);
    expect(game.setPractice('nightClose')).toBe(true);
    game.start();
    while (game.phase() === 'running') game.step();
    const result = game.view();
    expect(result.passed).toBe(true);
    await saveChallengeRecord(store, result, namespace);
    expect(await saveOrderSetRecord(store, result, 4821, namespace)).toEqual([]);
    expect(store.snapshot()).toEqual({});
  });

  it('编号 0 是原来的订单，不在这里记', async () => {
    const store = new MemoryStore();
    expect(await saveOrderSetRecord(store, finished('water-market', 0, [9, 9]), 0, namespace)).toEqual([]);
    expect(store.snapshot()).toEqual({});
  });

  it('读不出来的记录当作没有：坏的 JSON、不是数组、编号或成绩不合法的行，其余的行照读', async () => {
    const good = { orders: 1234, onTime: 5, total: 10, passed: false };
    const bad = [{ orders: 0, onTime: 1, total: 2, passed: true }, { orders: 10000, onTime: 1, total: 2, passed: true }, { orders: 5, onTime: 3, total: 2, passed: true },
      { orders: 6, onTime: -1, total: 2, passed: true }, { orders: 7, onTime: 1, total: 2, passed: 'yes' }, null, 5, { orders: 1234, onTime: 9, total: 10, passed: true }];
    expect((await readOrderSetRecords(new MemoryStore({ [orderKey]: '{' }), namespace))).toEqual({});
    expect((await readOrderSetRecords(new MemoryStore({ [orderKey]: '{"orders":1}' }), namespace))).toEqual({});
    expect((await readOrderSetRecords(new MemoryStore({ [orderKey]: JSON.stringify([good, ...bad]) }), namespace))['water-market']).toEqual([good]);
  });

  it('只读当前版本的记录，不同命名空间互不相通', async () => {
    const store = new MemoryStore({
      [`${namespace}challenge.water-market.v${WATER_MARKET_CHALLENGE.version - 1}.orders`]: JSON.stringify([{ orders: 1234, onTime: 5, total: 10, passed: false }]),
      [`other.challenge.water-market.v${WATER_MARKET_CHALLENGE.version}.orders`]: JSON.stringify([{ orders: 1234, onTime: 5, total: 10, passed: false }]),
    });
    expect(await readOrderSetRecords(store, namespace)).toEqual({});
    expect(await readOrderSetRecords(store)).toEqual({});
    expect(DEFAULT_NAMESPACE).not.toBe(namespace);
  });
});

function twinFerriesStillLocked(records: ChallengeRecords): boolean {
  return !shiftUnlocked(records, false, TWIN_FERRIES_ID) && !shiftUnlocked(records, false, PLAZA_GROUND_ID);
}

describe('地图册和班次记录里的成绩', () => {
  const list: readonly OrderSetRecord[] = [
    { orders: 4821, onTime: 18, total: 24, passed: true }, { orders: 1234, onTime: 10, total: 24, passed: false },
    { orders: 5555, onTime: 9, total: 24, passed: false }, { orders: 6666, onTime: 7, total: 24, passed: false },
  ];

  it('成绩写成「订单组 4821　准时 18/24」，开班纸条上写「订单组 4821」', () => {
    expect(STR.challenge.orders.score).toBe(`订单组 {orders}${SP}准时 {onTime}/{total}`);
    expect(fmt(STR.challenge.orders.score, { orders: 4821, onTime: 18, total: 24 })).toBe(`订单组 4821${SP}准时 18/24`);
    expect(fmt(STR.challenge.orders.label, { orders: 4821 })).toBe('订单组 4821');
  });

  it('单独记录的说明：不计入通关、进阶成绩和首次通过的奖励', () => {
    expect(STR.challenge.orders.help).toBe('本组订单的成绩单独记录，不计入通关、进阶成绩和首次通过奖励。');
  });

  it('地图册的题面卡带这一关换过订单的成绩，没有换过的卡是空的', () => {
    const entries = stageEntries({}, true, true, { 'rain-shift': list });
    expect(entries.sequence.find(({ card }) => card.id === 'rain-shift')!.orderRecords).toEqual(list);
    expect(entries.sequence.find(({ card }) => card.id === 'double-peak')!.orderRecords).toEqual([]);
    expect(entries.firstShift.orderRecords).toEqual([]);
    expect(stageEntries({}, true, true, { 'plaza-ground': list }).plazaGround.orderRecords).toEqual(list);
    expect(stageEntries({}, true, true).twinFerries.orderRecords).toEqual([]);
  });

  it('班次记录在有成绩的关下面列出换过订单的成绩，最近玩的在前，最多三套，原来的最佳成绩不变', () => {
    expect(SHIFT_ORDER_ROWS).toBe(3);
    const plain = shiftRecordRows({ 'rain-shift': done });
    const rows = shiftRecordRows({ 'rain-shift': done }, { 'rain-shift': list });
    expect(rows[0]!.orders).toEqual([`订单组 4821${SP}准时 18/24`, `订单组 1234${SP}准时 10/24`, `订单组 5555${SP}准时 9/24`]);
    expect(rows[0]!.best).toBe(plain[0]!.best);
    expect(plain[0]).not.toHaveProperty('orders');
  });

  it('没有最佳成绩的关不进班次记录，换过订单的成绩在地图册的卡上看', () => {
    expect(shiftRecordRows({}, { 'rain-shift': list })).toEqual([]);
  });
});

// ---- 纸条 ----

interface Seen {
  readonly parts: string[];
  readonly texts: string[];
  readonly props: Map<string, Record<string, unknown>>;
}

/** 纸条展开之后各个元素的 data-part、里面的文字和它们的属性。纸（Sheet）不渲染，只看它的子元素，别的小部件展开。 */
function render(view: Record<string, unknown>, handlers: Record<string, unknown> = {}): Seen {
  const seen: Seen = { parts: [], texts: [], props: new Map() };
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (typeof node === 'string' || typeof node === 'number') {
      seen.texts.push(String(node));
    } else if (node !== null && typeof node === 'object') {
      const { type, props } = node as { type?: unknown; props?: Record<string, unknown> };
      for (const key of ['data-part', 'part']) {
        if (typeof props?.[key] === 'string') {
          seen.parts.push(props[key] as string);
          seen.props.set(props[key] as string, props);
        }
      }
      if (typeof type === 'function' && type.name !== 'Sheet') walk((type as (value: unknown) => unknown)(props));
      else walk(props?.children);
    }
  };
  walk(ChallengePanel({ view, onStart: () => undefined, onPlan: () => undefined, onRetry: () => undefined, onReturn: () => undefined, ...handlers }));
  return seen;
}

function setupView(orders: ChallengeOrdersView, id: 'double-peak' | 'first-shift' = 'double-peak'): Record<string, unknown> {
  const challenge = id === 'first-shift' ? createFirstShiftChallenge({ orders: orders.number }) : createChallenge(id, { orders: orders.number });
  return { ...challenge.view(), stations: 3, drones: 24, mealOrdinaryPending: null, dispatchLine: null, orders };
}

function resultView(orders: ChallengeOrdersView, options: { passed: boolean; firstClear?: boolean } = { passed: true }): Record<string, unknown> {
  const challenge = createFirstShiftChallenge({ orders: orders.number });
  challenge.command({ type: 'setRules', rules: { select: 'deadline' } });
  if (options.passed) {
    challenge.command({ type: 'buyBay', station: 0 });
    challenge.command({ type: 'buyDrone', station: 0 });
  }
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  return { ...challenge.view(), stations: 1, drones: 3, mealOrdinaryPending: null, dispatchLine: null, orders, firstClear: options.firstClear ?? false };
}

const original: ChallengeOrdersView = { number: 0, code: encodeChallengeCode('double-peak', 0), canSwitch: false };

describe('开班纸条', () => {
  it('每一班都写挑战码和「复制」，码单独放在一个元素里，原订单上没有订单组和单独记录的说明', () => {
    const view = render(setupView(original), { onCopyCode: () => undefined });
    expect(view.parts).toContain('challenge-code-row');
    expect(view.props.get('challenge-code')!.children).toBe(original.code);
    expect(view.texts).toContain(STR.challenge.code.label);
    expect(view.texts).toContain(STR.challenge.code.copy);
    expect(view.parts).toContain('challenge-code-copy');
    expect(view.parts).not.toContain('challenge-orders-help');
    expect(view.parts).not.toContain('challenge-orders-switch');
    expect(view.parts).not.toContain('challenge-orders-original');
  });

  it('通关过的关卡多一个「更换订单组」，点它交给 onSwitchOrders', () => {
    let switched = 0;
    const view = render(setupView({ ...original, canSwitch: true }), { onSwitchOrders: () => (switched += 1), onCopyCode: () => undefined });
    expect(view.parts).toContain('challenge-orders-switch');
    expect(view.texts).toContain(STR.challenge.orders.switch);
    (view.props.get('challenge-orders-switch')!.onClick as () => void)();
    expect(switched).toBe(1);
    expect(view.parts).not.toContain('challenge-orders-original');
  });

  it('没有通关过的关卡没有「更换订单组」', () => {
    const view = render(setupView({ ...original, canSwitch: false }), { onSwitchOrders: () => undefined });
    expect(view.parts).not.toContain('challenge-orders-switch');
    expect(view.texts).not.toContain(STR.challenge.orders.switch);
  });

  it('换过订单的开班纸条写订单组和成绩单独记录的说明，有「恢复原订单组」，点它交给 onOriginalOrders', () => {
    let restored = 0;
    const orders: ChallengeOrdersView = { number: 4821, code: encodeChallengeCode('double-peak', 4821), canSwitch: true };
    const view = render(setupView(orders), { onSwitchOrders: () => undefined, onOriginalOrders: () => (restored += 1), onCopyCode: () => undefined });
    expect(view.texts).toContain(fmt(STR.challenge.orders.label, { orders: 4821 }));
    expect(view.texts).toContain(STR.challenge.orders.help);
    expect(view.props.get('challenge-code')!.children).toBe(orders.code);
    expect(view.parts).toContain('challenge-orders-switch');
    (view.props.get('challenge-orders-original')!.onClick as () => void)();
    expect(restored).toBe(1);
  });

  it('没有通关过但用挑战码进来的换过订单的班，只有「恢复原订单组」', () => {
    const orders: ChallengeOrdersView = { number: 4821, code: encodeChallengeCode('double-peak', 4821), canSwitch: false };
    const view = render(setupView(orders), { onSwitchOrders: () => undefined, onOriginalOrders: () => undefined });
    expect(view.parts).not.toContain('challenge-orders-switch');
    expect(view.parts).toContain('challenge-orders-original');
  });

  it('老街首班的开班纸条同样有挑战码', () => {
    const orders: ChallengeOrdersView = { number: 0, code: encodeChallengeCode('first-shift', 0), canSwitch: true };
    const view = render(setupView(orders, 'first-shift'), { onSwitchOrders: () => undefined, onCopyCode: () => undefined });
    expect(view.props.get('challenge-code')!.children).toBe(orders.code);
    expect(view.parts).toContain('challenge-orders-switch');
  });

  it('没给订单的数据时纸条上没有这一块', () => {
    const { orders: _, ...rest } = setupView(original);
    const view = render(rest);
    expect(view.parts).not.toContain('challenge-orders');
    expect(view.parts).not.toContain('challenge-code');
  });

  it('开班之后值班纸条上不写订单这一块', () => {
    const challenge = createFirstShiftChallenge({ orders: 4821 });
    challenge.start();
    const view = render({ ...challenge.view(), stations: 1, drones: 2, mealOrdinaryPending: null, dispatchLine: null, orders: { number: 4821, code: 'X', canSwitch: true } });
    expect(view.parts).not.toContain('challenge-orders');
  });
});

describe('结算纸条', () => {
  const variant: ChallengeOrdersView = { number: 4821, code: encodeChallengeCode('first-shift', 4821), canSwitch: true };

  it('原订单的一班写挑战码和「复制」，首次通过、全部通过和下一关照旧', () => {
    const orders: ChallengeOrdersView = { number: 0, code: encodeChallengeCode('first-shift', 0), canSwitch: true };
    const view = render(resultView(orders, { passed: true, firstClear: true }), { onCopyCode: () => undefined, onNext: () => undefined });
    expect(view.parts).toContain('challenge-code-row');
    expect(view.props.get('challenge-code')!.children).toBe(orders.code);
    expect(view.parts).not.toContain('challenge-orders-score');
    expect(view.parts).toContain('challenge-first-clear');
    expect(view.parts).toContain('challenge-next');
  });

  it('换过订单的一班写「订单组 4821　准时 x/y」和单独记录的说明，没有下一关、首次通过和全部通过', () => {
    const raw = resultView(variant, { passed: true, firstClear: true });
    expect(raw.passed).toBe(true);
    const goals = raw.goals as readonly { readonly result: { readonly onTime: number; readonly n: number } }[];
    const onTime = goals.reduce((sum, goal) => sum + goal.result.onTime, 0);
    const total = goals.reduce((sum, goal) => sum + goal.result.n, 0);
    const view = render(raw, { onCopyCode: () => undefined, onNext: () => undefined });
    expect(view.texts).toContain(fmt(STR.challenge.orders.score, { orders: 4821, onTime, total }));
    expect(view.texts).toContain(STR.challenge.orders.help);
    expect(view.props.get('challenge-code')!.children).toBe(variant.code);
    expect(view.parts).toContain('challenge-result-status');
    expect(view.parts).not.toContain('challenge-next');
    expect(view.parts).not.toContain('challenge-first-clear');
    expect(view.parts).not.toContain('challenge-cleared');
    expect(view.parts).toContain('challenge-retry');
    expect(view.parts).toContain('challenge-return');
  });

  it('点「复制」交给 onCopyCode', () => {
    let copied = 0;
    const view = render(resultView(variant), { onCopyCode: () => (copied += 1) });
    (view.props.get('challenge-code-copy')!.onClick as () => void)();
    expect(copied).toBe(1);
  });
});

// ---- 接法 ----

describe('game.ts、地图册和样式的接法', () => {
  const game = code('game.ts');
  const picker = code('map-picker.tsx');
  const components = code('components.tsx');

  it('网址里的编号只在挑战开放时用上：创建挑战时传编号，URL 重写带上编号，换过订单的一班没有下一关', () => {
    expect(game).toContain('const requestedOrders = ordersFromSearch(search);');
    expect(game).toContain("query.delete('orders');");
    // 网址里写了编号也要先过解锁：关卡没开放时创建不出挑战，编号用不上，页面退回经营
    expect(game).toContain('requestedStage !== undefined && challengeUnlocked(records, requestedStage.id) && await canEnterChallenge(store, namespace)\n    ? createChallenge(requestedStage.id, { orders: requestedOrders })');
    expect(game).toContain('challengeId === FIRST_SHIFT_ID && shiftAccess.open ? createFirstShiftChallenge({ orders: requestedOrders })');
    expect(game).toContain('challengeId === PLAZA_GROUND_ID && plazaGroundUnlocked(records) ? createPlazaGroundChallenge({ orders: requestedOrders })');
    expect(game).toContain('challengeId === VALLEY_NIGHT_ID && valleyNightUnlocked(mountainOpen) ? createValleyNightChallenge({ orders: requestedOrders }) : null');
    expect(game).toContain('createFirstShiftChallenge({ orders: requestedOrders })');
    expect(game).toContain('const orderNumber = challenge?.orders ?? 0;');
    expect(game).toContain('challengeUrl(window.location.href, lunch ? LUNCH_PRACTICE : stage?.id ?? null, challenge === null ? city : requested, activeCareer, lunch ? 0 : orderNumber)');
    expect(game).toContain('const nextStage = stage === undefined || orderNumber !== 0 ||');
  });

  it('换过订单的一班单独记成绩，不走通关的成绩记录，也不算首次通过', () => {
    const record = game.slice(game.indexOf('async function recordChallenge()'), game.indexOf('function advanceSteps('));
    expect(record.indexOf('saveOrderSetRecord(store, view, orderNumber, namespace)')).toBeGreaterThan(0);
    expect(record.indexOf('saveOrderSetRecord(')).toBeLessThan(record.indexOf('isFirstClear('));
    expect(record.indexOf('if (orderNumber !== 0)')).toBeLessThan(record.indexOf('saveChallengeRecord('));
    expect(record).toContain('return true;');
  });

  it('进入挑战时检查开放条件和编号，开班前换订单走同题重试的跳转点，只有通关过的关卡能换', () => {
    const open = game.slice(game.indexOf('actions.openChallenge = (id, orders = 0)'), game.indexOf('actions.startChallenge = '));
    expect(open).toContain('!isOrderNumber(orders)');
    expect(open).toContain('!shiftUnlocked(records, firstShiftOpen.peek(), id, canVisitMountain())');
    expect(open).toContain('challengeUrl(window.location.href, id, city, activeCareer, orders)');
    const reload = game.slice(game.indexOf('function reloadWithOrders('), game.indexOf('actions.copyChallengeCode = '));
    expect(reload).toContain("challenge?.phase() !== 'setup'");
    expect(reload).toContain("leaveChallenge('retry')");
    expect(reload).toContain('history.replaceState(');
    expect(reload).toContain('challengeRecords.peek()[stage.id] === undefined');
    expect(reload).toContain('nextOrderNumber(stage.id, orderNumber)');
  });

  it('复制用 navigator.clipboard，复制不了时选中挑战码让玩家自己复制', () => {
    const copy = game.slice(game.indexOf('actions.copyChallengeCode = '), game.indexOf('actions.copyChallengeCode = ') + 500);
    expect(copy).toContain('copyText(orderCode)');
    expect(copy).toContain('STR.challenge.code.copied');
    expect(copy).toContain('selectChallengeCode()');
    expect(copy).toContain('STR.challenge.code.selected');
    expect(game).toContain('selection.selectAllChildren(node)');
    expect(game).toContain('await navigator.clipboard.writeText(text)');
  });

  it('练习隐藏挑战码，正式班次带着编号、挑战码和能不能换', () => {
    expect(game).toContain('orders: view.practice ? null : { number: orderNumber, code: orderCode, canSwitch: challengeRecords.peek()[view.id] !== undefined && nextOrderNumber(view.id, orderNumber) !== null }');
    expect(game).toContain('encodeChallengeCode(stage.id, orderNumber)');
    expect(components).toContain('onSwitchOrders={actions.switchChallengeOrders}');
    expect(components).toContain('onOriginalOrders={actions.restoreChallengeOrders}');
    expect(components).toContain('onCopyCode={actions.copyChallengeCode}');
  });

  it('地图与挑战面板有「输入挑战码」：输入框、打开按钮，提示写在输入框下面，用 resolveChallengeCode 判断，关卡开放才打开', () => {
    expect(STR.challenge.code.enter).toBe('输入挑战码');
    expect(picker).toContain('resolveChallengeCode(text, challengeRecords.value, firstShiftOpen.value, challengeAvailable.value, mountainOpenNow())');
    expect(picker).toContain('actions.openChallenge(entry.id, entry.orders)');
    expect(picker).toContain('data-part="map-code-entry"');
    expect(picker).toContain('data-part="map-code-input"');
    expect(picker).toContain('data-part="map-code-open"');
    expect(picker).toContain('data-part="map-code-message"');
    expect(picker).toContain('<CodeEntry />');
    expect(picker).toContain('orderSetRecords.value');
  });

  it('三个动作都有默认的空实现，没有接上时点了没有反应', async () => {
    const { actions } = await import('../src/ui/state.ts');
    for (const name of ['switchChallengeOrders', 'restoreChallengeOrders', 'copyChallengeCode'] as const) expect(typeof actions[name]).toBe('function');
    expect(() => actions.openChallenge('double-peak', 4821)).not.toThrow();
  });
});

describe('词表', () => {
  it('每个按钮和说明的文字', () => {
    expect(STR.challenge.orders.switch).toBe('更换订单组');
    expect(STR.challenge.orders.original).toBe('恢复原订单组');
    expect(STR.challenge.code.label).toBe('挑战码');
    expect(STR.challenge.code.copy).toBe('复制');
    expect(STR.challenge.code.open).toBe('打开');
    expect(STR.challenge.code.placeholder).toBe('XXXX-XXXX');
  });

  it('各关的订单编号表都在，每关留下的编号数量够换', () => {
    for (const id of Object.keys(CHALLENGE_ORDER_NUMBERS)) expect(CHALLENGE_ORDER_NUMBERS[id]!.length).toBeGreaterThanOrEqual(32);
    expect(FIRST_SHIFT_CHALLENGE.id).toBe(FIRST_SHIFT_ID);
  });
});
