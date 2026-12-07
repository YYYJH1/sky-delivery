// 经营模式里地面配送的随机测试：几个游戏日里随机的订单，随机的买车、退车、建站、退站和换派单方式，每天定时的限飞，
// 隔一段存档读档，每隔几步检查车、站和订单之间的各项一致性，最后停止来单让订单都有结局。种子固定，结果可以重现。
import { describe, expect, it } from 'vitest';
import { DAY_STEPS, OrderStatus, StopKind, VehicleState, applyCommand, createRng, hashState, nextInt, step } from '../src/core/index.ts';
import type { Command, RngState, SimState } from '../src/core/index.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { GROUND_TABLE, groundCampaign, orderOn } from './campaign-ground-helpers.ts';
import { WALL } from './save-helpers.ts';

/** 随机的一条地面配送命令：建站、买车、退车、退站，或换派单方式。不管成不成，都交给核心判断。 */
function randomCommand(rng: RngState): Command {
  switch (nextInt(rng, 6)) {
    case 0:
      return { type: 'buildGroundStation', node: nextInt(rng, 2) === 0 ? 0 : 3 };
    case 1:
    case 2:
      return { type: 'buyVehicle', station: nextInt(rng, 3) };
    case 3:
      return { type: 'refundVehicle', vehicle: nextInt(rng, 5) };
    case 4:
      return { type: 'refundGroundStation', station: nextInt(rng, 3) };
    default:
      return { type: 'setGroundDispatchMode', mode: nextInt(rng, 2) === 0 ? 'eta' : 'reserveDuringRestriction' };
  }
}

/** 车、站和订单之间应该时时成立的关系。 */
function checkInvariants(state: SimState): void {
  const ground = state.ground!;
  const rules = ground.rules!;
  expect(ground.stations.filter((s) => s.removed !== true).length).toBeLessThanOrEqual(rules.maxStations);
  ground.stations.forEach((station, id) => {
    if (station.removed === true) expect(ground.vehicles.some((v) => v.removed !== true && v.home === id)).toBe(false);
    else expect(ground.vehicles.filter((v) => v.removed !== true && v.home === id).length).toBeLessThanOrEqual(rules.vehicleSlots);
  });
  for (const vehicle of ground.vehicles) {
    expect(vehicle.load).toBeLessThanOrEqual(vehicle.capacity);
    if (vehicle.removed === true) {
      expect([vehicle.state, vehicle.route.length, vehicle.onboard.length]).toEqual([VehicleState.Idle, 0, 0]);
      continue;
    }
    let load = 0;
    for (const id of vehicle.onboard) {
      const order = state.orders[id - state.orderBase]!;
      expect(order.status).toBe(OrderStatus.Picked);
      expect(order.vehicle).toBe(vehicle.id);
      load += order.units;
    }
    expect(vehicle.load).toBe(load);
    for (const stop of vehicle.route) {
      const order = state.orders[stop.order - state.orderBase]!;
      expect(order.vehicle).toBe(vehicle.id);
      if (stop.kind === StopKind.Pickup) expect(vehicle.onboard).not.toContain(order.id);
    }
  }
  const campaign = state.campaign!;
  // 这里只买过车和站：花出去减退回来的，正好是现在还在用的车和站的价钱
  const live = ground.vehicles.filter((v) => v.removed !== true).reduce((sum, v) => sum + (v.bought?.paid ?? 0), 0)
    + ground.stations.filter((s) => s.removed !== true).reduce((sum, s) => sum + (s.built?.paid ?? 0), 0);
  expect(campaign.spent - campaign.refunded).toBeCloseTo(live, 6);
}

function resume(state: SimState): SimState {
  const saved = serializeSave(state, WALL);
  if (!saved.ok) throw new Error(`save failed: ${saved.reason.message}`);
  const parsed = parseSave(saved.text);
  if (!parsed.ok) throw new Error(`load failed: ${parsed.reason.message}`);
  return parsed.state;
}

describe('经营模式里的地面配送：随机的几天', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('种子 %i：三天里的订单和命令，读档不改变结果，订单都有结局，各项一致性一直成立', (seed) => {
    const rng = createRng(seed * 7919);
    const state = groundCampaign({ drone: nextInt(rng, 2) === 0 ? 'near' : 'far', money: 100_000, table: { ...GROUND_TABLE, airspace: { ...GROUND_TABLE.airspace!, start: 800 + nextInt(rng, 400), end: 1500 + nextInt(rng, 700) } } });
    let hopped = state;
    const reference = structuredClone(state);
    const arrivalsUntil = 3 * DAY_STEPS;
    const steps = arrivalsUntil + 2500;
    const accepted: Command[] = [];
    for (let i = 0; i < steps; i++) {
      if (hopped.step < arrivalsUntil && nextInt(rng, 40) === 0) {
        const spec = { merchant: nextInt(rng, 2), building: nextInt(rng, 2), portion: nextInt(rng, 5) === 0 ? 2 : 1, prep: nextInt(rng, 120) };
        for (const target of [hopped, reference]) orderOn(target, spec);
      }
      if (hopped.step % 90 === 0 && nextInt(rng, 3) === 0) {
        const command = randomCommand(rng);
        const result = applyCommand(hopped, command);
        if (result.ok) {
          accepted.push(command);
          expect(applyCommand(reference, command), JSON.stringify(command)).toEqual(result);
        } else {
          expect(applyCommand(reference, command).ok).toBe(false);
        }
      }
      step(hopped);
      step(reference);
      if (i % 700 === 350) hopped = resume(hopped);
      if (i % 50 === 0) {
        checkInvariants(hopped);
        expect(hashState(hopped), `step ${hopped.step}`).toBe(hashState(reference));
      }
    }
    expect(hopped).toEqual(reference);
    expect(accepted.length).toBeGreaterThan(0);
    // 停止来单之后每张订单都有结局：没有卡住的车或飞机
    expect(hopped.pending).toEqual([]);
    for (const order of hopped.orders) expect([OrderStatus.Delivered, OrderStatus.Cancelled], `order ${order.id} ${JSON.stringify(order)}`).toContain(order.status);
    expect(hopped.orders.length).toBeGreaterThan(30);
  });
});
