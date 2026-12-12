// 开班前的时段练习。只改原订单的下单步，保留商户、目的地、分量和备餐时长。
import { touchesRestrictedArea } from '../core/index.ts';
import type { SimState } from '../core/index.ts';
import type { ChallengeArrival } from './challenge-traffic.ts';
import { TWIN_FERRIES_BATCH_ORDERS } from './challenge-traffic.ts';
import { TWIN_FERRIES_SHOPS } from './twin-ferries.ts';

export type ShiftPractice = 'rainEarly' | 'rainLate' | 'nightClose' | 'plazaExit' | 'westFirst' | 'eastFirst' | 'ferryReturn';

// 双渡口开班于 15:30。渡口的十二单先出，16:06 起每隔五分钟来一张回程单。
export const FERRY_RETURN_TICK = 180;

export function shiftPractices(id: string): readonly ShiftPractice[] {
  switch (id) {
    case 'valley-night': return ['nightClose', 'rainEarly', 'rainLate'];
    case 'plaza-ground': return ['plazaExit'];
    case 'twin-ferries': return ['westFirst', 'eastFirst', 'ferryReturn'];
    default: return [];
  }
}

/** 时间相对开班。按原表顺序给每一波排时间，同步到达时沿用原来的先后。 */
export function practiceTraffic(state: SimState, key: ShiftPractice, original: readonly ChallengeArrival[]): ChallengeArrival[] {
  if (key === 'rainEarly' || key === 'rainLate') return original.slice();
  let inside = 0;
  let outside = 0;
  const lateEast = [507, 542, 710, 795];
  return original.map(([tick, shop, home, ...rest], i): ChallengeArrival => {
    let at = tick;
    if (key === 'nightClose') {
      // 夜市三家摊位共十单。东坡前四单照旧，后四单在 18:50 解除限飞后下单。
      if (touchesRestrictedArea(state, { merchant: shop, building: home })) at = 425 + inside++ * 8;
      else if (state.world.buildings[home]!.district === 2) at = lateEast[outside++ - 4] ?? tick;
    } else if (key === 'plazaExit') {
      // 第 500 步解禁。广场内十单挤在散场前二十分钟，随后十二张区外单接连到达。
      if (touchesRestrictedArea(state, { merchant: shop, building: home })) at = 400 + Math.floor(95 * inside++ / 9);
      else if (tick > 500) at = 505 + 12 * outside++;
    } else if (key === 'ferryReturn' && i >= TWIN_FERRIES_BATCH_ORDERS) {
      at = FERRY_RETURN_TICK + (i - TWIN_FERRIES_BATCH_ORDERS) * 25;
    } else if (i < TWIN_FERRIES_BATCH_ORDERS) {
      if (key === 'westFirst' && shop === TWIN_FERRIES_SHOPS.east) at += 15;
      if (key === 'eastFirst' && shop === TWIN_FERRIES_SHOPS.west) at += 75;
    }
    return [at, shop, home, ...rest];
  }).sort((a, b) => a[0] - b[0]);
}
