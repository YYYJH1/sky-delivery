// 更换订单组：编号 0 逐张不变，别的编号由关卡的种子和编号派生出稳定的订单，固定的部分不变，每个统计时段里的订单数不变，
// 可用编号的表和两条跳过规则（太容易的跳过，太难的跳过）。
import { describe, expect, it } from 'vitest';
import {
  CHALLENGES, EAST_TRAINS_CHALLENGE, FIRST_SHIFT_CHALLENGE, MEAL_RUSH_CHALLENGE, PLAZA_GROUND_CHALLENGE, TWIN_FERRIES_CHALLENGE, VALLEY_NIGHT_CHALLENGE,
  createChallenge, createEastTrainsChallenge, createFirstShiftChallenge, createPlazaGroundChallenge, createTwinFerriesChallenge, createValleyNightChallenge,
} from '../src/app/challenge.ts';
import { CHALLENGE_ORDER_NUMBERS } from '../src/app/challenge-order-numbers.ts';
import {
  CANDIDATE_LIMIT, MAX_ORDER_NUMBER, ORIGINAL_ORDERS, availableOrders, candidateOrders, challengeTraffic, isOrderNumber, nextOrderNumber, orderSeed, skipReason,
} from '../src/app/challenge-orders.ts';
import {
  EAST_TRAINS_TRAFFIC, FIRST_SHIFT_TRAFFIC, DOUBLE_PEAK_TRAFFIC, MEAL_RUSH_TRAFFIC, PLAZA_GROUND_TRAFFIC, PLAZA_RELAY_TRAFFIC, RAIN_SHIFT_TRAFFIC,
  TWIN_FERRIES_BATCH_ORDERS, TWIN_FERRIES_TRAFFIC, VALLEY_NIGHT_TRAFFIC, WATER_MARKET_TRAFFIC,
} from '../src/app/challenge-traffic.ts';
import type { ChallengeArrival } from '../src/app/challenge-traffic.ts';
import { PLAZA_GROUND_DROP } from '../src/app/plaza-ground.ts';
import { TWIN_FERRIES_SHOPS } from '../src/app/twin-ferries.ts';
import { GROUP_MEAL_LINE, hashState } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { STAGE_APPROACHES, runAll } from './challenge-approaches.ts';

/** 十个题面的会话共有的部分。 */
interface Session {
  readonly orders: number;
  readonly definition: { readonly startStep: number };
  readonly state: SimState;
  start(): void;
  step(): void;
  phase(): string;
  view(): { readonly goals: readonly { readonly result: { readonly n: number; readonly onTime: number } | null }[] };
}

interface Stage {
  readonly id: string;
  readonly original: readonly ChallengeArrival[];
  readonly make: (orders?: number) => Session;
}

const asSession = (challenge: unknown): Session => challenge as Session;
/** 十个题面：六关、老街首班、双渡口、广场地面配送和谷地夜市。 */
const STAGES: readonly Stage[] = [
  { id: 'first-shift', original: FIRST_SHIFT_TRAFFIC, make: (orders = 0) => asSession(createFirstShiftChallenge({ orders })) },
  { id: 'double-peak', original: DOUBLE_PEAK_TRAFFIC, make: (orders = 0) => asSession(createChallenge('double-peak', { orders })) },
  { id: 'water-market', original: WATER_MARKET_TRAFFIC, make: (orders = 0) => asSession(createChallenge('water-market', { orders })) },
  { id: 'rain-shift', original: RAIN_SHIFT_TRAFFIC, make: (orders = 0) => asSession(createChallenge('rain-shift', { orders })) },
  { id: 'meal-rush', original: MEAL_RUSH_TRAFFIC, make: (orders = 0) => asSession(createChallenge('meal-rush', { orders })) },
  { id: 'plaza-relay', original: PLAZA_RELAY_TRAFFIC, make: (orders = 0) => asSession(createChallenge('plaza-relay', { orders })) },
  { id: 'east-trains', original: EAST_TRAINS_TRAFFIC, make: (orders = 0) => asSession(createEastTrainsChallenge({ orders })) },
  { id: 'twin-ferries', original: TWIN_FERRIES_TRAFFIC, make: (orders = 0) => asSession(createTwinFerriesChallenge({ orders })) },
  { id: 'plaza-ground', original: PLAZA_GROUND_TRAFFIC, make: (orders = 0) => asSession(createPlazaGroundChallenge({ orders })) },
  { id: 'valley-night', original: VALLEY_NIGHT_TRAFFIC, make: (orders = 0) => asSession(createValleyNightChallenge({ orders })) },
];
/** 订单骨架保持不变的几关：每个目标的订单数都和原来一样。 */
const SKELETON = ['first-shift', 'plaza-relay', 'east-trains', 'twin-ferries', 'plaza-ground', 'valley-night'];
const SAMPLE = [1234, 4821, 9999, 1000];

function traffic(stage: Stage, orders: number): readonly ChallengeArrival[] {
  const { definition, state } = stage.make();
  return challengeTraffic(definition as never, stage.original, state, orders);
}

/** 开局的配置（不买、不换卡）跑完一班，返回各目标的成绩。 */
function startConfig(stage: Stage, orders: number): { readonly n: number[]; readonly onTime: number } {
  const challenge = stage.make(orders);
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  const goals = challenge.view().goals;
  return { n: goals.map((goal) => goal.result!.n), onTime: goals.reduce((sum, goal) => sum + goal.result!.onTime, 0) };
}

describe('订单编号', () => {
  it('编号是 0 到 9999 的整数，0 是关卡原来的订单', () => {
    expect(ORIGINAL_ORDERS).toBe(0);
    expect(MAX_ORDER_NUMBER).toBe(9999);
    for (const ok of [0, 1, 4821, 9999]) expect(isOrderNumber(ok)).toBe(true);
    for (const bad of [-1, 10000, 1.5, Number.NaN, '4821', null, undefined]) expect(isOrderNumber(bad)).toBe(false);
  });

  it('关卡的种子和编号混成新种子：同样的输入同样的结果，换关或换编号结果不同', () => {
    expect(orderSeed(524, 1)).toBe(-428545417);
    expect(orderSeed(524, 4821)).toBe(2007724682);
    expect(orderSeed(505, 4821)).toBe(-881716128);
    expect(orderSeed(601, 1234)).toBe(-401023052);
    const seeds = new Set<number>();
    for (const stage of [...CHALLENGES, FIRST_SHIFT_CHALLENGE, TWIN_FERRIES_CHALLENGE, PLAZA_GROUND_CHALLENGE, VALLEY_NIGHT_CHALLENGE]) {
      for (const orders of [0, 1, 2, 4821]) seeds.add(orderSeed(stage.seed, orders));
    }
    expect(seeds.size).toBe(10 * 4);
  });

  it('不是整数或超出范围的编号，创建会话时报错', () => {
    expect(() => createChallenge('double-peak', { orders: -1 })).toThrow(RangeError);
    expect(() => createChallenge('double-peak', { orders: MAX_ORDER_NUMBER + 1 })).toThrow(RangeError);
    expect(() => createFirstShiftChallenge({ orders: 1.5 })).toThrow(RangeError);
  });
});

describe('编号 0 就是原来的订单，逐张不变', () => {
  it.each(STAGES.map((stage) => [stage.id, stage] as const))('%s：返回原来的订单表本身，会话的编号是 0', (_, stage) => {
    expect(traffic(stage, 0)).toBe(stage.original);
    expect(stage.make().orders).toBe(0);
    expect(stage.make(0).orders).toBe(0);
  });

  it.each(STAGES.map((stage) => [stage.id, stage] as const))('%s：不写编号和写编号 0 跑出同样的结果', (_, stage) => {
    const finish = (challenge: Session) => {
      challenge.start();
      while (challenge.phase() === 'running') challenge.step();
      return { hash: hashState(challenge.state), orders: challenge.state.orders.length, goals: challenge.view().goals.map((goal) => goal.result) };
    };
    expect(finish(stage.make(0))).toEqual(finish(stage.make()));
  });

  it('换过编号的会话不改动原来的订单表', () => {
    const before = JSON.stringify(STAGES.map((stage) => stage.original));
    for (const stage of STAGES) {
      stage.make(4821).start();
      traffic(stage, 1234);
    }
    expect(JSON.stringify(STAGES.map((stage) => stage.original))).toBe(before);
  });
});

describe('别的编号：由关卡的种子和编号派生，同一个编号总是同样的订单', () => {
  it.each(STAGES.map((stage) => [stage.id, stage] as const))('%s：两次生成逐张相同，不同的编号订单不同', (_, stage) => {
    const first = traffic(stage, 4821);
    expect(traffic(stage, 4821)).toEqual(first);
    expect(first).not.toBe(stage.original);
    const seen = new Set([JSON.stringify(stage.original)]);
    for (const orders of SAMPLE) seen.add(JSON.stringify(traffic(stage, orders)));
    expect(seen.size).toBe(1 + SAMPLE.length);
  });

  it.each(STAGES.map((stage) => [stage.id, stage] as const))('%s：会话按这个编号的订单运行，订单数和下单步与订单表一致', (_, stage) => {
    const table = traffic(stage, 4821);
    const challenge = stage.make(4821);
    expect(challenge.orders).toBe(4821);
    challenge.start();
    while (challenge.phase() === 'running') challenge.step();
    const placed = challenge.state.orders.map((order) => order.tOrder - challenge.definition.startStep);
    expect(placed).toEqual(table.map(([tick]) => tick));
  });

  it.each(STAGES.map((stage) => [stage.id, stage] as const))('%s：每张订单的店、楼、份量和出餐时间都合法，按下单步排好', (_, stage) => {
    const { state } = stage.make();
    const last = stage.original.reduce((latest, arrival) => Math.max(latest, arrival[0]), 0);
    for (const orders of SAMPLE) {
      const table = traffic(stage, orders);
      expect(table.length, `${orders}`).toBeGreaterThan(0);
      let previous = 0;
      for (const [tick, shop, building, portions, prep] of table) {
        expect(Number.isInteger(tick) && tick >= 0).toBe(true);
        expect(tick).toBeGreaterThanOrEqual(previous);
        previous = tick;
        expect(state.world.merchants[shop]).toBeDefined();
        expect(state.world.buildings[building]).toBeDefined();
        expect([1, 2]).toContain(portions);
        expect(prep).toBeGreaterThanOrEqual(35);
        expect(prep).toBeLessThanOrEqual(100);
        // 骨架不变的几关，整班的结束时刻按原表最晚的下单步定，新的下单步不晚于它
        if (SKELETON.includes(stage.id)) expect(tick).toBeLessThanOrEqual(last);
      }
    }
  });
});

describe('固定的部分不变', () => {
  const keep = (table: readonly ChallengeArrival[], matches: (arrival: ChallengeArrival) => boolean) => table.filter(matches);

  it('团餐交接：两批团餐的 24 份逐张不变，普通订单重新抽', () => {
    const stage = STAGES.find(({ id }) => id === 'meal-rush')!;
    const meals = keep(MEAL_RUSH_TRAFFIC, (arrival) => arrival[5] === GROUP_MEAL_LINE);
    expect(meals).toHaveLength(24);
    for (const orders of SAMPLE) {
      const table = traffic(stage, orders);
      expect(keep(table, (arrival) => arrival[5] === GROUP_MEAL_LINE)).toEqual(meals);
      expect(keep(table, (arrival) => arrival[5] !== GROUP_MEAL_LINE)).not.toEqual(keep(MEAL_RUSH_TRAFFIC, (arrival) => arrival[5] !== GROUP_MEAL_LINE));
    }
    expect(MEAL_RUSH_CHALLENGE.mealBatches.map((batch) => [batch.step, batch.count])).toEqual([[680, 12], [1080, 12]]);
  });

  it('东站两班车：两班车的 8 张列车单逐张不变，普通单重新抽', () => {
    const stage = STAGES.find(({ id }) => id === 'east-trains')!;
    const trains = keep(EAST_TRAINS_TRAFFIC, (arrival) => arrival[6] !== undefined);
    expect(trains).toHaveLength(8);
    for (const orders of SAMPLE) {
      const table = traffic(stage, orders);
      expect(keep(table, (arrival) => arrival[6] !== undefined)).toEqual(trains);
      expect(table).toHaveLength(EAST_TRAINS_TRAFFIC.length);
    }
    expect(EAST_TRAINS_CHALLENGE.goals[0].orderSpan.start - EAST_TRAINS_CHALLENGE.startStep).toBe(75);
  });

  it('东站两班车：普通单仍在原来的片区里，南岸的单仍由南岸的店出餐', () => {
    const stage = STAGES.find(({ id }) => id === 'east-trains')!;
    const { state } = stage.make();
    const districtOf = (arrival: ChallengeArrival) => state.world.buildings[arrival[2]]!.district;
    const ordinary = (table: readonly ChallengeArrival[]) => table.filter((arrival) => arrival[6] === undefined);
    const southShops = new Set(ordinary(EAST_TRAINS_TRAFFIC).filter((arrival) => districtOf(arrival) === 3).map((arrival) => arrival[1]));
    for (const orders of SAMPLE) {
      const table = ordinary(traffic(stage, orders));
      expect(table.map(districtOf).sort()).toEqual(ordinary(EAST_TRAINS_TRAFFIC).map(districtOf).sort());
      for (const arrival of table.filter((entry) => districtOf(entry) === 3)) expect(southShops.has(arrival[1])).toBe(true);
    }
  });

  it('广场地面配送：送往广场内收货点的 10 单都在限飞期间下单，其余订单不送往收货点', () => {
    const stage = STAGES.find(({ id }) => id === 'plaza-ground')!;
    const { start, end } = PLAZA_GROUND_CHALLENGE.airspace;
    const window = [start - PLAZA_GROUND_CHALLENGE.startStep, end - PLAZA_GROUND_CHALLENGE.startStep];
    for (const orders of SAMPLE) {
      const table = traffic(stage, orders);
      const inside = table.filter((arrival) => arrival[2] === PLAZA_GROUND_DROP.building);
      expect(inside).toHaveLength(10);
      for (const [tick, shop] of inside) {
        expect(tick).toBeGreaterThanOrEqual(window[0]!);
        expect(tick).toBeLessThan(window[1]!);
        expect(shop).toBe(19);
      }
      expect(table).toHaveLength(PLAZA_GROUND_TRAFFIC.length);
    }
  });

  it('谷地夜市：夜市内的 10 单都在限飞期间下单、取餐点和送达点都在限飞区里，夜宵单 8 张都送往东坡，别的订单不碰限飞区', () => {
    const stage = STAGES.find(({ id }) => id === 'valley-night')!;
    const { state } = stage.make();
    const { x0, y0, x1, y1, start, end } = VALLEY_NIGHT_CHALLENGE.airspace;
    const window = [start - VALLEY_NIGHT_CHALLENGE.startStep, end - VALLEY_NIGHT_CHALLENGE.startStep];
    const inArea = (p: { readonly x: number; readonly y: number }) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
    const touches = (arrival: ChallengeArrival) => inArea(state.world.merchants[arrival[1]]!) || inArea(state.world.buildings[arrival[2]]!);
    const east = (arrival: ChallengeArrival) => state.world.buildings[arrival[2]]!.district === 2;
    for (const orders of [0, ...SAMPLE]) {
      const table = traffic(stage, orders);
      const inside = table.filter(touches);
      expect(inside, `${orders}`).toHaveLength(10);
      for (const arrival of inside) {
        expect(arrival[0]).toBeGreaterThanOrEqual(window[0]!);
        expect(arrival[0]).toBeLessThan(window[1]!);
        expect(inArea(state.world.merchants[arrival[1]]!) && inArea(state.world.buildings[arrival[2]]!)).toBe(true);
      }
      expect(table.filter(east), `${orders}`).toHaveLength(8);
      expect(table.filter((arrival) => east(arrival) && touches(arrival))).toEqual([]);
      expect(table).toHaveLength(VALLEY_NIGHT_TRAFFIC.length);
    }
  });

  it('双渡口：两批各 6 单，下单步在原来的批次时段里，取餐的店不变，每一批的楼互不相同，西岸的楼在老街，东岸的楼在集市', () => {
    const stage = STAGES.find(({ id }) => id === 'twin-ferries')!;
    const { state } = stage.make();
    const span = [100, 141];
    for (const orders of SAMPLE) {
      const table = traffic(stage, orders);
      const batch = table.filter(([tick]) => tick >= span[0]! && tick < span[1]!);
      expect(batch).toHaveLength(TWIN_FERRIES_BATCH_ORDERS);
      for (const [shop, district] of [[TWIN_FERRIES_SHOPS.west, 0], [TWIN_FERRIES_SHOPS.east, 1]] as const) {
        const side = batch.filter((arrival) => arrival[1] === shop);
        expect(side).toHaveLength(6);
        expect(new Set(side.map((arrival) => arrival[2])).size).toBe(6);
        for (const arrival of side) expect(state.world.buildings[arrival[2]]!.district).toBe(district);
      }
      expect(table.length - batch.length).toBe(TWIN_FERRIES_TRAFFIC.length - TWIN_FERRIES_BATCH_ORDERS);
    }
  });

  it('老街首班：第一波 6 单送往离站最近的楼，第二波 6 单送往最远的楼，两波的楼互不相同', () => {
    const stage = STAGES.find(({ id }) => id === 'first-shift')!;
    for (const orders of SAMPLE) {
      const table = traffic(stage, orders);
      const first = table.filter(([tick]) => tick < 216);
      const second = table.filter(([tick]) => tick >= 505);
      expect(first).toHaveLength(6);
      expect(second).toHaveLength(6);
      const buildings = [...first, ...second].map((arrival) => arrival[2]);
      expect(new Set(buildings).size).toBe(12);
    }
  });
});

describe('每个目标统计的订单数不变', () => {
  it.each(SKELETON.map((id) => [id, STAGES.find((stage) => stage.id === id)!] as const))('%s：换过的订单里每个目标的订单数和原来一样', (_, stage) => {
    const original = startConfig(stage, 0).n;
    for (const orders of SAMPLE) expect(startConfig(stage, orders).n, `${orders}`).toEqual(original);
  });

  it('来单随机的几关，换过的订单里每个目标仍有订单可统计', () => {
    for (const id of ['double-peak', 'water-market', 'rain-shift', 'meal-rush']) {
      const stage = STAGES.find((candidate) => candidate.id === id)!;
      for (const orders of SAMPLE) expect(startConfig(stage, orders).n.every((n) => n > 0), `${id} ${orders}`).toBe(true);
    }
  });
});

describe('可用编号的表', () => {
  const stages = STAGES.map((stage) => stage.id);

  it('十个题面各有一张表，每张 64 个互不相同的四位编号，不含 0', () => {
    expect(Object.keys(CHALLENGE_ORDER_NUMBERS).sort()).toEqual([...stages].sort());
    for (const id of stages) {
      const table = CHALLENGE_ORDER_NUMBERS[id]!;
      expect(table, id).toHaveLength(64);
      expect(new Set(table).size).toBe(64);
      for (const orders of table) {
        expect(isOrderNumber(orders)).toBe(true);
        expect(orders).toBeGreaterThanOrEqual(1000);
      }
      expect(availableOrders(id)).toBe(table);
    }
  });

  it('表里的编号取自这一关的候选编号，次序不变，候选编号由关卡的种子抽出，前面的编号不随抽的个数变', () => {
    for (const stage of [...CHALLENGES, FIRST_SHIFT_CHALLENGE, TWIN_FERRIES_CHALLENGE, PLAZA_GROUND_CHALLENGE, VALLEY_NIGHT_CHALLENGE]) {
      const candidates = candidateOrders(stage.seed, CANDIDATE_LIMIT);
      expect(candidateOrders(stage.seed, CANDIDATE_LIMIT)).toEqual(candidates);
      expect(candidateOrders(stage.seed, 100)).toEqual(candidates.slice(0, 100));
      expect(new Set(candidates).size).toBe(CANDIDATE_LIMIT);
      const table = CHALLENGE_ORDER_NUMBERS[stage.id]!;
      let at = -1;
      for (const orders of table) {
        const found = candidates.indexOf(orders);
        expect(found, `${stage.id} ${orders}`).toBeGreaterThan(at);
        at = found;
      }
    }
  });

  it('更换订单组取表里的下一个编号，到头回到第一个，当前编号不在表里取第一个', () => {
    const table = CHALLENGE_ORDER_NUMBERS['double-peak']!;
    expect(nextOrderNumber('double-peak', 0)).toBe(table[0]);
    expect(nextOrderNumber('double-peak', 1)).toBe(table[0]);
    expect(nextOrderNumber('double-peak', table[0]!)).toBe(table[1]);
    expect(nextOrderNumber('double-peak', table.at(-1)!)).toBe(table[0]);
    expect(nextOrderNumber('no-such-stage', 0)).toBeNull();
    // 走一圈回到原处，64 个编号各出现一次
    const seen = new Set<number>();
    let current = 0;
    for (let i = 0; i < 64; i++) {
      current = nextOrderNumber('plaza-ground', current)!;
      seen.add(current);
    }
    expect(seen.size).toBe(64);
    expect(nextOrderNumber('plaza-ground', current)).toBe(CHALLENGE_ORDER_NUMBERS['plaza-ground']![0]);
  });

});

describe('两条跳过规则', () => {
  it('规则一：原来那套订单用开局配置通不了关，换过的订单用开局配置通了关，太容易，跳过', () => {
    expect(skipReason(false, true, true)).toBe('easy');
    expect(skipReason(false, true, false)).toBe('easy');
    expect(skipReason(false, false, true)).toBeNull();
  });

  it('规则一只管原来通不了关的关卡：原来用开局配置就能通关的关卡，换过的订单开局配置通不通关都不跳过', () => {
    expect(skipReason(true, true, true)).toBeNull();
    expect(skipReason(true, false, true)).toBeNull();
  });

  it('规则二：一种代表做法也通不了关，太难，跳过', () => {
    expect(skipReason(false, false, false)).toBe('hard');
    expect(skipReason(true, false, false)).toBe('hard');
  });

  it('每关至少三种做法（开局配置算一种），第一种是开局配置，其余的代表做法在编号 0 上都能通关', () => {
    expect(STAGE_APPROACHES.map(({ id }) => id)).toEqual(STAGES.map(({ id }) => id));
    for (const stage of STAGE_APPROACHES) {
      expect(stage.approaches.length, stage.id).toBeGreaterThanOrEqual(3);
      expect(stage.approaches[0]!.name).toBe('开局配置');
      const results = runAll(stage, 0);
      results.slice(1).forEach((result, index) => expect(result?.passed, `${stage.id}：${stage.approaches[index + 1]!.name}`).toBe(true));
    }
  });

  it('编号 0 用开局配置：只有广场地面配送能通关，其余九关都通不了关', () => {
    for (const stage of STAGE_APPROACHES) expect(runAll(stage, 0)[0]!.passed, stage.id).toBe(stage.id === 'plaza-ground');
  });

  it('表里的编号两条规则都满足：每个题面抽表里最前面和最后面各两个核对', () => {
    for (const stage of STAGE_APPROACHES) {
      const table = CHALLENGE_ORDER_NUMBERS[stage.id]!;
      const originalStartPassed = runAll(stage, 0)[0]!.passed;
      for (const orders of [...table.slice(0, 2), ...table.slice(-2)]) {
        const runs = runAll(stage, orders);
        expect(skipReason(originalStartPassed, runs[0]!.passed, runs.some((run) => run !== null && run.passed)), `${stage.id} ${orders}`).toBeNull();
        // 原来通不了关的关卡，换过的订单用开局配置也通不了关
        if (!originalStartPassed) expect(runs[0]!.passed, `${stage.id} ${orders}`).toBe(false);
        // 至少一种代表做法通关
        expect(runs.slice(1).some((run) => run !== null && run.passed), `${stage.id} ${orders}`).toBe(true);
      }
    }
  });

  it('被跳过的编号确实违反一条规则：每个题面抽候选里排在表尾之前、不在表里的前两个核对', () => {
    for (const stage of STAGE_APPROACHES) {
      const definition = [...CHALLENGES, FIRST_SHIFT_CHALLENGE, TWIN_FERRIES_CHALLENGE, PLAZA_GROUND_CHALLENGE, VALLEY_NIGHT_CHALLENGE].find(({ id }) => id === stage.id)!;
      const table = CHALLENGE_ORDER_NUMBERS[stage.id]!;
      const candidates = candidateOrders(definition.seed, CANDIDATE_LIMIT);
      const skipped = candidates.slice(0, candidates.indexOf(table.at(-1)!)).filter((orders) => !table.includes(orders)).slice(0, 2);
      const originalStartPassed = runAll(stage, 0)[0]!.passed;
      // 广场地面配送的候选都留下了，没有被跳过的编号
      expect(skipped.length > 0 || stage.id === 'plaza-ground', stage.id).toBe(true);
      for (const orders of skipped) {
        const runs = runAll(stage, orders);
        expect(skipReason(originalStartPassed, runs[0]!.passed, runs.some((run) => run !== null && run.passed)), `${stage.id} ${orders}`).not.toBeNull();
      }
    }
  });
});
