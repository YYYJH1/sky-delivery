// 试玩版不开放的入口：地图册的城市和调度挑战、存档页、成就、屋顶装饰、纸条上的挑战码和设置页的版本号。
// 这个文件整份按试玩版跑。地图册、存档页、纸条和设置页是 .tsx，测试用的 tsconfig 没有 jsx 设置，用变量路径在运行时载入。
// 部件直接当函数调用，拿到元素树后收集 data-part 和看得见的文字。用了 hook 的部件把 hook 换成固定的值。
import './as-demo.ts';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFirstShiftChallenge, encodeChallengeCode } from '../src/app/index.ts';
import { STR, fmt } from '../src/content/strings.ts';
import { HANDBOOK_GOAL_IDS, createState } from '../src/core/index.ts';
import { MemoryStore } from '../src/save/index.ts';
import type { ChallengeOrdersView } from '../src/ui/challenge-mode.ts';
import { handbookShown, handbookView } from '../src/ui/handbook.ts';
import { decorationView } from '../src/ui/neighborhood.ts';
import { createSavePanelFlow } from '../src/ui/save-panel-flow.ts';
import type { SavePanelView } from '../src/ui/save-panel-model.ts';
import { challengeAvailable, cityTravel, firstShiftOpen, lunchOpen, savePanel, uiData } from '../src/ui/state.ts';
import { DEFAULT_VIEW, computeUiData } from '../src/ui/view-model.ts';
import { campaignOf, dayRecordStub, quietState, withMoney } from './campaign-helpers.ts';
import { WALL } from './save-helpers.ts';

// 排进队列的值按 useState 的调用顺序给出，队列空了用各自的初值
const hooks = vi.hoisted(() => ({ states: [] as unknown[] }));
vi.mock('preact/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('preact/hooks')>()),
  useState: (initial: unknown) => [hooks.states.length === 0 ? initial : hooks.states.shift(), () => undefined],
  useRef: (initial: unknown) => ({ current: initial ?? null }),
  useLayoutEffect: () => undefined,
  useMemo: (factory: () => unknown) => factory(),
}));

const MAP_PATH = '../src/ui/map-picker.tsx';
const SAVE_PATH = '../src/ui/save-panel.tsx';
const PANEL_PATH = '../src/ui/challenge-panel.tsx';
const SETTINGS_PATH = '../src/ui/settings-panel.tsx';
const { CityCards, ChallengeCards } = (await import(/* @vite-ignore */ MAP_PATH)) as { CityCards: () => unknown; ChallengeCards: () => unknown };
const { SavePanel, SAVE_CITIES, IMPORT_OFFERED } = (await import(/* @vite-ignore */ SAVE_PATH)) as {
  SavePanel: (props: { view: SavePanelView }) => unknown;
  SAVE_CITIES: readonly string[];
  IMPORT_OFFERED: boolean;
};
const { ChallengePanel } = (await import(/* @vite-ignore */ PANEL_PATH)) as { ChallengePanel: (props: Record<string, unknown>) => unknown };
const { SettingsPanel } = (await import(/* @vite-ignore */ SETTINGS_PATH)) as { SettingsPanel: () => unknown };

/** 试玩版的页面上不该出现的词。 */
const FORBIDDEN = /大学城|南岸|东站|水乡|山城|滨海|业务|签约|成就|挑战码|经营周|导入/;

type Props = Record<string, unknown>;
interface Element {
  readonly type: unknown;
  readonly props: Props;
  readonly ref?: unknown;
}

/** 展开函数部件，收集页面上的元素、data-part 和看得见的文字。纸（Sheet）只看它的子元素。 */
function collect(root: unknown): { hosts: Element[]; parts: string[]; texts: string[] } {
  const hosts: Element[] = [];
  const parts: string[] = [];
  const texts: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (typeof node === 'string' || typeof node === 'number') {
      texts.push(String(node));
    } else if (node !== null && typeof node === 'object') {
      const element = node as Element;
      const { type, props } = element;
      if (typeof type === 'function') {
        if (type.name !== 'Sheet') {
          walk((type as (value: Props) => unknown)(props));
          return;
        }
        if (typeof props.part === 'string') parts.push(props.part);
      } else {
        hosts.push(element);
        if (typeof props['data-part'] === 'string') parts.push(props['data-part']);
        for (const name of ['aria-label', 'title', 'placeholder']) {
          if (typeof props[name] === 'string') texts.push(props[name]);
        }
      }
      walk(props.children);
    }
  };
  walk(root);
  return { hosts, parts, texts };
}

const forbidden = (texts: readonly string[]): string[] => texts.filter((text) => FORBIDDEN.test(text));

afterEach(() => {
  savePanel.value = null;
});

describe('地图与挑战', () => {
  it('城市页只列原城', () => {
    // 别的城市即使都开放过也不列
    cityTravel.value = { current: 'original', waterTownReached: true, mountainReached: true, harborReached: true, progress: {} };
    uiData.value = null;
    const page = collect(CityCards());
    expect(page.hosts.filter((host) => host.type === 'article').map((host) => host.props['data-part'])).toEqual(['map-city-original']);
    expect(page.texts).toContain(STR.city.original);
    expect(forbidden(page.texts)).toEqual([]);
  });

  it('调度挑战页只有图例和老街首班那一格，午餐练习照常', () => {
    // 完整版此时会写开放的说明
    challengeAvailable.value = false;
    firstShiftOpen.value = true;
    lunchOpen.value = true;
    uiData.value = computeUiData(quietState(), DEFAULT_VIEW);
    expect(uiData.value?.mealProgress).toBeNull();
    const page = collect(ChallengeCards());
    expect(page.parts).toEqual(expect.arrayContaining(['map-challenge-legend', 'map-first-shift', 'menu-challenge-first-shift', 'map-lunch', 'lunch-open']));
    expect(page.parts.filter((part) => part.startsWith('map-stage-'))).toEqual(['map-stage-first-shift', 'map-stage-preview-first-shift']);
    for (const part of ['map-code-entry', 'map-twin-ferries', 'map-plaza-ground', 'map-valley-night', 'lunch-progress']) {
      expect(page.parts, part).not.toContain(part);
    }
    expect(page.hosts.filter((host) => host.type === 'article')).toHaveLength(2);
    expect(page.hosts.some((host) => host.type === 'form' || host.type === 'input')).toBe(false);
    expect(page.texts).not.toContain(STR.mapPicker.unlock);
    expect(forbidden(page.texts)).toEqual([]);
  });
});

/** 打开存档页，宿主用假的，读完之后返回页面数据。 */
async function openPanel(mode: SavePanelView['mode']): Promise<SavePanelView> {
  const game = createState({ mode: 'campaign', seed: 12 });
  const flow = createSavePanelFlow({
    city: 'original', career: 1, game, store: new MemoryStore(), namespace: undefined,
    now: () => WALL,
    waterTownUnlocked: () => false,
    freshState: (city) => createState({ mode: 'campaign', seed: 12, city }),
    currentAuto: () => ({ auto: { step: game.step, savedAt: WALL }, status: 'saved' }),
    saveNow: async () => undefined,
    prepareReplacement: async () => true,
    resumeAfterFailure: () => undefined,
    enterCity: () => undefined,
    continueCity: () => undefined,
    copyCode: async () => false,
  });
  flow.open(mode);
  await expect.poll(() => savePanel.peek()?.loading === false && savePanel.peek()?.busy === false).toBe(true);
  return savePanel.peek()!;
}

/** SavePanel 的状态依次是 draft、name、importing、importTarget、moreSlot、more。只把最后的「更多」打开。 */
function renderPanel(view: SavePanelView): ReturnType<typeof collect> {
  hooks.states = [null, '', false, null, null, true];
  return collect(SavePanel({ view }));
}

const cityButtons = (page: ReturnType<typeof collect>): Element[] => page.hosts.filter((host) => String(host.props['data-part']).startsWith('save-city-'));

/** 「更多」里成排放按钮的行。 */
function moreRows(page: ReturnType<typeof collect>): Element[] {
  const options = page.hosts.find((host) => host.props.class === 'save-options')!;
  return collect(options.props.children).hosts.filter((host) => host.props.class === 'save-actions');
}

describe('存档页', () => {
  it('列出的城市只有原城，没有导入', () => {
    expect(SAVE_CITIES).toEqual(['original']);
    expect(IMPORT_OFFERED).toBe(false);
  });

  it('「存档」页：城市只有原城一个按钮，接收焦点的 ref 还在。「更多」里有导出，没有「导入存档码」', async () => {
    const page = renderPanel(await openPanel('saves'));
    expect(cityButtons(page).map((host) => host.props['data-part'])).toEqual(['save-city-original']);
    expect(cityButtons(page)[0]!.ref).toEqual({ current: null });
    expect(page.parts).toEqual(expect.arrayContaining(['save-more', 'save-export', 'save-storage-hint']));
    expect(page.parts.filter((part) => part.startsWith('save-import'))).toEqual([]);
    expect(page.texts).not.toContain(STR.savePanel.import);
    // 存储位置的那一句讲的是带进正式版，是这一页上唯一提到导入的地方
    expect(forbidden(page.texts)).toEqual([STR.savePanel.storageHint]);
  });

  it('选中空的经营档时「更多」里一个按钮也没有，那一排整个不画', async () => {
    const view = await openPanel('saves');
    expect(moreRows(renderPanel(view))).toHaveLength(1);
    const empty = renderPanel({ ...view, selectedCareer: 2, auto: null, undo: null });
    expect(empty.parts).toContain('save-storage-hint');
    expect(moreRows(empty)).toEqual([]);
  });

  it('「新开一局」页也只列原城', async () => {
    const page = renderPanel(await openPanel('new'));
    expect(page.parts).toContain('new-game');
    expect(cityButtons(page).map((host) => host.props['data-part'])).toEqual(['save-city-original']);
    expect(cityButtons(page)[0]!.ref).toEqual({ current: null });
    expect(page.parts.filter((part) => part.startsWith('save-import'))).toEqual([]);
    expect(forbidden(page.texts)).toEqual([]);
  });
});

describe('成就', () => {
  it('菜单里没有「成就」，手册的内容也取不到', () => {
    const state = quietState();
    campaignOf(state).days.push(dayRecordStub(0));
    campaignOf(state).handbook = { done: Object.fromEntries(HANDBOOK_GOAL_IDS.map((id) => [id, 0])), best: {} };
    expect(handbookShown(state)).toBe(false);
    expect(handbookView(state)).toBeNull();
    const data = computeUiData(state, { ...DEFAULT_VIEW, handbookOpen: true });
    expect(data?.handbookShown).toBe(false);
    expect(data?.handbook).toBeNull();
  });
});

describe('屋顶装饰', () => {
  it('只有营业满三十天起的纪念品，没有时整栏不显示，达成过成就也一样', () => {
    const state = withMoney(quietState());
    campaignOf(state).handbook = { done: Object.fromEntries(HANDBOOK_GOAL_IDS.map((id, i) => [id, i])), best: {} };
    expect(decorationView(state, 0, true)).toBeNull();
    for (let day = 0; day < 30; day++) campaignOf(state).days.push(dayRecordStub(day));
    const view = decorationView(state, 0, true)!;
    expect(view.souvenirs.map((item) => item.id)).toEqual(['roofSign']);
    expect(view.choices.map((choice) => [choice.id, choice.locked])).toEqual([['none', null]]);
  });
});

describe('开班和结算的纸条', () => {
  const orders = (number: number, canSwitch: boolean): ChallengeOrdersView => ({ number, code: encodeChallengeCode('first-shift', number), canSwitch });
  const sheet = (view: Props): ReturnType<typeof collect> => collect(ChallengePanel({
    view, onStart: () => undefined, onPlan: () => undefined, onRetry: () => undefined, onReturn: () => undefined,
    onCopyCode: () => undefined, onSwitchOrders: () => undefined, onOriginalOrders: () => undefined,
  }));
  /** 老街首班的开班纸条。 */
  const setup = (value: ChallengeOrdersView): ReturnType<typeof collect> => sheet({
    ...createFirstShiftChallenge({ orders: value.number }).view(), stations: 1, drones: 2, mealOrdinaryPending: null, dispatchLine: null, orders: value,
  });
  /** 打完一班的结算纸条。 */
  function result(value: ChallengeOrdersView, firstClear = false): ReturnType<typeof collect> {
    const challenge = createFirstShiftChallenge({ orders: value.number });
    challenge.start();
    while (challenge.phase() === 'running') challenge.step();
    return sheet({ ...challenge.view(), stations: 1, drones: 2, mealOrdinaryPending: null, dispatchLine: null, orders: value, firstClear, ...(firstClear ? { passed: true } : {}) });
  }
  const orderParts = (page: ReturnType<typeof collect>): string[] => page.parts.filter((part) => /^challenge-(orders|code)/.test(part));

  it('开班纸条上没有挑战码，更换和恢复订单组的按钮照常', () => {
    expect(orderParts(setup(orders(0, false)))).toEqual([]);
    expect(orderParts(setup(orders(0, true)))).toEqual(['challenge-orders', 'challenge-orders-switch']);
    expect(orderParts(setup(orders(4821, true)))).toEqual(['challenge-orders', 'challenge-orders-help', 'challenge-orders-switch', 'challenge-orders-original']);
    expect(orderParts(setup(orders(4821, false)))).toEqual(['challenge-orders', 'challenge-orders-help', 'challenge-orders-original']);
    for (const page of [setup(orders(0, false)), setup(orders(4821, true))]) {
      expect(page.texts).not.toContain(STR.challenge.code.label);
      expect(page.texts).not.toContain(encodeChallengeCode('first-shift', 4821));
      expect(forbidden(page.texts)).toEqual([]);
    }
  });

  it('结算纸条上没有挑战码，原订单的一班整块不画', () => {
    expect(orderParts(result(orders(0, false)))).toEqual([]);
    const changed = result(orders(4821, false));
    expect(orderParts(changed)).toEqual(['challenge-orders', 'challenge-orders-score', 'challenge-orders-help']);
    expect(changed.texts).not.toContain(STR.challenge.code.label);
    expect(forbidden(changed.texts)).toEqual([]);
  });

  it('首次通过的结算纸条不说解锁了信号旗，它在试玩版里装不上', () => {
    const page = result(orders(0, false), true);
    expect(page.texts).toContain(STR.challenge.passed);
    expect(page.parts).not.toContain('challenge-first-clear');
    expect(page.texts.join('')).not.toContain('信号旗');
  });
});

describe('设置页', () => {
  it('版本号写明是试玩版', () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { version: string };
    const line = collect(SettingsPanel()).hosts.find((host) => host.props['data-part'] === 'settings-version')!;
    expect(line.props.children).toBe(fmt(STR.demo.version, { version }));
    expect(line.props.children).toContain('试玩版');
  });
});
