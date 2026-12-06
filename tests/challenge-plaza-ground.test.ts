// 广场地面配送：关卡定义、开班布局、路网、订单表、开班前的选择、两种派单方式在这一关的结果、全部做法的结果、车在路上时存档读档。
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CHALLENGES, PLAZA_GROUND_CHALLENGE, PLAZA_RELAY_CHALLENGE, challengeDeliveryHotspots, createPlazaGroundChallenge,
} from '../src/app/challenge.ts';
import type { PlazaGroundChallenge } from '../src/app/challenge.ts';
import { PLAZA_GROUND_TRAFFIC } from '../src/app/challenge-traffic.ts';
import {
  PLAZA_GROUND_DROP, PLAZA_GROUND_DROP_NODE, PLAZA_GROUND_LAYOUT, PLAZA_GROUND_NETWORK, PLAZA_GROUND_OFFICE_STATION, PLAZA_GROUND_SHOPS,
  PLAZA_GROUND_STATION_NODE,
} from '../src/app/plaza-ground.ts';
import type { PlazaGroundPlan } from '../src/app/plaza-ground.ts';
import {
  GROUND_CAPACITY, GROUND_STEP_DIST, OrderStatus, PROMISE_STEPS, STEP_PHASES, VehicleState, addOrder, dronePrice, edgeLength, fleetOf, hashState, mapForCity,
  nodeOfBuilding, nodeOfShop, orderReason, touchesRestrictedArea,
} from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { HELIPAD_NEAR, generateMapCity } from '../src/render/map-spec.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { mapLayoutFor } from '../src/ui/map-state.ts';
import { WALL } from './save-helpers.ts';

const START = PLAZA_GROUND_LAYOUT.startStep;
const { airspace } = PLAZA_GROUND_CHALLENGE;
const INSIDE = 'plaza-ground-inside';
const OTHER = 'plaza-ground-other';

/** 创建一场：选好做法，不开班。 */
function prepare(plan: Partial<PlazaGroundPlan> = {}): PlazaGroundChallenge {
  const challenge = createPlazaGroundChallenge();
  expect(challenge.plazaGround.setPlan(plan)).toBe(true);
  return challenge;
}

function play(plan: Partial<PlazaGroundPlan> = {}, vehicle = true): PlazaGroundChallenge {
  const challenge = prepare(plan);
  // 不用车的对照：车停在站里，一张单也不接。
  if (!vehicle) challenge.state.ground!.vehicles.splice(0);
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  return challenge;
}

function advanceTo(challenge: PlazaGroundChallenge, target: number): void {
  while (challenge.state.step < target) challenge.step();
  expect(challenge.state.step).toBe(target);
}

/** 订单分组：限飞期间下单、取餐点或送达点在限飞区里是广场内订单。 */
const isInside = (state: SimState, order: SimState['orders'][number]): boolean =>
  order.tOrder >= airspace.start && order.tOrder < airspace.end && touchesRestrictedArea(state, order);

describe('广场地面配送的关卡定义', () => {
  it('不进调度挑战的顺序，前置关是广场接驳，限飞区和时段沿用广场接驳', () => {
    expect(CHALLENGES.map(({ id }) => id)).toEqual(['double-peak', 'water-market', 'rain-shift', 'meal-rush', 'plaza-relay', 'east-trains']);
    expect(PLAZA_GROUND_CHALLENGE).toMatchObject({
      id: 'plaza-ground', version: 1, city: 'original', prerequisite: 'plaza-relay', startStep: 1550, previewStep: 1550, stretchTarget: 90,
      stationRoofs: [9], focusDistricts: [1], budget: dronePrice(5),
    });
    expect(CHALLENGES.map(({ id }) => id)).toContain(PLAZA_GROUND_CHALLENGE.prerequisite);
    expect(PLAZA_GROUND_CHALLENGE.airspace).toBe(PLAZA_RELAY_CHALLENGE.airspace);
    expect(airspace).toEqual({ x0: 1880, y0: 390, x1: 2160, y1: 600, start: 1750, end: 2050 });
  });

  it('两个目标：限飞期间下单、送往广场内的订单至少 70%，其余订单至少 75%，进阶两项都 90%', () => {
    const [inside, other] = PLAZA_GROUND_CHALLENGE.goals;
    expect([inside.key, inside.group, inside.target, inside.orderSpan]).toEqual([INSIDE, 'inside', 70, { start: 1750, end: 2050 }]);
    expect([other.key, other.group, other.target]).toEqual([OTHER, 'other', 75]);
    expect(other.orderSpan.start).toBe(START);
    // 广场内订单在限飞解除之后再过一个承诺时段判定，其余订单在最后一单的承诺时间之后判定，整班在这一步结束。
    expect(inside.scoreStep).toBe(airspace.end + PROMISE_STEPS);
    expect(other.orderSpan.end).toBe(START + PLAZA_GROUND_TRAFFIC[PLAZA_GROUND_TRAFFIC.length - 1]![0] + 1);
    expect(other.scoreStep).toBe(other.orderSpan.end + PROMISE_STEPS);
    expect(PLAZA_GROUND_CHALLENGE.endStep).toBe(other.scoreStep);
    expect(inside.scoreStep).toBeLessThan(other.scoreStep);
  });

  it('14:40 开班，限飞 15:20 到 16:20，1× 下一班不超过 3 分钟', () => {
    const { startStep, endStep } = PLAZA_GROUND_CHALLENGE;
    expect([startStep, airspace.start, airspace.end]).toEqual([1550, 1750, 2050]);
    // 1 步 0.1 秒，5 步是游戏里的 1 分钟：1550 是 14:40，1750 是 15:20，2050 是 16:20。
    expect((airspace.start - startStep) / 5).toBe(40);
    expect((airspace.end - airspace.start) / 5).toBe(60);
    expect(endStep - startStep).toBeGreaterThan(airspace.end - startStep);
    expect((endStep - startStep) / 10).toBeLessThanOrEqual(3 * 60);
  });
});

describe('开班布局', () => {
  it('原城写字楼区只有写字楼站：开局自带的老街站点退回，一座站 5 个停机位 4 架飞机，预算刚好补第 5 架', () => {
    const challenge = createPlazaGroundChallenge();
    const { state, definition } = challenge;
    const campaign = state.campaign!;
    expect(campaign.stations.map(({ roof }) => roof)).toEqual([0, 9]);
    expect(state.stations.map((station) => [station.removed, station.bays, fleetOf(state, station.id)])).toEqual([[true, 0, 0], [false, 5, 4]]);
    expect(PLAZA_GROUND_OFFICE_STATION).toBe(1);
    expect(campaign.roofStation[0]).toBe(-1);
    expect(state.config.flightRestriction).toBe(definition.airspace);
    expect(campaign.districts.map(({ open, star }) => [open, star])).toEqual([[true, 4], [true, 4], [false, 4]]);
    expect([state.step, state.orders.length, campaign.money, campaign.spent]).toEqual([START, 0, definition.budget, 0]);
    expect(definition.budget).toBe(dronePrice(5));
    expect(definition.budget).toBe(127);
    expect(campaign.tips).toEqual([]);
    expect(campaign.districtActivity).toBeUndefined();
  });

  it('无人机这边的策略固定：先到先送，合单卡是顺路合并（不是单独配送），无人机一次只送一份，只有车一趟装两份', () => {
    const { state } = createPlazaGroundChallenge();
    expect(state.rules).toEqual({ select: 'fifo', zone: 'global', pool: 'any' });
    expect(state.campaign!.ruleSets).toBeNull();
    expect(state.capacity).toBe(1);
    expect(state.ground!.vehicles).toHaveLength(1);
    expect(state.ground!.vehicles[0]).toMatchObject({ home: 0, capacity: GROUND_CAPACITY, state: VehicleState.Idle, at: PLAZA_GROUND_STATION_NODE, route: [] });
    expect(GROUND_CAPACITY).toBe(2);
    expect(state.ground!.mode).toBe('eta');
  });

  it('广场内的收货点：楼 24 挪进限飞区里，别的楼和所有的店都不动', () => {
    const { state } = createPlazaGroundChallenge();
    const map = mapForCity('original');
    const { building, x, y } = PLAZA_GROUND_DROP;
    expect(state.world.buildings[building]).toMatchObject({ x, y, district: 1 });
    expect(x >= airspace.x0 && x <= airspace.x1 && y >= airspace.y0 && y <= airspace.y1).toBe(true);
    // 原地图上楼 24 在限飞区外，写字楼区一栋楼也没有在限飞区里
    const original = map.buildings[building]!;
    expect(original.y).toBeGreaterThan(airspace.y1);
    expect(map.buildings.filter((b) => b.x >= airspace.x0 && b.x <= airspace.x1 && b.y >= airspace.y0 && b.y <= airspace.y1)).toEqual([]);
    state.world.buildings.forEach((b, i) => {
      if (i !== building) expect([b.x, b.y]).toEqual([map.buildings[i]!.x, map.buildings[i]!.y]);
    });
    state.world.merchants.forEach((shop, i) => expect([shop.x, shop.y]).toEqual([map.shops[i]!.x, map.shops[i]!.y]));
    expect(map.shops.filter((s) => s.x >= airspace.x0 && s.x <= airspace.x1 && s.y >= airspace.y0 && s.y <= airspace.y1)).toEqual([]);
    expect(PLAZA_GROUND_NETWORK.nodes[PLAZA_GROUND_DROP_NODE]!.buildings).toEqual([building]);
  });
});

describe('地面路网', () => {
  const nodes = PLAZA_GROUND_NETWORK.nodes;
  const edges = PLAZA_GROUND_NETWORK.edges;

  it('一条环路：九个节点首尾相连，每个节点两条路，路段都只有车能走，环路长 1420.4', () => {
    expect(nodes).toHaveLength(9);
    expect(edges).toHaveLength(9);
    const degree = nodes.map((_, i) => edges.filter((edge) => edge.a === i || edge.b === i).length);
    expect(degree).toEqual(Array(9).fill(2));
    expect(edges.every((edge) => edge.modes.length === 1 && edge.modes[0] === 'vehicle')).toBe(true);
    const length = edges.reduce((sum, edge) => sum + edgeLength(PLAZA_GROUND_NETWORK, edge.a, edge.b), 0);
    expect(length).toBeCloseTo(1420.4, 1);
    // 车走完一圈要 259 步
    expect(Math.ceil(length / GROUND_STEP_DIST)).toBe(259);
    // 每个节点都走得到：沿着环路从一个节点一路走回来
    let at = 0;
    const visited = [at];
    for (let i = 0; i < nodes.length; i++) {
      const next = edges.find((edge) => (edge.a === at || edge.b === at) && !visited.includes(edge.a === at ? edge.b : edge.a));
      if (next === undefined) break;
      at = next.a === at ? next.b : next.a;
      visited.push(at);
    }
    expect([...visited].sort((a, b) => a - b)).toEqual(nodes.map((_, i) => i));
  });

  it('地面站在东北角，广场南侧的街边；广场内收货点在限飞区里的楼下，节点在限飞区外 0.7', () => {
    const station = nodes[PLAZA_GROUND_STATION_NODE]!;
    expect([station.x, station.y]).toEqual([2183.3, 537.2]);
    // 地面站在广场的南侧：广场（限飞区里的写字楼广场）的下沿是这条北边横街
    expect(station.y).toBeGreaterThan(484);
    const drop = nodes[PLAZA_GROUND_DROP_NODE]!;
    expect([drop.x, drop.y]).toEqual([2160.7, 537.2]);
    expect(Math.hypot(drop.x - PLAZA_GROUND_DROP.x, drop.y - PLAZA_GROUND_DROP.y)).toBeLessThan(30);
    expect(createPlazaGroundChallenge().state.ground!.stations).toEqual([{ node: PLAZA_GROUND_STATION_NODE }]);
  });

  it('订单用到的每家店和每栋楼都挨着环路上的一个节点，离节点不超过 145', () => {
    const map = mapForCity('original');
    const shops = new Set(PLAZA_GROUND_TRAFFIC.map(([, shop]) => shop));
    const buildings = new Set(PLAZA_GROUND_TRAFFIC.map(([, , building]) => building));
    for (const shop of shops) {
      const node = nodeOfShop(PLAZA_GROUND_NETWORK, shop);
      expect(node, `shop ${shop}`).toBeGreaterThanOrEqual(0);
      const at = nodes[node]!;
      expect(Math.hypot(at.x - map.shops[shop]!.x, at.y - map.shops[shop]!.y)).toBeLessThan(145);
    }
    for (const building of buildings) {
      const node = nodeOfBuilding(PLAZA_GROUND_NETWORK, building);
      expect(node, `building ${building}`).toBeGreaterThanOrEqual(0);
      const at = nodes[node]!;
      const home = building === PLAZA_GROUND_DROP.building ? PLAZA_GROUND_DROP : map.buildings[building]!;
      expect(Math.hypot(at.x - home.x, at.y - home.y)).toBeLessThan(145);
    }
    expect(nodes.flatMap((node) => node.shops).sort((a, b) => a - b)).toEqual([PLAZA_GROUND_SHOPS.west, PLAZA_GROUND_SHOPS.east].sort((a, b) => a - b));
  });

  it('环路的每一段都落在地图生成的街道中线上，节点取自街道的交叉口和沿街的位置', () => {
    const map = mapForCity('original');
    const city = generateMapCity(map, mapLayoutFor(map).region, HELIPAD_NEAR);
    for (const edge of edges) {
      const from = nodes[edge.a]!;
      const to = nodes[edge.b]!;
      const horizontal = Math.abs(from.y - to.y) < 0.5;
      const vertical = Math.abs(from.x - to.x) < 0.5;
      expect(horizontal !== vertical, `edge ${edge.a}-${edge.b} is axis-aligned`).toBe(true);
      const lo = horizontal ? Math.min(from.x, to.x) : Math.min(from.y, to.y);
      const hi = horizontal ? Math.max(from.x, to.x) : Math.max(from.y, to.y);
      const centre = horizontal ? from.y : from.x;
      // 街在两端的路口处缩进半个街宽，路口的节点落在相交那条街的中线上，所以街的范围放宽 15
      const along = city.streets.filter((street) => street.orient === (horizontal ? 'h' : 'v') && Math.abs(street.c - centre) <= 0.1 && street.a - 15 <= lo && hi <= street.b + 15);
      expect(along.length, `edge ${edge.a}-${edge.b} follows a street`).toBeGreaterThan(0);
    }
  });
});

describe('订单表', () => {
  const traffic = PLAZA_GROUND_TRAFFIC;

  it('固定订单：下单步从小到大，每张都是单份，每家店都在营业，每栋楼都在写字楼区', () => {
    const { state } = createPlazaGroundChallenge();
    const map = mapForCity('original');
    const ticks = traffic.map(([tick]) => tick);
    expect(ticks).toEqual([...ticks].sort((a, b) => a - b));
    expect(ticks[0]).toBeGreaterThanOrEqual(0);
    expect(traffic.every(([, , , portions, prep]) => portions === 1 && prep >= 35 && prep <= 90)).toBe(true);
    expect(traffic.every(([, shop]) => state.campaign!.shopOpen[shop] === true)).toBe(true);
    expect(traffic.every(([, , building]) => map.buildings[building]!.district === 1)).toBe(true);
    expect(traffic.every(([, , , , , line, activity]) => line === undefined && activity === undefined)).toBe(true);
  });

  it('广场内订单全部在限飞期间下单，从店 19 送往广场内的收货点；其余订单分在限飞之前、限飞期间和解除之后三段', () => {
    const { state } = createPlazaGroundChallenge();
    const inside = traffic.filter(([tick, shop, building]) => {
      const order = { merchant: shop, building };
      return START + tick >= airspace.start && START + tick < airspace.end && touchesRestrictedArea(state, order);
    });
    expect(inside.length).toBeGreaterThan(0);
    expect(inside.every(([, shop, building]) => shop === PLAZA_GROUND_SHOPS.east && building === PLAZA_GROUND_DROP.building)).toBe(true);
    // 收货点只在广场内这一组订单里出现：限飞期间之外的订单不送往广场内
    expect(traffic.filter(([, , building]) => building === PLAZA_GROUND_DROP.building)).toEqual(inside);
    const other = traffic.length - inside.length;
    expect(other).toBeGreaterThan(inside.length);
    const stage = (from: number, to: number): number => traffic.filter(([tick]) => START + tick >= from && START + tick < to).length;
    expect(stage(0, airspace.start)).toBeGreaterThan(0);
    expect(stage(airspace.start, airspace.end) - inside.length).toBeGreaterThan(0);
    expect(stage(airspace.end, Infinity)).toBeGreaterThan(0);
    // 目标里的两组订单合起来就是全部订单
    const { goals } = PLAZA_GROUND_CHALLENGE;
    expect(goals[0].orderSpan.end - goals[0].orderSpan.start).toBe(airspace.end - airspace.start);
  });

  it('热点：广场内的收货点是这一关送得最多的地方，排在第一位', () => {
    const hotspots = challengeDeliveryHotspots(PLAZA_GROUND_CHALLENGE);
    expect(hotspots[0]).toBe(PLAZA_GROUND_DROP.building);
    expect(hotspots).toHaveLength(2);
  });
});

describe('开班前的选择', () => {
  it('默认按预计送达派单、不补机；取值不合法时整体不生效', () => {
    const challenge = createPlazaGroundChallenge();
    const { plazaGround, state } = challenge;
    expect(plazaGround.plan()).toEqual({ mode: 'eta', extraDrone: false });
    expect(plazaGround.setPlan({ mode: 'nearest' as never })).toBe(false);
    expect(plazaGround.setPlan({ extraDrone: 'yes' as never })).toBe(false);
    expect(plazaGround.setPlan({ extraDrone: true, mode: 'groundFirstDuringRestriction' as never })).toBe(false);
    expect(plazaGround.plan()).toEqual({ mode: 'eta', extraDrone: false });
    expect(plazaGround.setPlan({ mode: 'reserveDuringRestriction' })).toBe(true);
    expect(plazaGround.setPlan({ extraDrone: true })).toBe(true);
    expect(plazaGround.plan()).toEqual({ mode: 'reserveDuringRestriction', extraDrone: true });
    // 开班之前选择只存在计划里，状态不变
    expect(state.ground!.mode).toBe('eta');
    expect(fleetOf(state, PLAZA_GROUND_OFFICE_STATION)).toBe(4);
    expect(challenge.view().plazaGround).toEqual({ plan: { mode: 'reserveDuringRestriction', extraDrone: true }, extraDronePrice: 127 });
  });

  it('选了补机：开班前界面看到的花费和余额已经算上，开班时给写字楼站买一架，预算刚好用完', () => {
    const challenge = prepare({ extraDrone: true });
    expect(challenge.view()).toMatchObject({ phase: 'setup', budget: 127, spent: 127, remainingBudget: 0 });
    expect(fleetOf(challenge.state, PLAZA_GROUND_OFFICE_STATION)).toBe(4);
    challenge.start();
    const { state } = challenge;
    expect(fleetOf(state, PLAZA_GROUND_OFFICE_STATION)).toBe(5);
    expect(state.stations[PLAZA_GROUND_OFFICE_STATION]!.bays).toBe(5);
    expect(challenge.view()).toMatchObject({ phase: 'running', spent: 127, remainingBudget: 0 });
    expect(state.campaign!.money).toBe(0);
    expect(state.campaign!.ruleSets).toBeNull();
    // 不选补机：开班前后都不花钱
    const plain = prepare({});
    expect(plain.view()).toMatchObject({ spent: 0, remainingBudget: 127 });
    plain.start();
    expect(plain.view()).toMatchObject({ spent: 0, remainingBudget: 127 });
    expect(fleetOf(plain.state, PLAZA_GROUND_OFFICE_STATION)).toBe(4);
  });

  it('开班时落实派单方式；开班之后选择不再生效，也不开放别的命令', () => {
    const challenge = prepare({ mode: 'reserveDuringRestriction' });
    expect(challenge.state.ground!.mode).toBe('eta');
    challenge.start();
    expect(challenge.state.ground!.mode).toBe('reserveDuringRestriction');
    const before = hashState(challenge.state);
    expect(challenge.plazaGround.setPlan({ mode: 'eta' })).toBe(false);
    expect(challenge.plazaGround.setPlan({ extraDrone: true })).toBe(false);
    expect(challenge.plazaGround.plan()).toEqual({ mode: 'reserveDuringRestriction', extraDrone: false });
    expect(hashState(challenge.state)).toBe(before);
    // 开班之前也不开放买飞机、改策略一类的命令：选择都在计划里
    const setup = createPlazaGroundChallenge();
    for (const action of [
      { type: 'buyDrone', station: 1 }, { type: 'buyBay', station: 1 }, { type: 'setRules', rules: { select: 'deadline' } }, { type: 'upgradeGate', station: 1 },
      { type: 'buyDoubleBox' }, { type: 'hireDispatcher' }, { type: 'prioritizeOrder', order: 0 },
    ] as const) {
      expect(setup.commandAllowed(action)).toBe(false);
      expect(setup.command(action)).toMatchObject({ ok: false, reason: 'unknownCommand' });
    }
  });

  it('开班之前不推进时间：step() 没有效果', () => {
    const challenge = createPlazaGroundChallenge();
    challenge.step();
    expect(challenge.state.step).toBe(START);
    expect(challenge.phase()).toBe('setup');
  });
});

describe('两种派单方式在这一关的派单结果', () => {
  const carried = (challenge: PlazaGroundChallenge, from: number, to: number): number[] => challenge.state.orders
    .filter((order) => order.vehicle !== undefined && order.tAssign >= from && order.tAssign < to && !isInside(challenge.state, order))
    .map((order) => order.id);

  it('限飞开始之前，两种派单方式逐步相同：除了派单方式这一个字段，状态的哈希每一步都一样', () => {
    const eta = prepare({ mode: 'eta' });
    const reserve = prepare({ mode: 'reserveDuringRestriction' });
    eta.start();
    reserve.start();
    // 把两边的派单方式摆成一样再比哈希
    const same = (challenge: PlazaGroundChallenge): string => hashState({ ...challenge.state, ground: { ...challenge.state.ground!, mode: 'eta' } });
    expect(same(reserve)).toBe(same(eta));
    for (let now = START; now < airspace.start; now++) {
      eta.step();
      reserve.step();
      expect(same(reserve), `step ${eta.state.step}`).toBe(same(eta));
    }
    // 限飞开始之后两种方式才分开
    let diverged = false;
    for (let now = airspace.start; now < airspace.end && !diverged; now++) {
      eta.step();
      reserve.step();
      diverged = same(reserve) !== same(eta);
    }
    expect(diverged).toBe(true);
  });

  it('限飞期间，选「限飞时车留给广场内订单」时车一张普通单也不接，车接的全是广场内的单；选「按预计送达派单」时车也接普通单', () => {
    const reserve = play({ mode: 'reserveDuringRestriction' });
    const eta = play({ mode: 'eta' });
    expect(carried(reserve, airspace.start, airspace.end)).toEqual([]);
    expect(carried(eta, airspace.start, airspace.end).length).toBeGreaterThan(0);
    const inside = (challenge: PlazaGroundChallenge): number[] => challenge.state.orders
      .filter((order) => order.vehicle !== undefined && isInside(challenge.state, order)).map((order) => order.id);
    expect(inside(reserve).length).toBeGreaterThan(0);
    expect(inside(eta).length).toBeGreaterThan(0);
    // 限飞之前和解除之后两种方式都会让车接普通单
    for (const challenge of [reserve, eta]) {
      expect(carried(challenge, 0, airspace.start).length + carried(challenge, airspace.end, Infinity).length).toBeGreaterThan(0);
    }
  });

  it('订单详情里的原因：一遍跑下来，地面配送、等待解禁、绕飞中三种都出现过', () => {
    const challenge = prepare({ mode: 'eta' });
    challenge.start();
    const seen = new Set<string>();
    while (challenge.phase() === 'running') {
      challenge.step();
      for (const order of challenge.state.orders) {
        const reason = orderReason(challenge.state, order.id);
        if (reason !== null) seen.add(reason);
      }
    }
    expect([...seen].sort()).toEqual(['detour', 'ground', 'waitingForLift']);
  });

  it('限飞期间广场内的单没有无人机能送进去：它们不是在车上，就是在等解禁，没有一架无人机在限飞期间进过限飞区', () => {
    const challenge = prepare({ mode: 'reserveDuringRestriction' });
    challenge.start();
    const { x0, y0, x1, y1 } = airspace;
    const violations: string[] = [];
    while (challenge.phase() === 'running') {
      challenge.step();
      const now = challenge.state.step;
      if (now < airspace.start || now >= airspace.end) continue;
      for (const { id, x, y } of challenge.state.drones) {
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) violations.push(`${now}:${id}`);
      }
    }
    expect(violations).toEqual([]);
  });
});

type Approach = readonly [vehicle: boolean, mode: PlazaGroundPlan['mode'], extra: boolean];

/**
 * 全部 6 种做法在固定订单上的结果，格式是：广场内 准时/超时/取消/未结，其余 准时/超时/取消/未结，通关 P，进阶 S。
 * 不用车是校准的对照（车停在站里不接单），不是玩家的选项，所以不分派单方式。
 */
const MATRIX: readonly (readonly [...Approach, string])[] = [
  [true, 'eta', false, '8/2/0/0|29/1/0/0|P-'],
  [true, 'reserveDuringRestriction', false, '10/0/0/0|26/4/0/0|P-'],
  [true, 'eta', true, '8/2/0/0|30/0/0/0|P-'],
  [true, 'reserveDuringRestriction', true, '10/0/0/0|30/0/0/0|PS'],
  [false, 'eta', false, '0/8/0/2|14/7/0/9|--'],
  [false, 'eta', true, '2/8/0/0|15/9/0/6|--'],
];

const MODE_NAMES = { eta: '按预计送达派单', reserveDuringRestriction: '限飞时车留给广场内订单' } as const;

function name([vehicle, mode, extra]: Approach): string {
  return [vehicle ? MODE_NAMES[mode] : '不用车', extra ? '补一架' : '不补'].join('，');
}

function signature(challenge: PlazaGroundChallenge): string {
  const view = challenge.view();
  const cell = (score: { onTime: number; late: number; cancelled: number; pending: number }) => `${score.onTime}/${score.late}/${score.cancelled}/${score.pending}`;
  const [inside, other] = view.goals.map(({ result }) => result!);
  return `${cell(inside!)}|${cell(other!)}|${view.passed ? 'P' : '-'}${view.stretch ? 'S' : '-'}`;
}

const cache = new Map<string, PlazaGroundChallenge>();
function played([vehicle, mode, extra]: Approach): PlazaGroundChallenge {
  const key = [vehicle, mode, extra].join();
  let challenge = cache.get(key);
  if (challenge === undefined) {
    challenge = play({ mode, extraDrone: extra }, vehicle);
    cache.set(key, challenge);
  }
  return challenge;
}

const ETA: Approach = [true, 'eta', false];
const RESERVE: Approach = [true, 'reserveDuringRestriction', false];

describe('逐种做法的结果', () => {
  it.each(MATRIX.map((row) => [name([row[0], row[1], row[2]]), row] as const))('%s', (_, row) => {
    const challenge = played([row[0], row[1], row[2]]);
    expect(signature(challenge)).toBe(row[3]);
    const view = challenge.view();
    const [inside, other] = view.goals;
    expect([inside!.result!.n, inside!.result!.required]).toEqual([10, 7]);
    expect([other!.result!.n, other!.result!.required]).toEqual([30, 23]);
    expect(view.phase).toBe('complete');
    expect(challenge.state.orders).toHaveLength(PLAZA_GROUND_TRAFFIC.length);
  });

  it('订单表在每种做法下都一样，花费等于补的那架飞机', () => {
    const fingerprints = new Set<string>();
    for (const [vehicle, mode, extra] of MATRIX) {
      const challenge = played([vehicle, mode, extra]);
      const traffic = challenge.state.orders.map((order) => [order.tOrder, order.merchant, order.building, order.prepDone, order.portion]);
      fingerprints.add(createHash('sha256').update(JSON.stringify(traffic)).digest('hex'));
      expect(challenge.view().spent).toBe(extra ? dronePrice(5) : 0);
    }
    expect(fingerprints.size).toBe(1);
  });

  it('玩家能选的四种做法，判定时每张订单都已有结局', () => {
    for (const [vehicle, mode, extra] of MATRIX.filter(([vehicle]) => vehicle)) {
      const view = played([vehicle, mode, extra]).view();
      for (const goal of view.goals) expect(goal.result!.pending, name([vehicle, mode, extra])).toBe(0);
    }
  });

  it('不用车时，限飞期间下单、送往广场内的订单不达标，补一架无人机也一样', () => {
    for (const extra of [false, true]) {
      const view = played([false, 'eta', extra]).view();
      expect(view.goals[0]!.result).toMatchObject({ passed: false });
      expect(view.passed).toBe(false);
    }
  });

  it('两种派单方式都能通关，但长处不同：按预计送达派单时其余订单更好，限飞时车留给广场内订单时广场内订单更好', () => {
    const eta = played(ETA).view();
    const reserve = played(RESERVE).view();
    expect(eta.passed).toBe(true);
    expect(reserve.passed).toBe(true);
    expect(eta.goals[1]!.result!.onTime).toBeGreaterThan(reserve.goals[1]!.result!.onTime);
    expect(reserve.goals[0]!.result!.onTime).toBeGreaterThan(eta.goals[0]!.result!.onTime);
  });

  it('补一架无人机加限飞时车留给广场内订单能拿到进阶，别的做法都不进阶', () => {
    const stretched = MATRIX.filter(([vehicle, mode, extra]) => played([vehicle, mode, extra]).view().stretch === true).map(([vehicle, mode, extra]) => name([vehicle, mode, extra]));
    expect(stretched).toEqual([name([true, 'reserveDuringRestriction', true])]);
  });

  it('不通关时，重试提示指向漏掉订单最多的那一组', () => {
    const view = played([false, 'eta', false]).view();
    expect(view.passed).toBe(false);
    const [inside, other] = view.goals;
    expect(inside!.result!.passed).toBe(false);
    // 广场内订单的下单时段只有一个小时，漏掉的订单都在同一组里
    expect(inside!.missedCluster).toEqual({ district: 1, orderSpan: { start: airspace.start, end: airspace.end }, missed: inside!.result!.n - inside!.result!.onTime });
    expect(other!.result!.passed).toBe(false);
    expect(other!.missedCluster!.missed).toBeGreaterThan(0);
    // 两个目标都通过的做法没有漏掉的订单组
    const cleared = played(RESERVE).view();
    expect(cleared.goals.map(({ missedCluster }) => missedCluster)).toEqual([null, null]);
  });
});

/** 每一步的下单、派单和移动，和关卡会话里的一步相同：新订单到了就下单，再按阶段推进一步。读档之后的状态不带会话，用它接着往下跑。 */
const DELIVERY = STEP_PHASES.filter((phase) => phase.name !== 'daily' && phase.name !== 'arrivals' && phase.name !== 'tips');

function advance(state: SimState): void {
  const tick = state.step - START;
  for (const [at, merchant, building, portion, prepSteps] of PLAZA_GROUND_TRAFFIC) {
    if (at === tick) addOrder(state, { merchant, building, portion, prepSteps });
  }
  for (const phase of DELIVERY) phase.run(state);
  state.step += 1;
}

function roundTrip(state: SimState): SimState {
  const saved = serializeSave(state, WALL);
  if (!saved.ok) throw new Error(saved.reason.message);
  const parsed = parseSave(saved.text);
  if (!parsed.ok) throw new Error(parsed.reason.message);
  return parsed.state;
}

describe('车在路上时存档读档', () => {
  /** 各种状态下第一次出现的那一步：车在路上有货、路上没货去取餐、等出餐、取餐、送达、回站。 */
  function moments(mode: PlazaGroundPlan['mode']): Map<string, number> {
    const challenge = prepare({ mode });
    challenge.start();
    const found = new Map<string, number>();
    const mark = (tag: string, when: boolean): void => {
      if (when && !found.has(tag)) found.set(tag, challenge.state.step);
    };
    while (challenge.phase() === 'running') {
      challenge.step();
      const v = challenge.state.ground!.vehicles[0]!;
      mark('loaded on the road', v.state === VehicleState.ToDoor && v.load === 2 && v.offset > 0);
      mark('empty on the way to a shop', v.state === VehicleState.ToShop && v.offset > 0 && v.path.length > 1);
      mark('waiting for the meal', v.state === VehicleState.Prep);
      mark('picking up', v.state === VehicleState.Pick);
      mark('dropping off', v.state === VehicleState.Drop && v.onboard.length === 1);
      mark('returning to the station', v.state === VehicleState.Return && v.offset > 0);
    }
    return found;
  }

  it.each(['eta', 'reserveDuringRestriction'] as const)('%s：车在路上、等出餐、取餐、送达、回站的时刻存档读档，车和订单原样回来，之后逐步一致', (mode) => {
    const found = moments(mode);
    expect([...found.keys()].sort()).toEqual([
      'dropping off', 'empty on the way to a shop', 'loaded on the road', 'picking up', 'returning to the station', 'waiting for the meal',
    ]);
    for (const [tag, moment] of found) {
      const challenge = prepare({ mode });
      challenge.start();
      advanceTo(challenge, moment);
      const original = challenge.state;
      const restored = roundTrip(original);
      expect(restored, tag).toEqual(original);
      expect(hashState(restored), tag).toBe(hashState(original));
      for (let i = 0; i < 500; i++) {
        advance(original);
        advance(restored);
        expect(hashState(restored), `${tag}: step ${original.step}`).toBe(hashState(original));
      }
    }
  });

  it('读档之后接着跑完整关，结果和不存档一样：每张订单只进一次账，承运、费用和结算都没有重复', () => {
    const straight = play({ mode: 'reserveDuringRestriction' });
    const moment = moments('reserveDuringRestriction').get('loaded on the road')!;
    const challenge = prepare({ mode: 'reserveDuringRestriction' });
    challenge.start();
    advanceTo(challenge, moment);
    const restored = roundTrip(challenge.state);
    while (restored.step < PLAZA_GROUND_CHALLENGE.endStep) advance(restored);
    expect(hashState(restored)).toBe(hashState(straight.state));
    const delivered = restored.orders.filter((order) => order.status === OrderStatus.Delivered);
    expect(restored.campaign!.delivered).toBe(delivered.length);
    expect(restored.campaign!.income).toEqual(straight.state.campaign!.income);
  });
});
