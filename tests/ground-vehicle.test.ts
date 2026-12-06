import { describe, expect, it } from 'vitest';
import {
  GROUND_CAPACITY, GROUND_STEP_DIST, OrderStatus, VehicleState, attachGround, createRoadNetwork, createState, hashState, legSteps, predictVehicleRoute,
  setGroundDispatchMode, step, vehiclePoint,
} from '../src/core/index.ts';
import type { Order, RouteStop, SimState } from '../src/core/index.ts';
import { assignToVehicle } from '../src/core/ground/index.ts';
import { cancelOrder } from '../src/core/systems/expiry.ts';
import { RECT, groundState, orderOn, run, runTo } from './ground-helpers.ts';

const vehicleOf = (state: SimState) => state.ground!.vehicles[0]!;
const pointOf = (state: SimState) => vehiclePoint(state.ground!.network, vehicleOf(state));
const pick = (order: Order): RouteStop => ({ kind: 0, order: order.id });
const drop = (order: Order): RouteStop => ({ kind: 1, order: order.id });
const stopsOf = (order: Order): RouteStop[] => [pick(order), drop(order)];

describe('建立地面配送', () => {
  it('车都停在各自的地面站上，空着，载量缺省是 2，派单方式缺省按预计送达选', () => {
    const state = createState({ drones: 1 });
    expect('ground' in state).toBe(false);
    const ground = attachGround(state, { network: RECT, stations: [0, 3], vehicles: [{ station: 0 }, { station: 1, capacity: 1 }] });
    expect(state.ground).toBe(ground);
    expect(ground.mode).toBe('eta');
    expect(ground.stations).toEqual([{ node: 0 }, { node: 3 }]);
    expect(ground.vehicles).toEqual([
      { id: 0, home: 0, capacity: GROUND_CAPACITY, state: VehicleState.Idle, at: 0, offset: 0, path: [], route: [], onboard: [], load: 0, tEnd: 0 },
      { id: 1, home: 1, capacity: 1, state: VehicleState.Idle, at: 3, offset: 0, path: [], route: [], onboard: [], load: 0, tEnd: 0 },
    ]);
    // 同一个路网可以被多个状态共用，状态里的 ground 是自己的
    const other = createState({ drones: 1 });
    attachGround(other, { network: RECT, stations: [0], vehicles: [{ station: 0 }] });
    expect(other.ground?.network).toBe(state.ground?.network);
    expect(other.ground?.vehicles).not.toBe(state.ground?.vehicles);
  });

  it.each<[string, () => void]>([
    ['路网里标的店不在这个世界里', () => attachGround(createState({ drones: 1 }), {
      network: createRoadNetwork({ nodes: [{ x: 0, y: 0, shops: [999] }], edges: [] }), stations: [0], vehicles: [],
    })],
    ['路网里标的楼不在这个世界里', () => attachGround(createState({ drones: 1 }), {
      network: createRoadNetwork({ nodes: [{ x: 0, y: 0, buildings: [999] }], edges: [] }), stations: [0], vehicles: [],
    })],
    ['地面站不在路网的节点上', () => attachGround(createState({ drones: 1 }), { network: RECT, stations: [9], vehicles: [] })],
    ['车归属的地面站不存在', () => attachGround(createState({ drones: 1 }), { network: RECT, stations: [0], vehicles: [{ station: 1 }] })],
    ['车装不下一份', () => attachGround(createState({ drones: 1 }), { network: RECT, stations: [0], vehicles: [{ station: 0, capacity: 0 }] })],
    ['派单方式不认识', () => attachGround(createState({ drones: 1 }), { network: RECT, stations: [0], vehicles: [], mode: 'fastest' as never })],
  ])('数据不对就拒绝：%s', (_name, build) => {
    expect(build).toThrow(RangeError);
  });

  it('一个状态只能加一次；没有地面配送的状态不能改派单方式', () => {
    const state = createState({ drones: 1 });
    expect(() => setGroundDispatchMode(state, 'eta')).toThrow();
    attachGround(state, { network: RECT, stations: [0], vehicles: [] });
    expect(() => attachGround(state, { network: RECT, stations: [0], vehicles: [] })).toThrow();
  });

  it('没有车的地面配送：订单照常给无人机，没有一张订单带 vehicle', () => {
    const state = groundState({ drone: 'near', vehicles: 0 });
    const order = orderOn(state);
    runTo(state, 200);
    expect(order).toMatchObject({ status: OrderStatus.Delivered, drone: 0 });
    expect(order.vehicle).toBeUndefined();
  });
});

describe('车走完一趟：出站、取餐、送达、回站', () => {
  it('时间线：每一步走 5.5，到店取餐，沿路送达，送完回站，预计的时刻和实际的相同', () => {
    const state = groundState();
    const order = orderOn(state, { prep: 30 });
    const vehicle = vehicleOf(state);
    const predicted = predictVehicleRoute(state, vehicle, stopsOf(order), state.step)!;
    expect(predicted.deliveries.get(order.id)).toBe(124);
    expect(predicted.finish).toBe(124);
    expect(predicted.back).toBe(224);

    run(state, 1);
    // 派单在第 0 步，车当步就出站
    expect(order).toMatchObject({ status: OrderStatus.Assigned, tAssign: 0, vehicle: 0, drone: -1 });
    expect(vehicle).toMatchObject({ state: VehicleState.ToShop, at: 0, offset: GROUND_STEP_DIST, path: [1] });
    expect(pointOf(state)).toEqual({ x: 5.5, y: 0 });
    run(state, 2);
    expect(pointOf(state)).toEqual({ x: 16.5, y: 0 });

    // 第 60 步到店：330 / 5.5 = 60 步，比出餐完成的第 30 步晚，不用等
    runTo(state, 60);
    expect(order).toMatchObject({ tArrive: 60, tPick: 60, status: OrderStatus.Picked });
    expect(vehicle).toMatchObject({ state: VehicleState.Pick, at: 1, offset: 0, path: [], tEnd: 72 });
    expect(pointOf(state)).toEqual({ x: 330, y: 0 });

    // 取餐 12 步，第 72 步出发去送达点，40 步，第 112 步到
    runTo(state, 72);
    expect(vehicle.state).toBe(VehicleState.Pick);
    run(state, 1);
    expect(vehicle).toMatchObject({ state: VehicleState.ToDoor, onboard: [order.id], load: 1 });
    expect(vehicle.route).toEqual([drop(order)]);
    expect(pointOf(state)).toEqual({ x: 330, y: 5.5 });
    runTo(state, 112);
    expect(vehicle).toMatchObject({ state: VehicleState.Drop, at: 2, offset: 0, path: [], tEnd: 124 });
    expect(pointOf(state)).toEqual({ x: 330, y: 220 });

    // 送达 12 步，第 124 步送达，同一步回站
    runTo(state, 124);
    expect(order.tDeliver).toBe(-1);
    run(state, 1);
    expect(order).toMatchObject({ status: OrderStatus.Delivered, tDeliver: 124 });
    expect(order.rev).toBeCloseTo(order.amount * 1.1, 9); // 124 步在承诺时间的六成以内，另加一成打赏
    expect(vehicle).toMatchObject({ state: VehicleState.Return, route: [], onboard: [], load: 0 });
    // 回站 550 = 100 步，第 224 步回到站里待命
    runTo(state, 223);
    expect(vehicle.state).toBe(VehicleState.Return);
    run(state, 1);
    expect(vehicle).toMatchObject({ state: VehicleState.Idle, at: 0, offset: 0, path: [] });
    expect(pointOf(state)).toEqual({ x: 0, y: 0 });
  });

  it('出餐比车到店晚时，车在店里等出餐，出餐完成再取', () => {
    const state = groundState();
    const order = orderOn(state, { prep: 100 });
    const predicted = predictVehicleRoute(state, vehicleOf(state), stopsOf(order), 0)!;
    expect(predicted.deliveries.get(order.id)).toBe(164);
    runTo(state, 61);
    expect(order).toMatchObject({ tArrive: 60, tPick: -1, status: OrderStatus.Assigned });
    expect(vehicleOf(state).state).toBe(VehicleState.Prep);
    runTo(state, 100);
    expect(vehicleOf(state).state).toBe(VehicleState.Prep);
    run(state, 1);
    expect(order).toMatchObject({ tPick: 100, status: OrderStatus.Picked });
    expect(vehicleOf(state)).toMatchObject({ state: VehicleState.Pick, tEnd: 112 });
    runTo(state, 165);
    expect(order).toMatchObject({ status: OrderStatus.Delivered, tDeliver: 164 });
  });

  it('经过路网节点时不停，剩下的距离接着走，到终点时没走完的距离不带到下一步', () => {
    const bend = createRoadNetwork({
      nodes: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10, shops: [0], buildings: [0] }],
      edges: [{ a: 0, b: 1 }, { a: 1, b: 2 }],
    });
    const state = groundState({ network: bend });
    const order = orderOn(state);
    run(state, 1);
    expect(pointOf(state)).toEqual({ x: 5.5, y: 0 });
    run(state, 1); // 到 1 号节点还差 4.5，转弯之后在第二段上再走 1
    expect(vehicleOf(state)).toMatchObject({ at: 1, offset: 1, path: [2] });
    expect(pointOf(state)).toEqual({ x: 10, y: 1 });
    run(state, 2); // 全程 20，第 4 步到，到店的时刻是第 4 步结束
    expect(order.tArrive).toBe(4);
    expect(vehicleOf(state)).toMatchObject({ state: VehicleState.Pick, at: 2, offset: 0, path: [] });
    expect(legSteps(20)).toBe(4);
    expect(legSteps(0)).toBe(0);
    expect(legSteps(5.5)).toBe(1);
    expect(legSteps(5.5000001)).toBe(2);
  });

  it('店和楼在站所在的节点上：不用走路，到店就等出餐，取餐、送达的用时照常', () => {
    const one = createRoadNetwork({ nodes: [{ x: 0, y: 0, shops: [0], buildings: [0] }], edges: [] });
    const state = groundState({ network: one });
    const order = orderOn(state, { prep: 5 });
    run(state, 1);
    expect(order).toMatchObject({ tArrive: 0, tPick: -1, status: OrderStatus.Assigned });
    runTo(state, 6);
    expect(order).toMatchObject({ tPick: 5, status: OrderStatus.Picked });
    runTo(state, 30);
    expect(order).toMatchObject({ tDeliver: 5 + 12 + 12, status: OrderStatus.Delivered });
    expect(vehicleOf(state).state).toBe(VehicleState.Idle);
  });

  it('路网上没有这家店或这栋楼的订单不交给车', () => {
    const state = groundState();
    const noShop = orderOn(state, { merchant: 2 });
    const noBuilding = orderOn(state, { building: 5 });
    run(state, 20);
    expect(noShop.status).toBe(OrderStatus.Pending);
    expect(noShop.vehicle).toBeUndefined();
    expect(noBuilding.status).toBe(OrderStatus.Pending);
    expect(vehicleOf(state).state).toBe(VehicleState.Idle);
  });

  it('只有人行的路段不通车：走不到的订单不交给车', () => {
    const walk = createRoadNetwork({
      nodes: [{ x: 0, y: 0 }, { x: 330, y: 0, shops: [0], buildings: [0] }],
      edges: [{ a: 0, b: 1, modes: ['foot'] }],
    });
    const state = groundState({ network: walk });
    const order = orderOn(state);
    run(state, 20);
    expect(order.status).toBe(OrderStatus.Pending);
  });
});

describe('回站的路上接新单，直接去下一单', () => {
  it('回站途中来单，车改道去取，先走完脚下这一段，位置不跳变，预计的送达时刻和实际的相同', () => {
    const state = groundState();
    const first = orderOn(state);
    const vehicle = vehicleOf(state);
    runTo(state, 155);
    expect(first.tDeliver).toBe(124);
    expect(vehicle).toMatchObject({ state: VehicleState.Return, at: 2, offset: 170.5, path: [1, 0] });
    const before = pointOf(state);
    const second = orderOn(state, { building: 1 });
    const predicted = predictVehicleRoute(state, vehicle, stopsOf(second), state.step)!;
    run(state, 1);
    expect(second).toMatchObject({ status: OrderStatus.Assigned, vehicle: 0, tAssign: 155 });
    expect(vehicle.state).toBe(VehicleState.ToShop);
    expect(vehicle).toMatchObject({ at: 2, path: [1] });
    expect(pointOf(state)).toEqual({ x: before.x, y: before.y - GROUND_STEP_DIST });
    runTo(state, 400);
    expect(second.tDeliver).toBe(predicted.deliveries.get(second.id));
    expect(vehicle.state).toBe(VehicleState.Idle);
  });

  it('路线上还有订单时，送完一单直接去下一个点，不回站', () => {
    const state = groundState();
    const first = orderOn(state, { building: 0 });
    const second = orderOn(state, { building: 1 });
    run(state, 1);
    const vehicle = vehicleOf(state);
    expect(vehicle.route).toEqual([pick(first), pick(second), drop(first), drop(second)]);
    const seen = new Set<number>();
    for (;;) {
      step(state);
      if (second.tDeliver >= 0) break;
      seen.add(vehicle.state);
    }
    expect(seen.has(VehicleState.Return)).toBe(false);
    expect(seen.has(VehicleState.ToDoor)).toBe(true);
    expect(first.tDeliver).toBe(136);
    expect(second.tDeliver).toBe(208);
  });
});

describe('一趟装两份，顺路时一起送', () => {
  it('同一家店的两张单一起取一起送：车上最多 2 份，两张单都记为同乘，预计的时刻和实际的相同', () => {
    const state = groundState();
    const first = orderOn(state, { building: 0 });
    const second = orderOn(state, { building: 1 });
    const vehicle = vehicleOf(state);
    const route = [pick(first), pick(second), drop(first), drop(second)];
    const predicted = predictVehicleRoute(state, vehicle, route, 0)!;
    run(state, 1);
    expect(vehicle.route).toEqual(route);
    expect([first.vehicle, second.vehicle]).toEqual([0, 0]);
    let maxLoad = 0;
    while (state.step < 300) {
      step(state);
      maxLoad = Math.max(maxLoad, vehicle.load);
      expect(vehicle.load).toBeLessThanOrEqual(vehicle.capacity);
    }
    expect(maxLoad).toBe(2);
    // 先下的单先取：A 第 60 步取，B 在 A 取完之后第 72 步取；A 第 136 步送到，B 第 208 步
    expect([first.tPick, second.tPick]).toEqual([60, 72]);
    expect([first.tDeliver, second.tDeliver]).toEqual([136, 208]);
    expect([first.tDeliver, second.tDeliver]).toEqual([predicted.deliveries.get(first.id), predicted.deliveries.get(second.id)]);
    expect(first.shared && second.shared).toBe(true);
    // 单送 A 要 124，合送让 A 晚了 12 步，没有超过合单策略允许的推迟
    expect(first.tDeliver - 124).toBe(12);
  });

  it('装不下的不合：大单占 2 份，另一张单等车送完，在回站的路上再接', () => {
    const state = groundState();
    const big = orderOn(state, { building: 0, portion: 2 });
    const small = orderOn(state, { building: 1 });
    run(state, 1);
    expect(big).toMatchObject({ vehicle: 0, units: 2 });
    expect(small.status).toBe(OrderStatus.Pending);
    expect(small.vehicle).toBeUndefined();
    runTo(state, 126);
    expect(big.tDeliver).toBe(124);
    expect(small).toMatchObject({ status: OrderStatus.Assigned, vehicle: 0, tAssign: 125 });
    runTo(state, 400);
    expect(small).toMatchObject({ tDeliver: 288, status: OrderStatus.Delivered });
  });

  it('载量是 1 的车装不了两份：大单也能送，份量按车的载量算，两单一前一后', () => {
    const state = groundState({ capacity: 1 });
    const big = orderOn(state, { building: 0, portion: 2 });
    const small = orderOn(state, { building: 1 });
    run(state, 1);
    expect(big.units).toBe(1);
    expect(small.status).toBe(OrderStatus.Pending);
    runTo(state, 400);
    expect(big.status).toBe(OrderStatus.Delivered);
    expect(small.status).toBe(OrderStatus.Delivered);
    expect(small.tPick).toBeGreaterThan(big.tDeliver);
  });

  it('合单策略是单独配送时不合单；同店合并只合同一家店的单', () => {
    const single = groundState({ pool: 'single' });
    const a = orderOn(single, { building: 0 });
    const b = orderOn(single, { building: 1 });
    run(single, 1);
    expect([a.vehicle, b.vehicle]).toEqual([0, undefined]);

    const sameShop = groundState({ pool: 'same' });
    const c = orderOn(sameShop, { merchant: 0, building: 0 });
    const d = orderOn(sameShop, { merchant: 0, building: 1 });
    run(sameShop, 1);
    expect([c.vehicle, d.vehicle]).toEqual([0, 0]);

    const otherShop = groundState({ pool: 'same' });
    const e = orderOn(otherShop, { merchant: 0, building: 0 });
    const f = orderOn(otherShop, { merchant: 1, building: 1 });
    run(otherShop, 1);
    expect([e.vehicle, f.vehicle]).toEqual([0, undefined]);
  });

  it('已有订单会被推迟太多的不合：另一家店在对面，绕过去取会让第一单晚 132 步，超过 60 步', () => {
    const state = groundState();
    const first = orderOn(state, { merchant: 0, building: 0 });
    const far = orderOn(state, { merchant: 1, building: 1 });
    run(state, 1);
    expect([first.vehicle, far.vehicle]).toEqual([0, undefined]);
    runTo(state, 800);
    expect(first.status).toBe(OrderStatus.Delivered);
    expect(far.status).toBe(OrderStatus.Delivered);
  });

  it('第一单已经取走、车在去送达点的路上，顺路的新单可以插进路线', () => {
    // 一条直路：站 0，店 0 在 1 号节点，店 1 在 2 号节点，楼 0 在 3 号节点，楼 1 在 4 号节点，每段 110（20 步）
    const line = createRoadNetwork({
      nodes: [
        { x: 0, y: 0 }, { x: 110, y: 0, shops: [0] }, { x: 220, y: 0, shops: [1] }, { x: 330, y: 0, buildings: [0] }, { x: 440, y: 0, buildings: [1] },
      ],
      edges: [{ a: 0, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 3 }, { a: 3, b: 4 }],
    });
    const state = groundState({ network: line });
    const first = orderOn(state, { merchant: 0, building: 0 });
    runTo(state, 40);
    // 第 20 步到店，第 32 步取完出发，到第 40 步已经走了 8 步，在 1 号到 2 号节点之间，路线上只剩第一单的送达点
    const vehicle = vehicleOf(state);
    expect(vehicle).toMatchObject({ state: VehicleState.ToDoor, at: 1, offset: 44, path: [2, 3], onboard: [first.id] });
    expect(first.tPick).toBe(20);
    const second = orderOn(state, { merchant: 1, building: 1 });
    const predicted = predictVehicleRoute(state, vehicle, [pick(second), drop(first), drop(second)], state.step)!;
    run(state, 1);
    // 先走完脚下这一段到 2 号节点取第二单，再送第一单，最后送第二单：第一单只晚 12 步
    expect(vehicle.route).toEqual([pick(second), drop(first), drop(second)]);
    expect(vehicle.state).toBe(VehicleState.ToShop);
    expect(second.vehicle).toBe(0);
    runTo(state, 300);
    expect(first.tDeliver).toBe(96);
    expect(second.tDeliver).toBe(128);
    expect([first.tDeliver, second.tDeliver]).toEqual([predicted.deliveries.get(first.id), predicted.deliveries.get(second.id)]);
    expect(first.tDeliver - 84).toBeLessThanOrEqual(60);
  });
});

describe('退单', () => {
  it('订单取走之前退单：车回站，没有进账', () => {
    const state = groundState();
    const order = orderOn(state, { prep: 500 });
    runTo(state, 100);
    const vehicle = vehicleOf(state);
    expect(vehicle.state).toBe(VehicleState.Prep);
    cancelOrder(state, order, state.step);
    expect(order).toMatchObject({ status: OrderStatus.Cancelled, tCancel: 100 });
    expect(vehicle).toMatchObject({ state: VehicleState.Return, route: [], load: 0 });
    runTo(state, 100 + 61);
    expect(vehicle).toMatchObject({ state: VehicleState.Idle, at: 0 });
    expect(order.rev).toBe(0);
  });

  it('两张单合着送，其中一张在取走之前退单：路线上只剩另一张，照常送', () => {
    const state = groundState();
    const first = orderOn(state, { building: 0 });
    const second = orderOn(state, { building: 1 });
    run(state, 1);
    expect(second.vehicle).toBe(0);
    runTo(state, 30);
    cancelOrder(state, second, state.step);
    const vehicle = vehicleOf(state);
    expect(vehicle.route).toEqual(stopsOf(first));
    runTo(state, 200);
    expect(first).toMatchObject({ status: OrderStatus.Delivered, tDeliver: 124 });
    expect(second.status).toBe(OrderStatus.Cancelled);
  });

  it('正在去取的那张单退单，路线上的第一个点换了，车朝新的第一个点改道', () => {
    const state = groundState();
    const first = orderOn(state, { merchant: 0, building: 0, prep: 1000 });
    const second = orderOn(state, { merchant: 1, building: 1 });
    assignToVehicle(state, 0, first, stopsOf(first));
    assignToVehicle(state, 0, second, [...stopsOf(first), ...stopsOf(second)]);
    const vehicle = vehicleOf(state);
    runTo(state, 40);
    expect(vehicle).toMatchObject({ state: VehicleState.ToShop, at: 0, offset: 220, path: [1] });
    cancelOrder(state, first, state.step);
    expect(vehicle.route).toEqual(stopsOf(second));
    // 店 1 在 3 号节点：先走完脚下这一段（还剩 110）到 1 号节点，再沿等长的两条路里先找到的那条（经 2 号节点）走 550 到 3 号节点
    expect(vehicle).toMatchObject({ state: VehicleState.ToShop, at: 0, offset: 220 });
    expect(vehicle.path).toEqual([1, 2, 3]);
    runTo(state, 600);
    expect(second.status).toBe(OrderStatus.Delivered);
    expect(first.status).toBe(OrderStatus.Cancelled);
  });
});

describe('确定性', () => {
  it('同样的订单、同样的路网，两次运行每一步的状态哈希相同，路网不同哈希就不同', () => {
    const make = (): SimState => {
      const state = groundState({ drone: 'near' });
      orderOn(state, { building: 0 });
      orderOn(state, { building: 1, prep: 40 });
      return state;
    };
    const a = make();
    const b = make();
    for (let i = 0; i < 500; i++) {
      step(a);
      step(b);
      expect(hashState(a)).toBe(hashState(b));
    }
    expect(a.orders.every((order) => order.status === OrderStatus.Delivered)).toBe(true);
    const shorter = createRoadNetwork({ nodes: RECT.nodes.map((node) => ({ ...node })), edges: [{ a: 0, b: 1 }, { a: 1, b: 2 }] });
    expect(hashState(groundState({ network: shorter }))).not.toBe(hashState(groundState()));
  });
});
