// 地面车接进一个现有的短关：广场接驳，真实的地图、真实的固定订单、真实的限飞区。
// 路网是测试里搭的：一个枢纽（地面站）在广场南侧，通向这一关用到的每家店和每栋楼。
import { describe, expect, it } from 'vitest';
import { createChallenge, PLAZA_RELAY_CHALLENGE } from '../src/app/challenge.ts';
import type { Challenge } from '../src/app/challenge.ts';
import { PLAZA_RELAY_TRAFFIC } from '../src/app/challenge-traffic.ts';
import { OrderStatus, STEP_PHASES, VehicleState, attachGround, createRoadNetwork, hashState, orderReason } from '../src/core/index.ts';
import type { GroundDispatchMode, RoadNodeSpec, SimState } from '../src/core/index.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { WALL } from './save-helpers.ts';

/** 地面站在广场南侧的街边，每家店和每栋楼各有一个节点，各用一条路连到枢纽。 */
function withGround(mode: GroundDispatchMode): Challenge {
  const challenge = createChallenge('plaza-relay');
  const { state } = challenge;
  const shops = [...new Set(PLAZA_RELAY_TRAFFIC.map(([, shop]) => shop))].sort((a, b) => a - b);
  const buildings = [...new Set(PLAZA_RELAY_TRAFFIC.map(([, , building]) => building))].sort((a, b) => a - b);
  const nodes: RoadNodeSpec[] = [{ x: 2020, y: 650 }];
  const edges: { a: number; b: number }[] = [];
  for (const shop of shops) {
    const at = state.world.merchants[shop]!;
    edges.push({ a: 0, b: nodes.length });
    nodes.push({ x: at.x, y: at.y, shops: [shop] });
  }
  for (const building of buildings) {
    const at = state.world.buildings[building]!;
    edges.push({ a: 0, b: nodes.length });
    nodes.push({ x: at.x, y: at.y, buildings: [building] });
  }
  attachGround(state, { network: createRoadNetwork({ nodes, edges }), stations: [0], vehicles: [{ station: 0 }], mode });
  return challenge;
}

function play(mode: GroundDispatchMode): Challenge {
  const challenge = withGround(mode);
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  return challenge;
}

/** 短关会话用的阶段：不产生随机订单，不做便签。 */
const DELIVERY = STEP_PHASES.filter((phase) => phase.name !== 'daily' && phase.name !== 'arrivals' && phase.name !== 'tips');

function advance(state: SimState): void {
  for (const phase of DELIVERY) phase.run(state);
  state.step += 1;
}

describe('地面车接进广场接驳', () => {
  it.each(['eta', 'reserveDuringRestriction'] as const)('%s：整关跑完，车接了单，每张订单都有结局，车回到站里', (mode) => {
    const challenge = play(mode);
    const { state } = challenge;
    expect(challenge.phase()).toBe('complete');
    expect(state.orders).toHaveLength(PLAZA_RELAY_TRAFFIC.length);
    const carried = state.orders.filter((order) => order.vehicle !== undefined);
    expect(carried.length).toBeGreaterThan(0);
    for (const order of carried) {
      expect(order.drone).toBe(-1);
      expect([OrderStatus.Delivered, OrderStatus.Cancelled]).toContain(order.status);
      if (order.status === OrderStatus.Delivered) {
        expect(order.tAssign).toBeLessThanOrEqual(order.tArrive);
        expect(order.tArrive).toBeLessThanOrEqual(order.tPick);
        expect(order.tPick).toBeLessThan(order.tDeliver);
        expect(orderReason(state, order.id)).toBe('ground');
      }
    }
    // 每张订单只有一个承运方：车，或者无人机，或者没有派出就退单
    for (const order of state.orders) {
      if (order.status === OrderStatus.Delivered) expect((order.vehicle !== undefined) !== (order.drone >= 0)).toBe(true);
    }
    expect(state.pending).toEqual([]);
    const vehicle = state.ground!.vehicles[0]!;
    expect(vehicle).toMatchObject({ route: [], onboard: [], load: 0 });
    expect([VehicleState.Idle, VehicleState.Return]).toContain(vehicle.state);
    // 进账只算一次：每张送达的订单恰好进一次
    const delivered = state.orders.filter((order) => order.status === OrderStatus.Delivered);
    expect(state.campaign!.delivered).toBe(delivered.length);
  });

  it('限飞期间把车留给限飞区里的单：这一关的订单都在区外，限飞期间车一单也不接，限飞之前和之后照常接', () => {
    const { start, end } = PLAZA_RELAY_CHALLENGE.airspace;
    const carried = (mode: GroundDispatchMode, from: number, to: number): number =>
      play(mode).state.orders.filter((order) => order.vehicle !== undefined && order.tAssign >= from && order.tAssign < to).length;
    expect(carried('reserveDuringRestriction', start, end)).toBe(0);
    expect(carried('eta', start, end)).toBeGreaterThan(0);
    expect(carried('reserveDuringRestriction', 0, start) + carried('reserveDuringRestriction', end, Infinity)).toBeGreaterThan(0);
  });

  it('同样的关、同样的派单方式，两次运行结果相同', () => {
    expect(hashState(play('eta').state)).toBe(hashState(play('eta').state));
    expect(hashState(play('reserveDuringRestriction').state)).toBe(hashState(play('reserveDuringRestriction').state));
    expect(hashState(play('eta').state)).not.toBe(hashState(play('reserveDuringRestriction').state));
  });

  it('开班之后的各个时刻存档读档：车和订单原样回来，之后逐步一致', () => {
    const { start, end } = PLAZA_RELAY_CHALLENGE.airspace;
    for (const moment of [start - 20, start + 5, start + 60, start + 130, (start + end) / 2, end - 30, end + 10, end + 80]) {
      const challenge = withGround('reserveDuringRestriction');
      challenge.start();
      while (challenge.state.step < moment) challenge.step();
      const saved = serializeSave(challenge.state, WALL);
      if (!saved.ok) throw new Error(saved.reason.message);
      const parsed = parseSave(saved.text);
      if (!parsed.ok) throw new Error(parsed.reason.message);
      const restored = parsed.state;
      const original = challenge.state;
      expect(restored).toEqual(original);
      expect(hashState(restored)).toBe(hashState(original));
      for (let i = 0; i < 400; i++) {
        advance(original);
        advance(restored);
        expect(hashState(restored), `step ${original.step}`).toBe(hashState(original));
      }
    }
  });
});
