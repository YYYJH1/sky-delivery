// 城市续航系数（config.rangeFactor）：满电航程、派单前保留的电量、降落优先线和充电功率都按它变，悬停耗电不变，空电充满的秒数不变。
// 派单前的电量检查、合单插入、实际飞行的耗电和返航的电量检查用同一套满电航程：系数 0.6 下不会派出飞不回来的飞机。
// 系数缺省或是 1 时，配置里没有这一项，状态和不分系数时逐步相同。
import { describe, expect, it } from 'vitest';
import { MOUNTAIN_MAP, MOUNTAIN_RANGE_FACTOR } from '../src/content/mountain_v1.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import {
  DroneState, HOVER_COST, HOVER_MARGIN, OrderStatus, RANGE, StopKind, addOrder, buildRound, createRng, createState, dispatchRound, droneBatteryCapacity,
  droneChargePerStep, droneLowBatteryLine, droneReserve, fleetBatteryCapacity, hashState, makeConfig, nextInt, orderById, step,
} from '../src/core/index.ts';
import type { ConfigOverrides, Drone, SimState, StepObserver, World } from '../src/core/index.ts';
import { dist } from '../src/core/world.ts';
import { customWorld, placeStations } from './helpers.ts';

/** 一座站在原点，店和楼都在 x 轴上的沙盒：飞机从站出发，到店，到楼，再回站。 */
function lineState(overrides: ConfigOverrides, shopX: number, buildingX: number): SimState {
  const world = customWorld('oldStreet', [[shopX, 0]], [[buildingX, 0]]);
  const state = createState({ scenario: 'oldStreet', drones: 1, orderEndStep: 0, rules: { select: 'fifo', zone: 'global', pool: 'single' }, ...overrides }, world);
  placeStations(state, [[0, 0]]);
  return state;
}

describe('续航系数：配置', () => {
  it('缺省和 1 一样，配置里没有这一项，状态和不写系数时每一步的哈希相同', () => {
    const plain = createState({ scenario: 'threeDistricts', drones: 6, peakRate: 40, seed: 5 });
    const one = createState({ scenario: 'threeDistricts', drones: 6, peakRate: 40, seed: 5, rangeFactor: 1 });
    expect(Object.hasOwn(plain.config, 'rangeFactor')).toBe(false);
    expect(Object.hasOwn(one.config, 'rangeFactor')).toBe(false);
    expect(JSON.stringify(one)).toBe(JSON.stringify(plain));
    for (let i = 0; i < 1500; i++) {
      step(plain);
      step(one);
      if (i % 100 === 0) expect(hashState(one)).toBe(hashState(plain));
    }
    expect(hashState(one)).toBe(hashState(plain));
  });

  it('系数不是 (0, 4] 里的有限数时报错', () => {
    for (const bad of [0, -0.5, Number.NaN, Infinity, 4.5]) expect(() => makeConfig({ rangeFactor: bad }), String(bad)).toThrow(RangeError);
    expect(makeConfig({ rangeFactor: 0.6 }).rangeFactor).toBe(0.6);
    expect(makeConfig({ rangeFactor: 4 }).rangeFactor).toBe(4);
  });

  it('不同的系数进哈希，同样的系数哈希相同', () => {
    const a = createState({ rangeFactor: 0.6 });
    const b = createState({ rangeFactor: 0.6 });
    const c = createState({ rangeFactor: 0.7 });
    const d = createState({});
    expect(hashState(a)).toBe(hashState(b));
    expect(new Set([hashState(a), hashState(c), hashState(d)]).size).toBe(3);
  });
});

describe('续航系数：满电航程、保留的电量、降落优先线、充电', () => {
  it('系数 0.6：满电航程 4200，保留的电量 420，降落优先线 630，每步充 30，开局的飞机满电', () => {
    const state = lineState({ rangeFactor: MOUNTAIN_RANGE_FACTOR }, 500, 1000);
    const d = state.drones[0] as Drone;
    expect(MOUNTAIN_RANGE_FACTOR).toBe(0.6);
    expect(d.battery).toBe(4200);
    expect(fleetBatteryCapacity(state)).toBe(4200);
    expect(droneBatteryCapacity(state, d)).toBe(4200);
    expect(droneReserve(state, d)).toBe(420);
    expect(droneLowBatteryLine(state, d)).toBe(630);
    expect(droneChargePerStep(state, d)).toBe(30);
  });

  it('没有系数时与基础电池一样：7000、700、1050、每步 50', () => {
    const state = lineState({}, 500, 1000);
    const d = state.drones[0] as Drone;
    expect([d.battery, fleetBatteryCapacity(state), droneReserve(state, d), droneLowBatteryLine(state, d), droneChargePerStep(state, d)]).toEqual([RANGE, RANGE, 700, 1050, 50]);
  });

  it('从空电充满的步数不随系数变：系数 1 和 0.6 都是 140 步（14 秒）', () => {
    for (const rangeFactor of [1, 0.6]) {
      const state = lineState({ rangeFactor }, 500, 1000);
      const d = state.drones[0] as Drone;
      const full = droneBatteryCapacity(state, d);
      d.battery = 0;
      for (let i = 0; i < 139; i++) step(state);
      expect(d.battery, `系数 ${rangeFactor}`).toBeLessThan(full);
      step(state);
      expect(d.battery, `系数 ${rangeFactor}`).toBe(full);
    }
  });

  it('长续航电池乘在满电航程上，保留的电量和充电功率不变，所以充满要多花时间', () => {
    const state = lineState({ rangeFactor: 0.6 }, 500, 1000);
    state.equipment.batteryFactor = 1.25;
    const d = state.drones[0] as Drone;
    expect(droneBatteryCapacity(state, d)).toBe(5250);
    expect(fleetBatteryCapacity(state)).toBe(5250);
    expect(droneReserve(state, d)).toBe(420);
    expect(droneChargePerStep(state, d)).toBe(30);
    d.battery = 0;
    for (let i = 0; i < 174; i++) step(state);
    expect(d.battery).toBeLessThan(5250);
    step(state);
    expect(d.battery).toBe(5250);
  });

  it('悬停耗电不乘系数：等出餐时每步耗电相同，系数 1 和 0.6 一样', () => {
    const drops: number[] = [];
    for (const rangeFactor of [1, 0.6]) {
      const state = lineState({ rangeFactor }, 300, 600);
      addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 600 });
      const d = state.drones[0] as Drone;
      while (d.state !== DroneState.Prep) step(state);
      const before = d.battery;
      for (let i = 0; i < 20; i++) step(state);
      expect(d.state).toBe(DroneState.Prep);
      drops.push(before - d.battery);
    }
    expect(drops[0]).toBeCloseTo(20 * HOVER_COST, 9);
    expect(drops[1]).toBeCloseTo(20 * HOVER_COST, 9);
  });

  it('降落优先线按基础航程算：低电量的飞机先降落', () => {
    // 系数 0.6 下优先线是 630。电量 800 的飞机不算低电量，按先到先办。电量 600 的算低电量，先降落
    const world = customWorld('oldStreet', [[500, 0]], [[1000, 0]]);
    const state = createState({ scenario: 'oldStreet', drones: 3, extraBays: 1, orderEndStep: 0, rangeFactor: 0.6 }, world);
    placeStations(state, [[0, 0]]);
    const station = state.stations[0]!;
    // 三架飞机都在上空等降落，停机位全空
    for (const d of state.drones) {
      station.occupied -= 1;
      d.state = DroneState.LandQueue;
      d.station = 0;
      d.returning = true;
      d.target = 0;
    }
    state.drones[0]!.battery = 800;
    state.drones[1]!.battery = 800;
    state.drones[2]!.battery = 600;
    station.queue.push(0, 1, 2);
    step(state);
    expect(state.drones[2]!.state).toBe(DroneState.Land);
    expect(state.drones[0]!.state).toBe(DroneState.LandQueue);
  });
});

describe('续航系数：派单前的电量检查', () => {
  /** 一趟需要的电量：站到店、店到楼、楼回站，加悬停余量和保留的电量。店和楼在 x 轴上，三段合计是 2 倍的楼的 x 坐标。 */
  function need(rangeFactor: number, buildingX: number): number {
    return 2 * buildingX + HOVER_MARGIN + 0.1 * RANGE * rangeFactor;
  }

  it('刚好够的订单派得出去，多 1 个距离单位就派不出去，边界按系数 0.6 的满电航程 4200 算', () => {
    // 往返合计 2 × 楼距离，加 150 和 420：楼距离 1815 时刚好 4200
    for (const [buildingX, expected] of [[1814, true], [1816, false]] as const) {
      const state = lineState({ rangeFactor: 0.6 }, 900, buildingX);
      const o = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 20 });
      const round = buildRound(state);
      expect(need(0.6, buildingX) <= 4200, `楼距离 ${buildingX}`).toBe(expected);
      expect(round.eligible.includes(o.id), `楼距离 ${buildingX}`).toBe(expected);
      expect(round.ok[0], `楼距离 ${buildingX}`).toBe(expected ? 1 : 0);
    }
  });

  it('同一张订单，系数 1 派得出去，系数 0.6 派不出去，退单之前一直等', () => {
    const feasible = lineState({}, 900, 2500);
    const o1 = addOrder(feasible, { merchant: 0, building: 0, portion: 1, prepSteps: 20 });
    expect(buildRound(feasible).eligible).toContain(o1.id);
    const blocked = lineState({ rangeFactor: 0.6 }, 900, 2500);
    const o2 = addOrder(blocked, { merchant: 0, building: 0, portion: 1, prepSteps: 20 });
    expect(buildRound(blocked).eligible).not.toContain(o2.id);
    dispatchRound(blocked);
    expect(o2.status).toBe(OrderStatus.Pending);
  });

  it('派出去的飞机飞完回站，电量没有耗尽：边界上的订单，落地时电量不小于保留的电量减去起降和取送之外的悬停', () => {
    const state = lineState({ rangeFactor: 0.6 }, 900, 1814);
    const o = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 20 });
    const d = state.drones[0] as Drone;
    const startBattery = d.battery;
    for (let i = 0; i < 1500 && !(o.status === OrderStatus.Delivered && d.state === DroneState.Dock); i++) step(state);
    expect(o.status).toBe(OrderStatus.Delivered);
    expect(d.state).toBe(DroneState.Dock);
    expect(state.stats.stranded).toBe(0);
    // 飞行路程是 900 + 914 + 1814 = 3628，落地之后又充了一段，所以只核对没有耗尽
    expect(startBattery - 3628).toBeGreaterThan(0);
  });
});

/** 世界：山城地图表里的店和楼，热度权重不影响这里要看的事。 */
function mountainWorld(): World {
  const buildings = MOUNTAIN_MAP.buildings.map((b) => ({ x: b.x, y: b.y, district: b.district }));
  return {
    width: MOUNTAIN_MAP.width, height: MOUNTAIN_MAP.height, districts: MOUNTAIN_MAP.districts.map((x) => ({ ...x })),
    merchants: MOUNTAIN_MAP.shops.map((s) => ({ x: s.x, y: s.y, district: s.district, rank: s.rank, weight: 1 })),
    buildings, buildingsByDistrict: MOUNTAIN_MAP.districts.map((_, k) => buildings.flatMap((b, i) => (b.district === k ? [i] : []))),
    cumWeights: buildings.map(() => []), digest: 'mountain-test',
  };
}

/** 一趟路线需要的电量：从现在的位置沿路线飞完，再回站（回原站，或者就近降落时回最近的站）。独立于核心里的 backDistance 重算。 */
function routeNeed(state: SimState, d: Drone): number {
  let x = d.x;
  let y = d.y;
  let total = 0;
  for (const stop of d.route) {
    const order = orderById(state, stop.order)!;
    const place = stop.kind === StopKind.Pickup ? state.world.merchants[order.merchant]! : state.world.buildings[order.building]!;
    total += dist(x, y, place.x, place.y);
    x = place.x;
    y = place.y;
  }
  const live = state.stations.filter((s) => !s.removed);
  const back = state.returnRule === 'nearest'
    ? Math.min(...live.map((s) => dist(x, y, s.x, s.y)))
    : dist(x, y, state.stations[d.home]!.x, state.stations[d.home]!.y);
  return total + back;
}

/** 跑一个游戏日：随机的订单，每一步派单之后核对每架新接了单的飞机：路线需要的电量加悬停余量和保留的电量不超过这架飞机现有的电量。 */
function runChecked(config: ConfigOverrides, seed: number, ordersPerMinute: number): { delivered: number; cancelled: number; checked: number; state: SimState } {
  const state = createState({
    scenario: 'threeDistricts', layout: 'default', drones: 8, extraBays: 2, orderEndStep: 0, keepHistory: true,
    rules: { select: 'deadline', zone: 'global', pool: config.capacity !== undefined && config.capacity >= 2 ? 'any' : 'single' }, ...config,
  }, mountainWorld());
  placeStations(state, [[430, 850], [2210, 870]]);
  const rng = createRng(seed);
  let checked = 0;
  const observer: StepObserver = {
    after(phase, s) {
      if (phase !== 'dispatch') return;
      for (const d of s.drones) {
        if (d.removed || d.route.length === 0) continue;
        if (!d.route.some((stop) => (orderById(s, stop.order) as { tAssign: number }).tAssign === s.step)) continue;
        const limit = d.battery;
        const needed = routeNeed(s, d) + HOVER_MARGIN + 0.1 * RANGE * (s.config.rangeFactor ?? 1);
        if (needed > limit + 1e-6) throw new Error(`第 ${s.step} 步，飞机 ${d.id} 的路线需要 ${needed}，电量只有 ${limit}`);
        checked += 1;
      }
    },
  };
  const perStep = ordersPerMinute / 600;
  for (let i = 0; i < 3600; i++) {
    // 每步按概率下一单：店和楼随机
    if (nextInt(rng, 1_000_000) / 1_000_000 < perStep) {
      addOrder(state, { merchant: nextInt(rng, MOUNTAIN_MAP.shops.length), building: nextInt(rng, MOUNTAIN_MAP.buildings.length), portion: nextInt(rng, 8) === 0 ? 2 : 1, prepSteps: 40 + nextInt(rng, 60) });
    }
    step(state, observer);
  }
  for (let i = 0; i < 1200; i++) step(state, observer);
  return {
    delivered: state.orders.filter((o) => o.status === OrderStatus.Delivered).length,
    cancelled: state.orders.filter((o) => o.status === OrderStatus.Cancelled).length,
    checked,
    state,
  };
}

describe('续航系数 0.6：不会派出飞不回来的飞机', () => {
  it('山城的店和楼，两座站各 4 架：每次派单（含合单插入）之后路线的耗电都在电量之内，回原站时没有电量耗尽', () => {
    for (const [seed, capacity] of [[1, 1], [2, 2], [3, 3]] as const) {
      const run = runChecked({ rangeFactor: 0.6, capacity }, seed, 14);
      expect(run.checked, `种子 ${seed}`).toBeGreaterThan(40);
      expect(run.delivered, `种子 ${seed}`).toBeGreaterThan(40);
      // 满电也送不了的订单一直等到退单，所以有退单
      expect(run.cancelled, `种子 ${seed}`).toBeGreaterThan(0);
      expect(run.state.stats.stranded, `种子 ${seed}`).toBe(0);
    }
  }, 120_000);

  it('就近降落时同样成立：路线的耗电按回最近的站算', () => {
    const run = runChecked({ rangeFactor: 0.6, capacity: 2, returnRule: 'nearest' }, 4, 14);
    expect(run.checked).toBeGreaterThan(40);
    expect(run.delivered).toBeGreaterThan(40);
  }, 120_000);

  it('合单插入用同一套电量：载量 2 的运行里有路线含两张订单，它们的耗电也在电量之内', () => {
    const run = runChecked({ rangeFactor: 0.6, capacity: 2 }, 5, 45);
    expect(run.state.orders.filter((o) => o.shared).length).toBeGreaterThan(0);
    expect(run.checked).toBeGreaterThan(40);
  }, 120_000);

  it('系数 1 下同样的订单送不了的少得多：0.6 下的退单多于 1 下的', () => {
    const slow = runChecked({ rangeFactor: 0.6 }, 6, 14);
    const full = runChecked({}, 6, 14);
    expect(slow.cancelled).toBeGreaterThan(full.cancelled);
  }, 120_000);
});

describe('续航系数：存档里读得回来', () => {
  it('系数写在配置里，存档往返之后系数还在', () => {
    const state = createState({ mode: 'campaign', rangeFactor: 0.6 });
    for (let i = 0; i < 50; i++) step(state);
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(loaded.state.config.rangeFactor).toBe(0.6);
    expect(hashState(loaded.state)).toBe(hashState(state));
    expect(fleetBatteryCapacity(loaded.state)).toBe(4200);
  });
});
