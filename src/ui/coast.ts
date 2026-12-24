import { COAST, COAST_MAPS, createCoastPractice } from '../app/index.ts';
import type { CoastPlan, CoastPractice, CoastScore } from '../app/index.ts';
import { DroneState, STEPS_PER_SECOND, deliveredOnTime } from '../core/index.ts';
import { STR, fmt } from '../content/strings.ts';
import { STEPS_PER_MINUTE, clockText } from './schedule.ts';

export { COAST, COAST_MAPS, STEPS_PER_SECOND };
export type { CoastPlan, CoastPoint, CoastRoof, CoastShop, CoastScore, CoastLayout } from '../app/index.ts';

const T = STR.coast;
export const COAST_ROUTES = [
  { layout: 'port', tide: 'later' },
  { layout: 'port', tide: 'close' },
  { layout: 'islands', tide: 'close' },
  { layout: 'islands', tide: 'later' },
] as const;
export const LEGS = ['west', 'east', 'back'] as const;
type Leg = typeof LEGS[number];
export const COAST_ORDERS = 17;
const LIMITS = { west: 6, east: 6, back: 5 };

export function coastPassed(score: CoastScore): boolean {
  return score.total >= COAST.target && score.back >= COAST.backTarget;
}

export function coastExplanation(score: CoastScore): string {
  const back = COAST.backTarget - score.back;
  const total = COAST.target - score.total;
  if (back > 0 && total > back) return fmt(T.gapBoth, { total, back });
  if (back > 0) return fmt(T.gapBack, { count: back });
  if (total > 0) return fmt(T.gap, { count: total });
  return '';
}

// 两种站位都达标且准时数相同，比较机队花在空飞和起降排队上的时间。
export function coastTie(central: CoastScore, split: CoastScore) {
  if (!coastPassed(central) || central.total !== split.total || central.back !== split.back) return '';
  const gap = (diff: number, template: typeof T.lessEmpty | typeof T.lessQueue) =>
    diff === 0 ? '' : fmt(template, {
      name: T.stations[diff < 0 ? 'central' : 'split'], seconds: (Math.abs(diff) / STEPS_PER_SECOND).toFixed(1),
    });
  return [
    gap(central.empty - split.empty, T.lessEmpty),
    gap(central.takeoff + central.landing - split.takeoff - split.landing, T.lessQueue),
  ].filter(Boolean).join(STR.common.sentenceGap);
}

export function coastMissed(score: CoastScore) {
  const parts = LEGS.flatMap(id => score[id] < LIMITS[id] ? [T.legs[id] + ' ' + fmt(T.nOrders, { count: LIMITS[id] - score[id] })] : []);
  return parts.length ? fmt(T.missed, { parts: parts.join(T.join) }) : '';
}

function coastFrame(g: CoastPractice) {
  const { state: s, traffic, start } = g;
  const score = g.score();
  const drones = s.drones.filter(d => d.state !== DroneState.Dock && d.state !== DroneState.Charge).map(d => ({
    id: d.id, x: d.x, y: d.y, tx: d.tx, ty: d.ty, loaded: d.load > 0, flying: d.state === DroneState.Fly,
  }));
  const homes = traffic.map(({ building }, i) => {
    const { x, y } = s.world.buildings[building]!;
    const o = s.orders[i];
    const outcome = !o ? 'waiting' : o.tCancel >= 0 ? 'missed' : o.tDeliver < 0 ? 'active' : deliveredOnTime(o) ? 'delivered' : 'missed';
    return { x, y, outcome, building };
  });
  const elapsed = s.step - start;
  const dispatch = LEGS.map(id => {
    let waiting = 0, inFlight = 0, delivered = 0;
    for (const [i, o] of s.orders.entries()) {
      if (traffic[i]!.leg !== id || o.tCancel >= 0) continue;
      if (o.tDeliver >= 0) delivered++;
      else if (o.tAssign < 0) waiting++;
      else inFlight++;
    }
    return { id, waiting, inFlight, delivered };
  });
  return { score, drones, homes, dispatch, elapsed, time: clockText(s.step), done: g.finished,
    delivered: s.orders.length - score.cancelled - score.pending };
}

export type CoastFrame = ReturnType<typeof coastFrame>;

/** 只让独立练习往前走。界面看不到原局、挑战成绩和存档。 */
export function prepareCoast(plan: CoastPlan) {
  const g = createCoastPractice(plan);
  const minutes = COAST.gaps[plan.tide] / STEPS_PER_MINUTE;
  const when = minutes ? fmt(T.schedule.later, { minutes }) : T.schedule.close;
  const legs = LEGS.map((id: Leg) => {
    const tick = g.traffic.find(row => row.leg === id)!.tick;
    return { id, tick, time: clockText(g.start + tick), total: LIMITS[id] };
  });
  return {
    cost: fmt(T.budget, { spent: g.spent, budget: g.budget }),
    schedule: plan.layout === 'islands' && plan.tide === 'later'
      ? fmt(T.schedule.last, { minutes }) : fmt(T.schedule[plan.layout], { when }),
    legs,
    next(frame: CoastFrame) {
      const leg = legs.find(row => row.tick >= frame.elapsed);
      if (leg && leg.id !== 'back') return fmt(T.arrival, { time: leg.time, boat: T.legs[leg.id] });
      if (frame.elapsed <= g.traffic.at(-1)!.tick) return fmt(T.firstBack, { time: legs[2]!.time, shop: T.vendors[plan.shop] });
      return frame.score.pending ? fmt(T.underWay, { pending: frame.score.pending }) : T.returnHome;
    },
    frame: coastFrame(g),
    limit: g.limit,
    advance(ticks: number) {
      for (let i = 0; i < ticks && !g.finished; i++) g.step();
      return coastFrame(g);
    },
  };
}
