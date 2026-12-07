// 日结二选一生效之后的几个读数。下单、飞行、起降动作和派单每步都要问一遍，所以只读状态，不引用站点和订单模块。
// 没有开通这项内容的状态（campaign.dailyReward 缺省）、还没到午高峰、已经过了当天，读出来都是「没有变化」。
import { DAILY_REWARD_V1 } from '../../content/daily_reward_v1.ts';
import type { DailyRewardKind } from '../../content/daily_reward_v1.ts';
import { DAY_STEPS, NOON_WINDOW } from '../constants.ts';
import type { SimState } from '../types.ts';

/** 现在生效的那张卡：午高峰开始之后、这一天结束之前，并且这一天出过卡、已经选定。 */
export function activeRewardKind(state: SimState): DailyRewardKind | null {
  const reward = state.campaign?.dailyReward;
  if (reward === undefined || !reward.locked || reward.choice === null) return null;
  if (Math.floor(state.step / DAY_STEPS) !== reward.day) return null;
  return reward.cards[reward.choice] ?? null;
}

/** 这张订单的金额倍数：午高峰加价那天，午高峰下单的订单乘 DAILY_REWARD_V1.priceFactor，其余是 1。 */
export function rewardAmountFactor(state: SimState, tOrder: number): number {
  if (activeRewardKind(state) !== 'price') return 1;
  const tick = tOrder - Math.floor(state.step / DAY_STEPS) * DAY_STEPS;
  return tick >= NOON_WINDOW.start && tick < NOON_WINDOW.end ? DAILY_REWARD_V1.priceFactor : 1;
}

/** 飞行速度的倍数：飞行加速那天午高峰开始之后是 DAILY_REWARD_V1.speedFactor，其余是 1。 */
export function rewardSpeedFactor(state: SimState): number {
  return activeRewardKind(state) === 'speed' ? DAILY_REWARD_V1.speedFactor : 1;
}

/** 起飞、降落、取餐、送达用时的倍数：交接加速那天午高峰开始之后是 DAILY_REWARD_V1.handoverFactor，其余是 1。 */
export function rewardHandlingFactor(state: SimState): number {
  return activeRewardKind(state) === 'handover' ? DAILY_REWARD_V1.handoverFactor : 1;
}

/** 到了收回时候的借用无人机的编号。没有时为 null，派单每轮都问，没有时不分配集合。 */
export function retiringLoans(state: SimState): ReadonlySet<number> | null {
  if (state.campaign?.dailyReward === undefined) return null;
  let ids: Set<number> | null = null;
  for (const d of state.drones) {
    if (d.removed || d.loan !== 'retiring') continue;
    ids ??= new Set<number>();
    ids.add(d.id);
  }
  return ids;
}
