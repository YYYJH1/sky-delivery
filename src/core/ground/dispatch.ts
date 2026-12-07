// 地面配送的派单：一张订单在无人机和车之间选承运，车可以一趟装两份。
// 派单在一轮里按调度策略排好的顺序逐张订单做决定，车的试算和无人机的试算一样：前面的订单交给了哪辆车、插进了哪条路线，
// 后面的订单看得到。试算不修改状态。
//
// 车合单的规则（沿用无人机合单的做法，取最简单可行的一种）：
// - 车空着（停在站里或在回站的路上）时，订单单独交给它，路线是这张订单的取点和送点。
// - 车手上有任务时，订单可以插进它的路线，取点和送点各插一处，路线开头已经定下的点不动。
//   插入要同时满足：合单策略这一栏的卡允许（单独配送不合单，同店合并只收同一家店的单）；
//   新订单在车上的这一段里车上还有别的订单（同乘，否则只是排在别的订单送完之后）；
//   路线上任何一刻车上的份量不超过车的载量；已有订单的预计送达最多被推迟这张卡规定的步数；车送完能回站。
//   所有可行的插入里取新订单送到最早的，时刻相同取先试到的。取点位置从后往前试，送点位置从前往后试，
//   所以同样早的时候，新订单的取点尽量排在已有订单的取点之后，先下的单先取。
import { currentRestriction, restrictionAt } from '../airspace.ts';
import { ridesWithOthers } from '../dispatch/insert.ts';
import type { PoolRule } from '../dispatch/types.ts';
import { insideFlightRestriction } from '../flight-path.ts';
import type { Order, RouteStop, SimState } from '../types.ts';
import { StopKind } from '../constants.ts';
import { nodeOfBuilding, nodeOfShop } from './network.ts';
import { lockedStops, predictVehicleRoute } from './vehicles.ts';
import type { GroundState, GroundVehicle } from './types.ts';

/** 一辆车在本轮派单试算里的样子：路线可能已经被本轮前面派给它的订单改过。路线数组只替换，不修改。 */
export interface VehicleDraft {
  vehicle: GroundVehicle;
  route: readonly RouteStop[];
}

/** 给每辆车做一份试算，下标就是车的编号，已退回的车也有一份（派单时跳过）。 */
export function makeVehicleDrafts(ground: GroundState): VehicleDraft[] {
  return ground.vehicles.map((vehicle) => ({ vehicle, route: vehicle.route }));
}

/** 一次派给车的选择：哪辆车、新路线，以及这张订单在新路线里的预计送达步。 */
export interface GroundRide {
  vehicle: number;
  route: RouteStop[];
  arrival: number;
}

function stopsOf(order: Order): [RouteStop, RouteStop] {
  return [{ kind: StopKind.Pickup, order: order.id }, { kind: StopKind.Drop, order: order.id }];
}

/**
 * 这张订单交给哪辆车、插在哪里，能最早送到。没有车能接（车都忙着又合不了单，订单或回站的路不在路网上，装不下）时返回 null。
 * 车按编号试，送到的步相同取先试到的。
 */
export function bestRide(state: SimState, drafts: readonly VehicleDraft[], order: Order, now: number, pool: PoolRule): GroundRide | null {
  // 店或楼不在路网上的订单，车永远送不了：任何含它的路线预测都是 null，不必逐辆车、逐个插入位置去试
  const { network } = state.ground as GroundState;
  if (nodeOfShop(network, order.merchant) < 0 || nodeOfBuilding(network, order.building) < 0) return null;
  let best = null as GroundRide | null;
  const consider = (vehicle: number, route: RouteStop[], arrival: number): void => {
    if (best === null || arrival < best.arrival) best = { vehicle, route, arrival };
  };
  const [pickup, drop] = stopsOf(order);
  for (const draft of drafts) {
    const { vehicle, route } = draft;
    if (vehicle.removed === true) continue; // 已退回的车不接单，编号留着
    if (route.length === 0) {
      const alone = [pickup, drop];
      const forecast = predictVehicleRoute(state, vehicle, alone, now);
      const arrival = forecast?.deliveries.get(order.id);
      if (arrival !== undefined) consider(vehicle.id, alone, arrival);
      continue;
    }
    if (!pool.usesBusyDrones || !pool.accepts(state, route, order)) continue;
    const base = predictVehicleRoute(state, vehicle, route, now);
    if (base === null) continue;
    for (let i = route.length; i >= lockedStops(vehicle); i--) {
      for (let j = i; j <= route.length; j++) {
        const next = [...route.slice(0, i), pickup, ...route.slice(i, j), drop, ...route.slice(j)];
        if (!ridesWithOthers(vehicle, next, order.id)) continue;
        const candidate = predictVehicleRoute(state, vehicle, next, now);
        if (candidate === null) continue;
        let delays = false;
        for (const [id, planned] of base.deliveries) {
          if ((candidate.deliveries.get(id) as number) > planned + pool.pushLimit) {
            delays = true;
            break;
          }
        }
        if (!delays) consider(vehicle.id, next, candidate.deliveries.get(order.id) as number);
      }
    }
  }
  return best;
}

/**
 * 这张订单的取餐点或送达点在限飞区里。限飞期间无人机进不了限飞区，这样的单只有车能送；解除之后无人机也能送。
 * 只看位置，不看时间和现在有没有空闲的飞机。
 */
export function touchesRestrictedArea(state: SimState, order: Pick<Order, 'merchant' | 'building'>): boolean {
  const restriction = currentRestriction(state);
  if (restriction === undefined) return false;
  const shop = state.world.merchants[order.merchant];
  const building = state.world.buildings[order.building];
  return (shop !== undefined && insideFlightRestriction(restriction, shop)) || (building !== undefined && insideFlightRestriction(restriction, building));
}

/**
 * 这张订单现在只能交给无人机：派单方式是限飞期间把车留给限飞区里的单，现在在限飞期间（start 起，end 前），
 * 并且订单的取餐点和送达点都在限飞区外。
 */
function reservedForDrones(state: SimState, ground: GroundState, order: Order, now: number): boolean {
  const restriction = restrictionAt(state, now);
  if (ground.mode !== 'reserveDuringRestriction' || restriction === undefined) return false;
  if (now < restriction.start || now >= restriction.end) return false;
  return !touchesRestrictedArea(state, order);
}

/**
 * 在无人机和车之间选：这张订单交给车吗。droneArrival 是无人机这边最早的预计送达步（没有无人机能接为 Infinity）。
 * 按预计送达选：车比无人机早才给车，时刻相同给无人机。
 * 派单方式是限飞期间把车留给限飞区里的单时，限飞期间只有取餐点或送达点在限飞区里的单才和车比较，其余的单即使车更快也交给无人机。
 * 返回要给的那次选择，不给车返回 null。试算不在这里更新，由调用的人在采纳之后调用 draftRide。
 */
export function chooseRide(
  state: SimState, ground: GroundState, drafts: readonly VehicleDraft[], order: Order, now: number, pool: PoolRule, droneArrival: number,
): GroundRide | null {
  if (reservedForDrones(state, ground, order, now)) return null;
  const ride = bestRide(state, drafts, order, now, pool);
  if (ride === null) return null;
  return ride.arrival < droneArrival ? ride : null;
}

/** 采纳一次选择：试算里这辆车的路线换成新路线。 */
export function draftRide(drafts: VehicleDraft[], ride: GroundRide): void {
  const draft = drafts[ride.vehicle] as VehicleDraft;
  draft.route = ride.route;
}
