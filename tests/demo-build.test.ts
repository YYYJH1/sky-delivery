// 试玩版的内容范围：在哪一次日结结束，后面的内容有没有拦住，存档带进完整版之后能不能接着玩。
// 同一段经营分别按试玩版和完整版各跑一遍：完整版里确实出现的内容，试玩版里一样也不出现。
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Command, SimState } from '../src/core/index.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** 按试玩版或完整版重新载入一遍。版本在载入时定下，所以两个版本的模块不能混用。 */
async function load(demo: boolean) {
  vi.resetModules();
  vi.stubGlobal('__SKY_DEMO__', demo);
  return {
    core: await import('../src/core/index.ts'),
    save: await import('../src/save/index.ts'),
    board: await import('../src/ui/board.ts'),
    boot: await import('../src/ui/boot.ts'),
    business: await import('../src/ui/business.ts'),
    end: await import('../src/ui/demo-end.ts'),
    lunch: await import('../src/ui/lunch-practice.ts'),
    reasons: await import('../src/ui/reasons.ts'),
    auto: await import('../tools/autoplay-lib.ts'),
    helpers: await import('./campaign-helpers.ts'),
  };
}
type Loaded = Awaited<ReturnType<typeof load>>;

/** 与节奏测量相同的一局：均衡玩法，每 1 分钟操作一次。onDay 在每次日结之后的下一步调用。 */
function play({ auto }: Loaded, seed: number, days: number, onDay: (state: SimState) => void = () => {}): SimState {
  let seen = 0;
  return auto.playGame('balanced', seed, {
    days, clickDelay: 10, decideEvery: 600, expanded: true, dailyRewards: true, newCareer: true,
    onStep: (state) => {
      const count = state.campaign?.days.length ?? 0;
      if (count === seen) return;
      seen = count;
      onDay(state);
    },
  }).state;
}

/** 原城一局，钱够，老街三星，各项都已开放，随时能开通写字楼区和建第二座常规站。 */
function readyGame({ core, helpers, end }: Loaded) {
  const state = helpers.unlockAll(helpers.runningState(5, [3, 1, 1], [true, false, false]));
  helpers.withMoney(state);
  return {
    state,
    /** 经营到第 day 个游戏日（从 0 数起）的第 tick 步，经过的日结照常做。第 1 步是前一天的日结刚做完。 */
    go: (day: number, tick: number): void => { core.advance(state, day * core.DAY_STEPS + tick - state.step); },
    openOffice: (): void => {
      state.campaign!.districts[0]!.star = 3;
      helpers.must(state, { type: 'openDistrict', district: 1 });
    },
    buildSecond: (): void => {
      helpers.must(state, { type: 'buildStation', roof: helpers.roofWhere((roof) => !roof.opening && roof.district === 0) });
    },
    lastDay: (): boolean => end.demoLastDay(state),
    finished: (): boolean => end.demoFinished(state),
    /** 最近一次日结的游戏日。 */
    settled: (): number | undefined => state.campaign!.days.at(-1)?.day,
  };
}

/** 走到试玩结束的那次日结，停在它的下一步。 */
function playToEnd(loaded: Loaded, seed: number): { state: SimState; before: boolean[] } {
  const finished: boolean[] = [];
  play(loaded, seed, 8, (state) => finished.push(loaded.end.demoFinished(state)));
  const days = finished.indexOf(true) + 1;
  expect(days).toBeGreaterThan(0);
  return { state: play(loaded, seed, days), before: finished };
}

/** 有两座常规站、一直不开通写字楼区，再经营 10 个游戏日。 */
function tenDaysInOldStreet({ core, boot, helpers }: Loaded): SimState {
  const state = boot.newCampaign(42);
  while (state.campaign!.days.length === 0) {
    helpers.clickOpening(state);
    core.step(state);
  }
  helpers.withMoney(state);
  helpers.must(state, { type: 'buildStation', roof: helpers.roofWhere((roof) => !roof.opening && roof.district === 0) });
  core.advance(state, 10 * core.DAY_STEPS);
  return state;
}

/** 写字楼区到了四星，做一次日结。 */
function officeAtFourStars({ core, helpers }: Loaded): SimState {
  const state = helpers.runningState(5, [4, 4, 1], [true, true, false]);
  helpers.withMoney(state);
  state.step = core.DAY_STEPS;
  core.settleDay(state, 0);
  return state;
}

const CAMPUS: Command = { type: 'openDistrict', district: 2 };
const businessTips = (state: SimState): string[] => state.campaign!.tips.map((tip) => tip.id).filter((id) => id.startsWith('business'));

describe('试玩在哪里结束', () => {
  it('第 4 天做到两件事，第 4 天日结不结束，第 5 天日结结束', async () => {
    const game = readyGame(await load(true));
    game.go(3, 600);
    game.openOffice();
    game.buildSecond();
    expect(game.lastDay()).toBe(false);
    game.go(4, 1);
    expect([game.settled(), game.finished(), game.lastDay()]).toEqual([3, false, true]);
    game.go(4, 3000);
    expect([game.finished(), game.lastDay()]).toEqual([false, true]);
    game.go(5, 1);
    expect([game.settled(), game.finished(), game.lastDay()]).toEqual([4, true, false]);
  });

  it('第 5 天才做到，第 6 天日结结束', async () => {
    const game = readyGame(await load(true));
    game.go(3, 600);
    game.openOffice();
    // 两件事里只做到一件，第 5 天不是最后一天
    game.go(4, 600);
    expect([game.finished(), game.lastDay()]).toEqual([false, false]);
    game.buildSecond();
    game.go(5, 1);
    expect([game.settled(), game.finished(), game.lastDay()]).toEqual([4, false, true]);
    game.go(6, 1);
    expect([game.settled(), game.finished()]).toEqual([5, true]);
  });

  it('日结之后、第二天开局前建成二号站的，算第二天做到', async () => {
    const game = readyGame(await load(true));
    game.go(3, 600);
    game.openOffice();
    game.go(4, 1);
    game.buildSecond();
    expect(game.state.campaign!.stations[1]!.built.day).toBe(4);
    expect(game.lastDay()).toBe(false);
    game.go(5, 1);
    expect([game.settled(), game.finished(), game.lastDay()]).toEqual([4, false, true]);
    game.go(6, 1);
    expect([game.settled(), game.finished()]).toEqual([5, true]);
  });

  it('自动玩家的几局都停在两件事做到以后多经营一个游戏日的日结，之前的日结都不是，之后一直是', async () => {
    const loaded = await load(true);
    for (const seed of [42, 43, 44]) {
      const { state, before } = playToEnd(loaded, seed);
      const first = before.indexOf(true);
      expect(before, `seed ${seed}`).toEqual(before.map((_, day) => day >= first));
      const { days, districts, business } = state.campaign!;
      const last = days.at(-1)!.day;
      expect(last).toBe(first);
      expect(districts[1]!.open).toBe(true);
      expect(loaded.core.regularStationCount(state)).toBeGreaterThanOrEqual(2);
      // 两件事里较晚的一件在 DEMO_EXTRA_DAYS 天之前做到
      expect(Math.max(business.officeOpenedDay!, state.campaign!.stations[1]!.built.day)).toBe(last - loaded.end.DEMO_EXTRA_DAYS);
    }
  });

  it('做到得晚一天的不算，退回的站、起降点、别的城市和一次都没有日结的不算', async () => {
    const loaded = await load(true);
    const { state } = playToEnd(loaded, 42);
    /** 两件事最晚要在这一天做到。 */
    const through = state.campaign!.days.at(-1)!.day - loaded.end.DEMO_EXTRA_DAYS;
    const changed = (change: (copy: SimState) => void): boolean => {
      const copy = structuredClone(state);
      change(copy);
      return loaded.end.demoFinished(copy);
    };
    expect(changed(() => {})).toBe(true);
    expect(changed((s) => { s.campaign!.stations[1]!.built.day = through; })).toBe(true);
    expect(changed((s) => { s.campaign!.stations[1]!.built.day = through + 1; })).toBe(false);
    expect(changed((s) => { s.campaign!.business.officeOpenedDay = through; })).toBe(true);
    expect(changed((s) => { s.campaign!.business.officeOpenedDay = through + 1; })).toBe(false);
    expect(changed((s) => { s.campaign!.districts[1]!.open = false; })).toBe(false);
    expect(changed((s) => { s.stations[1]!.removed = true; })).toBe(false);
    expect(changed((s) => { s.campaign!.stations[1]!.kind = 'landingPad'; })).toBe(false);
    expect(changed((s) => { s.config.city = 'harbor'; })).toBe(false);
    expect(changed((s) => { s.campaign!.days = []; })).toBe(false);
  });
});

describe('后面的内容不出现', () => {
  it('先建第二座站、一直不开通写字楼区，经营 10 个游戏日，没有合约业务。完整版里同样的经营会遇到团餐试单', async () => {
    const full = await load(false);
    const before = tenDaysInOldStreet(full);
    expect(before.campaign!.business.lines[0]!.phase).not.toBe('locked');
    expect(businessTips(before)).toContain('businessOpened');
    expect(before.campaign!.days.some((day) => day.business.length > 0)).toBe(true);
    expect(full.business.businessPanelView(before)).not.toBeNull();

    const demo = await load(true);
    const state = tenDaysInOldStreet(demo);
    const { business, days } = state.campaign!;
    expect(business.lines.map((line) => line.phase)).toEqual(['locked', 'locked', 'locked']);
    expect(businessTips(state)).toEqual([]);
    expect(days).toHaveLength(11);
    expect(days.flatMap((day) => day.business)).toEqual([]);
    expect(demo.business.businessPanelView(state)).toBeNull();
    expect(demo.business.mealProgress(state)).toBeNull();
    expect(demo.core.districtShown(state, 2)).toBe(false);
    expect(demo.end.demoFinished(state)).toBe(false);
    // 建站的日子照记，带进完整版后从这里接着排试单
    expect(business.lines[0]!.openDay).not.toBeNull();
  });

  it('写字楼区到四星也不显示大学城，不能开通，提示里不提它，采购员也不为它留款', async () => {
    const full = await load(false);
    const before = officeAtFourStars(full);
    expect(full.core.districtShown(before, 2)).toBe(true);
    expect(full.core.quoteCommand(before, CAMPUS).ok).toBe(true);
    expect(full.core.campusOpeningBudget(before)).not.toBeNull();

    const demo = await load(true);
    const state = officeAtFourStars(demo);
    expect(demo.core.districtShown(state, 1)).toBe(true);
    expect(demo.core.districtShown(state, 2)).toBe(false);
    expect(demo.core.applyCommand(state, CAMPUS)).toEqual({ ok: false, reason: 'districtHidden' });
    expect(demo.reasons.failureText('districtHidden', demo.reasons.failureContext(state, CAMPUS, 'districtHidden'))).not.toMatch(/大学城|星/);
    expect(demo.core.campusOpeningBudget(state)).toBeNull();
  });

  it('里程碑的奖励里没有只对合约业务有用的几种，每一项仍有奖励可选', async () => {
    const options = ({ core }: Loaded, stations = 2): string[][] => {
      const progress = core.emptyServiceProgress();
      return core.MILESTONE_IDS.map((id, index) => {
        progress.milestones.push({ id, step: index, roof: 0, reward: null });
        return [...core.milestoneOptions(progress, id, stations)];
      });
    };
    const business = ['businessSlot', 'tierGroup', 'tierTea', 'tierNight'];
    const full = options(await load(false));
    expect(full[0]).toEqual(['businessSlot', 'halfPrice']);
    expect(new Set(full.flat())).toEqual(new Set([...business, 'padSlot', 'forecastSlot', 'halfPrice']));
    const loaded = await load(true);
    const demo = options(loaded);
    expect(demo[0]).toEqual(['padSlot', 'halfPrice']);
    expect(new Set(demo.flat())).toEqual(new Set(['padSlot', 'forecastSlot', 'halfPrice']));
    for (const list of demo) expect(list).toHaveLength(2);
    // 只有一座常规站时试玩版也不给起降点名额
    const single = options(loaded, 1);
    expect(new Set(single.flat())).toEqual(new Set(['forecastSlot', 'halfPrice']));
    for (const list of single) expect(list).toHaveLength(2);
  });

  it('调度台不列收入优先，它要配送过签约业务才开放。完整版里这张卡锁着，写明条件', async () => {
    const cards = (loaded: Loaded): (readonly [key: string, locked: boolean])[] =>
      loaded.board.computeBoard(loaded.helpers.unlockAll(officeAtFourStars(loaded)), null)!.columns.find((column) => column.key === 'select')!.cards.map((card) => [card.key, card.locked]);
    const demo = [['fifo', false], ['deadline', false], ['roundtrip', false], ['prio', false]];
    expect(cards(await load(false))).toEqual([...demo, ['income', true]]);
    expect(cards(await load(true))).toEqual(demo);
  });

  it('午餐练习不受影响，团餐订单和成绩与完整版相同', async () => {
    const run = ({ lunch }: Loaded): unknown => {
      const practice = lunch.createLunchPractice();
      practice.select(2);
      practice.start();
      while (practice.phase() === 'running') practice.step();
      return practice.score();
    };
    const full = run(await load(false));
    expect(full).toEqual({ batch: 2, meals: 22, ordinary: 59 });
    expect(run(await load(true))).toEqual(full);
  });
});

describe('存档带进完整版', () => {
  it('试玩结束时导出的存档码能在完整版里导入，接着经营，照常安排团餐试单', async () => {
    const demo = await load(true);
    const { state } = playToEnd(demo, 42);
    const encoded = await demo.save.encodeSaveCode(state, 1_731_400_000_000);
    if (!encoded.ok) throw new Error(encoded.reason.message);

    const full = await load(false);
    const parsed = await full.save.decodeSaveCode(encoded.code);
    if (!parsed.ok) throw new Error(parsed.reason.message);
    const next = parsed.state;
    expect(full.core.hashState(next)).toBe(demo.core.hashState(state));
    const days = next.campaign!.days.length;
    expect(next.campaign!.business.lines[0]!.phase).toBe('locked');
    full.core.advance(next, 3 * full.core.DAY_STEPS);
    expect(next.campaign!.days).toHaveLength(days + 3);
    expect(next.campaign!.business.lines[0]!.phase).not.toBe('locked');
    expect(businessTips(next)).toContain('businessOpened');
    expect(full.business.businessPanelView(next)).not.toBeNull();
  });
});
