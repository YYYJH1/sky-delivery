// 就近降落开着时降落站的预约。派单时算出送完之后电量飞不到每一座站的飞机，要先在够得着的站里占一个空位（reserve），占不到就不派；
// 电量够飞到每一座站的飞机不用预约。预约的位置不让别的飞机选，送完单选站时放掉。
// 前几组用手工摆好的两三座站核对规则的每一条，后几组在自动玩家打出来的局面上逐步核对停机位、电量和存档。
import { describe, expect, it } from 'vitest';
import { MOUNTAIN_MAP, MOUNTAIN_NIGHT_MARKET_AIRSPACE } from '../src/content/mountain_v1.ts';
import {
  DAY_STEPS, DroneState, LANDING_WAIT_STEPS, OrderStatus, StopKind, addOrder, applyCommand, bayCount, createRng, createState, dispatchRound, droneBayUnits, hashState, inboundTo,
  makeDrone, nextInt, peakAt, previewDispatch, step,
} from '../src/core/index.ts';
import type { ConfigOverrides, Drone, Order, SimState, StepObserver, World } from '../src/core/index.ts';
import { assignToDockedDrone, createDrones, dropFromRoute, isAirFree, planLanding } from '../src/core/systems/drones.ts';
import { committedBays, createStations, hasFreeBay } from '../src/core/systems/stations.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { playGame } from '../tools/autoplay-lib.ts';
import { BUSY, applyScript } from './save-helpers.ts';
import { campaignOf, expectRejected, must, quietState, roofWhere, withMoney } from './campaign-helpers.ts';

/** 站 0 在 (490, 610)，店 12 在 (477, 538)，离站 0 只有 73。楼 41 在 (1955, 1606)，离站 0 有 1771，离东边的站 1 有 1527，离南边的站 2 只有 84。 */
const SHOP = 12;
const FAR_BUILDING = 41;
const EAST_ROOF = roofWhere((r) => r.district === 0 && r.x > 1000 && r.y < 500);
const SOUTH_ROOF = 15;

/**
 * 派店 12 到楼 41 的一单要飞 1896，加悬停余量 150 和保留电量 700，一共 2746。电量够飞到每一座站，还要再加楼 41 到最远的站（站 0）的 1771，共 4517：
 * 不到这个数的飞机算「飞不到每一座站」，派单时要预约。
 */
const TRIP = 2746;
const FARTHEST = 1771;
const AT_RISK = 4400;

/** 两座站（站 0 有 2 架飞机，站 1 在东边、没有飞机），就近降落开着，没有随机订单。 */
function twoStations(): SimState {
  const state = withMoney(quietState({ returnRule: 'nearest' }));
  campaignOf(state).nearestOwned = true;
  must(state, { type: 'buildStation', roof: EAST_ROOF });
  return state;
}

/** 在站 1 里放 count 架飞机，让它的停机位占满（建站时有 2 个停机位）。 */
function fillStation(state: SimState, station: number, count: number): void {
  for (let i = 0; i < count; i++) must(state, { type: 'buyDrone', station });
}

function farOrder(state: SimState): Order {
  return addOrder(state, { merchant: SHOP, building: FAR_BUILDING, portion: 1, prepSteps: 20 });
}

function stepUntil(state: SimState, done: () => boolean, limit: number): void {
  for (let i = 0; i < limit && !done(); i++) step(state);
  if (!done()) throw new Error(`the situation did not come up within ${limit} steps`);
}

/** 让一架在飞的飞机在 (x, y) 处刚送完单：它的订单被取消，由核心选站回去。返回选中的站。 */
function finishAt(state: SimState, d: Drone, x: number, y: number): number {
  const o = addOrder(state, { merchant: SHOP, building: 3, portion: 1, prepSteps: 20 });
  state.pending.splice(state.pending.indexOf(o.id), 1);
  Object.assign(d, { x, y, state: DroneState.Fly, station: -1 });
  d.route = [{ kind: StopKind.Pickup, order: o.id }, { kind: StopKind.Drop, order: o.id }];
  dropFromRoute(state, d, o.id, state.step);
  return d.target;
}

describe('降落站的预约：派单时', () => {
  it('电量飞不到每一座站的飞机，派单时预约离终点最近的、有空位的站，预约算进占用，起飞前自己的停机位不重复算', () => {
    const state = twoStations();
    const a = state.drones[0] as Drone;
    a.battery = AT_RISK;
    expect(a.battery).toBeLessThan(TRIP + FARTHEST);
    const o = farOrder(state);
    dispatchRound(state);
    expect([o.status, o.drone, a.reserve]).toEqual([OrderStatus.Assigned, 0, 1]);
    // 站 1 的预约是飞往它的无人机之外的另一类占用，站 0 里 0 号机占着的停机位已经让出来
    expect([inboundTo(state, 0), inboundTo(state, 1)]).toEqual([0, 1]);
    expect(committedBays(state)).toEqual([1, 1]);
    expect([hasFreeBay(state, state.stations[1]!), state.stations[0]!.occupied, state.stations[1]!.occupied]).toEqual([true, 2, 0]);
    // 起飞之后占用数减一，预约不变
    stepUntil(state, () => a.station < 0, 200);
    expect([state.stations[0]!.occupied, committedBays(state), a.reserve]).toEqual([1, [1, 1], 1]);
  });

  it('预约占着的停机位算进占用：站里只剩的空位被预约了，不能再买飞机', () => {
    const state = twoStations();
    fillStation(state, 1, 1);
    expect(applyCommand(state, { type: 'buyDrone', station: 1 }).ok).toBe(true);
    const fresh = twoStations();
    fillStation(fresh, 1, 1);
    const a = fresh.drones[0] as Drone;
    a.battery = AT_RISK;
    farOrder(fresh);
    dispatchRound(fresh);
    expect(a.reserve).toBe(1);
    expectRejected(fresh, { type: 'buyDrone', station: 1 }, 'noFreeBay');
  });

  it('电量够飞到每一座站的飞机不预约', () => {
    const state = twoStations();
    const a = state.drones[0] as Drone;
    a.battery = TRIP + FARTHEST + 1;
    const o = farOrder(state);
    dispatchRound(state);
    expect([o.drone, a.reserve]).toEqual([0, undefined]);
    expect(committedBays(state)).toEqual([2, 0]);
  });

  it('送完单选站时放掉预约：回预约的站，或者比它更近的有空位的站，落地之后归属站跟着改，没有耗尽电量', () => {
    const state = twoStations();
    const a = state.drones[0] as Drone;
    a.battery = AT_RISK;
    const o = farOrder(state);
    dispatchRound(state);
    stepUntil(state, () => o.status === OrderStatus.Delivered, 600);
    expect(a.returning).toBe(true);
    expect(a.reserve).toBeUndefined();
    expect(a.target).toBe(1);
    expect(inboundTo(state, 1)).toBe(1);
    stepUntil(state, () => a.state === DroneState.Dock, 600);
    expect([a.station, a.home, a.returning, a.target]).toEqual([1, 1, false, -1]);
    expect([state.stats.stranded, a.battery > 0]).toEqual([0, true]);
  });

  it('最近的站没有空位、电量又飞不到别的站时，这一单不派，等电量够了再派', () => {
    const state = twoStations();
    fillStation(state, 1, 2);
    expect(state.stations[1]!.occupied).toBe(2);
    const a = state.drones[0] as Drone;
    a.battery = AT_RISK;
    // 按到最近的站（站 1，1527）估计，4400 够，但站 1 满了，只剩自己的站 0（1771）
    const o = farOrder(state);
    expect(planLanding(state, a, [{ kind: StopKind.Pickup, order: o.id }, { kind: StopKind.Drop, order: o.id }])).toBeNull();
    // 派单预览也不把它算作这一轮派得出去的订单
    expect(previewDispatch(state)).toEqual({ ids: [o.id], dispatching: 0 });
    dispatchRound(state);
    expect([o.status, a.route.length, a.reserve]).toEqual([OrderStatus.Pending, 0, undefined]);
    expect(committedBays(state)).toEqual([2, 2]);
    // 充到够飞到每一座站，派出，不预约
    a.battery = TRIP + FARTHEST + 1;
    expect(previewDispatch(state)).toEqual({ ids: [o.id], dispatching: 1 });
    dispatchRound(state);
    expect([o.status, o.drone, a.reserve]).toEqual([OrderStatus.Assigned, 0, undefined]);
  });

  it('挑中的飞机预约不到站，订单最多等它 10 秒，之后改派给别的够得着降落站的飞机', () => {
    const state = twoStations();
    fillStation(state, 1, 2);
    const a = state.drones[0] as Drone;
    a.battery = AT_RISK;
    const o = farOrder(state);
    // 0 号机离店最近，是挑中的飞机，但它飞不回去：订单等着，1 号机满电，不在挑中的名单里
    dispatchRound(state);
    expect(o.status).toBe(OrderStatus.Pending);
    state.step = o.tOrder + LANDING_WAIT_STEPS - 5;
    a.battery = AT_RISK;
    dispatchRound(state);
    expect(o.status).toBe(OrderStatus.Pending);
    state.step = o.tOrder + LANDING_WAIT_STEPS;
    a.battery = AT_RISK;
    dispatchRound(state);
    expect([o.status, o.drone]).toEqual([OrderStatus.Assigned, 1]);
    expect((state.drones[1] as Drone).reserve).toBeUndefined();
  });

  it('预约了别的站的飞机在起飞前订单被取消：它占着的停机位已经让出去，照常排队起飞，空着起飞之后按选站的办法落地', () => {
    const state = twoStations();
    const a = state.drones[0] as Drone;
    a.battery = AT_RISK;
    const o = farOrder(state);
    dispatchRound(state);
    expect([a.state, a.reserve]).toEqual([DroneState.TakeoffQueue, 1]);
    expect(committedBays(state)).toEqual([1, 1]);
    dropFromRoute(state, a, o.id, state.step);
    // 不回停机位，预约也还在：站 0 的停机位已经算让出去了
    expect([a.state, a.route.length, a.reserve]).toEqual([DroneState.TakeoffQueue, 0, 1]);
    expect(committedBays(state)).toEqual([1, 1]);
    stepUntil(state, () => a.state === DroneState.Dock, 600);
    // 起飞时站 0 的停机位空着，它离站 0 最近，落回站 0，预约放掉
    expect([a.station, a.home, a.reserve, a.battery > 0, state.stats.stranded]).toEqual([0, 0, undefined, true, 0]);
    expect(committedBays(state)).toEqual([2, 0]);
  });

  it('预约的是自己停着的这座站：不重复算，订单被取消时回到停机位，放掉预约', () => {
    const state = twoStations();
    campaignOf(state).districts[0]!.open = true;
    must(state, { type: 'buildStation', roof: 3 }); // 西北角的站 2，离楼 41 有 2244，是最远的站
    fillStation(state, 1, 2);
    fillStation(state, 2, 2);
    const a = state.drones[0] as Drone;
    // 剩下的电量比站 0（1771）多、比最远的站少：最近的有空位的站只有自己的站 0，预约它
    a.battery = 4600;
    const o = farOrder(state);
    const stops = [{ kind: StopKind.Pickup, order: o.id }, { kind: StopKind.Drop, order: o.id }];
    expect(planLanding(state, a, stops)).toEqual({ reserve: 0 });
    dispatchRound(state);
    expect([a.state, a.reserve]).toEqual([DroneState.TakeoffQueue, 0]);
    expect(committedBays(state)).toEqual([2, 2, 2]);
    dropFromRoute(state, a, o.id, state.step);
    expect([a.state, a.reserve, a.station]).toEqual([DroneState.Dock, undefined, 0]);
    expect(committedBays(state)).toEqual([2, 2, 2]);
  });
});

describe('降落站的预约：别的飞机选站', () => {
  /** 站 0、站 1（东）、站 2（南，离楼 41 只有 84）。0 号机电量 4400 派去楼 41，预约离楼最近的站 2，站 2 的另一个停机位停着一架飞机，所以站 2 满了。 */
  function claimedSouth(): { state: SimState; a: Drone; d: Drone } {
    const state = twoStations();
    campaignOf(state).districts[2]!.open = true;
    must(state, { type: 'buildStation', roof: SOUTH_ROOF });
    fillStation(state, 2, 1);
    const a = state.drones[0] as Drone;
    a.battery = AT_RISK;
    const o = farOrder(state);
    dispatchRound(state);
    expect([o.drone, a.reserve]).toEqual([0, 2]);
    expect(committedBays(state)[2]).toBe(2);
    return { state, a, d: state.drones[1] as Drone };
  }

  it('预约占着的空位，别的飞机选站时不能用：最近的站只剩预约的空位时改去下一座站', () => {
    const { state, a, d } = claimedSouth();
    // 1 号机在楼 41 上空刚送完单，最近的是站 2，只剩 0 号机预约的空位
    a.battery = 100; // 0 号机没有别的去处：电量只够飞到站 2
    expect(finishAt(state, d, 1955, 1606)).not.toBe(2);
    expect(a.reserve).toBe(2);
  });

  it('预约的飞机有别的去处时，空位让给选站的飞机，预约改到别的站', () => {
    const { state, a, d } = claimedSouth();
    // 0 号机还有 4400，飞得到站 1（1527），站 1 有空位
    expect(finishAt(state, d, 1955, 1606)).toBe(2);
    expect(a.reserve).toBe(1);
    expect(committedBays(state)).toEqual([1, 1, 2]);
  });

  it('关掉就近降落：已经预约了站的飞机照预约降落', () => {
    const { state, a } = claimedSouth();
    stepUntil(state, () => a.station < 0, 200);
    must(state, { type: 'setNearestLanding', on: false });
    stepUntil(state, () => a.state === DroneState.Dock && a.station >= 0, 1200);
    expect([a.home, state.stats.stranded]).toEqual([2, 0]);
  });
});

describe('降落站的预约：返程接单和打开开关', () => {
  /** 一架刚送完单的无人机在店 12 旁边，正飞回站 0。 */
  function backToZero(state: SimState, battery: number): Drone {
    const d = state.drones[0] as Drone;
    const station = state.stations[0]!;
    station.occupied -= 1;
    Object.assign(d, { x: 477.28, y: 517.98, battery, returning: true, target: 0, departed: 0, state: DroneState.Fly, station: -1, tx: station.x, ty: station.y });
    return d;
  }

  it('返程接单：接单时取消回站的预约，按新的一趟重新算，飞不到每一座站就预约', () => {
    const state = twoStations();
    state.equipment.airPickup = true;
    state.step = 700; // 午高峰里，记派出的趟数
    const d = backToZero(state, AT_RISK);
    expect(isAirFree(d)).toBe(true);
    expect([inboundTo(state, 0), inboundTo(state, 1)]).toEqual([1, 0]);
    const before = campaignOf(state).tally.peak.sorties.slice();
    const o = farOrder(state);
    dispatchRound(state);
    expect([o.drone, o.departed, d.returning, d.target, d.reserve]).toEqual([0, 0, false, -1, 1]);
    expect([inboundTo(state, 0), inboundTo(state, 1)]).toEqual([0, 1]);
    // 这一趟没有起飞，但算站 0 派出的一趟
    expect(campaignOf(state).tally.peak.sorties[0]).toBe((before[0] ?? 0) + 1);
  });

  it('返程接单：电量够飞到每一座站时不预约，回站的预约也取消了', () => {
    const state = twoStations();
    state.equipment.airPickup = true;
    const d = backToZero(state, 6000);
    const o = farOrder(state);
    dispatchRound(state);
    expect([o.drone, d.reserve, d.target, inboundTo(state, 0)]).toEqual([0, undefined, -1, 0]);
  });

  it('就近降落打开时，手上已经有任务的飞机按现在的路线补上预约', () => {
    const state = withMoney(quietState());
    campaignOf(state).nearestOwned = true;
    must(state, { type: 'buildStation', roof: EAST_ROOF });
    campaignOf(state).districts[0]!.open = true;
    must(state, { type: 'buildStation', roof: 3 }); // 最远的站，离楼 41 有 2244
    const a = state.drones[0] as Drone;
    a.battery = 4600; // 回原站时飞得到站 0，按就近降落算则飞不到每一座站
    const o = farOrder(state);
    dispatchRound(state);
    expect([o.drone, a.reserve, state.returnRule]).toEqual([0, undefined, 'home']);
    must(state, { type: 'setNearestLanding', on: true });
    expect(a.reserve).toBe(1);
    must(state, { type: 'setNearestLanding', on: false });
    expect(a.reserve).toBe(1);
  });
});

describe('降落站的预约：不开就近降落时没有变化', () => {
  it('从没开过就近降落的局面里，每一步的状态都与不预约的做法（reserveLanding: false）相同，也没有任何飞机带着预约', () => {
    // 沙盒：来单略多于运力，载量 2，一路换卡、点击订单插队，回原站
    const a = createState({ ...BUSY });
    const b = createState({ ...BUSY, reserveLanding: false });
    const view = (state: SimState): string => {
      const copy = structuredClone(state);
      delete copy.config.reserveLanding;
      return hashState(copy);
    };
    for (let i = 0; i < 3000; i++) {
      applyScript(a);
      applyScript(b);
      step(a);
      step(b);
      if (i % 10 === 0) expect(view(a), `step ${a.step}`).toBe(view(b));
    }
    expect(view(a)).toBe(view(b));
    expect(a.orders.filter((o) => o.status === OrderStatus.Delivered).length).toBeGreaterThan(100);
    expect(a.drones.some((d) => d.reserve !== undefined)).toBe(false);
  });

  it('回原站的局面里没有预约，停机位数和预约数与没有这项功能时相同', () => {
    const state = withMoney(quietState());
    must(state, { type: 'buildStation', roof: EAST_ROOF });
    const a = state.drones[0] as Drone;
    a.battery = 4600; // 回原站时飞得到站 0
    const o = farOrder(state);
    dispatchRound(state);
    expect([o.drone, a.reserve]).toEqual([0, undefined]);
    expect(committedBays(state)).toEqual([2, 0]);
    expect(state.drones.some((d) => d.reserve !== undefined)).toBe(false);
  });

  it('reserveLanding 设为 false 时，就近降落不预约，照旧在送完之后才选站', () => {
    const state = withMoney(quietState({ returnRule: 'nearest', reserveLanding: false }));
    campaignOf(state).nearestOwned = true;
    must(state, { type: 'buildStation', roof: EAST_ROOF });
    fillStation(state, 1, 2);
    const a = state.drones[0] as Drone;
    a.battery = AT_RISK;
    const o = farOrder(state);
    dispatchRound(state);
    // 站 1 满了，飞不回站也照派
    expect([o.drone, a.reserve]).toEqual([0, undefined]);
  });
});

/** 自动玩家打到第 days 天的局面，有多座站和几十架无人机，开着就近降落。 */
function midGame(seed: number, days: number): SimState {
  const outcome = playGame('balanced', seed, { days, expanded: true, light: true });
  const state = outcome.state;
  campaignOf(state).money += 20000;
  campaignOf(state).nearestOwned = true;
  applyCommand(state, { type: 'setNearestLanding', on: true });
  return state;
}

interface Audit {
  airAssigned: number;
  claimed: number;
  worstOver: number;
  worstTotal: number;
  longestWait: number;
  physicalFullWait: number;
  stranded: number;
}

/** 推进若干步，每个阶段之后核对：占用数加预约数不超过停机位数，飞机总数不超过停机位总数，电量没有耗尽，在上空等降落的时间。 */
function runAudit(state: SimState, steps: number): Audit {
  const audit: Audit = { airAssigned: 0, claimed: 0, worstOver: 0, worstTotal: 0, longestWait: 0, physicalFullWait: 0, stranded: 0 };
  const strandedBefore = state.stats.stranded;
  let airFree: number[] = [];
  const observer: StepObserver = {
    before(phase, s) {
      if (phase === 'dispatch') airFree = s.drones.filter(isAirFree).map((d) => d.id);
    },
    after(phase, s) {
      if (phase === 'dispatch') audit.airAssigned += airFree.filter((id) => (s.drones[id] as Drone).route.length > 0).length;
      if (phase !== 'dispatch' && phase !== 'drones') return;
      const taken = committedBays(s);
      for (const station of s.stations) {
        if (!station.removed) audit.worstOver = Math.max(audit.worstOver, (taken[station.id] as number) - station.bays);
      }
    },
  };
  for (let i = 0; i < steps; i++) {
    step(state, observer);
    if (state.step % 5 !== 0) continue;
    const live = state.drones.filter((d) => !d.removed);
    const bays = state.stations.reduce((sum, s) => sum + (s.removed ? 0 : s.bays), 0);
    audit.worstTotal = Math.max(audit.worstTotal, live.length - bays);
    for (const d of live) {
      if (d.reserve !== undefined) audit.claimed += 1;
      expect(d.battery, `drone ${d.id} at step ${state.step}`).toBeGreaterThan(0);
      if (d.state === DroneState.LandQueue) {
        audit.longestWait = Math.max(audit.longestWait, state.step - d.queuedAt);
        const station = state.stations[d.station]!;
        if (station.occupied >= station.bays) audit.physicalFullWait = Math.max(audit.physicalFullWait, state.step - d.queuedAt);
      }
    }
  }
  audit.stranded = state.stats.stranded - strandedBefore;
  return audit;
}

describe('降落站的预约：自动玩家打出来的局面里逐步核对', () => {
  it.each([[31, 14], [32, 18]])('种子 %i 第 %i 天：两个游戏日里占用加预约没有超过停机位，电量没有耗尽，在上空等降落不超过 10 秒', (seed, days) => {
    const state = midGame(seed, days);
    expect(state.stations.filter((s) => !s.removed).length).toBeGreaterThanOrEqual(2);
    const audit = runAudit(state, 2 * DAY_STEPS);
    expect(audit.claimed).toBeGreaterThan(100);
    expect([audit.worstOver, audit.worstTotal, audit.stranded]).toEqual([0, 0, 0]);
    expect(audit.longestWait).toBeLessThanOrEqual(100);
  });

  it('返程接单也开着时同样成立：回站路上接了单的飞机预约重新算，电量没有耗尽，在上空等降落不超过 10 秒', () => {
    const state = midGame(33, 16);
    state.equipment.airPickup = true;
    const audit = runAudit(state, 2 * DAY_STEPS);
    expect(audit.airAssigned).toBeGreaterThan(50);
    expect(audit.claimed).toBeGreaterThan(100);
    expect([audit.worstOver, audit.worstTotal, audit.stranded]).toEqual([0, 0, 0]);
    expect(audit.longestWait).toBeLessThanOrEqual(100);
  });

  it('在途的预约随存档保存：读回来和原来的状态一样，继续推进得到同样的结果', () => {
    const state = midGame(34, 14);
    let held: Drone | undefined;
    for (let i = 0; i < DAY_STEPS && held === undefined; i++) {
      step(state);
      held = state.drones.find((d) => d.reserve !== undefined && d.station < 0);
    }
    expect(held).toBeDefined();
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(loaded.state.drones.map((d) => d.reserve)).toEqual(state.drones.map((d) => d.reserve));
    expect(hashState(loaded.state)).toBe(hashState(state));
    for (let i = 0; i < 600; i++) {
      step(state);
      step(loaded.state);
    }
    expect(hashState(loaded.state)).toBe(hashState(state));
  });

  it('老存档没有预约这一项：照样能读，没有预约的飞机送完单照旧选站', () => {
    const state = midGame(35, 12);
    for (let i = 0; i < 1500; i++) step(state);
    for (const d of state.drones) delete d.reserve;
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(hashState(loaded.state)).toBe(hashState(state));
    for (let i = 0; i < 600; i++) step(loaded.state);
  });

  it('预约不是非负整数时存档读不进来', () => {
    const state = midGame(36, 12);
    const d = state.drones.find((x) => !x.removed) as Drone;
    for (const bad of [-1, 0.5, '1']) {
      (d as { reserve?: unknown }).reserve = bad;
      const saved = serializeSave(state, 0);
      if (saved.ok) expect(parseSave(saved.text).ok).toBe(false);
    }
  });
});

describe('每趟单数按派出的趟数算', () => {
  /** 一场高峰里派出的趟数：放行起飞的架次，加上回站路上接单的趟，按下单时段（高峰窗口）内发生的步算。 */
  function countTrips(state: SimState, steps: number, air: boolean): { takeoffs: number; pickups: number; recorded: number } {
    let takeoffs = 0;
    let pickups = 0;
    let airFree: number[] = [];
    let queued: number[] = [];
    const campaign = campaignOf(state);
    const observer: StepObserver = {
      before(phase, s) {
        if (phase === 'dispatch') airFree = s.drones.filter(isAirFree).map((d) => d.id);
        if (phase === 'gates') queued = s.drones.filter((d) => d.state === DroneState.TakeoffQueue).map((d) => d.id);
      },
      after(phase, s) {
        if (peakAt(s.step) < 0) return;
        if (phase === 'dispatch') pickups += airFree.filter((id) => (s.drones[id] as Drone).route.length > 0 && !(s.drones[id] as Drone).returning).length;
        if (phase === 'gates') takeoffs += queued.filter((id) => (s.drones[id] as Drone).state === DroneState.Takeoff).length;
      },
    };
    let recorded = 0;
    for (let i = 0; i < steps; i++) {
      const before = campaign.tally.peak.sorties.reduce((a, b) => a + b, 0);
      step(state, observer);
      const after = campaign.tally.peak.sorties.reduce((a, b) => a + b, 0);
      if (after > before) recorded += after - before;
    }
    void air;
    return { takeoffs, pickups, recorded };
  }

  it('没开返程接单：只数放行起飞的架次，与原来相同', () => {
    const state = midGame(37, 14);
    const { takeoffs, pickups, recorded } = countTrips(state, DAY_STEPS, false);
    expect(pickups).toBe(0);
    expect(takeoffs).toBeGreaterThan(50);
    expect(recorded).toBe(takeoffs);
  });

  it('开着返程接单：回站路上接下的趟也算一趟，每趟单数不会因为少数起飞而偏高', () => {
    const state = midGame(38, 14);
    state.equipment.airPickup = true;
    const { takeoffs, pickups, recorded } = countTrips(state, DAY_STEPS, true);
    expect(pickups).toBeGreaterThan(20);
    expect(recorded).toBe(takeoffs + pickups);
  });
});

describe('降落站的预约：有限飞区时同样预约', () => {
  /** 两座站，就近降落开着，配置里有山城夜市那样每天定时的限飞（时段在第 2500 到 2800 步，测试里的飞行都在它之前）。 */
  function restrictedTwoStations(): SimState {
    const state = withMoney(quietState({ returnRule: 'nearest', dailyRestriction: { ...MOUNTAIN_NIGHT_MARKET_AIRSPACE } }));
    campaignOf(state).nearestOwned = true;
    must(state, { type: 'buildStation', roof: EAST_ROOF });
    return state;
  }

  it('飞不到每一座站的飞机派单时预约，送完单放掉预约，落在预约的站里，没有耗尽电量', () => {
    const state = restrictedTwoStations();
    const a = state.drones[0] as Drone;
    a.battery = AT_RISK;
    const o = farOrder(state);
    dispatchRound(state);
    expect([o.drone, a.reserve]).toEqual([0, 1]);
    expect(committedBays(state)).toEqual([1, 1]);
    stepUntil(state, () => o.status === OrderStatus.Delivered, 800);
    expect([a.returning, a.reserve, a.target]).toEqual([true, undefined, 1]);
    expect(inboundTo(state, 1)).toBe(1);
    stepUntil(state, () => a.state === DroneState.Dock, 800);
    expect([a.station, a.home, state.stats.stranded, a.battery > 0]).toEqual([1, 1, 0, true]);
  });

  it('最近的站没有空位、电量又飞不到别的站时，这架飞机不接这一单，订单交给满电的 1 号机', () => {
    const state = restrictedTwoStations();
    fillStation(state, 1, 2);
    const a = state.drones[0] as Drone;
    a.battery = AT_RISK;
    const o = farOrder(state);
    dispatchRound(state);
    expect([o.drone, a.route.length, a.reserve]).toEqual([1, 0, undefined]);
  });

  it('预约把站占满时，放行起飞前的路径预测不把飞机自己的预约算作占用：订单不被退回，照常起飞', () => {
    const state = restrictedTwoStations();
    fillStation(state, 1, 1);
    const a = state.drones[0] as Drone;
    a.battery = AT_RISK;
    const o = farOrder(state);
    dispatchRound(state);
    expect([a.reserve, committedBays(state)[1]]).toEqual([1, 2]);
    stepUntil(state, () => a.state === DroneState.Takeoff, 200);
    expect([o.status, a.route.length, a.reserve]).toEqual([OrderStatus.Assigned, 2, 1]);
  });

  it('派单时站里有空位，预约之后别的飞机选不到它：另一架飞机回站时，预约占着的空位不让', () => {
    const state = restrictedTwoStations();
    fillStation(state, 1, 1);
    const a = state.drones[0] as Drone;
    a.battery = AT_RISK;
    farOrder(state);
    dispatchRound(state);
    expect([a.reserve, committedBays(state)[1]]).toEqual([1, 2]);
    const d = state.drones[1] as Drone;
    const east = state.stations[1]!;
    // 1 号机在站 1 上空刚送完单：站 1 的空位被 0 号机预约了，改去站 0
    expect(finishAt(state, d, east.x, east.y)).toBe(0);
    expect(a.reserve).toBe(1);
  });

  it('起飞放行时路径预测通不过：预约了别的站的飞机不回停机位，空着起飞，订单回到待派，预约放掉', () => {
    const state = restrictedTwoStations();
    const a = state.drones[0] as Drone;
    a.battery = AT_RISK;
    const o = farOrder(state);
    dispatchRound(state);
    expect([a.state, a.reserve]).toEqual([DroneState.TakeoffQueue, 1]);
    a.battery = 100; // 放行时电量不够这一趟
    stepUntil(state, () => a.state === DroneState.Takeoff, 200);
    expect([o.status, a.route.length, a.reserve]).toEqual([OrderStatus.Pending, 0, 1]);
    expect(committedBays(state)).toEqual([1, 1]);
    stepUntil(state, () => a.state === DroneState.Dock, 800);
    expect([a.station, a.reserve, state.stats.stranded]).toEqual([0, undefined, 0]);
    expect(committedBays(state)).toEqual([2, 0]);
  });

  it('预约的是自己停着的站，放行时路径预测通不过：回到停机位，预约放掉', () => {
    const state = restrictedTwoStations();
    campaignOf(state).districts[0]!.open = true;
    must(state, { type: 'buildStation', roof: 3 });
    fillStation(state, 1, 2);
    fillStation(state, 2, 2);
    const a = state.drones[0] as Drone;
    a.battery = 4600;
    const o = farOrder(state);
    dispatchRound(state);
    expect([a.state, a.reserve]).toEqual([DroneState.TakeoffQueue, 0]);
    a.battery = 100;
    stepUntil(state, () => a.state === DroneState.Dock, 200);
    expect([o.status, a.reserve, a.station, a.route.length]).toEqual([OrderStatus.Pending, undefined, 0, 0]);
  });
});

describe('降落站的预约：货运无人机占 2 个停机位', () => {
  /** 站 0 有 4 个停机位，停着 2 架普通无人机和 1 架货运无人机，站 1 在东边，有 2 个停机位。 */
  function withCargo(): { state: SimState; cargo: Drone } {
    const state = twoStations();
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyBay', station: 0 });
    const station = state.stations[0] as SimState['stations'][number];
    const cargo = makeDrone(state, state.drones.length, station, 'cargo');
    state.drones.push(cargo);
    station.occupied += 2;
    expect([station.bays, station.occupied]).toEqual([4, 4]);
    return { state, cargo };
  }
  const stopsOf = (o: Order) => [{ kind: StopKind.Pickup, order: o.id }, { kind: StopKind.Drop, order: o.id }];

  it('货运无人机预约一座站占 2 个：预约算进占用和 inboundTo，自己停着的位置让出去', () => {
    const { state, cargo } = withCargo();
    cargo.battery = 4800; // 保留的电量按货运无人机的满电航程算（1120），剩下的够飞到站 1（1527）、不够飞到站 0（1771）
    const o = farOrder(state);
    expect(planLanding(state, cargo, stopsOf(o))).toEqual({ reserve: 1 });
    assignToDockedDrone(state, cargo, o);
    expect([cargo.reserve, inboundTo(state, 1), inboundTo(state, 0)]).toEqual([1, 2, 0]);
    expect(committedBays(state)).toEqual([2, 2]);
    expect(hasFreeBay(state, state.stations[1]!, 1)).toBe(false);
  });

  it('站里只剩 1 个空位时，货运无人机预约不到这座站，普通无人机预约得到', () => {
    const { state, cargo } = withCargo();
    fillStation(state, 1, 1);
    cargo.battery = 4800;
    const o = farOrder(state);
    expect(planLanding(state, cargo, stopsOf(o))).toBeNull();
    const a = state.drones[0] as Drone;
    a.battery = AT_RISK;
    expect(planLanding(state, a, stopsOf(o))).toEqual({ reserve: 1 });
  });

  it('货运无人机送完单选站：最近的站只剩 1 个空位时，改去放得下 2 个的站', () => {
    const { state, cargo } = withCargo();
    fillStation(state, 1, 1);
    state.stations[0]!.occupied -= 2; // 货运无人机已经起飞
    const east = state.stations[1]!;
    expect(finishAt(state, cargo, east.x, east.y)).toBe(0);
    expect(inboundTo(state, 0)).toBe(2);
    // 同一个位置，普通无人机选最近的站 1
    const a = state.drones[0] as Drone;
    state.stations[0]!.occupied -= 1;
    expect(finishAt(state, a, east.x, east.y)).toBe(1);
  });
});

function mountainWorld(): World {
  const buildings = MOUNTAIN_MAP.buildings.map((b) => ({ x: b.x, y: b.y, district: b.district }));
  return {
    width: MOUNTAIN_MAP.width, height: MOUNTAIN_MAP.height, districts: MOUNTAIN_MAP.districts.map((x) => ({ ...x })),
    merchants: MOUNTAIN_MAP.shops.map((s) => ({ x: s.x, y: s.y, district: s.district, rank: s.rank, weight: 1 })),
    buildings, buildingsByDistrict: MOUNTAIN_MAP.districts.map((_, k) => buildings.flatMap((b, i) => (b.district === k ? [i] : []))),
    cumWeights: buildings.map(() => []), digest: 'mountain-test',
  };
}

describe('降落站的预约：山城的混编机队', () => {
  /**
   * 西坡站 6 个停机位（4 架普通无人机加 1 架货运无人机），谷地站 4 个停机位（2 架普通无人机加 1 架货运无人机），续航系数 0.6，就近降落，随机订单。
   * 每步核对占用加预约不超过停机位数，飞机占的停机位总数不超过停机位总数，电量没有耗尽。
   */
  function mixedRun(config: ConfigOverrides, seed: number, perMinute: number): { state: SimState; claimed: number; cargoClaimed: number; worstOver: number; longestWait: number } {
    const state = createState({ scenario: 'threeDistricts', layout: 'default', drones: 6, orderEndStep: 0, keepHistory: true, rangeFactor: 0.6, returnRule: 'nearest', ...config }, mountainWorld());
    const plans = [
      { x: 430, y: 850, drones: 4, bays: 6 },
      { x: 1590.7, y: 920.5, drones: 2, bays: 4 },
    ];
    state.stations = createStations(plans, state.config);
    state.drones = createDrones(plans, state.config);
    state.stats.landWait = state.stations.map(() => []);
    state.stats.bayEmpty = state.stations.map(() => []);
    state.stats.bayTotal = state.stations.map(() => []);
    for (const k of [0, 1]) {
      state.drones.push(makeDrone(state, state.drones.length, state.stations[k]!, 'cargo'));
      state.stations[k]!.occupied += 2;
    }
    expect(droneBayUnits(state)).toBe(bayCount(state));
    const rng = createRng(seed);
    let claimed = 0;
    let cargoClaimed = 0;
    let worstOver = 0;
    let longestWait = 0;
    for (let i = 0; i < 4800; i++) {
      if (i < 3600 && nextInt(rng, 1_000_000) / 1_000_000 < perMinute / 600) {
        addOrder(state, { merchant: nextInt(rng, 28), building: nextInt(rng, 42), portion: nextInt(rng, 6) === 0 ? 2 : 1, prepSteps: 40 + nextInt(rng, 60) });
      }
      step(state);
      const taken = committedBays(state);
      for (const station of state.stations) worstOver = Math.max(worstOver, (taken[station.id] as number) - station.bays);
      for (const d of state.drones) {
        if (d.reserve !== undefined) {
          claimed += 1;
          if (d.kind === 'cargo') cargoClaimed += 1;
        }
        if (d.state === DroneState.LandQueue) longestWait = Math.max(longestWait, state.step - d.queuedAt);
      }
    }
    return { state, claimed, cargoClaimed, worstOver, longestWait };
  }

  it('载量 1：占用加预约没有超过停机位，电量没有耗尽，在上空等降落不超过 10 秒，预约用上了', () => {
    const run = mixedRun({ capacity: 1 }, 41, 30);
    expect(run.claimed).toBeGreaterThan(50);
    expect(run.cargoClaimed).toBeGreaterThan(20);
    expect([run.worstOver, run.state.stats.stranded]).toEqual([0, 0]);
    expect(run.longestWait).toBeLessThanOrEqual(100);
    expect(run.state.orders.filter((o) => o.status === OrderStatus.Delivered).length).toBeGreaterThan(100);
  }, 120_000);

  it('有每天定时的夜市限飞，载量 2、顺路合并：同样成立', () => {
    const run = mixedRun({ capacity: 2, rules: { select: 'deadline', zone: 'global', pool: 'any' }, dailyRestriction: { ...MOUNTAIN_NIGHT_MARKET_AIRSPACE } }, 42, 30);
    expect(run.claimed).toBeGreaterThan(50);
    expect(run.cargoClaimed).toBeGreaterThan(20);
    expect([run.worstOver, run.state.stats.stranded]).toEqual([0, 0]);
    expect(run.longestWait).toBeLessThanOrEqual(100);
    expect(run.state.orders.filter((o) => o.status === OrderStatus.Delivered).length).toBeGreaterThan(100);
  }, 120_000);
});
