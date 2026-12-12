// 一轮派单：先选订单，再按站点分工挑飞机，载量不小于 2 且这一趟允许一起送时，还要试着把订单插进别的飞机的路线。
// 流程：只在停机位上的可用飞机里找（买了返程接单并且开着时，回站路上的飞机也算）→ 按「协同策略」和电量检查筛出每张订单能用的飞机
// → 按「调度策略」排序 → 依次给每张订单挑从它所在的站飞到店最快的一架，或者插进另一架飞机的路线。
// 「提前派出」的统计要一份比较名单：同一批飞机、同样的条件，按下单顺序排一遍会派出哪些订单。
// 实际派单和比较名单都由 planRound 在一份试算上算出一串动作，选飞机和插入的办法是同一段代码。
// 实际派单再执行这串动作，名单只取动作里的订单编号。
// 只读结果的副本（推演、小结的对照、效果记录里不购买的副本）用轻量派单，不算比较名单，见 dispatchRound 的 light 参数。
import { hasFlightRestriction } from '../airspace.ts';
import { DT, HOVER_MARGIN, LANDING_WAIT_STEPS, StopKind, TAKEOFF_STEPS } from '../constants.ts';
import { orderPromiseSteps } from '../business-conditions.ts';
import { retiringLoans } from '../campaign/daily-reward-effects.ts';
import { activeDistrictActivityCrew } from '../campaign/district-activities.ts';
import { activeWeekSupport } from '../campaign/operating-week.ts';
import { airPickupOn, fleetActionSteps, fleetFlightSpeed } from '../equipment.ts';
import { droneChargePerStep, droneFlightSpeed, droneReserve, maxDroneCapacity } from '../fleet-kinds.ts';
import { chooseRide, draftRide, makeVehicleDrafts } from '../ground/dispatch.ts';
import { assignToVehicle } from '../ground/vehicles.ts';
import { assignToAirDrone, assignToDockedDrone, insertIntoRoute, isAirFree, isAvailable, landingPlan } from '../systems/drones.ts';
import type { LandingPlan } from '../systems/drones.ts';
import { orderById } from '../systems/orders.ts';
import { backDistance, committedBays, reservesLanding } from '../systems/stations.ts';
import { expectedStation, hasTransfers, orderNeedsTransfer, returnOption, transferReach } from '../transfer/plan.ts';
import type { Building, Drone, Merchant, Order, RouteStop, SimState } from '../types.ts';
import { dist } from '../world.ts';
import { recordEarlyDispatches } from './early.ts';
import { bestInsertion, draftAssign, draftInsert, makeDrafts, predictIdle } from './insert.ts';
import type { DraftDrone, InsertionChoice } from './insert.ts';
import { getPoolRule, getSelectRule, getZoneRule } from './registry.ts';
import { fifoRule } from './select.ts';
import { predictRestrictedRoute, stopsForOrder, timedContext } from './restricted-route.ts';
import type { TimedContext } from './restricted-route.ts';
import type { DispatchContext, SelectRule, ZoneRule } from './types.ts';

/** 一轮派单开始时的候选情况：哪些飞机可用，每张待派订单有哪些飞机能接。 */
export interface Round {
  ctx: DispatchContext;
  free: Drone[]; // 停在停机位上的可用飞机，返程接单开着时还有回站路上的飞机
  orders: Order[]; // 与 ctx.pendingIds 一一对应
  fly: Float64Array; // [飞机 × 订单] 飞机到店的距离
  /**
   * 每架可用飞机在飞向店之前要多花的秒数。可用飞机里既有停在停机位上的、又有回站路上的飞机时才有：
   * 停在停机位上的要先起飞，回站路上的不用，比谁到店更快时两边都要算上。其余情形没有这一项，时间只有飞行。
   */
  lead?: Float64Array;
  /** 每架可用飞机的飞行速度（单位每秒）：全队的飞行速度乘机型的速度倍数。 */
  speeds: Float64Array;
  timedDeliveries?: Float64Array;
  /** 有限飞区时，这一轮预测共用的量（见 TimedContext）。整轮状态不变，所以派单和插入都用同一份 */
  timed?: TimedContext;
  ok: Uint8Array; // [飞机 × 订单] 这架飞机能接这张单：电量够，并且「协同策略」允许
  eligible: number[]; // 至少有一架可用飞机能接的订单编号
  available: number; // 至少能接一张订单的飞机数
}

/** 活动专班只接活动单，经营周支援机只接重点片区，到了收回时候的借用无人机不接新单，其他飞机按原协同卡工作。 */
function roundZoneRule(state: SimState): ZoneRule {
  const base = getZoneRule(state.rules.zone);
  const support = activeWeekSupport(state);
  const crew = activeDistrictActivityCrew(state);
  const retiring = retiringLoans(state);
  if (support === null && crew === null && retiring === null) return base;
  return {
    id: base.id,
    allows(s, now, drone, order) {
      if (drone.id !== undefined) {
        if (retiring?.has(drone.id)) return false;
        if (crew?.drones.includes(drone.id)) return order.districtActivity === crew.district;
        if (support?.drones.includes(drone.id)) return order.district === support.district;
      }
      return base.allows(s, now, drone, order);
    },
  };
}

/** 协同策略看一架可用飞机从哪座站出发：停在停机位上的是它所在的站，回站路上的是它预约的站。 */
function departureOf(d: Drone): Pick<Drone, 'station'> & Pick<Drone, 'id'> {
  return isAirFree(d) ? { id: d.id, station: d.target } : d;
}

function festivalPickup(state: SimState): boolean {
  const fair = state.campaign?.southMarketFair;
  // 未购买改装时仅第二批夜市单可在返航中直接接取。已手动关闭时沿用玩家的选择。
  return state.equipment.airPickup === undefined && fair?.weekend?.mode === 'festival' &&
    fair.result === null && !hasFlightRestriction(state) &&
    state.pending.some(id => orderById(state, id)?.festivalLeg === 'back' && fair.orderIds.includes(id));
}

function availability(state: SimState, trial: boolean) {
  return trial || airPickupOn(state) ? (d: Drone) => isAvailable(d) || isAirFree(d) : isAvailable;
}

function hasAvailableDrone(state: SimState): boolean {
  return state.drones.some(availability(state, festivalPickup(state)));
}

/** 可用飞机里有回站路上的飞机时，每架飞机飞向店之前要多花的秒数（见 Round 的 lead），没有时为 undefined。 */
function leadSeconds(state: SimState, free: readonly Drone[]): Float64Array | undefined {
  if (!free.some(isAirFree)) return undefined;
  const takeoff = fleetActionSteps(state, TAKEOFF_STEPS) * DT;
  return Float64Array.from(free, (d) => (isAirFree(d) ? 0 : takeoff));
}

/**
 * 本轮可以派的订单编号，按下单顺序。经营模式的开局阶段自动派单是关着的，只派玩家点击过的订单。
 * 沙盒模式和开局结束之后，全部待派订单都可以派。
 */
export function dispatchable(state: SimState): number[] {
  const { campaign } = state;
  if (campaign !== null && !campaign.opening.done) {
    return state.pending.filter((id) => (orderById(state, id) as Order).manualAt >= 0);
  }
  return state.pending.slice();
}

/** 整理本轮的候选情况。不修改状态。 */
export function buildRound(state: SimState): Round {
  const now = state.step;
  const zone = roundZoneRule(state);
  const trial = festivalPickup(state);
  const free = state.drones.filter(availability(state, trial));
  const speeds = Float64Array.from(free, (d) => droneFlightSpeed(state, d));
  const reserves = Float64Array.from(free, (d) => droneReserve(state, d));
  // 可用飞机里有速度和全队不同的机型时，每张订单店到楼这一段按飞到店最快的那架飞机的速度算
  const fleetSpeed = fleetFlightSpeed(state);
  const mixed = speeds.some((v) => v !== fleetSpeed);
  const legSpeed: number[] | undefined = mixed ? [] : undefined;
  const lead = leadSeconds(state, free);
  const transfers = hasTransfers(state);
  const pend = dispatchable(state);
  const nf = free.length;
  const nw = pend.length;
  const orders = pend.map((id) => orderById(state, id) as Order);
  const fly = new Float64Array(nf * nw);
  const ret = new Float64Array(nf * nw); // 楼回飞机归属站的距离
  const ok = new Uint8Array(nf * nw);
  const flyTime: number[] = new Array<number>(nw).fill(Infinity);
  const timed = hasFlightRestriction(state);
  const timedCtx = timed ? timedContext(state, now) : undefined;
  const timedDeliveries = timed ? new Float64Array(nf * nw).fill(Infinity) : undefined;
  const deliveryStep: number[] | undefined = timed ? new Array<number>(nw).fill(Infinity) : undefined;
  const tripTime: number[] | undefined = timed ? new Array<number>(nw).fill(Infinity) : undefined;
  const eligible: number[] = [];
  const useful = new Uint8Array(nf);

  for (let k = 0; k < nw; k++) {
    const order = orders[k] as Order;
    const m = state.world.merchants[order.merchant] as Merchant;
    const b = state.world.buildings[order.building] as Building;
    const tailBase = order.dMB + HOVER_MARGIN; // 店到楼、悬停余量，再加上每架飞机各自保留的电量
    const path = timed ? stopsForOrder(order) : undefined;
    let any = false;
    let bestSpeed = fleetSpeed;
    const stationOnly = trial && (order.festivalLeg !== 'back' || !state.campaign?.southMarketFair?.orderIds.includes(order.id));
    for (let i = 0; i < nf; i++) {
      const d = free[i] as Drone;
      if (stationOnly && isAirFree(d)) continue;
      if (path !== undefined) {
        if (!zone.allows(state, now, lead === undefined ? d : departureOf(d), order)) continue;
        const route = predictRestrictedRoute(state, d, path, now, undefined, timedCtx);
        if (route === null || route.energy > d.battery) continue;
        const idx = i * nw + k;
        ok[idx] = 1;
        useful[i] = 1;
        any = true;
        const arrival = (route.firstArrival - now) * DT;
        if (arrival < flyTime[k]!) flyTime[k] = arrival;
        timedDeliveries![idx] = route.finish;
        deliveryStep![k] = Math.min(deliveryStep![k]!, route.finish);
        tripTime![k] = Math.min(tripTime![k]!, (route.backArrival - now) * DT);
        continue;
      }
      const toShop = dist(d.x, d.y, m.x, m.y);
      const toHome = backDistance(state, d, b.x, b.y);
      fly[i * nw + k] = toShop;
      ret[i * nw + k] = toHome;
      // 电量检查：送完这一趟还能飞回站（就近降落开着时回最近的站）。
      // 有充电站时，直接回站不够电、先到充电站充电再回站够电也算，但只限满电也直接回不了站的订单（orderNeedsTransfer）：
      // 回站的距离取直接回站和飞到补完电能飞到站的最近的充电站里较小的。电量低、但满电能直接回站的飞机不借充电站
      let toBack = toHome;
      if (transfers && toShop + (tailBase + (reserves[i] as number)) + toHome > d.battery && orderNeedsTransfer(state, d, order)) {
        toBack = Math.min(toHome, transferReach(state, d, b.x, b.y));
      }
      if (toShop + (tailBase + (reserves[i] as number)) + toBack <= d.battery && zone.allows(state, now, lead === undefined ? d : departureOf(d), order)) {
        ok[i * nw + k] = 1;
        useful[i] = 1;
        any = true;
        const speed = speeds[i] as number;
        const t = lead === undefined ? toShop / speed : toShop / speed + (lead[i] as number);
        if (t < (flyTime[k] as number)) {
          flyTime[k] = t;
          bestSpeed = speed;
        }
      }
    }
    if (any) eligible.push(order.id);
    if (legSpeed !== undefined) legSpeed.push(bestSpeed);
  }
  let available = 0;
  for (let i = 0; i < nf; i++) available += useful[i] as number;

  let trip: number[] | null = null;
  const ctx: DispatchContext = {
    state,
    now,
    pendingIds: pend,
    flyTime,
    ...(legSpeed === undefined ? {} : { legSpeed }),
    ...(deliveryStep === undefined ? {} : { deliveryStep }),
    tripTime() {
      if (tripTime !== undefined) return tripTime;
      if (trip) return trip;
      const result = new Array<number>(nw).fill(Infinity);
      for (let k = 0; k < nw; k++) {
        const order = orders[k] as Order;
        for (let i = 0; i < nf; i++) {
          if (!ok[i * nw + k]) continue;
          const speed = speeds[i] as number;
          const toShop = fly[i * nw + k] as number;
          let way = toShop / speed + (order.dMB + (ret[i * nw + k] as number)) / speed;
          if (transfers) way = tripViaTransfer(state, free[i] as Drone, order, toShop, speed, way);
          const t = lead === undefined ? way : way + (lead[i] as number);
          if (t < (result[k] as number)) result[k] = t;
        }
      }
      trip = result;
      return result;
    },
  };
  return {
    ctx, free, orders, fly, ok, eligible, available, speeds,
    ...(lead === undefined ? {} : { lead }),
    ...(timedDeliveries === undefined ? {} : { timedDeliveries }),
    ...(timedCtx === undefined ? {} : { timed: timedCtx }),
  };
}

/**
 * 有充电站时一趟的用时（秒）：送完单直接回站不够电时，要绕到充电站、充电，再回站，把绕的路和充电的时间算进去。
 * direct 是不经充电站的用时，够电直接回站时就是它。排队的时间不知道，不算。
 */
function tripViaTransfer(state: SimState, d: Drone, order: Order, toShop: number, speed: number, direct: number): number {
  const b = state.world.buildings[order.building] as Building;
  const station = expectedStation(state, d, b.x, b.y);
  if (station === undefined) return direct;
  const option = returnOption(state, d, b, station, d.battery - toShop - order.dMB, state.step);
  if (option === null || option.transfer < 0) return direct;
  return (toShop + order.dMB + option.first + option.second) / speed + (option.charge / droneChargePerStep(state, d)) * DT;
}

/** 方案里的一项：订单 k（round.orders 的下标）交给可用飞机 drone（round.free 的下标）。 */
export interface Assignment {
  k: number;
  drone: number;
}

/** 方案里的一项：订单 k 插进已有任务的飞机 droneId（飞机编号），飞机的路线改成 route。 */
export interface Insertion {
  k: number;
  droneId: number;
  route: RouteStop[];
}

/** 方案里的一项：订单 k 交给地面配送车 vehicle（车的编号），车的路线改成 route。 */
export interface GroundAssignment {
  k: number;
  vehicle: number;
  route: RouteStop[];
}

export type PlanItem = Assignment | Insertion | GroundAssignment;

/** 这一栏的卡允许一起送，并且全队里有载量够两份的飞机：订单才有可能插进别的飞机的路线。载量都是 1 时一起送插不进任何订单。 */
export function canPool(state: SimState): boolean {
  return getPoolRule(state.rules.pool).usesBusyDrones && maxDroneCapacity(state) >= 2;
}

/**
 * 按给定的排序算出这一轮的派单方案：一串动作，按排序的先后列出。不修改状态。
 * 对排序里的每张订单，依次：
 * - 取排序里靠前、有飞机能接的订单，最多「有单可接的飞机数」张。给它在允许的、还没被占用的可用飞机里选从它所在的站飞到店最快的一架，
 *   用时相同取编号小的。被排在前面的订单占走了能接它的全部飞机时，这张订单没有候选的空闲飞机。
 * - 允许一起送且载量不小于 2 时，对每张订单（不管有没有候选的空闲飞机）找最便宜的插入。有候选的空闲飞机时，
 *   插入的预计送达时刻比交给它更早才采纳，没有时只要可行就采纳。采纳了插入，候选的空闲飞机留给后面的订单。
 * - 都没有采纳时，有候选的空闲飞机就交给它。
 * 插入和后面订单的选择都在试算上进行：前面订单交给空闲飞机或插入之后，路线的变化后面的订单看得到，
 * 与逐张订单在真实状态上执行的结果相同。
 * 实际派单和「提前派出」的比较名单都由这个函数算出，所以选飞机和插入的办法、条件完全相同。
 * 状态里有地面配送车时（state.ground），每张订单先算出无人机这边最早的预计送达，再和车比较（见 ground/dispatch.ts 的 chooseRide）：
 * 给车的订单不占无人机，也不算在「有单可接的飞机数」的名额里；没有车时这些都不做，方案与没有地面配送时完全相同。
 */
export function planRound(round: Round, sequence: readonly number[]): PlanItem[] {
  const { ctx, free, orders, fly, ok, available, lead, speeds, timed } = round;
  const { state, now } = ctx;
  const nf = free.length;
  const nw = orders.length;
  const pooling = canPool(state);
  const pool = getPoolRule(state.rules.pool);
  const zone = roundZoneRule(state);
  const crew = activeDistrictActivityCrew(state);
  const crewZone: ZoneRule = crew === null ? zone : {
    id: zone.id,
    allows: (s, now, drone, order) => drone.id !== undefined && crew.drones.includes(drone.id) && zone.allows(s, now, drone, order),
  };
  const drafts = pooling ? makeDrafts(state) : [];
  const ground = state.ground === undefined ? null : state.ground;
  const vehicles = ground === null ? [] : makeVehicleDrafts(ground);

  const selected = new Uint8Array(nw);
  let picked = 0;
  // 有地面配送车时，名额在逐张订单做决定时现数：给了车的订单不占名额
  if (ground === null) {
    for (const k of sequence) {
      if (picked >= available) break;
      if (ctx.flyTime[k] !== Infinity) {
        selected[k] = 1;
        picked++;
      }
    }
  }

  const used = new Uint8Array(nf);
  const plan: PlanItem[] = [];
  for (const k of sequence) {
    if (ground !== null) selected[k] = picked < available && ctx.flyTime[k] !== Infinity ? 1 : 0;
    if (!pooling && !selected[k] && ground === null) continue;
    const order = orders[k] as Order;
    let best = -1;
    let bestCrew = false;
    if (selected[k]) {
      let bestTime = Infinity;
      for (let i = 0; i < nf; i++) {
        if (!ok[i * nw + k] || used[i]) continue;
        const speed = speeds[i] as number;
        const t = round.timedDeliveries?.[i * nw + k] ??
          (lead === undefined ? (fly[i * nw + k] as number) / speed : (fly[i * nw + k] as number) / speed + (lead[i] as number));
        const drone = free[i]!;
        // 有空闲的专班机且能准时，就先交给专班。缺人或赶不上时照常选择。
        const preferred = crew !== null && order.districtActivity === crew.district && crew.drones.includes(drone.id) &&
          predictIdle(state, drone, order, now, timed) <= order.tOrder + orderPromiseSteps(order);
        if ((preferred && !bestCrew) || (preferred === bestCrew && t < bestTime)) {
          bestTime = t;
          best = i;
          bestCrew = preferred;
        }
      }
    }
    // 交给选中的空闲飞机的预计送达，和插进别的飞机路线的最便宜的一种。有车时要先算来和车比，不给车时下面接着用，不重算
    let idle = Infinity;
    let insertion: InsertionChoice | null | undefined;
    if (ground !== null) {
      // 无人机这边最早的预计送达：交给选中的空闲飞机，或者插进别的飞机的路线，取更早的
      idle = best >= 0 ? predictIdle(state, free[best] as Drone, order, now, timed) : Infinity;
      insertion = pooling ? bestInsertion(state, drafts, order, now, pool, bestCrew ? crewZone : zone, timed) : null;
      const droneArrival = insertion !== null && insertion.arrival < idle ? insertion.arrival : idle;
      const ride = chooseRide(state, ground, vehicles, order, now, pool, droneArrival);
      if (ride !== null) {
        plan.push({ k, vehicle: ride.vehicle, route: ride.route });
        draftRide(vehicles, ride);
        continue;
      }
      if (selected[k]) picked++;
    }
    if (pooling) {
      const bound = ground !== null ? idle : best >= 0 ? predictIdle(state, free[best] as Drone, order, now, timed) : Infinity;
      const choice = insertion !== undefined ? insertion : bestInsertion(state, drafts, order, now, pool, bestCrew ? crewZone : zone, timed);
      if (choice !== null && choice.arrival < bound) {
        plan.push({ k, droneId: choice.droneId, route: choice.route });
        draftInsert(drafts[choice.droneId] as DraftDrone, choice.route);
        continue;
      }
    }
    if (best >= 0) {
      used[best] = 1;
      plan.push({ k, drone: best });
      if (pooling) draftAssign(drafts[(free[best] as Drone).id] as DraftDrone, order);
    }
  }
  return plan;
}

/** 玩家点击插队的订单排在最前（先点的先送），其余订单保持 rest 里的先后。rest 是全部订单下标的一个排序。 */
function manualFirst(orders: readonly Order[], rest: readonly number[]): number[] {
  const manual = rest.filter((k) => (orders[k] as Order).manualAt >= 0);
  manual.sort((p, q) => (orders[p] as Order).manualAt - (orders[q] as Order).manualAt || p - q);
  return [...manual, ...rest.filter((k) => (orders[k] as Order).manualAt < 0)];
}

/**
 * 本轮的派单先后：玩家点击插队的订单在最前（先点的先送），其余按这一栏选中的「调度策略」。
 * 返回 round.orders 的下标。实际派单和只读的派单预览（ranking.ts）都从这里取，所以两边的先后一致。
 */
export function roundSequence(round: Round, select: SelectRule): number[] {
  const ranked = select.rank(round.ctx);
  if (ranked.length !== round.orders.length) throw new Error('a select rule must rank every pending order');
  return manualFirst(round.orders, ranked);
}

function sameSequence(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((k, j) => k === b[j]);
}

/** 把一张订单单独送一趟的路线：先取餐，再送达。 */
function singleStops(order: Order): RouteStop[] {
  return [
    { kind: StopKind.Pickup, order: order.id },
    { kind: StopKind.Drop, order: order.id },
  ];
}

/**
 * 方案里的一项现在的降落安排（landingPlan）：不是就近降落时不用预约，就近降落开着时这一趟要有够得着的降落站，null 是没有，这一项不能派。
 * 插入的订单还要路线与计划时的一样，也就是前面插进同一架飞机的订单都派出去了。
 */
function landingOf(state: SimState, drone: Drone, order: Order, item: Assignment | Insertion, takenOf: () => readonly number[], sameRoute = true): LandingPlan | null {
  if (!reservesLanding(state)) return { reserve: null };
  if ('route' in item) {
    const rest = item.route.filter((stop) => stop.order !== order.id);
    if (sameRoute && (rest.length !== drone.route.length || rest.some((stop, i) => stop.kind !== (drone.route[i] as RouteStop).kind || stop.order !== (drone.route[i] as RouteStop).order))) return null;
    return landingPlan(state, drone, item.route, takenOf);
  }
  return landingPlan(state, drone, singleStops(order), takenOf);
}

/**
 * 方案里现在派得出去的项，只读，预览用：就近降落开着时，挑中的飞机预约不到降落站的项这一轮派不出去。
 * 同一轮里前面的订单预约了同一个空位的情形，要到真派的时候才知道，这里不算。不是就近降落时方案原样返回。
 */
export function executableItems(state: SimState, round: Round, plan: readonly PlanItem[]): PlanItem[] {
  if (!reservesLanding(state)) return [...plan];
  const taken = committedBays(state);
  return plan.filter((item) => {
    if ('vehicle' in item) return true;
    const order = orderById(state, round.ctx.pendingIds[item.k] as number) as Order;
    const drone = 'route' in item ? state.drones[item.droneId] as Drone : round.free[item.drone] as Drone;
    return landingOf(state, drone, order, item, () => taken, false) !== null;
  });
}

/**
 * 方案里给空闲飞机的订单，挑中的飞机预约不到降落的站时，订单先等它：它充好电或者有了空位就能派。
 * 订单等了 LANDING_WAIT_STEPS 步还没派出去，改派给别的、够得着降落站的空闲飞机里到店最快的一架，没有就继续等。
 */
function otherDrone(state: SimState, round: Round, k: number, order: Order, takenOf: () => readonly number[]): { drone: Drone; landing: LandingPlan } | null {
  if (state.step - order.tOrder < LANDING_WAIT_STEPS) return null;
  const { free, orders, fly, ok, lead } = round;
  const speed = fleetFlightSpeed(state);
  const stops = singleStops(order);
  let best: { drone: Drone; landing: LandingPlan } | null = null;
  let bestTime = Infinity;
  for (let i = 0; i < free.length; i++) {
    const drone = free[i] as Drone;
    if (!ok[i * orders.length + k] || !(isAvailable(drone) || isAirFree(drone))) continue;
    const t = (fly[i * orders.length + k] as number) / speed + (lead === undefined ? 0 : (lead[i] as number));
    if (t >= bestTime) continue;
    const landing = landingPlan(state, drone, stops, takenOf);
    if (landing === null) continue;
    best = { drone, landing };
    bestTime = t;
  }
  return best;
}

export interface DispatchResult {
  /** 本轮派出（含插入）的订单编号，按派出顺序 */
  dispatched: number[];
  /** 本轮新记为提前派出的订单 */
  early: number[];
}

/**
 * 一轮派单。每 5 步调用一次。
 * light 为真时是轻量派单，只给不进存档、也不看「提前派出」统计的副本用（见 step.ts 的 stepLight）：
 * 不算按下单顺序的比较名单，不记「提前派出」，order.early 和 stats.early 不变，返回的 early 为空。
 * 其余步骤与不轻量时完全相同：排序、方案、哪张订单交给哪架飞机、插进哪条路线都一样。
 * planRound 和 fifoRule.rank 都不修改状态，所以跳过它们不影响状态的其他部分。
 */
export function dispatchRound(state: SimState, light = false): DispatchResult {
  const select = getSelectRule(state.rules.select);
  const result: DispatchResult = { dispatched: [], early: [] };
  if (state.pending.length === 0) return result;
  if (state.campaign !== null && dispatchable(state).length === 0) return result;
  if (state.ground === undefined && !canPool(state) && !hasAvailableDrone(state)) return result;

  const round = buildRound(state);
  const { ctx, free, orders } = round;

  // 排序：玩家点击插队的订单在最前（先点的先送），其余按「调度策略」
  const sequence = roundSequence(round, select);
  const plan = planRound(round, sequence);

  // 比较名单：用同一批飞机、同样的条件（站点分工、电量、一起送的限制）和同样的选飞机办法，
  // 把订单按下单顺序再排一遍（插队的订单仍在最前），算出这一轮会派出哪些订单。
  // 实际的排序与下单顺序相同时，直接用实际的方案。轻量派单不算
  let roster: number[] | null = null;
  if (!light) {
    const placed = manualFirst(orders, fifoRule.rank(ctx));
    const placedPlan = sameSequence(sequence, placed) ? plan : planRound(round, placed);
    roster = placedPlan.map((a) => ctx.pendingIds[a.k] as number);
  }

  // 按方案派单：交给空闲飞机，或者插进已有任务的飞机的路线
  const support = activeWeekSupport(state);
  const crew = activeDistrictActivityCrew(state);
  let taken: number[] | null = null;
  const takenOf = (): readonly number[] => (taken ??= committedBays(state));
  for (const item of plan) {
    const order = orderById(state, ctx.pendingIds[item.k] as number) as Order;
    if ('vehicle' in item) {
      assignToVehicle(state, item.vehicle, order, item.route);
      result.dispatched.push(order.id);
      continue;
    }
    let drone = 'route' in item ? state.drones[item.droneId] as Drone : free[item.drone] as Drone;
    // 前面的订单改派过的飞机，这一项不能再用它：订单留到下一轮
    if (!('route' in item) && reservesLanding(state) && !(isAvailable(drone) || isAirFree(drone))) continue;
    // 就近降落开着时，方案里的飞机要预约降落的站。预约不到，或者本轮前面的订单已经预约了同一个空位时，这一单留到下一轮，后面插进它的订单也一样
    let landing = landingOf(state, drone, order, item, takenOf);
    if (landing === null) {
      const other = 'route' in item ? null : otherDrone(state, round, item.k, order, takenOf);
      if (other === null) continue;
      ({ drone, landing } = other);
    }
    if (support?.drones.includes(drone.id)) order.weekSupport = true;
    if (crew?.drones.includes(drone.id) && order.districtActivity === crew.district) order.districtActivityCrew = true;
    if ('route' in item) insertIntoRoute(state, drone, order, item.route, landing);
    else if (isAirFree(drone)) {
      assignToAirDrone(state, drone, order, landing);
      const plan = state.campaign?.southMarketFair?.weekend;
      if (order.festivalLeg === 'back' && plan?.mode === 'festival') plan.pickups = (plan.pickups ?? 0) + 1;
    } else assignToDockedDrone(state, drone, order, landing);
    taken = null; // 派出一项之后，各站的占用和预约变了
    result.dispatched.push(order.id);
  }

  if (roster !== null) result.early = recordEarlyDispatches(state, roster, result.dispatched);
  return result;
}
