// 双渡口接进界面：开放条件，地图册里的卡，开班纸条上的取餐点、站位和还能配几架，建站只列这一关允许的屋顶，
// 站点小卡和价签里能买什么，开班之后不能再改，结算的两项目标和重试提示，成绩记录，两城旧档往返和文字。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CHALLENGES, TWIN_FERRIES_CHALLENGE, TWIN_FERRIES_ROOFS, TWIN_FERRIES_SHOPS, challengeDeliveryHotspots, challengeStationRoofs, createTwinFerriesChallenge,
} from '../src/app/index.ts';
import type { TwinFerriesChallenge } from '../src/app/index.ts';
import { SHOPS, STR, districtName, fmt } from '../src/content/strings.ts';
import { fleetOf, hashState, mapForCity, quoteCommand } from '../src/core/index.ts';
import type { Command } from '../src/core/index.ts';
import { CAREER_SLOTS, DEFAULT_NAMESPACE, MemoryStore, citySlotOptions, readCareerProgress, saveGame, startCareer } from '../src/save/index.ts';
import { newCampaign } from '../src/ui/boot.ts';
import {
  TWIN_FERRIES_FOCUS, twinFerriesBayLimit, twinFerriesBuild, twinFerriesCard, twinFerriesLayoutLine, twinFerriesPickupLines, twinFerriesPrepLines,
  twinFerriesRefusal, twinFerriesRemaining, twinFerriesTagStation, twinFerriesTags,
} from '../src/ui/challenge-twin-ferries.ts';
import {
  TWIN_FERRIES_AFTER, TWIN_FERRIES_ID, challengeIds, challengeMapCards, challengeUnlocked, challengeUrl, firstShiftMapCard, flagUnlocked, readChallengeRecords,
  recordedShiftIds, saveChallengeRecord, shiftUnlocked, stageEntries, twinFerriesMapCard, twinFerriesUnlocked,
} from '../src/ui/challenge-mode.ts';
import type { ChallengeRecord, ChallengeRecords } from '../src/ui/challenge-mode.ts';
import { careerUrl } from '../src/ui/cities.ts';
import { fastForward } from '../src/ui/debug-params.ts';
import { shiftRecordRows } from '../src/ui/shift-records.ts';
import { showsTitle } from '../src/ui/title.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import { WALL } from './save-helpers.ts';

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

const RECORD_KEY = `${DEFAULT_NAMESPACE}challenge.twin-ferries.v${TWIN_FERRIES_CHALLENGE.version}`;
const GAP = '　';
const UI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui');
/** 去掉注释的界面源码，核对部件和 game.ts 接的是哪几个函数。 */
const code = (name: string): string => readFileSync(join(UI, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/** 一种做法：按建站的先后列出每处站的屋顶和飞机数。 */
type Spec = readonly (readonly [roof: number, drones: number])[];
const NOTHING: Spec = [];
const SPLIT: Spec = [[5, 2], [1, 2]];
const SPLIT_FAR: Spec = [[3, 2], [1, 2]];
const CENTRAL: Spec = [[2, 4]];
const CENTRAL_TWO: Spec = [[2, 2]];
const STRETCH: Spec = [[2, 2], [5, 1]];

function command(challenge: TwinFerriesChallenge, action: Command): number {
  const result = challenge.command(action);
  expect(result).toMatchObject({ ok: true });
  return result.ok ? result.id : -1;
}

/** 开班前按做法建站配机，停机位不够时先加停机位。 */
function prepare(spec: Spec): TwinFerriesChallenge {
  const challenge = createTwinFerriesChallenge();
  for (const [roof, drones] of spec) {
    const station = command(challenge, { type: 'buildStation', roof });
    for (let i = 0; i < drones; i++) {
      if (challenge.state.stations[station]!.bays <= fleetOf(challenge.state, station)) command(challenge, { type: 'buyBay', station });
      command(challenge, { type: 'buyDrone', station });
    }
  }
  return challenge;
}

function play(spec: Spec): TwinFerriesChallenge {
  const challenge = prepare(spec);
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  return challenge;
}

/** 游戏页面给纸条的数据：关卡的会话视图，加上纸条上的站点数、飞机数，和建站入口的价格。 */
function panelView(challenge: TwinFerriesChallenge, extra: Partial<ChallengePanelView> = {}): ChallengePanelView {
  const { state } = challenge;
  const uiView = challenge.view();
  const candidates = twinFerriesBuild(state, computeUiData(state)!.build.candidates, (action) => challenge.commandAllowed(action));
  return {
    ...uiView, stations: state.stations.filter((station) => !station.removed).length, drones: state.drones.filter((drone) => !drone.removed).length,
    mealOrdinaryPending: null, dispatchLine: null,
    twinBuild: candidates.candidates.length === 0 ? null : { price: candidates.tag.price, dim: candidates.tag.dim },
    ...extra,
  };
}

/** 纸条展开之后各个元素的 data-part 和里面的文字。纸（Sheet）不渲染，只看它的子元素，别的小部件展开。 */
function render(view: ChallengePanelView, props: Record<string, unknown> = {}): { parts: string[]; texts: string[] } {
  const parts: string[] = [];
  const texts: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (typeof node === 'string' || typeof node === 'number') {
      texts.push(String(node));
    } else if (node !== null && typeof node === 'object') {
      const { type, props: own } = node as { type?: unknown; props?: Record<string, unknown> };
      if (typeof own?.['data-part'] === 'string') parts.push(own['data-part']);
      if (typeof own?.part === 'string') parts.push(own.part);
      if (typeof type === 'function' && type.name !== 'Sheet') walk((type as (value: unknown) => unknown)(own));
      else walk(own?.children);
    }
  };
  walk(ChallengePanel({
    view, onStart: () => undefined, onPlan: () => undefined, onRetry: () => undefined, onReturn: () => undefined, ...props,
  }));
  return { parts, texts };
}

/** 界面数据按这一关的规则改写之后的站点小卡，和 game.ts 做的一样。 */
function cards(challenge: TwinFerriesChallenge) {
  const view = challenge.view().twinFerries!;
  return computeUiData(challenge.state)!.stations.map((card) => twinFerriesCard(card, view));
}

function candidateRoofs(challenge: TwinFerriesChallenge): number[] {
  const { state } = challenge;
  return twinFerriesBuild(state, computeUiData(state)!.build.candidates, (action) => challenge.commandAllowed(action)).candidates.map(({ roof }) => roof);
}

const done: ChallengeRecord = { stretch: false, rates: [80, 80], onTime: 10 };
const records = (rest: ChallengeRecords = {}): ChallengeRecords => rest;

describe('双渡口的开放条件', () => {
  it('「渡口下午场」有成绩就开放，别的关的成绩、老街首班的成绩都不算，旧版本的成绩也算', () => {
    expect(TWIN_FERRIES_AFTER).toBe('water-market');
    expect(twinFerriesUnlocked(records())).toBe(false);
    expect(twinFerriesUnlocked(records({ 'water-market': done }))).toBe(true);
    expect(twinFerriesUnlocked(records({ 'water-market': { ...done, previousVersion: true } }))).toBe(true);
    for (const id of ['first-shift', 'double-peak', 'rain-shift', 'meal-rush', 'plaza-relay', 'east-trains'] as const) {
      expect(twinFerriesUnlocked(records({ [id]: done })), id).toBe(false);
    }
    // 自己的成绩不开放自己
    expect(twinFerriesUnlocked(records({ 'twin-ferries': done }))).toBe(false);
  });

  it('shiftUnlocked 对双渡口只看「渡口下午场」，和老街首班是否开放、六关的顺序都无关', () => {
    const cleared = records({ 'water-market': done });
    expect(shiftUnlocked(cleared, false, 'twin-ferries')).toBe(true);
    expect(shiftUnlocked(records(), true, 'twin-ferries')).toBe(false);
    // 「渡口下午场」要前一关（午晚双高峰）通关才开放，这里只给了它自己的成绩，六关的顺序仍然锁着：双渡口的开放不看顺序
    expect(challengeUnlocked(cleared, 'water-market')).toBe(false);
  });

  it('地图册里的条目：没开放时按钮写「通过「渡口下午场」后开放」，开放之后可以进，不进六关的顺序', () => {
    const closed = stageEntries(records(), true, true).twinFerries;
    expect(closed).toMatchObject({ unlocked: false, lockedText: '通过「渡口下午场」后开放', part: 'menu-challenge-twin-ferries', record: undefined });
    const open = stageEntries(records({ 'water-market': done }), false, false).twinFerries;
    expect(open).toMatchObject({ unlocked: true, record: undefined });
    // 六关还是原来的六张、原来的顺序，双渡口不在里面
    const { sequence, firstShift } = stageEntries(records({ 'water-market': done }), false, true);
    expect(sequence.map(({ card }) => card.id)).toEqual(challengeIds);
    expect(challengeIds).toEqual(['double-peak', 'water-market', 'rain-shift', 'meal-rush', 'plaza-relay', 'east-trains']);
    expect(challengeIds).not.toContain('twin-ferries');
    expect(CHALLENGES.map(({ id }) => id)).not.toContain('twin-ferries');
    // 老街首班的开放状态不受它影响
    expect(firstShift.unlocked).toBe(false);
  });

  it('双渡口的成绩不解锁六关里的任何一关，六关的成绩（含「渡口下午场」）也只开放双渡口这一格', () => {
    const only = records({ 'twin-ferries': done });
    for (const id of challengeIds) expect(challengeUnlocked(only, id), id).toBe(id === 'double-peak');
    expect(stageEntries(only, false, true).sequence.map(({ unlocked }) => unlocked)).toEqual([true, false, false, false, false, false]);
    expect(stageEntries(only, false, true).firstShift.unlocked).toBe(false);
  });

  it('网址和 game.ts：按「渡口下午场」有没有成绩创建这一关，不进六关的顺序，也没有下一关，地图册里点开不看原城是否完成', () => {
    const game = code('game.ts');
    expect(game).toContain('challengeId === TWIN_FERRIES_ID && twinFerriesUnlocked(records) ? createTwinFerriesChallenge({ orders: requestedOrders })');
    expect(game).toContain('stage.id === FIRST_SHIFT_ID || stage.id === TWIN_FERRIES_ID');
    expect(game).toContain('const reachable = id === FIRST_SHIFT_ID || id === TWIN_FERRIES_ID || id === PLAZA_GROUND_ID || id === VALLEY_NIGHT_ID || challengeAvailable.peek();');
    expect(code('components.tsx')).toContain("challenge.id === 'first-shift' || challenge.id === 'twin-ferries' || challenge.id === 'plaza-ground' || challenge.id === 'valley-night' || challenge.id === challengeIds.at(-1) ? undefined");
  });
});

describe('地图册里的双渡口', () => {
  it('卡的预览对准老街和渡口集市：水乡，片区 0 和 1，站点是开局自带的那一座，收货热点是两批订单送往的 12 栋楼，店是两岸的取件点', () => {
    expect(twinFerriesMapCard).toMatchObject({ id: 'twin-ferries', city: 'waterTown', focusDistricts: [0, 1], stationRoofs: [0] });
    expect(twinFerriesMapCard.deliveryHotspots).toEqual(challengeDeliveryHotspots(TWIN_FERRIES_CHALLENGE));
    expect(twinFerriesMapCard.deliveryHotspots).toHaveLength(12);
    expect(twinFerriesMapCard.shopIds).toEqual([TWIN_FERRIES_SHOPS.west, TWIN_FERRIES_SHOPS.east]);
    // 两家店在河的两侧：西岸的在老街，东岸的在集市
    const { shops, buildings } = mapForCity('waterTown');
    expect(twinFerriesMapCard.shopIds!.map((shop) => shops[shop]!.district)).toEqual([0, 1]);
    // 收货热点：老街 6 栋，集市 6 栋
    expect(twinFerriesMapCard.deliveryHotspots.map((building) => buildings[building]!.district).sort()).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
    // 基础站照这一关实际的站画：开班时地图上营业的站只有开局自带的那一座
    const live = createTwinFerriesChallenge().state;
    const roofs = live.stations.filter((station) => !station.removed).map((station) => live.campaign!.stations[station.id]!.roof);
    expect([...twinFerriesMapCard.stationRoofs]).toEqual(roofs);
    expect(challengeStationRoofs(TWIN_FERRIES_CHALLENGE)).toEqual([0]);
    // 别的卡不带店编号，六关和老街首班的预览不变
    expect(firstShiftMapCard.shopIds).toBeUndefined();
    expect(challengeMapCards.every(({ shopIds }) => shopIds === undefined)).toBe(true);
  });

  it('地图册的部件：双渡口单独一格，放在六关的格后面，店按卡里的编号取这座城市地图里的位置', () => {
    const picker = code('map-picker.tsx');
    const grid = picker.indexOf('data-part="map-twin-ferries"');
    expect(grid).toBeGreaterThan(picker.indexOf('sequence.map('));
    expect(picker.slice(grid, grid + 120)).toContain('<StageCard entry={twinFerries} />');
    expect(picker).toContain('shopIds?.map((shop) => MAPS[city].shops[shop]!)');
    expect(picker).toContain('const { firstShift, sequence, twinFerries, plazaGround, valleyNight } = stageEntries(');
  });

  it('最佳成绩显示在自己的卡上，写法和别的关一样：最佳一班两项的准时率', () => {
    const best: ChallengeRecord = { stretch: true, rates: [100, 100], onTime: 12 };
    const entry = stageEntries(records({ 'water-market': done, 'twin-ferries': best }), false, true).twinFerries;
    expect(entry).toMatchObject({ unlocked: true, record: best });
    expect(fmt(STR.challenge.bestRates, { first: 100, second: 100 })).toBe('最佳一班　100% / 100%');
    expect(code('map-picker.tsx')).toContain('bestScoreText(id, record)');
  });
});

describe('开班纸条上的取餐点、站位和还能配几架', () => {
  it('取餐点两行写店名：西岸是小周炒饭，东岸是楼下炒饭', () => {
    expect(SHOPS[TWIN_FERRIES_SHOPS.west]!.name).toBe('小周炒饭');
    expect(SHOPS[TWIN_FERRIES_SHOPS.east]!.name).toBe('楼下炒饭');
    expect(twinFerriesPickupLines()).toEqual([
      { key: 'west', text: `西岸取餐${GAP}小周炒饭` },
      { key: 'east', text: `东岸取餐${GAP}楼下炒饭` },
    ]);
  });

  it('站位的五种写法和还能配几架：没建站 4 架，只建一岸扣掉已配的，两岸各配 2 加 2，集中到大屋顶 4 架，大屋顶加一岸合计 3 架', () => {
    const cases: readonly (readonly [Spec, string, number])[] = [
      [NOTHING, '还没有建站', 4],
      [[[1, 1]], '只建了一岸', 3],
      [[[3, 2]], '只建了一岸', 2],
      [SPLIT, '两岸各配', 0],
      [[[5, 1], [1, 1]], '两岸各配', 2],
      [[[2, 3]], '集中到大屋顶', 1],
      [CENTRAL, '集中到大屋顶', 0],
      [STRETCH, '大屋顶加一岸', 0],
      [[[4, 1], [3, 1]], '大屋顶加一岸', 1],
    ];
    for (const [spec, kind, remaining] of cases) {
      const view = prepare(spec).view().twinFerries!;
      const lines = twinFerriesPrepLines(view);
      expect(lines.slice(0, 2).map(({ text }) => text), JSON.stringify(spec)).toEqual([`站位${GAP}${kind}`, `还能配 ${remaining} 架`]);
      expect(twinFerriesRemaining(view)).toBe(remaining);
      // 大屋顶加一岸时另加一行合计上限
      expect(lines.map(({ key }) => key)).toEqual(view.kind === 'mixed' ? ['layout', 'remaining', 'mixedCap'] : ['layout', 'remaining']);
      if (view.kind === 'mixed') expect(lines[2]!.text).toBe('建了大屋顶和一岸的站时，两座站合计最多配 3 架。');
      expect(twinFerriesLayoutLine(view.kind)).toBe(`站位${GAP}${kind}`);
    }
  });

  it('纸条上有取餐点、预算、目标、站位、还能配几架和建站的入口，入口的价是现在能建的屋顶里最低的价', () => {
    const challenge = createTwinFerriesChallenge();
    const { parts, texts } = render(panelView(challenge), { onBuildStation: () => undefined });
    for (const part of [
      'challenge-prep', 'challenge-twin-pickups', 'challenge-twin-pickup-west', 'challenge-twin-pickup-east', 'challenge-budget',
      'challenge-prep-goal-0', 'challenge-prep-goal-1', 'challenge-twin-setup', 'challenge-twin-layout', 'challenge-twin-remaining', 'challenge-build-station',
      'challenge-start',
    ]) expect(parts, part).toContain(part);
    expect(parts).not.toContain('challenge-twin-mixedCap');
    for (const text of [
      '双渡口', '水乡 · 渡口集市、老街', `西岸取餐${GAP}小周炒饭`, `东岸取餐${GAP}楼下炒饭`, '准备预算 ¥2651', '西岸渡口准时率至少 60%', '东岸渡口准时率至少 60%',
      `站位${GAP}还没有建站`, '还能配 4 架', '新建站点 ¥251', STR.challenge.stages['twin-ferries'].help, '两项目标准时率都达到 100%，可获进阶成绩。',
    ]) expect(texts, text).toContain(text);
    // 入口的价取自核心对每块屋顶的报价
    const prices = [1, 2, 3, 4, 5].map((roof) => quoteCommand(challenge.state, { type: 'buildStation', roof }).price);
    expect(Math.min(...prices)).toBe(251);
  });

  it('混合时纸条多一行合计上限，建好第二座站之后没有能建的屋顶，入口不再出现', () => {
    const mixed = prepare(STRETCH);
    const mixedView = panelView(mixed);
    expect(mixedView.twinBuild).toBeNull();
    const { parts, texts } = render(mixedView);
    expect(parts).toContain('challenge-twin-mixedCap');
    expect(parts).not.toContain('challenge-build-station');
    expect(texts).toContain('建了大屋顶和一岸的站时，两座站合计最多配 3 架。');
    expect(texts).toContain(`站位${GAP}大屋顶加一岸`);
    expect(texts).toContain('还能配 0 架');
    expect(texts).toContain('3 个站点，5 架无人机');
  });

  it('入口只在开班前给，部件把它交给 game.ts 里进入选屋顶的动作；别的关卡的纸条上没有这几块', () => {
    const challenge = createTwinFerriesChallenge();
    const onBuild = (): void => undefined;
    expect(render(panelView(challenge), { onBuildStation: onBuild }).parts).toContain('challenge-build-station');
    expect(render(panelView(challenge)).parts).not.toContain('challenge-build-station');
    expect(code('components.tsx')).toContain("onBuildStation={challenge.id === 'twin-ferries' ? () => actions.clickBuild() : undefined}");
    const running = render(panelView(play(NOTHING)), {}).parts;
    expect(running).not.toContain('challenge-build-station');
    // 老街首班的纸条上没有取餐点、站位和建站入口
    const first = render({ ...panelView(challenge), id: 'first-shift', twinFerries: null, twinBuild: null }, { onBuildStation: onBuild }).parts;
    for (const part of ['challenge-twin-pickups', 'challenge-twin-setup', 'challenge-build-station']) expect(first, part).not.toContain(part);
  });

  it('开班前的地图视角按钮是全图、老街、渡口集市', () => {
    expect(TWIN_FERRIES_FOCUS).toEqual([0, 1]);
    expect([0, 1].map((district) => districtName(district as 0 | 1, 'waterTown'))).toEqual(['老街', '渡口集市']);
    const parts = render(panelView(createTwinFerriesChallenge()), { onFocusDistrict: () => undefined }).parts;
    expect(parts).toEqual(expect.arrayContaining(['challenge-district-overview', 'challenge-district-0', 'challenge-district-1']));
    expect(STR.challenge.mapOverview).toBe('全图');
    expect(code('challenge-panel.tsx')).toContain("const WATER_TOWN_STAGES: readonly (keyof typeof TEXT.stages)[] = ['water-market', 'twin-ferries'];");
  });
});

describe('建站只列这一关允许的屋顶', () => {
  it('开班前列出老街的屋顶 1 和 2、集市的屋顶 3、4、5，价格取自核心的报价，停机位上限写这一关的数', () => {
    const challenge = createTwinFerriesChallenge();
    const info = twinFerriesBuild(challenge.state, computeUiData(challenge.state)!.build.candidates, (action) => challenge.commandAllowed(action));
    expect(info.candidates.map(({ roof }) => roof)).toEqual([1, 2, 3, 4, 5]);
    expect(info.candidates.map(({ roof, price }) => [roof, price])).toEqual(
      [1, 2, 3, 4, 5].map((roof) => [roof, quoteCommand(challenge.state, { type: 'buildStation', roof }).price]),
    );
    expect(info.candidates.map(({ price }) => price)).toEqual([251, 356, 317, 366, 297]);
    // 小屋顶的站只有开站自带的两个停机位，大屋顶的站最多四个，不写屋顶本身的容量
    expect(info.candidates.map(({ roof, bayLimit }) => [roof, bayLimit])).toEqual([[1, 2], [2, 4], [3, 2], [4, 4], [5, 2]]);
    expect(info.canEnter).toBe(true);
    expect(info.tag).toMatchObject({ price: 251, ok: true });
    // 候选里全是这一关允许的屋顶
    const allowed = new Set<number>([...TWIN_FERRIES_ROOFS.west, ...TWIN_FERRIES_ROOFS.east, ...TWIN_FERRIES_ROOFS.big]);
    expect(info.candidates.every(({ roof }) => allowed.has(roof))).toBe(true);
    // 开局的站所在的屋顶和大学城的屋顶不列
    expect(info.candidates.some(({ roof }) => [0, 6, 7, 8, 9].includes(roof))).toBe(false);
    expect(twinFerriesBayLimit('west')).toBe(2);
    expect(twinFerriesBayLimit('east')).toBe(2);
    expect(twinFerriesBayLimit('big')).toBe(4);
  });

  it('建一座以后，同一类的屋顶不再列：西岸建了屋顶 1 就没有 1，东岸建了 5 就没有 3 和 5，大屋顶建了一块就没有另一块', () => {
    expect(candidateRoofs(prepare([[1, 1]]))).toEqual([2, 3, 4, 5]);
    expect(candidateRoofs(prepare([[5, 1]]))).toEqual([1, 2, 4]);
    expect(candidateRoofs(prepare([[3, 1]]))).toEqual([1, 2, 4]);
    expect(candidateRoofs(prepare([[2, 2]]))).toEqual([1, 3, 5]);
    expect(candidateRoofs(prepare([[4, 2]]))).toEqual([1, 3, 5]);
  });

  it('合计最多两处站：建了两座之后什么都不列，入口的数据没有可进的屋顶', () => {
    for (const spec of [SPLIT, SPLIT_FAR, STRETCH, [[4, 1], [1, 2]] as Spec]) {
      const challenge = prepare(spec);
      expect(candidateRoofs(challenge), JSON.stringify(spec)).toEqual([]);
      const info = twinFerriesBuild(challenge.state, computeUiData(challenge.state)!.build.candidates, (action) => challenge.commandAllowed(action));
      expect(info.canEnter).toBe(false);
    }
  });

  it('大屋顶已经配了 4 架，再建小屋顶的站合计会超过 3 架，所以小屋顶不列；配 3 架时还列', () => {
    expect(candidateRoofs(prepare([[2, 4]]))).toEqual([]);
    expect(candidateRoofs(prepare([[2, 3]]))).toEqual([1, 3, 5]);
    // 先建小屋顶的站，再建大屋顶：合计 3 架的上限在建大屋顶时就生效
    expect(candidateRoofs(prepare([[1, 2]]))).toEqual([2, 3, 4, 5]);
  });

  it('每一块候选屋顶的价格都等于核心此刻的报价，先建哪一块影响第二座站的价格', () => {
    for (const spec of [NOTHING, [[5, 1]] as Spec, [[1, 2]] as Spec, [[2, 2]] as Spec]) {
      const challenge = prepare(spec);
      const info = twinFerriesBuild(challenge.state, computeUiData(challenge.state)!.build.candidates, (action) => challenge.commandAllowed(action));
      for (const { roof, price, ok } of info.candidates) {
        const quote = quoteCommand(challenge.state, { type: 'buildStation', roof });
        expect([price, ok], `${JSON.stringify(spec)} 屋顶 ${roof}`).toEqual([quote.price, quote.ok]);
      }
    }
    const afterEast = prepare([[5, 1]]);
    expect(twinFerriesBuild(afterEast.state, computeUiData(afterEast.state)!.build.candidates, (action) => afterEast.commandAllowed(action)).candidates
      .map(({ roof, price }) => [roof, price])).toEqual([[1, 1444], [2, 2052], [4, 2109]]);
  });

  it('game.ts 把这份候选交给选屋顶的流程，开班前才有；开班之后一块都不列', () => {
    const challenge = prepare(SPLIT);
    expect(code('game.ts')).toContain('twinFerriesBuild(game, data.build.candidates, (command) => challenge.commandAllowed(command))');
    const fresh = createTwinFerriesChallenge();
    fresh.start();
    expect(candidateRoofs(fresh)).toEqual([]);
    expect(candidateRoofs(challenge)).toEqual([]);
  });
});

describe('站点小卡和价签里能买什么', () => {
  it('开局的站什么都不能买，新建的小屋顶的站只列配飞机，停机位上限是 2，起降口升级不列', () => {
    const challenge = prepare([[1, 1]]);
    const [base, west] = cards(challenge);
    expect(base!.id).toBe(0);
    expect(base!.buy).toEqual([]);
    expect(west!.buy.map(({ key }) => key)).toEqual(['drone']);
    expect(west!.bayLimit).toBe(2);
    expect(west!.buy[0]).toMatchObject({ key: 'drone', reason: null });
    expect(west!.buy[0]!.text).toContain('购买无人机');
  });

  it('小屋顶的站配满两架，配飞机那一项写「停机位已达上限（2 个）」，没有推演按钮', () => {
    const [, west] = cards(prepare([[1, 2]]));
    expect(west!.buy).toHaveLength(1);
    expect(west!.buy[0]).toMatchObject({ key: 'drone', reason: '停机位已达上限（2 个）', forecast: null });
  });

  it('大屋顶的站列加停机位和配飞机，停机位上限是 4，加满四个之后加停机位写「停机位已达上限（4 个）」', () => {
    const fresh = cards(prepare([[2, 1]]))[1]!;
    expect(fresh.buy.map(({ key }) => key)).toEqual(['bay', 'drone']);
    expect(fresh.bayLimit).toBe(4);
    expect(fresh.buy.every(({ reason }) => reason === null)).toBe(true);
    // 配满两架，没有空停机位，大屋顶还能加停机位，核心自己说没有空闲停机位
    const two = cards(prepare([[2, 2]]))[1]!;
    expect(two.buy.find(({ key }) => key === 'drone')!.reason).toBe('该站点没有空闲停机位');
    expect(two.buy.find(({ key }) => key === 'bay')!.reason).toBeNull();
    // 配满四架：停机位和飞机都到了上限
    const full = cards(prepare([[2, 4]]))[1]!;
    expect(full.bays).toBe(4);
    expect(full.buy.map(({ key, reason }) => [key, reason])).toEqual([['bay', '停机位已达上限（4 个）'], ['drone', '可配的无人机已达上限']]);
  });

  it('合计上限用满时两座站的配飞机都写「可配的无人机已达上限」，配得下的站不写', () => {
    const mixed = cards(prepare(STRETCH));
    expect(mixed.slice(1).map((card) => card.buy.find(({ key }) => key === 'drone')!.reason)).toEqual(['可配的无人机已达上限', '可配的无人机已达上限']);
    const split = cards(prepare([[5, 2], [1, 1]]));
    expect(split.slice(1).map((card) => card.buy.find(({ key }) => key === 'drone')!.reason)).toEqual(['停机位已达上限（2 个）', null]);
  });

  it('两张价签对着选中的站，没选中时只建了一座站就是它，选中开局的站或者有两座站没选时没有价签', () => {
    const none = prepare(NOTHING).view().twinFerries!;
    expect(twinFerriesTagStation(null, none)).toBeNull();
    expect(twinFerriesTagStation(0, none)).toBeNull();
    const one = prepare([[2, 1]]).view().twinFerries!;
    expect(twinFerriesTagStation(null, one)).toBe(1);
    expect(twinFerriesTagStation(1, one)).toBe(1);
    expect(twinFerriesTagStation(0, one)).toBeNull();
    const two = prepare(SPLIT_FAR).view().twinFerries!;
    expect(twinFerriesTagStation(null, two)).toBeNull();
    expect(twinFerriesTagStation(1, two)).toBe(1);
    expect(twinFerriesTagStation(2, two)).toBe(2);
    expect(twinFerriesTagStation(0, two)).toBeNull();
  });

  it('价签只列小卡里能买的项：小屋顶的站只有配飞机，大屋顶的站两张都有，有原因时变淡', () => {
    const small = cards(prepare([[1, 1]]))[1]!;
    expect(twinFerriesTags(small)).toEqual({ bay: null, drone: { dim: false } });
    const full = cards(prepare([[1, 2]]))[1]!;
    expect(twinFerriesTags(full).drone).toEqual({ dim: true });
    const big = cards(prepare([[2, 1]]))[1]!;
    expect(twinFerriesTags(big)).toEqual({ bay: { dim: false }, drone: { dim: false } });
    const capped = cards(prepare([[2, 4]]))[1]!;
    expect(twinFerriesTags(capped)).toEqual({ bay: { dim: true }, drone: { dim: true } });
    expect(code('components.tsx')).toContain('const twinTags = card !== undefined && challenge?.twinFerries != null ? twinFerriesTags(card) : null;');
    expect(code('components.tsx')).toContain('if (twin !== null) return d.stations.find((s) => s.id === twinFerriesTagStation(sel, twin));');
  });

  it('开班前点了买不了的项：停机位或合计上限用满时写原因，点的不是新建的站时交给通用的提示', () => {
    const challenge = prepare([[1, 2]]);
    const view = challenge.view().twinFerries!;
    expect(twinFerriesRefusal({ type: 'buyDrone', station: 1 }, view)).toBe('停机位已达上限（2 个）');
    expect(twinFerriesRefusal({ type: 'buyBay', station: 1 }, view)).toBe('停机位已达上限（2 个）');
    expect(twinFerriesRefusal({ type: 'buyDrone', station: 0 }, view)).toBeNull();
    expect(twinFerriesRefusal({ type: 'buyBay', station: 0 }, view)).toBeNull();
    expect(twinFerriesRefusal({ type: 'buildStation', roof: 3 }, view)).toBeNull();
    // 合计上限用满：大屋顶两架加东岸一架
    const mixed = prepare(STRETCH).view().twinFerries!;
    expect(twinFerriesRefusal({ type: 'buyDrone', station: 1 }, mixed)).toBe('可配的无人机已达上限');
    expect(twinFerriesRefusal({ type: 'buyDrone', station: 2 }, mixed)).toBe('可配的无人机已达上限');
    // 这些命令确实被关卡拒绝，核心没有碰它们
    const live = prepare(STRETCH);
    expect(live.commandAllowed({ type: 'buyDrone', station: 1 })).toBe(false);
    expect(live.commandAllowed({ type: 'buyDrone', station: 2 })).toBe(false);
    expect(code('game.ts')).toContain('const refusal = twin === null ? null : twinFerriesRefusal(command, twin);');
    expect(code('game.ts')).toContain('const shown = single || stage?.id === TWIN_FERRIES_ID || windowView.peek().strip;');
    expect(code('game.ts')).toContain('const station = selected.peek() ?? (shown ? uiData.peek()?.fallbackStation ?? null : null);');
  });

  it('补飞机的钱记在准备预算里：两岸各配 2 加 2 花 ¥2041，大屋顶配 4 架花 ¥929', () => {
    expect(prepare(SPLIT).view()).toMatchObject({ spent: 2041, remainingBudget: 610 });
    expect(prepare(CENTRAL).view()).toMatchObject({ spent: 929, remainingBudget: 1722 });
  });
});

describe('开班之后不能再改', () => {
  it('开班之后建站、加停机位、配飞机都被关卡拒绝，站位和还能配几架不再变，纸条上只剩一行站位', () => {
    const challenge = prepare([[1, 1]]);
    challenge.start();
    const before = hashState(challenge.state);
    for (const action of [
      { type: 'buildStation', roof: 5 }, { type: 'buyDrone', station: 1 }, { type: 'buyBay', station: 1 },
    ] as const satisfies readonly Command[]) {
      expect(challenge.commandAllowed(action)).toBe(false);
      expect(challenge.command(action)).toMatchObject({ ok: false });
    }
    expect(hashState(challenge.state)).toBe(before);
    expect(candidateRoofs(challenge)).toEqual([]);
    const view = challenge.view().twinFerries!;
    expect(twinFerriesRefusal({ type: 'buyDrone', station: 1 }, view)).toBeNull();
    // 值班纸条：站位一行，没有取餐点、还能配几架和建站入口
    const { parts, texts } = render(panelView(challenge), { onBuildStation: () => undefined });
    expect(parts).toContain('challenge-running');
    expect(parts).toContain('challenge-twin-kind');
    for (const part of ['challenge-twin-pickups', 'challenge-twin-setup', 'challenge-twin-remaining', 'challenge-build-station']) expect(parts, part).not.toContain(part);
    expect(texts).toContain(`站位${GAP}只建了一岸`);
    expect(texts.join('')).not.toContain('还能配');
  });

  it('开班之后价签和小卡里不再有购买项：部件只在开班前列它们', () => {
    const components = code('components.tsx');
    expect(components).toContain("const buying = challenge === null || challenge.phase === 'setup';");
    expect(components).toContain("const twinBuild = challenge?.id === 'twin-ferries' && buying && d.build.candidates.length > 0;");
    expect(components).toContain("const buyShown = d.tagsShown && (challenge === null || (challenge.id !== 'meal-rush' && challenge.id !== 'plaza-ground' && challenge.id !== 'valley-night' && challenge.phase === 'setup'));");
  });
});

describe('结算的两项目标和重试提示', () => {
  it('两个目标各有一栏，西岸一栏在前，写下单时段、准时率和还差几单', () => {
    const { parts, texts } = render(panelView(play(SPLIT_FAR)));
    expect(parts).toContain('challenge-result');
    expect(parts).toEqual(expect.arrayContaining(['challenge-goal-0', 'challenge-goal-1']));
    expect(texts).toEqual(expect.arrayContaining([
      '西岸渡口', '东岸渡口', '目标 60%', '下单时段 15:50 至 15:58', '准时 5/6 单（83%）', '准时 3/6 单（50%）', '已达标', '还差 1 单准时',
    ]));
    expect(texts).toContain('挑战未通过');
  });

  it('东岸没达标：只有东岸那一栏带重试提示，写「试把东岸的站换到离集市更近的屋顶。」，提示里的片区是渡口集市', () => {
    const { parts, texts } = render(panelView(play(SPLIT_FAR)));
    expect(parts).toContain('challenge-retry-hint-1');
    expect(parts).not.toContain('challenge-retry-hint-0');
    expect(texts).toContain('试把东岸的站换到离集市更近的屋顶。');
    expect(texts).not.toContain('试在西岸靠老街的小屋顶建站。');
    const cluster = texts.find((text) => text.includes('未准时'));
    expect(cluster).toBeDefined();
    expect(cluster).toContain('渡口集市');
    expect(cluster).toContain('3 单未准时');
  });

  it('西岸没达标：只有西岸那一栏带重试提示，写「试在西岸靠老街的小屋顶建站。」，提示里的片区是老街', () => {
    const { parts, texts } = render(panelView(play(CENTRAL_TWO)));
    expect(parts).toContain('challenge-retry-hint-0');
    expect(parts).not.toContain('challenge-retry-hint-1');
    expect(texts).toContain('试在西岸靠老街的小屋顶建站。');
    expect(texts).not.toContain('试把东岸的站换到离集市更近的屋顶。');
    expect(texts.find((text) => text.includes('未准时'))).toContain('老街');
  });

  it('什么都不做：两栏都没达标，各带自己的提示', () => {
    const { parts, texts } = render(panelView(play(NOTHING)));
    expect(parts).toEqual(expect.arrayContaining(['challenge-retry-hint-0', 'challenge-retry-hint-1']));
    expect(texts).toEqual(expect.arrayContaining(['试在西岸靠老街的小屋顶建站。', '试把东岸的站换到离集市更近的屋顶。']));
  });

  it('提示按目标的键取词表里的那一条，只给没通过的目标写', () => {
    const panel = code('challenge-panel.tsx');
    expect(panel).toContain('return retryHint.goals[goal.key];');
    expect(panel).toContain('{result.passed ? null : <ChallengeRetryHint view={view} goal={goal} index={index} />}');
    expect(STR.challenge.retryHint.goals['west-ferry']).toBe('试在西岸靠老街的小屋顶建站。');
    expect(STR.challenge.retryHint.goals['east-ferry']).toBe('试把东岸的站换到离集市更近的屋顶。');
  });

  it('通关：写挑战通过和站位，没有「下一关」，也没有「调度挑战六关全部通过」；进阶时写进阶达标', () => {
    const passed = render(panelView(play(SPLIT)));
    expect(passed.texts).toContain('挑战通过');
    expect(passed.texts).toContain(`站位${GAP}两岸各配`);
    expect(passed.parts).toContain('challenge-twin-kind');
    expect(passed.texts).not.toContain('进阶达标');
    expect(passed.parts).not.toContain('challenge-next');
    expect(passed.parts).not.toContain('challenge-cleared');
    expect(passed.parts).toEqual(expect.arrayContaining(['challenge-retry', 'challenge-return']));
    expect(passed.parts.filter((part) => part.startsWith('challenge-retry-hint'))).toEqual([]);
    const advanced = render(panelView(play(STRETCH)));
    expect(advanced.texts).toEqual(expect.arrayContaining(['挑战通过', '进阶达标', `站位${GAP}大屋顶加一岸`]));
    expect(advanced.parts).toContain('challenge-advanced');
  });

  it('第一次通过时照常多一行首次通过', () => {
    const first = render(panelView(play(SPLIT), { firstClear: true }));
    expect(first.parts).toContain('challenge-first-clear');
    expect(first.texts).toContain('首次通过，解锁屋顶装饰「信号旗」。');
    expect(render(panelView(play(SPLIT), { firstClear: false })).parts).not.toContain('challenge-first-clear');
  });
});

describe('成绩记录', () => {
  it('没通关不记，通关按现有方式记最佳一班：先比进阶，再比两项目标合计的准时单量，键是 challenge.twin-ferries.v1', async () => {
    expect(RECORD_KEY).toBe(`${DEFAULT_NAMESPACE}challenge.twin-ferries.v1`);
    const store = new MemoryStore();
    await saveChallengeRecord(store, play(NOTHING).view());
    await saveChallengeRecord(store, play(SPLIT_FAR).view());
    expect(await store.get(RECORD_KEY)).toBeNull();
    await saveChallengeRecord(store, play(CENTRAL).view(), undefined, '2026-12-05');
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: false, rates: [100, 66], onTime: 10, passedOn: '2026-12-05' });
    // 同样不进阶、准时单量不更多：不改
    await saveChallengeRecord(store, play(SPLIT).view(), undefined, '2026-12-06');
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: false, rates: [100, 66], onTime: 10, passedOn: '2026-12-05' });
    // 进阶：覆盖，日期保留第一次的
    const best = play(STRETCH).view();
    expect(best).toMatchObject({ id: 'twin-ferries', passed: true, stretch: true });
    await saveChallengeRecord(store, best, undefined, '2026-12-07');
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: true, rates: [100, 100], onTime: 12, passedOn: '2026-12-05' });
    // 进阶之后，普通通关不覆盖
    await saveChallengeRecord(store, play(SPLIT).view());
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: true, rates: [100, 100], onTime: 12, passedOn: '2026-12-05' });
    expect(await readChallengeRecords(store)).toEqual({ 'twin-ferries': { stretch: true, rates: [100, 100], onTime: 12, passedOn: '2026-12-05' } });
  });

  it('成绩记在自己的键下，不解锁六关里的任何一关；通关之后地图册里的卡显示最佳成绩', async () => {
    const store = new MemoryStore();
    await saveChallengeRecord(store, play(SPLIT).view());
    const stored = await readChallengeRecords(store);
    expect(Object.keys(stored)).toEqual(['twin-ferries']);
    for (const id of challengeIds) expect(challengeUnlocked(stored, id), id).toBe(id === 'double-peak');
    const entry = stageEntries({ ...stored, 'water-market': done }, false, true).twinFerries;
    expect(entry).toMatchObject({ unlocked: true, record: { stretch: false, rates: [83, 83], onTime: 10 } });
  });

  it('题面版本变了，旧版本的成绩不当作新版的', async () => {
    const store = new MemoryStore({ [`${DEFAULT_NAMESPACE}challenge.twin-ferries.v${TWIN_FERRIES_CHALLENGE.version + 1}`]: JSON.stringify({ stretch: true, rates: [100, 100], onTime: 12 }) });
    expect(await readChallengeRecords(store)).toEqual({});
  });

  it('双渡口在记成绩的列表里，排在六关后面：班次记录和首通奖励按列表通用地取', () => {
    expect(TWIN_FERRIES_ID).toBe('twin-ferries');
    expect(recordedShiftIds()).toEqual(['first-shift', ...challengeIds, 'twin-ferries', 'plaza-ground', 'valley-night']);
    expect(flagUnlocked(records({ 'twin-ferries': done }))).toBe(true);
    expect(STR.challenge.stages['twin-ferries'].title).toBe('双渡口');
    // 配送数据页的班次记录：关名，最佳成绩，进阶，第一次通过的日期
    const rows = shiftRecordRows(records({ 'twin-ferries': { stretch: true, rates: [100, 100], onTime: 12, passedOn: '2026-12-05' } }));
    expect(rows).toEqual([{
      id: 'twin-ferries', title: '双渡口', best: '最佳一班　100% / 100%', advanced: '进阶达标', passedOn: expect.stringContaining('2026'),
    }]);
  });
});

describe('两城旧档往返', () => {
  const base = 'https://example.test/game/index.html?v=123';

  it('从原城或水乡的任一经营档进入双渡口，不显示标题画面，返回时回到出发时的经营档', () => {
    for (const city of ['original', 'waterTown'] as const) {
      for (const slot of CAREER_SLOTS) {
        const entered = challengeUrl(base, TWIN_FERRIES_ID, city, slot);
        expect(entered.searchParams.get('challenge')).toBe('twin-ferries');
        expect(entered.searchParams.get('career')).toBe(String(slot));
        expect(showsTitle(entered.search)).toBe(false);
        const back = challengeUrl(entered.href, null);
        expect(back.href).toBe(careerUrl(base, city, slot).href);
        expect(back.searchParams.has('challenge')).toBe(false);
        // 返回经营的网址只带经营档，没有标记时按 F5 就是标题画面。游戏自己跳回来时带标记，新页面不显示
        expect(showsTitle(back.search)).toBe(true);
        expect(showsTitle(back.search, true)).toBe(false);
      }
    }
  });

  it('打完双渡口，原城和水乡两个城市两个经营档的存档一个字节都没变，存储里只多了双渡口自己的成绩', async () => {
    const store = new MemoryStore();
    const saved = [
      { city: 'original', slot: 1, state: newCampaign(11, 'original') },
      { city: 'original', slot: 2, state: newCampaign(12, 'original') },
      { city: 'waterTown', slot: 1, state: newCampaign(13, 'waterTown') },
      { city: 'waterTown', slot: 2, state: newCampaign(14, 'waterTown') },
    ] as const;
    fastForward(saved[0].state, 361);
    fastForward(saved[2].state, 361);
    for (const { city, slot, state } of saved) {
      if (slot === 1) await saveGame(store, state, WALL, citySlotOptions(city));
      else await startCareer(store, city, slot, state, { savedAt: WALL, expectedToken: null });
    }
    const hashes = async () => Promise.all(saved.map(async ({ city, slot }) => {
      const archive = await readCareerProgress(store, city, slot);
      return archive === null ? null : hashState(archive.state);
    }));
    const before = store.snapshot();
    const hashesBefore = await hashes();
    expect(hashesBefore.every((hash) => hash !== null)).toBe(true);
    // 打一班双渡口：建站、值班到结算，写成绩，和游戏页面做的一样
    const challenge = play(STRETCH);
    await saveChallengeRecord(store, challenge.view(), undefined, '2026-12-05');
    const after = store.snapshot();
    expect(await hashes()).toEqual(hashesBefore);
    for (const [key, value] of Object.entries(before)) expect(after[key], key).toBe(value);
    expect(Object.keys(after).filter((key) => !(key in before))).toEqual([RECORD_KEY]);
  });

  it('挑战页面只创建自己的状态：双渡口的状态和任何经营档的状态不是一份，也不碰经营档读写的函数', () => {
    const career = newCampaign(21, 'waterTown');
    const challenge = createTwinFerriesChallenge();
    expect(challenge.state).not.toBe(career);
    expect(challenge.state.stations).toHaveLength(1);
    expect(career.stations).toHaveLength(1);
    // 两个状态各走各的：开班走完一班，经营档的哈希不变
    const hash = hashState(career);
    play(SPLIT);
    expect(hashState(career)).toBe(hash);
    // game.ts 里进入挑战时只在没有挑战的页面读经营档
    expect(code('game.ts')).toContain('const career = challenge === null\n    ? await bootCity(');
  });
});

describe('双渡口的文字', () => {
  it('题面、目标和重试提示逐字核对', () => {
    expect(STR.challenge.stages['twin-ferries']).toEqual({
      title: '双渡口',
      area: '水乡 · 渡口集市、老街',
      brief: '两岸渡口同时各发一批，每批 6 单。可以两岸各配机，也可以集中到一座大屋顶。',
      help: '两岸各建一座站时，每座站最多配 2 架。大屋顶的站最多配 4 架，但离两岸都要飞一段。',
    });
    expect(STR.challenge.goals['west-ferry']).toBe('西岸渡口');
    expect(STR.challenge.goals['east-ferry']).toBe('东岸渡口');
    expect(STR.challenge.retryHint.goals['west-ferry']).toBe('试在西岸靠老街的小屋顶建站。');
    expect(STR.challenge.retryHint.goals['east-ferry']).toBe('试把东岸的站换到离集市更近的屋顶。');
  });

  it('开放条件、取餐点、站位和还能配几架，中间的空格是全角空格', () => {
    const text = STR.challenge.twinFerries;
    expect(STR.challenge.twinFerriesLocked).toBe('通过「渡口下午场」后开放');
    expect(text.westPickup).toBe(`西岸取餐${GAP}{shop}`);
    expect(text.eastPickup).toBe(`东岸取餐${GAP}{shop}`);
    expect(text.layout).toBe(`站位${GAP}{kind}`);
    expect(text.westPickup).toContain('　');
    expect(text.capReached).toBe('可配的无人机已达上限');
    expect(text.kinds).toEqual({ none: '还没有建站', single: '只建了一岸', split: '两岸各配', central: '集中到大屋顶', mixed: '大屋顶加一岸' });
    expect(text.remaining).toBe('还能配 {count} 架');
    expect(text.mixedCap).toBe('建了大屋顶和一岸的站时，两座站合计最多配 3 架。');
  });
});
