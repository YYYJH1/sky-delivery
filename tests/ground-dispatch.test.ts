import { describe, expect, it } from 'vitest';
import {
  OrderStatus, VehicleState, createRoadNetwork, dispatchRound, hashState, orderReason, previewDispatch, setGroundDispatchMode, step, stepLight,
} from '../src/core/index.ts';
import type { FlightRestriction, GroundDispatchMode, Order, RoadNetwork, SimState } from '../src/core/index.ts';
import { insideFlightRestriction } from '../src/core/flight-path.ts';
import { bestRide, makeVehicleDrafts } from '../src/core/ground/index.ts';
import { getPoolRule } from '../src/core/dispatch/index.ts';
import { groundState, orderOn, run, runTo } from './ground-helpers.ts';

/**
 * 店和地面站在同一个节点上，楼在 length 之外：车取餐不用走，送达走 length。
 * 无人机停在店里，店到楼 110，所以无人机从派单到送达是 8 + 12 + 10 + 12 = 42 步。
 */
function tieState(length: number, mode: GroundDispatchMode = 'eta'): SimState {
  const network: RoadNetwork = createRoadNetwork({
    nodes: [{ x: 0, y: 0, shops: [0] }, { x: length, y: 0, buildings: [0] }],
    edges: [{ a: 0, b: 1 }],
  });
  const state = groundState({ drone: 'near', network, mode });
  Object.assign(state.world.merchants[0]!, { x: 0, y: 0 });
  Object.assign(state.world.buildings[0]!, { x: 110, y: 0 });
  return state;
}

const carrier = (order: { vehicle?: number; drone: number }): 'vehicle' | 'drone' | 'none' =>
  order.vehicle !== undefined ? 'vehicle' : order.drone >= 0 ? 'drone' : 'none';

describe('按预计送达的时刻在无人机和车之间选', () => {
  it('无人机更早送到，给无人机：无人机 82 步，车 124 步', () => {
    const state = groundState({ drone: 'near' });
    const order = orderOn(state);
    run(state, 1);
    expect(carrier(order)).toBe('drone');
    expect(order.drone).toBe(0);
    runTo(state, 400);
    expect(order.tDeliver).toBe(82);
  });

  it('车更早送到，给车：无人机停在远处，飞过来要 225 步，车 124 步', () => {
    const state = groundState({ drone: 'far' });
    const order = orderOn(state);
    run(state, 1);
    expect(carrier(order)).toBe('vehicle');
    expect(order.drone).toBe(-1);
    runTo(state, 400);
    expect(order.tDeliver).toBe(124);
  });

  it('时刻相同给无人机，车早一步才给车：车送达路上走 99、无人机 42 步，两边都是 42', () => {
    const tie = tieState(99);
    const order = orderOn(tie);
    run(tie, 1);
    expect(carrier(order)).toBe('drone');
    runTo(tie, 100);
    expect(order.tDeliver).toBe(42);

    // 车的路 93.5 是 17 步，车 41 步送到，早一步
    const early = tieState(93.5);
    const faster = orderOn(early);
    run(early, 1);
    expect(carrier(faster)).toBe('vehicle');
    runTo(early, 100);
    expect(faster.tDeliver).toBe(41);

    // 车的路 104.5 是 19 步，车 43 步，晚一步
    const late = tieState(104.5);
    const slower = orderOn(late);
    run(late, 1);
    expect(carrier(slower)).toBe('drone');
  });

  it('同样的订单、同样的状态，派单的结果固定：存档前后都一样', () => {
    const make = (): SimState => {
      const state = tieState(99);
      orderOn(state);
      orderOn(state, { prep: 3 });
      return state;
    };
    const a = make();
    const b = make();
    run(a, 1);
    run(b, 1);
    expect(a.orders.map(carrier)).toEqual(b.orders.map(carrier));
    expect(hashState(a)).toBe(hashState(b));
  });
});

describe('副本用的轻量派单', () => {
  it('有车时，轻量推进给出同样的承运、同样的取送时刻和同样的车的路线', () => {
    const make = (): SimState => {
      const state = groundState({ drone: 'far', pool: 'any' });
      orderOn(state, { merchant: 0, building: 0 });
      orderOn(state, { merchant: 0, building: 1 });
      orderOn(state, { merchant: 1, building: 1, prep: 30 });
      return state;
    };
    const full = make();
    const light = make();
    for (let i = 0; i < 500; i++) {
      step(full);
      stepLight(light);
      expect(light.ground).toEqual(full.ground);
      expect(light.orders.map((order) => [order.status, order.vehicle, order.drone, order.tAssign, order.tPick, order.tDeliver]))
        .toEqual(full.orders.map((order) => [order.status, order.vehicle, order.drone, order.tAssign, order.tPick, order.tDeliver]));
    }
    expect(full.orders.some((order) => order.vehicle !== undefined)).toBe(true);
    expect(full.orders.every((order) => order.status === OrderStatus.Delivered)).toBe(true);
  });
});

describe('限飞期间把车留给限飞区里的单', () => {
  /** 限飞区放在无关的地方，不挡无人机，只用来给「限飞期间」定一个时间窗。 */
  const away = (start: number, end: number): FlightRestriction => ({ x0: 1000, y0: 1000, x1: 1100, y1: 1100, start, end });
  /** 限飞区包住楼 0（330, 220）：限飞期间无人机送不进去。 */
  const around = (start: number, end: number): FlightRestriction => ({ x0: 280, y0: 170, x1: 380, y1: 270, start, end });

  it('限飞期间，取餐点和送达点都在限飞区外的单交给无人机，即使车更早；按预计送达选时给车', () => {
    // 无人机停在远处，飞过来要 225 步，车 124 步
    const reserve = groundState({ drone: 'far', mode: 'reserveDuringRestriction', restriction: away(0, 1000) });
    const order = orderOn(reserve);
    run(reserve, 1);
    expect(carrier(order)).toBe('drone');
    runTo(reserve, 400);
    expect(order.tDeliver).toBeGreaterThan(124);

    const eta = groundState({ drone: 'far', mode: 'eta', restriction: away(0, 1000) });
    const other = orderOn(eta);
    run(eta, 1);
    expect(carrier(other)).toBe('vehicle');
    runTo(eta, 400);
    expect(other.tDeliver).toBe(124);
  });

  it('限飞期间，送达点在限飞区里的单照常和车比较：只有车送得进去，两种派单方式都给车', () => {
    for (const mode of ['eta', 'reserveDuringRestriction'] as const) {
      const state = groundState({ drone: 'near', mode, restriction: around(0, 1000) });
      const order = orderOn(state);
      run(state, 1);
      expect(carrier(order)).toBe('vehicle');
      expect(orderReason(state, order.id)).toBe('ground');
      runTo(state, 300);
      expect(order).toMatchObject({ status: OrderStatus.Delivered, tDeliver: 124 });
    }
  });

  it('限飞期间，取餐点在限飞区里的单也留给车', () => {
    // 限飞区包住店 0（330, 0）
    const state = groundState({ drone: 'near', mode: 'reserveDuringRestriction', restriction: { x0: 280, y0: -50, x1: 380, y1: 50, start: 0, end: 1000 } });
    const order = orderOn(state, { merchant: 0, building: 1 });
    run(state, 1);
    expect(carrier(order)).toBe('vehicle');
  });

  it('送达点在限飞区里的单，无人机赶在解除之后更早送到时给无人机，和车一样按预计送达比', () => {
    // 第 90 步下单，限飞到第 100 步解除，无人机 82 步送到（必在解除之后），车 124 步
    const state = groundState({ drone: 'near', mode: 'reserveDuringRestriction', restriction: around(0, 100) });
    runTo(state, 90);
    const order = orderOn(state);
    run(state, 1);
    expect(carrier(order)).toBe('drone');
  });

  it('限飞之前和限飞解除之后，两种派单方式一样：车更早就给车', () => {
    const before = groundState({ drone: 'far', mode: 'reserveDuringRestriction', restriction: away(100, 600) });
    const early = orderOn(before);
    run(before, 1);
    expect(carrier(early)).toBe('vehicle');

    const after = groundState({ drone: 'far', mode: 'reserveDuringRestriction', restriction: away(0, 500) });
    runTo(after, 500);
    const late = orderOn(after);
    run(after, 1);
    expect(carrier(late)).toBe('vehicle');
  });

  it('限飞期间是 start 起、end 前：第 end 步起解除，第 start 步起生效', () => {
    // 限飞的最后一步（第 495 步派单）还在限飞期间，派单每 5 步一轮
    const last = groundState({ drone: 'far', mode: 'reserveDuringRestriction', restriction: away(0, 500) });
    runTo(last, 495);
    const edge = orderOn(last);
    run(last, 1);
    expect(carrier(edge)).toBe('drone');

    // 第 100 步限飞生效，这一轮派单已经算限飞期间
    const first = groundState({ drone: 'far', mode: 'reserveDuringRestriction', restriction: away(100, 600) });
    runTo(first, 100);
    const opening = orderOn(first);
    run(first, 1);
    expect(carrier(opening)).toBe('drone');
  });

  it('没有限飞的状态，把车留给限飞区里的单和按预计送达选一样', () => {
    const state = groundState({ drone: 'far', mode: 'reserveDuringRestriction' });
    const order = orderOn(state);
    run(state, 1);
    expect(carrier(order)).toBe('vehicle');
  });

  it('同一批订单：限飞期间车只接广场里的单，普通单留给无人机；按预计送达选时车也接普通单', () => {
    // 楼 1（0, 220）在限飞区外，楼 0（330, 220）在限飞区里；无人机停在远处，两辆车对两张单都更早
    const make = (mode: GroundDispatchMode): { inside: Order; ordinary: Order; state: SimState } => {
      const state = groundState({ drone: 'far', mode, restriction: around(0, 1000), vehicles: 2, pool: 'single' });
      const inside = orderOn(state, { merchant: 0, building: 0 });
      const ordinary = orderOn(state, { merchant: 1, building: 1 });
      run(state, 1);
      return { inside, ordinary, state };
    };
    const reserve = make('reserveDuringRestriction');
    expect([carrier(reserve.inside), carrier(reserve.ordinary)]).toEqual(['vehicle', 'drone']);
    const eta = make('eta');
    expect([carrier(eta.inside), carrier(eta.ordinary)]).toEqual(['vehicle', 'vehicle']);
  });

  it('派单方式可以在运行中改', () => {
    const state = groundState({ drone: 'far', restriction: away(0, 1000) });
    const first = orderOn(state);
    run(state, 5);
    expect(carrier(first)).toBe('vehicle');
    setGroundDispatchMode(state, 'reserveDuringRestriction');
    const second = orderOn(state, { merchant: 1, building: 1 });
    run(state, 1);
    expect(carrier(second)).toBe('drone');
    expect(state.ground?.mode).toBe('reserveDuringRestriction');
    expect(() => setGroundDispatchMode(state, 'nearest' as never)).toThrow(RangeError);
    expect(() => setGroundDispatchMode(state, 'groundFirstDuringRestriction' as never)).toThrow(RangeError);
  });
});

describe('一轮里几张订单的分配', () => {
  it('给了车的订单不占无人机的名额：A 给车，B 同一轮给唯一的一架空闲无人机', () => {
    // 无人机停在远处，A 的店近，车比无人机早；B 的店在对面，车被 A 占着又不合单，无人机接
    const state = groundState({ drone: 'far', pool: 'single' });
    const a = orderOn(state, { merchant: 0, building: 0 });
    const b = orderOn(state, { merchant: 1, building: 1 });
    run(state, 1);
    expect(carrier(a)).toBe('vehicle');
    expect(carrier(b)).toBe('drone');
    expect(state.pending).toEqual([]);
  });

  it('派单预览和实际派单一致：先派给车的，再派给无人机的', () => {
    const state = groundState({ drone: 'far', pool: 'single' });
    const a = orderOn(state, { merchant: 0, building: 0 });
    const b = orderOn(state, { merchant: 1, building: 1 });
    const preview = previewDispatch(state);
    expect(preview).toEqual({ ids: [a.id, b.id], dispatching: 2 });
    expect(dispatchRound(state).dispatched).toEqual([a.id, b.id]);
  });

  it('没有空闲的无人机、车又空着：车接，不因为没有无人机就不派', () => {
    const state = groundState({ drone: 'near' });
    state.drones[0]!.battery = 0;
    const order = orderOn(state);
    run(state, 1);
    expect(carrier(order)).toBe('vehicle');
  });

  it('车都忙着又合不了单的订单留在待派队列，车空了再接', () => {
    const state = groundState({ pool: 'single' });
    const a = orderOn(state, { building: 0 });
    const b = orderOn(state, { building: 1 });
    run(state, 1);
    expect([carrier(a), carrier(b)]).toEqual(['vehicle', 'none']);
    expect(state.pending).toEqual([b.id]);
    expect(orderReason(state, b.id)).toBeNull();
    runTo(state, 600);
    expect([a.status, b.status]).toEqual([OrderStatus.Delivered, OrderStatus.Delivered]);
  });

  it('玩家点击插队的订单排在最前，先用车', () => {
    const state = groundState({ pool: 'single' });
    const a = orderOn(state, { building: 0 });
    const b = orderOn(state, { building: 1 });
    b.manualAt = 0;
    run(state, 1);
    expect([carrier(a), carrier(b)]).toEqual(['none', 'vehicle']);
  });

  it('两辆车：订单分给能最早送到的那辆，时刻相同给编号小的', () => {
    const state = groundState({ vehicles: 2, pool: 'single' });
    const a = orderOn(state, { building: 0 });
    const b = orderOn(state, { building: 0 });
    run(state, 1);
    expect([a.vehicle, b.vehicle]).toEqual([0, 1]);
    expect(state.ground?.vehicles.map((v) => v.state)).toEqual([VehicleState.ToShop, VehicleState.ToShop]);
    runTo(state, 400);
    expect([a.tDeliver, b.tDeliver]).toEqual([124, 124]);
  });
});

describe('限飞期间车照常走，无人机绕行或等待', () => {
  // 广场：包住楼 0 和 2 号节点 (330, 220) 的一块限飞区，从第 100 步到第 700 步
  const plaza: FlightRestriction = { x0: 280, y0: 170, x1: 380, y1: 270, start: 100, end: 700 };

  it('送往广场里的单，限飞期间无人机送不了，车照常开进广场送到；没有车时要等到解除之后', () => {
    const state = groundState({ drone: 'near', restriction: plaza });
    runTo(state, 100);
    const order = orderOn(state);
    let insideWhileMoving = false;
    while (state.step < 700) {
      step(state);
      const vehicle = state.ground!.vehicles[0]!;
      const at = { x: state.ground!.network.nodes[vehicle.at]!.x, y: state.ground!.network.nodes[vehicle.at]!.y };
      if (vehicle.path.length === 0 && insideFlightRestriction(plaza, at)) insideWhileMoving = true;
    }
    expect(carrier(order)).toBe('vehicle');
    expect(order.tDeliver).toBe(100 + 124);
    expect(insideWhileMoving).toBe(true);

    // 同一张订单，没有车：限飞期间一直在等，临近解除、飞进广场的那一刻已经在解除之后才派给无人机，送达在 700 步之后
    const alone = groundState({ drone: 'near', restriction: plaza });
    delete alone.ground;
    runTo(alone, 100);
    const waiting = orderOn(alone);
    runTo(alone, 600);
    expect(waiting.status).toBe(OrderStatus.Pending);
    runTo(alone, 1200);
    expect(waiting.status).toBe(OrderStatus.Delivered);
    expect(waiting.tAssign).toBeGreaterThan(600);
    expect(waiting.tDeliver).toBeGreaterThan(700);
  });

  it('同一时刻，一张单由车送进广场，另一张单由无人机绕着广场飞', () => {
    const state = groundState({ drone: 'near', restriction: plaza, pool: 'single' });
    // 店 1 在 (150, 220)，楼 1 在 (500, 220)：直线穿过广场
    Object.assign(state.world.merchants[1]!, { x: 150, y: 220 });
    Object.assign(state.world.buildings[1]!, { x: 500, y: 220 });
    runTo(state, 100);
    const inside = orderOn(state, { merchant: 0, building: 0 });
    const across = orderOn(state, { merchant: 1, building: 1 });
    let both = false;
    while (state.step < 400) {
      step(state);
      if (orderReason(state, inside.id) === 'ground' && orderReason(state, across.id) === 'detour' && inside.status !== OrderStatus.Delivered) both = true;
    }
    expect(carrier(inside)).toBe('vehicle');
    expect(carrier(across)).toBe('drone');
    expect(both).toBe(true);
    expect(across.status).toBe(OrderStatus.Delivered);
    expect(inside.status).toBe(OrderStatus.Delivered);
  });
});

describe('店或楼不在路网上的订单，车送不了', () => {
  /** 路网上只挂了店 0 和楼 0：店 1、楼 1 都不在路网上。 */
  function partialNetwork(): RoadNetwork {
    return createRoadNetwork({
      nodes: [{ x: 0, y: 0 }, { x: 330, y: 0, shops: [0] }, { x: 330, y: 220, buildings: [0] }, { x: 0, y: 220 }],
      edges: [{ a: 0, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 3 }, { a: 3, b: 0 }],
    });
  }

  it('取餐点或送达点不在路网上：没有车能接，空闲的车和手上有任务的车都一样，返回 null', () => {
    const state = groundState({ vehicles: 2, network: partialNetwork() });
    const pool = getPoolRule('any');
    // 手上有任务：第一张订单交给 0 号车，它的路线上有两个点
    const first = orderOn(state, { merchant: 0, building: 0 });
    const drafts = makeVehicleDrafts(state.ground!);
    const ride = bestRide(state, drafts, first, state.step, pool);
    expect(ride).not.toBeNull();
    drafts[ride!.vehicle]!.route = ride!.route;
    for (const spec of [{ merchant: 1, building: 0 }, { merchant: 0, building: 1 }, { merchant: 1, building: 1 }]) {
      const order = orderOn(state, spec);
      expect(bestRide(state, drafts, order, state.step, pool), `${spec.merchant}、${spec.building}`).toBeNull();
      expect(bestRide(state, makeVehicleDrafts(state.ground!), order, state.step, pool)).toBeNull();
    }
    // 店和楼都在路网上的订单照常能接
    expect(bestRide(state, makeVehicleDrafts(state.ground!), orderOn(state, { merchant: 0, building: 0 }), state.step, pool)).not.toBeNull();
  });

  it('不在路网上的订单整局都由无人机送：车不接，订单不会没人接', () => {
    const state = groundState({ drone: 'near', vehicles: 1, network: partialNetwork() });
    const order = orderOn(state, { merchant: 1, building: 1 });
    runTo(state, 500);
    expect(carrier(order)).toBe('drone');
    expect(order.tDeliver).toBeGreaterThan(0);
  });
});
