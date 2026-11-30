import { describe, expect, it } from 'vitest';
import { DroneState, OrderStatus, addOrder, buildRound, createState, dispatchRound, hashState, planFlightLeg, previewDispatch, step } from '../src/core/index.ts';
import type { FlightRestriction, SimState } from '../src/core/index.ts';
import { bestInsertion, makeDrafts } from '../src/core/dispatch/insert.ts';
import { getPoolRule, getZoneRule } from '../src/core/dispatch/registry.ts';
import { predictRestrictedRoute } from '../src/core/dispatch/restricted-route.ts';
import { insideFlightRestriction } from '../src/core/flight-path.ts';
import { restrictedReturn, runGates } from '../src/core/systems/stations.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';

const bounds = { x0: 80, y0: 40, x1: 120, y1: 100 };
const west = { x: 20, y: 70 };
const east = { x: 200, y: 70 };

function stateFor(start: number, end: number): SimState {
  const flightRestriction: FlightRestriction = { ...bounds, start, end };
  const state = createState({ drones: 1, orderEndStep: 0, keepHistory: true, flightRestriction, rules: { pool: 'any' }, capacity: 2 });
  Object.assign(state.drones[0]!, west);
  Object.assign(state.stations[0]!, west);
  Object.assign(state.world.merchants[0]!, west);
  Object.assign(state.world.buildings[0]!, east);
  Object.assign(state.world.buildings[1]!, { x: 200, y: 74 });
  return state;
}

function orderFor(state: SimState, building = 0) {
  return addOrder(state, { merchant: 0, building, prepSteps: 0, portion: 1 });
}

describe('分时限飞', () => {
  it('按实际穿过的时刻判断，限飞期间的边界也不能越过', () => {
    const state = stateFor(100, 200);
    expect(planFlightLeg(state, west, east, 90)?.kind).toBe('direct');
    const detour = planFlightLeg(state, west, east, 91)!;
    expect(detour.kind).toBe('detour');
    expect(detour.distance).toBeGreaterThan(180);
    expect(detour.points.at(-1)).toEqual(east);
    expect(planFlightLeg(state, west, east, 195)?.kind).toBe('direct');
    expect(planFlightLeg(state, west, east, 194)?.kind).toBe('detour');
    expect(planFlightLeg(state, { x: 20, y: 40 }, { x: 200, y: 40 }, 100)?.kind).toBe('detour');
    expect(planFlightLeg(state, west, { x: 100, y: 70 }, 100)).toBeNull();
  });

  it('派单、预计到达、实际绕飞和读档恢复都用合法路线', () => {
    const state = stateFor(10, 90);
    const order = orderFor(state);
    const predicted = buildRound(state).ctx.deliveryStep?.[0];
    expect(Number.isFinite(predicted)).toBe(true);
    expect(previewDispatch(state)).toEqual({ ids: [order.id], dispatching: 1 });
    let detouring = false;
    let resumed: SimState | undefined;
    while (state.step < 105) {
      step(state);
      const drone = state.drones[0]!;
      if (state.step >= 10 && state.step < 90) expect(insideFlightRestriction(state.config.flightRestriction!, drone)).toBe(false);
      if (drone.state === DroneState.Fly && (drone.ty !== west.y || drone.y !== west.y)) detouring = true;
      if (resumed !== undefined) {
        step(resumed);
        expect(hashState(resumed)).toBe(hashState(state));
      } else if (detouring) {
        const saved = serializeSave(state, 0);
        if (!saved.ok) throw Error(saved.reason.message);
        const parsed = parseSave(saved.text);
        if (!parsed.ok) throw Error(parsed.reason.message);
        resumed = parsed.state;
        expect(resumed.config.flightRestriction).toEqual(state.config.flightRestriction);
      }
    }
    expect(detouring).toBe(true);
    expect(order.tDeliver).toBe(predicted);
    expect(state.drones[0]!.state).toBe(DroneState.Dock);
  });

  it('起降口拖过限飞线后重新估算，电量不足会退回待派队列', () => {
    const state = stateFor(100, 200);
    const order = orderFor(state);
    const drone = state.drones[0]!;
    drone.battery = 1220;
    expect(dispatchRound(state).dispatched).toEqual([order.id]);
    expect(drone.state).toBe(DroneState.TakeoffQueue);
    state.step = 101;
    state.stations[0]!.gateFree = 101;
    runGates(state);
    expect(drone.state).toBe(DroneState.Dock);
    expect(state.stations[0]!.gateFree).toBe(101);
    expect(state.stations[0]!.occupied).toBe(1);
    expect(order).toMatchObject({ status: OrderStatus.Pending, tAssign: -1, drone: -1, departed: -1 });
    expect(state.pending).toEqual([order.id]);
  });

  it('已在区内的飞机先出区，返回站按合法路径比较', () => {
    const state = stateFor(10, 120);
    const drone = state.drones[0]!;
    const order = orderFor(state);
    expect(dispatchRound(state).dispatched).toEqual([order.id]);
    state.step = 10;
    const inside = { x: 100, y: 70 };
    const path = planFlightLeg(state, inside, west, state.step);
    expect(path?.kind).toBe('exit');
    expect(path?.points[0]).toEqual({ x: 72, y: 70 });
    state.stations[0]!.queue = [];
    state.stations[0]!.occupied = 0;
    Object.assign(drone, { ...inside, tx: west.x, ty: west.y, station: -1, state: DroneState.Fly });
    step(state);
    expect(drone.x).toBeLessThan(inside.x);
    expect(drone.y).toBe(inside.y);
    while (state.step < 14) step(state);
    expect(insideFlightRestriction(state.config.flightRestriction!, drone)).toBe(false);
    const base = state.stations[0]!;
    Object.assign(base, { x: 125, y: 70 });
    state.stations.push({ ...base, id: 1, x: 60, y: 155, queue: [], occupied: 0 });
    state.returnRule = 'nearest';
    expect(restrictedReturn(state, drone, { x: 60, y: 70 }, 20, true)?.station.id).toBe(1);
    expect(restrictedReturn(state, drone, { x: 60, y: 70 }, 120, true)?.station.id).toBe(0);
  });

  it('合单候选重算已有订单的时间，保留已有的推迟上限', () => {
    const state = stateFor(10, 100);
    const first = orderFor(state);
    expect(dispatchRound(state).dispatched).toEqual([first.id]);
    const second = orderFor(state, 1);
    const drafts = makeDrafts(state);
    const zone = getZoneRule('global');
    const pool = getPoolRule('any');
    const choice = bestInsertion(state, drafts, second, state.step, pool, zone);
    expect(choice).not.toBeNull();
    const planned = predictRestrictedRoute(state, state.drones[0]!, choice!.route, state.step)!;
    expect(choice?.arrival).toBe(planned.deliveries.get(second.id));
    expect(bestInsertion(state, drafts, second, state.step, { ...pool, pushLimit: 0 }, zone)).toBeNull();
  });
});
