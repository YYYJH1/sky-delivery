// 返程接单遇到限飞：有限飞区的城市里，返程接单只在限飞时段里和快要开始时不起作用（回站途中的飞机不接单），其余时间照常。
// 限飞时段里和快要开始时，回站途中的飞机可能正绕着限飞区飞，接单之后改向、出区的各种情形没有逐一核对，所以暂停。其余时间用限飞时的路线预测，预测对空中的飞机同样成立。
// 「快要开始」指现在到时段开始不超过一趟飞行最长的用时（longestTripSteps）。没有限飞的城市只看开关，与原来相同。
import { describe, expect, it } from 'vitest';
import { MOUNTAIN_NIGHT_MARKET_AIRSPACE } from '../src/content/mountain_v1.ts';
import {
  DAY_STEPS, DroneState, OrderStatus, StopKind, addOrder, applyCommand, createState, dispatchRound, hashState, longestTripSteps, quoteCommand, restrictionNear,
  step, unlock, refreshShops, refreshUnlocks, isUnlocked, autoPoolAfterDoubleBox, UNLOCK_KEYS,
} from '../src/core/index.ts';
import type { Drone, SimState } from '../src/core/index.ts';
import { airPickupOn } from '../src/core/equipment.ts';
import { isAirFree } from '../src/core/systems/drones.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, must, quietState, withMoney } from './campaign-helpers.ts';
import { campaignScript, WALL } from './save-helpers.ts';

const WINDOW = MOUNTAIN_NIGHT_MARKET_AIRSPACE;
/** 山城西坡：站 0 在 (430, 850)，店 6 在 (410, 913)，楼 6 在 (271, 985)。 */
const SHOP = 6;
const BUILDING = 6;

/** 山城的安静局面：不产生订单，开局已经结束，各项开放全部打开，钱很多，买下了返程接单并开着。 */
function mountainState(): SimState {
  const state = withMoney(quietState({ city: 'mountain', seed: 7 }));
  state.equipment.airPickup = true;
  return state;
}

/** 把 id 号飞机放到空中：刚送完单，正在飞回站 0，位置在 at。它占着的停机位随之空出来。 */
function sendBack(state: SimState, id: number, at: { x: number; y: number }): Drone {
  const d = state.drones[id] as Drone;
  const station = state.stations[d.home]!;
  station.occupied -= 1;
  d.battery = 4200;
  d.returning = true;
  d.target = d.home;
  d.departed = d.home;
  d.x = at.x;
  d.y = at.y;
  d.tx = station.x;
  d.ty = station.y;
  d.state = DroneState.Fly;
  d.station = -1;
  return d;
}

/** 一天里第 tick 步，第 day 天从 0 数起。 */
const at = (day: number, tick: number): number => day * DAY_STEPS + tick;

describe('返程接单遇到限飞：什么时候不起作用', () => {
  it('每天定时的限飞：时段里和快要开始时不起作用，之前、之后照常，每天一样', () => {
    const state = mountainState();
    const ahead = longestTripSteps(state);
    // 没有货运无人机、没有长续航电池：满电 4200 加上开局的速度，约 500 步
    expect(ahead).toBeGreaterThan(400);
    expect(ahead).toBeLessThan(600);
    for (const day of [0, 1, 4]) {
      const expected = (tick: number): boolean => !(tick + ahead >= WINDOW.start && tick < WINDOW.end);
      for (const tick of [0, 600, WINDOW.start - ahead - 1, WINDOW.start - ahead, WINDOW.start - 1, WINDOW.start, 2600, WINDOW.end - 1, WINDOW.end, 3000, DAY_STEPS - 1]) {
        state.step = at(day, tick);
        expect(airPickupOn(state), `第 ${day} 天第 ${tick} 步`).toBe(expected(tick));
        expect(restrictionNear(state, state.step, ahead), `第 ${day} 天第 ${tick} 步`).toBe(!expected(tick));
      }
    }
    // 第二天的时段离得很远：当天时段结束之后到第二天快要开始之前，一直照常
    state.step = at(0, WINDOW.end);
    expect(airPickupOn(state)).toBe(true);
    state.step = at(1, WINDOW.start - ahead - 1);
    expect(airPickupOn(state)).toBe(true);
  });

  it('没买或者关着时，什么时候都不起作用。没有限飞的城市里只看开关', () => {
    const state = mountainState();
    state.equipment.airPickup = false;
    for (const tick of [0, 1000, WINDOW.start, 3000]) {
      state.step = tick;
      expect(airPickupOn(state)).toBe(false);
    }
    delete state.equipment.airPickup;
    state.step = 0;
    expect(airPickupOn(state)).toBe(false);
    for (const city of [undefined, 'waterTown'] as const) {
      const plain = withMoney(quietState(city === undefined ? { seed: 7 } : { seed: 7, city }));
      plain.equipment.airPickup = true;
      for (const tick of [0, 1000, 2500, 2700, 3000]) {
        plain.step = tick;
        expect(airPickupOn(plain), `${city ?? 'original'} 第 ${tick} 步`).toBe(true);
      }
      plain.equipment.airPickup = false;
      expect(airPickupOn(plain)).toBe(false);
    }
  });

  it('一次性的限飞：时段里和快要开始时不起作用，时段结束之后照常', () => {
    const state = createState({ drones: 2, orderEndStep: 0, flightRestriction: { x0: 80, y0: 40, x1: 120, y1: 100, start: 2000, end: 2600 } });
    state.equipment.airPickup = true;
    const ahead = longestTripSteps(state);
    for (const [tick, on] of [[0, true], [2000 - ahead - 1, true], [2000 - ahead, false], [2300, false], [2599, false], [2600, true], [5000, true]] as const) {
      state.step = tick;
      expect(airPickupOn(state), `第 ${tick} 步`).toBe(on);
    }
  });

  it('一趟最长的飞行：有货运无人机、换了长续航电池或者飞行变慢时更长', () => {
    const state = mountainState();
    const plain = longestTripSteps(state);
    state.equipment.batteryFactor = 1.5;
    const battery = longestTripSteps(state);
    expect(battery).toBeGreaterThan(plain);
    state.equipment.batteryFactor = 1;
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyCargoDrone', station: 0 });
    const cargo = longestTripSteps(state);
    // 货运无人机满电航程是 1.6 倍，速度是 0.8 倍，飞到电量用尽的步数是 2 倍，再加上不随航程变的余量
    expect(cargo).toBeGreaterThan(plain * 1.5);
    expect(cargo).toBeLessThan(plain * 2);
    state.equipment.speedFactor = 0.8;
    expect(longestTripSteps(state)).toBeGreaterThan(cargo);
  });
});

describe('返程接单遇到限飞：派单', () => {
  function airOrder(state: SimState, tick: number) {
    state.step = at(1, tick);
    const d = sendBack(state, 0, { x: 410, y: 893 });
    sendBack(state, 1, { x: 1500, y: 1000 });
    expect(isAirFree(d)).toBe(true);
    const o = addOrder(state, { merchant: SHOP, building: BUILDING, portion: 1, prepSteps: 20 });
    return { d, o };
  }

  it('限飞时段之前离得远时，回站路上的飞机直接转向取餐点，不降落，之后照常送达', () => {
    const state = mountainState();
    const { d, o } = airOrder(state, 300);
    expect(dispatchRound(state).dispatched).toEqual([o.id]);
    expect(d.route).toEqual([{ kind: StopKind.Pickup, order: o.id }, { kind: StopKind.Drop, order: o.id }]);
    expect([d.state, d.returning, d.target, d.station]).toEqual([DroneState.Fly, false, -1, -1]);
    expect([o.status, o.drone, o.tAssign, o.gateWait]).toEqual([OrderStatus.Assigned, 0, state.step, 0]);
    expect(state.stations[0]!.queue).toEqual([]);
    for (let i = 0; i < 600 && o.status !== OrderStatus.Delivered; i++) step(state);
    expect(o.status).toBe(OrderStatus.Delivered);
    expect(o.tDeliver - o.tOrder).toBeLessThan(200);
    expect(state.stats.stranded).toBe(0);
    for (let i = 0; i < 400 && d.state !== DroneState.Dock; i++) step(state);
    expect([d.state, d.returning, d.station, d.battery > 0]).toEqual([DroneState.Dock, false, 0, true]);
  });

  it('限飞时段快要开始时，回站路上的飞机不接单，订单等停在停机位上的飞机。时段结束之后又接单', () => {
    for (const tick of [WINDOW.start - 200, WINDOW.start + 50]) {
      const state = mountainState();
      const { d, o } = airOrder(state, tick);
      dispatchRound(state);
      expect(d.returning, `第 ${tick} 步`).toBe(true);
      expect(d.route, `第 ${tick} 步`).toEqual([]);
      // 订单没有被空中的飞机接走：交给停在停机位上的飞机（站 0 里没有）或者继续等
      expect(o.drone === 0, `第 ${tick} 步`).toBe(false);
    }
    const state = mountainState();
    const { d, o } = airOrder(state, WINDOW.end);
    dispatchRound(state);
    expect([d.returning, o.drone]).toEqual([false, 0]);
  });
});

// ---- 沿真实的运行 ----

/** 山城的一局：四个片区都开了，各项开放全开，有一大笔钱，之后每一步按脚本买东西、换卡，十步里买一次返程接单要的东西。 */
function richMountain(seed: number): SimState {
  const state = createState({ mode: 'campaign', seed, city: 'mountain' });
  const campaign = campaignOf(state);
  for (const k of [1, 2, 3]) campaign.districts[k]!.open = true;
  campaign.districts.forEach((d, k) => {
    d.star = Math.max(d.star, k === 0 ? 4 : 3);
  });
  refreshShops(state);
  for (const key of UNLOCK_KEYS) if (key !== 'ruleSets') unlock(state, key);
  refreshUnlocks(state);
  if (isUnlocked(state, 'poolColumn')) autoPoolAfterDoubleBox(state);
  campaign.money += 400_000;
  state.equipment.airPickup = true;
  return state;
}

/** 在第 state.step 步开始之前的玩家操作，只由当前步和状态决定：脚本，加上买货运无人机和就近降落。 */
function play(state: SimState): void {
  campaignScript(state);
  if (state.step % 10 !== 3) return;
  const buy = (command: Parameters<typeof applyCommand>[1]): void => {
    if (quoteCommand(state, command).ok) applyCommand(state, command);
  };
  buy({ type: 'buyNearestLanding' });
  for (const s of state.stations.filter((x) => !x.removed)) {
    if (state.drones.filter((d) => !d.removed && d.kind === 'cargo').length >= 2) break;
    if (s.bays - s.occupied < 2) buy({ type: 'buyBay', station: s.id });
    if (s.bays - s.occupied >= 2) buy({ type: 'buyCargoDrone', station: s.id });
  }
}

function resume(state: SimState): SimState {
  const saved = serializeSave(state, WALL);
  if (!saved.ok) throw new Error(`save failed: ${saved.reason.message}`);
  const parsed = parseSave(saved.text);
  if (!parsed.ok) throw new Error(`load failed: ${parsed.reason.message}`);
  return parsed.state;
}

describe('返程接单遇到限飞：山城里连续几个游戏日', () => {
  interface Outcome {
    /** 返程接单发生的那一步在天内的位置 */
    ticks: number[];
    stranded: number;
    forkSteps: number;
  }

  /** 玩三个游戏日。每一步看回站路上的飞机有没有接单。第一次接单之后（过了第 600 步）存档读档，两份状态逐步比较。 */
  function run(): Outcome {
    const state = richMountain(7);
    const ticks: number[] = [];
    let fork: SimState | null = null;
    let forkSteps = 0;
    for (let i = 0; i < 3 * DAY_STEPS; i++) {
      play(state);
      if (fork !== null) play(fork);
      const allowed = airPickupOn(state);
      const free = state.drones.filter((d) => !d.removed && isAirFree(d)).map((d) => d.id);
      step(state);
      for (const id of free) {
        const d = state.drones[id]!;
        if (d.removed || d.returning || d.route.length === 0 || d.state !== DroneState.Fly) continue;
        // 回站路上的飞机带着订单飞起来了：返程接单发生在刚走完的这一步，这一步开始时返程接单必须是起作用的
        expect(allowed, `第 ${state.step - 1} 步`).toBe(true);
        ticks.push((state.step - 1) % DAY_STEPS);
      }
      if (fork !== null) {
        step(fork);
        forkSteps += 1;
        expect(hashState(fork), `读档之后第 ${forkSteps} 步`).toBe(hashState(state));
      } else if (ticks.length > 0 && state.step > 600) {
        fork = resume(state);
      }
    }
    return { ticks, stranded: state.stats.stranded, forkSteps };
  }

  it('返程接单只发生在限飞时段和它快要开始的那一段之外，两头都有。发生之后存档读档逐步一致，电量没有耗尽', () => {
    const first = run();
    expect(first.ticks.length).toBeGreaterThan(10);
    for (const tick of first.ticks) expect(tick < WINDOW.start || tick >= WINDOW.end, `第 ${tick} 步`).toBe(true);
    expect(first.ticks.some((tick) => tick < WINDOW.start)).toBe(true);
    expect(first.ticks.some((tick) => tick >= WINDOW.end)).toBe(true);
    expect(first.forkSteps).toBeGreaterThan(1000);
    expect(first.stranded).toBe(0);
  }, 180_000);
});
