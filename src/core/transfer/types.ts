// 中转站的状态类型。状态是可以直接 JSON 序列化的普通对象：没有类实例、函数、Infinity、NaN 和 undefined。
import type { Purchase } from '../types.ts';

/** 中转站可以建在哪里：地图上的一个坐标。 */
export interface TransferSpot {
  readonly x: number;
  readonly y: number;
}

/**
 * 一座中转站：只有充电位的小平台，不停飞机，不算停机位。
 * 回站的电量不够的飞机先飞到这里补电，补到够飞回站并留出保留的电量，再飞回站。充电位满了，飞机在旁边落地排队，排队不耗电。
 */
export interface TransferStation {
  /** 编号，等于它在 TransferState.stations 里的下标。退回之后编号也不回收。 */
  id: number;
  x: number;
  y: number;
  /** 充电位数：同时能补电的飞机数。 */
  slots: number;
  /** 在旁边落地、等充电位的飞机（编号），先到先办。 */
  queue: number[];
  /** 经营模式里玩家建的站：建在 rules.spots 的哪一处。沙盒里直接给坐标的站没有这一项。 */
  spot?: number;
  /** 经营模式里玩家建的站：建的那一天和实付的钱，当天可以原价退回。沙盒里的站没有这一项。 */
  built?: Purchase;
  /** 已退回：编号不回收，不接飞机，不画出来。 */
  removed?: true;
  /** 这座站在 day 这一天里接到的补电次数：飞机每飞到一次记一次，不管有没有排队。没有飞机来过的站没有这一项，隔天第一次有飞机来时从 1 重新记。 */
  visits?: { day: number; count: number };
}

/**
 * 经营模式里玩家建中转站的规则，由城市的内容表给出，创建时放进状态。沙盒里的中转站没有这一项，玩家不能增减。
 */
export interface TransferRules {
  /** 中转站所在的片区：这个片区没有开通时不能建站。 */
  district: number;
  /** 可以建中转站的候选位置。 */
  spots: readonly TransferSpot[];
  /** 建一座中转站的价格。 */
  price: number;
  /** 每座中转站的充电位数。 */
  slots: number;
  /** 最多几座中转站。 */
  maxStations: number;
}

export interface TransferState {
  stations: TransferStation[];
  /** 玩家建站的规则。没有这一项的状态里，中转站由调用的代码直接给出，玩家不能增减。 */
  rules?: TransferRules;
}
