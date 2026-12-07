// 日结二选一的内容表 v1。只放数据，判断的函数在核心里（core/campaign/daily-reward.ts）。
// 每天日结时出两张卡，玩家挑一张，到第二天午高峰开始时生效，效果管到这一天结束。还没挑，午高峰开始时按第一张算。
// 四张卡的效果都是正的：挑哪张都不会让第二天变差。数值取四张卡的收入增益在同一个量级上，
// 运力紧张时借用无人机、飞行加速、交接加速更值，运力有余时午高峰加价更值。

export type DailyRewardKind = 'loan' | 'price' | 'speed' | 'handover';

/** 能出的卡，按这个顺序列出现在出得了的，再由种子和日期派生的随机数抽两张。 */
export const DAILY_REWARD_KINDS: readonly DailyRewardKind[] = ['loan', 'price', 'speed', 'handover'];

export const DAILY_REWARD_V1 = {
  /**
   * 从第几天的日结起出卡（游戏日，从 0 数起）。
   * 出卡太早会让钱来得早，大学城随之提前开通。开通后写字楼区掉过星的局变多。所以起始日定在开局阶段之后。
   */
  firstDay: 13,
  /** 借用无人机：借来几架。 */
  loanCount: 2,
  /** 借用无人机：自己的机队至少有几架才出这张卡。借来的不超过机队的八分之一，机队小时借两架的增益会比别的卡高出好几倍。 */
  loanMinFleet: 16,
  /** 午高峰加价：午高峰下单的订单金额乘这个数。 */
  priceFactor: 1.08,
  /** 飞行加速：飞行速度乘这个数。 */
  speedFactor: 1.1,
  /** 交接加速：起飞、降落、取餐、送达的用时乘这个数。 */
  handoverFactor: 0.65,
} as const;
