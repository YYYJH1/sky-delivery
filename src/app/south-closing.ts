// 南岸收市用独立机队试排班。站位和赶集时段以外的订单不随玩家选择变化。
import { AFTERNOON_TEA_LINE, BUSINESS_V1, SOUTH_MARKET_FAIR, addOrder, orderPromiseSteps } from '../core/index.ts';
import { DELIVERY_PHASES, prepareOriginalShift } from './original-shift.ts';

export type ClosingGroup = 'near' | 'far' | 'east';
export type ClosingRoof = 'north' | 'south';
export type ClosingSlot = keyof typeof SOUTH_MARKET_FAIR.ticks;
type Kind = 'market' | 'ordinary' | 'tea';
interface Arrival { step: number; merchant: number; building: number; kind: Kind }

export const CLOSING = {
  roofs: { north: 16, south: 18 },
  ordinary: { near: { start: 1700, gap: 16 }, far: { start: 1300, gap: 18 }, east: { start: 1390, gap: 16 } },
  tea: BUSINESS_V1.lines[AFTERNOON_TEA_LINE]!.tick, clusterSteps: 50,
  ordinaryTarget: 10, ordinaryTotal: 12, teaTotal: 3, fleet: 4,
};

const GROUPS = {
  near: { stall: 28, market: [42, 43, 44, 45, 42, 43], ordinary: [42, 44, 43, 45], tea: [43, 42, 44] },
  far: { stall: 29, market: [48, 49, 46, 48, 49, 45], ordinary: [45, 48, 49, 46], tea: [49, 48, 46] },
  east: { stall: 29, market: [44, 47, 44, 47, 44, 47], ordinary: [42, 44, 45, 47], tea: [45, 43, 46] },
} as const;

function orders(group: ClosingGroup, slot: ClosingSlot): Arrival[] {
  const north = group !== 'far';
  const { start, gap } = CLOSING.ordinary[group];
  const { ticks, count, waveSize, waveEvery } = SOUTH_MARKET_FAIR;
  const { stall, market, ordinary, tea } = GROUPS[group];
  const traffic: Arrival[] = [];
  for (let i = 0; i < count; i++) traffic.push({
    step: ticks[slot] + Math.floor(i / waveSize) * waveEvery, merchant: stall, building: market[i]!, kind: 'market',
  });
  for (let i = 0; i < CLOSING.ordinaryTotal; i++) traffic.push({
    step: start + i * gap, merchant: north ? (i % 3 === 0 ? 29 : 28) : (i % 3 === 1 ? 30 : 31),
    building: ordinary[i % ordinary.length]!, kind: 'ordinary',
  });
  for (const building of tea) traffic.push({ step: CLOSING.tea, merchant: north ? 29 : 30, building, kind: 'tea' });
  return traffic.sort((a, b) => a.step - b.step);
}

function shift(roof: ClosingRoof) {
  return prepareOriginalShift({
    city: 'original', seed: 640, star: 3, select: 'deadline', zone: 'strict', budget: 0, startStep: 1200,
  }, [{ roof: CLOSING.roofs[roof], bays: CLOSING.fleet, drones: CLOSING.fleet, gate: 1 }], false);
}

/** 按真实地图的位置标记店铺和收货楼，楼号取南岸街市内的次序。 */
export function closingMap(group: ClosingGroup) {
  const world = shift('north').world;
  const arrivals = orders(group, 'early');
  return {
    stalls: [...new Set(arrivals.map(o => o.merchant))].map(id => world.merchants[id]!),
    homes: [...new Set(arrivals.map(o => o.building))].map(id => ({
      ...world.buildings[id]!, id, market: GROUPS[group].market.some(b => b === id), label: world.buildingsByDistrict[3]!.indexOf(id) + 1, count: arrivals.filter(o => o.building === id).length,
    })),
  };
}

export function runClosing(group: ClosingGroup, roof: ClosingRoof, slot: ClosingSlot, variant = 0) {
  const state = shift(roof);
  const traffic = orders(group, slot);
  let cursor = 0;
  // 普通单和赶集单的承诺期结束后再计分，下午茶单独统计。
  while (state.step < 2310) {
    while (traffic[cursor]?.step === state.step) {
      const { merchant, building, kind } = traffic[cursor++]!;
      const order = addOrder(state, {
        merchant, building, portion: 1, line: kind === 'tea' ? AFTERNOON_TEA_LINE : -1,
        prepSteps: 32 + ((building + merchant) * 7 + variant * 11) % 19,
      });
      if (kind === 'market') order.southMarketFair = true;
    }
    for (const phase of DELIVERY_PHASES) phase.run(state);
    state.step++;
  }
  const delivered = { market: 0, ordinary: 0, tea: 0 };
  const missed: Arrival[] = [];
  for (const [i, order] of state.orders.entries()) {
    const item = traffic[i]!;
    if (order.tDeliver >= 0 && order.tDeliver - order.tOrder <= orderPromiseSteps(order)) delivered[item.kind]++;
    else missed.push(item);
  }
  // 同一栋楼相邻 50 步内未准时最多的单。并列时先列最早一批。
  const cluster = missed.map(order => ({
    building: order.building, start: order.step,
    count: missed.filter(m => m.building === order.building && m.step >= order.step && m.step < order.step + CLOSING.clusterSteps).length,
  })).sort((a, b) => b.count - a.count)[0] ?? null;
  const met = delivered.market >= SOUTH_MARKET_FAIR.required && delivered.ordinary >= CLOSING.ordinaryTarget;
  return { group, roof, slot, ...delivered, cluster, met };
}

export type ClosingResult = ReturnType<typeof runClosing>;
