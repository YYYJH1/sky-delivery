// 飞机：状态机。每趟送完回自己的站，回到停机位之后才能再接单。买了返程接单并且开着时，回站路上的飞机也能接单。
// 就近降落开着时，派单时按电量决定要不要预约降落的站（planLanding），送完单再选站（returnStation）。
import { hasFlightRestriction, restrictionAt } from '../airspace.ts';
import { recordSortie } from '../campaign/fleet.ts';
import { assistMarketPickup } from '../campaign/south-market-fair.ts';
import {
  DAY_STEPS,
  DROP_STEPS,
  DroneState,
  EMPTY_SPEED_FACTOR,
  HOVER_COST,
  HOVER_MARGIN,
  OrderStatus,
  PICK_STEPS,
  RANGE,
  StopKind,
} from '../constants.ts';
import { airPickupOn, fleetActionSteps } from '../equipment.ts';
import { bayUnits, droneBatteryCapacity, droneCapacity, droneChargePerStep, droneReserve, droneStepDistance } from '../fleet-kinds.ts';
import { flightExitPoint, flightSegmentAllowed, insideFlightRestriction, planFlightLeg } from '../flight-path.ts';
import type { FlightPoint } from '../flight-path.ts';
import { tickVehicles } from '../ground/vehicles.ts';
import { chargeTarget, hasTransfers, returnOption, routeNeedsTransfer, transferReach } from '../transfer/plan.ts';
import { arriveAtTransfer, grantTransferSlots } from '../transfer/stations.ts';
import type { TransferStation } from '../transfer/types.ts';
import { orderById } from './orders.ts';
import { creditOrder, deliverOrder } from './settlement.ts';
import { committedBays, farthestStationDistance, hasFreeBay, nearestFreeStation, nearestRoomyStation, nearestStationDistance, releasedBay, reservesLanding, restrictedReturn } from './stations.ts';
import type { Drone, Order, RouteStop, SimConfig, SimState, Station } from '../types.ts';
import { dist } from '../world.ts';
import type { StationPlan } from '../world.ts';

/** 开局的飞机：各站的飞机停在自己的站上，满电（基础电池乘城市续航系数）。编号按站的顺序排。 */
export function createDrones(plans: readonly StationPlan[], config?: Pick<SimConfig, 'rangeFactor'>): Drone[] {
  const drones: Drone[] = [];
  const battery = RANGE * (config?.rangeFactor ?? 1);
  plans.forEach((plan, station) => {
    for (let i = 0; i < plan.drones; i++) {
      drones.push({
        id: drones.length,
        x: plan.x,
        y: plan.y,
        battery,
        home: station,
        state: DroneState.Dock,
        station,
        route: [],
        onboard: [],
        load: 0,
        tx: 0,
        ty: 0,
        tEnd: 0,
        returning: false,
        target: -1,
        queuedAt: 0,
        stranded: false,
        departed: -1,
        removed: false,
        reserve: undefined,
        transfer: undefined,
        farTrip: undefined,
      });
    }
  });
  return drones;
}

/** 可以接新单的飞机：停在停机位上，手上没有任务。在空中、盘旋等降落的都不能接，已退回的也不能接。 */
export function isAvailable(d: Drone): boolean {
  return !d.removed && d.state === DroneState.Dock && d.route.length === 0;
}

function orderOf(state: SimState, id: number): Order {
  return orderById(state, id) as Order;
}

// ---- 降落站的预约 ----
// 就近降落开着时，送完单的飞机选「最近的、有空位的站」，这座站可能离它很远。电量够飞到每一座站的飞机，选到哪座都飞得到，
// 不用预约：飞机占的停机位总数不超过停机位总数，在外面的飞机放出来的位置总够每一架飞回来（货运无人机占两个，零散的空位不一定放得下它，
// 所以货运无人机总要预约）。电量不够飞到每一座站的飞机，派单时就要在够得着的站里占空位（reserve），手上有任务期间这个位置不让别的飞机选；
// 送完单选站时放掉，预约过的站和别的空位一起参加选择。

/** 一趟路线的终点：最后一个点的位置，以及从飞机现在的位置按顺序飞完每个点的距离。路线是空的时，终点就是飞机现在的位置。 */
function routeEnd(state: SimState, d: Drone, route: readonly RouteStop[]): { x: number; y: number; distance: number } {
  let x = d.x;
  let y = d.y;
  let distance = 0;
  for (const stop of route) {
    const order = orderOf(state, stop.order);
    const place = stop.kind === StopKind.Pickup ? state.world.merchants[order.merchant] : state.world.buildings[order.building];
    if (!place) throw new Error('order refers to a missing merchant or building');
    distance += dist(x, y, place.x, place.y);
    x = place.x;
    y = place.y;
  }
  return { x, y, distance };
}

/** 一趟路线的降落安排：reserve 是要预约的站，null 是不用预约。 */
export interface LandingPlan {
  reserve: number | null;
}

/**
 * 就近降落开着时，一架飞机按 route 飞完这一趟的降落安排。电量检查与派单一致：路线、悬停余量、保留电量之后剩下的电量，要飞得到降落的站。
 * - 占一个停机位的飞机，剩下的电量够飞到每一座站：不用预约（reserve 为 null）。飞机占的停机位总数不超过停机位总数，每一座站的空位都是一个一个的，总有一座放得下它。
 * - 否则预约离终点最近的、对它有空位的站（它自己占着的停机位和预约不算占用），飞得到才行。exclude 是不考虑的站（-1 为没有）。
 *   货运无人机占两个停机位，各站零散的空位拼不成一个站里放得下它的位置，所以电量再多也要预约。
 * - 没有这样的站：返回 null，这一趟不能派。
 * 占一个停机位的飞机，所有的站都没有空位时（飞机总数不超过停机位总数的局面里不会出现）只要飞得到最近的站，就不预约。
 * 有充电站时，满电也直接回不了站的路线（远途，见 transfer/plan.ts 的 routeNeedsTransfer）够不着任何一座有空位的站、
 * 但剩下的电飞得到补完电能飞到每一座站的最近的充电站，也能派，不预约：送完单选好站，先到充电站充电再回那座站
 * （transferReturn），选中的站在选的时候已经占了位置。别的路线不借充电站，够不着就派不了。
 * takenOf 取每座站占着或预约了的停机位数（committedBays），只在要找空位时才取，一轮派单里可以共用一份。
 */
export function planLanding(state: SimState, d: Drone, route: readonly RouteStop[], exclude = -1, takenOf?: () => readonly number[]): LandingPlan | null {
  const end = routeEnd(state, d, route);
  const spare = d.battery - end.distance - HOVER_MARGIN - droneReserve(state, d);
  const single = bayUnits(d) === 1;
  if (single && farthestStationDistance(state, end.x, end.y) <= spare) return { reserve: null };
  const room = nearestRoomyStation(state, d, end.x, end.y, takenOf === undefined ? committedBays(state) : takenOf(), exclude);
  let plan: LandingPlan | null;
  if (room === null) plan = single && exclude < 0 && nearestStationDistance(state, end.x, end.y) <= spare ? { reserve: null } : null;
  else plan = room.distance <= spare ? { reserve: room.station } : null;
  if (plan === null && hasTransfers(state) && (d.farTrip === true || routeNeedsTransfer(state, d, route)) && transferReach(state, d, end.x, end.y) <= spare) {
    return { reserve: null };
  }
  return plan;
}

/**
 * 这一趟路线派给这架飞机的降落安排，派单前问：不是就近降落时不用预约，就近降落开着时按 planLanding 算，null 是这一趟不能派。
 * 派出时把返回的安排交给 assignToDockedDrone 等，它们不用再算一遍。
 */
export function landingPlan(state: SimState, d: Drone, route: readonly RouteStop[], takenOf?: () => readonly number[]): LandingPlan | null {
  return reservesLanding(state) ? planLanding(state, d, route, -1, takenOf) : { reserve: null };
}

/**
 * 飞机的路线定下来（或改了）之后，按这条路线预约降落的站，不用预约时放掉原来的预约。
 * 派单的一方已经算过的安排由 landing 传进来，没有传就按现在的路线算。
 */
function holdLanding(state: SimState, d: Drone, landing?: LandingPlan | null): void {
  if (!reservesLanding(state)) {
    d.reserve = undefined;
    return;
  }
  const plan = landing === undefined ? planLanding(state, d, d.route) : landing;
  if (plan === null) return; // 派单前已经问过 landingPlan，走到这里说明直接调用的一方没有问，保持原来的预约
  if (plan.reserve !== null) d.reserve = plan.reserve;
  else if (!releasedBay(d)) d.reserve = undefined;
}

/**
 * 就近降落刚开启（买下，或者关掉之后再开）：手上已经有任务的飞机是按回原站派的，没有预约。
 * 按它们现在的路线补上预约，补不上的照旧，送完单再选站。
 */
export function reserveInFlightLandings(state: SimState): void {
  for (const d of state.drones) {
    if (!d.removed && !d.returning && d.route.length > 0 && d.reserve === undefined) holdLanding(state, d);
  }
}

/** 把一张待派订单交给一架停在停机位上的飞机：它进入起降口队列等起飞。 */
export function assignToDockedDrone(state: SimState, d: Drone, order: Order, landing?: LandingPlan | null): void {
  if (!isAvailable(d)) throw new Error('orders can only be assigned to a drone docked on a bay');
  const station = state.stations[d.station] as Station;
  order.units = Math.min(order.portion, droneCapacity(state, d));
  order.status = OrderStatus.Assigned;
  order.tAssign = state.step;
  order.drone = d.id;
  order.departed = d.station;
  state.pending.splice(state.pending.indexOf(order.id), 1);
  d.route = [
    { kind: StopKind.Pickup, order: order.id },
    { kind: StopKind.Drop, order: order.id },
  ];
  d.departed = d.station;
  d.state = DroneState.TakeoffQueue;
  d.queuedAt = state.step;
  station.queue.push(d.id);
  markFarTrip(state, d);
  holdLanding(state, d, landing);
}

/**
 * 返程接单里可以接新单的飞机：手上没有任务，正在飞回站，或者已经到了站点上空等降落。
 * 开始降落（Land）之后已经占了停机位，不能再接。还没补完电的飞机（正在飞往充电站、在充电站排队或充电）也不能接，补完电在回站路上时才可以。
 */
export function isAirFree(d: Drone): boolean {
  return !d.removed && d.returning && d.route.length === 0 && d.transfer === undefined && (d.state === DroneState.Fly || d.state === DroneState.LandQueue);
}

/**
 * 路线定下来（或改了）之后，路线上有满电也直接回不了站的订单，这一趟就记为远途（farTrip），送完单可以借充电站充电。
 * 手上有任务期间一直保留，不会因为后来飞过了那张订单而放掉：剩下的电量就是照着它派的。送完单（finishMission）或这一趟作废时清掉。
 */
function markFarTrip(state: SimState, d: Drone): void {
  if (d.farTrip !== true && hasTransfers(state) && routeNeedsTransfer(state, d, d.route)) d.farTrip = true;
}

/**
 * 返程接单：把一张待派订单交给一架回站路上、手上没有任务的飞机，它不降落，直接转向取餐点。
 * 回站时的预约取消，之后和每架在送单的飞机一样，送完最后一单再选站。在上空等降落的飞机先离开起降口的队列。
 * 这一趟从它原来要回的站算起：协同策略和订单上记的出发站都是这一座。没有起飞，所以订单没有起降排队。
 */
export function assignToAirDrone(state: SimState, d: Drone, order: Order, landing?: LandingPlan | null): void {
  if (!isAirFree(d)) throw new Error('orders can only be assigned in the air to a drone that is flying back to its station');
  const from = d.target;
  if (d.state === DroneState.LandQueue) {
    const queue = (state.stations[d.station] as Station).queue;
    const at = queue.indexOf(d.id);
    if (at >= 0) queue.splice(at, 1);
    d.station = -1;
  }
  order.units = Math.min(order.portion, droneCapacity(state, d));
  order.status = OrderStatus.Assigned;
  order.tAssign = state.step;
  order.drone = d.id;
  order.departed = from;
  state.pending.splice(state.pending.indexOf(order.id), 1);
  d.route = [
    { kind: StopKind.Pickup, order: order.id },
    { kind: StopKind.Drop, order: order.id },
  ];
  d.departed = from;
  d.returning = false;
  d.target = -1;
  recordSortie(state, from); // 这一趟没有从站点起飞，也算这座站派出的一趟
  markFarTrip(state, d);
  holdLanding(state, d, landing);
  startLeg(state, d, state.step);
}

/**
 * 把一张待派订单插进一架已有任务的飞机的路线。新路线 route 由派单算好，沿用原有的路线点，只加入这张订单的取点和送点。
 * 飞机正在飞往路线上的第一个点时，立刻朝新的第一个点转向。
 */
export function insertIntoRoute(state: SimState, d: Drone, order: Order, route: RouteStop[], landing?: LandingPlan | null): void {
  if (d.route.length === 0) throw new Error('orders can only be inserted into the route of a drone that has a task');
  order.units = Math.min(order.portion, droneCapacity(state, d));
  order.status = OrderStatus.Assigned;
  order.tAssign = state.step;
  order.drone = d.id;
  order.departed = d.departed;
  state.pending.splice(state.pending.indexOf(order.id), 1);
  d.route = route;
  markFarTrip(state, d);
  holdLanding(state, d, landing);
  if (d.state === DroneState.Fly) startLeg(state, d, state.step);
}

// ---- 状态机 ----

/**
 * 一座站的空位被送单途中的飞机预约占满了：预约的飞机能改预约别的站（放掉预约也行，只要电量够飞到每一座站），就把空位让出来。
 * 这样预约不会让回站的飞机多绕路：只有预约的飞机没有别的去处时，空位才不让。返回有没有让出。
 */
function yieldBay(state: SimState, station: number, taken: readonly number[]): boolean {
  for (const a of state.drones) {
    if (a.removed || a.returning || a.reserve !== station) continue;
    const plan = planLanding(state, a, a.route, station, () => taken);
    // 预约的飞机还停在停机位上时，要改预约别的站才算让出：放掉预约的话，它占着的停机位要算回来
    if (plan === null || (plan.reserve === null && a.station >= 0)) continue;
    if (plan.reserve === null) a.reserve = undefined;
    else a.reserve = plan.reserve;
    return true;
  }
  return false;
}

/** 让出的预约不止一架时用：一座站的空位要让出 units 个停机位才够，一架一架让，让出之后各站占用有变，每次重新算。够了返回真。 */
function yieldBays(state: SimState, station: number, units: number, taken: readonly number[]): boolean {
  let now = taken;
  const room = (s: Station): number => s.bays - (now[s.id] as number);
  const target = state.stations[station] as Station;
  while (room(target) < units) {
    if (!yieldBay(state, station, now)) return false;
    now = committedBays(state);
  }
  return true;
}

/**
 * 就近降落：离飞机最近的、有空位的站，距离相同取编号小的。最近的站空位被预约占满了，预约的飞机有别的去处时，空位让给这架飞机。
 * 都满了回归属站（飞机总数不超过停机位总数时不会出现）。
 */
function landingStation(state: SimState, d: Drone): number {
  const taken = committedBays(state);
  const units = bayUnits(d);
  const live = state.stations.filter((s) => !s.removed).map((s) => ({ s, away: dist(d.x, d.y, s.x, s.y) }));
  live.sort((p, q) => p.away - q.away || p.s.id - q.s.id);
  for (const { s } of live) {
    if ((taken[s.id] as number) + units <= s.bays) return s.id;
    // 货运无人机占的停机位不止一个，让出一架飞机的预约不一定够：让出之后再核对
    if (units === 1 && yieldBay(state, s.id, taken)) return s.id;
    if (units > 1 && yieldBays(state, s.id, units, taken)) return s.id;
  }
  return d.home;
}

/**
 * 飞回哪座站。默认回自己的站，买了就近降落并且开着时去最近的、停机位没满的站。
 * 派单时预约过站的飞机先放掉预约，预约过的站和别的空位一起参加选择：电量够不到每一座站的飞机预约的站飞得到，
 * 选中的站不会比它更远；电量够飞到每一座站的飞机，选到哪座都飞得到。
 * 关掉就近降落之后，已经预约了站的飞机照预约降落，没有预约的飞机归属站没有空位（占用数加预约数不小于停机位数）时也改去最近的有空位的站，
 * 都满了才回归属站：就近降落开着时飞机落在哪座站，归属站就改成哪座，一座站归属的飞机可以多于它的停机位。关掉之后这些飞机回来，
 * 归属站的停机位已经被别的飞机占着，在上空盘旋要耗电，电量会耗尽。
 * 从没买过就近降落的局面里，每座站归属的飞机不多于停机位，飞机在外面时它占的不算，归属站总有空位，所以这个分支不会触发。
 */
function returnStation(state: SimState, d: Drone): number {
  const kept = d.reserve;
  d.reserve = undefined;
  const chosen = baseStation(state, d, kept);
  return airPickupOn(state) ? reachableStation(state, d, chosen) : chosen;
}

/** 想回哪座站：就近降落时是最近的有空位的站，回原站时是预约过的站，没有预约就是归属站（没有空位改去最近的有空位的站）。不管电量够不够飞到。kept 是放掉之前的预约。 */
function baseStation(state: SimState, d: Drone, kept: number | undefined): number {
  return state.returnRule === 'nearest' ? landingStation(state, d)
    : kept !== undefined ? kept
    : hasFreeBay(state, state.stations[d.home] as Station, bayUnits(d)) ? d.home : nearestFreeStation(state, d);
}

/**
 * 电量不够直接飞回想回的站（要留出保留的电量）时，先经哪座充电站充电再回站，返回充电站的编号和要回的站。直接飞得回去，
 * 或者没有一座充电站飞得到，返回 null，照原来的做法回站，预约也照原来的留着。想回的站和选充电站的办法，与派单前的电量检查是同一套（transfer/plan.ts），
 * 只是飞到充电站不再要求留着保留的电量：路上等出餐多悬停了一会儿，剩下的电比派单时算的少一点，也要去充电站，不能直接飞回站把电飞光。
 * 有限飞区时按绕飞的路程算，想回的站不看电量够不够飞到（restrictedReturn 的第六个参数）。
 * 选想回的站要先放掉预约（returnStation 也是这样），去充电站时不再恢复：回站的预约由 returning 和 target 记。
 */
function transferReturn(state: SimState, d: Drone, now: number): { station: number; transfer: number } | null {
  const kept = d.reserve;
  d.reserve = undefined;
  const station = hasFlightRestriction(state) ? restrictedReturn(state, d, d, now, true, false)?.station : state.stations[baseStation(state, d, kept)];
  const option = station === undefined ? null : returnOption(state, d, d, station, d.battery, now, 0);
  if (station === undefined || option === null || option.transfer < 0) {
    d.reserve = kept;
    return null;
  }
  return { station: station.id, transfer: option.transfer };
}

/**
 * 返程接单开着时，飞机接了好几单才回站，电量比每趟都从站里出发的飞机少。选中的站飞不到时，改去飞得到的最近的站，
 * 那里的停机位满了就在上空等降落。派单前的电量检查留了回到最近的站的余量，飞得到最近的站，所以不会在路上耗尽电量。
 * 就近降落开着时，派单已经按电量预约了够得着的站，选中的站飞得到，这里只在飞机没有预约的局面里用到（读进来的存档里没有预约，或者就近降落刚打开时已经电量不够的飞机）。选中的站飞得到时不改。
 */
function reachableStation(state: SimState, d: Drone, chosen: number): number {
  const at = state.stations[chosen] as Station;
  if (dist(d.x, d.y, at.x, at.y) < d.battery) return chosen;
  let best = chosen;
  let bestDist = Infinity;
  for (const s of state.stations) {
    if (s.removed) continue;
    const away = dist(d.x, d.y, s.x, s.y);
    if (away < d.battery && away < bestDist) {
      best = s.id;
      bestDist = away;
    }
  }
  return best;
}

function hover(d: Drone): void {
  const b = d.battery - HOVER_COST;
  d.battery = b > 0 ? b : 0;
}

/** 这一步飞过的距离计入当天的飞行距离，载货飞行的另记一份。 */
function recordFlight(state: SimState, moved: number, loaded: boolean): void {
  const { flightTotal, flightLoaded } = state.stats;
  const day = Math.floor(state.step / DAY_STEPS);
  while (flightTotal.length <= day) {
    flightTotal.push(0);
    flightLoaded.push(0);
  }
  flightTotal[day] = (flightTotal[day] as number) + moved;
  if (loaded) flightLoaded[day] = (flightLoaded[day] as number) + moved;
}

export function finalFlightTarget(state: SimState, d: Drone): FlightPoint | undefined {
  const stop = d.route[0];
  if (stop === undefined) {
    if (!d.returning) return undefined;
    return d.transfer === undefined ? state.stations[d.target] : state.transfer?.stations[d.transfer];
  }
  const order = orderOf(state, stop.order);
  return stop.kind === StopKind.Pickup ? state.world.merchants[order.merchant] : state.world.buildings[order.building];
}

function aimFlight(state: SimState, d: Drone, target: FlightPoint, now: number): void {
  const next = planFlightLeg(state, d, target, now, droneStepDistance(state, d))?.points[0] ?? d;
  d.tx = next.x;
  d.ty = next.y;
}

/** 朝目标飞一步。电量耗尽后速度降到两成，并记一次耗尽。 */
function move(state: SimState, d: Drone): void {
  const distance = droneStepDistance(state, d);
  const reach = d.battery > 0 ? distance : distance * EMPTY_SPEED_FACTOR;
  const now = state.step;
  const restriction = restrictionAt(state, now);
  const target = restriction === undefined ? undefined : finalFlightTarget(state, d);
  if (restriction !== undefined && target !== undefined) {
    const active = now >= restriction.start && now < restriction.end;
    if (active && insideFlightRestriction(restriction, d)) {
      const exit = flightExitPoint(restriction, d);
      d.tx = exit.x;
      d.ty = exit.y;
    } else if (d.x === d.tx && d.y === d.ty && (d.x !== target.x || d.y !== target.y)) {
      aimFlight(state, d, target, now);
    } else if (now >= restriction.start - 1 && now < restriction.end) {
      const length = dist(d.x, d.y, d.tx, d.ty);
      const portion = length === 0 ? 1 : Math.min(1, reach / length);
      const next = { x: d.x + (d.tx - d.x) * portion, y: d.y + (d.ty - d.y) * portion };
      if (!flightSegmentAllowed(restriction, d, next, now, Math.min(1, length / reach))) aimFlight(state, d, target, now);
    }
    if (d.x === d.tx && d.y === d.ty && (d.x !== target.x || d.y !== target.y)) {
      hover(d);
      return;
    }
  }
  const dx = d.tx - d.x;
  const dy = d.ty - d.y;
  const remaining = Math.sqrt(dx * dx + dy * dy);
  let moved: number;
  let arrived: boolean;
  if (remaining <= reach) {
    moved = remaining;
    d.x = d.tx;
    d.y = d.ty;
    arrived = true;
  } else {
    const f = reach / remaining;
    d.x += dx * f;
    d.y += dy * f;
    moved = reach;
    arrived = false;
  }
  let b = d.battery - moved;
  if (b <= 0) {
    b = 0;
    if (!d.stranded) {
      d.stranded = true;
      state.stats.stranded += 1;
    }
  }
  d.battery = b;
  recordFlight(state, moved, d.load > 0);
  if (arrived) {
    const time = state.step + 1;
    if (target !== undefined && (d.x !== target.x || d.y !== target.y)) aimFlight(state, d, target, time);
    else onArrive(state, d, time);
  }
}

/** 到达当前目标。t 是到达的时刻（本步结束时即下一步）。 */
function onArrive(state: SimState, d: Drone, t: number): void {
  const stop = d.route[0];
  if (stop) {
    const order = orderOf(state, stop.order);
    if (stop.kind === StopKind.Pickup) {
      order.tArrive = t;
      if (order.southMarketFair) assistMarketPickup(state, order, t);
      if (t >= order.prepDone) beginPick(state, d, order, t);
      else d.state = DroneState.Prep;
    } else {
      d.state = DroneState.Drop;
      d.tEnd = t + fleetActionSteps(state, DROP_STEPS);
    }
  } else if (d.returning && d.transfer !== undefined) {
    // 飞到了充电站：占一个充电位充电，充电位满了就在旁边落地排队
    arriveAtTransfer(state, d, t);
  } else if (d.returning) {
    // 回到站点上空，进入起降口队列盘旋等待
    d.state = DroneState.LandQueue;
    d.station = d.target;
    d.queuedAt = t;
    (state.stations[d.target] as Station).queue.push(d.id);
  } else {
    throw new Error(`drone ${d.id} arrived without a target`);
  }
}

function beginPick(state: SimState, d: Drone, order: Order, t: number): void {
  d.state = DroneState.Pick;
  d.tEnd = t + fleetActionSteps(state, PICK_STEPS);
  order.tPick = t;
  order.status = OrderStatus.Picked;
}

/** 朝路线上的下一个点飞。距离为零则当场到达。 */
function startLeg(state: SimState, d: Drone, now: number): void {
  const stop = d.route[0] as RouteStop;
  const order = orderOf(state, stop.order);
  const target =
    stop.kind === StopKind.Pickup ? state.world.merchants[order.merchant] : state.world.buildings[order.building];
  if (!target) throw new Error('order refers to a missing merchant or building');
  if (!hasFlightRestriction(state)) {
    d.tx = target.x;
    d.ty = target.y;
  } else aimFlight(state, d, target, now);
  d.state = DroneState.Fly;
  if (d.x === target.x && d.y === target.y) onArrive(state, d, now);
}

/**
 * 手上的任务做完：回站，途中不接单。
 * 有限飞区时按绕飞的路径选站（restrictedReturn）：先放掉派单时预约的站，预约过的站和别的空位一起参加选择，预约的站仍然够得着。
 * 远途（farTrip：路线上有满电也直接回不了站的订单），电量不够直接飞回想回的站、但是先到某座充电站充电再回站够电时，
 * 先飞充电站，充电，再回站（transferReturn）：飞往充电站的途中，回站的预约照旧占着，补完电之后继续算回站路上的飞机。
 * 别的趟直接回站，派单时留够了回站的电。远途的标记在这里清掉。
 */
function finishMission(state: SimState, d: Drone, now: number): void {
  const restricted = hasFlightRestriction(state);
  if (restricted) d.reserve = undefined;
  const far = d.farTrip === true;
  d.farTrip = undefined;
  const via = far && hasTransfers(state) ? transferReturn(state, d, now) : null;
  if (via !== null) {
    const t = (state.transfer?.stations as TransferStation[])[via.transfer] as TransferStation;
    d.target = via.station;
    d.transfer = t.id;
    d.returning = true;
    if (!restricted) {
      d.tx = t.x;
      d.ty = t.y;
    } else aimFlight(state, d, t, now);
    d.state = DroneState.Fly;
    if (d.x === t.x && d.y === t.y) onArrive(state, d, now);
    return;
  }
  const path = restricted ? restrictedReturn(state, d, d, now, true) : null;
  const target = path?.station.id ?? returnStation(state, d);
  const s = state.stations[target] as Station;
  d.target = target;
  d.returning = true;
  if (!hasFlightRestriction(state)) {
    d.tx = s.x;
    d.ty = s.y;
  } else aimFlight(state, d, s, now);
  d.state = DroneState.Fly;
  if (d.x === s.x && d.y === s.y) onArrive(state, d, now);
}

function afterTakeoff(state: SimState, d: Drone, now: number): void {
  (state.stations[d.station] as Station).occupied -= bayUnits(d);
  d.station = -1;
  if (d.route.length > 0) startLeg(state, d, now);
  else finishMission(state, d, now);
}

function afterPick(state: SimState, d: Drone, now: number): void {
  const stop = d.route.shift() as RouteStop;
  const order = orderOf(state, stop.order);
  d.onboard.push(order.id);
  d.load += order.units;
  if (d.onboard.length >= 2) {
    for (const id of d.onboard) orderOf(state, id).shared = true; // 机上同时有两张订单：同乘
  }
  startLeg(state, d, now);
}

function afterDrop(state: SimState, d: Drone, now: number): void {
  const stop = d.route.shift() as RouteStop;
  const order = orderOf(state, stop.order);
  d.onboard.splice(d.onboard.indexOf(order.id), 1);
  d.load -= order.units;
  deliverOrder(order, now);
  creditOrder(state, order);
  if (d.route.length > 0) startLeg(state, d, now);
  else finishMission(state, d, now);
}

function afterLand(d: Drone): void {
  d.state = DroneState.Dock;
  d.stranded = false;
  d.departed = -1;
  // 落在哪座站，归属站就改成哪座，价格和停机位按新的归属站算。落在归属站时没有变化。
  // 开着就近降落时飞机落在别的站，关掉之后还在飞往别的站的、以及归属站没有空位改落别的站的飞机也一样，否则它停在这座站里，却算在原来的站名下
  d.home = d.station;
}

/** 补完电，离开充电站，飞回 d.target 号站。路上和别的回站的飞机一样，买了返程接单并且开着时可以接单。 */
function leaveTransfer(state: SimState, d: Drone, now: number): void {
  const s = state.stations[d.target] as Station;
  d.transfer = undefined;
  if (!hasFlightRestriction(state)) {
    d.tx = s.x;
    d.ty = s.y;
  } else aimFlight(state, d, s, now);
  d.state = DroneState.Fly;
  if (d.x === s.x && d.y === s.y) onArrive(state, d, now);
}

/** 一架飞机推进一步。动作做完后立刻进入下一个状态，同一步内可以连续转换。 */
function tickDrone(state: SimState, d: Drone): void {
  const now = state.step;
  for (;;) {
    switch (d.state) {
      case DroneState.Fly:
        move(state, d);
        return;
      case DroneState.Dock:
      case DroneState.TakeoffQueue: {
        // 停在机位上充电，包括等起飞的时候。换大电池不影响机位的充电功率。
        const capacity = droneBatteryCapacity(state, d);
        if (d.battery < capacity) {
          const b = d.battery + droneChargePerStep(state, d);
          d.battery = b > capacity ? capacity : b;
        }
        return;
      }
      case DroneState.Prep: {
        const order = orderOf(state, (d.route[0] as RouteStop).order);
        if (now >= order.prepDone) {
          beginPick(state, d, order, now);
          continue;
        }
        hover(d);
        return;
      }
      case DroneState.Pick:
        if (now >= d.tEnd) {
          afterPick(state, d, now);
          continue;
        }
        return;
      case DroneState.Drop:
        if (now >= d.tEnd) {
          afterDrop(state, d, now);
          continue;
        }
        return;
      case DroneState.Takeoff:
        if (now >= d.tEnd) {
          afterTakeoff(state, d, now);
          continue;
        }
        return;
      case DroneState.Land:
        if (now >= d.tEnd) {
          afterLand(d);
          continue;
        }
        return;
      case DroneState.LandQueue:
        hover(d);
        return;
      case DroneState.TransferQueue:
        return; // 在充电站旁边落地等充电位，不耗电。充电位空出来时由 grantTransferSlots 放行
      case DroneState.Charge: {
        // 补到够飞回站并留出保留的电量和悬停余量为止（不超过满电），充电的速度与停机位上相同。补够了当场起飞，同一步内接着飞
        const target = chargeTarget(state, d);
        if (d.battery < target) {
          const b = d.battery + droneChargePerStep(state, d);
          d.battery = b > target ? target : b;
        }
        if (d.battery < target) return;
        leaveTransfer(state, d, now);
        continue;
      }
      default:
        throw new Error(`unknown drone state ${d.state}`);
    }
  }
}

/** 借来的无人机收回：停机位腾出来，记为已退回。 */
export function removeLoaned(state: SimState, d: Drone): void {
  (state.stations[d.station] as Station).occupied -= bayUnits(d);
  d.removed = true;
  d.station = -1;
}

/**
 * 飞机阶段：按编号逐架推进，已退回的飞机不动。有充电站时，先把空出来的充电位放给排队的飞机。有地面配送车时，车在飞机之后按编号推进。
 * 到了收回时候的借用无人机，手上的单送完、落地之后当场收走。
 */
export function tickDrones(state: SimState): void {
  if (state.transfer !== undefined) grantTransferSlots(state);
  for (const d of state.drones) {
    if (d.removed) continue;
    tickDrone(state, d);
    if (d.loan === 'retiring' && d.state === DroneState.Dock && d.route.length === 0) removeLoaned(state, d);
  }
  if (state.ground !== undefined) tickVehicles(state);
}

/**
 * 订单在取走之前被取消：把它的取点和送点从路线上拿掉。
 * 没有别的任务时，排队等起飞的回到停机位，正在飞的转为回站。
 * 排队等起飞的飞机已经预约了别的站时，它占着的停机位已经让出去了，所以照常排队起飞，空着起飞之后按选站的办法落地。
 */
export function dropFromRoute(state: SimState, d: Drone, orderId: number, now: number): void {
  const first = d.route[0];
  d.route = d.route.filter((stop) => stop.order !== orderId);
  if (d.route.length === 0) {
    d.farTrip = undefined;
    if (d.state === DroneState.TakeoffQueue && !releasedBay(d)) {
      const queue = (state.stations[d.station] as Station).queue;
      queue.splice(queue.indexOf(d.id), 1);
      d.state = DroneState.Dock;
      d.departed = -1;
      d.reserve = undefined;
    } else if (d.state === DroneState.Fly || d.state === DroneState.Prep) {
      finishMission(state, d, now);
    }
  } else if (d.route[0] !== first && (d.state === DroneState.Fly || d.state === DroneState.Prep)) {
    startLeg(state, d, now);
  }
}
