import { fleetStepDistance } from './equipment.ts';
import type { FlightRestriction, SimState } from './types.ts';
import { dist } from './world.ts';

export interface FlightPoint {
  readonly x: number;
  readonly y: number;
}

export interface FlightLeg {
  readonly points: readonly FlightPoint[];
  readonly distance: number;
  readonly arrival: number;
  readonly kind: 'direct' | 'detour' | 'exit';
}

const CORNER_CLEARANCE = 8;

export function insideFlightRestriction(r: FlightRestriction, p: FlightPoint): boolean {
  return p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;
}

function axisInterval(from: number, to: number, min: number, max: number): readonly [number, number] | null {
  if (from === to) return from >= min && from <= max ? [0, 1] : null;
  const a = (min - from) / (to - from);
  const b = (max - from) / (to - from);
  return [Math.min(a, b), Math.max(a, b)];
}

function intersection(r: FlightRestriction, from: FlightPoint, to: FlightPoint): readonly [number, number] | null {
  const x = axisInterval(from.x, to.x, r.x0, r.x1);
  const y = axisInterval(from.y, to.y, r.y0, r.y1);
  if (x === null || y === null) return null;
  const lo = Math.max(0, x[0], y[0]);
  const hi = Math.min(1, x[1], y[1]);
  return lo <= hi ? [lo, hi] : null;
}

/** The boundary belongs to the restricted area during the half-open time window. */
export function flightSegmentAllowed(r: FlightRestriction, from: FlightPoint, to: FlightPoint, step: number, duration: number): boolean {
  if (step >= r.end || step + duration < r.start) return true;
  const crossed = intersection(r, from, to);
  return crossed === null || step + crossed[1] * duration < r.start || step + crossed[0] * duration >= r.end;
}

/** Already inside at activation: a single outward segment, with a stable tie order. */
export function flightExitPoint(r: FlightRestriction, p: FlightPoint): FlightPoint {
  const edges = [
    { x: r.x0 - CORNER_CLEARANCE, y: p.y },
    { x: r.x1 + CORNER_CLEARANCE, y: p.y },
    { x: p.x, y: r.y0 - CORNER_CLEARANCE },
    { x: p.x, y: r.y1 + CORNER_CLEARANCE },
  ];
  return edges.reduce((best, candidate) => dist(p.x, p.y, candidate.x, candidate.y) < dist(p.x, p.y, best.x, best.y) ? candidate : best);
}

function around(r: FlightRestriction, from: FlightPoint, to: FlightPoint, speed: number, step: number): FlightLeg | null {
  if (insideFlightRestriction(r, from) || insideFlightRestriction(r, to)) return null;
  const x0 = r.x0 - CORNER_CLEARANCE;
  const x1 = r.x1 + CORNER_CLEARANCE;
  const y0 = r.y0 - CORNER_CLEARANCE;
  const y1 = r.y1 + CORNER_CLEARANCE;
  const nodes: FlightPoint[] = [from, { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }, to];
  const times = nodes.map(() => Infinity);
  const lengths = times.slice();
  const previous = nodes.map(() => -1);
  const visited = nodes.map(() => false);
  times[0] = 0;
  lengths[0] = 0;
  for (let pass = 0; pass < nodes.length; pass++) {
    let next = -1;
    for (let i = 0; i < nodes.length; i++) {
      if (!visited[i] && times[i]! < Infinity && (next < 0 || times[i]! < times[next]!)) next = i;
    }
    if (next < 0) return null;
    if (next === nodes.length - 1) break;
    visited[next] = true;
    const a = nodes[next]!;
    for (let i = 1; i < nodes.length; i++) {
      const b = nodes[i]!;
      if (visited[i] || intersection(r, a, b) !== null) continue;
      const length = dist(a.x, a.y, b.x, b.y);
      const time = times[next]! + Math.ceil(length / speed);
      const total = lengths[next]! + length;
      if (time < times[i]! || (time === times[i] && total < lengths[i]!)) {
        times[i] = time;
        lengths[i] = total;
        previous[i] = next;
      }
    }
  }
  const last = nodes.length - 1;
  if (previous[last] === -1) return null;
  const points: FlightPoint[] = [];
  for (let i = last; i > 0; i = previous[i]!) points.unshift(nodes[i]!);
  return { points, distance: lengths[last]!, arrival: step + times[last]!, kind: 'detour' };
}

/** The points omit the origin and end at the requested destination. */
export function planFlightLeg(state: SimState, from: FlightPoint, to: FlightPoint, departStep: number): FlightLeg | null {
  const step = Math.ceil(departStep);
  const speed = fleetStepDistance(state);
  const distance = dist(from.x, from.y, to.x, to.y);
  const r = state.config.flightRestriction;
  if (r === undefined || flightSegmentAllowed(r, from, to, step, distance / speed)) {
    return { points: [to], distance, arrival: step + Math.ceil(distance / speed), kind: 'direct' };
  }
  if (step >= r.start && step < r.end && insideFlightRestriction(r, from)) {
    const exit = flightExitPoint(r, from);
    const first = dist(from.x, from.y, exit.x, exit.y);
    const after = planFlightLeg(state, exit, to, step + Math.ceil(first / speed));
    return after === null ? null : { points: [exit, ...after.points], distance: first + after.distance, arrival: after.arrival, kind: 'exit' };
  }
  return around(r, from, to, speed, step);
}
