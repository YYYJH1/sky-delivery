// 地图人物（林晓、何晴、孟川）的测试共用的局面：已经通关、五区都开通的经营档，写字楼区有站，东站有站和飞机。
import { EAST_STATION_MAP } from '../src/content/map_v1.ts';
import {
  DAY_STEPS, DISTRICT_ACTIVITIES, DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET, GROUP_MEAL_LINE, OrderStatus, deliverOrder, districtActivityOffer,
  expandEastStation, expandSouthMarket, mapForCity, refreshShops,
} from '../src/core/index.ts';
import type { DistrictActivityDistrict, DistrictActivityMode, Order, SimState } from '../src/core/index.ts';
import { campaignOf, must, quietState, withMoney } from './campaign-helpers.ts';

export const east = DISTRICT_EAST_STATION;
export const south = DISTRICT_SOUTH_MARKET;
export const EAST_RULE = DISTRICT_ACTIVITIES[east];
export const eastRoof = EAST_STATION_MAP.roofs.findIndex((roof) => roof.district === east);

/** 五个片区都开通、已经通关的经营档。不产生随机订单，订单由测试自己放。 */
export function fiveDistrictCity(): SimState {
  const state = withMoney(quietState({ orderEndStep: null }));
  const campaign = campaignOf(state);
  for (const district of campaign.districts) Object.assign(district, { open: true, star: 4 });
  campaign.opening.orders = [0, 1, 2, 3, 4];
  campaign.ending = { step: state.step, days: 1, orders: 0 };
  expandSouthMarket(state);
  must(state, { type: 'openDistrict', district: south });
  campaign.districts[south]!.star = 3;
  expandEastStation(state);
  must(state, { type: 'openDistrict', district: east });
  refreshShops(state);
  return state;
}

/** 写字楼区建一座站，林晓平时站在那里。drones 是配几架飞机（经营周支援要借它的飞机）。返回站的编号。 */
export function officeStation(state: SimState, drones = 0): number {
  const roofs = mapForCity(state.config.city).roofs;
  const roof = roofs.findIndex((item, index) => item.district === 1 && !item.opening && campaignOf(state).roofStation[index] === -1);
  const station = must(state, { type: 'buildStation', roof });
  for (let i = 0; i < drones; i++) must(state, { type: 'buyDrone', station });
  return station;
}

/** 东站建一座站，配两架飞机（站前留机最多留两架）。返回站的编号。 */
export function eastStationWithFleet(state: SimState): number {
  const station = must(state, { type: 'buildStation', roof: eastRoof });
  must(state, { type: 'buyDrone', station });
  must(state, { type: 'buyDrone', station });
  return station;
}

/** 预约东站两班车，返回出餐日。 */
export function bookEast(state: SimState, mode: 'trainShared' | 'trainStaged', station?: number): number {
  const { day } = districtActivityOffer(state, east)!;
  must(state, { type: 'bookDistrictActivity', district: east, day, mode, ...(station === undefined ? {} : { donor: { station, count: 2 as const } }) });
  return day;
}

/** 预约一场片区活动，返回出餐日。 */
export function bookActivity(state: SimState, district: DistrictActivityDistrict, mode: DistrictActivityMode, donor?: { station: number; count: 1 | 2 }): number {
  const offer = districtActivityOffer(state, district)!;
  must(state, { type: 'bookDistrictActivity', district, mode, day: offer.day, donor });
  return offer.day;
}

/** 把时钟拨到 day 天的第 tick 步。 */
export function at(state: SimState, day: number, tick: number): void {
  state.step = day * DAY_STEPS + tick;
}

/** 今天东站两班车的订单，按出现的先后。 */
export function trainOrders(state: SimState): Order[] {
  const ids = campaignOf(state).districtActivity?.orderIds ?? [];
  return ids.map((id) => state.orders[id - state.orderBase]!);
}

/** 订单准时送到：下单后 60 步送达。 */
export function deliverOnTime(order: Order): void {
  deliverOrder(order, order.tOrder + 60);
}

/** 订单超时送到：下单后 4000 步才送达。 */
export function deliverLate(order: Order): void {
  deliverOrder(order, order.tOrder + 4000);
}

/** 订单退单。 */
export function cancelOrder(order: Order, at: number): void {
  order.status = OrderStatus.Cancelled;
  order.tCancel = at;
}

/** 已签约的团餐：从明天起每天出餐，开在第一家营业的店。返回店的编号。 */
export function signGroupMeal(state: SimState): number {
  const campaign = campaignOf(state);
  const line = campaign.business.lines[GROUP_MEAL_LINE]!;
  const shop = campaign.shopOpen.findIndex(Boolean);
  Object.assign(line, { phase: 'active', shop, startDay: 0, tier: 1 });
  return shop;
}
