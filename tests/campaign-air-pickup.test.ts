// 返程接单：回站路上、手上没有任务的无人机也能接单，不降落，直接转向取餐点。
// 前几组用手工摆好的局面核对规则的每一条，后几组在自动玩家打出来的局面上逐步核对停机位、电量和存档。
import { describe, expect, it } from 'vitest';
import { AIR_PICKUP_PRICE, DAY_STEPS, DroneState, OrderStatus, RANGE, StopKind, addOrder, createState, dispatchRound, hashState, inboundTo, previewDispatch, quoteCommand, step } from '../src/core/index.ts';
import type { Drone, SimState } from '../src/core/index.ts';
import { airPickupOn } from '../src/core/equipment.ts';
import { dropFromRoute, isAirFree } from '../src/core/systems/drones.ts';
import { backDistance } from '../src/core/systems/stations.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { STR } from '../src/content/strings.zh.ts';
import { forecastCommand, forecastOptionName, upgradeForecast } from '../src/ui/forecast.ts';
import { airPickupItem } from '../src/ui/tags.ts';
import { computeUiData, upgradeRows } from '../src/ui/view-model.ts';
import { playGame } from '../tools/autoplay-lib.ts';
import { campaignOf, expectRejected, must, quietState, roofWhere, withMoney } from './campaign-helpers.ts';

/** 站 0 在 (490, 610)，店 12 在 (477, 538)，楼 3 在 (444, 657)，楼 6 在 (522, 900)。 */
const SHOP_NEAR_STATION = 12;
const BUILDING_NEAR_STATION = 3;
/** 店 3 在 (768, 379)，离第二座站最近，楼 1 在 (1091, 464)。 */
const SHOP_EAST = 3;
const SECOND_STATION_ROOF = roofWhere((r) => r.district === 0 && r.x > 1000 && r.y < 500);

function airState(): SimState {
  const state = withMoney(quietState());
  state.equipment.airPickup = true;
  return state;
}

/**
 * 把一架停在站里的无人机放到空中：它刚送完单，正在飞回它预约的站，或者已经在那座站上空等降落。
 * 它占着的停机位随之空出来，和真实的运行中一样。
 */
function sendBack(state: SimState, id: number, at: { x: number; y: number }, options: { battery?: number; queued?: boolean; target?: number } = {}): Drone {
  const d = state.drones[id] as Drone;
  const target = options.target ?? d.home;
  const station = state.stations[target]!;
  (state.stations[d.station]!).occupied -= 1;
  d.battery = options.battery ?? RANGE;
  d.returning = true;
  d.target = target;
  d.departed = d.home;
  if (options.queued === true) {
    d.x = station.x;
    d.y = station.y;
    d.state = DroneState.LandQueue;
    d.station = target;
    d.queuedAt = state.step;
    station.queue.push(id);
  } else {
    d.x = at.x;
    d.y = at.y;
    d.tx = station.x;
    d.ty = station.y;
    d.state = DroneState.Fly;
    d.station = -1;
  }
  return d;
}

function nearShop(offsetY = 20): { x: number; y: number } {
  return { x: 477.28, y: 537.98 - offsetY };
}

function stepUntil(state: SimState, done: () => boolean, limit: number): void {
  for (let i = 0; i < limit && !done(); i++) step(state);
  if (!done()) throw new Error(`the situation did not come up within ${limit} steps`);
}

function order(state: SimState, merchant = SHOP_NEAR_STATION, building = BUILDING_NEAR_STATION) {
  return addOrder(state, { merchant, building, portion: 1, prepSteps: 20 });
}

describe('返程接单：谁能接单', () => {
  it('没买或者关着时，回站路上的无人机不接单，订单等停在停机位上的无人机', () => {
    const state = withMoney(quietState());
    const d = sendBack(state, 0, nearShop());
    expect(airPickupOn(state)).toBe(false);
    const o = order(state);
    dispatchRound(state);
    // 停在停机位上的 1 号机接走
    expect([o.drone, d.route.length]).toEqual([1, 0]);
    state.equipment.airPickup = false;
    expect(airPickupOn(state)).toBe(false);
  });

  it('开着时，回站路上的无人机直接转向取餐点，不降落，订单没有起降排队', () => {
    const state = airState();
    const d = sendBack(state, 0, nearShop());
    sendBack(state, 1, { x: 1500, y: 1000 });
    expect([isAirFree(d), state.stations[0]!.occupied]).toEqual([true, 0]);
    const o = order(state);
    const result = dispatchRound(state);
    expect(result.dispatched).toEqual([o.id]);
    expect(d.route).toEqual([{ kind: StopKind.Pickup, order: o.id }, { kind: StopKind.Drop, order: o.id }]);
    expect([d.state, d.returning, d.target, d.departed, d.station]).toEqual([DroneState.Fly, false, -1, 0, -1]);
    expect([o.status, o.drone, o.departed, o.tAssign, o.gateWait, o.units]).toEqual([OrderStatus.Assigned, 0, 0, state.step, 0, 1]);
    expect([d.tx, d.ty]).toEqual([state.world.merchants[SHOP_NEAR_STATION]!.x, state.world.merchants[SHOP_NEAR_STATION]!.y]);
    // 停机位上没有人，起降口队列里没有人：它没有降落，也没有起飞
    expect([state.stations[0]!.occupied, state.stations[0]!.queue.length, inboundTo(state, 0)]).toEqual([0, 0, 1]);
  });

  it('送完这一单之后照常选站回站，落地时占用停机位，电量没有耗尽', () => {
    const state = airState();
    const d = sendBack(state, 0, nearShop());
    sendBack(state, 1, { x: 1500, y: 1000 });
    const o = order(state);
    dispatchRound(state);
    stepUntil(state, () => o.status === OrderStatus.Delivered, 400);
    expect(o.tDeliver - o.tOrder).toBeLessThan(150);
    // 刚送完：回到站 0，预约重新记上
    expect([d.returning, d.target]).toEqual([true, 0]);
    expect(inboundTo(state, 0)).toBe(2);
    stepUntil(state, () => d.state === DroneState.Dock, 400);
    expect([d.station, d.home, d.target, d.returning, d.departed]).toEqual([0, 0, -1, false, -1]);
    expect(state.stations[0]!.occupied).toBe(1);
    expect(state.stats.stranded).toBe(0);
    expect(d.battery).toBeGreaterThan(0);
  });

  it('在上空等降落的无人机也能接单，接单时离开起降口的队列', () => {
    const state = airState();
    const d = sendBack(state, 0, nearShop(), { queued: true });
    sendBack(state, 1, { x: 1500, y: 1000 });
    expect(state.stations[0]!.queue).toEqual([0]);
    const o = order(state);
    dispatchRound(state);
    expect(o.drone).toBe(0);
    expect(state.stations[0]!.queue).toEqual([]);
    expect([d.state, d.station, d.returning, d.target]).toEqual([DroneState.Fly, -1, false, -1]);
    expect(d.tx).toBeCloseTo(state.world.merchants[SHOP_NEAR_STATION]!.x, 6);
  });

  it('开始降落之后不能再接单', () => {
    const state = airState();
    const d = sendBack(state, 0, nearShop(), { queued: true });
    sendBack(state, 1, { x: 1500, y: 1000 });
    d.state = DroneState.Land;
    d.returning = false;
    d.target = -1;
    d.tEnd = state.step + 8;
    state.stations[0]!.queue.length = 0;
    state.stations[0]!.occupied += 1;
    expect(isAirFree(d)).toBe(false);
    const o = order(state);
    dispatchRound(state);
    expect(o.drone).toBe(1);
  });

  it('派给到店最快的一架：停机位上的无人机要先起飞，所以更近的空中无人机更快，稍远的则不如停机位上的', () => {
    // 1 号机停在站里，离店 73 单位，要先起飞 0.8 秒，到店约 1.47 秒；空中的 0 号机离店 100 单位，到店 0.91 秒，离店 180 单位时 1.64 秒
    const faster = airState();
    sendBack(faster, 0, nearShop(100));
    const a = order(faster);
    dispatchRound(faster);
    expect(a.drone).toBe(0);
    const slower = airState();
    sendBack(slower, 0, nearShop(180));
    const b = order(slower);
    dispatchRound(slower);
    expect(b.drone).toBe(1);
  });

  it('电量不够送完这一单再回到站点上空，就不接，够了才接', () => {
    // 到店 20，店到楼 124，悬停余量 150，保留电量 700，楼回站 66，共需要约 1060
    const low = airState();
    sendBack(low, 0, nearShop(), { battery: 1000 });
    sendBack(low, 1, { x: 1500, y: 1000 }, { battery: 1000 });
    const a = order(low);
    dispatchRound(low);
    expect(a.status).toBe(OrderStatus.Pending);
    const enough = airState();
    sendBack(enough, 0, nearShop(), { battery: 1200 });
    sendBack(enough, 1, { x: 1500, y: 1000 }, { battery: 1000 });
    const b = order(enough);
    dispatchRound(enough);
    expect(b.drone).toBe(0);
  });

  it('协同策略按它原来要回的站判断：仅限最近站点时，别的站的无人机不接，全站协同和延迟支援满 10 秒后才接', () => {
    function scenario(zone: string, ageSteps: number): { state: SimState; o: ReturnType<typeof order> } {
      const state = airState();
      must(state, { type: 'buildStation', roof: SECOND_STATION_ROOF });
      state.rules.zone = zone;
      // 0 号机从 0 号站出发，现在在东边的店 3 旁边；1 号机也在空中，很远
      sendBack(state, 0, { x: 760, y: 400 });
      sendBack(state, 1, { x: 1500, y: 1500 });
      state.step += ageSteps;
      const o = addOrder(state, { merchant: SHOP_EAST, building: 1, portion: 1, prepSteps: 20, tOrder: state.step - ageSteps });
      expect(o.home).toBe(1);
      return { state, o };
    }
    for (const [zone, age, taken] of [['strict', 0, false], ['strict', 200, false], ['hybrid', 0, false], ['hybrid', 100, true], ['global', 0, true]] as const) {
      const { state, o } = scenario(zone, age);
      dispatchRound(state);
      expect(o.status === OrderStatus.Assigned, `${zone} after ${age} steps`).toBe(taken);
    }
    // 离店最近的站就是它要回的站时，仅限最近站点也接
    const state = airState();
    state.rules.zone = 'strict';
    sendBack(state, 0, nearShop());
    sendBack(state, 1, { x: 1500, y: 1500 });
    const o = order(state);
    dispatchRound(state);
    expect(o.drone).toBe(0);
  });

  it('接单的无人机算这座站出发的一趟：订单上记的出发站和飞机的出发站都是它原来要回的站', () => {
    const state = airState();
    must(state, { type: 'buildStation', roof: SECOND_STATION_ROOF });
    const d = sendBack(state, 0, { x: 760, y: 400 }, { target: 1 });
    sendBack(state, 1, { x: 1500, y: 1500 });
    state.rules.zone = 'global';
    const o = addOrder(state, { merchant: SHOP_EAST, building: 1, portion: 1, prepSteps: 20 });
    dispatchRound(state);
    expect([o.drone, o.departed, d.departed]).toEqual([0, 1, 1]);
  });

  it('接单之后订单被取消：无人机转为回站，不会带着空路线停在空中', () => {
    const state = airState();
    const d = sendBack(state, 0, nearShop());
    sendBack(state, 1, { x: 1500, y: 1000 });
    const o = order(state);
    dispatchRound(state);
    dropFromRoute(state, d, o.id, state.step);
    expect([d.route.length, d.returning, d.state]).toEqual([0, true, DroneState.Fly]);
    expect(d.target).toBe(0);
    stepUntil(state, () => d.state === DroneState.Dock, 400);
    expect(state.stats.stranded).toBe(0);
  });

  it('就近降落开着：最近的有空位的站飞不到时，改去飞得到的最近的站，在上空等降落；没开返程接单时照旧', () => {
    function scenario(air: boolean): { state: SimState; d: Drone } {
      const state = withMoney(quietState({ returnRule: 'nearest' }));
      campaignOf(state).nearestOwned = true;
      must(state, { type: 'buildStation', roof: SECOND_STATION_ROOF });
      must(state, { type: 'buyBay', station: 0 });
      must(state, { type: 'buyBay', station: 1 });
      const id = must(state, { type: 'buyDrone', station: 1 });
      // 0 号站的两个停机位都停着无人机，1 号站空着。3 号机离 0 号站只有 14 单位，电量 500，到 1 号站要飞约 600
      const d = state.drones[id] as Drone;
      state.stations[1]!.occupied -= 1;
      state.stations[0]!.bays = 2;
      d.x = 500;
      d.y = 620;
      d.battery = 500;
      d.state = DroneState.Fly;
      d.station = -1;
      const o = order(state);
      d.route = [{ kind: StopKind.Pickup, order: o.id }, { kind: StopKind.Drop, order: o.id }];
      state.pending.splice(state.pending.indexOf(o.id), 1);
      if (air) state.equipment.airPickup = true;
      return { state, d };
    }
    const off = scenario(false);
    dropFromRoute(off.state, off.d, off.state.orders[0]!.id, off.state.step);
    expect([off.d.returning, off.d.target]).toEqual([true, 1]);
    const on = scenario(true);
    expect(on.state.stations[0]!.occupied).toBe(2);
    dropFromRoute(on.state, on.d, on.state.orders[0]!.id, on.state.step);
    expect([on.d.returning, on.d.target]).toEqual([true, 0]);
  });

  it('就近降落开着：派单前按到最近的站估计返航距离，送完之后实际选最近的有空位的站，最近的站满了就改去别的站', () => {
    const state = airState();
    state.returnRule = 'nearest';
    campaignOf(state).nearestOwned = true;
    must(state, { type: 'buildStation', roof: SECOND_STATION_ROOF });
    // 0 号站的两个停机位都停着无人机，3 号机是 1 号站的，刚送完楼 3 的单，在楼 3 上空
    const id = must(state, { type: 'buyDrone', station: 1 });
    const d = state.drones[id] as Drone;
    state.stations[1]!.occupied -= 1;
    const spot = state.world.buildings[BUILDING_NEAR_STATION]!;
    Object.assign(d, { x: spot.x, y: spot.y, state: DroneState.Fly, station: -1 });
    const o = order(state);
    state.pending.splice(state.pending.indexOf(o.id), 1);
    d.route = [{ kind: StopKind.Pickup, order: o.id }, { kind: StopKind.Drop, order: o.id }];
    const away = (station: number): number => Math.hypot(spot.x - state.stations[station]!.x, spot.y - state.stations[station]!.y);
    expect(away(0)).toBeLessThan(away(1));
    // 估计只看最近的站，不管空位，返程接单开着和关着都一样
    expect(backDistance(state, d, spot.x, spot.y)).toBeCloseTo(away(0), 9);
    state.equipment.airPickup = false;
    expect(backDistance(state, d, spot.x, spot.y)).toBeCloseTo(away(0), 9);
    // 实际选站时最近的 0 号站没有空位，改去 1 号站
    dropFromRoute(state, d, o.id, state.step);
    expect(d.target).toBe(1);
  });

  it('载量 2 并且合单时，订单可以插进返程接单的无人机的路线，一起送', () => {
    const state = airState();
    state.capacity = 2;
    state.rules.pool = 'any';
    const d = sendBack(state, 0, nearShop());
    sendBack(state, 1, { x: 1500, y: 1000 });
    const first = order(state, SHOP_NEAR_STATION, BUILDING_NEAR_STATION);
    const second = order(state, SHOP_NEAR_STATION, 12);
    dispatchRound(state);
    expect([first.drone, second.drone]).toEqual([0, 0]);
    expect(d.route).toHaveLength(4);
    stepUntil(state, () => second.status === OrderStatus.Delivered && first.status === OrderStatus.Delivered, 600);
    expect([first.shared, second.shared]).toEqual([true, true]);
  });

  it('派单预览和实际派单一致：预览里这一轮会派出的订单，就是随后派出的订单，顺序相同', () => {
    const state = airState();
    sendBack(state, 0, nearShop(40));
    sendBack(state, 1, { x: 700, y: 700 });
    const a = order(state, SHOP_NEAR_STATION, 3);
    const b = order(state, 13, 4);
    const c = order(state, 6, 9);
    const preview = previewDispatch(state);
    const result = dispatchRound(state);
    expect(result.dispatched).toEqual(preview.ids.slice(0, preview.dispatching));
    expect(new Set([a.id, b.id, c.id]).size).toBe(3);
    expect(result.dispatched.length).toBeGreaterThan(0);
  });
});

describe('返程接单：关着时和没有这项改装时完全相同', () => {
  it('开关关着的状态每一步都和没有这一项的状态一样（除了这一项本身）', () => {
    const plain = quietState();
    const off = quietState();
    off.equipment.airPickup = false;
    for (let i = 0; i < 1500; i++) {
      // 每 25 步来一单，店和楼轮着换，隔几单有一张大单
      if (i % 25 === 0 && i < 1200) {
        const k = i / 25;
        for (const state of [plain, off]) addOrder(state, { merchant: k % 14, building: (k * 5) % 40, portion: k % 4 === 0 ? 2 : 1, prepSteps: 30 + k });
      }
      step(plain);
      step(off);
      const copy = structuredClone(off);
      delete copy.equipment.airPickup;
      expect(hashState(copy), `step ${plain.step}`).toBe(hashState(plain));
    }
    expect(plain.orders.filter((o) => o.status === OrderStatus.Delivered).length).toBeGreaterThan(10);
  });
});

/** 自动玩家打到第 days 天的局面，有多座站和几十架无人机。 */
function midGame(seed: number, days: number): SimState {
  const outcome = playGame('balanced', seed, { days, expanded: true, light: true });
  const state = outcome.state;
  campaignOf(state).money += 20000;
  return state;
}

interface Audit {
  airAssigned: number;
  worstOver: number;
  worstTotal: number;
  waits: number;
}

/** 推进若干步，逐步核对：停机位没有超员、没有预约超过停机位、飞机总数没有超过停机位总数、电量没有耗尽。 */
function runAudit(state: SimState, steps: number, strict: boolean): Audit {
  const audit: Audit = { airAssigned: 0, worstOver: 0, worstTotal: 0, waits: 0 };
  const strandedBefore = state.stats.stranded;
  for (let i = 0; i < steps; i++) {
    const candidates = state.step % 5 === 0 ? state.drones.filter(isAirFree).map((d) => d.id) : [];
    step(state);
    for (const id of candidates) if ((state.drones[id] as Drone).route.length > 0) audit.airAssigned += 1;
    if (state.step % 5 !== 0) continue;
    const live = state.drones.filter((d) => !d.removed);
    const bays = state.stations.reduce((sum, s) => sum + (s.removed ? 0 : s.bays), 0);
    audit.worstTotal = Math.max(audit.worstTotal, live.length - bays);
    for (const s of state.stations) {
      if (s.removed) continue;
      audit.worstOver = Math.max(audit.worstOver, s.occupied - s.bays);
      if (strict) audit.worstOver = Math.max(audit.worstOver, s.occupied + inboundTo(state, s.id) - s.bays);
    }
    for (const d of live) {
      if (d.state === DroneState.LandQueue) audit.waits = Math.max(audit.waits, state.step - d.queuedAt);
      if (strict) expect(d.battery, `drone ${d.id} at step ${state.step}`).toBeGreaterThan(0);
    }
  }
  if (strict) expect(state.stats.stranded - strandedBefore).toBe(0);
  return audit;
}

describe('返程接单：自动玩家打出来的局面里逐步核对', () => {
  it('回原站：两个游戏日里没有停机位超员、没有预约超过停机位、没有电量耗尽，无人机总数不超过停机位总数', () => {
    const state = midGame(21, 14);
    expect(state.stations.filter((s) => !s.removed).length).toBeGreaterThanOrEqual(2);
    state.equipment.airPickup = true;
    const audit = runAudit(state, 2 * DAY_STEPS, true);
    expect(audit.airAssigned).toBeGreaterThan(100);
    expect([audit.worstOver, audit.worstTotal]).toEqual([0, 0]);
    expect(state.stats.stranded).toBe(0);
  });

  it('就近降落同时开着：停机位没有超员，无人机总数不超过停机位总数，在上空等降落的时间不超过 10 秒', () => {
    const state = midGame(22, 14);
    state.equipment.airPickup = true;
    state.returnRule = 'nearest';
    campaignOf(state).nearestOwned = true;
    const audit = runAudit(state, 2 * DAY_STEPS, false);
    expect(audit.airAssigned).toBeGreaterThan(100);
    expect(audit.worstOver).toBeLessThanOrEqual(0);
    expect(audit.worstTotal).toBeLessThanOrEqual(0);
    expect(audit.waits).toBeLessThanOrEqual(100);
  });

  it('接了空中的单、手上还在送的无人机，存档读回来和原来的状态一样，继续推进得到同样的结果', () => {
    const state = midGame(23, 12);
    state.equipment.airPickup = true;
    let chain: Drone | undefined;
    for (let i = 0; i < DAY_STEPS && chain === undefined; i++) {
      const air = new Set(state.step % 5 === 0 ? state.drones.filter(isAirFree).map((d) => d.id) : []);
      step(state);
      chain = state.drones.find((d) => air.has(d.id) && d.route.length > 0);
    }
    expect(chain).toBeDefined();
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(loaded.state.equipment.airPickup).toBe(true);
    expect(hashState(loaded.state)).toBe(hashState(state));
    for (let i = 0; i < 600; i++) {
      step(state);
      step(loaded.state);
    }
    expect(hashState(loaded.state)).toBe(hashState(state));
  });

  it('飞行中途关掉返程接单：已经在送的单照常送完，之后回站，不再有无人机在返程接单', () => {
    const state = midGame(24, 12);
    state.equipment.airPickup = true;
    runAudit(state, 600, true);
    state.equipment.airPickup = false;
    const audit = runAudit(state, DAY_STEPS, true);
    expect(audit.airAssigned).toBe(0);
    expect(audit.worstOver).toBe(0);
  });

  it('沙盒模式也能用：开着时没有停机位超员，无人机之间接单后电量不耗尽', () => {
    const state = createState({ scenario: 'threeDistricts', drones: 6, peakRate: 40, seed: 5 });
    state.equipment.airPickup = true;
    const audit = runAudit(state, 3000, true);
    expect(audit.airAssigned).toBeGreaterThan(10);
    expect([audit.worstOver, audit.worstTotal]).toEqual([0, 0]);
  });
});

function afterEnding(state: SimState): SimState {
  campaignOf(state).ending = { step: state.step, days: 2, orders: 100 };
  return state;
}

const buy = { type: 'buyAirPickup' } as const;
const toggle = (on: boolean) => ({ type: 'setAirPickup', on }) as const;

describe('返程接单：购买和开关', () => {
  it('结局之前不能买，结局之后按价格买下，买下时开着，买过不再收费', () => {
    const state = withMoney(quietState());
    expectRejected(state, buy, 'postEndingLocked');
    afterEnding(state);
    const campaign = campaignOf(state);
    const before = campaign.money;
    expect(quoteCommand(state, buy)).toEqual({ ok: true, reason: null, kind: 'buy', price: AIR_PICKUP_PRICE });
    must(state, buy);
    expect(campaign.money).toBe(before - AIR_PICKUP_PRICE);
    expect([state.equipment.airPickup, airPickupOn(state)]).toEqual([true, true]);
    expectRejected(state, buy, 'alreadyOwned');
    expect(campaign.money).toBe(before - AIR_PICKUP_PRICE);
  });

  it('资金不够时不能买，状态一点不变，价签仍写出价格', () => {
    const state = afterEnding(withMoney(quietState(), AIR_PICKUP_PRICE - 1));
    expectRejected(state, buy, 'notEnoughMoney');
    expect(quoteCommand(state, buy).price).toBe(AIR_PICKUP_PRICE);
    expect(state.equipment.airPickup).toBeUndefined();
  });

  it('半价改装次数照常抵扣', () => {
    const state = afterEnding(withMoney(quietState()));
    const campaign = campaignOf(state);
    campaign.progress.rewards.discounts = 1;
    const before = campaign.money;
    must(state, buy);
    expect([campaign.money, campaign.progress.rewards.discounts]).toEqual([before - AIR_PICKUP_PRICE / 2, 0]);
  });

  it('买下之后可以随时免费开关，关掉再买仍是买过，没买之前开关不能用', () => {
    const state = afterEnding(withMoney(quietState()));
    expectRejected(state, toggle(true), 'ruleLocked');
    must(state, buy);
    const campaign = campaignOf(state);
    const money = campaign.money;
    expect(quoteCommand(state, toggle(false))).toEqual({ ok: true, reason: null, kind: 'free', price: 0 });
    must(state, toggle(false));
    expect([state.equipment.airPickup, airPickupOn(state), campaign.money]).toEqual([false, false, money]);
    expectRejected(state, buy, 'alreadyOwned');
    must(state, toggle(true));
    expect([state.equipment.airPickup, airPickupOn(state), campaign.money]).toEqual([true, true, money]);
    expectRejected(state, { type: 'setAirPickup', on: 1 as unknown as boolean }, 'unknownTarget');
  });

  it('开关和购买随存档保存，读回来是同一个状态', () => {
    for (const on of [true, false]) {
      const state = afterEnding(withMoney(quietState()));
      must(state, buy);
      must(state, toggle(on));
      const saved = serializeSave(state, 0);
      if (!saved.ok) throw new Error(saved.reason.message);
      const loaded = parseSave(saved.text);
      if (!loaded.ok) throw new Error(loaded.reason.message);
      expect(loaded.state.equipment.airPickup).toBe(on);
      expect(hashState(loaded.state)).toBe(hashState(state));
    }
    const bad = afterEnding(withMoney(quietState()));
    (bad.equipment as { airPickup?: unknown }).airPickup = 3;
    const saved = serializeSave(bad, 0);
    if (saved.ok) expect(parseSave(saved.text).ok).toBe(false);
  });
});

describe('返程接单：改装单里的一行', () => {
  it('说明写「回站途中或在站点上空等待降落的空闲无人机可直接接单」，与核心里能接单的状态一致：飞回站和在站点上空盘旋能接，开始降落以后不能', () => {
    expect(STR.upgrades.airPickup.desc).toBe('回站途中或在站点上空等待降落的空闲无人机可直接接单');
    const base = { removed: false, returning: true, route: [], transfer: undefined } as unknown as Drone;
    const free = (droneState: number): boolean => isAirFree({ ...base, state: droneState } as Drone);
    expect([DroneState.Fly, DroneState.LandQueue].map(free)).toEqual([true, true]);
    const others = [DroneState.Dock, DroneState.TakeoffQueue, DroneState.Takeoff, DroneState.Prep, DroneState.Pick, DroneState.Drop, DroneState.Land, DroneState.TransferQueue, DroneState.Charge];
    expect(others.map(free)).toEqual(others.map(() => false));
    // 手上还有任务的不空闲
    expect(isAirFree({ ...base, state: DroneState.Fly, route: [{ kind: StopKind.Drop, order: 0 }] } as Drone)).toBe(false);
  });

  it('结局之前不列，结局之后列在机队改装和三层货箱后面，没钱时变淡', () => {
    const state = quietState();
    campaignOf(state).money = 0;
    expect(airPickupItem(state)).toBeNull();
    expect(computeUiData(state)?.airPickup).toBeUndefined();
    afterEnding(state);
    expect(airPickupItem(state)).toEqual({ key: 'airPickup', price: AIR_PICKUP_PRICE, note: 'desc', dim: true, click: { kind: 'run', command: buy } });
    campaignOf(state).money = AIR_PICKUP_PRICE;
    const d = computeUiData(state)!;
    expect(d.airPickup).toMatchObject({ note: 'desc', dim: false });
    const keys = upgradeRows(d, null).map((row) => row.key);
    expect(keys.at(-1)).toBe('airPickup');
    expect(keys.indexOf('airPickup')).toBeGreaterThan(keys.indexOf('battery'));
  });

  it('买下之后变成开关：写现在开着还是关着，点击切换，成功后给系统提示', () => {
    const state = afterEnding(withMoney(quietState()));
    must(state, buy);
    expect(airPickupItem(state)).toEqual({
      key: 'airPickup',
      price: AIR_PICKUP_PRICE,
      note: 'toggle',
      dim: false,
      click: { kind: 'run', command: toggle(false), done: '返程接单已关闭。' },
      on: true,
    });
    must(state, toggle(false));
    expect(airPickupItem(state)).toMatchObject({ note: 'toggle', on: false, click: { kind: 'run', command: toggle(true), done: '返程接单已开启。' } });
  });

  it('能推演：买下、开启、关闭各有一个选项，名称和命令对得上', () => {
    const state = afterEnding(withMoney(quietState()));
    const bought = airPickupItem(state)!;
    expect(upgradeForecast(bought)).toEqual({ kind: 'airPickupBuy' });
    must(state, buy);
    expect(upgradeForecast(airPickupItem(state)!)).toEqual({ kind: 'airPickupOff' });
    must(state, toggle(false));
    expect(upgradeForecast(airPickupItem(state)!)).toEqual({ kind: 'airPickupOn' });
    expect([forecastOptionName({ kind: 'airPickupBuy' }), forecastOptionName({ kind: 'airPickupOn' }), forecastOptionName({ kind: 'airPickupOff' })]).toEqual(['返程接单', '开启返程接单', '关闭返程接单']);
    expect(forecastCommand({ kind: 'airPickupBuy' })).toEqual(buy);
  });

  it('词表：名称带价格，说明不带句号，买下之后的开关文字齐全', () => {
    const text = STR.upgrades.airPickup;
    expect(text.name).toBe('返程接单 ¥{price}');
    expect(text.desc).not.toMatch(/[。！？]$/);
    expect([text.ownedName, text.ownedOn, text.ownedOff, text.turnOn, text.turnOff]).toEqual(['返程接单', '已开启', '已关闭', '开启', '关闭']);
    expect([STR.system.airPickupOn, STR.system.airPickupOff]).toEqual(['返程接单已开启。', '返程接单已关闭。']);
  });
});
