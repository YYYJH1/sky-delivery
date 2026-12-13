// 地图册里山城的卡、谷地夜市的卡和输入挑战码用同一个「山城能不能进」的判断：
// 水乡的结局出现在会话中途时，三处同时开放，不必切城或刷新页面。
// 地图册是 .tsx，测试用的 tsconfig 没有 jsx 设置，不能静态引用，这里用变量路径在运行时载入。
// 输入挑战码的表单用 useState 记输入框的字和提示，这里换成固定的值，再直接调表单的 onSubmit。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeChallengeCode } from '../src/app/index.ts';
import { STR } from '../src/content/strings.zh.ts';
import { createState } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { isMountainOpen } from '../src/ui/cities.ts';
import { actions, cityTravel, uiData } from '../src/ui/state.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import { campaignOf } from './campaign-helpers.ts';

const hooks = vi.hoisted(() => ({ code: '', messages: [] as (string | null)[] }));
vi.mock('preact/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('preact/hooks')>()),
  // 第一个状态是输入框里的字（初值是空字符串），第二个是输入框下面的提示（初值是 null）
  useState: (initial: unknown) => (initial === '' ? [hooks.code, () => undefined] : [initial, (value: string | null) => { hooks.messages.push(value); }]),
  useRef: () => ({ current: null }),
  // 直接展开地图缩略图时只渲染一次，无需跨帧缓存。
  useMemo: (factory: () => unknown) => factory(),
  useLayoutEffect: () => undefined,
}));

const PICKER_PATH = '../src/ui/map-picker.tsx';
const { CityCards, ChallengeCards, mountainOpenNow } = (await import(/* @vite-ignore */ PICKER_PATH)) as {
  CityCards: () => unknown;
  ChallengeCards: () => unknown;
  mountainOpenNow: () => boolean;
};

type Props = Record<string, unknown>;
interface Host {
  readonly type: string;
  readonly props: Props;
}

/** 展开函数部件，收集宿主元素。 */
function hostsOf(root: unknown): Host[] {
  const hosts: Host[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (node !== null && typeof node === 'object') {
      const { type, props } = node as { type?: unknown; props?: Props };
      const own = props ?? {};
      if (typeof type === 'string') hosts.push({ type, props: own });
      if (typeof type === 'function') walk((type as (value: unknown) => unknown)(own));
      else walk(own.children);
    }
  };
  walk(root);
  return hosts;
}

const part = (hosts: readonly Host[], name: string): Host | undefined => hosts.find((host) => host.props['data-part'] === name);

const WATER_TOWN = { current: 'waterTown', waterTownReached: true, mountainReached: false, progress: {} } as const;

function waterTown(): SimState {
  return createState({ mode: 'campaign', seed: 3, city: 'waterTown' });
}

function reachEnding(state: SimState): SimState {
  state.step = 3600;
  campaignOf(state).ending = { step: 3600, days: 1, orders: 200 };
  return state;
}

/** 在地图册里输入谷地夜市的挑战码，返回打开的结果和输入框下面的提示。 */
function enterValleyNightCode(): { opened: [string, number | undefined][]; message: string | null | undefined } {
  hooks.code = encodeChallengeCode('valley-night', 4821);
  hooks.messages.length = 0;
  const opened: [string, number | undefined][] = [];
  actions.openChallenge = (id, orders) => { opened.push([id, orders]); };
  const form = hostsOf(ChallengeCards()).find((host) => host.type === 'form');
  expect(form).toBeDefined();
  (form!.props.onSubmit as (event: { preventDefault(): void }) => void)({ preventDefault: () => undefined });
  return { opened, message: hooks.messages.at(-1) };
}

const defaultOpenChallenge = actions.openChallenge;

afterEach(() => {
  actions.openChallenge = defaultOpenChallenge;
  uiData.value = null;
  cityTravel.value = { current: 'original', waterTownReached: false, mountainReached: false };
  hooks.code = '';
  hooks.messages.length = 0;
});

describe('山城能不能进的判断', () => {
  it('开局时算好的 mountainReached，或者现在在水乡并且这一局水乡已有结局；原城的结局不开放山城', () => {
    expect(isMountainOpen('waterTown', false, false)).toBe(false);
    expect(isMountainOpen('waterTown', false, true)).toBe(true);
    expect(isMountainOpen('original', false, true)).toBe(false);
    expect(isMountainOpen('original', true, false)).toBe(true);
    expect(isMountainOpen('mountain', true, false)).toBe(true);
    expect(isMountainOpen('waterTown', true, true)).toBe(true);
  });

  it('地图册读 cityTravel 和界面数据：水乡的结局一出现就开放，开局时算好的值不用改', () => {
    cityTravel.value = WATER_TOWN;
    uiData.value = computeUiData(waterTown());
    expect(mountainOpenNow()).toBe(false);
    uiData.value = computeUiData(reachEnding(waterTown()));
    expect(mountainOpenNow()).toBe(true);
    expect(cityTravel.value.mountainReached).toBe(false);
    // 原城有了结局，山城还要等水乡
    cityTravel.value = { current: 'original', waterTownReached: false, mountainReached: false, progress: {} };
    uiData.value = computeUiData(reachEnding(createState({ mode: 'campaign', seed: 3 })));
    expect(mountainOpenNow()).toBe(false);
    // 开局时就知道山城能进（水乡有过结局，或者山城有存档）：不需要这一局有结局
    cityTravel.value = { current: 'original', waterTownReached: true, mountainReached: true, progress: {} };
    uiData.value = computeUiData(createState({ mode: 'campaign', seed: 3 }));
    expect(mountainOpenNow()).toBe(true);
  });
});

describe('会话中途水乡刚到结局：山城的卡、谷地夜市的卡和挑战码同时开放', () => {
  it('结局之前：山城的卡写未解锁和开放条件，谷地夜市的卡不能点，输入谷地夜市的挑战码提示开放条件', () => {
    cityTravel.value = WATER_TOWN;
    uiData.value = computeUiData(waterTown());
    const cities = hostsOf(CityCards());
    expect(part(cities, 'map-city-locked-mountain')).toBeDefined();
    expect(cities.filter((host) => host.props['data-part'] === 'menu-switch-city')).toHaveLength(1);
    const challenges = hostsOf(ChallengeCards());
    expect(part(challenges, 'menu-challenge-valley-night')!.props.disabled).toBe(true);
    const { opened, message } = enterValleyNightCode();
    expect(opened).toEqual([]);
    expect(message).toBe('「谷地夜市」在完成水乡经营后开放。');
    expect(message).toBe(`「${STR.challenge.stages['valley-night'].title}」在${STR.challenge.valleyNightLocked}。`);
  });

  it('结局出现之后：山城的卡有开始经营的按钮，谷地夜市的卡能点，输入挑战码直接打开这一关', () => {
    cityTravel.value = WATER_TOWN;
    uiData.value = computeUiData(reachEnding(waterTown()));
    const cities = hostsOf(CityCards());
    expect(part(cities, 'map-city-locked-mountain')).toBeUndefined();
    expect(cities.filter((host) => host.props['data-part'] === 'menu-switch-city')).toHaveLength(2);
    const challenges = hostsOf(ChallengeCards());
    expect(part(challenges, 'menu-challenge-valley-night')!.props.disabled).toBe(false);
    const { opened, message } = enterValleyNightCode();
    expect(opened).toEqual([['valley-night', 4821]]);
    expect(message).toBeNull();
  });

  it('原城的结局不开放山城：山城的卡仍写未解锁，谷地夜市仍不能点', () => {
    cityTravel.value = { current: 'original', waterTownReached: true, mountainReached: false, progress: {} };
    uiData.value = computeUiData(reachEnding(createState({ mode: 'campaign', seed: 3 })));
    expect(part(hostsOf(CityCards()), 'map-city-locked-mountain')).toBeDefined();
    expect(part(hostsOf(ChallengeCards()), 'menu-challenge-valley-night')!.props.disabled).toBe(true);
    expect(enterValleyNightCode().opened).toEqual([]);
  });
});
