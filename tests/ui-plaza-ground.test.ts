// 广场地面配送接进界面：开放条件，地图册里的卡和预览（不画开局站，画环路和收货点），开班纸条上的派单方式和补机，
// 交给核心的计划，开班之后不能改，结算的两项目标和重试提示，成绩记录，订单详情里的原因，值班纸条上数订单原因的一行，
// 地图册的最佳成绩和班次记录共用一份写法，和文字。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CHALLENGES, PLAZA_GROUND_CHALLENGE, PLAZA_GROUND_DROP, PLAZA_GROUND_NETWORK, challengeDeliveryHotspots, challengeStationRoofs, createChallenge,
  createPlazaGroundChallenge,
} from '../src/app/index.ts';
import { PLAZA_GROUND_TRAFFIC } from '../src/app/challenge-traffic.ts';
import type { PlazaGroundChallenge, PlazaGroundPlan } from '../src/app/index.ts';
import { STR, districtName, fmt } from '../src/content/strings.zh.ts';
import { OrderStatus, fleetOf, hashState, mapForCity, orderById, orderReason } from '../src/core/index.ts';
import type { OrderReason, SimState } from '../src/core/index.ts';
import { DEFAULT_NAMESPACE, MemoryStore } from '../src/save/index.ts';
import {
  PLAZA_GROUND_FOCUS, orderReasonText, plazaGroundChoices, plazaGroundHotspots, plazaGroundMapGround, plazaGroundPlanLines, plazaGroundReasonCounts,
  plazaGroundReasonLine,
} from '../src/ui/challenge-plaza-ground.ts';
import type { PlazaGroundReasons } from '../src/ui/challenge-plaza-ground.ts';
import {
  PLAZA_GROUND_AFTER, PLAZA_GROUND_ID, challengeIds, challengeMapCards, challengeUnlocked, firstShiftMapCard, flagUnlocked, isFirstClear, plazaGroundMapCard,
  plazaGroundUnlocked, readChallengeRecords, recordedShiftIds, saveChallengeRecord, shiftUnlocked, stageEntries, twinFerriesMapCard, twinFerriesUnlocked,
} from '../src/ui/challenge-mode.ts';
import type { ChallengeRecord, ChallengeRecords, ShiftId, StageEntry } from '../src/ui/challenge-mode.ts';
import { orderHoverText } from '../src/ui/names.ts';
import { bestScoreText, shiftRecordRows } from '../src/ui/shift-records.ts';

/**
 * 面板和地图册是 .tsx，测试用的 tsconfig 没有 jsx 设置，不能静态引用，这里用变量路径在运行时载入。
 * 它们返回的是 Preact 的元素树，不开浏览器就能读。
 */
const PANEL_PATH = '../src/ui/challenge-panel.tsx';
const PICKER_PATH = '../src/ui/map-picker.tsx';
const { ChallengePanel } = (await import(/* @vite-ignore */ PANEL_PATH)) as { ChallengePanel: (props: Record<string, unknown>) => unknown };
const { StageCard } = (await import(/* @vite-ignore */ PICKER_PATH)) as { StageCard: (props: { entry: StageEntry }) => unknown };

type PanelView = Record<string, unknown>;
type Props = Record<string, unknown>;

const RECORD_KEY = `${DEFAULT_NAMESPACE}challenge.plaza-ground.v${PLAZA_GROUND_CHALLENGE.version}`;
const GAP = '　';
const UI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui');
/** 去掉注释的界面源码，核对部件和 game.ts 接的是哪几个函数。 */
const code = (name: string): string => readFileSync(join(UI, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const done: ChallengeRecord = { stretch: false, rates: [80, 80], onTime: 10 };
const records = (rest: ChallengeRecords = {}): ChallengeRecords => rest;

// ---- 开一场，走完一班 ----

function prepare(plan: Partial<PlazaGroundPlan> = {}): PlazaGroundChallenge {
  const challenge = createPlazaGroundChallenge();
  expect(challenge.plazaGround.setPlan(plan)).toBe(true);
  return challenge;
}

/** 走完一班。vehicle 为假时是校准的对照：车停在站里一张单也不接，玩家没有这个选项，这里借它造出没达标的结算。 */
function play(plan: Partial<PlazaGroundPlan> = {}, vehicle = true): PlazaGroundChallenge {
  const challenge = prepare(plan);
  if (!vehicle) challenge.state.ground!.vehicles.splice(0);
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  return challenge;
}

/** 游戏页面给纸条的数据：关卡的会话视图，加上纸条上的站点数、飞机数。选了补机，开班之前就把这一架算进去。 */
function panelView(challenge: PlazaGroundChallenge, extra: Partial<PanelView> = {}): PanelView {
  const { state } = challenge;
  const view = challenge.view();
  const planned = view.phase === 'setup' && view.plazaGround?.plan.extraDrone === true ? 1 : 0;
  return {
    ...view, stations: state.stations.filter((station) => !station.removed).length,
    drones: state.drones.filter((drone) => !drone.removed).length + planned, mealOrdinaryPending: null, dispatchLine: null, twinBuild: null, ...extra,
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
const styleOf = (host: Host): Record<string, string> => (host.props.style ?? {}) as Record<string, string>;

describe('广场地面配送的开放条件', () => {
  it('「广场接驳」有成绩就开放，别的关的成绩都不算，旧版本的成绩也算，自己的成绩不开放自己', () => {
    expect(PLAZA_GROUND_ID).toBe('plaza-ground');
    expect(PLAZA_GROUND_AFTER).toBe('plaza-relay');
    expect(plazaGroundUnlocked(records())).toBe(false);
    expect(plazaGroundUnlocked(records({ 'plaza-relay': done }))).toBe(true);
    expect(plazaGroundUnlocked(records({ 'plaza-relay': { ...done, previousVersion: true } }))).toBe(true);
    for (const id of ['first-shift', 'double-peak', 'water-market', 'rain-shift', 'meal-rush', 'east-trains', 'twin-ferries'] as const) {
      expect(plazaGroundUnlocked(records({ [id]: done })), id).toBe(false);
    }
    expect(plazaGroundUnlocked(records({ 'plaza-ground': done }))).toBe(false);
  });

  it('shiftUnlocked 对广场地面配送只看「广场接驳」，和老街首班是否开放、六关的顺序都无关；双渡口的开放条件不变', () => {
    const cleared = records({ 'plaza-relay': done });
    expect(shiftUnlocked(cleared, false, 'plaza-ground')).toBe(true);
    expect(shiftUnlocked(records(), true, 'plaza-ground')).toBe(false);
    // 「广场接驳」要前几关都有成绩才开放，这里只给了它自己的成绩，六关的顺序仍然锁着：广场地面配送的开放不看顺序
    expect(challengeUnlocked(cleared, 'plaza-relay')).toBe(false);
    expect(twinFerriesUnlocked(cleared)).toBe(false);
    expect(shiftUnlocked(records({ 'water-market': done }), false, 'plaza-ground')).toBe(false);
  });

  it('地图册里的条目：没开放时按钮写「通过「广场接驳」后开放」，开放之后可以进，不进六关的顺序', () => {
    const closed = stageEntries(records(), true, true).plazaGround;
    expect(closed).toMatchObject({ unlocked: false, lockedText: '通过「广场接驳」后开放', part: 'menu-challenge-plaza-ground', record: undefined });
    expect(closed.card).toBe(plazaGroundMapCard);
    const open = stageEntries(records({ 'plaza-relay': done }), false, false).plazaGround;
    expect(open).toMatchObject({ unlocked: true, record: undefined });
    const { sequence } = stageEntries(records({ 'plaza-relay': done }), false, true);
    expect(sequence.map(({ card }) => card.id)).toEqual(challengeIds);
    expect(challengeIds).not.toContain('plaza-ground');
    expect(CHALLENGES.map(({ id }) => id)).not.toContain('plaza-ground');
    // 双渡口和老街首班的开放状态不受它影响
    expect(stageEntries(records({ 'plaza-relay': done }), false, true).twinFerries.unlocked).toBe(false);
    expect(stageEntries(records({ 'plaza-relay': done }), false, true).firstShift.unlocked).toBe(false);
  });

  it('广场地面配送的成绩不解锁六关里的任何一关，也不开放双渡口', () => {
    const only = records({ 'plaza-ground': done });
    for (const id of challengeIds) expect(challengeUnlocked(only, id), id).toBe(id === 'double-peak');
    expect(stageEntries(only, false, true).sequence.map(({ unlocked }) => unlocked)).toEqual([true, false, false, false, false, false]);
    expect(twinFerriesUnlocked(only)).toBe(false);
  });

  it('网址和 game.ts：按「广场接驳」有没有成绩创建这一关，没有下一关，地图册里点开不看原城是否完成', () => {
    const game = code('game.ts');
    expect(game).toContain('challengeId === PLAZA_GROUND_ID && plazaGroundUnlocked(records) ? createPlazaGroundChallenge({ orders: requestedOrders })');
    expect(game).toContain('stage.id === FIRST_SHIFT_ID || stage.id === TWIN_FERRIES_ID || stage.id === PLAZA_GROUND_ID');
    expect(game).toContain('const reachable = id === FIRST_SHIFT_ID || id === TWIN_FERRIES_ID || id === PLAZA_GROUND_ID || id === VALLEY_NIGHT_ID || challengeAvailable.peek();');
    expect(code('components.tsx')).toContain("challenge.id === 'first-shift' || challenge.id === 'twin-ferries' || challenge.id === 'plaza-ground' || challenge.id === 'valley-night' || challenge.id === challengeIds.at(-1) ? undefined");
  });
});

describe('地图册里的广场地面配送', () => {
  it('卡的预览对准写字楼区：原城，片区 1，限飞区沿用广场接驳，站点只有写字楼站的屋顶 9，开局自带的老街站点已经退回，不画', () => {
    expect(plazaGroundMapCard).toMatchObject({ id: 'plaza-ground', city: 'original', focusDistricts: [1], stationRoofs: [9] });
    expect(plazaGroundMapCard.airspace).toBe(PLAZA_GROUND_CHALLENGE.airspace);
    expect(plazaGroundMapCard.stationRoofs).not.toContain(0);
    expect(challengeStationRoofs(PLAZA_GROUND_CHALLENGE)).toEqual([9]);
    // 别的卡照旧：开局的站点还在
    expect(challengeMapCards[0]!.stationRoofs).toEqual([0, 6, 11]);
    expect(firstShiftMapCard.stationRoofs).toEqual([0]);
    expect(twinFerriesMapCard.stationRoofs).toEqual([0]);
    // 画的站点就是开班时地图上营业站点的屋顶
    const { state } = createPlazaGroundChallenge();
    const live = state.stations.filter((station) => !station.removed).map((station) => state.campaign!.stations[station.id]!.roof);
    expect([...plazaGroundMapCard.stationRoofs]).toEqual(live);
  });

  it('主要收货楼是环路上车送货的楼，楼 24 在这一关挪进了广场，不当作收货楼画，由收货点画在挪后的位置', () => {
    expect(plazaGroundMapCard.deliveryHotspots).toEqual(plazaGroundHotspots());
    expect(plazaGroundMapCard.deliveryHotspots).toEqual([23, 25, 21, 20, 29]);
    expect(plazaGroundMapCard.deliveryHotspots).not.toContain(PLAZA_GROUND_DROP.building);
    const { buildings } = mapForCity('original');
    expect(plazaGroundMapCard.deliveryHotspots.every((building) => buildings[building]!.district === 1)).toBe(true);
    // 每一栋都有订单送往，主要收货楼里没有没人要的楼
    for (const building of plazaGroundMapCard.deliveryHotspots) expect(PLAZA_GROUND_TRAFFIC.some(([, , to]) => to === building), String(building)).toBe(true);
    expect(PLAZA_GROUND_TRAFFIC.some(([, , building]) => building === PLAZA_GROUND_DROP.building)).toBe(true);
    // 关卡自己的收货热点没有改：照旧是送得最多的两栋，楼 24 排第一
    expect(challengeDeliveryHotspots(PLAZA_GROUND_CHALLENGE)).toEqual([24, 21]);
  });

  it('预览里的地面配送：环路取自这一关的路网，九段路都是车能走的，收货点取自关卡挪过的位置，在限飞区里，不读地图表', () => {
    const ground = plazaGroundMapGround();
    expect(plazaGroundMapCard.ground).toEqual(ground);
    expect(ground.roads).toHaveLength(9);
    expect(ground.roads).toHaveLength(PLAZA_GROUND_NETWORK.edges.length);
    for (const [index, [x0, y0, x1, y1]] of ground.roads.entries()) {
      const edge = PLAZA_GROUND_NETWORK.edges[index]!;
      expect([x0, y0, x1, y1]).toEqual([PLAZA_GROUND_NETWORK.nodes[edge.a]!.x, PLAZA_GROUND_NETWORK.nodes[edge.a]!.y, PLAZA_GROUND_NETWORK.nodes[edge.b]!.x, PLAZA_GROUND_NETWORK.nodes[edge.b]!.y]);
    }
    expect(ground.drop).toEqual({ x: PLAZA_GROUND_DROP.x, y: PLAZA_GROUND_DROP.y });
    const original = mapForCity('original').buildings[PLAZA_GROUND_DROP.building]!;
    expect([original.x, original.y]).not.toEqual([ground.drop.x, ground.drop.y]);
    const { airspace } = PLAZA_GROUND_CHALLENGE;
    expect(ground.drop.x).toBeGreaterThanOrEqual(airspace.x0);
    expect(ground.drop.x).toBeLessThanOrEqual(airspace.x1);
    expect(ground.drop.y).toBeGreaterThanOrEqual(airspace.y0);
    expect(ground.drop.y).toBeLessThanOrEqual(airspace.y1);
    // 别的卡没有地面配送
    expect([firstShiftMapCard, twinFerriesMapCard, ...challengeMapCards].every((card) => card.ground === undefined)).toBe(true);
  });

  it('预览画出来的东西：写字楼站一个，环路九段，收货点一个，限飞区一块，主要收货楼五个，不画老街的开局站点', () => {
    const { hosts } = walkTree(StageCard({ entry: stageEntries(records({ 'plaza-relay': done }), false, false).plazaGround }));
    const withClass = (name: string) => hosts.filter((host) => classOf(host).split(' ').includes(name));
    const stations = withClass('map-preview-station');
    expect(stations.map((host) => host.props['data-roof'])).toEqual([9]);
    expect(hosts.filter((host) => host.props['data-roof'] === 0)).toEqual([]);
    expect(withClass('map-preview-road')).toHaveLength(9);
    expect(hosts.filter((host) => host.props['data-ground-drop'] !== undefined)).toHaveLength(1);
    expect(withClass('map-preview-airspace')).toHaveLength(1);
    expect(withClass('map-preview-delivery').map((host) => host.props['data-building'])).toEqual([23, 25, 21, 20, 29]);
    expect(withClass('map-preview-meal-shop')).toEqual([]);
    expect(withClass('map-stage-preview')).toHaveLength(1);
  });

  it('收货点画在限飞区里：位置按预览的画框换算，落在限飞区的框里；环路的每一段连着两个节点', () => {
    const { hosts } = walkTree(StageCard({ entry: stageEntries(records({ 'plaza-relay': done }), false, false).plazaGround }));
    // 画框：写字楼区四周各留 130，按地图的边界截
    const frame = { x0: 1270, x1: 2430, y0: 20, y1: 1030 };
    const percent = (value: string | undefined): number => Number.parseFloat(value ?? 'NaN');
    const drop = hosts.find((host) => host.props['data-ground-drop'] !== undefined)!;
    expect(percent(styleOf(drop).left)).toBeCloseTo(((PLAZA_GROUND_DROP.x - frame.x0) * 100) / (frame.x1 - frame.x0), 6);
    expect(percent(styleOf(drop).top)).toBeCloseTo(((PLAZA_GROUND_DROP.y - frame.y0) * 100) / (frame.y1 - frame.y0), 6);
    const air = hosts.find((host) => classOf(host).includes('map-preview-airspace'))!;
    const { airspace } = PLAZA_GROUND_CHALLENGE;
    const left = percent(styleOf(air).left);
    const top = percent(styleOf(air).top);
    expect(percent(styleOf(drop).left)).toBeGreaterThan(left);
    expect(percent(styleOf(drop).left)).toBeLessThanOrEqual(left + percent(styleOf(air).width) + 1e-9);
    expect(percent(styleOf(drop).top)).toBeGreaterThan(top);
    expect(percent(styleOf(drop).top)).toBeLessThanOrEqual(top + percent(styleOf(air).height) + 1e-9);
    expect(left).toBeCloseTo(((airspace.x0 - frame.x0) * 100) / (frame.x1 - frame.x0), 6);
    // 环路的第一段：从节点 0 到节点 1，水平，起点在节点 0 的位置，长度是 401.1 的画框比例（横向 2.2 倍的画框已经折算）
    const roads = hosts.filter((host) => classOf(host).includes('map-preview-road'));
    const first = roads[0]!;
    const [x0, y0, x1] = plazaGroundMapGround().roads[0]!;
    expect(percent(styleOf(first).left)).toBeCloseTo(((x0 - frame.x0) * 100) / (frame.x1 - frame.x0), 6);
    expect(percent(styleOf(first).top)).toBeCloseTo(((y0 - frame.y0) * 100) / (frame.y1 - frame.y0), 6);
    expect(styleOf(first).width).toContain(`${((x1 - x0) * 100) / (frame.x1 - frame.x0)}%`.slice(0, 6));
    expect(String(styleOf(first).transform)).toContain('rotate(0rad)');
  });

  it('卡上写题目、地点和简介，开放之后按钮写「进入挑战」，有成绩写「再玩一班」，没开放写开放条件', () => {
    const text = STR.challenge.stages['plaza-ground'];
    const open = walkTree(StageCard({ entry: stageEntries(records({ 'plaza-relay': done }), false, false).plazaGround }));
    for (const line of [text.title, text.area, text.brief, STR.mapPicker.startChallenge]) expect(open.texts, line).toContain(line);
    const closed = walkTree(StageCard({ entry: stageEntries(records(), false, false).plazaGround }));
    expect(closed.texts).toContain('通过「广场接驳」后开放');
    expect(closed.hosts.find((host) => host.props['data-part'] === 'menu-challenge-plaza-ground')!.props.disabled).toBe(true);
    expect(open.hosts.find((host) => host.props['data-part'] === 'menu-challenge-plaza-ground')!.props.disabled).toBe(false);
    const best: ChallengeRecord = { stretch: true, rates: [100, 100], onTime: 40 };
    const replay = walkTree(StageCard({ entry: stageEntries(records({ 'plaza-relay': done, 'plaza-ground': best }), false, false).plazaGround }));
    expect(replay.texts).toContain(STR.mapPicker.replayChallenge);
    expect(replay.hosts.some((host) => host.props['data-part'] === 'menu-challenge-plaza-ground-best')).toBe(true);
    expect(replay.texts).toContain('最佳一班　100% / 100%');
  });

  it('地图册的部件：单独一格，放在双渡口的格后面，卡里把环路和收货点交给预览', () => {
    const picker = code('map-picker.tsx');
    const grid = picker.indexOf('data-part="map-plaza-ground"');
    expect(grid).toBeGreaterThan(picker.indexOf('data-part="map-twin-ferries"'));
    expect(picker.slice(grid, grid + 120)).toContain('<StageCard entry={plazaGround} />');
    expect(picker).toContain('const { firstShift, sequence, twinFerries, plazaGround, valleyNight } = stageEntries(');
    expect(picker).toContain('airspace={airspace} shops={shops} ground={ground} />');
    expect(picker).toContain('const isStation = focus.length > 0 && stationRoofs.includes(index);');
    expect(picker).not.toMatch(/\bopening\b/);
  });
});

describe('开班纸条上的派单方式和补机', () => {
  it('默认选「按预计送达派单」，不补机；补机按钮上写价格，价格取自关卡的补机价', () => {
    const challenge = createPlazaGroundChallenge();
    const choices = plazaGroundChoices(challenge.view().plazaGround!);
    expect(choices.modes.map(({ text, pressed }) => [text, pressed])).toEqual([['按预计送达派单', true], ['限飞时车留给广场内订单', false]]);
    expect(choices.extraDrone).toMatchObject({ text: `给写字楼站补一架无人机${GAP}¥127`, pressed: false, change: { extraDrone: true } });
    expect(choices.modes.map(({ change }) => change)).toEqual([{ mode: 'eta' }, { mode: 'reserveDuringRestriction' }]);
    expect(challenge.view().plazaGround!.extraDronePrice).toBe(127);
  });

  it('选了限飞时车留给广场内订单和补机，按下的是新选的，再点补机取消', () => {
    const challenge = prepare({ mode: 'reserveDuringRestriction', extraDrone: true });
    const choices = plazaGroundChoices(challenge.view().plazaGround!);
    expect(choices.modes.map(({ pressed }) => pressed)).toEqual([false, true]);
    expect(choices.extraDrone).toMatchObject({ pressed: true, change: { extraDrone: false } });
  });

  it('纸条上有题目、地点、预算、说明、地图视角、限飞时段、两项目标、进阶说明和两个派单方式、补机、开始值班', () => {
    const challenge = createPlazaGroundChallenge();
    const { parts, texts } = render(panelView(challenge), { onPlazaPlan: () => undefined, onFocusDistrict: () => undefined, onFocusAirspace: () => undefined });
    for (const part of [
      'challenge-prep', 'challenge-location', 'challenge-budget', 'challenge-instructions', 'challenge-focus-controls', 'challenge-airspace', 'challenge-prep-goal-0',
      'challenge-prep-goal-1', 'challenge-plaza-plan', 'challenge-plaza-mode-eta', 'challenge-plaza-mode-reserveDuringRestriction', 'challenge-plaza-extra-drone',
      'challenge-start', 'challenge-return',
    ]) expect(parts, part).toContain(part);
    for (const text of [
      '广场地面配送', '原城 · 写字楼广场', '1 个站点，4 架无人机', '准备预算 ¥127', STR.challenge.stages['plaza-ground'].help, '即将限飞', '15:20 至 16:20',
      '广场内订单准时率至少 70%', '其余订单准时率至少 75%', '下单时段 15:20 至 16:20', '两项目标准时率都达到 90%，可获进阶成绩。', '按预计送达派单', '限飞时车留给广场内订单',
      `给写字楼站补一架无人机${GAP}¥127`, '开始值班', '返回经营',
    ]) expect(texts, text).toContain(text);
    // 没选补机，预算一行不写剩余
    expect(texts).not.toContain('剩余 ¥0');
  });

  it('按下的那个派单方式反白（aria-pressed），点按钮把改动交给 onPlazaPlan', () => {
    const challenge = createPlazaGroundChallenge();
    const changes: Partial<PlazaGroundPlan>[] = [];
    const view = render(panelView(challenge), { onPlazaPlan: (change: Partial<PlazaGroundPlan>) => changes.push(change) });
    const pressed = (name: string) => view.part(name)!.props['aria-pressed'];
    expect([pressed('challenge-plaza-mode-eta'), pressed('challenge-plaza-mode-reserveDuringRestriction'), pressed('challenge-plaza-extra-drone')]).toEqual([true, false, false]);
    for (const name of ['challenge-plaza-mode-reserveDuringRestriction', 'challenge-plaza-extra-drone', 'challenge-plaza-mode-eta']) {
      (view.part(name)!.props.onClick as () => void)();
    }
    expect(changes).toEqual([{ mode: 'reserveDuringRestriction' }, { extraDrone: true }, { mode: 'eta' }]);
    // 选了之后重新画：按下的换了
    const chosen = render(panelView(prepare({ mode: 'reserveDuringRestriction', extraDrone: true })), { onPlazaPlan: () => undefined });
    const now = (name: string) => chosen.part(name)!.props['aria-pressed'];
    expect([now('challenge-plaza-mode-eta'), now('challenge-plaza-mode-reserveDuringRestriction'), now('challenge-plaza-extra-drone')]).toEqual([false, true, true]);
  });

  it('选了补机，预算一行写剩余 ¥0，纸条上的飞机数加一；取消之后恢复', () => {
    const challenge = prepare({ extraDrone: true });
    expect(challenge.view()).toMatchObject({ budget: 127, spent: 127, remainingBudget: 0, phase: 'setup' });
    const { texts } = render(panelView(challenge), { onPlazaPlan: () => undefined });
    expect(texts).toEqual(expect.arrayContaining(['准备预算 ¥127', '剩余 ¥0', '1 个站点，5 架无人机']));
    expect(challenge.plazaGround.setPlan({ extraDrone: false })).toBe(true);
    expect(challenge.view()).toMatchObject({ spent: 0, remainingBudget: 127 });
    expect(render(panelView(challenge), { onPlazaPlan: () => undefined }).texts).toEqual(expect.arrayContaining(['1 个站点，4 架无人机']));
  });

  it('开班前的地图视角按钮是全图和写字楼区', () => {
    expect(PLAZA_GROUND_FOCUS).toEqual([1]);
    expect(PLAZA_GROUND_FOCUS).toEqual(PLAZA_GROUND_CHALLENGE.focusDistricts);
    expect(districtName(1, 'original')).toBe('写字楼区');
    const view = render(panelView(createPlazaGroundChallenge()), { onFocusDistrict: () => undefined });
    expect(view.parts).toEqual(expect.arrayContaining(['challenge-district-overview', 'challenge-district-1']));
    expect(view.parts).not.toContain('challenge-district-0');
    expect(view.texts).toEqual(expect.arrayContaining(['全图', '写字楼区']));
    expect(STR.challenge.mapOverview).toBe('全图');
    expect(code('challenge-panel.tsx')).toContain("'plaza-ground': PLAZA_GROUND_FOCUS,");
  });

  it('选择只在开班前给：部件没有 onPlazaPlan 时不画，别的关卡的纸条上没有这几块', () => {
    const challenge = createPlazaGroundChallenge();
    expect(render(panelView(challenge)).parts).not.toContain('challenge-plaza-plan');
    const other = render({ ...panelView(challenge), id: 'plaza-relay', plazaGround: null }, { onPlazaPlan: () => undefined });
    for (const part of ['challenge-plaza-plan', 'challenge-plaza-mode-eta', 'challenge-plaza-extra-drone', 'challenge-plaza-lines']) expect(other.parts, part).not.toContain(part);
    expect(code('components.tsx')).toContain("onPlazaPlan={challenge.id === 'plaza-ground' ? actions.setPlazaGroundPlan : undefined}");
  });
});

describe('交给核心的计划', () => {
  it('点按钮的改动交给关卡的 setPlan，开班前生效：选了的派单方式和补机在开班时落实', () => {
    const challenge = createPlazaGroundChallenge();
    const choices = plazaGroundChoices(challenge.view().plazaGround!);
    expect(challenge.plazaGround.setPlan(choices.modes[1]!.change)).toBe(true);
    expect(challenge.plazaGround.setPlan(choices.extraDrone.change)).toBe(true);
    expect(challenge.plazaGround.plan()).toEqual({ mode: 'reserveDuringRestriction', extraDrone: true });
    expect(challenge.view().plazaGround!.plan).toEqual({ mode: 'reserveDuringRestriction', extraDrone: true });
    // 开班之前核心的状态没有变：派单方式还是默认的，飞机还是四架
    expect(challenge.state.ground!.mode).toBe('eta');
    expect(fleetOf(challenge.state, 1)).toBe(4);
    challenge.start();
    expect(challenge.state.ground!.mode).toBe('reserveDuringRestriction');
    expect(fleetOf(challenge.state, 1)).toBe(5);
    expect(challenge.view().plazaGround!.plan).toEqual({ mode: 'reserveDuringRestriction', extraDrone: true });
  });

  it('取值不合法时整体不生效', () => {
    const challenge = createPlazaGroundChallenge();
    expect(challenge.plazaGround.setPlan({ mode: 'nearest' as unknown as PlazaGroundPlan['mode'], extraDrone: true })).toBe(false);
    expect(challenge.plazaGround.plan()).toEqual({ mode: 'eta', extraDrone: false });
  });

  it('game.ts 里点选择的动作交给关卡，关卡拒绝时（已开班）什么也不做', () => {
    const game = code('game.ts');
    expect(game).toContain("const controls = challenge !== null && 'plazaGround' in challenge ? challenge.plazaGround : null;");
    expect(game).toContain('if (controls === null || changingCityOrSave || !controls.setPlan(change)) return;');
    expect(game).toContain('+ (view.phase === \'setup\' && (view.plazaGround?.plan.extraDrone === true || view.valleyNight?.plan.reach === \'cargo\') ? 1 : 0)');
  });
});

describe('开班之后不能再改', () => {
  it('开班之后改选择被关卡拒绝，计划不变，核心的状态不再变；买东西的命令也都被拒绝', () => {
    const challenge = prepare({ mode: 'reserveDuringRestriction' });
    challenge.start();
    const before = hashState(challenge.state);
    expect(challenge.plazaGround.setPlan({ mode: 'eta' })).toBe(false);
    expect(challenge.plazaGround.setPlan({ extraDrone: true })).toBe(false);
    expect(challenge.plazaGround.plan()).toEqual({ mode: 'reserveDuringRestriction', extraDrone: false });
    expect(challenge.state.ground!.mode).toBe('reserveDuringRestriction');
    for (const action of [{ type: 'buyDrone', station: 1 }, { type: 'buyBay', station: 1 }, { type: 'setRules', rules: { select: 'deadline' } }] as const) {
      expect(challenge.commandAllowed(action)).toBe(false);
      expect(challenge.command(action)).toMatchObject({ ok: false });
    }
    expect(hashState(challenge.state)).toBe(before);
    expect(fleetOf(challenge.state, 1)).toBe(4);
  });

  it('值班纸条上只剩只读的做法：「派单方式」一行写派单方式，选了补机再写「已给写字楼站补一架无人机」，没有按钮', () => {
    const challenge = prepare({ mode: 'reserveDuringRestriction', extraDrone: true });
    challenge.start();
    const view = render(panelView(challenge), { onPlazaPlan: () => undefined, onFocusAirspace: () => undefined });
    expect(view.parts).toEqual(expect.arrayContaining(['challenge-running', 'challenge-plaza-lines', 'challenge-plaza-line-mode', 'challenge-plaza-line-extraDrone']));
    for (const part of ['challenge-plaza-plan', 'challenge-plaza-mode-eta', 'challenge-plaza-mode-reserveDuringRestriction', 'challenge-plaza-extra-drone', 'challenge-start']) {
      expect(view.parts, part).not.toContain(part);
    }
    expect(view.texts).toEqual(expect.arrayContaining([`派单方式${GAP}限飞时车留给广场内订单`, '已给写字楼站补一架无人机']));
    expect(view.texts).not.toContain('按预计送达派单');
    // 飞机数：开班买下的这一架已经在状态里
    expect(challenge.view().remainingBudget).toBe(0);
  });

  it('没选补机时只有派单方式一行', () => {
    const challenge = prepare();
    challenge.start();
    const view = render(panelView(challenge));
    expect(view.parts).toContain('challenge-plaza-line-mode');
    expect(view.parts).not.toContain('challenge-plaza-line-extraDrone');
    expect(view.texts).toContain(`派单方式${GAP}按预计送达派单`);
    expect(view.texts.join('')).not.toContain('补一架无人机');
    expect(plazaGroundPlanLines({ mode: 'eta', extraDrone: false })).toEqual([{ key: 'mode', text: `派单方式${GAP}按预计送达派单` }]);
  });

  it('价签、改装单和小卡里的购买项这一关都不给：选择都在开班纸条上', () => {
    const components = code('components.tsx');
    expect(components).toContain("if (challenge?.phase === 'complete' || challenge?.id === 'meal-rush' || challenge?.id === 'plaza-ground' || challenge?.id === 'valley-night') return null;");
    expect(components).toContain("challenge.id === 'east-trains' || challenge.id === 'plaza-ground' || challenge.id === 'valley-night')) return null;");
    expect(components).toContain("(challenge.id !== 'meal-rush' && challenge.id !== 'plaza-ground' && challenge.id !== 'valley-night' && challenge.phase === 'setup')");
  });
});

describe('结算的两项目标和重试提示', () => {
  it('按预计送达派单通关：两个目标各有一栏，写准时、超时、取消、未完成，没有重试提示，没有下一关，也不写调度挑战六关全部通过', () => {
    const view = render(panelView(play()));
    expect(view.parts).toEqual(expect.arrayContaining(['challenge-result', 'challenge-goal-0', 'challenge-goal-1', 'challenge-retry', 'challenge-return']));
    expect(view.texts).toEqual(expect.arrayContaining([
      '挑战通过', '广场内订单', '其余订单', '目标 70%', '目标 75%', '下单时段 15:20 至 16:20', '准时 8/10 单（80%）', '准时 29/30 单（96%）',
      '超时送达 2 单　取消 0 单　未完成 0 单', '超时送达 1 单　取消 0 单　未完成 0 单', '已达标', `派单方式${GAP}按预计送达派单`,
    ]));
    expect(view.parts.filter((part) => part.startsWith('challenge-retry-hint'))).toEqual([]);
    for (const part of ['challenge-next', 'challenge-cleared', 'challenge-advanced']) expect(view.parts, part).not.toContain(part);
    expect(view.texts).not.toContain('调度挑战六关全部通过');
    expect(view.texts).not.toContain('进阶达标');
  });

  it('限飞时车留给广场内订单加补一架无人机进阶：广场内 10/10，其余 30/30，写进阶达标、所选的做法', () => {
    const view = render(panelView(play({ mode: 'reserveDuringRestriction', extraDrone: true })));
    expect(view.texts).toEqual(expect.arrayContaining([
      '挑战通过', '进阶达标', '准时 10/10 单（100%）', '准时 30/30 单（100%）', `派单方式${GAP}限飞时车留给广场内订单`, '已给写字楼站补一架无人机',
    ]));
    expect(view.parts).toContain('challenge-advanced');
    expect(view.parts.filter((part) => part.startsWith('challenge-retry-hint'))).toEqual([]);
  });

  it('两项目标都过、没有进阶的做法：不写进阶达标', () => {
    for (const plan of [{ mode: 'reserveDuringRestriction' }, { extraDrone: true }] as const) {
      const challenge = play(plan);
      expect(challenge.view()).toMatchObject({ passed: true, stretch: false });
      expect(render(panelView(challenge)).parts).not.toContain('challenge-advanced');
    }
  });

  it('车不出动，两项目标都没达标：每项带自己的重试提示，写片区、下单时段、几单没准时，再写「重试建议」和试选的做法', () => {
    const challenge = play({}, false);
    expect(challenge.view()).toMatchObject({ passed: false, stretch: false });
    const view = render(panelView(challenge));
    expect(view.parts).toEqual(expect.arrayContaining(['challenge-retry-hint-0', 'challenge-retry-hint-1']));
    expect(view.texts).toEqual(expect.arrayContaining([
      '挑战未通过', '准时 0/10 单（0%）', '试选「限飞时车留给广场内订单」。', '试选「按预计送达派单」，或给写字楼站补一架无人机。', '重试建议',
    ]));
    const clusters = view.hosts.filter((host) => String(host.props['data-part']).startsWith('challenge-retry-cluster-'));
    expect(clusters).toHaveLength(2);
    const summaries = view.texts.filter((text) => text.includes('未准时'));
    expect(summaries).toHaveLength(2);
    for (const summary of summaries) expect(summary).toContain('写字楼区');
    expect(view.parts).not.toContain('challenge-next');
  });

  it('只有一项没达标时只给这一项写提示：广场内订单没达标写「试选「限飞时车留给广场内订单」。」，其余订单没达标写另一句', () => {
    const finished = panelView(play());
    const goals = finished.goals as { key: string; result: Record<string, unknown>; missedCluster: unknown }[];
    const cluster = (goal: string, district: number) => ({ district, orderSpan: { start: 1750, end: 2050 }, missed: 2, goal });
    const fail = (index: number): PanelView => ({
      ...finished, passed: false, stretch: false,
      goals: goals.map((goal, i) => i === index
        ? { ...goal, result: { ...goal.result, passed: false, shortfall: 2 }, missedCluster: cluster(goal.key, 1) }
        : goal),
    });
    const inside = render(fail(0));
    expect(inside.parts).toContain('challenge-retry-hint-0');
    expect(inside.parts).not.toContain('challenge-retry-hint-1');
    expect(inside.texts).toContain('试选「限飞时车留给广场内订单」。');
    expect(inside.texts).not.toContain('试选「按预计送达派单」，或给写字楼站补一架无人机。');
    const other = render(fail(1));
    expect(other.parts).toContain('challenge-retry-hint-1');
    expect(other.parts).not.toContain('challenge-retry-hint-0');
    expect(other.texts).toContain('试选「按预计送达派单」，或给写字楼站补一架无人机。');
    expect(other.texts).not.toContain('试选「限飞时车留给广场内订单」。');
    expect(inside.texts).toContain('还差 2 单准时');
  });

  it('提示按目标的键取词表里的那一条，只给没通过的目标写', () => {
    const panel = code('challenge-panel.tsx');
    expect(panel).toContain('return retryHint.goals[goal.key];');
    expect(panel).toContain('{result.passed ? null : <ChallengeRetryHint view={view} goal={goal} index={index} />}');
    expect(STR.challenge.retryHint.goals['plaza-ground-inside']).toBe('试选「限飞时车留给广场内订单」。');
    expect(STR.challenge.retryHint.goals['plaza-ground-other']).toBe('试选「按预计送达派单」，或给写字楼站补一架无人机。');
  });

  it('第一次通过时照常多一行首次通过', () => {
    const first = render(panelView(play(), { firstClear: true }));
    expect(first.parts).toContain('challenge-first-clear');
    expect(render(panelView(play(), { firstClear: false })).parts).not.toContain('challenge-first-clear');
  });
});

describe('成绩记录', () => {
  it('没通关不记，通关按现有方式记最佳一班：先比进阶，再比两项目标合计的准时单量，键是 challenge.plaza-ground.v1', async () => {
    expect(RECORD_KEY).toBe(`${DEFAULT_NAMESPACE}challenge.plaza-ground.v1`);
    const store = new MemoryStore();
    await saveChallengeRecord(store, play({}, false).view());
    expect(await store.get(RECORD_KEY)).toBeNull();
    await saveChallengeRecord(store, play().view(), undefined, '2026-12-05');
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: false, rates: [80, 96], onTime: 37, passedOn: '2026-12-05' });
    // 同样不进阶、准时单量更多：覆盖，日期保留第一次的
    await saveChallengeRecord(store, play({ extraDrone: true }).view(), undefined, '2026-12-06');
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: false, rates: [80, 100], onTime: 38, passedOn: '2026-12-05' });
    // 进阶：覆盖，日期保留第一次的
    const best = play({ mode: 'reserveDuringRestriction', extraDrone: true }).view();
    expect(best).toMatchObject({ id: 'plaza-ground', passed: true, stretch: true });
    await saveChallengeRecord(store, best, undefined, '2026-12-07');
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: true, rates: [100, 100], onTime: 40, passedOn: '2026-12-05' });
    // 进阶之后，普通通关不覆盖
    await saveChallengeRecord(store, play().view());
    expect(JSON.parse((await store.get(RECORD_KEY))!)).toEqual({ stretch: true, rates: [100, 100], onTime: 40, passedOn: '2026-12-05' });
    expect(await readChallengeRecords(store)).toEqual({ 'plaza-ground': { stretch: true, rates: [100, 100], onTime: 40, passedOn: '2026-12-05' } });
  });

  it('成绩记在自己的键下，不解锁六关里的任何一关；通关之后地图册里的卡显示最佳成绩', async () => {
    const store = new MemoryStore();
    await saveChallengeRecord(store, play().view());
    const stored = await readChallengeRecords(store);
    expect(Object.keys(stored)).toEqual(['plaza-ground']);
    for (const id of challengeIds) expect(challengeUnlocked(stored, id), id).toBe(id === 'double-peak');
    const entry = stageEntries({ ...stored, 'plaza-relay': done }, false, true).plazaGround;
    expect(entry).toMatchObject({ unlocked: true, record: { stretch: false, rates: [80, 96], onTime: 37 } });
  });

  it('题面版本变了，旧版本的成绩不当作新版的', async () => {
    const store = new MemoryStore({ [`${DEFAULT_NAMESPACE}challenge.plaza-ground.v${PLAZA_GROUND_CHALLENGE.version + 1}`]: JSON.stringify({ stretch: true, rates: [100, 100], onTime: 40 }) });
    expect(await readChallengeRecords(store)).toEqual({});
  });

  it('广场地面配送在记成绩的列表里，排在双渡口后面：班次记录和首通奖励按列表通用地取', () => {
    expect(recordedShiftIds()).toEqual(['first-shift', ...challengeIds, 'twin-ferries', 'plaza-ground', 'valley-night']);
    expect(flagUnlocked(records({ 'plaza-ground': done }))).toBe(true);
    expect(isFirstClear(records(), true)).toBe(true);
    expect(isFirstClear(records({ 'plaza-ground': done }), true)).toBe(false);
    const rows = shiftRecordRows(records({ 'plaza-ground': { stretch: true, rates: [100, 100], onTime: 40, passedOn: '2026-12-05' } }));
    expect(rows).toEqual([{
      id: 'plaza-ground', title: '广场地面配送', best: '最佳一班　100% / 100%', advanced: '进阶达标', passedOn: expect.stringContaining('2026'),
    }]);
  });
});

describe('订单详情里的原因', () => {
  const REASONS = ['ground', 'waitingForLift', 'detour'] as const satisfies readonly OrderReason[];

  it('三种原因写「地面配送」「等待解禁」「绕飞中」，没有原因时不写', () => {
    expect(REASONS.map((reason) => orderReasonText(reason))).toEqual(['地面配送', '等待解禁', '绕飞中']);
    expect(orderReasonText(null)).toBeNull();
    expect(STR.challenge.orderReason).toEqual({ ground: '地面配送', waitingForLift: '等待解禁', detour: '绕飞中' });
  });

  it('悬停的一行字：有原因时原因写在最前面，和业务线的标签是同一种写法；没有原因时和原来一样', () => {
    const order = { merchant: 19, building: 24, tOrder: 100 };
    const plain = orderHoverText(order, 160, 'original');
    expect(orderHoverText(order, 160, 'original', null)).toBe(plain);
    expect(plain).toContain('已等待 6 秒');
    for (const reason of REASONS) {
      const text = orderReasonText(reason)!;
      expect(orderHoverText(order, 160, 'original', text)).toBe(fmt(STR.business.orderHover, { line: text, order: plain }));
      expect(orderHoverText(order, 160, 'original', text).startsWith(`${text}${GAP}`)).toBe(true);
    }
  });

  it('一班里三种原因都出现过：由车承运的单是地面配送，限飞时取餐点或送达点在限飞区里没有车接的单是等待解禁，飞机绕着限飞区飞的单是绕飞中', () => {
    const challenge = prepare();
    challenge.start();
    const { state } = challenge;
    const seen = new Map<OrderReason, number>();
    // 票杆上挂着的单（还没派出，或者派出了还没取走）才有小票，悬停才有详情：地面配送和等待解禁的单有，取走之后在空中绕飞的单没有
    const hover = new Map<OrderReason, string>();
    while (challenge.phase() === 'running') {
      challenge.step();
      for (const order of state.orders) {
        const reason = orderReason(state, order.id);
        if (reason === null) continue;
        seen.set(reason, (seen.get(reason) ?? 0) + 1);
        if (!hover.has(reason) && (order.status === OrderStatus.Pending || order.status === OrderStatus.Assigned)) {
          hover.set(reason, orderHoverText(order, state.step, 'original', orderReasonText(reason)));
        }
      }
    }
    expect([...seen.keys()].sort()).toEqual([...REASONS].sort());
    for (const reason of ['ground', 'waitingForLift'] as const) {
      expect(hover.get(reason), reason).toBeDefined();
      expect(hover.get(reason)!.startsWith(orderReasonText(reason)!)).toBe(true);
    }
  });

  it('原因取自核心的 orderReason：车承运的单是 ground，由 order.vehicle 决定；还没有原因的单没有', () => {
    const challenge = prepare();
    challenge.start();
    const { state } = challenge;
    const checked = new Set<number>();
    while (challenge.phase() === 'running' && checked.size < 6) {
      challenge.step();
      for (const order of state.orders) {
        if (order.vehicle === undefined || order.status === OrderStatus.Cancelled || checked.has(order.id)) continue;
        expect(orderReason(state, order.id)).toBe('ground');
        expect(orderById(state, order.id)).toBe(order);
        checked.add(order.id);
      }
    }
    expect(checked.size).toBe(6);
    const fresh = createPlazaGroundChallenge().state as SimState;
    expect(orderReason(fresh, 0)).toBeNull();
  });

  it('game.ts 悬停时把原因交给悬停文字', () => {
    expect(code('game.ts')).toContain('orderHoverText(order, nowSteps, city, orderReasonText(orderReason(game, order.id)))');
  });
});

describe('广场地面配送的文字', () => {
  it('题面、目标和重试提示照作者给的写法', () => {
    expect(STR.challenge.stages['plaza-ground']).toEqual({
      title: '广场地面配送',
      area: '原城 · 写字楼广场',
      brief: '广场限飞时，只有地面车能把单送进广场。车慢，但不用绕。',
      help: '开班前选派单方式。也可以给写字楼站补一架无人机，为广场外的订单留运力。',
    });
    expect(STR.challenge.goals['plaza-ground-inside']).toBe('广场内订单');
    expect(STR.challenge.goals['plaza-ground-other']).toBe('其余订单');
    expect(STR.challenge.retryHint.goals['plaza-ground-inside']).toBe('试选「限飞时车留给广场内订单」。');
    expect(STR.challenge.retryHint.goals['plaza-ground-other']).toBe('试选「按预计送达派单」，或给写字楼站补一架无人机。');
  });

  it('派单方式、补机、开放条件，补机一句里的空格是全角空格', () => {
    const text = STR.challenge.plazaGround;
    expect(text.modes).toEqual({ eta: '按预计送达派单', reserveDuringRestriction: '限飞时车留给广场内订单' });
    expect(text.extraDrone).toBe(`给写字楼站补一架无人机${GAP}¥{price}`);
    expect(text.extraDrone).toContain('　');
    expect(text.extraDroneChosen).toBe('已给写字楼站补一架无人机');
    expect(STR.challenge.plazaGroundLocked).toBe('通过「广场接驳」后开放');
    // 值班和结算纸条用「派单方式　{mode}」一行写所选的派单方式，不用老街首班的「调度策略　{卡名}」
    expect(text.modeLine).toBe(`派单方式${GAP}{mode}`);
    expect(text.modeLine).toContain('\u3000');
    expect(fmt(text.modeLine, { mode: text.modes.eta })).toBe(`派单方式${GAP}按预计送达派单`);
  });
});

describe('值班纸条上数订单原因的一行', () => {
  const ORDER = ['ground', 'waitingForLift', 'detour'] as const satisfies readonly OrderReason[];
  const counts = (ground: number, waitingForLift: number, detour: number): PlazaGroundReasons => ({ ground, waitingForLift, detour });
  const NONE = counts(0, 0, 0);
  const { airspace } = PLAZA_GROUND_CHALLENGE;
  /** 玩家能选的四种做法：两种派单方式，各自补机或不补。 */
  const PLANS: readonly Partial<PlazaGroundPlan>[] = [
    {}, { mode: 'reserveDuringRestriction' }, { extraDrone: true }, { mode: 'reserveDuringRestriction', extraDrone: true },
  ];
  const isOpen = (status: number): boolean => status !== OrderStatus.Delivered && status !== OrderStatus.Cancelled;

  it('词表里只加了一条格式，原因的三个词沿用订单详情里的那三条', () => {
    expect(STR.challenge.plazaGround.reasonCount).toBe('{reason} {count} 单');
    for (const reason of ORDER) {
      const expected = fmt(STR.challenge.plazaGround.reasonCount, { reason: STR.challenge.orderReason[reason], count: 7 });
      expect(expected).toBe(`${STR.challenge.orderReason[reason]} 7 单`);
      expect(plazaGroundReasonLine({ ...NONE, [reason]: 7 })).toBe(expected);
    }
  });

  it('三项都有时按地面配送、等待解禁、绕飞中的先后写，项之间是一个全角空格，项里的空格是半角空格', () => {
    const line = plazaGroundReasonLine(counts(3, 2, 1));
    expect(line).toBe(`地面配送 3 单${GAP}等待解禁 2 单${GAP}绕飞中 1 单`);
    expect(GAP.codePointAt(0)).toBe(0x3000);
    const items = line!.split(GAP);
    expect(items).toEqual(['地面配送 3 单', '等待解禁 2 单', '绕飞中 1 单']);
    for (const item of items) expect(item).toMatch(/^[^\s]+ \d+ 单$/);
  });

  it('单数为 0 的项不写，三项都为 0 时没有这一行', () => {
    expect(plazaGroundReasonLine(counts(0, 2, 0))).toBe('等待解禁 2 单');
    expect(plazaGroundReasonLine(counts(3, 0, 1))).toBe(`地面配送 3 单${GAP}绕飞中 1 单`);
    expect(plazaGroundReasonLine(counts(0, 2, 5))).toBe(`等待解禁 2 单${GAP}绕飞中 5 单`);
    expect(plazaGroundReasonLine(counts(12, 0, 0))).toBe('地面配送 12 单');
    expect(plazaGroundReasonLine(NONE)).toBeNull();
  });

  it.each(PLANS)('整班固定订单，做法 %j：限飞期间三种原因都出现过，每一步的单数都和订单的状态对得上', (plan) => {
    const challenge = prepare(plan);
    const { state } = challenge;
    expect(plazaGroundReasonCounts(state)).toEqual(NONE);
    challenge.start();
    expect(plazaGroundReasonCounts(state)).toEqual(NONE);
    expect(plazaGroundReasonLine(plazaGroundReasonCounts(state))).toBeNull();
    const seen = new Set<OrderReason>();
    let lines = 0;
    while (challenge.phase() === 'running') {
      challenge.step();
      const now = plazaGroundReasonCounts(state);
      const where = `第 ${state.step} 步`;
      if (state.step >= airspace.start && state.step < airspace.end) for (const reason of ORDER) if (now[reason] > 0) seen.add(reason);
      if (plazaGroundReasonLine(now) !== null) lines += 1;
      // 地面配送的单数就是还没送达也没取消、由车承运的订单。等待解禁的订单还没派出，绕飞中的订单在飞机上
      const live = state.orders.filter((order) => isOpen(order.status));
      const byDrone = live.filter((order) => order.vehicle === undefined);
      expect(now.ground, where).toBe(live.length - byDrone.length);
      expect(now.waitingForLift, where).toBeLessThanOrEqual(byDrone.filter((order) => order.status === OrderStatus.Pending).length);
      expect(now.detour, where).toBeLessThanOrEqual(byDrone.filter((order) => order.status === OrderStatus.Assigned || order.status === OrderStatus.Picked).length);
      expect(now.ground + now.waitingForLift + now.detour, where).toBeLessThanOrEqual(live.length);
    }
    expect([...seen].sort()).toEqual([...ORDER].sort());
    expect(lines).toBeGreaterThan(0);
    // 整班结束，订单都有结局：车送达的订单原因仍是地面配送，但已经送达，不再数
    const delivered = state.orders.filter((order) => order.vehicle !== undefined && order.status === OrderStatus.Delivered);
    expect(delivered.length).toBeGreaterThan(0);
    for (const order of delivered) expect(orderReason(state, order.id)).toBe('ground');
    expect(plazaGroundReasonCounts(state)).toEqual(NONE);
    expect(plazaGroundReasonLine(plazaGroundReasonCounts(state))).toBeNull();
  });

  it('默认做法在 15:30（第 1803 步）三项都有：车上两单，一单等解禁，一单绕飞', () => {
    const challenge = prepare();
    challenge.start();
    while (challenge.state.step < 1803) challenge.step();
    expect(plazaGroundReasonCounts(challenge.state)).toEqual(counts(2, 1, 1));
    expect(plazaGroundReasonLine(plazaGroundReasonCounts(challenge.state))).toBe(`地面配送 2 单${GAP}等待解禁 1 单${GAP}绕飞中 1 单`);
    // 限飞之前一单也没有
    const early = prepare();
    early.start();
    while (early.state.step < airspace.start - 10) early.step();
    expect(plazaGroundReasonCounts(early.state)).toEqual(NONE);
  });

  it('已经取消的订单不数', () => {
    const challenge = prepare();
    challenge.start();
    const { state } = challenge;
    while (plazaGroundReasonCounts(state).ground === 0) challenge.step();
    const before = plazaGroundReasonCounts(state);
    const carried = state.orders.find((order) => isOpen(order.status) && order.vehicle !== undefined)!;
    carried.status = OrderStatus.Cancelled;
    expect(plazaGroundReasonCounts(state)).toEqual({ ...before, ground: before.ground - 1 });
  });

  it('值班纸条上写这一行：部件是 challenge-plaza-reasons，接在做法的几行后面', () => {
    const challenge = prepare({ mode: 'reserveDuringRestriction' });
    challenge.start();
    const view = render(panelView(challenge, { plazaReasons: counts(2, 1, 1) }));
    expect(view.parts.filter((part) => part === 'challenge-plaza-reasons')).toHaveLength(1);
    expect(classOf(view.part('challenge-plaza-reasons')!)).toBe('challenge-reasons');
    expect(view.texts).toContain(`地面配送 2 单${GAP}等待解禁 1 单${GAP}绕飞中 1 单`);
    expect(view.parts).toEqual(expect.arrayContaining(['challenge-running', 'challenge-plaza-lines', 'challenge-plaza-line-mode']));
    expect(view.texts).toContain(`派单方式${GAP}限飞时车留给广场内订单`);
    // 纸条上先写做法，再写这一行，都在同一块里
    const lines = view.parts.filter((part) => part.startsWith('challenge-plaza-line') || part === 'challenge-plaza-reasons');
    expect(lines).toEqual(['challenge-plaza-lines', 'challenge-plaza-line-mode', 'challenge-plaza-reasons']);
    // 只写单数不为 0 的项
    const some = render(panelView(challenge, { plazaReasons: counts(0, 3, 0) }));
    expect(some.texts).toContain('等待解禁 3 单');
    expect(some.texts.join('')).not.toContain('地面配送');
    expect(some.texts.join('')).not.toContain('绕飞中');
  });

  it('三项都为 0、没给或是 null 时整行不写，做法的几行不受影响', () => {
    const challenge = prepare({ extraDrone: true });
    challenge.start();
    for (const extra of [{ plazaReasons: NONE }, { plazaReasons: null }, {}]) {
      const view = render(panelView(challenge, extra));
      expect(view.parts, JSON.stringify(extra)).not.toContain('challenge-plaza-reasons');
      expect(view.parts).toEqual(expect.arrayContaining(['challenge-plaza-line-mode', 'challenge-plaza-line-extraDrone']));
    }
  });

  it('只在开班之后、结算之前写：开班前的纸条和结算纸条上没有', () => {
    const setup = render(panelView(createPlazaGroundChallenge(), { plazaReasons: counts(2, 1, 1) }), { onPlazaPlan: () => undefined });
    expect(setup.parts).toContain('challenge-prep');
    expect(setup.parts).not.toContain('challenge-plaza-reasons');
    const finished = render(panelView(play(), { plazaReasons: counts(2, 1, 1) }));
    expect(finished.parts).toContain('challenge-result');
    expect(finished.parts).toContain('challenge-plaza-lines');
    expect(finished.parts).not.toContain('challenge-plaza-reasons');
  });

  it('只在广场地面配送这一关写：别的关的值班纸条上没有这一行', () => {
    const challenge = prepare();
    challenge.start();
    const other = render({ ...panelView(challenge, { plazaReasons: counts(2, 1, 1) }), id: 'plaza-relay', plazaGround: null });
    expect(other.parts).toContain('challenge-running');
    expect(other.parts).not.toContain('challenge-plaza-reasons');
    expect(other.parts).not.toContain('challenge-plaza-lines');
    const relay = createChallenge('plaza-relay');
    relay.start();
    const relayView = render({ ...relay.view(), stations: 1, drones: 1, mealOrdinaryPending: null, dispatchLine: null, twinBuild: null, plazaReasons: counts(2, 1, 1) });
    expect(relayView.parts).not.toContain('challenge-plaza-reasons');
  });

  it('这一行用 16px 的字：三项同时出现时 18px 的字比纸条的内宽长，会折成两行', () => {
    expect(readFileSync(join(UI, 'style.css'), 'utf8')).toMatch(/\.challenge-reasons\s*\{\s*font-size:\s*16px;\s*\}/);
  });

  it('game.ts 只在广场地面配送开班之后、结算之前数各原因的单数，交给值班纸条', () => {
    const game = code('game.ts');
    expect(game).toContain("plazaReasons: (view.id === PLAZA_GROUND_ID || view.id === VALLEY_NIGHT_ID) && view.phase === 'running' ? plazaGroundReasonCounts(game) : null,");
    expect(game).toContain("import { orderReasonText, plazaGroundReasonCounts } from './challenge-plaza-ground.ts';");
    expect(code('state.ts')).toContain('readonly plazaReasons: PlazaGroundReasons | null;');
  });
});

describe('地图册的最佳成绩和班次记录共用一份写法', () => {
  /** 午晚双高峰、旧版本、两项准时率各一种成绩，以及各自该写的文字。 */
  const VARIANTS: readonly (readonly [ShiftId, ChallengeRecord, string])[] = [
    ['double-peak', { stretch: false, rates: [75, 76], onTime: 140 }, `最佳成绩${GAP}午高峰 75%${GAP}晚高峰 76%`],
    ['water-market', { stretch: false, rates: [95, 96], onTime: 47, previousVersion: true }, `旧版通关${GAP}95% / 96%`],
    ['rain-shift', { stretch: false, rates: [80, 83], onTime: 10 }, `最佳一班${GAP}80% / 83%`],
    ['plaza-ground', { stretch: true, rates: [100, 100], onTime: 40 }, `最佳一班${GAP}100% / 100%`],
  ];

  /** 地图册里这一关的题面卡，换成给定的成绩（没给成绩时卡上没有最佳成绩）。 */
  function cardOf(id: ShiftId, record?: ChallengeRecord): StageEntry {
    const all = stageEntries(records(), true, true);
    const entry = [all.firstShift, ...all.sequence, all.twinFerries, all.plazaGround, all.valleyNight].find((item) => item.card.id === id)!;
    return { ...entry, record };
  }

  /** 题面卡上最佳成绩那一段的文字，没有时为 undefined。 */
  function bestOnCard(entry: StageEntry): string | undefined {
    const { hosts } = walkTree(StageCard({ entry }));
    const best = hosts.find((host) => host.props['data-part'] === `${entry.part}-best`);
    return best === undefined ? undefined : walkTree(best.props.children).texts.join('');
  }

  it.each(VARIANTS)('%s：题面卡上最佳成绩的文字和班次记录里的一样，写法没变', (id, record, expected) => {
    expect(bestOnCard(cardOf(id, record))).toBe(expected);
    expect(shiftRecordRows({ [id]: record })[0]!.best).toBe(expected);
    expect(bestScoreText(id, record)).toBe(expected);
  });

  it('每一关、每种成绩，卡上的文字都和班次记录里的一样，没有成绩的卡上不写', () => {
    for (const id of recordedShiftIds()) {
      expect(bestOnCard(cardOf(id)), id).toBeUndefined();
      for (const [, record] of VARIANTS) {
        const row = shiftRecordRows({ [id]: record })[0]!;
        expect(bestOnCard(cardOf(id, record)), id).toBe(row.best);
        expect(row.best, id).toBe(bestScoreText(id, record));
      }
    }
  });

  it('地图册不再自己拼最佳成绩的文字：词表里的三条最佳成绩只在 bestScoreText 里用', () => {
    const picker = code('map-picker.tsx');
    expect(picker).toContain("import { bestScoreText } from './shift-records.ts';");
    expect(picker).toContain('{bestScoreText(id, record)}');
    for (const name of ['previousBest', 'bestRates', 'STR.challenge.best']) expect(picker, name).not.toContain(name);
    const shiftRecords = code('shift-records.ts');
    for (const name of ['STR.challenge.previousBest', 'STR.challenge.best,', 'STR.challenge.bestRates']) expect(shiftRecords, name).toContain(name);
  });
});
