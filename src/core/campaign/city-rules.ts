// 各城经营规则的取用：片区的开通价格、显示条件、周末的来单倍数、同片区的店的权重倍数、店的菜品类别和结局要几个片区。
// 原城和水乡用 economy_v1、unlocks_v1、shop_kinds_v1 里的表，山城用 mountain_rules_v1 里的表。
// 原城和水乡的取值与山城的表分开，不用山城时每个数都取自它们自己的表。
import type { CityId } from '../../content/cities_v1.ts';
import { SOUTH_MARKET_LOCAL_BONUS } from '../../content/districts_v1.ts';
import { ECONOMY_V1, SOUTH_MARKET_OPEN_PRICE } from '../../content/economy_v1.ts';
import {
  MOUNTAIN_DISTRICT_OPEN_PRICE, MOUNTAIN_ENDING_STAR, MOUNTAIN_LOCAL_BONUS, MOUNTAIN_SHOP_DISH_KINDS, MOUNTAIN_SHOW, MOUNTAIN_SUMMIT_WEEKEND,
} from '../../content/mountain_rules_v1.ts';
import { STARS_V1 } from '../../content/stars_v1.ts';
import { SHOP_DISH_KINDS_V1 } from '../../content/shop_kinds_v1.ts';
import type { DishKind } from '../../content/shop_kinds_v1.ts';
import { UNLOCKS_V1 } from '../../content/unlocks_v1.ts';
import { isOriginalCity, mapForCity } from '../cities.ts';
import type { SimState } from '../types.ts';
import { DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET, SAME_DISTRICT_BONUS } from '../world.ts';
import { EAST_STATION_OPEN_PRICE } from './east-station.ts';

/** 开通一个片区的价格。原城的南岸街市和东站街区有自己的价格。 */
export function districtOpenPrice(city: CityId | undefined, district: number): number {
  if (city === 'mountain') return MOUNTAIN_DISTRICT_OPEN_PRICE[district] as number;
  if (isOriginalCity(city) && district === DISTRICT_EAST_STATION) return EAST_STATION_OPEN_PRICE;
  if (isOriginalCity(city) && district === DISTRICT_SOUTH_MARKET) return SOUTH_MARKET_OPEN_PRICE;
  return ECONOMY_V1.districtOpenPrice[district] as number;
}

/** 片区的显示条件：片区 district 在片区 after 达到 star 星时显示。 */
export function showRules(city: CityId | undefined): readonly { district: number; after: number; star: number }[] {
  return city === 'mountain' ? MOUNTAIN_SHOW : UNLOCKS_V1.show;
}

/** 山顶景区的周末：天数从 0 数起，每 period 天里的第 days 里的几天来单乘 multiplier。其他城和其他片区是 1。 */
export function weekendMultiplier(city: CityId | undefined, district: number, day: number): number {
  const rule = MOUNTAIN_SUMMIT_WEEKEND;
  if (city !== 'mountain' || district !== rule.district) return 1;
  return (rule.days as readonly number[]).includes(day % rule.period) ? rule.multiplier : 1;
}

/** 抽店时同片区的店的权重倍数。原城的南岸街市和山城的各片区有自己的倍数，其余是 SAME_DISTRICT_BONUS。 */
export function sameDistrictBonus(city: CityId | undefined, district: number): number {
  if (city === 'mountain') return MOUNTAIN_LOCAL_BONUS[district] ?? SAME_DISTRICT_BONUS;
  return isOriginalCity(city) && district === DISTRICT_SOUTH_MARKET ? SOUTH_MARKET_LOCAL_BONUS : SAME_DISTRICT_BONUS;
}

/** 一家店的菜品类别，按这座城的店的下标取。 */
export function shopDishKind(city: CityId | undefined, shop: number): DishKind | undefined {
  return city === 'mountain' ? MOUNTAIN_SHOP_DISH_KINDS[shop] : SHOP_DISH_KINDS_V1[shop];
}

/** 结局要各个片区都到的星级：山城取自己的表，原城和水乡是 STARS_V1.endingStar。 */
export function endingStar(city: CityId | undefined): number {
  return city === 'mountain' ? MOUNTAIN_ENDING_STAR : STARS_V1.endingStar;
}

/** 结局要几个片区都到结局的星级：山城是全部四个，原城和水乡是前三个。 */
export function endingDistrictCount(state: SimState): number {
  return state.config.city === 'mountain' ? mapForCity(state.config.city).districts.length : DISTRICT_SOUTH_MARKET;
}
