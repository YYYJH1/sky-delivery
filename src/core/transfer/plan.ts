// 充电站的规划：回站的电量不够时，经哪座充电站充电再回站。派单前的电量检查、合单插入、实际飞行用同一套办法，入口有五个：
// - orderNeedsTransfer 和 routeNeedsTransfer：哪些路线可以借充电站。只有满电也直接回不了站的订单才能借，电量低、但满电能直接回站的飞机不借。
//   派单前的电量检查、合单插入、限飞区里的插入、降落安排都先问这一条，飞机的 farTrip 记着它的结论，实际飞行（finishMission）按它决定要不要去充电站。
// - transferReach 和 backReach：派单前的检查和合单插入用。从 (x, y) 出发，补完电能飞到站的充电站里最近的一座有多远，检查里把它和直接回站的距离取较小的。
// - returnOption：实际飞行和限飞区里的预测用。给定位置、电量和要回的站，说明直接飞回去够不够，不够时经哪座充电站、补多少电。
// - chargeTarget：在充电站充电要补到多少。
// - transferNeeded：退回一座充电站之前问，有没有飞机在送远途的路线，送完要靠这座站充电。
// 规则：电量够飞回站并留出保留的电量，就直接回站。不够时，在电量够飞到、并且补满之后（满电航程）够从那里飞回站并留出保留电量的充电站里，
// 选多绕的路最少的一座：到充电站的路程加充电站到站的路程，减去直接回站的路程。多绕的路相同取编号小的。
// 充电补到够飞回站并留出保留电量和悬停余量为止（不超过满电航程），充电的速度与停机位上相同：补完电回站的路上还能接返程接单。
// 派单前的预测要求飞到充电站时还留着保留的电量（和回站一样），实际飞行时只要飞得到充电站就行：路上等出餐的悬停可能比派单时留的悬停余量多耗一点，
// 保留的电量就是为这种情形留的，不能因此把派单时算得通的路线放弃。
import { HOVER_MARGIN, StopKind } from '../constants.ts';
import { droneBatteryCapacity, droneChargePerStep, droneReserve, droneStepDistance } from '../fleet-kinds.ts';
import { planFlightLeg } from '../flight-path.ts';
import type { FlightPoint } from '../flight-path.ts';
import { orderById } from '../systems/orders.ts';
import { backDistance, nearestStationDistance } from '../systems/stations.ts';
import type { Drone, Order, RouteStop, SimState, Station } from '../types.ts';
import { dist } from '../world.ts';
import type { TransferStation } from './types.ts';

type Flier = Pick<Drone, 'home' | 'station' | 'returning' | 'target' | 'kind'>;

/** 状态里有没有没退回的充电站。没有充电站的状态走原来的做法，一点不变。 */
export function hasTransfers(state: Pick<SimState, 'transfer'>): boolean {
  const transfer = state.transfer;
  if (transfer === undefined) return false;
  for (const s of transfer.stations) if (s.removed !== true) return true;
  return false;
}

/** 没有退回的充电站，按编号从小到大。 */
export function liveTransfers(state: Pick<SimState, 'transfer'>): TransferStation[] {
  const out: TransferStation[] = [];
  if (state.transfer !== undefined) for (const s of state.transfer.stations) if (s.removed !== true) out.push(s);
  return out;
}

// ---- 哪些路线可以借充电站 ----

/**
 * 这张订单对这种飞机是不是「满电也直接回不了站」：没有一座站，能让这种飞机满电从它出发，飞到店，飞到楼，再直接回站。
 * 有充电站时只有这样的订单才能借充电站。电量低、但满电能直接回站的飞机不借：它等充好电再接，订单也可以交给别的飞机，也不让一侧的飞机
 * 借充电站去接对侧的站直接送得了的订单。
 * 对每一座没有退回的站 s，直接回站的条件与派单前的电量检查相同，只是电量取满：站 s 到店 + 店到楼 + 悬停余量 + 保留的电量 + 楼回站 不超过满电航程。
 * - 满电航程和保留的电量取这种飞机自己的：机型（货运无人机的航程）、城市的续航系数、长续航电池都算。
 * - 回站的路程按回站规则：回原站时飞机回自己出发的那座站 s，就近降落时回它能选的站里最近的一座（所有没有退回的站）。
 * - 路程取直线距离，每天定时的限飞区的绕飞不计入：这一条看的是地图的布局，不随时刻变。
 * 所以结果只与订单和机型有关，不随飞机在哪里、电量多少变。
 */
export function orderNeedsTransfer(state: SimState, d: Flier, order: Pick<Order, 'merchant' | 'building' | 'dMB'>): boolean {
  const shop = state.world.merchants[order.merchant];
  const home = state.world.buildings[order.building];
  if (shop === undefined || home === undefined) return false;
  return tripNeedsTransfer(state, d, shop, home, order.dMB);
}

/** orderNeedsTransfer 按店和楼的位置算：shopToBuilding 是店到楼的距离（订单的 dMB）。 */
export function tripNeedsTransfer(
  state: SimState, d: Flier, shop: { x: number; y: number }, building: { x: number; y: number }, shopToBuilding: number,
): boolean {
  const tail = shopToBuilding + HOVER_MARGIN + droneReserve(state, d);
  const capacity = droneBatteryCapacity(state, d);
  const nearest = state.returnRule === 'nearest' ? nearestStationDistance(state, building.x, building.y) : 0;
  for (const s of state.stations) {
    if (s.removed) continue;
    const back = state.returnRule === 'nearest' ? nearest : dist(building.x, building.y, s.x, s.y);
    if (dist(s.x, s.y, shop.x, shop.y) + tail + back <= capacity) return false;
  }
  return true;
}

/**
 * 这条路线是不是可以借充电站：路线上有一张订单满电也直接回不了站（orderNeedsTransfer）。
 * 路线上每张订单都有送达点，所以只看送达点。合单时路线里有一张这样的订单，送完最后一站就要经充电站，别的订单顺路一起送。
 */
export function routeNeedsTransfer(state: SimState, d: Flier, route: readonly RouteStop[]): boolean {
  for (const stop of route) {
    if (stop.kind !== StopKind.Drop) continue;
    const order = orderById(state, stop.order);
    if (order !== undefined && orderNeedsTransfer(state, d, order)) return true;
  }
  return false;
}

// ---- 派单前的电量检查 ----

/**
 * 补满电之后，从充电站飞回站、并留出保留电量，这架飞机的电池放得下：站到充电站的直线路程加保留电量不超过满电航程。
 * 回原站时只看它的归属站，就近降落时回哪座站事先不知道，每座没有退回的站都要放得下。
 */
function exitAllowed(state: SimState, d: Flier, t: TransferStation, reserve: number, capacity: number): boolean {
  if (state.returnRule === 'home') {
    const home = state.stations[d.home];
    return home !== undefined && dist(t.x, t.y, home.x, home.y) + reserve <= capacity;
  }
  for (const s of state.stations) {
    if (!s.removed && dist(t.x, t.y, s.x, s.y) + reserve > capacity) return false;
  }
  return true;
}

/**
 * 派单前的电量检查用：从 (x, y) 出发，补完电能飞到站的充电站里最近的一座有多远，没有为 Infinity。
 * 用直线距离，不含限飞区的绕飞，限飞区里的预测见 returnOption。
 */
export function transferReach(state: SimState, d: Flier, x: number, y: number): number {
  const transfer = state.transfer;
  if (transfer === undefined) return Infinity;
  const reserve = droneReserve(state, d);
  const capacity = droneBatteryCapacity(state, d);
  let best = Infinity;
  for (const t of transfer.stations) {
    if (t.removed === true) continue;
    const away = dist(x, y, t.x, t.y);
    if (away >= best || !exitAllowed(state, d, t, reserve, capacity)) continue;
    best = away;
  }
  return best;
}

/**
 * 送完一单、从 (x, y) 处回站要保证有的距离，派单前的电量检查和合单插入用：直接回站的距离，或者补完电能飞到站的最近的充电站的距离，取较小的。
 * 只有路线可以借充电站时才用它（routeNeedsTransfer），别的路线用 backDistance。没有充电站的状态就是 backDistance。
 */
export function backReach(state: SimState, d: Flier, x: number, y: number): number {
  const direct = backDistance(state, d, x, y);
  if (state.transfer === undefined) return direct;
  const via = transferReach(state, d, x, y);
  return via < direct ? via : direct;
}

/**
 * 退回这座充电站之前问：有没有一架飞机在送远途的路线（farTrip），送完要靠它充电。
 * 这样的飞机在路线送完之前不会去充电站，所以退回命令只查正飞往、排队、充电的飞机是不够的：这座站退掉以后，它送完单就找不到充电的地方。
 * 两种情形都算需要：这座站是它可能要去的（满电之后够从这里飞回站，exitAllowed），或者退掉之后一座充电站也没有了。
 * 送完单飞往哪座充电站要到送完才定，所以不按飞机现在的位置和电量缩小范围，只要它可能要去就算。
 */
export function transferNeeded(state: SimState, station: number): boolean {
  const transfer = state.transfer;
  const target = transfer?.stations[station];
  if (transfer === undefined || target === undefined) return false;
  let others = 0;
  for (const t of transfer.stations) if (t.removed !== true && t.id !== station) others += 1;
  for (const d of state.drones) {
    if (d.removed || d.farTrip !== true) continue;
    if (others === 0 || exitAllowed(state, d, target, droneReserve(state, d), droneBatteryCapacity(state, d))) return true;
  }
  return false;
}

/** 送完单从 (x, y) 回站，预计回哪座站：回原站时是归属站，就近降落时是最近的站。估算整趟用时用。 */
export function expectedStation(state: SimState, d: Flier, x: number, y: number): Station | undefined {
  if (state.returnRule === 'home') return state.stations[d.home];
  let best: Station | undefined;
  let bestDist = Infinity;
  for (const s of state.stations) {
    if (s.removed) continue;
    const away = dist(x, y, s.x, s.y);
    if (away < bestDist) {
      best = s;
      bestDist = away;
    }
  }
  return best;
}

// ---- 实际飞行和限飞区里的预测 ----

/** 一次回站的安排。 */
export interface ReturnOption {
  /** 经过的充电站的编号，-1 是直接飞回站。 */
  transfer: number;
  /** 第一段的路程：直接飞时是到站，经充电站时是到充电站。 */
  first: number;
  /** 经充电站时，从充电站到站的路程。直接飞时为 0。 */
  second: number;
  /** 经充电站时在充电站要补多少电。直接飞时为 0。 */
  charge: number;
  /** 预计回到站点上空的步：飞行、充电的步数都算上，排队不算。 */
  arrival: number;
}

/**
 * 在充电站充电要补到多少：飞回站的路程 outDistance 加保留的电量和悬停余量，不超过这架飞机的满电航程。
 * 加上悬停余量，补完电的飞机回站的路上电量与派单前的检查要求的一样多，可以接返程接单。
 */
function chargeNeed(state: SimState, d: Flier, outDistance: number): number {
  const need = outDistance + droneReserve(state, d) + HOVER_MARGIN;
  const capacity = droneBatteryCapacity(state, d);
  return need > capacity ? capacity : need;
}

/**
 * 飞机在 from，电量 battery（到站之前不再有别的耗电），要回 station：直接飞回去够不够，不够时经哪座充电站充电。
 * 都不行时返回 null。step 是从 from 出发的步，限飞区里的绕飞按它算。
 * 路程取自 planFlightLeg：没有限飞区时就是直线距离，有限飞区时是绕飞的距离。
 * keep 是飞到充电站时还要留着的电量，缺省是保留的电量，派单前的预测用它。实际飞行传 0。直接回站时总是要留出保留的电量。
 * 这里不问路线可不可以借充电站，由调用的一方先问（routeNeedsTransfer）。
 */
export function returnOption(
  state: SimState, d: Flier, from: FlightPoint, station: Station, battery: number, step: number, keep = droneReserve(state, d),
): ReturnOption | null {
  const stepDistance = droneStepDistance(state, d);
  const reserve = droneReserve(state, d);
  const direct = planFlightLeg(state, from, station, step, stepDistance);
  if (direct !== null && battery >= direct.distance + reserve) {
    return { transfer: -1, first: direct.distance, second: 0, charge: 0, arrival: direct.arrival };
  }
  const transfer = state.transfer;
  if (transfer === undefined) return null;
  const capacity = droneBatteryCapacity(state, d);
  const directLength = direct === null ? 0 : direct.distance;
  let best: { t: TransferStation; toT: number; arrival: number; out: number; detour: number } | null = null;
  for (const t of transfer.stations) {
    if (t.removed === true) continue;
    const toT = planFlightLeg(state, from, t, step, stepDistance);
    if (toT === null || battery < toT.distance + keep) continue;
    const out = planFlightLeg(state, t, station, toT.arrival, stepDistance);
    if (out === null || out.distance + reserve > capacity) continue;
    const detour = toT.distance + out.distance - directLength;
    if (best === null || detour < best.detour) best = { t, toT: toT.distance, arrival: toT.arrival, out: out.distance, detour };
  }
  if (best === null) return null;
  const charge = Math.max(0, chargeNeed(state, d, best.out) - (battery - best.toT));
  const wait = Math.ceil(charge / droneChargePerStep(state, d));
  const leave = planFlightLeg(state, best.t, station, best.arrival + wait, stepDistance);
  return {
    transfer: best.t.id, first: best.toT, second: best.out, charge,
    arrival: leave === null ? best.arrival + wait + Math.ceil(best.out / stepDistance) : leave.arrival,
  };
}

/** 在充电站充电要补到多少：飞回 d.target 号站的路程加保留的电量和悬停余量，不超过这架飞机的满电航程。 */
export function chargeTarget(state: SimState, d: Drone): number {
  const t = (state.transfer as NonNullable<SimState['transfer']>).stations[d.transfer as number] as TransferStation;
  const station = state.stations[d.target] as Station;
  const leg = planFlightLeg(state, t, station, state.step, droneStepDistance(state, d));
  return chargeNeed(state, d, leg === null ? dist(t.x, t.y, station.x, station.y) : leg.distance);
}
