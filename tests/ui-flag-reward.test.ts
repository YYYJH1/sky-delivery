// 首通奖励：信号旗的解锁看挑战成绩（任何一关有成绩就算，含旧版本的成绩），装饰选项的锁定和放开，
// 第一次通过那一班的结算纸条多一行，成绩记录里的首次通过日期，配送数据页的班次记录。
import { describe, expect, it } from 'vitest';
import { CHALLENGES, FIRST_SHIFT_CHALLENGE, createFirstShiftChallenge } from '../src/app/index.ts';
import type { FirstShiftChallenge } from '../src/app/index.ts';
import { createChallenge, gradeDoublePeakTarget } from '../src/app/challenge.ts';
import { STR, fmt, starNumeral } from '../src/content/strings.zh.ts';
import { splitRuleSets } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { DEFAULT_NAMESPACE, MemoryStore } from '../src/save/index.ts';
import {
  FIRST_SHIFT_ID, flagUnlocked, isFirstClear, parsePassedOn, readChallengeRecords, recordedShiftIds, saveChallengeRecord,
} from '../src/ui/challenge-mode.ts';
import type { ChallengeRecord, ChallengeRecords, ShiftView } from '../src/ui/challenge-mode.ts';
import { decorationView } from '../src/ui/neighborhood.ts';
import { bestScoreText, passedOnText, shiftRecordRows } from '../src/ui/shift-records.ts';
import { DEFAULT_VIEW, computeUiData } from '../src/ui/view-model.ts';
import { campaignOf, must, quietState, withMoney } from './campaign-helpers.ts';

const SP = '　';
/** 挑战面板的数据：挑战的结算数据加上界面补的几项。 */
type ChallengePanelView = Record<string, unknown>;
/**
 * 挑战面板是 .tsx，测试用的 tsconfig 没有 jsx 设置，不能静态引用，这里用变量路径在运行时载入。
 * 面板返回的是 Preact 的元素树，不开浏览器就能读。
 */
const PANEL_PATH = '../src/ui/challenge-panel.tsx';
const { ChallengePanel } = (await import(/* @vite-ignore */ PANEL_PATH)) as {
  ChallengePanel: (props: Record<string, unknown>) => unknown;
};
const done: ChallengeRecord = { stretch: false, rates: [80, 83], onTime: 10 };

describe('词表：首通奖励的文字', () => {
  it('逐字核对，全角空格和直角引号照作者给的写', () => {
    expect(STR.cityLife.decorations.flag).toBe('信号旗');
    expect(STR.cityLife.decorationFlagGate).toBe('通过任意一关调度挑战后解锁');
    expect(STR.challenge.firstClear).toBe('首次通过，解锁屋顶装饰「信号旗」。');
    expect(STR.service.shiftRecords).toBe('班次记录');
    expect(STR.service.shiftRecordsEmpty).toBe('通过调度挑战里的任意一关后，成绩记在这里。');
    expect(fmt(STR.service.shiftPassedOn, { year: 2026, month: 12, day: 5 })).toBe('2026 年 12 月 5 日首次通过');
    expect(STR.service.shiftPassedUnknown).toBe('首次通过的日期未记录');
    expect(fmt(STR.cityLife.miniStaff, { name: '林晓', status: '已收班' })).toBe(`林晓${SP}已收班`);
  });
});

describe('信号旗的解锁：看挑战成绩，任何一关有成绩就算', () => {
  it('一条成绩都没有：锁着', () => {
    expect(flagUnlocked({})).toBe(false);
  });

  it.each(recordedShiftIds())('只有 %s 一关的成绩：解锁', (id) => {
    expect(flagUnlocked({ [id]: done })).toBe(true);
  });

  it('旧版本的成绩也算', () => {
    expect(flagUnlocked({ 'water-market': { ...done, previousVersion: true } })).toBe(true);
  });

  it('取法按成绩记录的名单：老街首班在最前面，各关都在，没有重复，以后加进来的关自动算数', () => {
    const ids = recordedShiftIds();
    expect(ids[0]).toBe(FIRST_SHIFT_ID);
    for (const stage of CHALLENGES) expect(ids).toContain(stage.id);
    expect(new Set(ids).size).toBe(ids.length);
    // 名单之外的键不算
    expect(flagUnlocked({ 'no-such-stage': done } as unknown as ChallengeRecords)).toBe(false);
  });

  it('从存储里读：空的锁着，只有旧版本的成绩也解锁，写坏了的成绩不算', async () => {
    const ns = 'flag-reward.';
    expect(flagUnlocked(await readChallengeRecords(new MemoryStore(), ns))).toBe(false);
    const legacy = new MemoryStore({ [`${ns}challenge.water-market.v1`]: '{ "rates": [95, 96], "stretch": false, "onTime": 47 }' });
    const records = await readChallengeRecords(legacy, ns);
    expect(records['water-market']?.previousVersion).toBe(true);
    expect(flagUnlocked(records)).toBe(true);
    const broken = new MemoryStore({ [`${ns}challenge.first-shift.v${FIRST_SHIFT_CHALLENGE.version}`]: '{' });
    expect(flagUnlocked(await readChallengeRecords(broken, ns))).toBe(false);
  });

  it('成绩不属于哪个经营档：两城两档读到的是同一份，换命名空间才是另一份', async () => {
    const store = new MemoryStore({ [`${DEFAULT_NAMESPACE}challenge.${FIRST_SHIFT_ID}.v${FIRST_SHIFT_CHALLENGE.version}`]: JSON.stringify(done) });
    expect(flagUnlocked(await readChallengeRecords(store))).toBe(true);
    expect(flagUnlocked(await readChallengeRecords(store, 'sky-debug.'))).toBe(false);
  });
});

describe('第一次通过', () => {
  it('通过了并且之前一条成绩都没有，才是第一次通过', () => {
    expect(isFirstClear({}, true)).toBe(true);
    expect(isFirstClear({}, false)).toBe(false);
    expect(isFirstClear({}, null)).toBe(false);
  });

  it('之前任何一关有成绩，哪怕是旧版本的，都不再是第一次', () => {
    expect(isFirstClear({ [FIRST_SHIFT_ID]: done }, true)).toBe(false);
    expect(isFirstClear({ 'water-market': { ...done, previousVersion: true } }, true)).toBe(false);
  });
});

/** 走完一班老街首班：开班前换时限优先，drone 为真时再补一个停机位和一架飞机。 */
function play(drone: boolean): FirstShiftChallenge {
  const challenge = createFirstShiftChallenge();
  const run = (command: Parameters<FirstShiftChallenge['command']>[0]): void => {
    expect(challenge.command(command)).toMatchObject({ ok: true });
  };
  run({ type: 'setRules', rules: { select: 'deadline' } });
  if (drone) {
    run({ type: 'buyBay', station: 0 });
    run({ type: 'buyDrone', station: 0 });
  }
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  return challenge;
}

describe('结算纸条上的那一行', () => {
  /** 结算纸条展开之后，各个元素的 data-part 和里面的文字。纸（Sheet）不渲染，只看它的子元素。 */
  function slip(view: ChallengePanelView): { parts: string[]; texts: string[] } {
    const parts: string[] = [];
    const texts: string[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(walk);
      } else if (typeof node === 'string' || typeof node === 'number') {
        texts.push(String(node));
      } else if (node !== null && typeof node === 'object') {
        const { type, props } = node as { type?: unknown; props?: { 'data-part'?: string; part?: string; children?: unknown } };
        // 里面的小部件不展开，按名字记一笔：<DispatchCard>
        if (typeof type === 'function') parts.push(`<${type.name}>`);
        if (props?.['data-part'] !== undefined) parts.push(props['data-part']);
        if (props?.part !== undefined) parts.push(props.part);
        walk(props?.children);
      }
    };
    const panel = ChallengePanel({ view, onStart: () => undefined, onPlan: () => undefined, onRetry: () => undefined, onReturn: () => undefined }) as {
      type: (props: unknown) => unknown;
      props: unknown;
    };
    walk(panel.type(panel.props));
    return { parts, texts };
  }

  function resultView(options: { passed: boolean; firstClear: boolean }): ChallengePanelView {
    const challenge = play(options.passed);
    const base = challenge.view();
    return { ...base, stations: 1, drones: 2, mealOrdinaryPending: null, dispatchLine: null, firstClear: options.firstClear };
  }

  it('第一次通过的那一班有这一行，写解锁了信号旗', () => {
    const { parts, texts } = slip(resultView({ passed: true, firstClear: true }));
    expect(parts).toContain('challenge-result');
    expect(parts).toContain('challenge-result-status');
    expect(parts).toContain('challenge-first-clear');
    expect(texts).toContain('首次通过，解锁屋顶装饰「信号旗」。');
    expect(texts).toContain(STR.challenge.passed);
  });

  it('以后再通过：没有这一行', () => {
    const { parts, texts } = slip(resultView({ passed: true, firstClear: false }));
    expect(parts).toContain('challenge-result-status');
    expect(parts).not.toContain('challenge-first-clear');
    expect(texts).not.toContain(STR.challenge.firstClear);
  });

  it('没通过：就算之前没有成绩，也没有这一行', () => {
    const view = { ...resultView({ passed: true, firstClear: true }), passed: false };
    const { parts, texts } = slip(view);
    expect(parts).toContain('challenge-result-status');
    expect(texts).toContain(STR.challenge.missed);
    expect(parts).not.toContain('challenge-first-clear');
  });

  it('接在通过和进阶两行后面，调度策略那一行前面', () => {
    const view = { ...resultView({ passed: true, firstClear: true }), dispatchLine: `调度策略${SP}时限优先` };
    const { parts } = slip(view);
    const at = (part: string): number => parts.indexOf(part);
    expect(at('challenge-result-status')).toBeLessThan(at('challenge-first-clear'));
    expect(at('<DispatchCard>')).toBeGreaterThan(-1);
    expect(at('challenge-first-clear')).toBeLessThan(at('<DispatchCard>'));
  });
});

describe('成绩记录里的首次通过日期', () => {
  const ns = 'shift-date.';
  const keyOf = (id: string, version: number): string => `${ns}challenge.${id}.v${version}`;
  const FIRST_KEY = keyOf(FIRST_SHIFT_ID, FIRST_SHIFT_CHALLENGE.version);

  it('第一次写成绩时记下日期，读回来带着，记录里是 2026-12-05 这样的写法', async () => {
    const store = new MemoryStore();
    await saveChallengeRecord(store, play(false).view(), ns, '2026-12-05');
    expect(JSON.parse((await store.get(FIRST_KEY))!)).toEqual({ stretch: false, rates: [83, 83], onTime: 10, passedOn: '2026-12-05' });
    expect((await readChallengeRecords(store, ns))[FIRST_SHIFT_ID]).toEqual({ stretch: false, rates: [83, 83], onTime: 10, passedOn: '2026-12-05' });
  });

  it('成绩刷新时保留原来的日期，不用新的日期', async () => {
    const store = new MemoryStore();
    await saveChallengeRecord(store, play(false).view(), ns, '2026-12-05');
    await saveChallengeRecord(store, play(true).view(), ns, '2027-01-09');
    expect(JSON.parse((await store.get(FIRST_KEY))!)).toEqual({ stretch: true, rates: [100, 100], onTime: 12, passedOn: '2026-12-05' });
  });

  it('没有变好的成绩不写，记录原样', async () => {
    const store = new MemoryStore();
    await saveChallengeRecord(store, play(true).view(), ns, '2026-12-05');
    const before = await store.get(FIRST_KEY);
    await saveChallengeRecord(store, play(false).view(), ns, '2027-01-09');
    expect(await store.get(FIRST_KEY)).toBe(before);
  });

  it('没通过的班不记成绩，也不记日期', async () => {
    const store = new MemoryStore();
    const failed = { ...play(false).view(), passed: false } as ShiftView;
    await saveChallengeRecord(store, failed, ns, '2026-12-05');
    expect(await store.get(FIRST_KEY)).toBeNull();
  });

  it('旧成绩没有日期：刷新之后仍然没有，不把今天当作首次通过', async () => {
    const store = new MemoryStore({ [FIRST_KEY]: JSON.stringify({ stretch: false, rates: [83, 83], onTime: 10 }) });
    expect((await readChallengeRecords(store, ns))[FIRST_SHIFT_ID]).toEqual({ stretch: false, rates: [83, 83], onTime: 10 });
    await saveChallengeRecord(store, play(true).view(), ns, '2027-01-09');
    expect(JSON.parse((await store.get(FIRST_KEY))!)).toEqual({ stretch: true, rates: [100, 100], onTime: 12 });
  });

  it('不给日期时和以前一样，不写这一项', async () => {
    const store = new MemoryStore();
    await saveChallengeRecord(store, play(false).view(), ns);
    expect(JSON.parse((await store.get(FIRST_KEY))!)).toEqual({ stretch: false, rates: [83, 83], onTime: 10 });
  });

  it('日期的写法不对就不记：写进去的和读出来的都按没有日期处理', async () => {
    const store = new MemoryStore();
    await saveChallengeRecord(store, play(false).view(), ns, '2026-13-40');
    expect(JSON.parse((await store.get(FIRST_KEY))!)).not.toHaveProperty('passedOn');
    const bad = new MemoryStore({ [FIRST_KEY]: JSON.stringify({ stretch: false, rates: [83, 83], onTime: 10, passedOn: '昨天' }) });
    expect((await readChallengeRecords(bad, ns))[FIRST_SHIFT_ID]).toEqual({ stretch: false, rates: [83, 83], onTime: 10 });
  });

  it('午晚双高峰的旧写法（noon 和 evening）也带日期，读回来仍是 rates', async () => {
    const view = createChallenge('double-peak').view();
    const goals = view.goals.map((goal) => ({ ...goal, result: gradeDoublePeakTarget({ n: 10, onTime: 9, late: 1, cancelled: 0, pending: 0 }, goal.target) }));
    const result = { ...view, phase: 'complete' as const, goals, passed: true } as ShiftView;
    const store = new MemoryStore();
    await saveChallengeRecord(store, result, ns, '2026-12-05');
    const raw = JSON.parse((await store.get(keyOf('double-peak', createChallenge('double-peak').definition.version)))!) as Record<string, unknown>;
    expect(raw).toMatchObject({ noon: 90, evening: 90, passedOn: '2026-12-05' });
    expect((await readChallengeRecords(store, ns))['double-peak']).toMatchObject({ rates: [90, 90], passedOn: '2026-12-05' });
  });

  it('旧版本的成绩有日期：读回来带着，标成旧版本', async () => {
    const store = new MemoryStore({ [keyOf('water-market', 1)]: JSON.stringify({ stretch: false, rates: [95, 96], onTime: 47, passedOn: '2026-11-30' }) });
    expect((await readChallengeRecords(store, ns))['water-market']).toEqual({ stretch: false, rates: [95, 96], onTime: 47, passedOn: '2026-11-30', previousVersion: true });
  });

  it('日期读成年月日，月和日不可能的、写法不对的是 null', () => {
    expect(parsePassedOn('2026-12-05')).toEqual({ year: 2026, month: 12, day: 5 });
    for (const bad of ['2026-13-01', '2026-00-10', '2026-12-32', '2026-12-00', '2026-1-5', '昨天', '', 20261205, null, undefined]) expect(parsePassedOn(bad), String(bad)).toBeNull();
  });
});

describe('配送数据页的班次记录', () => {
  it('没有成绩：一行都没有，页面写没有成绩时的那句话', () => {
    expect(shiftRecordRows({})).toEqual([]);
  });

  it('列出有成绩的关，按地图册里的顺序，每行是关名、最佳成绩和首次通过的日期', () => {
    const records: ChallengeRecords = {
      'water-market': { stretch: false, rates: [70, 80], onTime: 14, passedOn: '2026-12-05' },
      [FIRST_SHIFT_ID]: { stretch: false, rates: [83, 83], onTime: 10, passedOn: '2026-11-30' },
    };
    const rows = shiftRecordRows(records);
    expect(rows.map(({ id }) => id)).toEqual([FIRST_SHIFT_ID, 'water-market']);
    expect(rows[0]).toEqual({
      id: FIRST_SHIFT_ID, title: '老街首班', best: `最佳一班${SP}83% / 83%`, advanced: null, passedOn: '2026 年 11 月 30 日首次通过',
    });
    expect(rows[1]).toEqual({
      id: 'water-market', title: '渡口下午场', best: `最佳一班${SP}70% / 80%`, advanced: null, passedOn: '2026 年 12 月 5 日首次通过',
    });
  });

  it('没有成绩的关不列：每一关各自是否有成绩', () => {
    const rows = shiftRecordRows({ 'meal-rush': done });
    expect(rows.map(({ id }) => id)).toEqual(['meal-rush']);
  });

  it('进阶达标的加一句进阶达标，旧版本的成绩不加', () => {
    const [advanced] = shiftRecordRows({ 'rain-shift': { stretch: true, rates: [100, 100], onTime: 20 } });
    expect(advanced?.advanced).toBe(STR.challenge.advanced);
    const [old] = shiftRecordRows({ 'rain-shift': { stretch: true, rates: [100, 100], onTime: 20, previousVersion: true } });
    expect(old?.advanced).toBeNull();
  });

  it('旧成绩没有日期：写首次通过的日期未记录', () => {
    const [row] = shiftRecordRows({ [FIRST_SHIFT_ID]: done });
    expect(row?.passedOn).toBe('首次通过的日期未记录');
    expect(passedOnText(undefined)).toBe(STR.service.shiftPassedUnknown);
    expect(passedOnText('不是日期')).toBe(STR.service.shiftPassedUnknown);
  });

  it('最佳成绩的写法和地图册里题面卡上的一样：双高峰写午高峰和晚高峰，旧版本写旧版通关，其余写最佳一班', () => {
    expect(bestScoreText('double-peak', { stretch: false, rates: [75, 76], onTime: 140 })).toBe(`最佳成绩${SP}午高峰 75%${SP}晚高峰 76%`);
    expect(bestScoreText('water-market', { stretch: false, rates: [95, 96], onTime: 47, previousVersion: true })).toBe(`旧版通关${SP}95% / 96%`);
    expect(bestScoreText('rain-shift', done)).toBe(`最佳一班${SP}80% / 83%`);
    expect(bestScoreText('double-peak', { stretch: false, rates: [75, 76], onTime: 140 })).toBe(fmt(STR.challenge.best, { noon: 75, evening: 76 }));
  });

  it('关名取自词表里各关的题面', () => {
    for (const id of recordedShiftIds()) {
      const [row] = shiftRecordRows({ [id]: done });
      expect(row?.title).toBe(STR.challenge.stages[id].title);
    }
  });
});

/** 达成经营目标、装饰功能已开放的状态：一座站，片区还是一星。 */
function decoratedCity(): SimState {
  const state = withMoney(quietState());
  splitRuleSets(state);
  campaignOf(state).ending = { step: 0, days: 1, orders: 0 };
  return state;
}

describe('站点小卡里的屋顶装饰选项', () => {
  it('选项按撤下、盆栽、灯串、条纹遮阳棚、信号旗、风向袋、鸽笼、晾衣绳的顺序，名称取自词表', () => {
    const view = decorationView(decoratedCity(), 0, false);
    expect(view?.choices.map(({ id }) => id)).toEqual(['none', 'plants', 'lantern', 'awning', 'flag', 'windsock', 'dovecote', 'clothesline']);
    expect(view?.choices.map(({ label }) => label)).toEqual(['撤下装饰', '盆栽', '灯串', '条纹遮阳棚', '信号旗', '风向袋', '鸽笼', '晾衣绳']);
    expect(view?.selected).toBe('none');
  });

  it('没解锁：信号旗锁着，选项上写通过任意一关调度挑战后解锁，星级装饰照旧写要几星', () => {
    const view = decorationView(decoratedCity(), 0, false);
    const lock = (id: string): string | null | undefined => view?.choices.find((choice) => choice.id === id)?.locked;
    expect(lock('none')).toBeNull();
    expect(lock('flag')).toBe('通过任意一关调度挑战后解锁');
    expect(lock('plants')).toBe(fmt(STR.cityLife.decorationGate, { star: starNumeral(3) }));
    expect(lock('lantern')).toBe(fmt(STR.cityLife.decorationGate, { star: starNumeral(4) }));
    expect(lock('awning')).toBe(fmt(STR.cityLife.decorationGate, { star: starNumeral(5) }));
  });

  it('解锁了：信号旗放开，片区只有一星也能选，星级装饰不受影响', () => {
    const state = decoratedCity();
    expect(campaignOf(state).districts[0]?.star).toBe(1);
    const view = decorationView(state, 0, true);
    expect(view?.choices.find(({ id }) => id === 'flag')?.locked).toBeNull();
    expect(view?.choices.find(({ id }) => id === 'plants')?.locked).toBe(fmt(STR.cityLife.decorationGate, { star: starNumeral(3) }));
    campaignOf(state).districts[0]!.star = 5;
    const choices = decorationView(state, 0, true)?.choices ?? [];
    // 站长手册换来的三种装饰另看达成的项数，没有达成时锁着
    expect(choices.filter(({ locked }) => locked !== null).map(({ id }) => id)).toEqual(['windsock', 'dovecote', 'clothesline']);
    // 星级够了，信号旗还是要看成绩
    expect(decorationView(state, 0, false)?.choices.filter(({ locked }) => locked !== null).map(({ id }) => id)).toEqual(['flag', 'windsock', 'dovecote', 'clothesline']);
  });

  it('装了信号旗：选中的是它，换成别的或者撤下都行', () => {
    const state = decoratedCity();
    must(state, { type: 'decorateStation', station: 0, decoration: 'flag' });
    expect(decorationView(state, 0, true)?.selected).toBe('flag');
  });

  it('装饰功能没开放时没有这些选项', () => {
    expect(decorationView(withMoney(quietState()), 0, true)).toBeNull();
  });

  it('界面数据里带着这个状态：页面启动时读到成绩，给视图的参数就是解锁与否', () => {
    const state = decoratedCity();
    const choice = (flag: boolean | undefined) => computeUiData(state, flag === undefined ? DEFAULT_VIEW : { ...DEFAULT_VIEW, flagUnlocked: flag })
      ?.stations[0]?.decorations?.choices.find(({ id }) => id === 'flag')?.locked;
    expect(choice(undefined)).toBe(STR.cityLife.decorationFlagGate);
    expect(choice(false)).toBe(STR.cityLife.decorationFlagGate);
    expect(choice(true)).toBeNull();
  });
});
