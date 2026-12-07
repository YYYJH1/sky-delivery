// 订单原因：说明一张订单现在为什么这样处理，给界面写订单详情用。
import { currentRestriction, hasFlightRestriction } from '../airspace.ts';
import { DroneState, OrderStatus, RANGE } from '../constants.ts';
import { predictRestrictedRoute, stopsForOrder } from '../dispatch/restricted-route.ts';
import { insideFlightRestriction } from '../flight-path.ts';
import { finalFlightTarget } from '../systems/drones.ts';
import { orderById } from '../systems/orders.ts';
import type { Drone, Order, SimState } from '../types.ts';
import type { OrderReason } from './types.ts';

/**
 * 订单在限飞解除之前无人机一架也接不了：取餐点或送达点在限飞区里，而无人机从离店最近的站出发，
 * 不管怎么排都有一段落在限飞期间。按派单用的同一套预计来判断，不看现在有没有空闲的飞机。
 */
function blockedByRestriction(state: SimState, order: Order): boolean {
  const restriction = currentRestriction(state);
  const home = state.stations[order.home];
  if (restriction === undefined || home === undefined || state.step >= restriction.end) return false;
  const shop = state.world.merchants[order.merchant];
  const building = state.world.buildings[order.building];
  if (shop === undefined || building === undefined) return false;
  if (!insideFlightRestriction(restriction, shop) && !insideFlightRestriction(restriction, building)) return false;
  const probe: Drone = {
    id: -1, x: home.x, y: home.y, battery: RANGE, home: home.id, state: DroneState.Dock, station: home.id, route: [], onboard: [], load: 0,
    tx: home.x, ty: home.y, tEnd: 0, returning: false, target: -1, queuedAt: 0, stranded: false, departed: -1, removed: false,
  };
  return predictRestrictedRoute(state, probe, stopsForOrder(order), state.step) === null;
}

/** 这架飞机正朝一个中途的航点飞：离开限飞区，或者绕着它飞，不是直接飞向当前的目标。 */
function isDetouring(state: SimState, drone: Drone): boolean {
  if (drone.state !== DroneState.Fly || !hasFlightRestriction(state)) return false;
  const target = finalFlightTarget(state, drone);
  return target !== undefined && (drone.tx !== target.x || drone.ty !== target.y);
}

/**
 * 一张订单现在为什么这样处理：
 * ground：由地面配送车承运（已派给车，在途，或已由车送达）。
 * waitingForLift：还没派出，因为取餐点或送达点在限飞区里，要等限飞解除，也没有车接。
 * detour：已派给无人机，这架飞机正在绕着限飞区飞，或者正在飞出限飞区。
 * 其余情形返回 null，包括订单不存在、没有限飞也没有车、已经取消。
 */
export function orderReason(state: SimState, orderId: number): OrderReason | null {
  const order = orderById(state, orderId);
  if (order === undefined || order.status === OrderStatus.Cancelled) return null;
  if (order.vehicle !== undefined) return 'ground';
  if (order.status === OrderStatus.Pending) return blockedByRestriction(state, order) ? 'waitingForLift' : null;
  if (order.status === OrderStatus.Assigned || order.status === OrderStatus.Picked) {
    const drone = state.drones[order.drone];
    if (drone !== undefined && !drone.removed && isDetouring(state, drone)) return 'detour';
  }
  return null;
}
