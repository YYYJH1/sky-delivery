// 航线回放的界面：高峰小结底部的「航线回放」，地图上方的回放条（重播、关闭、画到的时刻、各站的趟数和单数），
// 配送数据里列出的最近几场高峰，以及 game.ts 里打开、重播、关闭的接法。部件是 Preact 元素树，不开浏览器就能读。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { BASE_COLORS } from '../src/content/palette.ts';
import { DAY_STEPS, step } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { recentRoutePeaks, routeReplay, routeReplayView } from '../src/ui/route-replay.ts';
import { actions, mapFailed, routeClock, routeStrip, summaryPhase } from '../src/ui/state.ts';
import { latestSummary, summaryTicket } from '../src/ui/tickets.ts';
import type { UiData } from '../src/ui/view-model.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import { playGame } from '../tools/autoplay-lib.ts';

/** 部件是 .tsx，测试用的 tsconfig 没有 jsx 设置，不能静态引用，用变量路径在运行时载入。 */
const PANEL_PATH = '../src/ui/ticket-panels.tsx';
const { RouteReplayStrip, SummaryTicket } = (await import(/* @vite-ignore */ PANEL_PATH)) as {
  RouteReplayStrip: () => unknown;
  SummaryTicket: (props: { d: UiData }) => unknown;
};

type Props = Record<string, unknown> & { 'data-part'?: string; onClick?: () => void; style?: Record<string, string>; class?: string };
interface Host {
  readonly type: string;
  readonly props: Props;
}

/** 展开函数部件（纸 Sheet 除外），收集宿主元素和文字。 */
function walkTree(root: unknown): { hosts: Host[]; texts: string[] } {
  const hosts: Host[] = [];
  const texts: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (typeof node === 'string' || typeof node === 'number') {
      texts.push(String(node));
    } else if (node !== null && typeof node === 'object') {
      const { type, props } = node as { type?: unknown; props?: Props };
      const own = props ?? {};
      if (typeof type === 'string') hosts.push({ type, props: own });
      else if (typeof own.part === 'string') hosts.push({ type: 'Sheet', props: { 'data-part': own.part } });
      if (typeof type === 'function' && type.name !== 'Sheet') walk((type as (value: unknown) => unknown)(own));
      else walk(own.children);
    }
  };
  walk(root);
  return { hosts, texts };
}

const part = (hosts: readonly Host[], name: string): Host | undefined => hosts.find((host) => host.props['data-part'] === name);
const GAP = '　';

const UI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui');
/** 去掉注释的界面源码。 */
const code = (name: string): string => readFileSync(join(UI, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

// 第 5 天（从 0 数）午高峰小结刚生成的时候：这一场和前一天的订单都还在状态里
const played = playGame('balanced', 42, { days: 5 }).state;
const state: SimState = structuredClone(played);
while (state.step < 5 * DAY_STEPS + 1801) step(state);
const data = computeUiData(state) as UiData;

afterEach(() => {
  routeStrip.value = null;
  routeClock.value = '';
  summaryPhase.value = 'closed';
  mapFailed.value = false;
  actions.openRoutes = () => undefined;
  actions.replayRoutes = () => undefined;
  actions.closeRoutes = () => undefined;
});

describe('高峰小结底部的「航线回放」', () => {
  it('小结的数据里有这个按钮的文字，点它打开这一场的回放，下标是这一场在小结记录里的位置', () => {
    expect(data.summary).toMatchObject({ openRoutes: '航线回放', title: '午高峰小结' });
    summaryPhase.value = 'open';
    const opened: number[] = [];
    actions.openRoutes = (index) => opened.push(index);
    const { hosts, texts } = walkTree(SummaryTicket({ d: data }));
    const button = part(hosts, 'summary-routes');
    expect(button?.type).toBe('button');
    expect(texts).toContain('航线回放');
    button?.props.onClick?.();
    expect(opened).toEqual([data.summary!.index]);
    // 按钮在底部的操作区，与「调度设置」「继续」并列，「继续」仍是主按钮
    const names = hosts.flatMap((host) => (host.props['data-part'] === undefined ? [] : [host.props['data-part']]));
    expect(names.indexOf('summary-routes')).toBeLessThan(names.indexOf('summary-board'));
    expect(names.indexOf('summary-board')).toBeLessThan(names.indexOf('summary-continue'));
    expect(part(hosts, 'summary-continue')?.props.class).toBe('primary');
  });

  it('订单已被移出（小结的数据里没有这个按钮）或者地图画不出来时不显示', () => {
    summaryPhase.value = 'open';
    const withoutRoutes = { ...data, summary: { ...data.summary!, openRoutes: null } } as UiData;
    expect(part(walkTree(SummaryTicket({ d: withoutRoutes })).hosts, 'summary-routes')).toBeUndefined();
    mapFailed.value = true;
    expect(part(walkTree(SummaryTicket({ d: data })).hosts, 'summary-routes')).toBeUndefined();
    mapFailed.value = false;
    expect(part(walkTree(SummaryTicket({ d: data })).hosts, 'summary-routes')).toBeDefined();
  });

  it('小结的版式数据按「订单还在状态里」决定有没有这个按钮：默认没有，给了 routes 才有，订单取不全时最近的小结也没有', () => {
    const peaks = state.campaign!.peaks;
    const index = peaks.length - 1;
    expect(summaryTicket(peaks[index]!, index, true).openRoutes).toBeNull();
    expect(summaryTicket(peaks[index]!, index, true, null, undefined, true).openRoutes).toBe('航线回放');
    expect(latestSummary(state, true)?.openRoutes).toBe('航线回放');
    // 把这场高峰前半段的订单移出，订单取不全
    const missing = structuredClone(state);
    const cut = missing.orders.findIndex((order) => order.tOrder >= 5 * DAY_STEPS + 700);
    missing.orderBase += cut;
    missing.orders.splice(0, cut);
    expect(latestSummary(missing, true)).toMatchObject({ openRoutes: null, title: '午高峰小结' });
    expect(computeUiData(missing)?.routePeaks.map((entry) => entry.index)).not.toContain(index);
  });

  it('小结收起或只露出标题的时候没有这个按钮', () => {
    for (const phase of ['closed', 'peek'] as const) {
      summaryPhase.value = phase;
      expect(part(walkTree(SummaryTicket({ d: data })).hosts, 'summary-routes')).toBeUndefined();
    }
  });
});

describe('地图上方的回放条', () => {
  const replay = routeReplay(state, state.campaign!.peaks.at(-1)!)!;
  const view = routeReplayView(replay);

  it('没有回放时什么也不画', () => {
    expect(RouteReplayStrip()).toBeNull();
  });

  it('标题、画到的时刻、「重播」和「关闭」两个按钮', () => {
    routeStrip.value = view;
    routeClock.value = '12:05';
    const { hosts, texts } = walkTree(RouteReplayStrip());
    expect(part(hosts, 'route-title')?.type).toBe('strong');
    expect(texts).toContain(view.title);
    expect(view.title).toBe('第 6 天午高峰航线');
    expect(texts).toContain('12:05');
    const restart = part(hosts, 'route-restart');
    const close = part(hosts, 'route-close');
    expect([restart?.type, close?.type]).toEqual(['button', 'button']);
    expect(texts).toEqual(expect.arrayContaining(['重播', '关闭']));
    const calls: string[] = [];
    actions.replayRoutes = () => calls.push('replay');
    actions.closeRoutes = () => calls.push('close');
    const again = walkTree(RouteReplayStrip()).hosts;
    part(again, 'route-restart')?.props.onClick?.();
    part(again, 'route-close')?.props.onClick?.();
    expect(calls).toEqual(['replay', 'close']);
  });

  it('时刻文字跟着信号变', () => {
    routeStrip.value = view;
    routeClock.value = '11:30';
    expect(walkTree(RouteReplayStrip()).texts).toContain('11:30');
    routeClock.value = '13:45';
    const { texts } = walkTree(RouteReplayStrip());
    expect(texts).toContain('13:45');
    expect(texts).not.toContain('11:30');
  });

  it('下面一行写各站的趟数和单数，站名前的色块用站点的颜色，末尾一句图例', () => {
    routeStrip.value = view;
    const { hosts, texts } = walkTree(RouteReplayStrip());
    const rows = hosts.filter((host) => /^route-station-\d+$/.test(host.props['data-part'] ?? ''));
    expect(rows).toHaveLength(view.stations.length);
    expect(view.stations.length).toBe(state.stations.filter((s) => !s.removed).length);
    for (const row of view.stations) {
      expect(texts).toContain(row.text);
      expect(row.text).toMatch(new RegExp(`^[一二三四五六七八九十]号站${GAP}\\d+ 趟${GAP}\\d+ 单$`));
    }
    const swatches = hosts.filter((host) => host.type === 'i');
    expect(swatches.map((host) => host.props.style?.background)).toEqual(view.stations.map((row) => row.color));
    expect(view.stations[0]!.color).toBe(BASE_COLORS.steel);
    expect(texts).toContain('虚线表示超时。叉号表示取消。');
    expect(part(hosts, 'route-legend')).toBeDefined();
  });

  it('是纸条，带标签：读屏能读到标题。它自己不带定位的外层，位置由日程纸条所在的那一列给', () => {
    routeStrip.value = view;
    const sheet = (RouteReplayStrip() as { props: { attrs: Record<string, string>; part: string; kind: string; class: string } }).props;
    expect(sheet).toMatchObject({ kind: 'strip', part: 'route-replay' });
    expect(sheet.attrs).toEqual({ role: 'region', 'aria-label': view.title });
    expect(sheet.class.split(' ')).not.toContain('corner');
  });
});

describe('配送数据里列出的最近几场高峰', () => {
  it('界面数据里有最近还能回放的高峰，每一行写第几天、哪场、多少单，下标指向小结记录', () => {
    expect(data.routePeaks).toEqual(recentRoutePeaks(state));
    expect(data.routePeaks.length).toBeGreaterThan(0);
    const peaks = state.campaign!.peaks;
    for (const entry of data.routePeaks) {
      const record = peaks[entry.index]!;
      expect(entry.label).toBe(`第 ${record.day + 1} 天${record.peak === 'noon' ? '午高峰' : '晚高峰'}${GAP}${record.orders} 单`);
    }
    // 新的在前：第 6 天午高峰在最前，下面是第 5 天的晚高峰和午高峰
    expect(data.routePeaks.map((entry) => entry.index)).toEqual([...data.routePeaks.map((entry) => entry.index)].sort((a, b) => b - a));
    expect(data.routePeaks[0]!.index).toBe(peaks.length - 1);
  });

  it('订单已被移出的高峰不列', () => {
    const early = computeUiData(played) as UiData;
    const peaks = played.campaign!.peaks;
    expect(early.routePeaks.every((entry) => peaks[entry.index]!.day >= 4)).toBe(true);
    expect(early.routePeaks.map((entry) => entry.label)).not.toContain(`第 1 天午高峰${GAP}${peaks[0]!.orders} 单`);
  });

  it('配送数据页的源码里有这一节：标题、每行的文字和「航线回放」，点它打开那一场', () => {
    const components = code('components.tsx');
    expect(components).toContain('STR.routes.recent');
    expect(components).toContain('d.routePeaks.map');
    expect(components).toContain('actions.openRoutes(entry.index)');
    expect(components).toContain('STR.routes.open');
    expect(components).toContain('<RouteReplayStrip />');
    // 地图画不出来时配送数据里也不列，也没有跳转的链接
    expect(components).toContain('const hasRoutes = d.routePeaks.length > 0 && !mapFailed.value;');
    expect(components).toContain('{hasRoutes ? (\n          <section class="service-list" id="service-route-peaks"');
  });

  it('配送数据页顶部的链接里有「近期高峰」，点它滚到这一节，和周报、常客档案的链接用同一个做法', () => {
    const components = code('components.tsx');
    expect(components).toContain('href="#service-route-peaks" data-part="service-jump-routes"');
    expect(components).toContain('jumpTo(event, routePeaks.current)');
    expect(components).toContain('&& !hasRoutes ? null : (');
    expect(components).toContain('ref={routePeaks} tabIndex={-1} aria-labelledby="service-route-peaks-title"');
  });
});

describe('game.ts：打开、重播、关闭', () => {
  const game = code('game.ts');
  const body = (from: string, to: string): string => game.slice(game.indexOf(from), game.indexOf(to));

  it('打开回放：取这场高峰的航线，小结开着就收起，镜头回到全城，回放条出现，取不到订单或地图画不出来就什么也不做', () => {
    const open = body('actions.openRoutes = ', 'actions.replayRoutes = ');
    expect(open).toContain('game.campaign?.peaks[index]');
    expect(open).toContain('!mapView.drawn');
    expect(open).toContain('routeReplay(game, record)');
    expect(open).toContain('data === null');
    expect(open).toContain("summaryPhase.peek() === 'open'");
    expect(open).toContain('mapView.focusDistrict(null)');
    expect(open).toContain('prefersReducedMotion()');
    expect(open).toContain('routeStrip.value = routeReplayView(data)');
  });

  it('回放开着时游戏停着，收起才接着走：先停住再收小结。暂停键和倍速等于收起回放', () => {
    const open = body('actions.openRoutes = ', 'actions.replayRoutes = ');
    expect(open.indexOf("hold('routes')")).toBeGreaterThan(open.indexOf('data === null'));
    expect(open.indexOf("hold('routes')")).toBeLessThan(open.indexOf('actions.clickSummaryContinue()'));
    expect(body('actions.closeRoutes = ', 'actions.openDayEnd = ')).toContain("release('routes')");
    expect(body('actions.togglePause = ', 'actions.setSpeed = ')).toMatch(/if \(onlyRoutes\(\)\) \{\s*actions\.closeRoutes\(\);\s*return;/);
    expect(body('actions.setSpeed = ', 'actions.openMenu = ')).toContain('if (onlyRoutes()) actions.closeRoutes();');
  });

  it('不改经营状态：函数里没有执行命令、推进和存档的调用', () => {
    const open = body('actions.openRoutes = ', 'actions.openDayEnd = ');
    for (const forbidden of ['setPaused', 'execute(', 'play.command', 'play.step', 'advanceSteps', 'session.', 'applyCommand', 'loop.']) {
      expect(open, forbidden).not.toContain(forbidden);
    }
  });

  it('关闭：回放条消失，打开时拉回全城的镜头回到原来看着的片区，关闭之前玩家自己换过镜头就不动', () => {
    const close = body('actions.closeRoutes = ', 'actions.openDayEnd = ');
    expect(close).toContain('routeStrip.value = null');
    expect(close).toContain('mapView.focusedDistrict() === null');
    expect(close).toContain('mapView.focusDistrict(before)');
  });

  it('重播：从头再画一遍，减少动态效果的设置每次重新读', () => {
    const again = body('actions.replayRoutes = ', 'actions.closeRoutes = ');
    expect(again).toContain('replay.startMs = null');
    expect(again).toContain('prefersReducedMotion()');
  });

  it('每一帧按墙上的时间算回放画到哪里交给地图画，游戏停着时也在画', () => {
    expect(game).toContain('function renderFrame(nowMs: number = performance.now()): void');
    expect(game).toContain('renderFrame(nowMs);');
    const frame = body('function renderFrame(', 'function onFrame(');
    expect(frame).toContain('replayMoment(replay.span, nowMs - replay.startMs, replay.reduced)');
    expect(frame).toMatch(/routes,\n\s*\}\);/);
  });

  it('Esc 和右键关闭回放，排在小结和日结之后、推演单之前', () => {
    const cancel = body('function cancelOne(): void {', "canvas.addEventListener('contextmenu'");
    const at = (text: string): number => cancel.indexOf(text);
    expect(cancel).toContain('routeStrip.peek() !== null');
    expect(at("summaryPhase.peek() === 'open'")).toBeLessThan(at('routeStrip.peek()'));
    expect(at('routeStrip.peek()')).toBeLessThan(at('forecastSheet.peek()'));
    expect(at('dayEndOpen.peek()')).toBeLessThan(at('routeStrip.peek()'));
  });

  it('减少动态效果读 prefers-reduced-motion，读不了按没有设置', () => {
    const helper = body('function prefersReducedMotion()', 'function pickIndexedDb()');
    expect(helper).toContain("window.matchMedia('(prefers-reduced-motion: reduce)')");
    expect(helper).toMatch(/catch \{\s*motionQuery = null;/);
    // 查询只建一次，每次问都读它现在的 matches，玩到一半改系统设置也跟着变
    expect(helper).toContain('if (motionQuery === undefined)');
    expect(helper).toContain('return motionQuery?.matches === true;');
  });

  it('回放条贴在日程纸条下面：和日程纸条放在上方正中的同一列里，按纸条实际的高度往下排，样式里没有写死纸条高度的上边距', () => {
    const css = readFileSync(join(UI, 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const column = /\.tc\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(column).toMatch(/display:\s*flex;/);
    expect(column).toMatch(/flex-direction:\s*column;/);
    expect(column).toMatch(/align-items:\s*center;/);
    expect(css).not.toContain('route-corner');
    expect(css).not.toMatch(/padding-top:\s*108px/);
    // 日程纸条的 children 是回放条和开高峰那一行，只在经营模式里放；回放条没有自己的定位外层，Hud 里只有这一处
    const components = code('components.tsx');
    expect(components).toContain('<Schedule d={d}>{career ? <><RouteReplayStrip /><PeakStart peak={d.peak} /></> : null}</Schedule>');
    expect(components.match(/<RouteReplayStrip \/>/g)).toHaveLength(1);
    expect(components).toContain('export function Schedule({ d, children }: { d: UiData; children?: ComponentChildren })');
    expect(components.indexOf('</Sheet>\n      {children}\n    </div>')).toBeGreaterThan(components.indexOf('export function Schedule('));
  });
});
