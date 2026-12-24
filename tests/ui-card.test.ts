// 站点小卡里新增的两块：最近一场高峰里这座站的一行，本站可购买的三项。还有小卡的部件：停机位一行的写法、
// 加停机位和无人机的按钮、开着时的摆放高度。
// 数字取自核心记录好的 campaign.peaks，价格取自价格表和核心的算价函数，不写死，价格表重新校准之后这里不用改。
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ECONOMY_V1 } from '../src/content/economy_v1.ts';
import { STR, fmt } from '../src/content/strings.ts';
import { UNLOCKS_V1 } from '../src/content/unlocks_v1.ts';
import { advance, applyCommand, bayPrice, dronePrice, fleetOf, gatePrice, hashState } from '../src/core/index.ts';
import type { PeakFleet, PeakRecord, PeakStationRow, SimState } from '../src/core/index.ts';
import { buyLines, clauses, stationRecent } from '../src/ui/card.ts';
import { CARD_SPARE, cardPlacement } from '../src/ui/map-layout.ts';
import { actions, anchor, buildMode, cardHeight, cardHold, challengePanel, forecastOptionsVisible, noteBox, selected, upgradesOpen, windowView, windowViewFor } from '../src/ui/state.ts';
import { expandFleetAt, gateItem, stationTags } from '../src/ui/tags.ts';
import type { RunCommand } from '../src/ui/tags.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import { campaignOf, campaignState, must, quietState, runningState, withMoney } from './campaign-helpers.ts';

/** 部件在这里直接当函数调用，不经过 Preact 渲染：useLayoutEffect 记下来，需要时由测试执行。 */
const effects = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock('preact/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('preact/hooks')>()),
  useLayoutEffect: (effect: () => unknown) => { effects.push(effect); },
}));

/** 部件是 .tsx，测试用的 tsconfig 没有 jsx 设置，用变量路径在运行时载入。 */
const COMPONENTS_PATH = '../src/ui/components.tsx';
const { StationCardView } = (await import(/* @vite-ignore */ COMPONENTS_PATH)) as { StationCardView: (props: { d: unknown }) => unknown };

const fleet = (patch: Partial<PeakFleet> = {}): PeakFleet => ({ loaded: 20, empty: 36, work: 24, queue: 3, parked: 17, ...patch });

function row(patch: Partial<PeakStationRow> = {}): PeakStationRow {
  return { station: 0, gateWait: 8.34, landWaitAvg: 1.26, takeoffWaitPct: 22, queuePct: 30, sorties: 23, fleet: fleet(), ...patch };
}

function peak(patch: Partial<PeakRecord> = {}): PeakRecord {
  return {
    day: 0,
    peak: 'noon',
    step: 1800,
    orders: 100,
    onTime: 80,
    late: 15,
    lateOpen: 0,
    cancelled: 5,
    revenue: 500,
    districts: [],
    segments: null,
    select: 'fifo',
    early: 0,
    changedMidPeak: false,
    main: { id: 'noOrders' },
    extra: null,
    cleared: null,
    baseline: null,
    fleet: fleet(),
    fleetBack: 18,
    stations: [row()],
    ...patch,
  };
}

describe('站点小卡：最近一场高峰里这座站的一行', () => {
  it('还没有任何高峰记录：这一块只写暂无高峰记录', () => {
    expect(stationRecent(campaignState(), 0)).toEqual({ kind: 'none', text: '暂无高峰记录' });
  });

  it('有记录：标题是最近一场加高峰名，起降排队秒数和等待降落的平均架数各保留一位小数，派出架次是整数', () => {
    const state = campaignState();
    campaignOf(state).peaks.push(peak());
    expect(stationRecent(state, 0)).toEqual({
      kind: 'row',
      title: '最近一场午高峰',
      gateWait: '起降排队　8.3 秒',
      landWait: '等待降落　平均 1.3 架',
      sorties: '派出架次　23',
      fleet: expect.objectContaining({ header: '机队时间构成' }),
    });
  });

  it('晚高峰的记录：标题写晚高峰', () => {
    const state = campaignState();
    campaignOf(state).peaks.push(peak({ peak: 'evening' }));
    expect(stationRecent(state, 0)).toMatchObject({ kind: 'row', title: '最近一场晚高峰' });
  });

  it('保留一位小数：整数补零，不到 0.05 写 0.0，进位正常', () => {
    const state = campaignState();
    campaignOf(state).peaks.push(peak({ stations: [row({ gateWait: 3, landWaitAvg: 0.04 })] }));
    expect(stationRecent(state, 0)).toMatchObject({ gateWait: '起降排队　3.0 秒', landWait: '等待降落　平均 0.0 架' });
    campaignOf(state).peaks.push(peak({ stations: [row({ gateWait: 12.96, landWaitAvg: 2.5 })] }));
    expect(stationRecent(state, 0)).toMatchObject({ gateWait: '起降排队　13.0 秒', landWait: '等待降落　平均 2.5 架' });
  });

  it('没有从这座站起飞、已经送达的订单：起降排队写无数据', () => {
    const state = campaignState();
    campaignOf(state).peaks.push(peak({ stations: [row({ gateWait: null })] }));
    expect(stationRecent(state, 0)).toMatchObject({ kind: 'row', gateWait: '起降排队　无数据' });
  });

  it('机队时间构成：五段，文字与小结相同；这座站没有无人机时没有这一行', () => {
    const state = campaignState();
    campaignOf(state).peaks.push(peak());
    const view = stationRecent(state, 0);
    expect(view.kind === 'row' ? view.fleet?.items.map((i) => i.text) : null).toEqual(['载货飞行 20%', '空载飞行 36%', '作业 24%', '排队 3%', '停放 17%']);
    campaignOf(state).peaks.push(peak({ stations: [row({ fleet: null })] }));
    expect(stationRecent(state, 0)).toMatchObject({ kind: 'row', fleet: null });
  });

  it('取最近一场：更早的记录不用，也不管是哪一天', () => {
    const state = campaignState();
    campaignOf(state).peaks.push(peak({ day: 0, stations: [row({ sorties: 5 })] }), peak({ day: 3, peak: 'evening', stations: [row({ sorties: 41 })] }));
    expect(stationRecent(state, 0)).toMatchObject({ title: '最近一场晚高峰', sorties: '派出架次　41' });
  });

  it('各座站各取自己的一行', () => {
    const state = campaignState();
    campaignOf(state).peaks.push(peak({ stations: [row({ station: 0, sorties: 10 }), row({ station: 1, sorties: 7, gateWait: null })] }));
    expect(stationRecent(state, 0)).toMatchObject({ sorties: '派出架次　10' });
    expect(stationRecent(state, 1)).toMatchObject({ sorties: '派出架次　7', gateWait: '起降排队　无数据' });
  });

  it('最近一场的记录里没有这座站（新建的站）：只写暂无高峰记录，不去翻更早的记录', () => {
    const state = campaignState();
    campaignOf(state).peaks.push(peak({ day: 0, stations: [row({ station: 0 }), row({ station: 1 })] }), peak({ day: 1, stations: [row({ station: 0 })] }));
    expect(stationRecent(state, 1)).toEqual({ kind: 'none', text: '暂无高峰记录' });
    expect(stationRecent(state, 0).kind).toBe('row');
  });

  it('迁移来的旧记录各站的行是空的：只写暂无高峰记录', () => {
    const state = campaignState();
    campaignOf(state).peaks.push(peak({ stations: [], fleet: null }));
    expect(stationRecent(state, 0)).toEqual({ kind: 'none', text: '暂无高峰记录' });
  });

  it('核心给出的数不是有限数时按 0 写，小卡上不出现 NaN', () => {
    const state = campaignState();
    campaignOf(state).peaks.push(peak({ stations: [row({ gateWait: Number.NaN, landWaitAvg: Number.POSITIVE_INFINITY })] }));
    const view = stationRecent(state, 0);
    expect(view.kind === 'row' ? `${view.gateWait}${view.landWait}` : '').not.toMatch(/NaN|Infinity/);
  });

  it('真实运行：第一场午高峰的小结生成之后，一号站这一行的数就是记录里的数', () => {
    const state = runningState(42);
    advance(state, 1801);
    const record = campaignOf(state).peaks[0]!;
    const own = record.stations.find((r) => r.station === 0)!;
    const view = stationRecent(state, 0);
    expect(view).toMatchObject({ kind: 'row', title: '最近一场午高峰', sorties: `派出架次　${own.sorties}` });
    expect(view.kind === 'row' ? view.landWait : '').toBe(`等待降落　平均 ${own.landWaitAvg.toFixed(1)} 架`);
  });

  it('只读：不改状态', () => {
    const state = runningState(42);
    advance(state, 1801);
    const before = hashState(state);
    const json = JSON.stringify(state);
    stationRecent(state, 0);
    stationRecent(state, 3);
    expect(hashState(state)).toBe(before);
    expect(JSON.stringify(state)).toBe(json);
  });
});

describe('站点小卡：本站可购买', () => {
  /** 这座站现在的三项购买。 */
  const lines = (state: ReturnType<typeof campaignState>, station = 0): ReturnType<typeof buyLines> => buyLines(state, station, stationTags(state, station), gateItem(state, station));

  it('三项：新增停机位、购买无人机、起降口的下一级，名称和价格照价签和改装', () => {
    const state = withMoney(quietState(), 10_000);
    expect(lines(state).map((l) => [l.key, l.text])).toEqual([
      ['bay', `新增停机位 ¥${bayPrice(ECONOMY_V1.baysAtBuild + 1)}`],
      ['drone', `购买无人机 ¥${dronePrice(ECONOMY_V1.openingDrones + 1)}`],
      ['gate', `起降口 2 级 ¥${gatePrice(2)}`],
    ]);
  });

  it('开局的站停机位满了：购买无人机不能买，原因是没有空闲停机位，另两项没有原因', () => {
    const state = withMoney(quietState(), 10_000);
    const [bay, drone, gate] = lines(state);
    expect(bay).toMatchObject({ dim: false, reason: null });
    expect(drone).toMatchObject({ dim: false, reason: '该站点没有空闲停机位' });
    expect(gate).toMatchObject({ dim: false, reason: null });
  });

  it('钱不够：只变淡，不写原因', () => {
    const state = withMoney(quietState(), 10);
    const [bay, drone, gate] = lines(state);
    expect(bay).toMatchObject({ dim: true, reason: null });
    expect(gate).toMatchObject({ dim: true, reason: null });
    // 购买无人机钱也不够，但不是钱的原因在前（停机位满了），变淡之外还写这个原因
    expect(drone).toMatchObject({ dim: true, reason: '该站点没有空闲停机位' });
  });

  it('新增了停机位：购买无人机能买了，没有原因；停机位的价格涨到下一档', () => {
    const state = withMoney(quietState(), 10_000);
    must(state, { type: 'buyBay', station: 0 });
    const [bay, drone] = lines(state);
    expect(bay.text).toBe(`新增停机位 ¥${bayPrice(ECONOMY_V1.baysAtBuild + 2)}`);
    expect(drone).toMatchObject({ dim: false, reason: null, spec: '有 1 个空闲停机位' });
  });

  it('买停机位、买无人机前后，每一项下面都是同样几行，上下几项不挪位', () => {
    const state = withMoney(quietState(), 10_000);
    const rows = (): number[] => lines(state).map((line) => (line.reason === null ? 0 : 1) + (line.spec === undefined ? 0 : 1));
    const seen = [rows()];
    for (const type of ['buyBay', 'buyBay', 'buyDrone', 'buyDrone', 'buyBay', 'buyDrone'] as const) {
      must(state, { type, station: 0 });
      seen.push(rows());
    }
    expect(new Set(seen.map(String))).toEqual(new Set(['0,1,0']));
  });

  it('停机位到了屋顶的上限：新增停机位写已达上限，带上限数', () => {
    const state = withMoney(quietState(), 1_000_000);
    for (let i = ECONOMY_V1.baysAtBuild; i < ECONOMY_V1.bayCap.medium; i++) must(state, { type: 'buyBay', station: 0 }); // 开局的站在中屋顶上
    expect(lines(state)[0]).toMatchObject({ dim: false, reason: `停机位已达上限（${ECONOMY_V1.bayCap.medium} 个）` });
  });

  it('起降口升级之后列下一级；到了 3 级仍列 3 级，写已购买', () => {
    const state = withMoney(quietState(), 100_000);
    must(state, { type: 'upgradeGate', station: 0 });
    expect(lines(state)[2]).toMatchObject({ text: `起降口 3 级 ¥${gatePrice(3)}`, dim: false, reason: null });
    must(state, { type: 'upgradeGate', station: 0 });
    expect(lines(state)[2]).toMatchObject({ text: `起降口 3 级 ¥${gatePrice(3)}`, dim: false, reason: '已购买' });
  });

  it('各座站各算各的', () => {
    const state = withMoney(quietState(), 100_000);
    const second = must(state, { type: 'buildStation', roof: 1 });
    expect(lines(state, 0)[0]?.text).toBe(`新增停机位 ¥${bayPrice(ECONOMY_V1.baysAtBuild + 1)}`);
    expect(lines(state, second)[1]).toMatchObject({ key: 'drone', dim: false, reason: null }); // 新站有空闲停机位
  });

  it('价签还没开放：原因是价签没开放，带内容表里的余额。部件在价签开放之前不画这一块，数据里仍然给出', () => {
    const state = campaignState();
    const [bay, drone, gate] = lines(state);
    expect(bay?.reason).toBe(`第一天日结后、资金达到 ¥${UNLOCKS_V1.priceTagsBalance} 时解锁`);
    expect(drone?.reason).toBe(bay?.reason);
    expect(gate).toMatchObject({ key: 'gate', reason: null });
  });

  it('只读：不改状态', () => {
    const state = withMoney(quietState(), 600);
    const before = hashState(state);
    lines(state);
    expect(hashState(state)).toBe(before);
  });
});

/** Preact 元素树里的一个元素。 */
interface Element {
  readonly type: unknown;
  readonly key?: unknown;
  readonly props: Record<string, unknown>;
}

/** 部件返回的元素树，函数部件（Sheet 除外）展开。 */
function walk(node: unknown, visit: (element: Element) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit);
  } else if (node !== null && typeof node === 'object') {
    const element = node as Element;
    if (element.props === undefined) return;
    visit(element);
    if (typeof element.type === 'function' && element.type.name !== 'Sheet') walk((element.type as (props: unknown) => unknown)(element.props), visit);
    else walk(element.props.children, visit);
  }
}

/** 画到页面上的 data-part：页面元素写在 data-part 上，纸（Sheet）写在 part 上。别的函数部件看它画出来什么。 */
function partOf({ type, props }: Element): string | null {
  const part = typeof type === 'string' ? props['data-part'] : typeof type === 'function' && type.name === 'Sheet' ? props.part : null;
  return typeof part === 'string' ? part : null;
}

/** 树里的 data-part，按出现的先后。 */
function partsOf(tree: unknown): string[] {
  const out: string[] = [];
  walk(tree, (element) => {
    const part = partOf(element);
    if (part !== null) out.push(part);
  });
  return out;
}

function find(tree: unknown, part: string): Element | null {
  let hit: Element | null = null;
  walk(tree, (element) => {
    if (hit === null && partOf(element) === part) hit = element;
  });
  return hit;
}

/** 一个元素里的文字，拼在一起。 */
function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node === null || typeof node !== 'object') return '';
  const { type, props } = node as Element;
  if (props === undefined) return '';
  return textOf(typeof type === 'function' && type.name !== 'Sheet' ? (type as (value: unknown) => unknown)(props) : props.children);
}

const AT = { x: 600, y: 560, w: 60, h: 40 };
const VIEW = windowViewFor(1280, 720);

/** 选中一座站，在 1280×720 的窗口里画它的小卡。 */
function openCard(state: SimState, station = 0, forecast = true): unknown {
  selected.value = station;
  anchor.value = AT;
  windowView.value = VIEW;
  buildMode.value = false;
  upgradesOpen.value = false;
  challengePanel.value = null;
  noteBox.value = null;
  const d = computeUiData(state)!;
  return StationCardView({ d: forecast ? d : { ...d, forecast: null } });
}

function closeCard(): void {
  selected.value = null;
  anchor.value = null;
  challengePanel.value = null;
  cardHold.value = null;
}

/** 开局那座站：2 个停机位 2 架无人机，中屋顶。补停机位和无人机一起的价钱。 */
const PAIR = bayPrice(3) + dronePrice(3);

describe('站点小卡：停机位一行', () => {
  it('写停机位几个最多几个，空几个写在「购买无人机」下面，只写这一处。货运无人机占两个停机位，不写成负数', () => {
    expect([STR.hud.card.bays, STR.hud.card.freeBays]).toEqual(['停机位 {count} 个，最多 {limit} 个', '有 {count} 个空闲停机位']);
    const state = withMoney(quietState());
    const limit = ECONOMY_V1.bayCap.medium;
    expect(textOf(openCard(state))).toContain(fmt(STR.hud.card.bays, { count: 2, limit }));
    must(state, { type: 'buyBay', station: 0 });
    const card = openCard(state);
    expect(textOf(card)).toContain(fmt(STR.hud.card.bays, { count: 3, limit }));
    expect(textOf(card)).not.toContain('（空');
    expect(textOf(find(card, 'card-buy-drone'))).toBe(`购买无人机 ¥${dronePrice(3)}有 1 个空闲停机位`);
    // 归属本站的一架换成货运无人机：3 个停机位正好占满
    state.drones[0]!.kind = 'cargo';
    expect(computeUiData(state)!.stations[0]).toMatchObject({ bays: 3, drones: 2, freeBays: 0 });
    expect(textOf(openCard(state))).toContain(fmt(STR.hud.card.bays, { count: 3, limit }));
    state.stations[0]!.bays = 2;
    expect(computeUiData(state)!.stations[0]!.freeBays).toBe(0);
    closeCard();
  });

  it('小卡里没有购买列表时，空几个写在停机位一行', () => {
    const state = withMoney(quietState());
    must(state, { type: 'buyBay', station: 0 });
    const d = computeUiData(state)!;
    openCard(state);
    const text = textOf(StationCardView({ d: { ...d, tagsShown: false } }));
    expect(text).toContain(fmt(STR.hud.card.baysFree, { count: 3, free: 1, limit: ECONOMY_V1.bayCap.medium }));
    expect(text).not.toContain(STR.hud.card.buyTitle);
    closeCard();
  });

  it('太长时只在逗号后面换行，中英文都一样，拼回去一字不差', () => {
    const zh = fmt(STR.hud.card.baysFree, { count: 2, free: 2, limit: 12 });
    expect(clauses(zh)).toEqual(['停机位 2 个（空 2 个），', '最多 12 个']);
    expect(clauses('Bays 2 (2 free), max 12')).toEqual(['Bays 2 (2 free), ', 'max 12']);
    expect(clauses('停机位')).toEqual(['停机位']);
  });
});

describe('站点小卡：加停机位和无人机', () => {
  it('是「本站可购买」里最后一个按钮，点一次交给 actions', () => {
    const state = withMoney(quietState(), 100_000);
    forecastOptionsVisible.value = true;
    const tree = openCard(state);
    const parts = partsOf(tree);
    const buttons = parts.filter((part) => part.startsWith('card-buy-') && !part.endsWith('-spec'));
    expect(buttons.at(-1)).toBe('card-buy-expandFleet');
    expect(parts).toContain('forecast-card-expandFleet');
    const button = find(tree, 'card-buy-expandFleet')!;
    expect(button.type).toBe('button');
    expect(button.props.class).toBe('card-buy');
    expect(textOf(button)).toBe(fmt(STR.hud.card.expandFleet, { price: PAIR }));
    const calls: number[] = [];
    const saved = actions.clickExpandFleet;
    actions.clickExpandFleet = (station) => calls.push(station);
    (button.props.onClick as () => void)();
    actions.clickExpandFleet = saved;
    expect(calls).toEqual([0]);
    forecastOptionsVisible.value = false;
    closeCard();
  });

  it('钱不够时变淡，写两样合起来还差多少', () => {
    const state = withMoney(quietState(), PAIR - 30);
    const button = find(openCard(state), 'card-buy-expandFleet')!;
    expect(button.props.class).toBe('card-buy dim');
    expect(textOf(find(button, 'card-fleet-expansion-shortfall'))).toBe(fmt(STR.reasons.notEnoughMoney, { shortfall: 30 }));
    closeCard();
  });

  it('没有推演次数信息时这一行照样在，只是没有推演按钮；数据员还没到岗时界面数据里也有', () => {
    const state = withMoney(quietState(), 100_000);
    forecastOptionsVisible.value = true;
    const parts = partsOf(openCard(state, 0, false));
    expect(parts).toContain('card-buy-expandFleet');
    expect(parts).not.toContain('forecast-card-expandFleet');
    campaignOf(state).unlocks.dataClerk = -1;
    const d = computeUiData(state)!;
    expect(d.forecast).toBeNull();
    expect(d.stations[0]!.fleetExpansion).toEqual({ price: PAIR, shortfall: 0 });
    forecastOptionsVisible.value = false;
    closeCard();
  });

  it('game.ts：点按钮时按两样合起来能不能买来发命令，不成时弹提示，挑战里不理会', () => {
    const game = readFileSync(new URL('../src/ui/game.ts', import.meta.url), 'utf8');
    const click = game.slice(game.indexOf('actions.clickExpandFleet = '), game.indexOf('actions.clickUpgrades = '));
    expect(click).toContain('if (challenge !== null) return;');
    expect(click).toContain('const message = expandFleetAt(game, station, execute);');
    expect(click).toContain('if (message !== null) showToast(message);');
  });

  it('调度挑战里不出现', () => {
    const state = withMoney(quietState(), 100_000);
    openCard(state);
    challengePanel.value = { id: 'old-street-shift', phase: 'setup' } as never;
    const tree = StationCardView({ d: computeUiData(state)! });
    expect(partsOf(tree)).toContain('card-buy-bay');
    expect(partsOf(tree)).not.toContain('card-buy-expandFleet');
    closeCard();
  });

  const runOn = (state: SimState, log: string[]): RunCommand => (command) => {
    log.push(command.type);
    const result = applyCommand(state, command);
    return result.ok ? { ok: true, id: result.id } : { ok: false };
  };

  it('能买时依次买一个停机位和一架无人机，扣两样的合计', () => {
    const state = withMoney(quietState(), PAIR);
    const log: string[] = [];
    expect(expandFleetAt(state, 0, runOn(state, log))).toBeNull();
    expect(log).toEqual(['buyBay', 'buyDrone']);
    expect([state.stations[0]!.bays, fleetOf(state, 0), campaignOf(state).money]).toEqual([3, 3, 0]);
  });

  it('钱只够买停机位时一条命令也不发，提示两样合起来还差多少', () => {
    const state = withMoney(quietState(), bayPrice(3) + 1);
    const before = hashState(state);
    const log: string[] = [];
    expect(expandFleetAt(state, 0, runOn(state, log))).toBe(fmt(STR.reasons.notEnoughMoney, { shortfall: dronePrice(3) - 1 }));
    expect(log).toEqual([]);
    expect(hashState(state)).toBe(before);
  });

  it('无人机买不成时停机位也不买，提示原因', () => {
    const state = withMoney(quietState(), 100_000);
    // 别的站的飞机归属这里时，全城停机位总数可以先于本站占满
    for (let i = 0; i < 3; i++) state.drones.push({ ...state.drones[0]!, id: state.drones.length, home: 7 });
    const log: string[] = [];
    expect(expandFleetAt(state, 0, runOn(state, log))).toBe(STR.reasons.bayTotalFull);
    expect(log).toEqual([]);
  });
});

describe('站点小卡开着时的摆放高度', () => {
  /** 画一次小卡，取出纸的 key、位置和量大小的回调。 */
  function sheet(state: SimState, station = 0): { key: unknown; top: string; size: (h: number) => void } {
    effects.length = 0;
    const card = find(openCard(state, station), 'card')!;
    return { key: card.key, top: (card.props.style as { top: string }).top, size: (h) => (card.props.onSize as (s: { w: number; h: number }) => void)({ w: 270, h }) };
  }
  const topFor = (height: number): string => `${cardPlacement(AT, VIEW.width, VIEW.height, VIEW.scale, height).top}px`;

  it('打开时多留 CARD_SPARE，内容变少顶边不动，关掉再开也在原处，换一座站重新算', () => {
    const state = withMoney(quietState());
    must(state, { type: 'buildStation', roof: 1 });
    cardHold.value = null;
    cardHeight.value = 540;
    sheet(state).size(400);
    expect(sheet(state).top).toBe(topFor(400 + CARD_SPARE));
    for (const h of [365, 400 + CARD_SPARE, 380]) {
      sheet(state).size(h);
      expect(sheet(state).top, `${h}`).toBe(topFor(400 + CARD_SPARE));
    }
    expect(cardHeight.value).toBe(380);
    // 换一座站：纸按站的编号换新，按新量到的高度算
    expect(sheet(state).key).toBe(0);
    expect(sheet(state, 1).key).toBe(1);
    sheet(state, 1).size(300);
    expect(sheet(state, 1).top).toBe(topFor(300 + CARD_SPARE));
    // 关掉：部件卸下时执行清理，记下的位置留着，再开时内容长一些或短一些都在原处
    vi.stubGlobal('document', { querySelector: () => null });
    sheet(state, 1);
    const cleanups = effects.map((effect) => effect()).filter((value) => typeof value === 'function') as (() => void)[];
    for (const cleanup of cleanups) cleanup();
    vi.unstubAllGlobals();
    for (const h of [250, 300 + CARD_SPARE]) {
      sheet(state, 1).size(h);
      expect(sheet(state, 1).top, `${h}`).toBe(topFor(300 + CARD_SPARE));
    }
    // 日结时关着的小卡作废（game.ts 的 checkNotices），再开按量到的高度算
    cardHold.value = null;
    sheet(state, 1).size(250);
    expect(sheet(state, 1).top).toBe(topFor(250 + CARD_SPARE));
    closeCard();
  });

  it('买完东西片区纸条少一行，小卡的「关闭」不挪位。纸条变高时才往上提', () => {
    const state = quietState();
    cardHold.value = null;
    cardHeight.value = 540;
    sheet(state).size(400);
    const d = computeUiData(state)!;
    /** 片区纸条贴着窗口底边，变矮时上沿往下。量纸条的那个回调要真的页面，跳过它，只执行记下纸条的那两个。 */
    const top = (height: number | null): string => {
      noteBox.value = height === null ? null : { x: 400, y: 700 - height, w: 700, h: height };
      for (let i = 0; i < 2; i++) {
        effects.length = 0;
        find(StationCardView({ d }), 'card');
        for (const effect of effects.slice(1)) effect();
      }
      return (find(StationCardView({ d }), 'card')!.props.style as { top: string }).top;
    };
    const place = (height: number): string => `${cardPlacement(AT, VIEW.width, VIEW.height, VIEW.scale, 400 + CARD_SPARE, false, { x: 400, y: 700 - height, w: 700, h: height }).top}px`;
    const four = top(100);
    expect(four).toBe(place(100));
    expect(place(76)).not.toBe(four);
    expect(top(76)).toBe(four);
    expect(top(null)).toBe(four);
    expect(top(130)).toBe(place(130));
    expect(place(130)).not.toBe(four);
    noteBox.value = null;
    closeCard();
  });
});

describe('小卡里时有时无的行不推动按钮', () => {
  const source = (name: string): string => readFileSync(new URL(`../src/ui/${name}`, import.meta.url), 'utf8');

  it('可退还的一行排在购买按钮下面：飞机一起飞它就消失，上面的按钮不能跟着挪', () => {
    const station = source('components.tsx');
    expect(station.indexOf('<CardBuy card={card}')).toBeGreaterThan(0);
    expect(station.indexOf('data-part="refund"')).toBeGreaterThan(station.indexOf('<CardBuy card={card}'));
    const garage = source('ground-panels.tsx');
    expect(garage.indexOf('data-part="ground-buy-vehicle"')).toBeGreaterThan(0);
    expect(garage.indexOf('data-part={`ground-refund-')).toBeGreaterThan(garage.indexOf('data-part="ground-buy-vehicle"'));
  });

  it('半价改装剩余几次写在改装面板的标题行里：用完以后它消失，面板的高度不变', () => {
    const panel = source('components.tsx').split('export function UpgradePanel')[1] ?? '';
    const heading = panel.slice(panel.indexOf('upgrade-heading'), panel.indexOf('upgrades-close'));
    expect(heading).toContain('data-part="upgrade-discounts"');
    expect(panel.split('data-part="upgrade-discounts"')).toHaveLength(2);
  });
});
