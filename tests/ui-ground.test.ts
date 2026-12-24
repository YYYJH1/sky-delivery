// 山城谷地环路上的车库在界面上的样子：新建车库的价签和选址，每座车库的小卡（买车、退车、退站、派单方式），
// 地图上点车库的小标记和选址时点路口，部件里的文字和 data-part。数据由核心的 quoteCommand 给出，这里核对排版和原因。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { MOUNTAIN_GROUND_RULES, MOUNTAIN_VALLEY_ROADS } from '../src/content/mountain_v1.ts';
import { STR, fmt, stationNumeral } from '../src/content/strings.ts';
import { DAY_STEPS, createState } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { makeBoard } from '../src/render/geometry.ts';
import { groundStationSpots } from '../src/render/ground.ts';
import { groundModeLabels, groundView } from '../src/ui/ground.ts';
import { GROUND_REACH, groundReach, hitTest, pickGround } from '../src/ui/map-hit.ts';
import { CARD_SPARE, cardPlacement } from '../src/ui/map-layout.ts';
import { actions, buildMode, cardHeight, cardHold, groundAnchor, groundNodeTags, noteBox, selectedGround, upgradesOpen, windowView, windowViewFor } from '../src/ui/state.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import { campaignOf, must, unlockAll, withMoney } from './campaign-helpers.ts';

const VALLEY = 1;
/** 全角空格，价签和小卡上几段文字之间的分隔。 */
const GAP = '　';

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
const PANELS_PATH = '../src/ui/ground-panels.tsx';
const { GroundBuildMode, GroundCardView, GroundNodeTags } = (await import(/* @vite-ignore */ PANELS_PATH)) as {
  GroundBuildMode: (props: { d: unknown }) => unknown;
  GroundCardView: (props: { d: unknown }) => unknown;
  GroundNodeTags: () => unknown;
};

describe('车库的界面数据：什么时候有', () => {
  it('原城和水乡没有玩家能建的车库，没有这份数据', () => {
    for (const city of ['original', 'waterTown'] as const) {
      const state = unlockAll(createState({ mode: 'campaign', seed: 2, city }));
      expect(groundView(state)).toBeNull();
      expect(computeUiData(state)?.ground).toBeNull();
    }
  });

  it('山城的谷地还没开通时没有，开通之后有', () => {
    const state = withMoney(unlockAll(createState({ mode: 'campaign', seed: 2, city: 'mountain' })));
    expect(groundView(state)).toBeNull();
    campaignOf(state).districts[VALLEY]!.open = true;
    expect(groundView(state)).not.toBeNull();
    expect(computeUiData(state)?.ground).toEqual(groundView(state));
  });

  it('沙盒模式和没有路网规则的状态没有', () => {
    expect(groundView(createState({ mode: 'sandbox', seed: 2 }))).toBeNull();
  });
});

describe('新建车库：价签和选址', () => {
  it('价格、站数上限和路口取自内容表：8 个路口都空着，站数 0 座，最多 2 座', () => {
    const view = groundView(valley())!;
    expect(view.build.tag).toMatchObject({ price: MOUNTAIN_GROUND_RULES.stationPrice, ok: true, dim: false, reason: null });
    expect(view.build).toMatchObject({ canEnter: true, count: 0, limit: MOUNTAIN_GROUND_RULES.maxStations });
    expect(view.build.nodes.map((n) => n.node)).toEqual([...MOUNTAIN_GROUND_RULES.stationNodes]);
    expect(view.build.nodes.every((n) => !n.taken)).toBe(true);
    // 路口的位置取自路网
    for (const option of view.build.nodes) {
      const spec = MOUNTAIN_VALLEY_ROADS.nodes[option.node]!;
      expect([option.x, option.y]).toEqual([spec.x, spec.y]);
    }
  });

  it('钱不够时价签变淡，原因是资金不足，仍然可以进入选址', () => {
    const view = groundView(valley(150))!;
    expect(view.build.tag).toMatchObject({ ok: false, dim: true, reason: 'notEnoughMoney' });
    expect(view.build.canEnter).toBe(true);
  });

  it('建了一座之后，那个路口不再列出，站数加一', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 3 });
    const view = groundView(state)!;
    expect(view.build.count).toBe(1);
    expect(view.build.canEnter).toBe(true);
    expect(view.build.nodes.map((n) => n.node)).not.toContain(3);
    expect(view.build.nodes).toHaveLength(MOUNTAIN_GROUND_RULES.stationNodes.length - 1);
  });

  it('站数到了上限时不能进入选址，价签的原因是车库已达上限', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 0 });
    must(state, { type: 'buildGroundStation', node: 4 });
    const view = groundView(state)!;
    expect(view.build).toMatchObject({ canEnter: false, count: 2 });
    expect(view.build.tag.reason).toBe('groundStationLimit');
    expect(view.stations).toHaveLength(2);
  });

  it('退回的站不算数，它的路口又能建站', () => {
    const state = valley();
    const id = must(state, { type: 'buildGroundStation', node: 2 });
    must(state, { type: 'refundGroundStation', station: id });
    const view = groundView(state)!;
    expect(view.build.count).toBe(0);
    expect(view.stations).toEqual([]);
    expect(view.build.nodes.map((n) => n.node)).toContain(2);
  });
});

describe('车库的小卡', () => {
  it('站号写成汉字，车位是已买的车数比每站的上限，当天建的站可以退', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 5 });
    const card = groundView(state)!.stations[0]!;
    expect(card).toMatchObject({ id: 0, number: 1, node: 5, vehicles: 0, slots: MOUNTAIN_GROUND_RULES.vehicleSlots });
    expect(card.title).toBe(fmt(STR.hud.ground.title, { station: stationNumeral(1) }));
    expect(card.title).toBe('一号车库');
    expect(card.refunds).toEqual([{
      what: 'station', command: { type: 'refundGroundStation', station: 0 }, amount: MOUNTAIN_GROUND_RULES.stationPrice,
      text: fmt(STR.hud.ground.refundStation, { refund: MOUNTAIN_GROUND_RULES.stationPrice }),
    }]);
    expect(card.refunds[0]!.text).toBe(`当日新建的车库可退还 ¥${MOUNTAIN_GROUND_RULES.stationPrice}。`);
  });

  it('买车一项：价格取自内容表，下面一行说车只在谷地行驶、不受限飞和电量影响、每趟最多几份', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 5 });
    const { buy } = groundView(state)!.stations[0]!;
    expect(buy.text).toBe(fmt(STR.hud.ground.buyVehicle, { price: MOUNTAIN_GROUND_RULES.vehiclePrice }));
    expect(buy).toMatchObject({ dim: false, reason: null });
    expect(buy.spec).toBe(fmt(STR.hud.ground.vehicleSpec, { capacity: MOUNTAIN_GROUND_RULES.vehicleCapacity }));
    expect(buy.spec).toBe(`只在谷地行驶${GAP}不受限飞和电量影响${GAP}每趟最多 ${MOUNTAIN_GROUND_RULES.vehicleCapacity} 份`);
  });

  it('钱不够时买车一项变淡，不写原因；车位放满之后写车位已达上限', () => {
    const state = valley(MOUNTAIN_GROUND_RULES.stationPrice + 10);
    must(state, { type: 'buildGroundStation', node: 5 });
    const poor = groundView(state)!.stations[0]!.buy;
    expect(poor).toMatchObject({ dim: true, reason: null });
    campaignOf(state).money = 1000;
    for (let i = 0; i < MOUNTAIN_GROUND_RULES.vehicleSlots; i++) must(state, { type: 'buyVehicle', station: 0 });
    const full = groundView(state)!.stations[0]!;
    expect(full.vehicles).toBe(MOUNTAIN_GROUND_RULES.vehicleSlots);
    expect(full.buy.reason).toBe(STR.reasons.vehicleSlotsFull);
  });

  it('有车时先列退车，站里还有车时不列退站；车退掉之后再列退站', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 5 });
    must(state, { type: 'buyVehicle', station: 0 });
    const withVehicle = groundView(state)!.stations[0]!;
    expect(withVehicle.refunds.map((r) => r.what)).toEqual(['vehicle']);
    expect(withVehicle.refunds[0]).toMatchObject({ amount: MOUNTAIN_GROUND_RULES.vehiclePrice, text: fmt(STR.hud.ground.refundVehicle, { refund: MOUNTAIN_GROUND_RULES.vehiclePrice }) });
    // 退款一句写成一个分句：当日{购买或新建}的{对象}可退还 ¥{退款}。
    expect(withVehicle.refunds[0]!.text).toBe(`当日购买的配送车可退还 ¥${MOUNTAIN_GROUND_RULES.vehiclePrice}。`);
    must(state, withVehicle.refunds[0]!.command);
    const after = groundView(state)!.stations[0]!;
    expect(after.vehicles).toBe(0);
    expect(after.refunds.map((r) => r.what)).toEqual(['station']);
  });

  it('退车退的是最近买的那一辆', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 5 });
    const first = must(state, { type: 'buyVehicle', station: 0 });
    const second = must(state, { type: 'buyVehicle', station: 0 });
    expect(groundView(state)!.stations[0]!.refunds[0]!.command).toEqual({ type: 'refundVehicle', vehicle: second });
    must(state, { type: 'refundVehicle', vehicle: second });
    expect(groundView(state)!.stations[0]!.refunds[0]!.command).toEqual({ type: 'refundVehicle', vehicle: first });
  });

  it('只有当天买的能退：过了一天，退车和退站都不再列出', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 5 });
    must(state, { type: 'buyVehicle', station: 0 });
    state.step += DAY_STEPS;
    expect(groundView(state)!.stations[0]!.refunds).toEqual([]);
  });

  it('退回的站不出小卡，别的站的小卡编号不变', () => {
    const state = valley();
    const first = must(state, { type: 'buildGroundStation', node: 0 });
    must(state, { type: 'buildGroundStation', node: 4 });
    must(state, { type: 'refundGroundStation', station: first });
    const cards = groundView(state)!.stations;
    expect(cards.map((c) => c.id)).toEqual([1]);
    expect(cards[0]!.title).toBe('二号车库');
  });
});

describe('派单方式', () => {
  it('两个选项，山城里名称取自谷地夜市的词表（限飞区是夜市），当前值跟着状态', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 5 });
    const view = groundView(state)!;
    expect(view.modes.map((m) => m.mode)).toEqual(['eta', 'reserveDuringRestriction']);
    expect(view.modes.map((m) => m.label)).toEqual([STR.challenge.valleyNight.modes.eta, STR.challenge.valleyNight.modes.reserveDuringRestriction]);
    expect(view.modes.map((m) => m.label)).toEqual(['按预计送达派单', '限飞时只接夜市内订单']);
    expect(view.mode).toBe('eta');
    must(state, { type: 'setGroundDispatchMode', mode: 'reserveDuringRestriction' });
    expect(groundView(state)!.mode).toBe('reserveDuringRestriction');
  });

  it('名称按城市取：山城写夜市内订单，别的城市写广场内订单，和各自限飞区的名称一致', () => {
    expect(groundModeLabels('mountain')).toBe(STR.challenge.valleyNight.modes);
    expect(groundModeLabels('original')).toBe(STR.challenge.plazaGround.modes);
    expect(groundModeLabels('waterTown')).toBe(STR.challenge.plazaGround.modes);
    expect(groundModeLabels(undefined)).toBe(STR.challenge.plazaGround.modes);
    expect(groundModeLabels('mountain').reserveDuringRestriction).toBe('限飞时只接夜市内订单');
    expect(groundModeLabels('original').reserveDuringRestriction).toBe('限飞时只接广场内订单');
    // 两个选项里「按预计送达派单」在两座城里是同一句
    expect(groundModeLabels('mountain').eta).toBe(groundModeLabels('original').eta);
  });

  it('山城里不写「广场」：广场地面配送那一关用自己的词表，不受这里影响', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 5 });
    for (const { label } of groundView(state)!.modes) expect(label).not.toContain('广场');
    expect(STR.challenge.plazaGround.modes.reserveDuringRestriction).toBe('限飞时只接广场内订单');
  });
});

describe('地图上点车库和路口', () => {
  const board = makeBoard(1000, 800, { x: 500, y: 400 }, 0);
  const surface = { board, camera: { scale: 0.5, x: 10, y: 20 } };
  // 世界里的 (400, 300) 在窗口里是 (210, 170)
  const ground = [{ key: 3, x: 400, y: 300 }];

  it('点在小标记上点中，离得远点不中，几个挨得近时取最近的', () => {
    expect(pickGround(surface, ground, 210, 170)).toBe(3);
    expect(pickGround(surface, ground, 210 + GROUND_REACH - 1, 170)).toBe(3);
    expect(pickGround(surface, ground, 210 + GROUND_REACH + 1, 170)).toBeNull();
    expect(pickGround(surface, [], 210, 170)).toBeNull();
    const two = [{ key: 1, x: 400, y: 300 }, { key: 2, x: 410, y: 300 }];
    expect(pickGround(surface, two, 211, 170)).toBe(1);
    expect(pickGround(surface, two, 214, 170)).toBe(2);
  });

  it('点中的距离不小于最小值：镜头缩得很小时取最小值，镜头放大、小标记在窗口里画得大时跟着放大', () => {
    expect(groundReach({ scale: 0.3, x: 0, y: 0 })).toBe(GROUND_REACH);
    // 缩放 1.5 时记号不放大，小标记 18 个画板单位见方，半边 9 个单位，再多留 4 个窗口像素
    expect(groundReach({ scale: 1.5, x: 0, y: 0 })).toBeCloseTo(9 * 1.5 + 4, 9);
    expect(groundReach({ scale: 1.5, x: 0, y: 0 })).toBeGreaterThan(GROUND_REACH);
  });

  it('站点屋顶和车库的小标记重叠时先认车库，没有车库的目标时仍认站点', () => {
    const stations = [{ id: 7, rect: { x: 330, y: 250, w: 140, h: 100 } }];
    const targets = { stations, roofs: [], tickets: [], ground };
    expect(hitTest(surface, targets, 210, 170, false)).toEqual({ kind: 'ground', station: 3 });
    expect(hitTest(surface, targets, 190, 150, false)).toEqual({ kind: 'station', id: 7 });
    expect(hitTest(surface, { stations, roofs: [], tickets: [] }, 210, 170, false)).toEqual({ kind: 'station', id: 7 });
  });

  it('选路口的状态认路口，路口不在鼠标下面时认候选屋顶，没有路口的目标时只认屋顶', () => {
    const roofs = [{ roof: 3, rect: { x: 330, y: 250, w: 140, h: 100 } }];
    const targets = { stations: [], roofs, tickets: [], ground, groundNodes: [{ key: 5, x: 400, y: 300 }] };
    expect(hitTest(surface, targets, 210, 170, true)).toEqual({ kind: 'groundNode', node: 5 });
    expect(hitTest(surface, targets, 190, 150, true)).toEqual({ kind: 'roof', roof: 3 });
    expect(hitTest(surface, { ...targets, groundNodes: [] }, 210, 170, true)).toEqual({ kind: 'roof', roof: 3 });
    // 选路口时车库的小标记不拦着路口
    expect(hitTest(surface, targets, 600, 600, true)).toBeNull();
  });

  it('画面取数：车库的小标记按编号给出位置，已退回的不给，节点上的位置取路边', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 0 });
    const second = must(state, { type: 'buildGroundStation', node: 4 });
    expect(groundStationSpots(state).map((s) => [s.station, s.node])).toEqual([[0, 0], [1, 4]]);
    must(state, { type: 'refundGroundStation', station: 0 });
    const spots = groundStationSpots(state);
    expect(spots.map((s) => s.station)).toEqual([second]);
    const node = state.ground!.network.nodes[4]!;
    expect(Math.hypot(spots[0]!.x - node.x, spots[0]!.y - node.y)).toBeLessThan(40);
  });
});

describe('部件：选址提示、路口价签、车库小卡', () => {
  function uiOf(state: SimState) {
    const d = computeUiData(state);
    if (d === null) throw new Error('no ui data');
    return d;
  }

  it('选址提示条：提示、取消、已建几座最多几座', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 0 });
    const { parts, texts } = read(GroundBuildMode({ d: uiOf(state) }));
    expect(parts).toEqual(expect.arrayContaining(['ground-build-mode', 'cancel-ground-build', 'ground-build-limit']));
    expect(texts).toContain(STR.hud.ground.prompt);
    expect(STR.hud.ground.prompt).toBe('选择环路上的一个路口建车库。');
    expect(texts).toContain(fmt(STR.hud.ground.limit, { count: 1, limit: MOUNTAIN_GROUND_RULES.maxStations }));
    expect(read(GroundBuildMode({ d: { ...uiOf(state), ground: null } })).parts).toEqual([]);
  });

  it('路口价签：每个空路口一张，文字写价格，没有就不画', () => {
    groundNodeTags.value = [];
    expect(read(GroundNodeTags()).parts).toEqual([]);
    groundNodeTags.value = [{ node: 2, x: 100, y: 200, price: 200, dim: false }, { node: 5, x: 300, y: 400, price: 200, dim: true }];
    const { parts, texts } = read(GroundNodeTags());
    expect(parts).toEqual(['ground-node-2', 'ground-node-5']);
    expect(texts.join('')).toBe('建车库 ¥200建车库 ¥200');
    groundNodeTags.value = [];
  });

  it('小卡：没选中、选址中、没有位置、选中的站不存在时都不画', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 5 });
    const d = uiOf(state);
    selectedGround.value = null;
    groundAnchor.value = { x: 300, y: 300, w: 22, h: 22 };
    expect(GroundCardView({ d })).toBeNull();
    selectedGround.value = 0;
    groundAnchor.value = null;
    expect(GroundCardView({ d })).toBeNull();
    groundAnchor.value = { x: 300, y: 300, w: 22, h: 22 };
    selectedGround.value = 9;
    expect(GroundCardView({ d })).toBeNull();
    selectedGround.value = 0;
    buildMode.value = true;
    expect(GroundCardView({ d })).toBeNull();
    buildMode.value = false;
    expect(GroundCardView({ d })).not.toBeNull();
    selectedGround.value = null;
    groundAnchor.value = null;
  });

  it('小卡的内容：站号，车位，退还，派单方式两项，买车一项和它的说明', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 5 });
    must(state, { type: 'buyVehicle', station: 0 });
    selectedGround.value = 0;
    groundAnchor.value = { x: 300, y: 300, w: 22, h: 22 };
    cardHeight.value = 300;
    upgradesOpen.value = false;
    const { parts, texts } = read(GroundCardView({ d: uiOf(state) }));
    expect(parts).toEqual(expect.arrayContaining([
      'ground-card', 'ground-card-close', 'ground-card-slots', 'ground-refund-vehicle', 'ground-card-mode', 'ground-mode-eta',
      'ground-mode-reserveDuringRestriction', 'ground-card-buy', 'ground-buy-vehicle', 'ground-buy-spec',
    ]));
    expect(parts).not.toContain('ground-refund-station');
    expect(texts).toContain('一号车库');
    expect(texts).toContain(fmt(STR.hud.ground.slots, { count: 1, limit: MOUNTAIN_GROUND_RULES.vehicleSlots }));
    expect(texts).toContain(STR.hud.ground.mode);
    expect(texts).toContain(STR.challenge.valleyNight.modes.eta);
    expect(texts).toContain(STR.challenge.valleyNight.modes.reserveDuringRestriction);
    expect(texts).not.toContain(STR.challenge.plazaGround.modes.reserveDuringRestriction);
    expect(texts).toContain(STR.hud.ground.buyTitle);
    selectedGround.value = null;
    groundAnchor.value = null;
  });

  it('小卡的按钮交给 actions：买车、退车、切换派单方式、关闭', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 5 });
    must(state, { type: 'buyVehicle', station: 0 });
    selectedGround.value = 0;
    groundAnchor.value = { x: 300, y: 300, w: 22, h: 22 };
    const calls: string[] = [];
    const saved = { ...actions };
    actions.clickGroundVehicle = (station) => calls.push(`buy:${station}`);
    actions.clickGroundRefund = (station, what) => calls.push(`refund:${station}:${what}`);
    actions.setGroundMode = (mode) => calls.push(`mode:${mode}`);
    actions.closeGround = () => calls.push('close');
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
    const tree = GroundCardView({ d: uiOf(state) });
    (find(tree, 'ground-buy-vehicle')!.onClick as () => void)();
    (find(tree, 'ground-refund-vehicle')!.onClick as () => void)();
    (find(tree, 'ground-mode-reserveDuringRestriction')!.onClick as () => void)();
    (find(tree, 'ground-card-close')!.onClose as () => void)();
    expect(calls).toEqual(['buy:0', 'refund:0:vehicle', 'mode:reserveDuringRestriction', 'close']);
    expect(find(tree, 'ground-mode-eta')!['aria-pressed']).toBe(true);
    expect(find(tree, 'ground-mode-reserveDuringRestriction')!['aria-pressed']).toBe(false);
    Object.assign(actions, saved);
    selectedGround.value = null;
    groundAnchor.value = null;
  });

  it('小卡开着时少掉几行顶边不动，内容多过可用高度时在卡里滚动，标题和关闭不滚走', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 5 });
    must(state, { type: 'buildGroundStation', node: 0 });
    selectedGround.value = 0;
    const at = { x: 300, y: 600, w: 22, h: 22 };
    groundAnchor.value = at;
    const view = windowViewFor(1280, 720);
    windowView.value = view;
    upgradesOpen.value = false;
    noteBox.value = null;
    cardHold.value = null;
    cardHeight.value = 540;
    type Element = { key: unknown; props: { style: Record<string, string>; onSize: (size: { w: number; h: number }) => void; children: { props: Record<string, unknown> }[] } };
    const draw = () => GroundCardView({ d: uiOf(state) }) as Element;
    const size = (h: number) => draw().props.onSize({ w: 270, h });
    const top = (height: number) => `${cardPlacement(at, view.width, view.height, view.scale, height).top}px`;
    size(400);
    expect(draw().props.style.top).toBe(top(400 + CARD_SPARE));
    for (const h of [360, 420, 400 + CARD_SPARE]) {
      size(h);
      expect(draw().props.style.top, `${h}`).toBe(top(400 + CARD_SPARE));
    }
    size(600);
    expect(draw().props.style.top).toBe(top(600));
    // 换一座车库：纸按车库编号换新，高度重新算
    expect(draw().key).toBe(0);
    selectedGround.value = 1;
    expect(draw().key).toBe(1);
    size(300);
    expect(draw().props.style.top).toBe(top(300 + CARD_SPARE));
    // 最大高度按下沿算，超出的部分在滚动区里，标题行在滚动区外面
    const floor = cardPlacement(at, view.width, view.height, view.scale, 300).floor;
    expect(draw().props.style.maxHeight).toBe(`${(floor - 16) / view.scale}px`);
    const [title, scroll] = draw().props.children;
    expect([title!.props.class, scroll!.props.class]).toEqual(['panel-heading card-title', 'card-scroll']);
    expect(read(title).parts).toContain('ground-card-close');
    expect(read(scroll).parts).toEqual(expect.arrayContaining(['ground-card-slots', 'ground-card-mode', 'ground-buy-vehicle']));
    cardHold.value = null;
    selectedGround.value = null;
    groundAnchor.value = null;
  });

  it('窗口缩放不影响小卡的内容：1280×720 和 1920×1080 都画得出来', () => {
    const state = valley();
    must(state, { type: 'buildGroundStation', node: 5 });
    selectedGround.value = 0;
    groundAnchor.value = { x: 300, y: 300, w: 22, h: 22 };
    for (const [w, h] of [[1280, 720], [1920, 1080]] as const) {
      expect(windowViewFor(w, h).scale).toBeGreaterThan(0.6);
      expect(GroundCardView({ d: uiOf(state) })).not.toBeNull();
    }
    selectedGround.value = null;
    groundAnchor.value = null;
  });
});

/** 去掉注释的界面源码，核对页面和部件接的是哪几个函数。 */
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const code = (path: string): string => readFileSync(join(SRC, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('页面和部件的接线', () => {
  it('游戏页面：点击和悬停都带上点中车库的距离，每帧把选中的车库交给渲染器，车库和路口的目标每帧换新', () => {
    const game = code('ui/game.ts');
    expect(game.match(/ticketReach\(surface\.camera\), groundReach\(surface\.camera\)\)/g)).toHaveLength(2);
    expect(game).toContain('selectedGround: selectedGround.peek(),');
    expect(game).toContain("ground: challenge === null ? groundStationSpots(game).map(({ station, x, y }) => ({ key: station, x, y })) : [],");
    expect(game).toContain('groundNodes: groundNodes.map(({ node, x, y }) => ({ key: node, x, y })),');
  });

  it('游戏页面：取消选址、镜头移动、界面数据更新时都重排路口价签，选车库的路口时地图上没有候选屋顶', () => {
    const game = code('ui/game.ts');
    expect(game.match(/updateGroundNodeTags\(\);/g)!.length).toBeGreaterThanOrEqual(4);
    expect(game).toContain("if (kind === 'buildGroundStation' || kind === 'buildTransferStation') return [];");
    expect(game).toContain("if (type === 'buildGroundStation' || type === 'buildTransferStation') return;");
  });

  it('游戏页面：建站和买货运无人机时标记新手提示已了解，限飞区的轮廓每帧按挑战或每天定时的限飞算', () => {
    const game = code('ui/game.ts');
    expect(game).toContain("case 'buildGroundStation': finishTutorial('valleyGround'); break;");
    expect(game).toContain("case 'buyCargoDrone': finishTutorial('cargoDrone'); break;");
    expect(game).toContain('airspaceOnMap(daily, game.step)');
    expect(game.match(/\n\s*updateAirspaceMap\(\);/g)).toHaveLength(1);
    expect(game).not.toContain('if (challenge !== null) updateAirspaceMap();');
  });

  it('部件：价签行有「新建车库」，经营模式里选址提示、路口价签和车库小卡都画，挑战里不画', () => {
    const components = code('ui/components.tsx');
    expect(components).toContain('part="tag-ground"');
    expect(components).toContain("{career && buildMode.value && buildKind.value === 'buildGroundStation' ? <GroundBuildMode d={d} /> : null}");
    expect(components).toContain('{career ? <GroundNodeTags /> : null}');
    expect(components).toContain('{career ? <GroundCardView d={d} /> : null}');
  });

  it('渲染器：选中的车库先放外面的一圈，再放小标记，圈在标记下面', () => {
    const renderer = code('render/map-renderer.ts');
    const ring = renderer.indexOf("this.atlas.get('groundSelect')");
    expect(ring).toBeGreaterThan(0);
    expect(ring).toBeLessThan(renderer.indexOf("for (const [name, marks] of [['groundStation', stations]"));
  });
});
