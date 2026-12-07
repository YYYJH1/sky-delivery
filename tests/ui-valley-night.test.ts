// 谷地夜市接进界面：开放条件，地图册里的卡和预览，开班纸条上的三组选择，交给关卡的计划，值班纸条和结算纸条上写出的所选做法，
// 结算的两项目标和重试提示，成绩记录，挑战码，和文字。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CHALLENGES, VALLEY_NIGHT_CHALLENGE, challengeDeliveryHotspots, challengeStationRoofs, createChallenge, createValleyNightChallenge, decodeChallengeCode,
  encodeChallengeCode,
} from '../src/app/index.ts';
import type { ValleyNightChallenge, ValleyNightPlan } from '../src/app/index.ts';
import { STR, districtName, fmt } from '../src/content/strings.zh.ts';
import { MOUNTAIN_VALLEY_ROADS } from '../src/content/mountain_v1.ts';
import { fleetOf, tripNeedsTransfer } from '../src/core/index.ts';
import { DEFAULT_NAMESPACE, MemoryStore } from '../src/save/index.ts';
import { mountainCareerReached, rememberCityEnding } from '../src/ui/boot.ts';
import { plazaGroundReasonLine } from '../src/ui/challenge-plaza-ground.ts';
import {
  VALLEY_NIGHT_FOCUS, valleyNightChoices, valleyNightCost, valleyNightMapGround, valleyNightNodeMarks, valleyNightPlanLines,
} from '../src/ui/challenge-valley-night.ts';
import {
  VALLEY_NIGHT_ID, challengeIds, challengeMapCards, challengeUnlocked, firstShiftMapCard, flagUnlocked, isFirstClear, plazaGroundMapCard, readChallengeRecords,
  recordedShiftIds, resolveChallengeCode, saveChallengeRecord, shiftReachable, shiftUnlocked, stageEntries, stretchEachText, stretchLineShared, twinFerriesMapCard,
  valleyNightMapCard, valleyNightUnlocked,
} from '../src/ui/challenge-mode.ts';
import type { ChallengeRecord, ChallengeRecords, StageEntry } from '../src/ui/challenge-mode.ts';
import { airspaceLabel } from '../src/ui/daily-airspace.ts';
import { clockText } from '../src/ui/schedule.ts';
import { bestScoreText, shiftRecordRows } from '../src/ui/shift-records.ts';
import { challengePanel, valleyNightNodes } from '../src/ui/state.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import { quietState, withMoney } from './campaign-helpers.ts';

/**
 * 面板和地图册是 .tsx，测试用的 tsconfig 没有 jsx 设置，不能静态引用，这里用变量路径在运行时载入。
 */
const PANEL_PATH = '../src/ui/challenge-panel.tsx';
const PICKER_PATH = '../src/ui/map-picker.tsx';
const COMPONENTS_PATH = '../src/ui/components.tsx';
const { ChallengePanel } = (await import(/* @vite-ignore */ PANEL_PATH)) as { ChallengePanel: (props: Record<string, unknown>) => unknown };
const { Schedule } = (await import(/* @vite-ignore */ COMPONENTS_PATH)) as { Schedule: (props: { d: unknown }) => unknown };
const { StageCard } = (await import(/* @vite-ignore */ PICKER_PATH)) as { StageCard: (props: { entry: StageEntry }) => unknown };
const NODES_PATH = '../src/ui/valley-night-map.tsx';
const { ValleyNightNodes } = (await import(/* @vite-ignore */ NODES_PATH)) as { ValleyNightNodes: () => unknown };

type PanelView = Record<string, unknown>;
type Props = Record<string, unknown>;

const GAP = '　';
const UI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui');
/** 去掉注释的界面源码，核对部件和 game.ts 接的是哪几个函数。 */
const code = (name: string): string => readFileSync(join(UI, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const done: ChallengeRecord = { stretch: false, rates: [80, 80], onTime: 10 };
const records = (rest: ChallengeRecords = {}): ChallengeRecords => rest;

function prepare(plan: Partial<ValleyNightPlan> = {}): ValleyNightChallenge {
  const challenge = createValleyNightChallenge();
  expect(challenge.valleyNight.setPlan(plan)).toBe(true);
  return challenge;
}

function play(plan: Partial<ValleyNightPlan> = {}): ValleyNightChallenge {
  const challenge = prepare(plan);
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  return challenge;
}

/** 游戏页面给纸条的数据：关卡的会话视图，加上纸条上的站点数、飞机数。选了货运机，开班之前就把这一架算进去。 */
function panelView(challenge: ValleyNightChallenge, extra: Partial<PanelView> = {}): PanelView {
  const { state } = challenge;
  const view = challenge.view();
  const planned = view.phase === 'setup' && view.valleyNight?.plan.reach === 'cargo' ? 1 : 0;
  return {
    ...view, stations: state.stations.filter((station) => !station.removed).length,
    drones: state.drones.filter((drone) => !drone.removed).length + planned, mealOrdinaryPending: null, dispatchLine: null, twinBuild: null, plazaReasons: null, ...extra,
  };
}

// ---- 读元素树 ----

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

function render(view: PanelView, props: Props = {}): { parts: string[]; texts: string[]; hosts: Host[]; part: (name: string) => Host | undefined } {
  const { hosts, texts } = walkTree(ChallengePanel({
    view, onStart: () => undefined, onPlan: () => undefined, onRetry: () => undefined, onReturn: () => undefined, ...props,
  }));
  const parts = hosts.flatMap((host) => typeof host.props['data-part'] === 'string' ? [host.props['data-part']] : []);
  return { parts, texts, hosts, part: (name) => hosts.find((host) => host.props['data-part'] === name) };
}

const classOf = (host: Host): string => typeof host.props.class === 'string' ? host.props.class : '';

describe('谷地夜市的开放条件', () => {
  it('山城可以经营就开放：水乡有过结局，或者山城已有存档，和地图册里山城的卡同一个条件', async () => {
    expect(VALLEY_NIGHT_ID).toBe('valley-night');
    expect(valleyNightUnlocked(false)).toBe(false);
    expect(valleyNightUnlocked(true)).toBe(true);
    const empty = new MemoryStore();
    expect(await mountainCareerReached(empty)).toBe(false);
    const ended = new MemoryStore();
    await rememberCityEnding(ended, 'waterTown');
    expect(await mountainCareerReached(ended)).toBe(true);
    // 原城的结局只开放水乡，不开放山城
    const original = new MemoryStore();
    await rememberCityEnding(original, 'original');
    expect(await mountainCareerReached(original)).toBe(false);
  });

  it('只看山城能不能经营：任何挑战的成绩都不开放它，旧版本的成绩也不影响，不看原城是否完成', () => {
    const everything: ChallengeRecords = { 'first-shift': done, 'double-peak': done, 'water-market': done, 'rain-shift': done, 'meal-rush': done, 'plaza-relay': done, 'east-trains': done, 'twin-ferries': done, 'plaza-ground': done };
    expect(shiftUnlocked(everything, true, 'valley-night')).toBe(false);
    expect(shiftUnlocked(everything, true, 'valley-night', false)).toBe(false);
    expect(shiftUnlocked(records(), false, 'valley-night', true)).toBe(true);
    // 六关要先完成原城再按顺序解锁，谷地夜市不要
    expect(shiftReachable(records(), false, false, 'valley-night', true)).toBe(true);
    expect(shiftReachable(records(), false, false, 'valley-night', false)).toBe(false);
    expect(shiftReachable(records(), false, false, 'double-peak', true)).toBe(false);
    // 别的关的开放条件不受它影响
    expect(shiftUnlocked(records(), true, 'first-shift', true)).toBe(true);
    expect(shiftUnlocked(records(), false, 'plaza-ground', true)).toBe(false);
    for (const id of challengeIds) expect(challengeUnlocked(records(), id), id).toBe(id === 'double-peak');
  });

  it('地图册里单独一格，不进调度挑战的顺序：六关不变，没开放时按钮写开放的条件', () => {
    expect(CHALLENGES.map(({ id }) => id)).toEqual(['double-peak', 'water-market', 'rain-shift', 'meal-rush', 'plaza-relay', 'east-trains']);
    expect(challengeMapCards.map(({ id }) => id)).not.toContain('valley-night');
    const closed = stageEntries(records(), true, true).valleyNight;
    expect([closed.unlocked, closed.lockedText, closed.part, closed.card]).toEqual([false, '完成水乡经营后开放', 'menu-challenge-valley-night', valleyNightMapCard]);
    const open = stageEntries(records(), false, false, {}, true).valleyNight;
    expect(open.unlocked).toBe(true);
    // 老街首班、双渡口、广场地面配送的格不受影响
    const all = stageEntries(records(), false, false, {}, true);
    expect([all.firstShift.unlocked, all.twinFerries.unlocked, all.plazaGround.unlocked]).toEqual([false, false, false]);
    expect(all.sequence.map(({ card }) => card.id)).toEqual(CHALLENGES.map(({ id }) => id));
  });

  it('挑战码：谷地夜市的码读得回来，关卡没开放时提示开放条件，开放了才打开，不能靠挑战码绕过', () => {
    const code9 = encodeChallengeCode('valley-night', 4821);
    expect(decodeChallengeCode(code9)).toEqual({ ok: true, id: 'valley-night', orders: 4821 });
    const locked = resolveChallengeCode(code9, records(), true, true, false);
    expect(locked).toEqual({ ok: false, message: '「谷地夜市」在完成水乡经营后开放。' });
    expect(resolveChallengeCode(code9, records(), false, false, true)).toEqual({ ok: true, id: 'valley-night', orders: 4821 });
    // 原来的码不受影响
    expect(resolveChallengeCode(encodeChallengeCode('plaza-ground', 4821), records(), false, false, true).ok).toBe(false);
  });

  it('网址和 game.ts：按山城能不能经营创建这一关，没有下一关，地图册里点开不看原城是否完成', () => {
    const game = code('game.ts');
    expect(game).toContain('const mountainOpen = challengeId === VALLEY_NIGHT_ID && await mountainCareerReached(store, namespace);');
    expect(game).toContain('challengeId === VALLEY_NIGHT_ID && valleyNightUnlocked(mountainOpen) ? createValleyNightChallenge({ orders: requestedOrders }) : null');
    expect(game).toContain('stage.id === FIRST_SHIFT_ID || stage.id === TWIN_FERRIES_ID || stage.id === PLAZA_GROUND_ID || stage.id === VALLEY_NIGHT_ID');
    expect(game).toContain('id === VALLEY_NIGHT_ID || challengeAvailable.peek()');
    expect(game).toContain('!shiftUnlocked(records, firstShiftOpen.peek(), id, canVisitMountain())');
    expect(game).toContain("const canVisitMountain = () => city === 'mountain' || isMountainOpen(city, mountainReached, game.campaign?.ending != null);");
    expect(code('components.tsx')).toContain("challenge.id === 'first-shift' || challenge.id === 'twin-ferries' || challenge.id === 'plaza-ground' || challenge.id === 'valley-night' || challenge.id === challengeIds.at(-1) ? undefined");
  });
});

describe('地图册里的谷地夜市', () => {
  it('卡上的预览：山城，开西坡、谷地和东坡，站点是西坡的开局屋顶，限飞区取自关卡，环路是谷地的全部路段，没有收货点', () => {
    expect(valleyNightMapCard).toMatchObject({
      id: 'valley-night', city: 'mountain', stationRoofs: [0], focusDistricts: [0, 1, 2], airspace: VALLEY_NIGHT_CHALLENGE.airspace,
    });
    expect(valleyNightMapCard.stationRoofs).toEqual(challengeStationRoofs(VALLEY_NIGHT_CHALLENGE));
    expect(valleyNightMapCard.deliveryHotspots).toEqual(challengeDeliveryHotspots(VALLEY_NIGHT_CHALLENGE));
    expect(valleyNightMapCard.ground).toEqual(valleyNightMapGround());
    expect(valleyNightMapCard.shopIds).toBeUndefined();
    const ground = valleyNightMapGround();
    expect(ground.roads).toHaveLength(12);
    expect(ground.drop).toBeUndefined();
    const { nodes, edges } = MOUNTAIN_VALLEY_ROADS;
    for (const [index, [x0, y0, x1, y1]] of ground.roads.entries()) {
      const edge = edges[index]!;
      expect([x0, y0, x1, y1]).toEqual([nodes[edge.a]!.x, nodes[edge.a]!.y, nodes[edge.b]!.x, nodes[edge.b]!.y]);
    }
    expect(VALLEY_NIGHT_FOCUS).toEqual([0, 1, 2]);
    // 别的卡没有谷地的环路
    expect([firstShiftMapCard, twinFerriesMapCard, ...challengeMapCards].every((card) => card.ground === undefined)).toBe(true);
    expect(plazaGroundMapCard.ground!.drop).toBeDefined();
  });

  it('预览画出来的东西：西坡站一个，环路十二段，限飞区一块，没有收货点，收货楼是夜市里的三栋和东坡的六栋', () => {
    const { hosts } = walkTree(StageCard({ entry: stageEntries(records(), false, false, {}, true).valleyNight }));
    const withClass = (name: string) => hosts.filter((host) => classOf(host).split(' ').includes(name));
    expect(withClass('map-preview-station').map((host) => host.props['data-roof'])).toEqual([0]);
    expect(withClass('map-preview-road')).toHaveLength(12);
    expect(hosts.filter((host) => host.props['data-ground-drop'] !== undefined)).toEqual([]);
    expect(withClass('map-preview-airspace')).toHaveLength(1);
    expect(withClass('map-preview-delivery').map((host) => host.props['data-building'])).toEqual([12, 13, 14, 24, 27, 33, 34, 37, 40]);
    expect(withClass('map-preview-meal-shop')).toEqual([]);
    expect(withClass('map-stage-preview')).toHaveLength(1);
  });

  it('卡上写题目、地点和简介，开放之后按钮写「进入挑战」，有成绩写「再玩一班」，没开放写开放条件', () => {
    const text = STR.challenge.stages['valley-night'];
    expect([text.title, text.area]).toEqual(['谷地夜市', '山城 · 谷地广场、东坡住宅']);
    const open = walkTree(StageCard({ entry: stageEntries(records(), false, false, {}, true).valleyNight }));
    for (const line of [text.title, text.area, text.brief, STR.mapPicker.startChallenge]) expect(open.texts, line).toContain(line);
    const closed = walkTree(StageCard({ entry: stageEntries(records(), false, false).valleyNight }));
    expect(closed.texts).toContain('完成水乡经营后开放');
    expect(closed.hosts.find((host) => host.props['data-part'] === 'menu-challenge-valley-night')!.props.disabled).toBe(true);
    expect(open.hosts.find((host) => host.props['data-part'] === 'menu-challenge-valley-night')!.props.disabled).toBe(false);
    const best: ChallengeRecord = { stretch: true, rates: [100, 88], onTime: 17 };
    const replay = walkTree(StageCard({ entry: stageEntries(records({ 'valley-night': best }), false, false, {}, true).valleyNight }));
    expect(replay.texts).toContain(STR.mapPicker.replayChallenge);
    expect(replay.texts).toContain(`最佳一班${GAP}100% / 88%`);
  });

  it('地图册的部件：单独一格，放在广场地面配送的格后面，山城能不能经营取自 cityTravel', () => {
    const picker = code('map-picker.tsx');
    const grid = picker.indexOf('data-part="map-valley-night"');
    expect(grid).toBeGreaterThan(picker.indexOf('data-part="map-plaza-ground"'));
    expect(picker.slice(grid, grid + 120)).toContain('<StageCard entry={valleyNight} />');
    expect(picker).toContain('const { firstShift, sequence, twinFerries, plazaGround, valleyNight } = stageEntries(');
    // 山城的卡、谷地夜市的卡和挑战码用同一个判断，不直接读开局时算好的 mountainReached
    expect(picker).toContain('return isMountainOpen(current, mountainReached, uiData.value?.ending != null);');
    expect(picker).toContain('resolveChallengeCode(text, challengeRecords.value, firstShiftOpen.value, challengeAvailable.value, mountainOpenNow())');
    expect(picker).toContain('challengeRecords.value, firstShiftOpen.value, available, orderSetRecords.value, mountainOpenNow(),');
    expect(picker.match(/cityTravel\.value\.mountainReached/g)).toBeNull();
  });
});

describe('开班纸条上的选择', () => {
  it('默认：南口，按预计送达派单，什么也不买，三个买东西的按钮写价格，价格取自关卡', () => {
    const challenge = createValleyNightChallenge();
    const choices = valleyNightChoices(challenge.view().valleyNight!, 508);
    expect(choices.stations.map(({ text, pressed }) => [text, pressed])).toEqual([['夜市南口', true], ['夜市北口', false]]);
    expect(choices.modes.map(({ text, pressed }) => [text, pressed])).toEqual([['按预计送达派单', true], ['限飞时车留给夜市内订单', false]]);
    expect(choices.purchases.map(({ text, pressed, dim }) => [text, pressed, dim])).toEqual([
      [`购买地面车${GAP}¥180`, false, false], [`新建中转站${GAP}¥150`, false, false], [`购买货运机${GAP}¥508`, false, false],
    ]);
    expect(choices.stations.map(({ change }) => change)).toEqual([{ station: 'near' }, { station: 'far' }]);
    expect(choices.modes.map(({ change }) => change)).toEqual([{ mode: 'eta' }, { mode: 'reserveDuringRestriction' }]);
    expect(choices.purchases.map(({ change }) => change)).toEqual([{ extraVehicle: true }, { reach: 'transfer' }, { reach: 'cargo' }]);
  });

  it('选了的按下，再点一下取消：地面车是开关，中转站和货运机互相换', () => {
    const challenge = prepare({ station: 'far', mode: 'reserveDuringRestriction', extraVehicle: true, reach: 'transfer' });
    const choices = valleyNightChoices(challenge.view().valleyNight!, 508);
    expect(choices.stations.map(({ pressed }) => pressed)).toEqual([false, true]);
    expect(choices.modes.map(({ pressed }) => pressed)).toEqual([false, true]);
    expect(choices.purchases.map(({ pressed }) => pressed)).toEqual([true, true, false]);
    expect(choices.purchases.map(({ change }) => change)).toEqual([{ extraVehicle: false }, { reach: 'none' }, { reach: 'cargo' }]);
  });

  it('钱不够买的变淡：买了地面车，货运机变淡，中转站不变淡，买了货运机，地面车变淡', () => {
    const withVehicle = valleyNightChoices(prepare({ extraVehicle: true }).view().valleyNight!, 508);
    expect(withVehicle.purchases.map(({ dim }) => dim)).toEqual([false, false, true]);
    const withCargo = valleyNightChoices(prepare({ reach: 'cargo' }).view().valleyNight!, 508);
    expect(withCargo.purchases.map(({ dim }) => dim)).toEqual([true, false, false]);
    // 中转站和货运机互相换，不是两样都买：选了货运机再点中转站，换成中转站
    expect(withCargo.purchases[1]!.change).toEqual({ reach: 'transfer' });
  });

  it('花费的算法和关卡一致：地面车 180，中转站 150，货运机 508，同一时间只有中转站和货运机里的一样', () => {
    const { prices } = createValleyNightChallenge().view().valleyNight!;
    const plans: ValleyNightPlan[] = [
      { station: 'near', mode: 'eta', extraVehicle: false, reach: 'none' }, { station: 'near', mode: 'eta', extraVehicle: true, reach: 'none' },
      { station: 'near', mode: 'eta', extraVehicle: false, reach: 'transfer' }, { station: 'near', mode: 'eta', extraVehicle: true, reach: 'transfer' },
      { station: 'far', mode: 'reserveDuringRestriction', extraVehicle: false, reach: 'cargo' },
    ];
    expect(plans.map((plan) => valleyNightCost(plan, prices))).toEqual([0, 180, 150, 330, 508]);
    for (const plan of plans) {
      const challenge = prepare(plan);
      expect(challenge.view().spent, JSON.stringify(plan)).toBe(valleyNightCost(plan, prices));
    }
  });

  it('开班后写出的做法：地面站的路口，派单方式，再加买了什么，每样一行，没买的不写', () => {
    expect(valleyNightPlanLines({ station: 'near', mode: 'eta', extraVehicle: false, reach: 'none' })).toEqual([
      { key: 'station', text: `地面站${GAP}夜市南口` }, { key: 'mode', text: `派单方式${GAP}按预计送达派单` },
    ]);
    expect(valleyNightPlanLines({ station: 'far', mode: 'reserveDuringRestriction', extraVehicle: true, reach: 'cargo' })).toEqual([
      { key: 'station', text: `地面站${GAP}夜市北口` }, { key: 'mode', text: `派单方式${GAP}限飞时车留给夜市内订单` },
      { key: 'vehicle', text: '已购买地面车' }, { key: 'cargo', text: '已购买货运机' },
    ]);
    expect(valleyNightPlanLines({ station: 'near', mode: 'eta', extraVehicle: true, reach: 'transfer' }).map(({ key }) => key)).toEqual(['station', 'mode', 'vehicle', 'transfer']);
  });

  it('纸条上有题目、地点、预算、说明、地图视角、限飞时段、两项目标、进阶说明和三组选择、开始值班', () => {
    const challenge = createValleyNightChallenge();
    const { parts, texts } = render(panelView(challenge), { onValleyPlan: () => undefined, onFocusDistrict: () => undefined, onFocusAirspace: () => undefined });
    for (const part of [
      'challenge-prep', 'challenge-location', 'challenge-budget', 'challenge-instructions', 'challenge-focus-controls', 'challenge-airspace', 'challenge-prep-goal-0',
      'challenge-prep-goal-1', 'challenge-valley-plan', 'challenge-valley-stations', 'challenge-valley-modes', 'challenge-valley-purchases',
      'challenge-valley-station-near', 'challenge-valley-station-far', 'challenge-valley-mode-eta', 'challenge-valley-mode-reserveDuringRestriction',
      'challenge-valley-purchase-vehicle', 'challenge-valley-purchase-transfer', 'challenge-valley-purchase-cargo', 'challenge-start', 'challenge-return',
    ]) expect(parts, part).toContain(part);
    for (const text of [
      '谷地夜市', '山城 · 谷地广场、东坡住宅', '1 个站点，4 架无人机', '准备预算 ¥508', STR.challenge.stages['valley-night'].help, '即将限飞', '17:50 至 18:50',
      '夜市内订单准时率至少 70%', '东坡订单准时率至少 60%', '下单时段 17:50 至 18:50', '下单时段 17:10 至 20:10', '地面站建在',
      '夜市内订单准时率达到 90%、东坡订单准时率达到 80%，可获进阶成绩。', '开始值班', '返回经营',
    ]) expect(texts, text).toContain(text);
    // 两项目标的进阶线不同，写逐项的说明，不写整关的那一句
    expect(texts).not.toContain('两项目标准时率都达到 90%，可获进阶成绩。');
    expect(stretchLineShared(challenge.view())).toBe(false);
    expect(stretchEachText(challenge.view())).toBe('夜市内订单准时率达到 90%、东坡订单准时率达到 80%，可获进阶成绩。');
    // 没买东西，预算一行不写剩余
    expect(texts).not.toContain('剩余 ¥508');
  });

  it('按下的反白（aria-pressed），钱不够的变淡（dim 类），点按钮把改动交给 onValleyPlan', () => {
    const challenge = createValleyNightChallenge();
    const changes: Partial<ValleyNightPlan>[] = [];
    const view = render(panelView(challenge), { onValleyPlan: (change: Partial<ValleyNightPlan>) => changes.push(change) });
    const pressed = (name: string) => view.part(name)!.props['aria-pressed'];
    expect([pressed('challenge-valley-station-near'), pressed('challenge-valley-station-far'), pressed('challenge-valley-mode-eta'), pressed('challenge-valley-purchase-cargo')])
      .toEqual([true, false, true, false]);
    for (const name of ['challenge-valley-station-far', 'challenge-valley-mode-reserveDuringRestriction', 'challenge-valley-purchase-vehicle', 'challenge-valley-purchase-transfer']) {
      (view.part(name)!.props.onClick as () => void)();
    }
    expect(changes).toEqual([{ station: 'far' }, { mode: 'reserveDuringRestriction' }, { extraVehicle: true }, { reach: 'transfer' }]);
    const chosen = render(panelView(prepare({ station: 'far', extraVehicle: true })), { onValleyPlan: () => undefined });
    expect(chosen.part('challenge-valley-station-far')!.props['aria-pressed']).toBe(true);
    expect(classOf(chosen.part('challenge-valley-purchase-cargo')!).split(' ')).toContain('dim');
    expect(classOf(chosen.part('challenge-valley-purchase-transfer')!).split(' ')).not.toContain('dim');
  });

  it('买了东西，预算一行写剩余，纸条上的飞机数跟着货运机加一，取消之后恢复', () => {
    const challenge = prepare({ extraVehicle: true, reach: 'transfer' });
    expect(challenge.view()).toMatchObject({ budget: 508, spent: 330, remainingBudget: 178, phase: 'setup' });
    expect(render(panelView(challenge), { onValleyPlan: () => undefined }).texts).toEqual(expect.arrayContaining(['准备预算 ¥508', '剩余 ¥178', '1 个站点，4 架无人机']));
    const cargo = prepare({ reach: 'cargo' });
    expect(render(panelView(cargo), { onValleyPlan: () => undefined }).texts).toEqual(expect.arrayContaining(['剩余 ¥0', '1 个站点，5 架无人机']));
    expect(cargo.valleyNight.setPlan({ reach: 'none' })).toBe(true);
    expect(render(panelView(cargo), { onValleyPlan: () => undefined }).texts).toEqual(expect.arrayContaining(['1 个站点，4 架无人机']));
    expect(fleetOf(cargo.state, 0)).toBe(4);
  });

  it('开班前的地图视角按钮是全图和三个片区，片区的名字按山城写', () => {
    expect(districtName(0, 'mountain')).toBe('西坡餐街');
    const view = render(panelView(createValleyNightChallenge()), { onFocusDistrict: () => undefined });
    expect(view.parts).toEqual(expect.arrayContaining(['challenge-district-overview', 'challenge-district-0', 'challenge-district-1', 'challenge-district-2']));
    expect(view.texts).toEqual(expect.arrayContaining(['全图', '西坡餐街', '谷地广场', '东坡住宅']));
    expect(code('challenge-panel.tsx')).toContain("'valley-night': VALLEY_NIGHT_FOCUS,");
  });

  it('选择只在开班前给：部件没有 onValleyPlan 时不画，别的关卡的纸条上没有这几块', () => {
    const challenge = createValleyNightChallenge();
    expect(render(panelView(challenge)).parts).not.toContain('challenge-valley-plan');
    const other = render({ ...panelView(challenge), id: 'plaza-relay', valleyNight: null }, { onValleyPlan: () => undefined });
    for (const part of ['challenge-valley-plan', 'challenge-valley-station-near', 'challenge-valley-lines']) expect(other.parts, part).not.toContain(part);
    expect(code('components.tsx')).toContain("onValleyPlan={challenge.id === 'valley-night' ? actions.setValleyNightPlan : undefined}");
  });
});

describe('交给核心的计划', () => {
  it('点按钮的改动交给关卡的 setPlan，开班前生效，开班时落实：选了的路口、派单方式、地面车和中转站', () => {
    const challenge = createValleyNightChallenge();
    const choices = valleyNightChoices(challenge.view().valleyNight!, 508);
    for (const change of [choices.stations[1]!.change, choices.modes[1]!.change, choices.purchases[0]!.change, choices.purchases[1]!.change]) {
      expect(challenge.valleyNight.setPlan(change)).toBe(true);
    }
    expect(challenge.valleyNight.plan()).toEqual({ station: 'far', mode: 'reserveDuringRestriction', extraVehicle: true, reach: 'transfer' });
    expect(challenge.state.ground!.mode).toBe('eta');
    expect(challenge.state.ground!.vehicles).toHaveLength(0);
    challenge.start();
    expect(challenge.state.ground!.mode).toBe('reserveDuringRestriction');
    expect(challenge.state.ground!.vehicles).toHaveLength(2);
    expect(challenge.state.transfer!.stations).toHaveLength(1);
    expect(challenge.view().valleyNight!.plan).toEqual({ station: 'far', mode: 'reserveDuringRestriction', extraVehicle: true, reach: 'transfer' });
  });

  it('钱不够时点按钮没有用：买了地面车再点货运机，选择不变', () => {
    const challenge = prepare({ extraVehicle: true });
    const choices = valleyNightChoices(challenge.view().valleyNight!, 508);
    expect(choices.purchases[2]!.dim).toBe(true);
    expect(challenge.valleyNight.setPlan(choices.purchases[2]!.change)).toBe(false);
    expect(challenge.valleyNight.plan()).toEqual({ station: 'near', mode: 'eta', extraVehicle: true, reach: 'none' });
  });

  it('game.ts 里点选择的动作交给关卡，关卡拒绝时（已开班或超预算）什么也不做', () => {
    const game = code('game.ts');
    expect(game).toContain("const controls = challenge !== null && 'valleyNight' in challenge ? challenge.valleyNight : null;");
    expect(game).toContain('actions.setValleyNightPlan = (change) => {');
    expect(game).toContain("(view.plazaGround?.plan.extraDrone === true || view.valleyNight?.plan.reach === 'cargo') ? 1 : 0");
    expect(code('state.ts')).toContain('setValleyNightPlan(change: Partial<ValleyNightPlan>): void;');
  });
});

describe('值班纸条和结算纸条', () => {
  it('值班纸条写出所选的做法，选择收起，数订单原因的一行写在做法下面', () => {
    const challenge = prepare({ station: 'far', extraVehicle: true, reach: 'transfer' });
    challenge.start();
    const running = render(panelView(challenge, { plazaReasons: { ground: 2, waitingForLift: 1, detour: 0 } }), { onValleyPlan: () => undefined });
    expect(running.parts).toContain('challenge-running');
    expect(running.parts).not.toContain('challenge-valley-plan');
    expect(running.parts).toEqual(expect.arrayContaining(['challenge-valley-lines', 'challenge-valley-line-station', 'challenge-valley-line-mode', 'challenge-valley-line-vehicle', 'challenge-valley-line-transfer']));
    expect(running.parts).not.toContain('challenge-valley-line-cargo');
    expect(running.texts).toEqual(expect.arrayContaining([`地面站${GAP}夜市北口`, `派单方式${GAP}按预计送达派单`, '已购买地面车', '已新建中转站']));
    const reasons = plazaGroundReasonLine({ ground: 2, waitingForLift: 1, detour: 0 })!;
    expect(reasons).toBe(`地面配送 2 单${GAP}等待解禁 1 单`);
    expect(running.part('challenge-valley-reasons')).toBeDefined();
    expect(running.texts).toContain(reasons);
    // 没有订单原因时整行不写
    expect(render(panelView(challenge, { plazaReasons: { ground: 0, waitingForLift: 0, detour: 0 } })).parts).not.toContain('challenge-valley-reasons');
  });

  it('结算纸条写所选的做法，两项目标各写准时率、差几单和未达标时的重试建议', () => {
    const challenge = play();
    const view = challenge.view();
    expect(view).toMatchObject({ phase: 'complete', passed: false });
    const result = render(panelView(challenge));
    expect(result.parts).toEqual(expect.arrayContaining(['challenge-result', 'challenge-valley-lines', 'challenge-goal-0', 'challenge-goal-1', 'challenge-retry']));
    expect(result.texts).toEqual(expect.arrayContaining([`地面站${GAP}夜市南口`, '夜市内订单', '东坡订单', STR.challenge.missed]));
    // 默认做法夜市内订单过线、东坡订单不过线：只有第二项有重试建议
    expect(result.parts).not.toContain('challenge-retry-hint-0');
    expect(result.parts).toContain('challenge-retry-hint-1');
    expect(result.texts).toContain('试在谷地新建中转站，或购买一架货运机。');
    expect(result.texts).toContain('目标 60%');
    // 东坡订单这一项里最多单没有准时的下单时段，写在重试建议的上面，片区名按山城写
    expect(result.texts.some((text) => text.startsWith('东坡住宅 '))).toBe(true);
  });

  it('夜市内订单没过线的做法：重试建议写南口和再买一辆地面车，片区名是谷地广场', () => {
    const challenge = play({ station: 'far', mode: 'reserveDuringRestriction', reach: 'transfer' });
    expect(challenge.view().goals[0].result!.passed).toBe(false);
    const result = render(panelView(challenge));
    expect(result.parts).toContain('challenge-retry-hint-0');
    expect(result.texts).toContain('试把地面站建在夜市南口，或再购买一辆地面车。');
    expect(result.texts.some((text) => text.startsWith('谷地广场 '))).toBe(true);
  });

  it('通关的结算：南口留车货运机进阶，写进阶达标，没有「下一关」，也不写调度挑战六关全部通过', () => {
    const challenge = play({ mode: 'reserveDuringRestriction', reach: 'cargo' });
    const view = challenge.view();
    expect([view.passed, view.stretch]).toEqual([true, true]);
    const result = render(panelView(challenge, { firstClear: true }));
    expect(result.texts).toEqual(expect.arrayContaining([STR.challenge.passed, STR.challenge.advanced, STR.challenge.firstClear]));
    expect(result.texts).not.toContain(STR.challenge.allCleared);
    expect(result.parts).not.toContain('challenge-next');
    expect(result.parts).toContain('challenge-retry');
  });
});

describe('成绩记录', () => {
  it('谷地夜市在记成绩的列表里，排在广场地面配送后面：班次记录和首通奖励按列表通用地取', () => {
    expect(recordedShiftIds()).toEqual(['first-shift', ...challengeIds, 'twin-ferries', 'plaza-ground', 'valley-night']);
    expect(flagUnlocked(records({ 'valley-night': done }))).toBe(true);
    expect(isFirstClear(records(), true)).toBe(true);
    expect(isFirstClear(records({ 'valley-night': done }), true)).toBe(false);
  });

  it('通关写成绩，进阶优先，再比两项目标合计的准时单数，写在这一版的键下面，旧版本的成绩读得到', async () => {
    const store = new MemoryStore();
    const key = `${DEFAULT_NAMESPACE}challenge.valley-night.v${VALLEY_NIGHT_CHALLENGE.version}`;
    const plain = play({ reach: 'transfer' });
    expect(plain.view().passed).toBe(true);
    await saveChallengeRecord(store, plain.view(), undefined, '2026-12-06');
    expect(JSON.parse((await store.get(key))!)).toEqual({ stretch: false, rates: [70, 62], onTime: 12, passedOn: '2026-12-06' });
    const best = play({ mode: 'reserveDuringRestriction', reach: 'cargo' });
    await saveChallengeRecord(store, best.view(), undefined, '2026-12-07');
    // 进阶比不进阶好，首次通过的日期保留
    expect(JSON.parse((await store.get(key))!)).toEqual({ stretch: true, rates: [90, 87], onTime: 16, passedOn: '2026-12-06' });
    await saveChallengeRecord(store, plain.view(), undefined, '2026-12-08');
    expect(JSON.parse((await store.get(key))!)).toMatchObject({ stretch: true, onTime: 16 });
    const read = await readChallengeRecords(store);
    expect(read['valley-night']).toEqual({ stretch: true, rates: [90, 87], onTime: 16, passedOn: '2026-12-06' });
    expect(bestScoreText('valley-night', read['valley-night']!)).toBe(`最佳一班${GAP}90% / 87%`);
    expect(shiftRecordRows(read).at(-1)).toMatchObject({ id: 'valley-night', title: '谷地夜市', best: `最佳一班${GAP}90% / 87%`, advanced: '进阶达标' });
    // 没通关的一班不写成绩
    const failed = play();
    const empty = new MemoryStore();
    await saveChallengeRecord(empty, failed.view());
    expect(await empty.get(key)).toBeNull();
    // 旧版本的成绩仍然读得到，标成旧版通关
    const older = new MemoryStore({ [`${DEFAULT_NAMESPACE}challenge.valley-night.v${VALLEY_NIGHT_CHALLENGE.version}`]: JSON.stringify({ stretch: false, rates: [80, 80], onTime: 14 }) });
    expect((await readChallengeRecords(older))['valley-night']).toEqual({ stretch: false, rates: [80, 80], onTime: 14 });
  });

  it('换过订单的一班和原来的订单用同一套面板，订单组和挑战码写在纸条上', () => {
    const challenge = createValleyNightChallenge({ orders: 4821 });
    expect(challenge.orders).toBe(4821);
    const code9 = encodeChallengeCode('valley-night', 4821);
    const view = panelView(challenge, { orders: { number: 4821, code: code9, canSwitch: true } });
    const { texts, parts } = render(view, { onValleyPlan: () => undefined, onSwitchOrders: () => undefined, onOriginalOrders: () => undefined, onCopyCode: () => undefined });
    expect(parts).toEqual(expect.arrayContaining(['challenge-orders', 'challenge-code-row', 'challenge-orders-switch', 'challenge-orders-original']));
    expect(texts).toContain(code9);
    expect(createChallenge('double-peak').definition.id).toBe('double-peak');
  });
});

describe('文字', () => {
  it('关卡名、地点、简介和帮助', () => {
    const text = STR.challenge.stages['valley-night'];
    expect(text.title).toBe('谷地夜市');
    expect(text.brief).toBe('夜市限飞时，只有地面车能把单送进夜市。西坡站的无人机满电也无法往返东坡较远的楼。送往这些楼的订单需要中转站或货运机。');
    expect(text.help).toBe('开班前选择地面站的路口和派单方式。地面站自带一辆地面车。准备预算可以再购买一辆地面车、新建中转站，或者改为购买货运机。中转站建在谷地东北角。');
  });

  it('简介和帮助说的与关卡一致：西坡站的无人机满电也往返不了东坡较远的楼，较近的楼往返得了，地面站自带一辆地面车', () => {
    const text = STR.challenge.stages['valley-night'];
    expect(text.brief).toContain('满电也无法往返东坡较远的楼');
    expect(text.help).toContain('地面站自带一辆地面车');
    expect(text.help).toContain('新建中转站');
    const state = prepare().state;
    const drone = state.drones[0]!;
    const west = state.world.merchants.filter((shop) => shop.district === 0);
    const east = state.world.buildings.filter((building) => building.district === 2);
    // 满电也直接回不了站，是核心判定远途订单的同一条规矩（orderNeedsTransfer 按这个函数算）
    const far = (shop: (typeof west)[number], building: (typeof east)[number]): boolean =>
      tripNeedsTransfer(state, drone, shop, building, Math.hypot(shop.x - building.x, shop.y - building.y));
    const unreachable = east.filter((building) => west.every((shop) => far(shop, building)));
    const reachable = east.filter((building) => west.some((shop) => !far(shop, building)));
    expect(unreachable.length).toBeGreaterThan(0);
    expect(reachable.length).toBeGreaterThan(0);
    const station = state.stations[0]!;
    const away = (building: (typeof east)[number]): number => Math.hypot(building.x - station.x, building.y - station.y);
    expect(Math.min(...unreachable.map(away))).toBeGreaterThan(Math.min(...reachable.map(away)));
    // 地面站自带的第一辆车：不买第二辆时开班后也有一辆
    const started = prepare();
    started.start();
    expect(started.state.ground!.vehicles).toHaveLength(1);
  });

  it('帮助里说的准备预算：可以再购买一辆地面车、新建中转站，或者改为购买货运机，货运机用完全部预算，不能再加买地面车', () => {
    expect(STR.challenge.stages['valley-night'].help).toContain('准备预算可以再购买一辆地面车、新建中转站，或者改为购买货运机。');
    const challenge = createValleyNightChallenge();
    const support = challenge.valleyNight;
    expect(support.setPlan({ extraVehicle: true, reach: 'transfer' })).toBe(true);
    expect(support.setPlan({ extraVehicle: false, reach: 'cargo' })).toBe(true);
    const view = challenge.view().valleyNight!;
    expect(valleyNightCost(view.plan, view.prices)).toBe(VALLEY_NIGHT_CHALLENGE.budget);
    expect(support.setPlan({ extraVehicle: true, reach: 'cargo' })).toBe(false);
    expect(challenge.view().valleyNight!.plan).toMatchObject({ extraVehicle: false, reach: 'cargo' });
  });

  it('两项目标名、重试建议、开放条件和选择的文字', () => {
    expect(STR.challenge.goals['valley-night-inside']).toBe('夜市内订单');
    expect(STR.challenge.goals['valley-night-east']).toBe('东坡订单');
    expect(STR.challenge.retryHint.goals['valley-night-inside']).toBe('试把地面站建在夜市南口，或再购买一辆地面车。');
    expect(STR.challenge.retryHint.goals['valley-night-east']).toBe('试在谷地新建中转站，或购买一架货运机。');
    expect(STR.challenge.valleyNightLocked).toBe('完成水乡经营后开放');
    const night = STR.challenge.valleyNight;
    expect([night.stationLabel, night.stations.near, night.stations.far]).toEqual(['地面站建在', '夜市南口', '夜市北口']);
    expect([night.modes.eta, night.modes.reserveDuringRestriction]).toEqual(['按预计送达派单', '限飞时车留给夜市内订单']);
    expect([fmt(night.vehicle, { price: 120 }), fmt(night.transfer, { price: 90 }), fmt(night.cargo, { price: 318 })]).toEqual([
      `购买地面车${GAP}¥120`, `新建中转站${GAP}¥90`, `购买货运机${GAP}¥318`,
    ]);
    expect([night.vehicleChosen, night.transferChosen, night.cargoChosen]).toEqual(['已购买地面车', '已新建中转站', '已购买货运机']);
  });
});

describe('日程纸条上的限飞段名', () => {
  /** 日程纸条返回的元素树里，全部文字，和限飞这一段上按钮的悬停说明。 */
  function scheduleReading(): { texts: string[]; title: string | null } {
    const texts: string[] = [];
    let title: string | null = null;
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        node.forEach(walk);
      } else if (typeof node === 'string' || typeof node === 'number') {
        texts.push(String(node));
      } else if (node !== null && typeof node === 'object') {
        const { type, props } = node as { type?: unknown; props?: Record<string, unknown> };
        if (props?.['data-part'] === 'schedule-airspace') title = String(props.title);
        if (typeof type === 'function' && type.name !== 'Sheet') walk((type as (value: unknown) => unknown)(props));
        else walk(props?.children);
      }
    };
    const state = withMoney(quietState());
    walk(Schedule({ d: computeUiData(state) }));
    return { texts, title };
  }

  /** 挑战开班后的纸条数据里，限飞时段和关卡编号（日程纸条只读这两项和团餐批次）。 */
  function inChallenge(id: string | null): void {
    challengePanel.value = id === null ? null : ({
      id, mealBatches: null, airspace: { area: { x0: 0, y0: 0, x1: 100, y1: 100 }, start: 2300, end: 2600, phase: 'active' },
    } as never);
  }

  afterEach(() => {
    challengePanel.value = null;
  });

  it('谷地夜市这一关写「夜市限飞」，和山城经营里每天定时的限飞同一个名称，不写「广场限飞」', () => {
    inChallenge('valley-night');
    const { texts, title } = scheduleReading();
    expect(texts).toContain('夜市限飞');
    expect(texts).not.toContain('广场限飞');
    expect(title).toBe(`夜市限飞 ${fmt(STR.challenge.airspace.range, { start: clockText(2300), end: clockText(2600) })}`);
    expect(STR.hud.schedule.nightMarket).toBe('夜市限飞');
  });

  it('广场接驳和广场地面配送仍写「广场限飞」', () => {
    for (const id of ['plaza-relay', 'plaza-ground']) {
      inChallenge(id);
      const { texts, title } = scheduleReading();
      expect(texts, id).toContain('广场限飞');
      expect(texts, id).not.toContain('夜市限飞');
      expect(title, id).toMatch(/^广场限飞 /);
    }
    expect(STR.challenge.airspace.label).toBe('广场限飞');
  });

  it('按关卡取名：不在挑战里（经营模式每天定时的限飞）和谷地夜市用夜市限飞，别的关用广场限飞', () => {
    expect(airspaceLabel(null)).toBe(STR.hud.schedule.nightMarket);
    expect(airspaceLabel('valley-night')).toBe(STR.hud.schedule.nightMarket);
    const others = (Object.keys(STR.challenge.stages) as (keyof typeof STR.challenge.stages)[]).filter((id) => id !== 'valley-night');
    expect(others.length).toBeGreaterThan(0);
    for (const id of others) expect(airspaceLabel(id), id).toBe(STR.challenge.airspace.label);
  });

  it('日程纸条的源码按关卡取段名：段名和悬停说明都走 airspaceLabel，不直接写广场限飞', () => {
    const source = code('components.tsx');
    expect(source).toContain("import { airspaceLabel } from './daily-airspace.ts';");
    expect(source).toContain('airspaceLabel(challengeAirspace === null ? null : challengePanel.value?.id ?? null)');
    expect(source).not.toContain('STR.challenge.airspace.label');
  });
});

describe('开班前地图上的两个候选路口', () => {
  const NEAR = MOUNTAIN_VALLEY_ROADS.nodes[5]!;
  const FAR = MOUNTAIN_VALLEY_ROADS.nodes[1]!;

  /** 元素树里带 data-part 的元素：部件名、属性、里面的文字。 */
  function elements(node: unknown): { part: string; props: Props; text: string }[] {
    const out: { part: string; props: Props; text: string }[] = [];
    const text = (n: unknown): string => (Array.isArray(n) ? n.map(text).join('') : typeof n === 'string' || typeof n === 'number' ? String(n) : n !== null && typeof n === 'object' ? text((n as { props?: { children?: unknown } }).props?.children) : '');
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) {
        n.forEach(walk);
        return;
      }
      if (n === null || typeof n !== 'object') return;
      const { props } = n as { props?: Props };
      if (typeof props?.['data-part'] === 'string') out.push({ part: props['data-part'], props, text: text(props.children) });
      walk(props?.children);
    };
    walk(node);
    return out;
  }

  it('标夜市南口和夜市北口两处，位置是环路的节点 5 和节点 1，选中的是计划里的那一个', () => {
    const near = valleyNightNodeMarks(prepare().state, prepare().valleyNight.plan());
    expect(near).toEqual([
      { station: 'near', text: '夜市南口', x: NEAR.x, y: NEAR.y, selected: true },
      { station: 'far', text: '夜市北口', x: FAR.x, y: FAR.y, selected: false },
    ]);
    const far = prepare({ station: 'far' });
    expect(valleyNightNodeMarks(far.state, far.valleyNight.plan()).map(({ station, selected }) => [station, selected])).toEqual([['near', false], ['far', true]]);
  });

  it('名称取自词表，和开班纸条上两个按钮的字一样', () => {
    const challenge = prepare();
    const marks = valleyNightNodeMarks(challenge.state, challenge.valleyNight.plan());
    expect(marks.map(({ text }) => text)).toEqual(valleyNightChoices(challenge.view().valleyNight!, 508).stations.map(({ text }) => text));
  });

  it('状态里没有环路时不标', () => {
    const challenge = prepare();
    const bare = { ...challenge.state, ground: undefined };
    expect(valleyNightNodeMarks(bare, challenge.valleyNight.plan())).toEqual([]);
  });

  it('部件：没有标记时什么也不画，有标记时每个路口一组，选中的带 selected，名称写在组里', () => {
    valleyNightNodes.value = [];
    expect(ValleyNightNodes()).toBeNull();
    valleyNightNodes.value = [
      { station: 'near', text: '夜市南口', x: 960, y: 700, selected: true },
      { station: 'far', text: '夜市北口', x: 940, y: 580, selected: false },
    ];
    const parts = elements(ValleyNightNodes());
    expect(parts.map(({ part }) => part)).toEqual(['valley-night-nodes', 'valley-night-node-near', 'valley-night-node-far']);
    expect(parts[1]!.props['data-selected']).toBe('true');
    expect(parts[2]!.props['data-selected']).toBe('false');
    expect(String(parts[1]!.props.class)).toContain('selected');
    expect(String(parts[2]!.props.class)).not.toContain('selected');
    expect(parts[1]!.text).toBe('夜市南口');
    expect(parts[2]!.text).toBe('夜市北口');
    expect(String(parts[1]!.props.transform)).toContain('translate(960 700)');
    valleyNightNodes.value = [];
  });

  it('接线：game.ts 按镜头和开班纸条的选择排位置，只在开班前标，components.tsx 画出来，不接收点击', () => {
    const game = code('game.ts');
    expect(game).toContain('function updateValleyNightNodes(): void {');
    expect(game).toContain("panel?.phase === 'setup' && panel.valleyNight !== null");
    expect(game.match(/updateValleyNightNodes\(\);/g)!.length).toBeGreaterThanOrEqual(2);
    expect(code('components.tsx')).toContain('<ValleyNightNodes />');
    expect(code('valley-night-map.tsx')).not.toContain('onClick');
  });
});
