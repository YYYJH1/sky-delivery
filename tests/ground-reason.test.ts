import { describe, expect, it } from 'vitest';
import { OrderStatus, orderReason, step } from '../src/core/index.ts';
import type { FlightRestriction } from '../src/core/index.ts';
import { cancelOrder } from '../src/core/systems/expiry.ts';
import { groundState, orderOn, run, runTo } from './ground-helpers.ts';

// 广场：包住楼 0 和 2 号节点 (330, 220) 的一块限飞区，从第 100 步到第 700 步
const plaza: FlightRestriction = { x0: 280, y0: 170, x1: 380, y1: 270, start: 100, end: 700 };

describe('订单原因', () => {
  it('地面配送：派给车之后、在途、送达之后都是 ground，取消了就没有', () => {
    const state = groundState();
    const order = orderOn(state, { prep: 20 });
    expect(orderReason(state, order.id)).toBeNull(); // 还没派出，也没有限飞
    run(state, 1);
    expect(order.status).toBe(OrderStatus.Assigned);
    expect(orderReason(state, order.id)).toBe('ground');
    runTo(state, 80);
    expect(order.status).toBe(OrderStatus.Picked);
    expect(orderReason(state, order.id)).toBe('ground');
    runTo(state, 200);
    expect(order.status).toBe(OrderStatus.Delivered);
    expect(orderReason(state, order.id)).toBe('ground');

    const cancelled = orderOn(state, { prep: 2000 });
    run(state, 5);
    expect(orderReason(state, cancelled.id)).toBe('ground');
    cancelOrder(state, cancelled, state.step);
    expect(orderReason(state, cancelled.id)).toBeNull();
    expect(orderReason(state, 999)).toBeNull();
  });

  it('等待解禁：订单的送达点在限飞区里，限飞解除之前无人机送不了，车也没有接', () => {
    const state = groundState({ drone: 'near', vehicles: 0, restriction: plaza });
    runTo(state, 100);
    const inside = orderOn(state, { building: 0 });
    const outside = orderOn(state, { building: 1 });
    run(state, 20);
    expect(inside.status).toBe(OrderStatus.Pending);
    expect(orderReason(state, inside.id)).toBe('waitingForLift');
    // 楼 1 不在限飞区里，无人机照常接
    expect(outside.drone).toBe(0);
    expect(orderReason(state, outside.id)).toBeNull();
    runTo(state, 600);
    expect(inside.status).toBe(OrderStatus.Pending);
    expect(orderReason(state, inside.id)).toBe('waitingForLift');
    // 无人机从站里出发，飞到店、取餐、再飞到广场要 65 步，飞进限飞区的那一刻在解除之后时，就可以派了
    runTo(state, 640);
    expect(inside.status).not.toBe(OrderStatus.Pending);
    expect(orderReason(state, inside.id)).toBeNull();
    runTo(state, 1200);
    expect(inside.tDeliver).toBeGreaterThan(700);
  });

  it('车接得了的订单是地面配送，不是等待解禁；车忙着合不了单就等', () => {
    const state = groundState({ drone: 'near', restriction: plaza, pool: 'single' });
    runTo(state, 100);
    const first = orderOn(state, { building: 0 });
    const second = orderOn(state, { building: 0 });
    run(state, 1);
    expect(orderReason(state, first.id)).toBe('ground');
    expect(second.status).toBe(OrderStatus.Pending);
    expect(orderReason(state, second.id)).toBe('waitingForLift');
    // 第一单第 224 步送到，车回站的路上接了第二单，就是地面配送了
    runTo(state, 230);
    expect(first.tDeliver).toBe(224);
    expect(second.vehicle).toBe(0);
    expect(orderReason(state, second.id)).toBe('ground');
  });

  it('限飞解除之后，不再是等待解禁', () => {
    const state = groundState({ drone: 'near', vehicles: 0, restriction: plaza });
    runTo(state, 705);
    const order = orderOn(state, { building: 0 });
    expect(orderReason(state, order.id)).toBeNull();
  });

  it('绕飞中：无人机正绕着限飞区飞，或者正飞出限飞区；直飞的、还没起飞的不是', () => {
    const state = groundState({ drone: 'near', vehicles: 0, restriction: plaza });
    // 店 1 在 (150, 220)，楼 1 在 (500, 220)：直线穿过广场
    Object.assign(state.world.merchants[1]!, { x: 150, y: 220 });
    Object.assign(state.world.buildings[1]!, { x: 500, y: 220 });
    runTo(state, 100);
    const order = orderOn(state, { merchant: 1, building: 1 });
    const reasons: (string | null)[] = [];
    while (order.status !== OrderStatus.Delivered && state.step < 600) {
      step(state);
      reasons.push(orderReason(state, order.id));
    }
    expect(order.status).toBe(OrderStatus.Delivered);
    expect(reasons[0]).toBeNull(); // 刚派出，还在等起降口
    expect(reasons).toContain('detour');
    // 取餐之前、取餐之后的绕飞都会出现，送达之后没有原因
    expect(reasons.at(-1)).toBeNull();
  });

  it('没有限飞、也没有车的状态里，各种订单都没有原因', () => {
    const state = groundState({ drone: 'near', vehicles: 0 });
    delete state.ground;
    const order = orderOn(state);
    expect(orderReason(state, order.id)).toBeNull();
    for (let i = 0; i < 150; i++) {
      step(state);
      expect(orderReason(state, order.id)).toBeNull();
    }
    expect(order.status).toBe(OrderStatus.Delivered);
  });
});
