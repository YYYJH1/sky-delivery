// 试玩版的结束页：小票上写什么，停下之后再打开不结算离开期间的进账，导出存档码，最后一张日结小票和结束页的先后，屋顶标注让开一直在屏幕上的纸。
// 页面的样子在浏览器里看，这里测它用到的判断和数字。组件只看源码里的接线。
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STR } from '../src/content/strings.ts';
import { DAY_STEPS, createState, dayOf } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { MemoryStore } from '../src/save/index.ts';
import { layoutRoofLabels, rectsOverlap } from '../src/ui/map-layout.ts';
import { createSavePanelFlow } from '../src/ui/save-panel-flow.ts';
import { savePanel } from '../src/ui/state.ts';
import { WALL } from './save-helpers.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  savePanel.value = null;
});

/** 界面的一份源码，去掉注释。 */
const source = (name: string): string =>
  readFileSync(new URL(`../src/ui/${name}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/** 按试玩版或完整版重新载入一遍。版本在载入时定下，所以两个版本的模块不能混用。上面静态引入的是完整版的一套。 */
async function load(demo: boolean) {
  vi.resetModules();
  vi.stubGlobal('__SKY_DEMO__', demo);
  return {
    save: await import('../src/save/index.ts'),
    boot: await import('../src/ui/boot.ts'),
    end: await import('../src/ui/demo-end.ts'),
    view: await import('../src/ui/view-model.ts'),
    auto: await import('../tools/autoplay-lib.ts'),
  };
}
type Loaded = Awaited<ReturnType<typeof load>>;

/** 均衡玩法经营 days 个游戏日，每 1 分钟操作一次。 */
function play({ auto }: Loaded, days: number, onStep: (state: SimState) => void = () => {}): SimState {
  return auto.playGame('balanced', 42, { days, clickDelay: 10, decideEvery: 600, expanded: true, dailyRewards: true, newCareer: true, onStep }).state;
}

/** 走到试玩结束的那次日结。 */
function playToEnd(loaded: Loaded): SimState {
  let count = 0;
  const finished: boolean[] = [];
  play(loaded, 8, (state) => {
    if ((state.campaign?.days.length ?? 0) === count) return;
    count = state.campaign!.days.length;
    finished.push(loaded.end.demoFinished(state));
  });
  const days = finished.indexOf(true) + 1;
  expect(days).toBeGreaterThan(0);
  return play(loaded, days);
}

describe('结束页的小票', () => {
  it('这一局还没有结束时没有内容', async () => {
    const demo = await load(true);
    expect(demo.end.demoEndView(demo.boot.newCampaign(42))).toBeNull();
    expect(demo.end.demoEndView(play(demo, 2))).toBeNull();
  });

  it('经营天数、送达和取消的单数、准时率和开通片区的星级，与日结记录一致', async () => {
    const demo = await load(true);
    const state = playToEnd(demo);
    const { days } = state.campaign!;
    const total = (key: 'onTime' | 'late' | 'cancelled'): number => days.reduce((sum, day) => sum + day[key], 0);
    // 这一局有退单，准时率的分母要算上它们
    expect(total('cancelled')).toBeGreaterThan(0);
    const rate = Math.floor((100 * total('onTime')) / (total('onTime') + total('late') + total('cancelled')));
    const stars = days.at(-1)!.districts.map((line) => line.star);
    expect(stars).toHaveLength(2);
    expect(demo.end.demoEndView(state)).toEqual({
      days: `经营 ${days.length} 天`,
      orders: `送达 ${total('onTime') + total('late')} 单　取消 ${total('cancelled')} 单`,
      onTime: `准时率 ${rate}%（取消的订单算未准时）`,
      districts: [{ name: '老街', star: stars[0] }, { name: '写字楼区', star: stars[1] }],
    });
  });

  it('一单也没有完成时准时率写 0', async () => {
    const demo = await load(true);
    const state = playToEnd(demo);
    for (const day of state.campaign!.days) Object.assign(day, { resolved: 0, onTime: 0, late: 0, cancelled: 0 });
    expect(demo.end.demoEndView(state)).toMatchObject({ orders: '送达 0 单　取消 0 单', onTime: '准时率 0%（取消的订单算未准时）' });
  });
});

describe('试玩的最后一天', () => {
  /** 结束那一局每一步的读数，和这一天里第一次为最后一天时的状态。 */
  async function lastDay() {
    const demo = await load(true);
    const end = playToEnd(demo);
    const day = end.campaign!.days.at(-1)!.day;
    const marks: { day: number; step: number; last: boolean; finished: boolean }[] = [];
    let first: SimState | null = null;
    play(demo, day + 1, (state) => {
      const last = demo.end.demoLastDay(state);
      marks.push({ day: dayOf(state.step), step: state.step, last, finished: demo.end.demoFinished(state) });
      if (last && first === null) first = structuredClone(state);
    });
    return { demo, end, day, marks, first: first as unknown as SimState };
  }

  it('结束的日结所在的那一天，从早上起一直为 true，之前的日子和结束之后都是 false', async () => {
    const { demo, end, day, marks } = await lastDay();
    expect(demo.end.demoFinished(end)).toBe(true);
    expect(demo.end.demoLastDay(end)).toBe(false);
    // 日结在下一天的第一步里做，那一步开始前还没有记录，不看它
    const before = marks.filter((mark) => mark.step < (day + 1) * DAY_STEPS);
    expect(before.filter((mark) => mark.day === day).length).toBeGreaterThan(DAY_STEPS - 2);
    expect(before.filter((mark) => mark.day === day).every((mark) => mark.last)).toBe(true);
    expect(before.filter((mark) => mark.day < day).some((mark) => mark.last)).toBe(false);
    // 两件事做到的那天晚上的日结不结束
    expect(before.some((mark) => mark.finished)).toBe(false);
  });

  it('界面数据只在试玩版里带上最后一天', async () => {
    const { first } = await lastDay();
    expect((await load(true)).view.computeUiData(structuredClone(first))!.demoLastDay).toBe(true);
    expect((await load(false)).view.computeUiData(structuredClone(first))!.demoLastDay).toBe(false);
  });

  it('提醒和「配送数据」在同一行，高峰纸条和服务页在它下面', () => {
    const components = source('components.tsx');
    const line = components.indexOf('part="demo-last-day"');
    const row = components.lastIndexOf('class="tl-line"', line);
    expect(components.slice(row - 40, row)).toContain('challenge ? null');
    expect(components.indexOf('data-part="service-score"', row)).toBeLessThan(line);
    expect(components.slice(line - 120, line)).toContain('!d.demoLastDay ? null');
    expect(components.slice(row, line)).not.toContain('</div>');
    expect(components.indexOf('<LivePanel d={d} />')).toBeGreaterThan(line);
  });
});

describe('停在最后一次日结', () => {
  /** 把这份状态存成主档，八小时之后重新打开。 */
  async function reopen({ save, boot }: Loaded, state: SimState) {
    const store = new save.MemoryStore();
    expect((await save.saveGame(store, state, WALL)).ok).toBe(true);
    return boot.boot(store, WALL + 8 * 3_600_000, { seed: 1 });
  }

  it('再打开不结算离开期间的进账，同一份存档在完整版里照常结算', async () => {
    const demo = await load(true);
    const state = playToEnd(demo);
    const money = state.campaign!.money;
    const again = await reopen(demo, structuredClone(state));
    expect(again.away).toBeNull();
    expect(again.state.campaign!.money).toBe(money);
    const continued = await reopen(await load(false), structuredClone(state));
    expect(continued.away!.amount).toBeGreaterThan(0);
    expect(continued.state.campaign!.money).toBe(money + continued.away!.amount);
  });

  it('试玩版里还没有结束的一局照常结算', async () => {
    const demo = await load(true);
    const state = play(demo, 2);
    const money = state.campaign!.money;
    const again = await reopen(demo, state);
    expect(again.away!.amount).toBeGreaterThan(0);
    expect(again.state.campaign!.money).toBe(money + again.away!.amount);
  });

  it('暂停的来源一直不放开，停下之后不再推进，回到页面也不进账', () => {
    const game = source('game.ts');
    expect(game).toContain('lastDay = DEMO && challenge === null && demoFinished(game);');
    expect(game).toContain("if (lastDay) hold('demoEnd');");
    expect(game).not.toContain("release('demoEnd'");
    expect(game).toContain('if (demoEnd.peek() !== null) return;');
    expect(game).toContain('if (titleOpen.peek() || demoEnd.peek() !== null) return;');
  });
});

describe('结束页的导出存档码', () => {
  function setup(store: MemoryStore = new MemoryStore(), copied = true) {
    const game = createState({ mode: 'campaign', seed: 12 });
    const copyCode = vi.fn(async (_code: string) => copied);
    const flow = createSavePanelFlow({
      city: 'original', career: 1, game, store, namespace: undefined,
      waterTownUnlocked: () => false,
      freshState: () => game,
      now: () => WALL,
      currentAuto: () => ({ auto: { step: game.step, savedAt: WALL }, status: 'saved' }),
      saveNow: async () => undefined,
      prepareReplacement: async () => true,
      resumeAfterFailure: () => undefined,
      enterCity: () => undefined,
      continueCity: () => undefined,
      copyCode,
    });
    return { flow, copyCode };
  }
  /** 多等一会儿，本来不该发生的导出这时早该发生了。 */
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 100));
  const loaded = () => expect.poll(() => savePanel.peek()?.loading).toBe(false);
  /** 第一次读取卡住，放开之前后面的读取照常。 */
  function slowFirstRead() {
    let release = (): void => {};
    let held: Promise<void> | null = new Promise<void>((resolve) => { release = resolve; });
    const store = new (class extends MemoryStore {
      override async get(key: string): Promise<string | null> {
        const wait = held;
        held = null;
        await wait;
        return super.get(key);
      }
    })();
    return { store, release: () => release() };
  }

  it('存档页载入完才导出，只导出一次，复制成功时说一声', async () => {
    const slow = slowFirstRead();
    const { flow, copyCode } = setup(slow.store);
    flow.openExport();
    await settle();
    expect(savePanel.peek()).toMatchObject({ mode: 'saves', loading: true });
    expect(copyCode).not.toHaveBeenCalled();
    slow.release();
    await expect.poll(() => savePanel.peek()?.message).toBe(STR.savePanel.copied);
    await settle();
    expect(copyCode).toHaveBeenCalledOnce();
    expect(savePanel.peek()?.code).toBeNull();
  });

  it('复制不了时把存档码给玩家手动复制', async () => {
    const { flow, copyCode } = setup(new MemoryStore(), false);
    flow.openExport();
    await expect.poll(() => savePanel.peek()?.code ?? '').not.toBe('');
    expect(savePanel.peek()?.code).toBe(copyCode.mock.calls[0]![0]);
  });

  it('载入途中关掉面板重开过，迟到的载入不会导出', async () => {
    const slow = slowFirstRead();
    const { flow, copyCode } = setup(slow.store);
    flow.openExport();
    flow.close();
    flow.open();
    await loaded();
    slow.release();
    await settle();
    expect(copyCode).not.toHaveBeenCalled();
  });

  it('载入途中换了城市，迟到的载入不会导出', async () => {
    const slow = slowFirstRead();
    const { flow, copyCode } = setup(slow.store);
    flow.openExport();
    flow.command({ type: 'city', city: 'waterTown' });
    await loaded();
    slow.release();
    await settle();
    expect(savePanel.peek()).toMatchObject({ selected: 'waterTown', message: null });
    expect(copyCode).not.toHaveBeenCalled();
  });

  it('面板本来开着时什么也不做', async () => {
    const { flow, copyCode } = setup();
    flow.open();
    await loaded();
    flow.openExport();
    await settle();
    expect(copyCode).not.toHaveBeenCalled();
  });
});

describe('最后一张日结小票和结束页', () => {
  it('五个按钮各有一句说明，写在按钮列下面，跟着选中的按钮换', () => {
    const page = source('demo-end-screen.tsx');
    const items = [...page.matchAll(/\{ part: '(demo-end-[a-z-]+)', text: [^\n]*?, hint: hints\.(\w+), run: /g)].map(([, part, hint]) => [part, hint]);
    expect(items).toEqual([['demo-end-lunch', 'lunch'], ['demo-end-first-shift', 'firstShift'], ['demo-end-export', 'exportCode'],
      ['demo-end-new-game', 'newGame'], ['demo-end-title', 'title']]);
    expect(Object.keys(STR.demo.end.hints)).toEqual(items.map(([, hint]) => hint));
    expect(page).toContain('data-part="demo-end-hint">{items[index]?.hint}</p>');
  });

  it('小票收起之后换成结束页，标题画面盖过结束页', () => {
    expect(source('components.tsx')).toMatch(/if \(titleOpen\.value\) return <TitleLayer \/>;\s*if \(demoEnd\.value !== null && !dayEndOpen\.value\) return <DemoEndLayer \/>;/);
  });

  it('不给「查看写字楼区」，说明照写，午餐练习的按钮照常出现', () => {
    const ticket = source('ticket-panels.tsx');
    expect(ticket).toContain('const last = demoEnd.value !== null;');
    expect(ticket).toContain('{e.officeReview === null || last ? null : (');
    expect(ticket).toContain('{lunchOffer.value && (!e.officeReview || last) ? (');
    // 说明那一段不受影响
    expect(ticket).toContain('{e.officeReview === null ? null : (');
  });
});

describe('屋顶标注让开一直在屏幕上的纸', () => {
  it('候选屋顶的标注不压住左上角高峰进行中的实时结果', () => {
    const parts = /const LABEL_OBSTACLES = \[([^\]]*)\]/.exec(source('game.ts'))?.[1] ?? '';
    for (const part of ['ticket', 'service-score', 'demo-last-day', 'live', 'schedule', 'build-mode', 'last-station-slot']) expect(parts).toContain(`'${part}'`);
    const live = { x: 24, y: 160, w: 240, h: 90 };
    const bounds = { x: 0, y: 0, w: 1920, h: 1080 };
    // 屋顶紧挨着实时结果的下沿，正下方是另一个候选屋顶，标注只好往上放，正好压住实时结果
    const inputs = [
      { roof: 1, box: { x: 90, y: 258, w: 80, h: 50 }, lines: ['建站 ¥900'], ok: true },
      { roof: 2, box: { x: 90, y: 312, w: 80, h: 50 }, lines: ['建站 ¥900'], ok: true },
    ];
    expect(layoutRoofLabels(inputs, [], bounds, 15).some((label) => rectsOverlap(label, live))).toBe(true);
    const placed = layoutRoofLabels(inputs, [live], bounds, 15);
    expect(placed).toHaveLength(2);
    expect(placed.some((label) => rectsOverlap(label, live))).toBe(false);
  });
});
