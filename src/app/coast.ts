// 双渡口之外的一张独立练习单。借用开班预算、机队和派单规则，地形和订单只写入新建的局面。
import { COAST, COAST_MAPS } from './coast-map.ts';
import type { CoastLayout, CoastPlan, CoastPoint } from './coast-map.ts';
import { CANCEL_STEPS, PROMISE_STEPS, DroneState, addOrder, deliveredOnTime, isAirFree, switchRuleSet } from '../core/index.ts';
import type { Command, SimState } from '../core/index.ts';
import { createTwinFerriesChallenge } from './challenge.ts';
import { TWIN_FERRIES_BATCH_ORDERS as OUT, TWIN_FERRIES_TRAFFIC } from './challenge-traffic.ts';
import { DELIVERY_PHASES } from './original-shift.ts';
import { TWIN_FERRIES_SHOPS } from './twin-ferries.ts';

const move = (point: { x: number; y: number }, [x, y]: CoastPoint) => { point.x = x; point.y = y; };

function mapCoast(s: SimState, plan: CoastPlan) {
  const map = COAST_MAPS[plan.layout];
  const world = s.world;
  [world.width, world.height] = COAST.size;
  const roofs: Readonly<Record<number, CoastPoint>> = { 0: COAST.base, ...map.roofs };
  for (const station of s.stations) move(station, roofs[s.campaign!.stations[station.id]!.roof]!);
  for (const drone of s.drones) {
    const { x, y } = s.stations[drone.home]!;
    Object.assign(drone, { x, y, tx: x, ty: y });
  }
  const sides = [0, 0];
  TWIN_FERRIES_TRAFFIC.forEach(([, merchant, building], i) => {
    if (i < OUT) {
      const side = merchant === TWIN_FERRIES_SHOPS.west ? 0 : 1;
      const [x, y] = map.homes[sides[side]!]!;
      sides[side]!++;
      move(world.merchants[merchant]!, map.wharves[side]);
      move(world.buildings[building]!, [side ? world.width - x : x, y]);
    } else {
      const j = i - OUT;
      move(world.merchants[merchant]!, map.shops[plan.shop][j]!);
      move(world.buildings[COAST.backBuildings[j]!]!, COAST.quay[j]!);
    }
  });
}

// 水乡仅供同条件测量。保留水乡的真实站位、渡口和收货楼，回程店改在近岸或外侧。
type LayoutPlan = Omit<CoastPlan, 'layout'> & { layout: CoastLayout | 'water' };

export function createCoastPractice(plan: LayoutPlan) {
  const game = createTwinFerriesChallenge();
  const s = game.state;
  function buy(command: Command) {
    const result = game.command(command);
    if (!result.ok) throw new Error(`coast setup rejected ${command.type}: ${result.reason}`);
    return result.id;
  }
  const roofs = COAST.roofs[plan.roof];
  for (const roof of roofs) {
    const station = buy({ type: 'buildStation', roof });
    for (let i = 0; i < 4 / roofs.length; i++) {
      if (i >= s.stations[station]!.bays) buy({ type: 'buyBay', station });
      buy({ type: 'buyDrone', station });
    }
  }
  if (!game.setPractice('ferryReturn')) throw new Error('ferry practice unavailable');
  const { budget, spent } = game.view();
  s.world = structuredClone(s.world);
  const water = plan.layout === 'water';
  if (plan.layout === 'water') {
    const mid = s.world.width / 2;
    for (const [i, [, id, building]] of TWIN_FERRIES_TRAFFIC.slice(OUT).entries()) {
      const dock = s.world.merchants[i % 2 ? TWIN_FERRIES_SHOPS.east : TWIN_FERRIES_SHOPS.west]!;
      const home = s.world.buildings[building]!;
      const f = plan.shop === 'pier' ? 0.2 : 0.9;
      move(s.world.merchants[id]!, [mid + (home.x - mid) * f, dock.y + (home.y - dock.y) * f]);
    }
  } else mapCoast(s, { ...plan, layout: plan.layout });
  const first = { west: COAST.first, east: COAST.first + COAST.gaps[plan.tide], back: COAST.backStart };
  const issued = { west: 0, east: 0, back: 0 };
  // 一艘船分六次交货，原表顺序决定两船同时到港时的先后。去程与回程商户各自固定。
  let traffic = TWIN_FERRIES_TRAFFIC.map(([, merchant, building, portion, prepSteps], i) => {
    const leg: keyof typeof first = i >= OUT ? 'back' : merchant === TWIN_FERRIES_SHOPS.east ? 'east' : 'west';
    const tick = first[leg] + issued[leg]++ * COAST.every;
    return { tick, merchant, building: i < OUT || water ? building : COAST.backBuildings[i - OUT]!, portion, prepSteps, leg };
  }).sort((a, b) => a.tick - b.tick);
  if (plan.layout === 'islands' && plan.tide === 'later') {
    // 末班东船先卸靠海峡的一份。订单和备餐用时一起前移，船期和同刻派单的先后不变。
    const east = traffic.filter(job => job.leg === 'east');
    east.unshift(east.pop()!);
    traffic = traffic.map(job => job.leg === 'east' ? { ...east.shift()!, tick: job.tick } : job);
  }
  game.start();
  const start = s.step;
  // 失约的订单仍可送达。末单过取消时限后再给最后一趟配送留出时间。
  const limit = traffic.at(-1)!.tick + CANCEL_STEPS + PROMISE_STEPS;
  let finished = false;
  let empty = 0, takeoff = 0, landing = 0, pickups = 0, cross = 0, base = 0;
  const free = new Set<number>();

  function step() {
    if (finished) return;
    while (traffic[s.orders.length]?.tick === s.step - start) addOrder(s, traffic[s.orders.length]!);
    switchRuleSet(s);
    free.clear();
    for (const d of s.drones) {
      if (isAirFree(d)) free.add(d.id);
      if (d.state === DroneState.Fly && !d.load) empty++;
      if (d.state === DroneState.TakeoffQueue) takeoff++;
      if (d.state === DroneState.LandQueue) landing++;
    }
    for (const phase of DELIVERY_PHASES) phase.run(s);
    for (const [i, o] of s.orders.entries()) {
      if (o.tAssign !== s.step) continue;
      if (traffic[i]!.leg === 'back' && free.delete(o.drone)) pickups++;
      const station = s.stations[o.departed];
      if (!station) continue;
      if (station.id === 0) base++;
      const mid = s.world.width / 2;
      if ((station.x - mid) * (s.world.merchants[o.merchant]!.x - mid) < 0) cross++;
    }
    s.step++;
    finished = s.step - start >= limit || (s.orders.length === traffic.length &&
      s.orders.every(o => o.tDeliver >= 0 || o.tCancel >= 0) && s.drones.every(d => d.state === DroneState.Dock));
  }

  function score() {
    const done = { west: 0, east: 0, back: 0 };
    const missed: number[] = [];
    let cancelled = 0, pending = 0;
    for (const [i, o] of s.orders.entries()) {
      if (deliveredOnTime(o)) done[traffic[i]!.leg]++;
      else if (o.tDeliver >= 0 || o.tCancel >= 0) missed.push(o.building);
      else pending++;
      if (o.tCancel >= 0) cancelled++;
    }
    return { ...done, total: done.west + done.east + done.back, missed, cancelled, pending,
      empty, takeoff, landing, pickups, cross, base };
  }

  return { state: s, start, limit, step, score, budget, spent, traffic, get finished() { return finished; } };
}

export type CoastPractice = ReturnType<typeof createCoastPractice>;
export type CoastScore = ReturnType<CoastPractice['score']>;
