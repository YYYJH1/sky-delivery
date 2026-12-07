// 经营模式里地面配送测试共用的小工具：一张长方形环路的内容表，和把它接在原城经营状态上的函数。
import { DAY_STEPS, addOrder, attachCampaignGround, step } from '../src/core/index.ts';
import type { CityGroundV1, Order, SimState } from '../src/core/index.ts';
import { quietState, withMoney } from './campaign-helpers.ts';

/** 每天的限飞时段：天内第 1000 到 1600 步，60 秒，留出布置订单的时间。 */
export const WINDOW = { start: 1000, end: 1600 } as const;

/**
 * 长方形环路，长 330、宽 220，和 tests/ground-helpers.ts 的 RECT 相同：
 * 0 号节点（0, 0），1 号节点（330, 0）挨着店 0，2 号节点（330, 220）挨着楼 0，3 号节点（0, 220）挨着店 1 和楼 1。
 * 限飞区盖住 (330, 220) 的楼 0，也就是 2 号节点：限飞时只有车送得进去。
 * 地面站可以建在 0 号和 3 号节点，最多 2 座，每座放 2 辆车。建站和原城的开局片区（片区 0）挂钩，片区一开始就是开通的。
 */
export const GROUND_TABLE: CityGroundV1 = {
  roads: {
    nodes: [
      { x: 0, y: 0 },
      { x: 330, y: 0, shops: [0] },
      { x: 330, y: 220, buildings: [0] },
      { x: 0, y: 220, shops: [1], buildings: [1] },
    ],
    edges: [{ a: 0, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 3 }, { a: 3, b: 0 }],
  },
  rules: { district: 0, stationNodes: [0, 3], stationPrice: 200, maxStations: 2, vehiclePrice: 120, vehicleSlots: 2, vehicleCapacity: 2 },
  airspace: { x0: 280, y0: 170, x1: 380, y1: 270, ...WINDOW },
};

export interface CampaignGround {
  /** 无人机停在哪：near 在地面站旁（0, 0），far 在很远的地方（1500, 1500），缺省 far，这样车预计比无人机早到。 */
  drone?: 'near' | 'far';
  table?: CityGroundV1;
  /** 给不给钱，缺省给很多。 */
  money?: number | null;
  /** 各项开放全部打开，缺省是。 */
  unlocked?: boolean;
}

/**
 * 原城的经营状态，不产生订单，开局已经结束。店 0、1 和楼 0、1 挪到环路上，站和无人机停在 drone 指定的位置，
 * 内容表（缺省 GROUND_TABLE）接在状态上，还没有地面站，也没有车。
 */
export function groundCampaign(options: CampaignGround = {}): SimState {
  const { drone = 'far', table = GROUND_TABLE, money = 1_000_000, unlocked = true } = options;
  const state = quietState({ rules: { select: 'fifo', zone: 'global', pool: 'any' }, capacity: 2 }, unlocked);
  if (money !== null) withMoney(state, money);
  Object.assign(state.world.merchants[0]!, { x: 330, y: 0 });
  Object.assign(state.world.merchants[1]!, { x: 0, y: 220 });
  Object.assign(state.world.buildings[0]!, { x: 330, y: 220 });
  Object.assign(state.world.buildings[1]!, { x: 0, y: 220 });
  const home = drone === 'far' ? { x: 1500, y: 1500 } : { x: 0, y: 0 };
  Object.assign(state.stations[0]!, home);
  for (const d of state.drones) Object.assign(d, home);
  attachCampaignGround(state, table);
  return state;
}

/** 推进到第 target 步（状态里的 step 等于 target）。 */
export function runTo(state: SimState, target: number): void {
  while (state.step < target) step(state);
}

/** 第 day 天（从 0 数起）的第 tick 步。 */
export function at(day: number, tick: number): number {
  return day * DAY_STEPS + tick;
}

export interface OrderOn {
  merchant?: number;
  building?: number;
  portion?: number;
  prep?: number;
}

export function orderOn(state: SimState, spec: OrderOn = {}): Order {
  return addOrder(state, { merchant: spec.merchant ?? 0, building: spec.building ?? 0, portion: spec.portion ?? 1, prepSteps: spec.prep ?? 0 });
}
