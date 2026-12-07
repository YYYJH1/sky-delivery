// 站点：停机位和起降口。每座站一个起降口，起飞和降落共用一个先到先办的队列。
import { hasFlightRestriction } from '../airspace.ts';
import { recordSortie } from '../campaign/fleet.ts';
import { DroneState, LAND_STEPS, OrderStatus, STEPS_PER_SECOND, TAKEOFF_STEPS } from '../constants.ts';
import { predictRestrictedRoute } from '../dispatch/restricted-route.ts';
import { fleetActionSteps } from '../equipment.ts';
import { bayUnits, droneLowBatteryLine, droneStepDistance } from '../fleet-kinds.ts';
import { planFlightLeg } from '../flight-path.ts';
import type { FlightLeg, FlightPoint } from '../flight-path.ts';
import type { Drone, Order, SimConfig, SimState, Station } from '../types.ts';
import { dist } from '../world.ts';
import type { StationPlan } from '../world.ts';
import { orderById } from './orders.ts';

export function createStations(plans: readonly StationPlan[], config: SimConfig): Station[] {
  const gateInterval = Math.max(1, Math.round(config.gateInterval * STEPS_PER_SECOND));
  return plans.map((p, id) => ({
    id,
    x: p.x,
    y: p.y,
    bays: p.bays,
    occupied: p.drones,
    queue: [],
    gateFree: 0,
    gateInterval,
    removed: false,
  }));
}

/** 从队列里挑下一架：低电量的降落排到最前，其余先到先办。停机位不够这架飞机占的数目时不放它降落。返回队列下标。 */
function pickFromQueue(state: SimState, s: Station): number {
  for (let i = 0; i < s.queue.length; i++) {
    const d = state.drones[s.queue[i] as number] as Drone;
    if (d.state === DroneState.LandQueue && s.occupied + bayUnits(d) <= s.bays && d.battery < droneLowBatteryLine(state, d)) return i;
  }
  for (let i = 0; i < s.queue.length; i++) {
    const d = state.drones[s.queue[i] as number] as Drone;
    if (d.state === DroneState.LandQueue && s.occupied + bayUnits(d) > s.bays) continue;
    return i;
  }
  return -1;
}

/** 起降口阶段：每座站的起降口空闲时，放行队列里的下一架，并在间隔之后才办下一个。 */
export function runGates(state: SimState): void {
  const now = state.step;
  for (const s of state.stations) {
    if (s.removed || s.queue.length === 0 || now < s.gateFree) continue;
    const at = pickFromQueue(state, s);
    if (at < 0) continue;
    const d = state.drones[s.queue.splice(at, 1)[0] as number] as Drone;
    if (d.state === DroneState.TakeoffQueue && hasFlightRestriction(state)) {
      const route = predictRestrictedRoute(state, d, d.route, now, now);
      if (route === null || route.energy > d.battery) {
        for (const stop of d.route) {
          const order = orderById(state, stop.order);
          if (order?.status !== OrderStatus.Assigned) continue;
          order.status = OrderStatus.Pending;
          order.units = 0;
          order.tAssign = -1;
          order.drone = -1;
          order.departed = -1;
          delete order.weekSupport;
          delete order.districtActivityCrew;
          state.pending.push(order.id);
        }
        state.pending.sort((a, b) => a - b);
        d.route = [];
        d.farTrip = undefined;
        // 预约了别的站的飞机，自己的停机位已经让出去了，不能回到停机位：空着起飞，起飞之后按选站的办法落地
        if (!releasedBay(d)) {
          d.state = DroneState.Dock;
          d.departed = -1;
          d.reserve = undefined;
          continue;
        }
      }
    }
    s.gateFree = now + s.gateInterval;
    if (d.state === DroneState.TakeoffQueue) {
      d.state = DroneState.Takeoff;
      d.tEnd = now + fleetActionSteps(state, TAKEOFF_STEPS);
      recordSortie(state, s.id); // 经营模式里记一趟派出，只在高峰窗口内计
      for (const stop of d.route) {
        const order = orderById(state, stop.order) as Order;
        order.gateWait = now - order.tAssign;
      }
    } else {
      d.state = DroneState.Land;
      d.tEnd = now + fleetActionSteps(state, LAND_STEPS);
      d.returning = false;
      d.target = -1;
      s.occupied += bayUnits(d);
    }
  }
}

// ---- 站点和飞机的计数 ----
// 已退回的站和飞机不计入。归属站跟着飞机最后一次降落的站走（就近降落时会变），所以飞机数按归属站数。

/** 还在使用的站的数量。 */
export function stationCount(state: SimState): number {
  let n = 0;
  for (const s of state.stations) if (!s.removed) n++;
  return n;
}

/** 一座站的飞机数：归属站是这座站的、没有退回的飞机。借来的无人机不算，买飞机的价格、采购员的目标和站点卡上的数都只看自己的机队。 */
export function fleetOf(state: SimState, station: number): number {
  let n = 0;
  for (const d of state.drones) if (!d.removed && d.home === station && d.loan === undefined) n++;
  return n;
}

/** 全城没有退回的飞机数。 */
export function droneCount(state: SimState): number {
  let n = 0;
  for (const d of state.drones) if (!d.removed) n++;
  return n;
}

/**
 * 全城没有退回的站的停机位总数。
 * 一座站归属的飞机可以多于它的停机位，所以每座站各自的数目不是上限，飞机总数不超过这个总数才是：
 * 超过之后总有一架飞机回站时所有的站都没有空位，只能在上空盘旋。
 */
export function bayCount(state: SimState): number {
  let n = 0;
  for (const s of state.stations) if (!s.removed) n += s.bays;
  return n;
}

/**
 * 就近降落开着时，派单要保证送完之后有降落的站：飞不到每一座站的飞机派单时先在够得着的站里占一个空位，占不到就不派。
 * 有限飞区时距离仍按直线算，绕飞多出的一段由悬停余量和保留的电量兜着。配置里的 reserveLanding 设为 false 时不预约，也就不保证降落的站。
 */
export function reservesLanding(state: Pick<SimState, 'returnRule' | 'config'>): boolean {
  return state.returnRule === 'nearest' && state.config.reserveLanding !== false;
}

/** 飞机还停在停机位上，预约的却是别的站：它占着的停机位已经让出来，别的飞机可能选了它，所以不能放掉预约，也不能回到停机位。 */
export function releasedBay(d: Pick<Drone, 'station' | 'reserve'>): boolean {
  return d.station >= 0 && d.reserve !== undefined && d.reserve !== d.station;
}

/**
 * 已经预约了这座站、不在停机位上的飞机预约的停机位数，每架按自己占的数目算：正在飞来或在上空等降落的飞机（降落开始时预约取消，占用数加上同样的数），
 * 以及手上还有任务、派单时已经预约了这座站的飞机（reserve）。后一种飞机占着的停机位就是这座站的，起飞之前不重复算。
 */
export function inboundTo(state: SimState, station: number): number {
  let n = 0;
  for (const d of state.drones) {
    if (d.removed) continue;
    if (d.returning) {
      if (d.target === station) n += bayUnits(d);
    } else if (d.reserve === station && d.station !== station) n += bayUnits(d);
  }
  return n;
}

/** 离 (x, y) 最近的、还在使用的站的距离，不管停机位满没满。没有站时为 Infinity。 */
export function nearestStationDistance(state: SimState, x: number, y: number): number {
  let best = Infinity;
  for (const s of state.stations) {
    if (s.removed) continue;
    const d = dist(x, y, s.x, s.y);
    if (d < best) best = d;
  }
  return best;
}

/**
 * 每座站现在占着或预约了的停机位数：占用数加预约降落数（飞来的和送单途中预约的）。已退回的站为 0。
 * 手上有任务、预约了别的站的飞机，起飞之前还占着自己的停机位，但这个位置只算一次：算在预约的站上，占着的位置按已经让出。
 * 这样每架飞机在全城只占一个位置，没有预约的在外飞机放出来的位置，加上多出来的停机位，总够每一架飞回来。
 */
export function committedBays(state: SimState): number[] {
  const taken = state.stations.map((s) => (s.removed ? 0 : s.occupied));
  for (const d of state.drones) {
    if (d.removed) continue;
    const units = bayUnits(d);
    if (d.returning) {
      if (d.target >= 0) taken[d.target] = (taken[d.target] as number) + units;
    } else if (d.reserve !== undefined && d.reserve !== d.station) {
      taken[d.reserve] = (taken[d.reserve] as number) + units;
      if (d.station >= 0) taken[d.station] = (taken[d.station] as number) - units;
    }
  }
  return taken;
}

/** 这架飞机自己在这座站占着的位置数，算它自己的空位时要扣掉，与 committedBays 的算法一致：占着的停机位、飞来的预约、送单途中的预约。 */
export function ownHold(d: Pick<Drone, 'station' | 'returning' | 'target' | 'reserve' | 'kind'>, station: number): number {
  const units = bayUnits(d);
  if (d.returning) return d.target === station ? units : 0;
  if (d.reserve !== undefined && d.reserve !== d.station) return d.reserve === station ? units : 0;
  return d.station === station ? units : 0;
}

/**
 * 离 (x, y) 最近的、对这架飞机有空停机位的站：占用数加预约数（扣掉这架飞机自己占着的）小于停机位数，没有空位的站不算。
 * 停在停机位上的飞机起飞之后空出自己的位置，回站路上的飞机取消回站之后空出预约，送单途中的飞机放掉预约之后空出它的位置，所以这些都不算占用。
 * 距离相同取编号小的。exclude 是不考虑的站（-1 为没有）。没有这样的站时返回 null。
 * taken 是 committedBays 的结果，一轮派单里每架飞机都要用，由调用的一方算一次传进来。
 */
export function nearestRoomyStation(
  state: SimState, d: Pick<Drone, 'station' | 'returning' | 'target' | 'reserve' | 'kind'>, x: number, y: number, taken: readonly number[], exclude = -1,
): { station: number; distance: number } | null {
  let best: { station: number; distance: number } | null = null;
  const units = bayUnits(d);
  for (const s of state.stations) {
    if (s.removed || s.id === exclude) continue;
    if ((taken[s.id] as number) - ownHold(d, s.id) + units > s.bays) continue;
    const away = dist(x, y, s.x, s.y);
    if (best === null || away < best.distance) best = { station: s.id, distance: away };
  }
  return best;
}

/** 离 (x, y) 最远的、还在使用的站的距离。没有站时为 0。 */
export function farthestStationDistance(state: SimState, x: number, y: number): number {
  let worst = 0;
  for (const s of state.stations) {
    if (s.removed) continue;
    const away = dist(x, y, s.x, s.y);
    if (away > worst) worst = away;
  }
  return worst;
}

/**
 * 送完一单、从 (x, y) 处回站的距离，派单前的电量检查用。
 * 回原站时是到这架飞机归属站的距离，就近降落时是到最近的站的距离。
 * 就近降落时，这只是挑飞机用的估计：最近的站不一定有空位。电量够不到每一座站的飞机，派单时还要在够得着的站里预约一个空位，
 * 预约不到就不派（planLanding），所以送完单选站时总有飞得到的空位。
 */
export function backDistance(state: SimState, d: Pick<Drone, 'home'>, x: number, y: number): number {
  if (state.returnRule === 'nearest') return nearestStationDistance(state, x, y);
  const home = state.stations[d.home] as Station;
  return dist(x, y, home.x, home.y);
}

/** 这座站现在有没有空着的停机位给一架回来的飞机：占用数加预约数（committedBays）再加上这架飞机占的数目（units，缺省 1）不超过停机位数。 */
export function hasFreeBay(state: SimState, s: Station, units = 1): boolean {
  return (committedBays(state)[s.id] as number) + units <= s.bays;
}

/**
 * 派单前的电量预测和真正降落用同一条合法的回站路径（Use the same legal return path for battery prediction and for real landing）。
 * 这架飞机自己占着或预约了的位置不算占用：派单时预约了的站，放行起飞前的路径预测里不会因为它自己的预约而显得满。
 * reachable：是否跳过电量飞不到的站，降落时缺省为真。能经中转站补电的飞机先问它想回的站，不管电量够不够直接飞到，所以传 false。
 */
export function restrictedReturn(
  state: SimState, drone: Pick<Drone, 'home' | 'battery' | 'kind' | 'station' | 'returning' | 'target' | 'reserve'>, from: FlightPoint, step: number, landing = false, reachable = landing,
): { station: Station; leg: FlightLeg } | null {
  const home = state.stations[drone.home];
  const units = bayUnits(drone);
  const taken = committedBays(state);
  const room = (s: Station): boolean => (taken[s.id] as number) - ownHold(drone, s.id) + units <= s.bays;
  const stepDistance = droneStepDistance(state, drone);
  const routeTo = (station: Station) => {
    if (station.removed) return null;
    const leg = planFlightLeg(state, from, station, step, stepDistance);
    return leg === null ? null : { station, leg };
  };
  const own = home === undefined ? null : routeTo(home);
  if (state.returnRule === 'home' && own !== null && (!landing || (room(own.station) && (!reachable || own.leg.distance <= drone.battery)))) return own;
  let best: ReturnType<typeof routeTo> = null;
  for (const station of state.stations) {
    if ((landing || station.id !== drone.home) && !room(station)) continue;
    const candidate = routeTo(station);
    if (candidate === null || (reachable && candidate.leg.distance > drone.battery)) continue;
    if (best === null || candidate.leg.distance < best.leg.distance) best = candidate;
  }
  return best ?? own;
}

/**
 * 就近降落：飞机现在所在的位置离哪座站最近，就飞去哪座，但这座站的停机位不能满（占用数加预约数小于停机位数）。
 * 最近的站满了就依次找下一座，都满了回归属站。距离相同取编号小的。
 * 飞机总数不超过停机位总数时（买飞机、退停机位、退站点的命令按这一条检查），选站的这架飞机之外的飞机至多占着或预约了总数减一个停机位，
 * 总有一座站有空位，回归属站只是兜底。有空位的站不一定够得着：派单时电量飞不到每一座站的飞机已经预约了一座够得着的站（planLanding），
 * 这座站放掉预约之后仍有空位，所以选中的站不会比它更远。
 */
export function nearestFreeStation(state: SimState, d: Drone): number {
  const taken = committedBays(state);
  const units = bayUnits(d);
  let best = -1;
  let bestDist = Infinity;
  for (const s of state.stations) {
    if (s.removed) continue;
    if ((taken[s.id] as number) + units > s.bays) continue;
    const away = dist(d.x, d.y, s.x, s.y);
    if (away < bestDist) {
      best = s.id;
      bestDist = away;
    }
  }
  return best >= 0 ? best : d.home;
}
