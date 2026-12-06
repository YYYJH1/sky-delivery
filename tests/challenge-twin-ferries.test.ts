import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CHALLENGES, TWIN_FERRIES_CHALLENGE, challengeDeliveryHotspots, createTwinFerriesChallenge, gradeDoublePeakTarget,
} from '../src/app/challenge.ts';
import type { TwinFerriesChallenge } from '../src/app/challenge.ts';
import { TWIN_FERRIES_BATCH_ORDERS, TWIN_FERRIES_TRAFFIC } from '../src/app/challenge-traffic.ts';
import {
  TWIN_FERRIES_BASE_STATION, TWIN_FERRIES_ROOFS, TWIN_FERRIES_SHOPS, twinFerriesKind, twinFerriesKindCap, twinFerriesRole,
} from '../src/app/twin-ferries.ts';
import type { TwinFerriesKind, TwinFerriesRole } from '../src/app/twin-ferries.ts';
import { PROMISE_STEPS, createState, fleetOf, hashState, mapForCity, quoteCommand, step } from '../src/core/index.ts';
import type { Command } from '../src/core/index.ts';

/** 一种做法：按建站的先后列出每处站的屋顶和飞机数。 */
type Spec = readonly (readonly [roof: number, drones: number])[];

const WEST = 'west-ferry';
const EAST = 'east-ferry';

function command(challenge: TwinFerriesChallenge, action: Command): number {
  const result = challenge.command(action);
  expect(result).toMatchObject({ ok: true });
  return result.ok ? result.id : -1;
}

/** 按做法建站配机，停机位不够时先加停机位。 */
function build(challenge: TwinFerriesChallenge, spec: Spec): void {
  for (const [roof, drones] of spec) {
    const station = command(challenge, { type: 'buildStation', roof });
    for (let i = 0; i < drones; i++) {
      if (challenge.state.stations[station]!.bays <= fleetOf(challenge.state, station)) command(challenge, { type: 'buyBay', station });
      command(challenge, { type: 'buyDrone', station });
    }
  }
}

function play(spec: Spec): TwinFerriesChallenge {
  const challenge = createTwinFerriesChallenge();
  build(challenge, spec);
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  return challenge;
}

function advanceTo(challenge: TwinFerriesChallenge, target: number): void {
  while (challenge.state.step < target) challenge.step();
  expect(challenge.state.step).toBe(target);
}

/** 西岸、东岸准时/超时/取消，再加通关和进阶。 */
function signature(challenge: TwinFerriesChallenge): string {
  const view = challenge.view();
  const [west, east] = view.goals.map(({ result }) => result!);
  const cell = (score: { onTime: number; late: number; cancelled: number }) => `${score.onTime}/${score.late}/${score.cancelled}`;
  return `${cell(west!)}|${cell(east!)}|${view.passed ? 'P' : '-'}${view.stretch ? 'S' : '-'}`;
}

const ROLE_NAMES: Readonly<Record<TwinFerriesRole, string>> = { west: '西', east: '东', big: '大' };

function kindOfSpec(spec: Spec): TwinFerriesKind {
  return twinFerriesKind(spec.map(([roof, drones]) => ({ station: -1, roof, role: twinFerriesRole(roof)!, bays: 2, drones })));
}

function name(spec: Spec): string {
  const labels = spec.map(([roof, drones]) => `${ROLE_NAMES[twinFerriesRole(roof)!]}${roof}×${drones}`).join(' ');
  return `${{ none: '不建', single: '只建', split: '各配', central: '集中', mixed: '混合' }[kindOfSpec(spec)]} ${labels}`.trim();
}

/**
 * 全部 41 种做法在固定订单上的结果，格式是：西岸 准时/超时/取消，东岸 准时/超时/取消，通关 P，进阶 S。
 * 每处站至少配一架：不建一处；只建一处（小屋顶 1 或 2 架，大屋顶 1 到 4 架）；两岸各建一处（各 1 或 2 架）；
 * 大屋顶加一处小屋顶（合计三架，两种分法）。
 */
const MATRIX: readonly (readonly [Spec, string])[] = [
  [[], '2/1/3|1/0/5|--'],
  [[[1, 1]], '2/2/2|2/0/4|--'],
  [[[1, 2]], '3/1/2|2/1/3|--'],
  [[[3, 1]], '3/1/2|1/1/4|--'],
  [[[3, 2]], '3/1/2|3/1/2|--'],
  [[[5, 1]], '3/0/3|1/2/3|--'],
  [[[5, 2]], '4/0/2|2/2/2|--'],
  [[[2, 1]], '2/3/1|2/0/4|--'],
  [[[2, 2]], '3/1/2|4/0/2|--'],
  [[[2, 3]], '5/0/1|4/2/0|P-'],
  [[[2, 4]], '6/0/0|4/2/0|P-'],
  [[[4, 1]], '3/0/3|1/2/3|--'],
  [[[4, 2]], '3/0/3|3/2/1|--'],
  [[[4, 3]], '4/0/2|3/2/1|--'],
  [[[4, 4]], '5/0/1|3/3/0|--'],
  [[[3, 1], [1, 1]], '3/1/2|3/1/2|--'],
  [[[3, 2], [1, 1]], '4/1/1|3/2/1|--'],
  [[[3, 1], [1, 2]], '4/1/1|3/2/1|--'],
  [[[3, 2], [1, 2]], '5/1/0|3/3/0|--'],
  [[[5, 1], [1, 1]], '3/0/3|2/2/2|--'],
  [[[5, 2], [1, 1]], '5/0/1|2/3/1|--'],
  [[[5, 1], [1, 2]], '4/1/1|2/2/2|--'],
  [[[5, 2], [1, 2]], '5/1/0|5/1/0|P-'],
  [[[2, 1], [1, 1]], '3/2/1|2/1/3|--'],
  [[[2, 1], [1, 2]], '4/1/1|2/3/1|--'],
  [[[2, 2], [1, 1]], '4/1/1|4/1/1|P-'],
  [[[2, 1], [3, 1]], '3/1/2|3/2/1|--'],
  [[[2, 1], [3, 2]], '4/1/1|3/2/1|--'],
  [[[2, 2], [3, 1]], '4/0/2|6/0/0|P-'],
  [[[2, 1], [5, 1]], '4/0/2|2/2/2|--'],
  [[[2, 1], [5, 2]], '5/0/1|3/3/0|--'],
  [[[2, 2], [5, 1]], '6/0/0|6/0/0|PS'],
  [[[4, 1], [1, 1]], '3/1/2|3/1/2|--'],
  [[[4, 1], [1, 2]], '4/1/1|3/2/1|--'],
  [[[4, 2], [1, 1]], '4/1/1|3/2/1|--'],
  [[[4, 1], [3, 1]], '3/1/2|3/1/2|--'],
  [[[4, 1], [3, 2]], '4/1/1|3/2/1|--'],
  [[[4, 2], [3, 1]], '4/1/1|3/2/1|--'],
  [[[4, 1], [5, 1]], '3/0/3|3/2/1|--'],
  [[[4, 1], [5, 2]], '5/0/1|2/3/1|--'],
  [[[4, 2], [5, 1]], '4/1/1|3/2/1|--'],
];

const cache = new Map<string, TwinFerriesChallenge>();
function played(spec: Spec): TwinFerriesChallenge {
  const key = JSON.stringify(spec);
  let challenge = cache.get(key);
  if (challenge === undefined) {
    challenge = play(spec);
    cache.set(key, challenge);
  }
  return challenge;
}

const NOTHING: Spec = [];
const SPLIT: Spec = [[5, 2], [1, 2]];
const SPLIT_FAR: Spec = [[3, 2], [1, 2]];
const CENTRAL: Spec = [[2, 4]];
const CENTRAL_FAR: Spec = [[4, 4]];
const STRETCH: Spec = [[2, 2], [5, 1]];
/** 大屋顶 2 配两架，西岸还没建站：西岸 3/6 没达标。 */
const CENTRAL_TWO: Spec = [[2, 2]];
/** 在上面这一种上加西岸小屋顶 1 的站，配一架：西岸 4/6 达标。 */
const WEST_ADDED: Spec = [[2, 2], [1, 1]];

describe('双渡口的开班布局', () => {
  it('水乡只开老街和渡口集市，开局只有老街屋顶上的一座基础站，不在地图册里', () => {
    expect(CHALLENGES.map(({ id }) => id)).toEqual(['double-peak', 'water-market', 'rain-shift', 'meal-rush', 'plaza-relay', 'east-trains']);
    const challenge = createTwinFerriesChallenge();
    const { definition, state } = challenge;
    const campaign = state.campaign!;
    expect(definition).toBe(TWIN_FERRIES_CHALLENGE);
    expect(definition).toMatchObject({
      id: 'twin-ferries', version: 1, city: 'waterTown', startStep: 1800, previewStep: 1800, endStep: 2661, stretchTarget: 100,
      budget: 2651, focusDistricts: [0, 1], stationRoofs: [],
    });
    expect(state.config.city).toBe('waterTown');
    expect(campaign.districts.map(({ open, star }) => [open, star])).toEqual([[true, 4], [true, 4], [false, 4]]);
    // 基础站在水乡开局的老街屋顶上：屋顶 0，两个停机位，两架飞机，离两个渡口取件点各 425 和 954。
    expect(campaign.stations.map(({ roof }) => roof)).toEqual([0]);
    expect(state.stations.map((station) => [station.removed, station.bays, fleetOf(state, station.id)])).toEqual([[false, 2, 2]]);
    const { roofs, shops, river } = mapForCity('waterTown');
    expect(roofs[0]).toMatchObject({ opening: true, district: 0 });
    const base = roofs[0]!;
    const far = (shop: number) => Math.round(Math.hypot(base.x - shops[shop]!.x, base.y - shops[shop]!.y));
    expect([far(TWIN_FERRIES_SHOPS.west), far(TWIN_FERRIES_SHOPS.east)]).toEqual([425, 954]);
    // 两家取件点的店离河各 163 和 333，在河的两侧。
    const toRiver = ({ x, y }: { x: number; y: number }) => Math.min(...river.slice(1).map((end, i) => {
      const start = river[i]!;
      const [dx, dy] = [end.x - start.x, end.y - start.y];
      const along = Math.max(0, Math.min(1, ((x - start.x) * dx + (y - start.y) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(x - start.x - along * dx, y - start.y - along * dy);
    }));
    expect([TWIN_FERRIES_SHOPS.west, TWIN_FERRIES_SHOPS.east].map((shop) => Math.round(toRiver(shops[shop]!)))).toEqual([163, 333]);
    expect(state.rules).toEqual({ select: 'deadline', zone: 'global', pool: 'single' });
    expect(campaign.ruleSets).toBeNull();
    expect(state.capacity).toBe(1);
    expect([state.step, state.orders.length, campaign.money, campaign.spent]).toEqual([1800, 0, 2651, 0]);
    expect(campaign.tips).toEqual([]);
    // 两个渡口取件点的店在四星的老街和集市里营业，大学城没有开通。
    expect(campaign.shopOpen[TWIN_FERRIES_SHOPS.west]).toBe(true);
    expect(campaign.shopOpen[TWIN_FERRIES_SHOPS.east]).toBe(true);
    expect(shops[TWIN_FERRIES_SHOPS.east]!.opensAtStar).toBe(4);
    expect(campaign.shopOpen[20]).toBe(false);
    expect(challenge.view()).toMatchObject({
      id: 'twin-ferries', phase: 'setup', budget: 2651, remainingBudget: 2651, spent: 0, passed: null, stretch: null, stretchTarget: 100,
      eastTrains: null, twinFerries: { kind: 'none', sites: [], drones: 0, droneCap: 4 },
    });
    challenge.step();
    expect(state.step).toBe(1800);
  });

  it('订单表：15:50 前后两岸各一批 6 单，各自从本岸的渡口取件点出餐、送往本岸的楼，其后是 5 张普通单，1 倍速下一班不到 90 秒', () => {
    const { buildings, shops } = mapForCity('waterTown');
    const { shopOpen } = createTwinFerriesChallenge().state.campaign!;
    expect(TWIN_FERRIES_TRAFFIC).toHaveLength(17);
    expect(TWIN_FERRIES_TRAFFIC.map(([tick]) => tick)).toEqual(TWIN_FERRIES_TRAFFIC.map(([tick]) => tick).sort((a, b) => a - b));
    expect(TWIN_FERRIES_TRAFFIC.every(([, shop, building, portions]) => shopOpen[shop] === true && buildings[building] !== undefined && portions === 1)).toBe(true);
    const batch = TWIN_FERRIES_TRAFFIC.slice(0, TWIN_FERRIES_BATCH_ORDERS);
    const ordinary = TWIN_FERRIES_TRAFFIC.slice(TWIN_FERRIES_BATCH_ORDERS);
    expect(batch).toHaveLength(12);
    // 两批都在第 100 步（15:50）到第 140 步（15:58）之间下单，西岸的订单都从西岸的店出餐，东岸的订单都从东岸的店出餐。
    expect(batch.every(([tick]) => tick >= 100 && tick <= 140)).toBe(true);
    const west = batch.filter(([, shop]) => shop === TWIN_FERRIES_SHOPS.west);
    const east = batch.filter(([, shop]) => shop === TWIN_FERRIES_SHOPS.east);
    expect([west.length, east.length]).toEqual([6, 6]);
    expect(west.every(([, , building]) => buildings[building]!.district === 0)).toBe(true);
    expect(east.every(([, , building]) => buildings[building]!.district === 1)).toBe(true);
    expect(new Set(west.map(([, , building]) => building)).size).toBe(6);
    expect(new Set(east.map(([, , building]) => building)).size).toBe(6);
    // 渡口取件点在河的两岸：老街的店在河的这一侧，集市的店在河的另一侧。
    expect([shops[TWIN_FERRIES_SHOPS.west]!.district, shops[TWIN_FERRIES_SHOPS.east]!.district]).toEqual([0, 1]);
    expect(batch.every(([, , , , prep]) => prep >= 40 && prep <= 100)).toBe(true);
    // 普通单在两批的承诺时间之后才下，不影响两批。
    const lastBatch = Math.max(...batch.map(([tick]) => tick));
    expect(ordinary.every(([tick]) => tick >= lastBatch + PROMISE_STEPS)).toBe(true);
    expect(ordinary.every(([tick, shop, building]) => tick > 0 && shopOpen[shop] === true && buildings[building]!.district !== 2)).toBe(true);
    const { startStep, endStep, goals } = TWIN_FERRIES_CHALLENGE;
    expect(endStep - startStep).toBe(861);
    expect((endStep - startStep) / 10).toBeLessThanOrEqual(3 * 60);
    expect(endStep).toBe(startStep + ordinary[ordinary.length - 1]![0] + PROMISE_STEPS + 1);
    // 两个目标同一步判定，按送往的片区计分，只算两批订单，晚于两批最后一单的承诺时间，早于整班结束。
    expect(goals.map(({ key, district, target, orderSpan, scoreStep, cutoff }) => [key, district, target, orderSpan.start, orderSpan.end, scoreStep, cutoff])).toEqual([
      [WEST, 0, 60, 1900, 1941, 2460, 2460], [EAST, 1, 60, 1900, 1941, 2460, 2460],
    ]);
    expect(goals[0].scoreStep).toBeGreaterThan(startStep + lastBatch + PROMISE_STEPS);
    expect(goals[0].scoreStep).toBeLessThan(endStep);
    // 地图上标出两批订单送往的 12 栋楼。
    expect(challengeDeliveryHotspots(TWIN_FERRIES_CHALLENGE)).toEqual([...new Set(batch.map(([, , building]) => building))]);
    expect(challengeDeliveryHotspots(TWIN_FERRIES_CHALLENGE)).toHaveLength(12);
  });

  it('开班前只能在候选屋顶上建站、给大屋顶的站加停机位、给新站配飞机，其余命令一律不开放', () => {
    const challenge = createTwinFerriesChallenge();
    const { state } = challenge;
    // 候选屋顶：老街的小屋顶 1，集市的小屋顶 3 和 5，老街的大屋顶 2，集市的大屋顶 4。
    expect(TWIN_FERRIES_ROOFS).toEqual({ west: [1], east: [3, 5], big: [2, 4] });
    const roofs = mapForCity('waterTown').roofs;
    expect([1, 3, 5].map((roof) => roofs[roof]!.size)).toEqual(['small', 'medium', 'small']);
    expect([2, 4].map((roof) => roofs[roof]!.size)).toEqual(['large', 'large']);
    for (const roof of [1, 2, 3, 4, 5]) expect(challenge.commandAllowed({ type: 'buildStation', roof })).toBe(true);
    // 基础站的屋顶、没开通的大学城屋顶和不存在的屋顶不能建。
    for (const roof of [0, 6, 7, 8, 9, -1, 1.5]) {
      expect(challenge.commandAllowed({ type: 'buildStation', roof })).toBe(false);
      expect(challenge.command({ type: 'buildStation', roof })).toMatchObject({ ok: false, reason: 'unknownCommand' });
    }
    for (const action of [
      { type: 'buildLandingPad', roof: 1 }, { type: 'buyBay', station: TWIN_FERRIES_BASE_STATION }, { type: 'buyDrone', station: TWIN_FERRIES_BASE_STATION },
      { type: 'buyDrone', station: 1 }, { type: 'upgradeGate', station: 0 }, { type: 'buyDoubleBox' }, { type: 'hireDispatcher' },
      { type: 'setRules', rules: { select: 'fifo' } }, { type: 'setRules', rules: { zone: 'strict' } }, { type: 'openDistrict', district: 2 },
      { type: 'prioritizeOrder', order: 0 }, { type: 'refundDrone', drone: 0 }, { type: 'refundStation', station: 0 }, { type: 'extendStation', station: 0, roof: 1 },
    ] as const satisfies readonly Command[]) {
      expect(challenge.commandAllowed(action)).toBe(false);
      expect(challenge.command(action)).toMatchObject({ ok: false, reason: 'unknownCommand' });
    }
    // 小屋顶的站只有开站自带的两个停机位：不能加停机位，最多两架。
    const west = command(challenge, { type: 'buildStation', roof: 1 });
    expect(west).toBe(1);
    expect(challenge.commandAllowed({ type: 'buyBay', station: west })).toBe(false);
    command(challenge, { type: 'buyDrone', station: west });
    command(challenge, { type: 'buyDrone', station: west });
    expect(challenge.commandAllowed({ type: 'buyDrone', station: west })).toBe(false);
    expect(fleetOf(state, west)).toBe(2);
    // 每个角色最多建一处：西岸有了就不能再建西岸，东岸两块小屋顶只能选一块，大屋顶两块也只能选一块。
    expect(challenge.commandAllowed({ type: 'buildStation', roof: 1 })).toBe(false);
    const east = command(challenge, { type: 'buildStation', roof: 5 });
    expect(challenge.commandAllowed({ type: 'buildStation', roof: 3 })).toBe(false);
    // 合计最多两处站：两岸各建之后，大屋顶也不能再建。
    for (const roof of [2, 3, 4]) expect(challenge.commandAllowed({ type: 'buildStation', roof })).toBe(false);
    expect(challenge.commandAllowed({ type: 'buyBay', station: east })).toBe(false);
    expect(challenge.view().twinFerries).toMatchObject({ kind: 'split', drones: 2, droneCap: 4 });
    expect(challenge.view().twinFerries!.sites.map(({ station, roof, role, bays, drones }) => [station, roof, role, bays, drones])).toEqual([
      [1, 1, 'west', 2, 2], [2, 5, 'east', 2, 0],
    ]);
    // 开班之后什么也不能做。
    challenge.start();
    const before = hashState(state);
    expect(challenge.commandAllowed({ type: 'buyDrone', station: east })).toBe(false);
    expect(challenge.command({ type: 'buyDrone', station: east })).toMatchObject({ ok: false });
    expect(hashState(state)).toBe(before);
  });

  it('大屋顶的站可以加停机位到四个、配到四架，加上小屋顶的站合计只能配三架', () => {
    const challenge = createTwinFerriesChallenge();
    const { state } = challenge;
    const big = command(challenge, { type: 'buildStation', roof: 2 });
    expect(state.stations[big]!.bays).toBe(2);
    for (let drones = 1; drones <= 4; drones++) {
      if (drones > 2) {
        // 停机位满了，核心拒绝再配飞机，先加一个停机位。
        expect(challenge.command({ type: 'buyDrone', station: big })).toMatchObject({ ok: false, reason: 'fleetFull' });
        command(challenge, { type: 'buyBay', station: big });
      }
      expect(challenge.commandAllowed({ type: 'buyDrone', station: big })).toBe(true);
      command(challenge, { type: 'buyDrone', station: big });
    }
    expect([state.stations[big]!.bays, fleetOf(state, big)]).toEqual([4, 4]);
    expect(challenge.commandAllowed({ type: 'buyBay', station: big })).toBe(false);
    expect(challenge.commandAllowed({ type: 'buyDrone', station: big })).toBe(false);
    expect(challenge.view().twinFerries).toMatchObject({ kind: 'central', drones: 4, droneCap: 4 });
    // 已经配了四架，再建小屋顶的站合计就超过三架，所以不能建；配了三架还能建。
    expect(challenge.commandAllowed({ type: 'buildStation', roof: 5 })).toBe(false);
    const mixed = createTwinFerriesChallenge();
    const bigThree = command(mixed, { type: 'buildStation', roof: 4 });
    for (let drones = 1; drones <= 3; drones++) {
      if (drones > 2) command(mixed, { type: 'buyBay', station: bigThree });
      command(mixed, { type: 'buyDrone', station: bigThree });
    }
    expect(mixed.commandAllowed({ type: 'buildStation', roof: 1 })).toBe(true);
    const small = command(mixed, { type: 'buildStation', roof: 1 });
    expect(mixed.view().twinFerries).toMatchObject({ kind: 'mixed', drones: 3, droneCap: 3 });
    expect(mixed.commandAllowed({ type: 'buyDrone', station: small })).toBe(false);
    expect(mixed.commandAllowed({ type: 'buyDrone', station: bigThree })).toBe(false);
    // 小屋顶先建、先配一架，大屋顶再建：两处合计三架，大屋顶最多再配两架。
    const split = createTwinFerriesChallenge();
    const first = command(split, { type: 'buildStation', roof: 3 });
    command(split, { type: 'buyDrone', station: first });
    const second = command(split, { type: 'buildStation', roof: 4 });
    expect(split.view().twinFerries).toMatchObject({ kind: 'mixed', drones: 1, droneCap: 3 });
    for (let drones = 1; drones <= 2; drones++) command(split, { type: 'buyDrone', station: second });
    expect(split.commandAllowed({ type: 'buyDrone', station: second })).toBe(false);
    expect(split.commandAllowed({ type: 'buyDrone', station: first })).toBe(false);
  });

  it('准备预算 ¥2651 刚好够最贵的一种建法：建站一座比一座贵，所以先建哪块屋顶影响价格，预算够每一种做法的任一建站顺序', () => {
    const challenge = createTwinFerriesChallenge();
    const { state } = challenge;
    // 第二座站 330 乘屋顶系数，第三座站 1900 乘屋顶系数。
    expect([1, 2, 3, 4, 5].map((roof) => quoteCommand(state, { type: 'buildStation', roof }).price)).toEqual([251, 356, 317, 366, 297]);
    command(challenge, { type: 'buildStation', roof: 5 });
    expect([1, 2, 3, 4].map((roof) => quoteCommand(state, { type: 'buildStation', roof }).price)).toEqual([1444, 2052, 1824, 2109]);
    expect(challenge.view()).toMatchObject({ spent: 297, remainingBudget: 2354 });
    // 最贵的一种：先建东岸小屋顶 3（317），再建大屋顶 4（2109），配两架加一架（225），合计 2651，一分不剩。
    const dearest = createTwinFerriesChallenge();
    build(dearest, [[3, 1], [4, 2]]);
    expect(dearest.view().remainingBudget).toBe(2651 - 317 - 2109 - 75 - 150);
    expect(dearest.view().remainingBudget).toBe(0);
    expect(dearest.commandAllowed({ type: 'buyDrone', station: 2 })).toBe(false);
    // 41 种做法每一种都买得起，两处站的先后顺序反过来也买得起，花费随先后只会更高。
    for (const [spec] of MATRIX) {
      const forward = createTwinFerriesChallenge();
      build(forward, spec);
      expect(forward.view().remainingBudget).toBeGreaterThanOrEqual(0);
      if (spec.length === 2) {
        const reversed = createTwinFerriesChallenge();
        build(reversed, [spec[1]!, spec[0]!]);
        expect(reversed.view().remainingBudget).toBeGreaterThanOrEqual(0);
        expect(reversed.view().spent).toBeGreaterThanOrEqual(forward.view().spent);
      }
    }
    // 配满的做法花费：各配 2041，集中 929，混合 2291。
    const spent = (spec: Spec) => { const c = createTwinFerriesChallenge(); build(c, spec); return c.view().spent; };
    expect([spent(SPLIT), spent(CENTRAL), spent(STRETCH)]).toEqual([2041, 929, 2291]);
  });
});

describe('站点的角色和做法的归类', () => {
  it('屋顶按角色分：老街小屋顶是西岸，集市的小屋顶是东岸，两块大屋顶建大屋顶的站，基础站的屋顶和大学城的屋顶不是候选', () => {
    expect(Array.from({ length: 9 }, (_, roof) => twinFerriesRole(roof))).toEqual([null, 'west', 'big', 'east', 'big', 'east', null, null, null]);
    const { roofs } = mapForCity('waterTown');
    expect(TWIN_FERRIES_ROOFS.west.concat(TWIN_FERRIES_ROOFS.east).every((roof) => roofs[roof]!.size !== 'large')).toBe(true);
    expect(TWIN_FERRIES_ROOFS.big.every((roof) => roofs[roof]!.size === 'large')).toBe(true);
    // 西岸的屋顶在老街，东岸的在集市，大屋顶一块在老街一块在集市。
    expect(TWIN_FERRIES_ROOFS.west.map((roof) => roofs[roof]!.district)).toEqual([0]);
    expect(TWIN_FERRIES_ROOFS.east.map((roof) => roofs[roof]!.district)).toEqual([1, 1]);
    expect(TWIN_FERRIES_ROOFS.big.map((roof) => roofs[roof]!.district)).toEqual([0, 1]);
  });

  it('做法按建了哪几处归类，合计能配的飞机数只有大屋顶加小屋顶是三架', () => {
    const site = (role: TwinFerriesRole) => ({ station: 1, roof: 0, role, bays: 2, drones: 0 });
    expect([
      twinFerriesKind([]), twinFerriesKind([site('west')]), twinFerriesKind([site('east'), site('west')]),
      twinFerriesKind([site('big')]), twinFerriesKind([site('big'), site('east')]), twinFerriesKind([site('west'), site('big')]),
    ]).toEqual(['none', 'single', 'split', 'central', 'mixed', 'mixed']);
    expect((['none', 'single', 'split', 'central', 'mixed'] as const).map(twinFerriesKindCap)).toEqual([4, 4, 4, 4, 3]);
    // 界面从会话里读到的和上面一致，建站先后不改归类。
    const challenge = createTwinFerriesChallenge();
    build(challenge, [[5, 1], [2, 2]]);
    expect(challenge.view().twinFerries).toMatchObject({ kind: 'mixed', drones: 3, droneCap: 3 });
    expect(challenge.view().twinFerries!.sites.map(({ role }) => role)).toEqual(['east', 'big']);
  });
});

describe('逐种做法的结果', () => {
  it.each(MATRIX.map(([spec, signatureText]) => [name(spec), spec, signatureText] as const))('%s', (_, spec, expected) => {
    const challenge = played(spec);
    expect(signature(challenge)).toBe(expected);
    const view = challenge.view();
    // 每批 6 单，至少准时 4 单，判定时每张订单都已有结局，整班结束，17 张订单全部下过。
    expect(view.goals.map(({ result }) => [result!.n, result!.required, result!.pending])).toEqual([[6, 4, 0], [6, 4, 0]]);
    expect(view.phase).toBe('complete');
    expect(challenge.state.orders).toHaveLength(TWIN_FERRIES_TRAFFIC.length);
    expect(challenge.state.step).toBe(TWIN_FERRIES_CHALLENGE.endStep);
  });

  it('订单表在每种做法下都一样', () => {
    const fingerprints = new Set<string>();
    for (const [spec] of MATRIX) {
      const traffic = played(spec).state.orders.map((order) => [order.tOrder, order.merchant, order.building, order.prepDone, order.portion]);
      fingerprints.add(createHash('sha256').update(JSON.stringify(traffic)).digest('hex'));
    }
    expect([...fingerprints]).toEqual(['231c873d369cdf6a0ee915e51f7fdc811e1be607d8523d1922599762e12d9788']);
  });

  it('同样的做法两次结果逐张订单相同，两处站的建站先后不影响结果', () => {
    for (const spec of [NOTHING, SPLIT, CENTRAL, STRETCH] as const) {
      const [a, b] = [played(spec), play(spec)];
      const rows = (challenge: TwinFerriesChallenge) => challenge.state.orders.map((order) => [
        order.id, order.tOrder, order.merchant, order.building, order.tAssign, order.tPick, order.tDeliver, order.tCancel, order.drone, order.status,
      ]);
      expect(rows(a)).toEqual(rows(b));
      expect(a.view()).toEqual(b.view());
      expect(hashState(a.state)).toBe(hashState(b.state));
    }
    for (const spec of MATRIX.map(([candidate]) => candidate).filter((candidate) => candidate.length === 2)) {
      const reversed = play([spec[1]!, spec[0]!]);
      expect(signature(reversed)).toBe(signature(played(spec)));
      const times = (challenge: TwinFerriesChallenge) => challenge.state.orders.map((order) => [order.id, order.tAssign, order.tPick, order.tDeliver, order.tCancel]);
      expect(times(reversed)).toEqual(times(played(spec)));
    }
  });
});

describe('校准要求', () => {
  const results = MATRIX.map(([spec, text]) => {
    const [west, east, flags] = text.split('|') as [string, string, string];
    return {
      spec, name: name(spec), kind: kindOfSpec(spec), roofs: spec.map(([roof]) => roof),
      west: Number(west.split('/')[0]), east: Number(east.split('/')[0]), passed: flags[0] === 'P', stretch: flags[1] === 'S',
    };
  });
  type Row = (typeof results)[number];
  const result = (spec: Spec) => results.find((row) => JSON.stringify(row.spec) === JSON.stringify(spec))!;
  /** a 在两岸上都不差于 b。 */
  const covers = (a: Row, b: Row) => a.west >= b.west && a.east >= b.east;
  const maxOf = (rows: readonly Row[], pick: (row: Row) => number) => Math.max(...rows.map(pick));
  const splitPassing = results.filter(({ kind, passed }) => kind === 'split' && passed);
  // 集中指老街一侧的大屋顶 2。
  const centralPassing = results.filter(({ kind, roofs, passed }) => kind === 'central' && roofs[0] === 2 && passed);

  it('要求 1：两岸各配和集中都有能通关的做法', () => {
    expect(splitPassing.map(({ name: label }) => label)).toEqual(['各配 东5×2 西1×2']);
    expect(centralPassing.map(({ name: label }) => label)).toEqual(['集中 大2×3', '集中 大2×4']);
    for (const spec of [SPLIT, CENTRAL]) expect(played(spec).view()).toMatchObject({ passed: true, stretch: false });
  });

  it('要求 2：两岸各配最好的通关结果在东岸严格更好，集中最好的在西岸严格更好，集中的东岸正好贴线 4/6，两者互不压过', () => {
    const [westOfSplit, eastOfSplit] = [maxOf(splitPassing, ({ west }) => west), maxOf(splitPassing, ({ east }) => east)];
    const [westOfCentral, eastOfCentral] = [maxOf(centralPassing, ({ west }) => west), maxOf(centralPassing, ({ east }) => east)];
    expect([westOfSplit, eastOfSplit]).toEqual([5, 5]);
    expect([westOfCentral, eastOfCentral]).toEqual([6, 4]);
    expect(eastOfSplit).toBeGreaterThan(eastOfCentral);
    expect(westOfCentral).toBeGreaterThan(westOfSplit);
    // 集中的每一种通关做法，东岸都正好是通关线 4/6，官方成绩里是「刚好达标」。
    expect(centralPassing.map(({ east }) => east)).toEqual([4, 4]);
    expect(played(CENTRAL).view().goals[1]!.result).toMatchObject({ onTime: 4, required: 4, shortfall: 0, passed: true });
    // 各取最好的一种（各配取东岸最多的，集中取西岸最多的），谁也没有在两岸上都不差于对方。
    const [bestSplit, bestCentral] = [result(SPLIT), result(CENTRAL)];
    expect(covers(bestSplit, bestCentral)).toBe(false);
    expect(covers(bestCentral, bestSplit)).toBe(false);
    // 集中的任何一种通关做法都不压过最好的各配，各配的任何一种通关做法也不压过最好的集中。
    expect(centralPassing.some((row) => covers(row, bestSplit))).toBe(false);
    expect(splitPassing.some((row) => covers(row, bestCentral))).toBe(false);
  });

  it('要求 3：有一种做法进阶，两批都 6/6，是大屋顶 2 配两架加东岸小屋顶 5 配一架', () => {
    expect(results.filter(({ stretch }) => stretch).map(({ spec }) => spec)).toEqual([STRETCH]);
    expect(played(STRETCH).view()).toMatchObject({ passed: true, stretch: true });
    expect(played(STRETCH).view().twinFerries).toMatchObject({ kind: 'mixed', drones: 3, droneCap: 3 });
    for (const row of results) expect(row.stretch).toBe(row.west === 6 && row.east === 6);
    // 进阶的做法比各配和集中都贵。
    expect(played(STRETCH).view().spent).toBeGreaterThan(played(SPLIT).view().spent);
  });

  it('要求 4：通关而没进阶的做法里，没有一种在两项上都不差于其余所有通关做法', () => {
    const ordinary = results.filter(({ passed, stretch }) => passed && !stretch);
    expect(ordinary.map(({ name: label }) => label)).toEqual([
      '集中 大2×3', '集中 大2×4', '各配 东5×2 西1×2', '混合 大2×2 西1×1', '混合 大2×2 东3×1',
    ]);
    expect(ordinary.filter((row) => ordinary.every((other) => covers(row, other)))).toEqual([]);
    // 西岸拿满的只有集中大屋顶 4 架，东岸拿满的只有大屋顶两架加东岸小屋顶 3。
    expect([maxOf(ordinary, ({ west }) => west), maxOf(ordinary, ({ east }) => east)]).toEqual([6, 6]);
    expect(ordinary.filter(({ west }) => west === 6).map(({ spec }) => spec)).toEqual([CENTRAL]);
    expect(ordinary.filter(({ east }) => east === 6).map(({ spec }) => spec)).toEqual([[[2, 2], [3, 1]]]);
  });

  it('要求 5：什么都不做、只建一处小屋顶的站，都通不了关', () => {
    const view = played(NOTHING).view();
    expect(view).toMatchObject({ passed: false, stretch: false });
    expect(view.goals.map(({ result: score }) => score!.passed)).toEqual([false, false]);
    expect(view.goals.map(({ result: score }) => score!.onTime)).toEqual([2, 1]);
    // 两批都有没送到的订单，重试提示给出各自没送到的一批。
    expect(view.goals.map(({ missedCluster }) => missedCluster)).toEqual([
      { district: 0, orderSpan: { start: 1900, end: 1941 }, missed: 4 },
      { district: 1, orderSpan: { start: 1900, end: 1941 }, missed: 5 },
    ]);
    const single = results.filter(({ kind }) => kind === 'single');
    expect(single).toHaveLength(6);
    for (const row of single) expect(row.passed).toBe(false);
    expect(result(NOTHING).passed).toBe(false);
  });

  it('要求 6：重试提示成立。东岸的站换成离集市近的屋顶 5 就达标，西岸没达标时加上西岸小屋顶 1 的站就达标', () => {
    // 东岸：屋顶 3 配两架时东岸只有 3/6，换成屋顶 5 配两架是 5/6，西岸不变。
    const far = played(SPLIT_FAR).view();
    expect(far.goals.map(({ result: score }) => [score!.onTime, score!.passed])).toEqual([[5, true], [3, false]]);
    expect(far.goals[0]!.missedCluster).toBeNull();
    expect(far.goals[1]!.missedCluster).toMatchObject({ district: 1 });
    expect(played(SPLIT).view().goals.map(({ result: score }) => [score!.onTime, score!.passed])).toEqual([[5, true], [5, true]]);
    // 西岸：大屋顶 2 配两架时西岸只有 3/6，加上西岸小屋顶 1 配一架的站是 4/6，东岸仍是 4/6。
    const without = played(CENTRAL_TWO).view();
    expect(without.goals.map(({ result: score }) => [score!.onTime, score!.passed])).toEqual([[3, false], [4, true]]);
    expect(without.goals[0]!.missedCluster).toMatchObject({ district: 0 });
    expect(played(WEST_ADDED).view()).toMatchObject({ passed: true });
    expect(played(WEST_ADDED).view().goals.map(({ result: score }) => [score!.onTime, score!.passed])).toEqual([[4, true], [4, true]]);
    // 在整张表里数：东岸换屋顶的成对做法，西岸加站的成对做法。
    const canonical = (spec: Spec) => JSON.stringify([...spec].sort((a, b) => a[0] - b[0]));
    const eastPairs = results.filter((row) => row.roofs.includes(3)).flatMap((row) => {
      const swapped = results.find((candidate) => canonical(candidate.spec) === canonical(row.spec.map(([roof, drones]): [number, number] => [roof === 3 ? 5 : roof, drones])))!;
      return row.east < 4 && swapped.east >= 4 ? [[row, swapped] as const] : [];
    });
    expect(eastPairs.map(([a, b]) => [a.name, b.name])).toEqual([['各配 东3×2 西1×2', '各配 东5×2 西1×2']]);
    const westPairs = results.filter((row) => !row.roofs.includes(1)).flatMap((row) => ([1, 2] as const).flatMap((drones) => {
      const added = results.find((candidate) => canonical(candidate.spec) === canonical([...row.spec, [1, drones]]));
      return added !== undefined && row.west < 4 && added.west >= 4 ? [[row, added] as const] : [];
    }));
    expect(westPairs.length).toBeGreaterThanOrEqual(1);
    expect(westPairs.map(([a, b]) => [a.name, b.name])).toContainEqual(['集中 大2×2', '混合 大2×2 西1×1']);
  });

  it('屋顶选错通不了关：东岸选了离集市远的小屋顶，或者集中选了离两个渡口都远的大屋顶 4', () => {
    expect(played(SPLIT_FAR).view()).toMatchObject({ passed: false });
    expect(played(CENTRAL_FAR).view()).toMatchObject({ passed: false });
    for (const row of results.filter(({ kind, roofs }) => kind === 'central' && roofs[0] === 4)) expect(row.passed).toBe(false);
    // 大屋顶 4 在东岸北边，离老街的渡口远，西岸那一批比大屋顶 2 少。
    expect(result(CENTRAL_FAR).west).toBeLessThan(result(CENTRAL).west);
  });

  it('通关的做法一共 6 种，配得少的通不了，进阶的 1 种', () => {
    expect(results.filter(({ passed }) => passed).map(({ name: label }) => label)).toEqual([
      '集中 大2×3', '集中 大2×4', '各配 东5×2 西1×2', '混合 大2×2 西1×1', '混合 大2×2 东3×1', '混合 大2×2 东5×1',
    ]);
    expect(results.filter(({ stretch }) => stretch)).toHaveLength(1);
    expect(MATRIX).toHaveLength(41);
  });

  it('同样的做法，花费高的做法不一定更好：集中最便宜，各配和混合贵一倍多', () => {
    const spent = (spec: Spec) => played(spec).view().spent;
    expect(spent(CENTRAL)).toBeLessThan(spent(SPLIT));
    expect(spent(SPLIT)).toBeLessThan(spent(STRETCH));
  });
});

describe('目标的判定线', () => {
  it('每批至少准时 4 单通关，两批的 6 单都准时才进阶，两个目标一样', () => {
    const score = (onTime: number) => ({ n: 6, onTime, late: 6 - onTime, cancelled: 0, pending: 0 });
    const [west, east] = TWIN_FERRIES_CHALLENGE.goals;
    expect([west.key, east.key]).toEqual([WEST, EAST]);
    expect(east.target).toBe(west.target);
    expect(gradeDoublePeakTarget(score(3), west.target)).toMatchObject({ required: 4, shortfall: 1, passed: false });
    expect(gradeDoublePeakTarget(score(4), west.target)).toMatchObject({ required: 4, shortfall: 0, passed: true });
    expect(gradeDoublePeakTarget(score(5), TWIN_FERRIES_CHALLENGE.stretchTarget)).toMatchObject({ required: 6, shortfall: 1, passed: false });
    expect(gradeDoublePeakTarget(score(6), TWIN_FERRIES_CHALLENGE.stretchTarget)).toMatchObject({ required: 6, shortfall: 0, passed: true });
    expect(TWIN_FERRIES_CHALLENGE.goals.some((goal) => 'stretchTarget' in goal)).toBe(false);
  });

  it('两批在同一步判定，判定之前看不到成绩，判定时两批的每张订单都已有结局，后面的普通单不改成绩', () => {
    const challenge = createTwinFerriesChallenge();
    build(challenge, SPLIT);
    challenge.start();
    advanceTo(challenge, 2459);
    expect(challenge.view().goals.map(({ result }) => result)).toEqual([null, null]);
    challenge.step();
    const judged = challenge.view().goals.map(({ result }) => result);
    expect(judged.map((result) => [result!.onTime, result!.late, result!.cancelled, result!.pending])).toEqual([[5, 1, 0, 0], [5, 1, 0, 0]]);
    expect(challenge.phase()).toBe('running');
    advanceTo(challenge, TWIN_FERRIES_CHALLENGE.endStep);
    expect(challenge.view().goals.map(({ result }) => result)).toEqual(judged);
    expect(challenge.phase()).toBe('complete');
  });
});

describe('经营模式不受影响', () => {
  it('这一关的建站和飞行不留下全局状态：经营局面的逐步哈希与先后顺序无关', () => {
    const hashes = (): string[] => {
      const state = createState({ mode: 'campaign', seed: 11 });
      const out: string[] = [];
      for (let i = 0; i < 400; i++) {
        step(state);
        if (i % 100 === 99) out.push(hashState(state));
      }
      return out;
    };
    const before = hashes();
    play(STRETCH);
    expect(hashes()).toEqual(before);
    // 水乡的经营局面也一样。
    const water = (): string[] => {
      const state = createState({ mode: 'campaign', city: 'waterTown', seed: 11 });
      const out: string[] = [];
      for (let i = 0; i < 400; i++) {
        step(state);
        if (i % 100 === 99) out.push(hashState(state));
      }
      return out;
    };
    const waterBefore = water();
    play(SPLIT);
    expect(water()).toEqual(waterBefore);
  });

  it('这一关的会话里没有片区活动和借机，别的关卡的会话里也没有双渡口的站', () => {
    const challenge = createTwinFerriesChallenge();
    challenge.start();
    expect(challenge.state.campaign!.districtActivity).toBeUndefined();
    expect(challenge.view().eastTrains).toBeNull();
    expect(createState({ mode: 'campaign', city: 'waterTown', seed: 3 }).stations).toHaveLength(1);
  });
});
