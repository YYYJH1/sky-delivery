// 日程纸条返回的元素树：时间轴下面单独一行的段名，运力占用带和纸条跟着往下让，时钟有第二行时靠上放。
// 纸条变高，或者下面多出航线回放条时，在它们正下方的面板跟着往下让。挑战开班前，左下的面板让开左边的开班纸条。
// 这里核对的是元素的属性和样式表，不量页面上的框。
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STR } from '../src/content/strings.zh.ts';
import {
  BREAKFAST_LINE, BUSINESS_EXPANSION_V1, BUSINESS_LINES, BUSY_SEGMENTS, CROSS_DISTRICT_LINE, DAY_STEPS, EXPRESS_LINE, LARGE_ORDER_LINE, SOUTH_MARKET_FAIR, createState,
} from '../src/core/index.ts';
import { busyCells, nameWidth } from '../src/ui/schedule.ts';
import { challengePanel, routeStrip } from '../src/ui/state.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import type { UiData } from '../src/ui/view-model.ts';
import { campaignOf } from './campaign-helpers.ts';

interface Tag {
  readonly type: string;
  readonly props: Readonly<Record<string, unknown>>;
  /** 外面套着的元素，从外到里。 */
  readonly parents: readonly Tag[];
}

/** 日程纸条返回的元素树里的全部页面元素。遇到函数部件就调用它，Sheet 除外。 */
async function render(d: UiData): Promise<Tag[]> {
  const path = '../src/ui/components.tsx';
  const { Schedule } = (await import(/* @vite-ignore */ path)) as { Schedule: (props: { d: unknown }) => unknown };
  const tags: Tag[] = [];
  const walk = (node: unknown, parents: readonly Tag[]): void => {
    if (Array.isArray(node)) {
      node.forEach((item) => walk(item, parents));
      return;
    }
    if (node === null || typeof node !== 'object') return;
    const { type, props = {} } = node as { type?: unknown; props?: Record<string, unknown> };
    if (typeof type === 'string') {
      const tag = { type, props, parents };
      tags.push(tag);
      walk(props.children, [...parents, tag]);
    } else if (typeof type === 'function' && type.name !== 'Sheet') {
      walk((type as (value: unknown) => unknown)(props), parents);
    } else {
      walk(props.children, parents);
    }
  };
  challengePanel.value = null;
  walk(Schedule({ d }), []);
  return tags;
}

const hasClass = (tag: Tag, name: string): boolean => typeof tag.props.class === 'string' && tag.props.class.split(' ').includes(name);
const textOf = (node: unknown): string => (Array.isArray(node) ? node.map(textOf).join('') : typeof node === 'string' || typeof node === 'number' ? String(node) : '');

/** 纸条上要核对的数：时刻数字、段名、三角标记、画布的高、运力占用带和它的感应区。 */
async function readStrip(d: UiData) {
  const tags = await render(d);
  const pick = (type: string, name: string): Tag[] => tags.filter((tag) => tag.type === type && hasClass(tag, name));
  const svg = pick('svg', 'ruler')[0]!;
  const zone = pick('div', 'busy-zone')[0];
  return {
    digits: pick('text', 'tick-name').map((tag) => Number(tag.props.y)),
    names: pick('text', 'band-name').map((tag) => ({ text: textOf(tag.props.children), x: Number(tag.props.x), y: Number(tag.props.y), anchor: tag.props['text-anchor'] })),
    nowMark: String(pick('polygon', 'now-mark')[0]!.props.points),
    height: Number(svg.props.height),
    viewBox: String(svg.props.viewBox),
    cells: pick('rect', 'busy-cell').map((tag) => ({ y: Number(tag.props.y), height: Number(tag.props.height) })),
    frame: pick('rect', 'busy-frame').map((tag) => Number(tag.props.y)),
    label: pick('text', 'busy-label').map((tag) => Number(tag.props.y)),
    zoneTop: zone === undefined ? null : Number(/top:([\d.]+)px/.exec(String(zone.props.style))![1]),
  };
}

const WIDTH = 520;
const DIGITS = [57, 57, 57, 57, 57, 57];
const BUSY = busyCells(new Array<number>(BUSY_SEGMENTS).fill(40));

/** 第 900 步的原城经营局面的界面数据。时间轴下面没有段名。 */
function original(): UiData {
  const state = createState({ mode: 'campaign', seed: 2 });
  state.step = 900;
  return computeUiData(state)!;
}

/** 业务面板里第 index 条业务当天的一段，时刻取自内容表。 */
function businessLine(index: number) {
  const { tick, duration = 0 } = BUSINESS_LINES[index]!;
  return { line: index, mark: { at: tick / DAY_STEPS, endAt: (tick + duration) / DAY_STEPS, text: STR.business.lines[index]! } };
}

type Key = 'express' | 'cross' | 'fair' | 'large';

const NAMES: Readonly<Record<Key, string>> = {
  express: STR.business.lines[EXPRESS_LINE]!,
  cross: STR.business.lines[CROSS_DISTRICT_LINE]!,
  fair: STR.southFair.entry,
  large: STR.business.lines[LARGE_ORDER_LINE]!,
};

/** 换掉业务面板和赶集，造出当天有 keys 这几样的局面。 */
function withMarks(d: UiData, keys: readonly Key[]): UiData {
  const lines = [...(keys.includes('express') ? [businessLine(EXPRESS_LINE)] : []), ...(keys.includes('cross') ? [businessLine(CROSS_DISTRICT_LINE)] : [])];
  const expansion = { offer: keys.includes('large') ? { marker: BUSINESS_EXPANSION_V1.large.tick / DAY_STEPS } : null, eventMark: null, notices: [] };
  const mark = keys.includes('fair') ? { at: SOUTH_MARKET_FAIR.ticks.early / DAY_STEPS, name: NAMES.fair, label: NAMES.fair } : null;
  return { ...d, businessPanel: { lines, expansion }, southFair: { mark } } as unknown as UiData;
}

describe('时间轴下面没有段名时', () => {
  it('数字在 57，没有运力占用带时画布高 62', async () => {
    const strip = await readStrip({ ...original(), busy: null });
    expect(strip.digits).toEqual(DIGITS);
    expect(strip.height).toBe(62);
    expect(strip.viewBox).toBe(`0 0 ${WIDTH} 62`);
    expect(strip.cells).toHaveLength(0);
    expect(strip.zoneTop).toBeNull();
    expect(strip.names.every((name) => name.y === 13)).toBe(true);
  });

  it('有运力占用带时画布高 71，带在 61，感应区的上边在 58', async () => {
    const strip = await readStrip({ ...original(), busy: BUSY });
    expect(strip.digits).toEqual(DIGITS);
    expect(strip.height).toBe(71);
    expect(strip.viewBox).toBe(`0 0 ${WIDTH} 71`);
    expect(strip.cells).toHaveLength(BUSY_SEGMENTS);
    expect(strip.cells.every((cell) => cell.y === 61)).toBe(true);
    expect(strip.frame).toEqual([61.5]);
    expect(strip.label).toEqual([68]);
    expect(strip.zoneTop).toBe(58);
    expect(strip.names.every((name) => name.y === 13)).toBe(true);
  });

  it('早餐这样序号不大于 3 的业务仍写在时间轴上方，不多出下面一行', async () => {
    const d = { ...original(), busy: BUSY, businessPanel: { lines: [businessLine(BREAKFAST_LINE)] } } as unknown as UiData;
    const strip = await readStrip(d);
    const name = strip.names.find((item) => item.text === STR.business.lines[BREAKFAST_LINE])!;
    expect(name).toMatchObject({ y: 13, anchor: 'middle' });
    expect(strip.height).toBe(71);
    expect(strip.zoneTop).toBe(58);
  });
});

describe('时间轴下面单独一行段名', () => {
  const CASES: readonly (readonly [string, readonly Key[]])[] = [
    ['急送', ['express']],
    ['跨片区专线', ['cross']],
    ['赶集', ['fair']],
    ['一次性大单', ['large']],
    ['急送、跨片区专线、赶集和一次性大单', ['express', 'cross', 'fair', 'large']],
  ];

  it.each(CASES)('写%s：名字在时刻数字下面，带和纸条跟着往下让', async (_, keys) => {
    const expected = keys.map((key) => NAMES[key]);
    for (const busy of [null, BUSY]) {
      const d = { ...original(), busy };
      const before = await readStrip(d);
      const after = await readStrip(withMarks(d, keys));
      // 时刻数字和当前时刻的三角标记不动
      expect(after.digits).toEqual(DIGITS);
      expect(after.nowMark).toBe(before.nowMark);
      const lower = after.names.filter((name) => name.y > 57);
      expect(lower.map((name) => name.text).sort()).toEqual([...expected].sort());
      for (const name of lower) {
        expect(name.anchor).toBe('start');
        expect(name.y - 57, name.text).toBeGreaterThanOrEqual(14);
        expect(after.height, name.text).toBeGreaterThanOrEqual(name.y + 3);
        expect(name.x, name.text).toBeGreaterThanOrEqual(0);
        expect(name.x + nameWidth(name.text), name.text).toBeLessThanOrEqual(WIDTH);
      }
      const spans = lower.map((name) => ({ from: name.x, to: name.x + nameWidth(name.text) }));
      expect(spans.every((a, i) => spans.every((b, j) => i >= j || a.to <= b.from || b.to <= a.from)), JSON.stringify(lower)).toBe(true);
      expect(after.viewBox).toBe(`0 0 ${WIDTH} ${after.height}`);
      if (busy === null) {
        expect(after.cells).toHaveLength(0);
        expect(after.zoneTop).toBeNull();
        continue;
      }
      const top = after.cells[0]!.y;
      expect(after.cells).toHaveLength(BUSY_SEGMENTS);
      expect(after.cells.every((cell) => cell.y === top)).toBe(true);
      for (const name of lower) expect(top - name.y, name.text).toBeGreaterThanOrEqual(3);
      expect(after.height).toBeGreaterThanOrEqual(top + after.cells[0]!.height);
      expect(after.frame).toEqual([top + 0.5]);
      expect(after.label).toEqual([top + after.cells[0]!.height - 1]);
      expect(after.zoneTop).toBe(top - 3);
    }
  });

  it('赶集的名字仍在带悬停说明的那一组里', async () => {
    const tags = await render(withMarks(original(), ['fair']));
    const name = tags.find((tag) => tag.type === 'text' && textOf(tag.props.children) === NAMES.fair)!;
    const group = name.parents.at(-1)!;
    expect(group.props['data-part']).toBe('south-fair-mark');
    expect(tags.some((tag) => tag.type === 'title' && tag.parents.at(-1) === group)).toBe(true);
  });
});

describe('时钟下面有第二行时整块靠上放', () => {
  /** 时钟这一块的类名，和它下面的行数。 */
  async function clockOf(d: UiData): Promise<{ classes: string[]; lines: number }> {
    const tags = await render(d);
    const clock = tags.find((tag) => tag.type === 'div' && hasClass(tag, 'clock'))!;
    const lines = tags.filter((tag) => hasClass(tag, 'market-clock') && tag.parents.at(-1) === clock);
    return { classes: String(clock.props.class).split(' '), lines: lines.length };
  }

  it('原城只有一行，没有 two-line', async () => {
    expect(await clockOf(original())).toEqual({ classes: ['clock'], lines: 0 });
  });

  it('水乡的集市开放后多一行集市时段，带 two-line', async () => {
    const state = createState({ mode: 'campaign', seed: 2, city: 'waterTown' });
    expect(await clockOf(computeUiData(state)!)).toEqual({ classes: ['clock'], lines: 0 });
    campaignOf(state).districts[1]!.open = true;
    const d = computeUiData(state)!;
    expect(d.marketBand).not.toBeNull();
    expect(await clockOf(d)).toEqual({ classes: ['clock', 'two-line'], lines: 1 });
  });

  it('山城每天定时限飞，多一行限飞时段，带 two-line', async () => {
    const d = computeUiData(createState({ mode: 'campaign', seed: 2, city: 'mountain' }))!;
    expect(d.dailyAirspace).not.toBeNull();
    expect(await clockOf(d)).toEqual({ classes: ['clock', 'two-line'], lines: 1 });
  });
});

describe('纸条正下方的面板按纸条的下沿往下让', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    routeStrip.value = null;
  });

  /** 三份样式表，去掉注释。 */
  const CSS = ['style.css', 'shell.css', 'tutorial.css'].map((file) => readFileSync(new URL(`../src/ui/${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');

  /** 选择器里有 selector 这一条的全部声明，写在几处时接在一起。 */
  function rules(selector: string): string {
    return [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.split(',').some((part) => part.trim() === selector)).map((m) => m[2]!).join('\n');
  }

  type Measured = { props: { onSize: (size: { w: number; h: number }) => void } };

  /** 样式表里写着的一个数，没有这样写时是 NaN。 */
  const px = (pattern: RegExp, text: string): number => Number(pattern.exec(text)?.[1]);

  /** 记下写到 #hud 上的变量。 */
  function recordHud(): string[] {
    const written: string[] = [];
    vi.stubGlobal('document', { getElementById: (id: string) => ({ style: { setProperty: (name: string, value: string) => written.push(`#${id} ${name}: ${value}`) } }) });
    return written;
  }

  it('纸条量出大小之后，把下沿的位置写进 --strip-bottom', async () => {
    const path = '../src/ui/components.tsx';
    const { Schedule } = (await import(/* @vite-ignore */ path)) as { Schedule: (props: { d: unknown }) => { props: { children: Measured[] } } };
    challengePanel.value = null;
    const strip = Schedule({ d: original() }).props.children[0]!;
    const written = recordHud();
    strip.props.onSize({ w: 748, h: 85 });
    strip.props.onSize({ w: 748, h: 101 });
    expect(written).toEqual(['#hud --strip-bottom: 105px', '#hud --strip-bottom: 121px']);
    // 20 是 .tc 的上边距
    expect(rules('.tc')).toMatch(/padding-top: 20px;/);
  });

  it('航线回放条量出大小之后，把高度写进 --replay-height。它开着时，那一列的下沿再加上它的高度和中间的间隔', async () => {
    const path = '../src/ui/ticket-panels.tsx';
    const { RouteReplayStrip } = (await import(/* @vite-ignore */ path)) as { RouteReplayStrip: () => Measured };
    routeStrip.value = { title: '', stations: [], legend: '' };
    const written = recordHud();
    RouteReplayStrip().props.onSize({ w: 900, h: 116.4 });
    expect(written).toEqual(['#hud --replay-height: 116.4px']);
    expect(rules('#hud')).toMatch(/--column-bottom: var\(--strip-bottom, 105px\);/);
    const gap = px(/--column-bottom: calc\(var\(--strip-bottom, 105px\) \+ (\d+)px \+ var\(--replay-height, 0px\)\);/, rules('#hud:has(.route-strip)'));
    expect(gap).toBe(px(/gap: (\d+)px;/, rules('.tc')));
  });

  it('白板开着时，回放条的右端停在让到左边的小票那条线上，不伸到白板底下', () => {
    const beside = px(/padding-right: (\d+)px;/, rules('.rt.beside'));
    // 回放条在窗口正中，两边各留这么多
    expect(px(/max-width: min\(900px, calc\(100vw \/ var\(--s\) - (\d+)px\)\);/, rules('#hud:has(> .rm.open:not(.plan)) .route-strip'))).toBe(2 * beside);
  });

  it('分时预案从那一列的下沿开始放', () => {
    expect(rules('.rm.open.plan')).toMatch(/top: calc\(\(var\(--column-bottom\) \+ \d+px\) \* var\(--s\)\);/);
  });

  // 顶边和内容的高度上限按同一个下沿算。内容再长，滚动的部分也只到上限，面板的底边不出窗口。
  // outside 是面板在滚动内容以外占的高度，标题行和边框，在 1920 × 1080 的页面上量得，向上取整
  it.each([
    ['让到白板左边的小票', '.rt.beside', '.beside .long-ticket.scrolls', '--column-bottom', 0],
    ['让到分时预案左边的小票', '.rt.beside-dispatcher', '.beside-dispatcher .long-ticket.scrolls', '--column-bottom', 0],
    ['地图册', '.map-picker-corner', '.map-album-content', '--strip-bottom', 55],
    ['存档页', '.save-panel-corner', '.save-panel-scroll', '--strip-bottom', 49],
    ['新手指南', '.tutorial-guide-corner', '.tutorial-guide-content', '--strip-bottom', 55],
  ] as const)('%s：内容再长，底边也在窗口里', (_, corner, body, bottom, outside) => {
    const above = px(new RegExp(`padding-top: calc\\(var\\(${bottom}(?:, \\d+px)?\\) \\+ (\\d+)px\\);`), rules(corner));
    const below = px(new RegExp(`max-height: calc\\(max\\(100vh, 720px\\) / var\\(--s\\) - var\\(${bottom}(?:, \\d+px)?\\) - (\\d+)px\\);`), rules(body));
    const [, top = 0, foot = top] = (/[^-]padding: (\d+)px \d+px(?: (\d+)px)?;/.exec(rules(body)) ?? []).map(Number);
    const padding = rules(body).includes('box-sizing: border-box;') ? 0 : top + foot;
    expect(above).toBeGreaterThanOrEqual(3);
    expect(below - above - outside - padding).toBeGreaterThanOrEqual(0);
  });

  it('成就：清单的高度上限跟着面板的顶边走，底边也在窗口里', () => {
    expect(rules('.handbook-corner')).toMatch(/--handbook-top: max\(160px, calc\(var\(--strip-bottom, 105px\) \+ \d+px\)\);\s*padding-top: var\(--handbook-top\);/);
    expect(px(/max-height: max\(260px, calc\(max\(100vh, 720px\) \/ var\(--s\) - var\(--handbook-top\) - (\d+)px\)\);/, rules('.handbook-body'))).toBeGreaterThanOrEqual(55);
  });

  it('制作人员页：顶边和许可全文的高度上限都跟着纸条的下沿走', () => {
    expect(rules('.credits-corner')).toMatch(/padding-top: calc\(var\(--strip-bottom, \d+px\) \+ \d+px\);/);
    expect(rules('.credits-panel')).toMatch(/--credits-above: calc\(var\(--strip-bottom, \d+px\) \+ \d+px\);/);
  });

  it('菜单里的大面板开着时，右边的小票和白板不显示', () => {
    const hidden = /([^{}]+)\{\s*visibility: hidden;\s*\}/.exec(CSS.slice(CSS.indexOf('#hud:has(')))?.[1] ?? '';
    for (const corner of ['map-picker', 'save-panel', 'tutorial-guide', 'handbook', 'credits']) expect(hidden).toContain(`> .${corner}-corner`);
    expect(hidden).toContain('> :is(.rt, .rm)');
  });

  it('标题画面上没有纸条，从那里打开的面板用后备值', () => {
    expect(rules('.title-layer ~ .menu-corner')).toMatch(/--strip-bottom: initial;/);
  });

  it('挑战开班前，改装单和分时调度从开班纸条的右边开始放', () => {
    const start = px(/#hud:has\(> \.challenge-corner > \[data-part="challenge-prep"\]\) \.bl-stack > :is\(\.upgrades, \.dispatcher\) \{\s*margin-left: (\d+)px;/, CSS);
    expect(start).toBeGreaterThan(px(/width: (\d+)px;/, rules('.challenge-paper')));
  });
});
