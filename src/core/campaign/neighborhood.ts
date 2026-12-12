import { ANNIVERSARIES } from '../../content/anniversaries.ts';
import type { AnniversaryDecoration } from '../../content/anniversaries.ts';
import { isOriginalCity } from '../cities.ts';
import { DAY_STEPS } from '../constants.ts';
import { addOrder } from '../systems/orders.ts';
import type { Decoration, Order, SimState } from '../types.ts';
import { handbookAvailable, handbookDecorationUnlocked, handbookDecorationsUnlocked, isHandbookDecoration } from './handbook.ts';

/** 按片区星级解锁的装饰，下标决定星级门槛：第 i 种要 3 + i 星。信号旗和成就换来的三种装饰不在里面。 */
export const DECORATIONS = ['plants', 'lantern', 'awning'] as const;
export const REGULAR_TARGET = 8;
const REPEAT_TICK = 420;
const DAILY_REPEATS = 2;

export function isAnniversaryDecoration(value: Decoration): value is AnniversaryDecoration {
  return ANNIVERSARIES.some(item => item.id === value);
}

export function neighborhoodAvailable(state: SimState): boolean {
  return state.campaign !== null && (state.campaign.ending !== null || !isOriginalCity(state.config.city) && state.campaign.days.length >= 2);
}

/**
 * 营业满三十天也可在站点装上本局纪念品。
 * 成就换来的装饰不等结局，达成的项数够了就能装，结局之前也是一样。只有有成就的城市（原城）按成就算，水乡和山城只看第一条。
 */
export function decorationsAvailable(state: SimState): boolean {
  return (state.campaign?.days.length ?? 0) >= ANNIVERSARIES[0].day || neighborhoodAvailable(state) || (handbookAvailable(state) && handbookDecorationsUnlocked(state).length > 0);
}

export function canDecorate(state: SimState, station: number, decoration: Decoration): boolean {
  const building = state.stations[station];
  if (building === undefined || building.removed) return false;
  if (isAnniversaryDecoration(decoration)) {
    return ANNIVERSARIES.some(item => item.id === decoration && (state.campaign?.days.length ?? 0) >= item.day);
  }
  // 成就换来的装饰只看达成的项数，不看片区星级，也不等结局
  if (isHandbookDecoration(decoration)) return handbookDecorationUnlocked(state, decoration);
  if (decoration === 'none') return decorationsAvailable(state);
  if (!neighborhoodAvailable(state)) return false;
  const district = state.world.districts.findIndex((area) =>
    building.x >= area.x0 && building.x <= area.x1 && building.y >= area.y0 && building.y <= area.y1);
  // 信号旗不看星级：核心只要求装饰功能已开放，什么时候可以选由界面按挑战成绩决定
  if (decoration === 'flag') return true;
  const threshold = 3 + DECORATIONS.indexOf(decoration);
  const stars = state.campaign?.districts[district]?.star ?? 0;
  return stars >= threshold || state.campaign?.days.some((day) =>
    day.districts.some((row) => row.district === district && row.star >= threshold)) === true;
}

export function creditRegular(state: SimState, order: Order): void {
  const customers = state.campaign?.neighborhood;
  if (customers === undefined || order.line >= 0) return;
  let customer = customers.find((value) => value.building === order.building);
  if (customer === undefined) {
    customer = { building: order.building, shop: order.merchant, onTime: 0, repeats: 0 };
    customers.push(customer);
  }
  customer.onTime++;
  if (order.regular === true) customer.repeats++;
}

export function regularArrivals(state: SimState): void {
  const campaign = state.campaign;
  if (state.step % DAY_STEPS !== REPEAT_TICK || campaign?.neighborhood === undefined) return;
  if (state.config.orderEndStep !== null && state.step >= state.config.orderEndStep) return;
  const eligible = campaign.neighborhood.filter((entry) =>
    entry.onTime >= REGULAR_TARGET && campaign.shopOpen[entry.shop] === true);
  const start = Math.floor(state.step / DAY_STEPS) * DAILY_REPEATS;
  for (let i = 0; i < Math.min(eligible.length, DAILY_REPEATS); i++) {
    const entry = eligible[(start + i) % eligible.length];
    if (entry === undefined) continue;
    const order = addOrder(state, { building: entry.building, merchant: entry.shop, portion: 1, prepSteps: 35 });
    order.regular = true;
  }
}
