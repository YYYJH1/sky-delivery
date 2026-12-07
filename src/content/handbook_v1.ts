// 站长手册 v1：十二项可选目标的门槛，和达成之后解锁的屋顶装饰。
// 只放数据，判定的函数在核心里（campaign/handbook.ts），目标和装饰的名称在词表里。
// 手册只在原城的经营档里有，水乡的片区和业务不同，目标要另定。
// 判定用的都是核心已有的高峰小结记录、日结记录和经营状态，不改变订单、无人机和资金。
//
// 门槛用自动玩家校准：均衡玩法，每秒、每 6、15、30 分钟操作一次四种频率，各 50 个订单种子，打到结局之后。
// 十二项分在开局、中段、结局之后三段，每段四项，按每秒操作时达成时刻的中位数排列（游戏分钟，一倍速）：
//   开局  一场高峰没有超时和取消 18，一天准时送达 36，一次团餐全部准时 48，晚高峰准时率 66
//   中段  一天没有取消 78，一架无人机一天的单数 96，少量站点三个片区同时三星（只有操作少、建站慢的局达成），连续几天全天准时率 138
//   结局之后  午高峰准时率 153，签下的业务同时在三档 162，所有片区五星 180，一天的收入 210
// 每 30 分钟才操作一次的局，第一个游戏小时内最多达成一项。四种频率下，每一项都有九成以上的局达成，
// 例外是少量站点的一项：它要求不过度扩建，每秒操作的自动玩家总是建满，所以只有操作少的局偶尔达成。

/** 十二项目标的编号，也是它们在手册里排列的次序：开局、中段、结局之后各四项。 */
export const HANDBOOK_GOAL_IDS = [
  'cleanPeak',
  'onTimeDay',
  'groupMeal',
  'eveningOnTime',
  'noCancelDay',
  'droneDay',
  'fewStations',
  'steadyDays',
  'noonOnTime',
  'businessTier',
  'allFiveStars',
  'incomeDay',
] as const;

export type HandbookGoalId = (typeof HANDBOOK_GOAL_IDS)[number];

/** 解锁的屋顶装饰，依次对应每达成 goalsPerDecoration 项。 */
export const HANDBOOK_DECORATION_IDS = ['windsock', 'dovecote', 'clothesline'] as const;

export type HandbookDecoration = (typeof HANDBOOK_DECORATION_IDS)[number];

export interface HandbookV1 {
  /** 午高峰、晚高峰：一场的准时率不低于 pct，这一场来单不少于 minOrders。 */
  readonly noonOnTime: { readonly pct: number; readonly minOrders: number };
  readonly eveningOnTime: { readonly pct: number; readonly minOrders: number };
  /** 一场高峰没有一单超时或取消，这一场来单不少于 minOrders。 */
  readonly cleanPeak: { readonly minOrders: number };
  /** 一天没有取消，全天来单不少于 minOrders。 */
  readonly noCancelDay: { readonly minOrders: number };
  /** 一天准时送达的订单不少于 orders。 */
  readonly onTimeDay: { readonly orders: number };
  /** 一天的收入不少于 income。 */
  readonly incomeDay: { readonly income: number };
  /** 连续 days 天，每天完成的订单不少于 minOrders，准时率不低于 pct。 */
  readonly steadyDays: { readonly pct: number; readonly days: number; readonly minOrders: number };
  /** 前三个片区同时到 stars 星的那一刻，全城没有退回的站不超过 maxStations 个，起降点也算。 */
  readonly fewStations: { readonly stars: number; readonly maxStations: number };
  /** 一次团餐全部准时送达，这一次的团餐不少于 minOrders 单，试单不算。 */
  readonly groupMeal: { readonly minOrders: number };
  /** 签下的业务不少于 minSigned 份，并且同时都在 tier 档及以上。 */
  readonly businessTier: { readonly tier: number; readonly minSigned: number };
  /** 一架无人机一天送达的订单不少于 orders。 */
  readonly droneDay: { readonly orders: number };
  /** 结局之后，原城所有片区都到 star 星。 */
  readonly allFiveStars: { readonly star: number };
  /** 每达成 goalsPerDecoration 项，按 HANDBOOK_DECORATION_IDS 的次序解锁一种装饰。 */
  readonly goalsPerDecoration: number;
}

export const HANDBOOK_V1: HandbookV1 = {
  noonOnTime: { pct: 95, minOrders: 200 },
  eveningOnTime: { pct: 95, minOrders: 50 },
  cleanPeak: { minOrders: 15 },
  noCancelDay: { minOrders: 200 },
  onTimeDay: { orders: 75 },
  incomeDay: { income: 9000 },
  steadyDays: { pct: 85, days: 3, minOrders: 100 },
  fewStations: { stars: 3, maxStations: 4 },
  groupMeal: { minOrders: 1 },
  businessTier: { tier: 3, minSigned: 3 },
  droneDay: { orders: 25 },
  allFiveStars: { star: 5 },
  goalsPerDecoration: 4,
};
