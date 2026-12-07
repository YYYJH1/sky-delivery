// 合单策略的插入：把一张订单插进另一架已有任务的飞机的路线。
// 做法（每趟送完都回站）：
// - 在每架飞机的路线里试所有的插入位置，取餐点和送达点各插一处，路线开头已经锁定的点不动。
// - 只接受同乘的插入：新订单在机上的这一段里，机上同时有别的订单。
// - 路线上已经没有取餐点的飞机不再接受插入。
// - 载量、已有订单的推迟、电量三项检查都要通过，站点分工按这一趟的出发站判断。
// - 在所有可行的插入里选路线完成时间增加最少的，增加量相同时取先试到的。
// 全部在试算上计算。试算记着各架飞机在本轮方案里的路线，路线改变时换成新数组，状态里的路线不会被改动。
//
// 实现：一个插入位置的做法是生成新路线，沿整条路线预测一遍，同时检查三项条件。逐个位置这样做是派单里最重的计算，
// 而且绝大多数位置都不可行（载量超的占六成，已有订单推迟过多的占两成多，真正可行的不到千分之二）。
// 这里的算法与逐个位置生成路线、沿路线预测的做法给出完全相同的结果，选中哪架飞机的哪个位置、预计送达时刻、增加量都逐位相同
// （tests/dispatch-insertion.test.ts 里有逐个位置的参照实现，沿真实的运行逐轮对照），只是不再重复算相同的部分，也不再为淘汰的位置建数组：
// - 与新订单无关的部分只算一次。飞机在每个点之前的位置、时刻、已飞距离、机上份量，各点的位置和份量，已有送达点的预计时刻，
//   都存在 analyzeRoute 算好的表里，路线改变时和试算一起清掉。
// - 新路线里取点之前的部分与原路线完全相同，直接取表。取点之后按原来的先后逐点累加，每一步的加法、除法和比较与沿新路线预测时逐位相同，
//   所以每一个浮点数的运算次序和结果都与逐个位置沿路线预测时一样。
// - 取点的位置固定时，送点的位置从前往后试。取点和送点之间的某个点让载量超了或让已有订单推迟过多，更靠后的送点位置会包含同一个点，也不可行，不用再试。
// - 同乘只与取点之前机上有几张订单、取点之后有没有别的取餐点有关（见 ridesWithOthers），不用生成路线就能判断。
// - 只为最后选中的位置生成路线数组。
// 有限飞区时（hasFlightRestriction）每一段飞行取整步、等出餐要悬停耗电、回站要选站，预测的运算与上面不同，由 restrictedInsertion 做（见 scanRestrictedDraft），
// 做法同样是共用取点之前的部分、不可行就不再往下试，运算用的是 restricted-route.ts 里预测用的同一份，所以与逐个位置整条重算的结果逐位相同。
import { hasFlightRestriction } from '../airspace.ts';
import { DROP_STEPS, DroneState, HOVER_MARGIN, PICK_STEPS, StopKind, TAKEOFF_STEPS } from '../constants.ts';
import { fleetActionSteps } from '../equipment.ts';
import { droneCapacity, droneReserve, droneStepDistance } from '../fleet-kinds.ts';
import { isAirFree } from '../systems/drones.ts';
import { orderById } from '../systems/orders.ts';
import { backDistance } from '../systems/stations.ts';
import { backReach, hasTransfers, returnOption, routeNeedsTransfer, tripNeedsTransfer } from '../transfer/plan.ts';
import type { FlightPoint } from '../flight-path.ts';
import type { Drone, Order, RouteStop, SimState } from '../types.ts';
import { dist } from '../world.ts';
import { TAIL_DONE, TAIL_GENERIC, contextFor, predictRestrictedRoute, returnLeg, stopsForOrder, timedTable, visitStop, walkRemaining } from './restricted-route.ts';
import type { LegOut, TimedContext, TimedTable, Walker } from './restricted-route.ts';
import type { PoolRule, ZoneRule } from './types.ts';

// ---- 一条路线的表 ----
// 表是一个数的数组，分成若干段，每段 L + 1 项（L 是路线上的点数）。用普通数组而不是 Float64Array，因为表很小，Float64Array 的分配要在堆外开一块内存，一张表的分配时间是普通数组的十几倍。段的编号如下：
// 前六段的第 k 项是第 k 个点之前的量（k 从 0 到 L），最后一项（k 等于 L）是整条路线走完之后的量。
const X = 0; // 飞机的位置 x
const Y = 1; // 飞机的位置 y
const TIME = 2; // 时刻
const TRAVEL = 3; // 已飞的距离，锁定的点不计
const LOAD = 4; // 机上份量
const ABOARD = 5; // 机上订单数
// 后面各段只有前 L 项，第 k 项属于第 k 个点
const PX = 6; // 这个点的位置：取餐点是店，送达点是楼
const PY = 7;
const PICK = 8; // 取餐点为 1，送达点为 0
const UNITS = 9; // 这个点的订单的机上份量
const PREP = 10; // 这个点的订单出餐完成的步
const DONE = 11; // 送达点在原路线上的预计送达时刻
const LEG = 12; // 从上一个点飞到这个点的距离，第 locked 个点之后（不含）才有：它们的上一个点也是实际飞到过的
const NEXT_PICK = 13; // 第 k 个点及以后第一个取餐点的编号，没有时是 L（k 等于 L 时也是 L）
const SEGMENTS = 14;

/** 一条路线的预测，以及插入的计算用得到的、与新订单无关的量。时刻都用步，不要求是整数。 */
interface RouteTable {
  /** 路线完成的时刻 */
  finish: number;
  /** 路线上的点数 L */
  length: number;
  /** 路线开头已经锁定的点数 */
  locked: number;
  /** 沿原路线走，机上份量超过载量的第一个取餐点的编号，没有时等于 L。取点放在它之后的位置都不可行 */
  overloadAt: number;
  /** 路线上最后一个送达点的编号，没有时为 -1 */
  lastDrop: number;
  /** 从最后一个送达点直接回站的距离，用到时才算，没算时为 NaN */
  back: number;
  /** 从最后一个送达点回站的距离，有中转站时取直接回站和补完电能飞到站的最近的中转站里较近的，用到时才算，没算时为 NaN。只有路线可以借中转站时才用（far） */
  backVia: number;
  /** 原路线可以借中转站：飞机这一趟已经是远途，或者路线上有满电也直接回不了站的订单。没有中转站时为假 */
  far: boolean;
  tab: number[];
}

/** 一架飞机在本轮派单试算里的样子：路线可能已经被本轮前面派出的订单改过。路线数组只替换，不修改。 */
export interface DraftDrone {
  drone: Drone;
  route: readonly RouteStop[];
  /** 协同策略按这一趟的出发站判断，经营周的支援班次使用飞机编号。 */
  from: { id: number; station: number };
  /** 当前试算路线的表，路线改变时清掉 */
  forecast: RouteTable | null;
  /** 有限飞区时当前试算路线的预测表。没算过为 undefined，路线走不通为 null，路线改变时清掉 */
  timed: TimedTable | null | undefined;
}

/**
 * 给每架飞机做一份试算。飞机停在停机位上时，出发站就是它所在的站。
 * 回站路上接单的飞机（空中接单）这一趟从它预约的站算起。
 */
export function makeDrafts(state: SimState): DraftDrone[] {
  return state.drones.map((d) => ({
    drone: d,
    route: d.route,
    from: { id: d.id, station: isAirFree(d) ? d.target : d.departed >= 0 ? d.departed : d.station },
    forecast: null,
    timed: undefined,
  }));
}

/** 订单交给一架停在停机位上的飞机：试算里它的路线变成这张订单的取点和送点。 */
export function draftAssign(draft: DraftDrone, order: Order): void {
  draft.route = [
    { kind: StopKind.Pickup, order: order.id },
    { kind: StopKind.Drop, order: order.id },
  ];
  draft.forecast = null;
  draft.timed = undefined;
}

/** 订单插进一架飞机的路线：试算里它的路线换成算好的新路线。 */
export function draftInsert(draft: DraftDrone, route: RouteStop[]): void {
  draft.route = route;
  draft.forecast = null;
  draft.timed = undefined;
}

/** 机上份量：订单份量和这架飞机的载量的较小值，保证单张订单一定送得动。 */
function unitsOf(state: SimState, order: Order, d: Pick<Drone, 'kind'>): number {
  return Math.min(order.portion, droneCapacity(state, d));
}

/** 路线预测的起点：起始时刻和路线开头已经锁定的点数。锁定的是正在等出餐、正在取餐或送达的那一个。 */
function routeStart(state: SimState, d: Drone, route: readonly RouteStop[], now: number): { t0: number; locked: number } {
  switch (d.state) {
    case DroneState.Dock:
    case DroneState.TakeoffQueue:
      return { t0: now + fleetActionSteps(state, TAKEOFF_STEPS), locked: 0 }; // 要先起飞，不计起降口的排队
    case DroneState.Takeoff:
      return { t0: d.tEnd, locked: 0 };
    case DroneState.Prep: {
      const order = orderById(state, (route[0] as RouteStop).order) as Order;
      return { t0: Math.max(now, order.prepDone) + fleetActionSteps(state, PICK_STEPS), locked: 1 };
    }
    case DroneState.Pick:
    case DroneState.Drop:
      return { t0: d.tEnd, locked: 1 };
    default:
      return { t0: now, locked: 0 };
  }
}

/**
 * 订单交给这架没有任务的飞机时的预计送达时刻：停在停机位上的要先起飞，回站路上接单的（空中接单）从现在的位置直接飞往店。
 * 飞行、取餐和送达都用实际飞行一样的每步距离和动作步数。
 */
export function predictIdle(state: SimState, d: Drone, order: Order, now: number, timed?: TimedContext): number {
  if (hasFlightRestriction(state)) {
    return predictRestrictedRoute(state, d, stopsForOrder(order), now, undefined, timed)?.finish ?? Infinity;
  }
  const shop = state.world.merchants[order.merchant] as { x: number; y: number };
  const stepDistance = droneStepDistance(state, d);
  const takeoff = isAirFree(d) ? 0 : fleetActionSteps(state, TAKEOFF_STEPS);
  let t = now + takeoff + dist(d.x, d.y, shop.x, shop.y) / stepDistance;
  if (t < order.prepDone) t = order.prepDone;
  return t + fleetActionSteps(state, PICK_STEPS) + order.dMB / stepDistance + fleetActionSteps(state, DROP_STEPS);
}

/**
 * 沿一条路线预测，同时记下插入的计算要用的量，做成表。不做任何检查。
 * 每一步的运算与沿新路线预测时的完全相同：锁定的点不动，其余的点先飞过去（距离除以每步飞行距离加到时刻上），
 * 取餐点要等出餐完成再加取餐的步数，送达点加送达的步数。
 */
function analyzeRoute(state: SimState, d: Drone, route: readonly RouteStop[], now: number): RouteTable {
  const { t0, locked } = routeStart(state, d, route, now);
  const { merchants, buildings } = state.world;
  const stepDistance = droneStepDistance(state, d);
  const pickSteps = fleetActionSteps(state, PICK_STEPS);
  const dropSteps = fleetActionSteps(state, DROP_STEPS);
  const capacity = droneCapacity(state, d);
  const L = route.length;
  const S = L + 1;
  const tab = new Array<number>(SEGMENTS * S).fill(0);
  let x = d.x;
  let y = d.y;
  let t = t0;
  let travel = 0;
  let load = d.load;
  let aboard = d.onboard.length;
  let overloadAt = L;
  let lastDrop = -1;
  for (let k = 0; k < L; k++) {
    tab[X * S + k] = x;
    tab[Y * S + k] = y;
    tab[TIME * S + k] = t;
    tab[TRAVEL * S + k] = travel;
    tab[LOAD * S + k] = load;
    tab[ABOARD * S + k] = aboard;
    const stop = route[k] as RouteStop;
    const order = orderById(state, stop.order) as Order;
    const pickup = stop.kind === StopKind.Pickup;
    const place = pickup ? (merchants[order.merchant] as { x: number; y: number }) : (buildings[order.building] as { x: number; y: number });
    const units = unitsOf(state, order, d);
    tab[PX * S + k] = place.x;
    tab[PY * S + k] = place.y;
    tab[PICK * S + k] = pickup ? 1 : 0;
    tab[UNITS * S + k] = units;
    tab[PREP * S + k] = order.prepDone;
    if (k >= locked) {
      const leg = dist(x, y, place.x, place.y);
      if (k > locked) tab[LEG * S + k] = leg;
      travel += leg;
      t += leg / stepDistance;
      if (pickup) {
        if (t < order.prepDone) t = order.prepDone;
        t += pickSteps;
      } else {
        t += dropSteps;
      }
      x = place.x;
      y = place.y;
    }
    if (pickup) {
      load += units;
      aboard += 1;
      if (load > capacity && overloadAt === L) overloadAt = k;
    } else {
      load -= units;
      aboard -= 1;
      lastDrop = k;
      tab[DONE * S + k] = t;
    }
  }
  tab[X * S + L] = x;
  tab[Y * S + L] = y;
  tab[TIME * S + L] = t;
  tab[TRAVEL * S + L] = travel;
  tab[LOAD * S + L] = load;
  tab[ABOARD * S + L] = aboard;
  let nextPick = L;
  tab[NEXT_PICK * S + L] = L;
  for (let k = L - 1; k >= 0; k--) {
    if (tab[PICK * S + k] === 1) nextPick = k;
    tab[NEXT_PICK * S + k] = nextPick;
  }
  const far = hasTransfers(state) && (d.farTrip === true || routeNeedsTransfer(state, d, route));
  return { finish: t, length: L, locked, overloadAt, lastDrop, back: Number.NaN, backVia: Number.NaN, far, tab };
}

/**
 * 新订单在机上的这一段里，机上是否同时有别的订单。
 * 否则它只是排在别的订单送完之后的顺序追加，不算一起送。
 */
export function ridesWithOthers(d: Pick<Drone, 'onboard'>, route: readonly RouteStop[], orderId: number): boolean {
  let aboard = d.onboard.length;
  let riding = false;
  for (const stop of route) {
    if (stop.order === orderId) {
      if (stop.kind === StopKind.Pickup) {
        if (aboard > 0) return true;
        riding = true;
      } else {
        return false;
      }
    } else if (riding && stop.kind === StopKind.Pickup) {
      return true;
    }
    aboard += stop.kind === StopKind.Pickup ? 1 : -1;
  }
  return false;
}

/** 这架飞机的路线根本不接受这张订单：路线里没有取餐点了，或者这张卡不让一起送，或者出发站不被分工允许。 */
function blocked(state: SimState, draft: DraftDrone, order: Order, now: number, pool: PoolRule, zone: ZoneRule): boolean {
  const route = draft.route;
  let hasPickup = false;
  for (let k = 0; k < route.length; k++) {
    if ((route[k] as RouteStop).kind === StopKind.Pickup) {
      hasPickup = true;
      break;
    }
  }
  if (!hasPickup) return true;
  if (!pool.accepts(state, route, order)) return true;
  return !zone.allows(state, now, draft.from, order);
}

/** 最便宜的插入：插进哪架飞机、新路线，以及新订单在新路线里的预计送达时刻。 */
export interface InsertionChoice {
  droneId: number;
  route: RouteStop[];
  /** 新订单在新路线里的预计送达时刻（步） */
  arrival: number;
  /** 路线完成时刻比原来晚了多少步 */
  increase: number;
}

/** 有限飞区时一次 bestInsertion 里选中的位置：drafts 里的下标（没有为 -1）、取点和送点各插在原路线的哪个点之前。模块里只有这一份，不会重入。 */
const timedScan = { draft: -1, i: 0, j: 0, increase: Infinity, arrival: 0 };
const ORIGIN = { x: 0, y: 0 };
/** 沿新路线走的三个游标：取点之前和取点本身、取点之后到送点之前、送点和送点之后。 */
const walkPick: Walker = { time: 0, energy: 0, load: 0, at: ORIGIN, reached: 0 };
const walkMiddle: Walker = { time: 0, energy: 0, load: 0, at: ORIGIN, reached: 0 };
const walkTail: Walker = { time: 0, energy: 0, load: 0, at: ORIGIN, reached: 0 };
const backLeg: LegOut = { distance: 0, arrival: 0 };

function copyWalker(to: Walker, from: Walker): void {
  to.time = from.time;
  to.energy = from.energy;
  to.load = from.load;
  to.at = from.at;
}

/** walkRemaining 遇到要特别算的飞行时的做法：逐个点按 visitStop 走完，结果与 walkRemaining 相同。 */
function walkRemainingGeneric(ctx: TimedContext, table: TimedTable, j: number, tail: Walker, pushLimit: number, reserve: number, battery: number): boolean {
  for (let s = j; s < table.length; s++) {
    if (!visitStop(ctx, tail, table.speed, table.capacity, table.target[s] as FlightPoint, table.taking[s] as boolean, table.prep[s] as number, table.units[s] as number)) return false;
    if (!(table.taking[s] as boolean) && tail.time > (table.done[s] as number) + pushLimit) return false;
    if (tail.time - table.finish >= timedScan.increase || tail.energy + HOVER_MARGIN + reserve > battery) return false;
  }
  return true;
}

/**
 * 有限飞区时，在一架飞机的试算路线里找增加量最小的可行插入，比 timedScan 里已有的更小才替换。
 * 与逐个位置生成新路线、沿整条路线预测（predictRestrictedRoute）的做法给出完全相同的结果，只是不再重复算相同的部分：
 * - 新路线里取点之前的部分与原路线完全相同，直接取预测表。
 * - 取点的位置固定时，送点的位置从前往后试，取点和送点之间的路线一点一点往后走。走到某一点时超载、飞不过去、点落在限飞区里，
 *   或者让已有订单推迟过多，更靠后的送点位置会包含同一个点，也不可行，不用再试。
 * 每一步的运算、每个浮点数的运算次序都与沿新路线预测时相同（visitStop 和 returnLeg 是预测用的同一份），所以选中哪架飞机的哪个位置、预计送达时刻、增加量都逐位相同。
 * 取点位置先按从小到大，送点位置也按从小到大试，增加量相同时留下先试到的。
 * 沿路线走的时刻和耗电都只增不减，所以走到一半时刻的增加量已经不小于选中的，或者耗电加上悬停余量和保留电量已经超过电池，
 * 这个位置和更靠后的送点位置都不会再被选中，不用再往下走。
 */
function scanRestrictedDraft(ctx: TimedContext, index: number, drone: Drone, table: TimedTable, order: Order, shop: FlightPoint, home: FlightPoint, pushLimit: number): void {
  const { length, speed, capacity } = table;
  const units = Math.min(order.portion, capacity);
  const reserve = droneReserve(ctx.state, drone);
  const battery = drone.battery;
  // 有中转站时，加上这张订单的路线可以借中转站：原路线可以借，或者这张订单满电也直接回不了站
  const far = ctx.transfers && (table.far || tripNeedsTransfer(ctx.state, drone, shop, home, order.dMB));
  const pick = walkPick;
  const middle = walkMiddle;
  const tail = walkTail;
  for (let i = table.locked; i <= length; i++) {
    // 同乘：取点之前机上已经有订单，或者取点和送点之间有别的取餐点
    const together = (table.aboard[i] as number) > 0;
    const nextPick = table.nextPick[i] as number;
    if (!together && nextPick >= length) continue;
    if ((table.load[i] as number) + units > capacity) continue;
    pick.time = table.time[i] as number;
    pick.energy = table.energy[i] as number;
    pick.load = table.load[i] as number;
    pick.at = table.at[i] as FlightPoint;
    if (!visitStop(ctx, pick, speed, capacity, shop, true, order.prepDone, units)) continue;
    if (pick.time - table.finish >= timedScan.increase || pick.energy + HOVER_MARGIN + reserve > battery) continue;
    copyWalker(middle, pick);
    for (let j = i; ; j++) {
      if (together || nextPick < j) {
        // 送点插在第 j 个点之前，再沿原路线剩下的点（第 j 到 L - 1 个）走完
        copyWalker(tail, middle);
        if (visitStop(ctx, tail, speed, capacity, home, false, 0, units)) {
          const arrival = tail.time;
          let feasible = tail.time - table.finish < timedScan.increase && !(tail.energy + HOVER_MARGIN + reserve > battery);
          if (feasible) {
            const status = walkRemaining(ctx, table, j, tail, pushLimit, timedScan.increase, reserve, battery);
            if (status === TAIL_GENERIC) feasible = walkRemainingGeneric(ctx, table, j, tail, pushLimit, reserve, battery);
            else feasible = status === TAIL_DONE;
          }
          const back = feasible ? returnLeg(ctx, drone, tail.at, tail.time, backLeg) : null;
          let enough = false;
          if (back !== null) {
            // 回站的一段与 predictRestrictedRoute 相同：路线可以借中转站，并且送完剩下的电不够直接飞回站时，先飞到中转站补电再回站，需要的电量只算到中转站
            let toBack = backLeg.distance;
            if (far) {
              const option = returnOption(ctx.state, drone, tail.at, back, battery - tail.energy - HOVER_MARGIN, tail.time);
              if (option !== null && option.transfer >= 0) toBack = option.first;
            }
            enough = !(tail.energy + toBack + HOVER_MARGIN + reserve > battery);
          }
          if (enough) {
            const increase = tail.time - table.finish;
            if (timedScan.draft < 0 || increase < timedScan.increase) {
              timedScan.draft = index;
              timedScan.i = i;
              timedScan.j = j;
              timedScan.increase = increase;
              timedScan.arrival = arrival;
            }
          }
        }
      }
      if (j === length) break;
      // 把原路线的第 j 个点放进取点和送点之间
      if (!visitStop(ctx, middle, speed, capacity, table.target[j] as FlightPoint, table.taking[j] as boolean, table.prep[j] as number, table.units[j] as number)) break;
      if (!(table.taking[j] as boolean) && middle.time > (table.done[j] as number) + pushLimit) break;
      if (middle.time - table.finish >= timedScan.increase || middle.energy + HOVER_MARGIN + reserve > battery) break;
    }
  }
}

function restrictedInsertion(
  state: SimState, drafts: readonly DraftDrone[], order: Order, now: number, pool: PoolRule, zone: ZoneRule, timed: TimedContext | undefined,
): InsertionChoice | null {
  const shop = state.world.merchants[order.merchant];
  const home = state.world.buildings[order.building];
  if (shop === undefined || home === undefined) return null;
  const ctx = contextFor(state, now, timed);
  timedScan.draft = -1;
  timedScan.increase = Infinity;
  for (let n = 0; n < drafts.length; n++) {
    const draft = drafts[n] as DraftDrone;
    if (draft.route.length === 0 || blocked(state, draft, order, now, pool, zone)) continue;
    const table = draft.timed === undefined ? (draft.timed = timedTable(ctx, draft.drone, draft.route)) : draft.timed;
    if (table === null) continue;
    scanRestrictedDraft(ctx, n, draft.drone, table, order, shop, home, pool.pushLimit);
  }
  if (timedScan.draft < 0) return null;
  const draft = drafts[timedScan.draft] as DraftDrone;
  const route = draft.route;
  const pickup: RouteStop = { kind: StopKind.Pickup, order: order.id };
  const drop: RouteStop = { kind: StopKind.Drop, order: order.id };
  const next = [...route.slice(0, timedScan.i), pickup, ...route.slice(timedScan.i, timedScan.j), drop, ...route.slice(timedScan.j)];
  return { droneId: draft.drone.id, route: next, arrival: timedScan.arrival, increase: timedScan.increase };
}

/** 一次 bestInsertion 里新订单的量，和到现在为止选中的位置。模块里只有这一份，bestInsertion 不会重入。 */
const scan = {
  mx: 0,
  my: 0,
  bx: 0,
  by: 0,
  portion: 0,
  prepDone: 0,
  dMB: 0,
  pushLimit: 0,
  /** 选中的位置：drafts 里的下标（没有为 -1）、取点和送点各插在原路线的哪个点之前 */
  draft: -1,
  i: 0,
  j: 0,
  increase: Infinity,
  arrival: 0,
};

/**
 * 在一架飞机的试算路线里找增加量最小的可行插入，比 scan 里已有的更小才替换。
 * 取点插在第 i 个点之前，送点插在第 j 个点之前（i 不大于 j，j 等于 L 是放在最后），先按 i 再按 j 从小到大试，所以增加量相同时留下先试到的。
 */
function scanDraft(state: SimState, index: number, d: Drone, table: RouteTable): void {
  const { mx, my, bx, by, portion, prepDone, dMB, pushLimit } = scan;
  const capacity = droneCapacity(state, d);
  const units = Math.min(portion, capacity);
  const reserve = droneReserve(state, d);
  const stepDistance = droneStepDistance(state, d);
  const pickSteps = fleetActionSteps(state, PICK_STEPS);
  const dropSteps = fleetActionSteps(state, DROP_STEPS);
  const L = table.length;
  const S = L + 1;
  const tab = table.tab;
  const iEnd = table.overloadAt < L ? table.overloadAt : L;
  let backNew = Number.NaN; // 新订单的送达点直接回站的距离，用到时才算
  const transfers = hasTransfers(state);
  let newFar = -1; // 路线（加上新订单）可以借中转站吗：-1 还没算，0 不可以，1 可以
  let viaNew = Number.NaN; // 新订单的送达点回站、取直接回站和经中转站里较近的，用到时才算
  for (let i = table.locked; i <= iEnd; i++) {
    // 取点之前的部分与原路线相同。机上份量再加上新订单的份量不能超过载量
    const loadBefore = tab[LOAD * S + i];
    if (loadBefore + units > capacity) continue;
    // 同乘：取点之前机上已经有订单，或者取点和送点之间有别的取餐点
    const together = tab[ABOARD * S + i] > 0;
    const nextPick = tab[NEXT_PICK * S + i];
    if (!together && nextPick >= L) continue;
    let leg = dist(tab[X * S + i], tab[Y * S + i], mx, my);
    let travel = tab[TRAVEL * S + i] + leg;
    let t = tab[TIME * S + i] + leg / stepDistance;
    if (t < prepDone) t = prepDone;
    t += pickSteps;
    let load = loadBefore + units;
    // 取点和送点之间走过原路线的第 i 到 j - 1 个点：travel、t、load 是走完这些点之后的量，(px, py) 是飞机的位置
    let px = mx;
    let py = my;
    for (let j = i; ; j++) {
      if (together || nextPick < j) {
        // 送点插在第 j 个点之前，再沿原路线剩下的点（第 j 到 L - 1 个）走完
        let dl = dist(px, py, bx, by);
        let dTravel = travel + dl;
        let dTime = t + dl / stepDistance;
        dTime += dropSteps;
        const arrival = dTime;
        let dLoad = load - units;
        let feasible = true;
        for (let s = j; s < L; s++) {
          dl = s === j ? dist(bx, by, tab[PX * S + s], tab[PY * S + s]) : tab[LEG * S + s];
          dTravel += dl;
          dTime += dl / stepDistance;
          if (tab[PICK * S + s] === 1) {
            const prep = tab[PREP * S + s];
            if (dTime < prep) dTime = prep;
            dTime += pickSteps;
            dLoad += tab[UNITS * S + s];
            if (dLoad > capacity) {
              feasible = false;
              break;
            }
          } else {
            dTime += dropSteps;
            dLoad -= tab[UNITS * S + s];
            if (dTime - tab[DONE * S + s] > pushLimit) {
              feasible = false;
              break;
            }
          }
        }
        if (feasible) {
          // 电量：新路线的总距离，加上最后一个送达点回站的距离（回归属站，买了就近降落之后是最近的站）、悬停余量和保留电量。
          // 直接回站不够电时，路线可以借中转站（原路线或新订单满电也直接回不了站）才再试经中转站：回站取补完电能飞到站的最近的中转站
          let back: number;
          if (table.lastDrop >= j) {
            if (Number.isNaN(table.back)) table.back = backDistance(state, d, tab[PX * S + table.lastDrop], tab[PY * S + table.lastDrop]);
            back = table.back;
          } else {
            if (Number.isNaN(backNew)) backNew = backDistance(state, d, bx, by);
            back = backNew;
          }
          let enough = !(dTravel + back + HOVER_MARGIN + reserve > d.battery);
          if (!enough && transfers) {
            if (newFar < 0) newFar = table.far || tripNeedsTransfer(state, d, { x: mx, y: my }, { x: bx, y: by }, dMB) ? 1 : 0;
            if (newFar === 1) {
              if (table.lastDrop >= j) {
                if (Number.isNaN(table.backVia)) table.backVia = backReach(state, d, tab[PX * S + table.lastDrop], tab[PY * S + table.lastDrop]);
                back = table.backVia;
              } else {
                if (Number.isNaN(viaNew)) viaNew = backReach(state, d, bx, by);
                back = viaNew;
              }
              enough = !(dTravel + back + HOVER_MARGIN + reserve > d.battery);
            }
          }
          if (enough) {
            const increase = dTime - table.finish;
            if (scan.draft < 0 || increase < scan.increase) {
              scan.draft = index;
              scan.i = i;
              scan.j = j;
              scan.increase = increase;
              scan.arrival = arrival;
            }
          }
        }
      }
      if (j === L) break;
      // 把原路线的第 j 个点放进取点和送点之间：载量超了或让已有订单推迟过多，更靠后的送点位置也不可行
      leg = j === i ? dist(mx, my, tab[PX * S + j], tab[PY * S + j]) : tab[LEG * S + j];
      travel += leg;
      t += leg / stepDistance;
      if (tab[PICK * S + j] === 1) {
        const prep = tab[PREP * S + j];
        if (t < prep) t = prep;
        t += pickSteps;
        load += tab[UNITS * S + j];
        if (load > capacity) break;
      } else {
        t += dropSteps;
        load -= tab[UNITS * S + j];
        if (t - tab[DONE * S + j] > pushLimit) break;
      }
      px = tab[PX * S + j];
      py = tab[PY * S + j];
    }
  }
}

/**
 * 在所有飞机的试算路线里，找让路线完成时间增加最少的可行插入。没有可行的插入时返回 null。
 * 飞机按编号试，每架飞机里按取点位置、送点位置的先后试，增加量相同时留下先试到的。
 */
export function bestInsertion(
  state: SimState,
  drafts: readonly DraftDrone[],
  order: Order,
  now: number,
  pool: PoolRule,
  zone: ZoneRule,
  timed?: TimedContext,
): InsertionChoice | null {
  if (hasFlightRestriction(state)) return restrictedInsertion(state, drafts, order, now, pool, zone, timed);
  const shop = state.world.merchants[order.merchant] as { x: number; y: number };
  const home = state.world.buildings[order.building] as { x: number; y: number };
  scan.mx = shop.x;
  scan.my = shop.y;
  scan.bx = home.x;
  scan.by = home.y;
  scan.portion = order.portion;
  scan.prepDone = order.prepDone;
  scan.dMB = order.dMB;
  scan.pushLimit = pool.pushLimit;
  scan.draft = -1;
  scan.increase = Infinity;
  for (let n = 0; n < drafts.length; n++) {
    const draft = drafts[n] as DraftDrone;
    if (draft.route.length === 0 || blocked(state, draft, order, now, pool, zone)) continue;
    const table = draft.forecast ?? (draft.forecast = analyzeRoute(state, draft.drone, draft.route, now));
    scanDraft(state, n, draft.drone, table);
  }
  if (scan.draft < 0) return null;
  const draft = drafts[scan.draft] as DraftDrone;
  const route = draft.route;
  const pickup: RouteStop = { kind: StopKind.Pickup, order: order.id };
  const drop: RouteStop = { kind: StopKind.Drop, order: order.id };
  const next = [...route.slice(0, scan.i), pickup, ...route.slice(scan.i, scan.j), drop, ...route.slice(scan.j)];
  return { droneId: draft.drone.id, route: next, arrival: scan.arrival, increase: scan.increase };
}
