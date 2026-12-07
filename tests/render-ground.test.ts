// 地面配送的画法取数：车能走的路段，地面站和广场内收货点的小标记，车的位置插值、朝向、车顶的货箱和取送动作，读档之后车还在原处。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAZA_GROUND_DROP, PLAZA_GROUND_NETWORK, PLAZA_GROUND_NODES, PLAZA_GROUND_STATION_NODE, createPlazaGroundChallenge } from '../src/app/index.ts';
import type { PlazaGroundChallenge, PlazaGroundPlan } from '../src/app/index.ts';
import {
  DROP_STEPS, PICK_STEPS, StopKind, VehicleState, createRoadNetwork, mapForCity, orderById, vehiclePoint,
} from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { headingOf } from '../src/render/geometry.ts';
import {
  MAX_CARGO_BOXES, STATION_MARK_OFFSET, groundDropMarks, groundRoads, groundStationMarks, restingHeading, roadsideSpot, vehicleFrames, vehiclePositions,
} from '../src/render/ground.ts';
import { destinations, stationPaletteIndex } from '../src/render/scene.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { groundState, run } from './ground-helpers.ts';
import { WALL } from './save-helpers.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** 去掉注释的源码。 */
const code = (file: string): string => readFileSync(join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

function started(plan: Partial<PlazaGroundPlan> = {}): PlazaGroundChallenge {
  const challenge = createPlazaGroundChallenge();
  expect(challenge.plazaGround.setPlan(plan)).toBe(true);
  challenge.start();
  return challenge;
}

interface Moment {
  readonly step: number;
  readonly prev: readonly { readonly x: number; readonly y: number }[];
}

/** 一场里车第一次满足条件的那一步，连同上一步结束时车的位置。找不到时抛错。 */
function firstMoment(plan: Partial<PlazaGroundPlan>, when: (state: SimState) => boolean): { challenge: PlazaGroundChallenge; moment: Moment } {
  const challenge = started(plan);
  while (challenge.phase() === 'running') {
    const prev = vehiclePositions(challenge.state);
    challenge.step();
    if (when(challenge.state)) return { challenge, moment: { step: challenge.state.step, prev } };
  }
  throw new Error('the moment never came');
}

const vehicleOf = (state: SimState) => state.ground!.vehicles[0]!;

describe('车能走的路段', () => {
  it('广场地面配送的环路：九段路都画，两端是路网里的节点，合起来长 1420.4', () => {
    const { state } = createPlazaGroundChallenge();
    const roads = groundRoads(state);
    expect(roads).toHaveLength(PLAZA_GROUND_NETWORK.edges.length);
    expect(roads).toHaveLength(9);
    for (const [i, road] of roads.entries()) {
      const edge = PLAZA_GROUND_NETWORK.edges[i]!;
      expect(road.a).toEqual({ x: PLAZA_GROUND_NODES[edge.a]!.x, y: PLAZA_GROUND_NODES[edge.a]!.y });
      expect(road.b).toEqual({ x: PLAZA_GROUND_NODES[edge.b]!.x, y: PLAZA_GROUND_NODES[edge.b]!.y });
    }
    const length = roads.reduce((sum, { a, b }) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0);
    expect(length).toBeCloseTo(1420.4, 1);
  });

  it('只有行人能走的路段不画，没有地面配送的状态什么都不画', () => {
    const network = createRoadNetwork({
      nodes: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }],
      edges: [{ a: 0, b: 1 }, { a: 1, b: 2, modes: ['foot'] }, { a: 0, b: 2, modes: ['vehicle', 'foot'] }],
    });
    const state = groundState({ network });
    expect(groundRoads(state)).toEqual([
      { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
      { a: { x: 0, y: 0 }, b: { x: 100, y: 100 } },
    ]);
    const { ground: _ground, ...bare } = state;
    expect(groundRoads(bare as SimState)).toEqual([]);
    expect(groundStationMarks(bare as SimState)).toEqual([]);
    expect(groundDropMarks(bare as SimState)).toEqual([]);
    expect(vehicleFrames(bare as SimState, undefined, 0, 0)).toEqual([]);
    expect(vehiclePositions(bare as SimState)).toEqual([]);
  });
});

describe('地面站和广场内收货点的小标记', () => {
  it('地面站的标记在路边：东北角的拐角外侧，离节点 12', () => {
    const { state } = createPlazaGroundChallenge();
    const node = PLAZA_GROUND_NODES[PLAZA_GROUND_STATION_NODE]!;
    const [mark, ...rest] = groundStationMarks(state);
    expect(rest).toEqual([]);
    expect(Math.hypot(mark!.x - node.x, mark!.y - node.y)).toBeCloseTo(STATION_MARK_OFFSET, 6);
    // 环路从这个角向西和向南，所以标记在东北，不压在街上
    expect(mark!.x).toBeGreaterThan(node.x);
    expect(mark!.y).toBeLessThan(node.y);
    expect(mark!.x - node.x).toBeCloseTo(node.y - mark!.y, 6);
  });

  it('路的尽头标记在尽头外面，路段共线的节点标记在路段的一侧，没有路段的节点放在右边', () => {
    const network = createRoadNetwork({
      nodes: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }, { x: 500, y: 500 }],
      edges: [{ a: 0, b: 1 }, { a: 1, b: 2 }],
    });
    const end = roadsideSpot(network, 0);
    expect(end).toEqual({ x: -STATION_MARK_OFFSET, y: 0 });
    const middle = roadsideSpot(network, 1);
    expect(middle.x).toBeCloseTo(100, 6);
    expect(Math.abs(middle.y)).toBeCloseTo(STATION_MARK_OFFSET, 6);
    expect(roadsideSpot(network, 3)).toEqual({ x: 500 + STATION_MARK_OFFSET, y: 500 });
    expect(() => roadsideSpot(network, 9)).toThrow();
  });

  it('广场内收货点：楼 24 在这一关里挪进了限飞区，标记读状态里的世界，不读地图表', () => {
    const { state } = createPlazaGroundChallenge();
    expect(groundDropMarks(state)).toEqual([{ x: PLAZA_GROUND_DROP.x, y: PLAZA_GROUND_DROP.y }]);
    const original = mapForCity('original').buildings[PLAZA_GROUND_DROP.building]!;
    expect([original.x, original.y]).not.toEqual([PLAZA_GROUND_DROP.x, PLAZA_GROUND_DROP.y]);
    expect(state.world.buildings[PLAZA_GROUND_DROP.building]).toMatchObject({ x: PLAZA_GROUND_DROP.x, y: PLAZA_GROUND_DROP.y });
    // 路网上别的楼（23、25、21、20、29）在限飞区外，不标
    const attached = PLAZA_GROUND_NETWORK.nodes.flatMap((node) => [...node.buildings]);
    expect(attached.sort((a, b) => a - b)).toEqual([20, 21, 23, 24, 25, 29]);
    expect(groundDropMarks(state)).toHaveLength(1);
  });

  it('没有限飞区的状态没有收货点标记', () => {
    expect(groundDropMarks(groundState())).toEqual([]);
    expect(groundDropMarks(groundState({ restriction: { x0: 0, y0: 0, x1: 400, y1: 300, start: 0, end: 100 } }))).toEqual([
      { x: 330, y: 220 }, { x: 0, y: 220 },
    ]);
  });
});

describe('车的位置、朝向和车顶的货箱', () => {
  it('开班时车停在地面站上：位置在东北角节点，空车，没有取送动作，车头沿着节点上的第一段路，颜色是写字楼站的', () => {
    const { state } = started();
    const node = PLAZA_GROUND_NODES[PLAZA_GROUND_STATION_NODE]!;
    const [frame, ...rest] = vehicleFrames(state, undefined, 1, state.step);
    expect(rest).toEqual([]);
    expect(frame).toMatchObject({ id: 0, x: node.x, y: node.y, cargo: 0, state: VehicleState.Idle, handover: null });
    // 节点 2 的第一段车行路段通向节点 1，在它的正西边
    expect(frame!.heading).toBeCloseTo(-Math.PI / 2, 9);
    expect(frame!.heading).toBe(restingHeading(PLAZA_GROUND_NETWORK, PLAZA_GROUND_STATION_NODE));
    expect(frame!.color).toBe(stationPaletteIndex(state, 1));
  });

  it('沿路走：位置在上一步和这一步之间插值，车头朝着前进方向上的下一个节点', () => {
    const { challenge, moment } = firstMoment({}, (state) => vehicleOf(state).state === VehicleState.ToDoor && vehicleOf(state).offset > 0);
    const { state } = challenge;
    const v = vehicleOf(state);
    const now = vehiclePoint(state.ground!.network, v);
    const before = moment.prev[0]!;
    expect(Math.hypot(now.x - before.x, now.y - before.y)).toBeGreaterThan(0);
    for (const alpha of [0, 0.25, 0.5, 1]) {
      const [frame] = vehicleFrames(state, moment.prev, alpha, state.step);
      expect(frame!.x).toBeCloseTo(before.x + (now.x - before.x) * alpha, 9);
      expect(frame!.y).toBeCloseTo(before.y + (now.y - before.y) * alpha, 9);
      const next = state.ground!.network.nodes[v.path[0]!]!;
      expect(frame!.heading).toBeCloseTo(headingOf(frame!.x, frame!.y, next.x, next.y), 9);
    }
    // 没有上一步的位置时，车画在现在的位置
    expect(vehicleFrames(state, undefined, 0, state.step)[0]).toMatchObject({ x: now.x, y: now.y });
    // 走一步的距离不超过车每步走的路，插值不会跳
    expect(Math.hypot(now.x - before.x, now.y - before.y)).toBeLessThanOrEqual(5.5 + 1e-9);
  });

  it('朝向的四个方向：沿着环路向北车头朝上，向西朝左，向南朝下，向东朝右', () => {
    const north = headingOf(0, 100, 0, 0);
    const west = headingOf(100, 0, 0, 0);
    const south = headingOf(0, 0, 0, 100);
    const east = headingOf(0, 0, 100, 0);
    expect([north, west, south, east].map((h) => Math.round((h * 180) / Math.PI))).toEqual([0, -90, 180, 90]);
    // 地面站在东北角，节点上的第一段车行路段向西通往广场的东南角，所以停着的车车头朝左
    expect(Math.round((restingHeading(PLAZA_GROUND_NETWORK, PLAZA_GROUND_STATION_NODE) * 180) / Math.PI)).toBe(-90);
  });

  it('载货时车顶有小箱：空车 0，装了一张订单 1，同乘两张订单 2，不会超过两个', () => {
    const empty = vehicleFrames(started().state, undefined, 1, 1550)[0]!;
    expect(empty.cargo).toBe(0);
    const { challenge } = firstMoment({}, (state) => vehicleOf(state).onboard.length === 1);
    expect(vehicleFrames(challenge.state, undefined, 1, challenge.state.step)[0]!.cargo).toBe(1);
    const pair = firstMoment({}, (state) => vehicleOf(state).onboard.length === 2);
    expect(vehicleFrames(pair.challenge.state, undefined, 1, pair.challenge.state.step)[0]!.cargo).toBe(2);
    expect(MAX_CARGO_BOXES).toBe(2);
    // 车上的订单多于两张时也只画两个箱：直接改一份状态副本里的订单编号
    const crowded = structuredClone(pair.challenge.state);
    vehicleOf(crowded).onboard.push(98, 99);
    expect(vehicleFrames(crowded, undefined, 1, crowded.step)[0]!.cargo).toBe(2);
  });

  it('取餐和送达时有动作的进度，0 到 1，别的时候没有', () => {
    const pick = firstMoment({}, (state) => vehicleOf(state).state === VehicleState.Pick);
    const v = vehicleOf(pick.challenge.state);
    const start = v.tEnd - PICK_STEPS;
    expect(vehicleFrames(pick.challenge.state, undefined, 1, start)[0]!.handover).toBe(0);
    expect(vehicleFrames(pick.challenge.state, undefined, 1, start + PICK_STEPS / 2)[0]!.handover).toBeCloseTo(0.5, 9);
    expect(vehicleFrames(pick.challenge.state, undefined, 1, v.tEnd + 50)[0]!.handover).toBe(1);
    expect(vehicleFrames(pick.challenge.state, undefined, 1, start - 50)[0]!.handover).toBe(0);
    const drop = firstMoment({}, (state) => vehicleOf(state).state === VehicleState.Drop);
    const d = vehicleOf(drop.challenge.state);
    expect(vehicleFrames(drop.challenge.state, undefined, 1, d.tEnd - DROP_STEPS / 4)[0]!.handover).toBeCloseTo(0.75, 9);
    const moving = firstMoment({}, (state) => vehicleOf(state).state === VehicleState.ToShop && vehicleOf(state).offset > 0);
    expect(vehicleFrames(moving.challenge.state, undefined, 1, moving.challenge.state.step)[0]!.handover).toBeNull();
  });

  it('停着没有前进方向时沿用上一次的朝向，没有记录就沿着所在节点的路段', () => {
    const { challenge } = firstMoment({}, (state) => vehicleOf(state).state === VehicleState.Pick);
    const { state } = challenge;
    const v = vehicleOf(state);
    expect(v.path).toEqual([]);
    expect(vehicleFrames(state, undefined, 1, state.step, new Map([[0, 1.234]]))[0]!.heading).toBe(1.234);
    expect(vehicleFrames(state, undefined, 1, state.step)[0]!.heading).toBe(restingHeading(state.ground!.network, v.at));
  });

  it('读档之后车在原来的路段和位置：存档读回来的状态画出同样的车', () => {
    const { challenge } = firstMoment({}, (state) => vehicleOf(state).state === VehicleState.ToDoor && vehicleOf(state).offset > 0 && vehicleOf(state).onboard.length > 0);
    const { state } = challenge;
    const saved = serializeSave(state, WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(vehicleFrames(loaded.state, undefined, 1, state.step)).toEqual(vehicleFrames(state, undefined, 1, state.step));
    expect(vehiclePositions(loaded.state)).toEqual(vehiclePositions(state));
    // 读档之后的第一帧没有上一步的位置：车不会从别处滑过来，一步之后接着走
    const first = vehicleFrames(loaded.state, undefined, 0.5, state.step)[0]!;
    expect(first).toMatchObject(vehiclePositions(state)[0]!);
  });

  it('一辆车走完全程，每一帧都在路网的路段上：到路段两端的距离之和等于路段的长度', () => {
    const challenge = started({ mode: 'reserveDuringRestriction' });
    const network = challenge.state.ground!.network;
    const roads = groundRoads(challenge.state);
    let seen = 0;
    while (challenge.phase() === 'running') {
      const prev = vehiclePositions(challenge.state);
      challenge.step();
      if (challenge.state.step % 7 !== 0) continue;
      const [frame] = vehicleFrames(challenge.state, prev, 0.5, challenge.state.step);
      const onRoad = roads.some(({ a, b }) => {
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        return Math.abs(Math.hypot(frame!.x - a.x, frame!.y - a.y) + Math.hypot(frame!.x - b.x, frame!.y - b.y) - length) < 1e-6;
      });
      // 在拐角上插值时，上一步和这一步在两条路段上，直线连起来离拐角不超过一步的距离
      const nearCorner = network.nodes.some((node) => Math.hypot(frame!.x - node.x, frame!.y - node.y) < 5.5);
      expect(onRoad || nearCorner).toBe(true);
      seen += 1;
    }
    expect(seen).toBeGreaterThan(100);
  });
});

describe('送餐目的地', () => {
  it('载着货的车要去的楼也画接收垫，位置读状态里的世界：送往广场内收货点的单画在挪过的位置', () => {
    const { challenge } = firstMoment({ mode: 'reserveDuringRestriction' }, (state) => {
      const v = vehicleOf(state);
      const stop = v.route.find((candidate) => candidate.kind === StopKind.Drop);
      const order = stop === undefined ? undefined : orderById(state, stop.order);
      return v.state === VehicleState.ToDoor && v.offset > 0 && v.onboard.length > 0 && order?.building === PLAZA_GROUND_DROP.building;
    });
    const spots = destinations(challenge.state);
    expect(spots).toContainEqual({ x: PLAZA_GROUND_DROP.x, y: PLAZA_GROUND_DROP.y, active: true });
    const original = mapForCity('original').buildings[PLAZA_GROUND_DROP.building]!;
    expect(spots.some(({ x, y }) => x === original.x && y === original.y)).toBe(false);
  });

  it('空车和没有地面配送的状态没有接收垫', () => {
    expect(destinations(started().state)).toEqual([]);
    const sandbox = groundState();
    run(sandbox, 3);
    expect(destinations(sandbox)).toEqual([]);
  });
});

describe('渲染器怎样用它们', () => {
  it('渲染器每帧调用这几个函数，路段、标记和车各自一层，车在飞机下面，路在最底下', () => {
    const renderer = code('src/render/map-renderer.ts');
    expect(renderer).toContain('groundRoads(state)');
    expect(renderer).toContain('groundStationSpots(state)');
    expect(renderer).toContain('groundDropMarks(state)');
    expect(renderer).toContain('vehicleFrames(state, frame.prevVehicles, frame.alpha, frame.nowSteps, this.vehicleHeadings)');
    const layers = renderer.slice(renderer.indexOf('private readonly layers = {'), renderer.indexOf('private statics!'));
    const order = ['roads', 'frames', 'ground', 'dest', 'routes', 'vehicles', 'marks', 'tickets', 'shadows', 'drones', 'labels'].map((name) => layers.indexOf(`${name}: new Container()`));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('路的颜色跟着状态换：蓝黑的线，白天是深色，夜间是浅色，换状态时重设颜色和混合方式', () => {
    const renderer = code('src/render/map-renderer.ts');
    expect(renderer).toContain('this.roads.mesh.tint = hexToInt(this.theme.pal.ink);');
    expect(renderer).toContain('[...this.tail.flat(), ...this.lead, this.roads]');
  });

  it('游戏页面在每一步之前记下车的位置，交给渲染器插值，读档、开班和结算时同飞机一起重记', () => {
    const game = code('src/ui/game.ts');
    expect(game.match(/prevVehicles = vehiclePositions\(game\);/g)).toHaveLength(3);
    expect(game).toContain('let prevVehicles: Vec[] = vehiclePositions(game);');
    expect(game).toMatch(/prevX,\s*prevY,\s*prevVehicles,/);
  });
});
