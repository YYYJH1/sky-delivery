// 山城谷地四角的充电站在界面上的样子：新建充电站的价签和选址，每座充电站的小卡（充电位的占用、排队、今日充电的次数、当日建的退回），
// 现在退不了时的原因，地图上点平台和选址时点候选位置，部件里的文字和 data-part，新手提示，核心里四个充电站原因的文字。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { MOUNTAIN_TRANSFER, MOUNTAIN_TRANSFER_SPOTS } from '../src/content/mountain_v1.ts';
import { STR, fmt, stationNumeral } from '../src/content/strings.ts';
import { DAY_STEPS, DroneState, addOrder, createState, step } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { makeBoard } from '../src/render/geometry.ts';
import { transferRect, transferSites } from '../src/render/transfer.ts';
import { failureText } from '../src/ui/reasons.ts';
import { TRANSFER_PAD, hitTest, pickTransfer } from '../src/ui/map-hit.ts';
import { CARD_SPARE, cardPlacement } from '../src/ui/map-layout.ts';
import { actions, buildMode, cardHeight, cardHold, noteBox, selectedTransfer, transferAnchor, transferSpotTags, upgradesOpen, windowView, windowViewFor } from '../src/ui/state.ts';
import { tipTarget, tipWidth } from '../src/ui/tip-anchor.ts';
import { completeTutorialTopic, createTutorialView } from '../src/ui/tutorial.ts';
import { transferView } from '../src/ui/transfer.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import { campaignOf, must, quietState, unlockAll, withMoney } from './campaign-helpers.ts';

const VALLEY = 1;

/** 山城的经营档：谷地开通，价签开放，余额给定。 */
function valley(money = 5000): SimState {
  const state = withMoney(unlockAll(createState({ mode: 'campaign', seed: 2, city: 'mountain' })), money);
  campaignOf(state).districts[VALLEY]!.open = true;
  return state;
}

/** 小卡的部件在这里直接当函数调用，不经过 Preact 渲染：量纸条位置、记小卡高度用的 useLayoutEffect 换成什么也不做。 */
vi.mock('preact/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('preact/hooks')>()),
  useLayoutEffect: () => undefined,
}));

/** 部件返回的 Preact 元素树里，每个 data-part 和每段文字。Sheet 不渲染，只看它的子元素。 */
function read(node: unknown): { parts: string[]; texts: string[] } {
  const parts: string[] = [];
  const texts: string[] = [];
  const walk = (item: unknown): void => {
    if (Array.isArray(item)) item.forEach(walk);
    else if (typeof item === 'string' || typeof item === 'number') texts.push(String(item));
    else if (item !== null && typeof item === 'object') {
      const { type, props } = item as { type?: unknown; props?: Record<string, unknown> };
      if (typeof props?.['data-part'] === 'string') parts.push(props['data-part']);
      if (typeof props?.part === 'string') parts.push(props.part);
      if (typeof type === 'function' && type.name !== 'Sheet') walk((type as (value: unknown) => unknown)(props));
      else walk(props?.children);
    }
  };
  walk(node);
  return { parts, texts };
}

/** 面板是 .tsx，测试用的 tsconfig 没有 jsx 设置，不能静态引用，这里用变量路径在运行时载入。 */
const PANELS_PATH = '../src/ui/transfer-panels.tsx';
const { TransferBuildMode, TransferCardView, TransferSpotTags } = (await import(/* @vite-ignore */ PANELS_PATH)) as {
  TransferBuildMode: (props: { d: unknown }) => unknown;
  TransferCardView: (props: { d: unknown }) => unknown;
  TransferSpotTags: () => unknown;
};

function uiOf(state: SimState) {
  const d = computeUiData(state);
  if (d === null) throw new Error('no ui data');
  return d;
}

describe('充电站的界面数据：什么时候有', () => {
  it('原城和水乡没有充电站的内容表，没有这份数据', () => {
    for (const city of ['original', 'waterTown'] as const) {
      const state = unlockAll(createState({ mode: 'campaign', seed: 2, city }));
      expect(transferView(state)).toBeNull();
      expect(computeUiData(state)?.transfer).toBeNull();
    }
  });

  it('山城的谷地还没开通时没有，开通之后有', () => {
    const state = withMoney(unlockAll(createState({ mode: 'campaign', seed: 2, city: 'mountain' })));
    expect(transferView(state)).toBeNull();
    campaignOf(state).districts[VALLEY]!.open = true;
    expect(transferView(state)).not.toBeNull();
    expect(computeUiData(state)?.transfer).toEqual(transferView(state));
  });

  it('沙盒模式没有', () => {
    expect(transferView(createState({ mode: 'sandbox', seed: 2 }))).toBeNull();
  });
});

describe('新建充电站：价签和选址', () => {
  it('价格、站数上限和候选位置取自内容表：4 个位置都空着，站数 0 座，最多 4 座', () => {
    const view = transferView(valley())!;
    expect(view.build.tag).toMatchObject({ price: MOUNTAIN_TRANSFER.price, ok: true, dim: false, reason: null });
    expect(view.build).toMatchObject({ canEnter: true, count: 0, limit: MOUNTAIN_TRANSFER.maxStations });
    expect(view.build.spots.map((s) => s.spot)).toEqual([0, 1, 2, 3]);
    for (const option of view.build.spots) expect([option.x, option.y]).toEqual([MOUNTAIN_TRANSFER_SPOTS[option.spot]!.x, MOUNTAIN_TRANSFER_SPOTS[option.spot]!.y]);
    expect(view.stations).toEqual([]);
  });

  it('钱不够时价签变淡，原因是资金不足，仍然可以进入选址', () => {
    const view = transferView(valley(60))!;
    expect(view.build.tag).toMatchObject({ ok: false, dim: true, reason: 'notEnoughMoney' });
    expect(view.build.canEnter).toBe(true);
  });

  it('建了一座之后，那个位置不再列出，站数加一', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 2 });
    const view = transferView(state)!;
    expect(view.build.count).toBe(1);
    expect(view.build.canEnter).toBe(true);
    expect(view.build.spots.map((s) => s.spot)).toEqual([0, 1, 3]);
  });

  it('四个位置都建了：不能进入选址，价签的原因是充电站已达上限，不是该位置已有充电站', () => {
    const state = valley();
    for (const spot of [0, 1, 2, 3]) must(state, { type: 'buildTransferStation', spot });
    const view = transferView(state)!;
    expect(view.build).toMatchObject({ canEnter: false, count: 4, spots: [] });
    expect(view.build.tag.reason).toBe('transferStationLimit');
    expect(failureText(view.build.tag.reason!)).toBe('充电站已达上限');
    expect(view.stations).toHaveLength(4);
  });

  it('退回的站不算数，它的位置又能建站', () => {
    const state = valley();
    const id = must(state, { type: 'buildTransferStation', spot: 1 });
    must(state, { type: 'refundTransferStation', station: id });
    const view = transferView(state)!;
    expect(view.build.count).toBe(0);
    expect(view.stations).toEqual([]);
    expect(view.build.spots.map((s) => s.spot)).toContain(1);
  });
});

describe('充电站的小卡', () => {
  it('站号写成汉字，充电位几个在充电，排队几架，今日充电几次，当日新建的可以退', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 3 });
    const card = transferView(state)!.stations[0]!;
    expect(card).toMatchObject({ id: 0, number: 1, spot: 3, charging: 0, slots: MOUNTAIN_TRANSFER.slots, queue: 0, visits: 0 });
    expect(card.title).toBe(fmt(STR.hud.transfer.title, { station: stationNumeral(1) }));
    expect(card.title).toBe('一号充电站');
    expect(card.refund).toEqual({
      command: { type: 'refundTransferStation', station: 0 }, amount: MOUNTAIN_TRANSFER.price, text: fmt(STR.hud.transfer.refund, { refund: MOUNTAIN_TRANSFER.price }), dim: false, reason: null,
    });
  });

  it('充电位的占用、排队的架数和今日充电的次数跟着状态：两架充电，一架排队，来了三次', () => {
    const state = valley();
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyDrone', station: 0 });
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    const t = state.transfer!.stations[id]!;
    for (const k of [0, 1, 2]) {
      const d = state.drones[k]!;
      Object.assign(d, { x: t.x, y: t.y, returning: true, target: 0, route: [], transfer: id, state: k < 2 ? DroneState.Charge : DroneState.TransferQueue });
    }
    t.queue.push(2);
    t.visits = { day: 0, count: 3 };
    const card = transferView(state)!.stations[0]!;
    expect(card).toMatchObject({ charging: 2, slots: 2, queue: 1, visits: 3 });
  });

  it('过了一天，今日充电的次数清零，当日建的退回也不再列出', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    state.transfer!.stations[0]!.visits = { day: 0, count: 5 };
    state.step = DAY_STEPS + 10;
    const card = transferView(state)!.stations[0]!;
    expect(card.visits).toBe(0);
    expect(card.refund).toBeNull();
  });

  it('退回的站不出小卡，别的站的编号不变', () => {
    const state = valley();
    const first = must(state, { type: 'buildTransferStation', spot: 0 });
    must(state, { type: 'buildTransferStation', spot: 2 });
    must(state, { type: 'refundTransferStation', station: first });
    const cards = transferView(state)!.stations;
    expect(cards.map((c) => c.id)).toEqual([1]);
    expect(cards[0]!.title).toBe('二号充电站');
  });
});

describe('现在退不了：退回一行变淡，下面写原因', () => {
  /** 西坡的店送东坡的楼，满电也直接回不了站，要借谷地的充电站。 */
  function farTripState(): { state: SimState; id: number } {
    const state = quietState({ city: 'mountain' });
    withMoney(state, 100_000);
    campaignOf(state).districts[VALLEY]!.open = true;
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    addOrder(state, { merchant: 0, building: 26, portion: 1, prepSteps: 20 });
    for (let i = 0; i < 400 && !state.drones.some((d) => d.farTrip === true); i++) step(state);
    return { state, id };
  }

  it('有无人机在送远途订单：写送远途订单的无人机需要在此充电，变淡', () => {
    const { state } = farTripState();
    const refund = transferView(state)!.stations[0]!.refund!;
    expect(refund).toMatchObject({ dim: true, reason: STR.reasons.transferNeeded, amount: MOUNTAIN_TRANSFER.price });
    expect(refund.reason).toBe('送远途订单的无人机需要在此充电');
    expect(refund.text).toBe(fmt(STR.hud.transfer.refund, { refund: MOUNTAIN_TRANSFER.price }));
  });

  it('无人机送完单飞往充电站、充电：写充电站正在使用；飞走之后又能退，不再变淡', () => {
    const { state } = farTripState();
    const far = state.drones.find((d) => d.farTrip === true)!;
    for (let i = 0; i < 1500 && far.transfer === undefined; i++) step(state);
    expect(far.transfer).toBe(0);
    const during = transferView(state)!.stations[0]!.refund!;
    expect(during).toMatchObject({ dim: true, reason: STR.reasons.transferBusy });
    expect(during.reason).toBe('充电站正在使用');
    for (let i = 0; i < 1500 && (far.transfer !== undefined || far.farTrip !== undefined); i++) step(state);
    const after = transferView(state)!.stations[0]!.refund!;
    expect(after).toMatchObject({ dim: false, reason: null });
  });

  it('现在退不了的那一项点了：命令返回原因，状态不变', () => {
    const { state } = farTripState();
    const refund = transferView(state)!.stations[0]!.refund!;
    const before = state.transfer!.stations[0]!.removed;
    expect(before).toBeUndefined();
    expect(refund.command).toEqual({ type: 'refundTransferStation', station: 0 });
  });
});

describe('地图上点充电站的平台和选址时点候选位置', () => {
  const board = makeBoard(1000, 800, { x: 500, y: 400 }, 0);
  const surface = { board, camera: { scale: 0.5, x: 10, y: 20 } };
  // 世界里的 (400, 300) 在窗口里是 (210, 170)；平台 62 乘 38，窗口里 31 乘 19
  const rect = { x: 400 - 31, y: 300 - 19, w: 62, h: 38 };

  it('点在平台里点中，边缘外多算 TRANSFER_PAD 个窗口像素，再远点不中，重叠时取后画的', () => {
    const boxes = [{ key: 4, rect }];
    expect(pickTransfer(surface, boxes, 210, 170)).toBe(4);
    expect(pickTransfer(surface, boxes, 210 + 15 + TRANSFER_PAD - 0.5, 170)).toBe(4);
    expect(pickTransfer(surface, boxes, 210 + 15.5 + TRANSFER_PAD + 1, 170)).toBeNull();
    expect(pickTransfer(surface, [], 210, 170)).toBeNull();
    const two = [{ key: 1, rect }, { key: 2, rect }];
    expect(pickTransfer(surface, two, 210, 170)).toBe(2);
  });

  it('平时先认车库的小标记，再认充电站，再认站点；选址时认候选位置，没有候选位置的目标时只认屋顶', () => {
    const stations = [{ id: 7, rect: { x: 330, y: 250, w: 140, h: 100 } }];
    const ground = [{ key: 3, x: 400, y: 300 }];
    const transfers = [{ key: 5, rect }];
    const targets = { stations, roofs: [], tickets: [], ground, transfers, transferSpots: [{ key: 2, rect }] };
    expect(hitTest(surface, targets, 210, 170, false)).toEqual({ kind: 'ground', station: 3 });
    expect(hitTest(surface, { ...targets, ground: [] }, 210, 170, false)).toEqual({ kind: 'transfer', station: 5 });
    expect(hitTest(surface, { ...targets, ground: [], transfers: [] }, 210, 170, false)).toEqual({ kind: 'station', id: 7 });
    // 选址时认候选位置，平时的平台不拦着
    expect(hitTest(surface, targets, 210, 170, true)).toEqual({ kind: 'transferSpot', spot: 2 });
    const roofs = [{ roof: 3, rect: { x: 330, y: 250, w: 140, h: 100 } }];
    expect(hitTest(surface, { ...targets, roofs, transferSpots: [] }, 210, 170, true)).toEqual({ kind: 'roof', roof: 3 });
    expect(hitTest(surface, { stations, roofs: [], tickets: [] }, 600, 600, true)).toBeNull();
  });

  it('画面取数里的平台矩形就是点选用的矩形，位置取自状态', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    const site = transferSites(state)[0]!;
    const r = transferRect(site);
    expect([r.x + r.w / 2, r.y + r.h / 2]).toEqual([MOUNTAIN_TRANSFER_SPOTS[0]!.x, MOUNTAIN_TRANSFER_SPOTS[0]!.y]);
  });
});

describe('部件：选址提示、候选位置价签、充电站小卡', () => {
  it('选址提示条：提示、取消、已建几座最多几座', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    const { parts, texts } = read(TransferBuildMode({ d: uiOf(state) }));
    expect(parts).toEqual(expect.arrayContaining(['transfer-build-mode', 'cancel-transfer-build', 'transfer-build-limit']));
    expect(texts).toContain(STR.hud.transfer.prompt);
    expect(texts).toContain(fmt(STR.hud.transfer.limit, { count: 1, limit: MOUNTAIN_TRANSFER.maxStations }));
    expect(read(TransferBuildMode({ d: { ...uiOf(state), transfer: null } })).parts).toEqual([]);
  });

  it('候选位置价签：每个空位置一张，文字写价格，没有就不画', () => {
    transferSpotTags.value = [];
    expect(read(TransferSpotTags()).parts).toEqual([]);
    transferSpotTags.value = [{ spot: 0, x: 100, y: 200, price: 90, dim: false }, { spot: 3, x: 300, y: 400, price: 90, dim: true }];
    const { parts, texts } = read(TransferSpotTags());
    expect(parts).toEqual(['transfer-spot-0', 'transfer-spot-3']);
    expect(texts.join('')).toBe('建充电站 ¥90建充电站 ¥90');
    transferSpotTags.value = [];
  });

  it('小卡：没选中、选址中、没有位置、选中的站不存在时都不画', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    const d = uiOf(state);
    selectedTransfer.value = null;
    transferAnchor.value = { x: 300, y: 300, w: 60, h: 36 };
    expect(TransferCardView({ d })).toBeNull();
    selectedTransfer.value = 0;
    transferAnchor.value = null;
    expect(TransferCardView({ d })).toBeNull();
    transferAnchor.value = { x: 300, y: 300, w: 60, h: 36 };
    selectedTransfer.value = 9;
    expect(TransferCardView({ d })).toBeNull();
    selectedTransfer.value = 0;
    buildMode.value = true;
    expect(TransferCardView({ d })).toBeNull();
    buildMode.value = false;
    expect(TransferCardView({ d })).not.toBeNull();
    selectedTransfer.value = null;
    transferAnchor.value = null;
  });

  it('小卡的内容：站号，一句说明，充电位，今日充电，当日建的退回；没有排队时不写排队，没有退回时没有退回一行', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    selectedTransfer.value = 0;
    transferAnchor.value = { x: 300, y: 300, w: 60, h: 36 };
    cardHeight.value = 300;
    upgradesOpen.value = false;
    const { parts, texts } = read(TransferCardView({ d: uiOf(state) }));
    expect(parts).toEqual(expect.arrayContaining(['transfer-card', 'transfer-card-close', 'transfer-card-desc', 'transfer-card-slots', 'transfer-card-visits', 'transfer-refund']));
    expect(parts).not.toContain('transfer-card-queue');
    expect(parts).not.toContain('transfer-refund-reason');
    expect(texts).toContain('一号充电站');
    expect(texts).toContain(STR.hud.transfer.desc);
    expect(texts).toContain(fmt(STR.hud.transfer.slots, { count: 0, limit: 2 }));
    expect(texts).toContain(fmt(STR.hud.transfer.visits, { count: 0 }));
    expect(texts).toContain(fmt(STR.hud.transfer.refund, { refund: MOUNTAIN_TRANSFER.price }));
    // 过了一天：没有退回一行
    state.step = DAY_STEPS + 5;
    expect(read(TransferCardView({ d: uiOf(state) })).parts).not.toContain('transfer-refund');
    selectedTransfer.value = null;
    transferAnchor.value = null;
  });

  it('有人排队，有人充电：写排队几架，充电位占 2/2，今日充电写次数', () => {
    const state = valley();
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyDrone', station: 0 });
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    const t = state.transfer!.stations[id]!;
    for (const k of [0, 1, 2]) {
      const d = state.drones[k]!;
      Object.assign(d, { x: t.x, y: t.y, returning: true, target: 0, route: [], transfer: id, state: k < 2 ? DroneState.Charge : DroneState.TransferQueue });
    }
    t.queue.push(2);
    t.visits = { day: 0, count: 3 };
    selectedTransfer.value = 0;
    transferAnchor.value = { x: 300, y: 300, w: 60, h: 36 };
    const { parts, texts } = read(TransferCardView({ d: uiOf(state) }));
    expect(parts).toContain('transfer-card-queue');
    expect(texts).toContain(fmt(STR.hud.transfer.slots, { count: 2, limit: 2 }));
    expect(texts).toContain(fmt(STR.hud.transfer.queue, { count: 1 }));
    expect(texts).toContain(fmt(STR.hud.transfer.visits, { count: 3 }));
    // 有无人机在用：退回一行变淡，下面写原因
    expect(parts).toContain('transfer-refund-reason');
    expect(texts).toContain(STR.reasons.transferBusy);
    selectedTransfer.value = null;
    transferAnchor.value = null;
  });

  it('小卡的按钮交给 actions：退回、关闭', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    selectedTransfer.value = 0;
    transferAnchor.value = { x: 300, y: 300, w: 60, h: 36 };
    const calls: string[] = [];
    const saved = { ...actions };
    actions.clickTransferRefund = (station) => calls.push(`refund:${station}`);
    actions.closeTransfer = () => calls.push('close');
    actions.clickTransferSpot = (spot) => calls.push(`spot:${spot}`);
    const find = (node: unknown, part: string): Record<string, unknown> | null => {
      if (Array.isArray(node)) {
        for (const item of node) {
          const hit = find(item, part);
          if (hit !== null) return hit;
        }
        return null;
      }
      if (node === null || typeof node !== 'object') return null;
      const { type, props } = node as { type?: unknown; props?: Record<string, unknown> };
      if (props?.['data-part'] === part || props?.part === part) return props ?? null;
      if (typeof type === 'function' && type.name !== 'Sheet') return find((type as (value: unknown) => unknown)(props), part);
      return find(props?.children, part);
    };
    const tree = TransferCardView({ d: uiOf(state) });
    (find(tree, 'transfer-refund')!.onClick as () => void)();
    (find(tree, 'transfer-card-close')!.onClose as () => void)();
    transferSpotTags.value = [{ spot: 2, x: 10, y: 10, price: 90, dim: false }];
    (find(TransferSpotTags(), 'transfer-spot-2')!.onClick as () => void)();
    expect(calls).toEqual(['refund:0', 'close', 'spot:2']);
    Object.assign(actions, saved);
    transferSpotTags.value = [];
    selectedTransfer.value = null;
    transferAnchor.value = null;
  });

  it('小卡开着时少掉几行顶边不动，内容多过可用高度时在卡里滚动，标题和关闭不滚走', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    selectedTransfer.value = 0;
    const at = { x: 300, y: 600, w: 60, h: 36 };
    transferAnchor.value = at;
    const view = windowViewFor(1280, 720);
    windowView.value = view;
    upgradesOpen.value = false;
    noteBox.value = null;
    cardHold.value = null;
    cardHeight.value = 540;
    type Element = { key: unknown; props: { style: Record<string, string>; onSize: (size: { w: number; h: number }) => void; children: { props: Record<string, unknown> }[] } };
    const draw = () => TransferCardView({ d: uiOf(state) }) as Element;
    const size = (h: number) => draw().props.onSize({ w: 270, h });
    const top = (height: number) => `${cardPlacement(at, view.width, view.height, view.scale, height).top}px`;
    size(360);
    size(300);
    expect(draw().props.style.top).toBe(top(360 + CARD_SPARE));
    expect(draw().key).toBe(0);
    const floor = cardPlacement(at, view.width, view.height, view.scale, 300).floor;
    expect(draw().props.style.maxHeight).toBe(`${(floor - 16) / view.scale}px`);
    const [title, scroll] = draw().props.children;
    expect([title!.props.class, scroll!.props.class]).toEqual(['panel-heading card-title', 'card-scroll']);
    expect(read(title).parts).toContain('transfer-card-close');
    expect(read(scroll).parts).toEqual(expect.arrayContaining(['transfer-card-slots', 'transfer-card-visits', 'transfer-refund']));
    cardHold.value = null;
    selectedTransfer.value = null;
    transferAnchor.value = null;
  });

  it('窗口缩放不影响小卡的内容：1280×720 和 1920×1080 都画得出来', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    selectedTransfer.value = 0;
    transferAnchor.value = { x: 300, y: 300, w: 60, h: 36 };
    for (const [w, h] of [[1280, 720], [1920, 1080]] as const) {
      expect(windowViewFor(w, h).scale).toBeGreaterThan(0.6);
      expect(TransferCardView({ d: uiOf(state) })).not.toBeNull();
    }
    selectedTransfer.value = null;
    transferAnchor.value = null;
  });
});

describe('文字：新加的玩家文字照命名规范和语言规范', () => {
  const T = STR.hud.transfer;
  const all = [
    T.prompt, T.limit, T.spotTag, T.title, T.desc, T.slots, T.queue, T.visits, T.refund, STR.hud.price.buildTransferStation,
    STR.tutorial.topics.transferStation.title, STR.tutorial.topics.transferStation.body, STR.tutorial.topics.transferStation.when,
    STR.reasons.transferSpotTaken, STR.reasons.transferStationLimit, STR.reasons.transferBusy, STR.reasons.transferNeeded,
  ];

  it('逐条是预期的文字', () => {
    expect(STR.hud.price.buildTransferStation).toBe('新建充电站 ¥{price}');
    expect(T.spotTag).toBe('建充电站 ¥{price}');
    expect(T.title).toBe('{station}号充电站');
    expect(T.prompt).toBe('选择谷地四角的一处空地建充电站。');
    expect(T.desc).toBe('为送远途订单的无人机充电');
    expect(T.slots).toBe('充电位 {count}/{limit}');
    expect(T.queue).toBe('{count} 架等待充电');
    expect(T.visits).toBe('今日充电 {count} 次');
    expect(T.refund).toBe('当日新建的充电站可退还 ¥{refund}。');
    expect(STR.reasons.transferSpotTaken).toBe('该位置已有充电站');
    expect(STR.reasons.transferStationLimit).toBe('充电站已达上限');
  });

  it('不用分号、破折号、「不是……而是」「而不是」「并非」「而非」，不用称呼「飞机」，不出现内部名称', () => {
    for (const text of all) {
      expect(text).not.toMatch(/[；—–]|不是.*而是|而不是|并非|而非|飞机/);
      expect(text).not.toMatch(/farTrip|transfer[A-Z]/);
    }
  });

  it('提示条、说明和退回的句子不用逗号连接两个分句', () => {
    for (const text of [T.prompt, T.desc, T.refund]) expect(text).not.toContain('，');
  });

  it('玩家看到的名称是「充电站」「充电位」「充电」，价签和小卡用同一个名称', () => {
    for (const text of [T.prompt, T.limit, T.spotTag, T.title, STR.hud.price.buildTransferStation, T.refund]) expect(text).toContain('充电站');
    expect(T.slots).toContain('充电位');
    expect(T.visits).toContain('充电');
    expect(T.desc).toContain('充电');
  });

  it('失败原因是短语，不加句号，四条各不相同，也不是通用提示', () => {
    const reasons = [STR.reasons.transferSpotTaken, STR.reasons.transferStationLimit, STR.reasons.transferBusy, STR.reasons.transferNeeded];
    expect(new Set(reasons).size).toBe(4);
    for (const text of reasons) {
      expect(text).not.toContain('。');
      expect(text).not.toBe(STR.reasons.generic);
    }
  });
});

describe('新手提示：谷地建充电站', () => {
  const TEXT = STR.tutorial.topics.transferStation;

  it('文字讲充电站的做法和用处：点新建充电站，远途订单送达后无人机在此充电再回站，两句', () => {
    expect(TEXT.body.split('。').filter((sentence) => sentence !== '')).toHaveLength(2);
    expect(TEXT.body.endsWith('。')).toBe(true);
    expect(TEXT.body).not.toMatch(/\d/);
    expect(TEXT.title.length).toBeLessThanOrEqual(8);
    expect(TEXT.title).toBe('在谷地建充电站');
    expect(TEXT.body).toContain('远途订单');
    expect(TEXT.body).toContain('「新建充电站」');
    expect(TEXT.body).toContain('充电');
    expect(TEXT.body).toContain('回站');
    expect(TEXT.when).toBe('谷地广场开通后');
  });

  it('便签上每一段到标点为止的字不超过 12 个，折行不会把句号落到下一行行首', () => {
    for (const part of TEXT.body.split(/(?<=[，。])/u)) expect([...part].length).toBeLessThanOrEqual(12);
    expect(tipWidth(TEXT.body)).toBeLessThanOrEqual(304);
    expect((tipWidth(TEXT.body) - 40) / 22).toBeGreaterThanOrEqual(Math.max(...TEXT.body.split(/(?<=[，。])/u).map((part) => [...part].length)));
  });

  it('山城的新手指南里有这一条，排在车库后面、货运无人机前面；谷地开通之前不列出，开通之后可以使用', () => {
    const state = valley();
    const progress = { enabled: true, completed: [] } as const;
    expect(createTutorialView(state, progress, null, []).topics.map(({ id }) => id)).not.toContain('transferStation');
    const ready = createTutorialView(state, progress, null, ['valleyGround', 'transferStation', 'cargoDrone']).topics;
    expect(ready).toContainEqual({ id: 'transferStation', status: 'ready' });
    const order = ready.map((topic) => topic.id);
    expect(order.indexOf('valleyGround')).toBeLessThan(order.indexOf('transferStation'));
    expect(order.indexOf('transferStation')).toBeLessThan(order.indexOf('cargoDrone'));
  });

  it('选址时便签讲这一条，贴在选址提示条旁边', () => {
    const state = valley();
    const done = completeTutorialTopic({ enabled: true, completed: [] }, 'mountain');
    const view = createTutorialView(state, done, 'transferStation', ['transferStation']);
    expect(view.coach).toEqual({ id: 'transferStation', text: TEXT.body });
    expect(tipTarget('transferStation')).toEqual({ kind: 'part', part: 'transfer-build-mode' });
  });

  it('建了充电站就标记为已了解', () => {
    const game = code('ui/game.ts');
    expect(game).toContain("case 'buildTransferStation': finishTutorial('transferStation'); break;");
    expect(game).toContain("case 'transferStation': if (!buildMode.peek() || buildKind.peek() !== 'buildTransferStation') focusedTopic = null; break;");
    expect(game).toContain("if (data.transfer !== null) available.push('transferStation');");
    expect(game).toContain("focusTutorial('transferStation');");
  });
});

/** 去掉注释的界面源码，核对页面和部件接的是哪几个函数。 */
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const code = (path: string): string => readFileSync(join(SRC, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('页面和部件的接线', () => {
  it('部件：价签行有「新建充电站」，经营模式里选址提示、候选位置价签和小卡都画，挑战里不画', () => {
    const components = code('ui/components.tsx');
    expect(components).toContain('part="tag-transfer"');
    expect(components).toContain('{challenge !== null || d.transfer === null ? null : (');
    expect(components).toContain("{career && buildMode.value && buildKind.value === 'buildTransferStation' ? <TransferBuildMode d={d} /> : null}");
    expect(components).toContain('{career ? <TransferSpotTags /> : null}');
    expect(components).toContain('{career ? <TransferCardView d={d} /> : null}');
  });

  it('游戏页面：点击和悬停都认平台和候选位置，选址时地图上没有候选屋顶，点平台选中，点候选位置建站', () => {
    const game = code('ui/game.ts');
    expect(game).toContain("} else if (hit.kind === 'transferSpot') {");
    expect(game).toContain('actions.clickTransferSpot(hit.spot);');
    expect(game).toContain("} else if (hit.kind === 'transfer') {");
    expect(game).toContain('selectTransfer(selectedTransfer.peek() === hit.station ? null : hit.station);');
    expect(game).toContain("if (kind === 'buildGroundStation' || kind === 'buildTransferStation') return [];");
  });

  it('游戏页面：车库、充电站和普通站点一次只选中一个，退掉的站的小卡收起，取消、镜头移动和界面数据更新时都重排价签和小卡的位置', () => {
    const game = code('ui/game.ts');
    expect(game.match(/selectedTransfer\.value = null;/g)!.length).toBeGreaterThanOrEqual(3);
    expect(game.match(/updateTransferSpotTags\(\);/g)!.length).toBeGreaterThanOrEqual(4);
    expect(game.match(/updateTransferAnchor\(\);/g)!.length).toBeGreaterThanOrEqual(5);
    expect(game).toContain('data.transfer?.stations.some((card) => card.id === transferId) !== true) selectedTransfer.value = null;');
    expect(game).toContain('else if (selectedTransfer.peek() !== null) actions.closeTransfer();');
  });

  it('游戏页面：点新建充电站价签时，站数到上限或谷地没开通就弹出原因，不进选址', () => {
    const game = code('ui/game.ts');
    expect(game).toContain("} else if (kind === 'buildTransferStation') {");
    expect(game).toContain("failureContext(game, { type: 'buildTransferStation', spot: transfer?.build.spots[0]?.spot ?? 0 }, code)");
  });

  it('点候选位置建站：命令成功后退出选址，选中新站，现在退不了时点退回只弹出原因', () => {
    const game = code('ui/game.ts');
    expect(game).toContain("const result = execute({ type: 'buildTransferStation', spot });");
    expect(game).toContain('selectTransfer(result.id);');
    expect(game).toContain('if (!execute(refund.command).ok) return;');
    expect(game).toContain('showToast(fmt(STR.system.refunded, { refund: refund.amount }));');
  });
});
