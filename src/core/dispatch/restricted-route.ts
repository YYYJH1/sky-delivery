import { DROP_STEPS, DroneState, HOVER_COST, HOVER_MARGIN, PICK_STEPS, RESERVE, StopKind, TAKEOFF_STEPS } from '../constants.ts';
import { fleetActionSteps } from '../equipment.ts';
import { insideFlightRestriction, planFlightLeg } from '../flight-path.ts';
import type { FlightPoint } from '../flight-path.ts';
import { orderById } from '../systems/orders.ts';
import { restrictedReturn } from '../systems/stations.ts';
import type { Drone, Order, RouteStop, SimState } from '../types.ts';

/** Earliest expected gate release. Actual release is checked again in runGates. */
function estimatedRelease(state: SimState, drone: Drone, now: number): number {
  const station = state.stations[drone.station];
  if (station === undefined) return now;
  const index = station.queue.indexOf(drone.id);
  const ahead = index < 0 ? station.queue.length : index;
  return Math.max(now, station.gateFree) + ahead * station.gateInterval;
}

export function lockedFlightStops(drone: Drone): number {
  return drone.state === DroneState.Prep || drone.state === DroneState.Pick || drone.state === DroneState.Drop ? 1 : 0;
}

export function stopsForOrder(order: Order): [RouteStop, RouteStop] {
  return [{ kind: StopKind.Pickup, order: order.id }, { kind: StopKind.Drop, order: order.id }];
}

interface RestrictedRoute {
  readonly firstArrival: number;
  readonly finish: number;
  readonly backArrival: number;
  readonly energy: number;
  readonly deliveries: ReadonlyMap<number, number>;
}

/** Recompute every leg: changes to an earlier stop can change later legal routes. */
export function predictRestrictedRoute(
  state: SimState, drone: Drone, route: readonly RouteStop[], now: number, gateRelease?: number,
): RestrictedRoute | null {
  const action = (base: number) => Math.ceil(fleetActionSteps(state, base));
  const locked = lockedFlightStops(drone);
  let time = now;
  if (drone.state === DroneState.Dock || drone.state === DroneState.TakeoffQueue) {
    time = (gateRelease ?? estimatedRelease(state, drone, now)) + action(TAKEOFF_STEPS);
  } else if (drone.state === DroneState.Takeoff) {
    time = Math.max(now, Math.ceil(drone.tEnd));
  }
  let position: FlightPoint = drone;
  let firstArrival = Infinity;
  let energy = 0;
  let load = drone.load;
  const deliveries = new Map<number, number>();
  for (let i = 0; i < route.length; i++) {
    const stop = route[i]!;
    const order = orderById(state, stop.order);
    if (order === undefined) return null;
    const taking = stop.kind === StopKind.Pickup;
    const target = taking ? state.world.merchants[order.merchant] : state.world.buildings[order.building];
    if (target === undefined) return null;
    if (i >= locked) {
      const leg = planFlightLeg(state, position, target, time);
      if (leg === null) return null;
      time = leg.arrival;
      energy += leg.distance;
      if (i === 0) firstArrival = time;
    }
    const reached = time;
    if (i < locked && drone.state !== DroneState.Prep) {
      time = Math.max(now, Math.ceil(drone.tEnd));
    } else if (taking) {
      const waiting = Math.max(0, order.prepDone - time);
      energy += waiting * HOVER_COST;
      time += waiting + action(PICK_STEPS);
    } else {
      time += action(DROP_STEPS);
    }
    const restriction = state.config.flightRestriction;
    if (restriction !== undefined && reached < restriction.end && time > restriction.start &&
      insideFlightRestriction(restriction, target)) return null;
    const units = Math.min(order.portion, state.capacity);
    load += taking ? units : -units;
    if (load > state.capacity) return null;
    if (!taking) deliveries.set(order.id, time);
    position = target;
  }
  const back = restrictedReturn(state, drone, position, time);
  if (back === null) return null;
  return {
    firstArrival, finish: time, backArrival: back.leg.arrival, energy: energy + back.leg.distance + HOVER_MARGIN + RESERVE, deliveries,
  };
}
