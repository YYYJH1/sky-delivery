// 自动购买脚本的主体：五种固定的玩法，一局的运行，节奏节点的提取。
// 它只用核心的命令，像玩家一样操作：开局点击五张订单，调度台开放后换卡，有钱就买东西，建站，开通片区。
// 没有随机数，也不读时钟，一局的结果完全由订单种子和玩法决定。汇总表在 autoplay-summary.ts，命令行和线程池在 autoplay.ts。
//
// 一局的流程：每一步先替玩家点击开局的订单（出现一秒之后，与 tools/campaign.ts 相同），
// 每隔一秒（10 步）做一次决定：先换卡，再买东西。决定都在两步之间做，不改变核心的任何规则。
// 一局默认玩 40 个游戏日（240 分钟，一倍速），足够看清三个片区全部四星的结局。到不了结局的局，结局的节点记为没有到达。
//
// 买东西的办法是一张按优先级排好的购物清单，每次决定只看清单上第一个「现在可以买」的东西。
// 可以买是指除了钱之外的条件都满足（价签开放、片区开通、屋顶有空、没到上限）。钱够就买，钱不够就等着攒，
// 不去买清单后面更便宜的东西。这和一个盯着下一个目标的玩家一样。每次买东西记下和上一次购买的间隔，
// 以及这段间隔里有多少时间是在等钱（第一个可以买的东西买不起）。
//
// ---- 五种玩法 ----
//
// 1 均衡（balanced）。一个合理的玩家。
//   换卡：「调度策略」一栏开放后换成「时限优先」。有两座以上的站之后，「协同策略」换成「延迟支援」。
//   开通写字楼区之后分成午晚两套，「{片区}优先」随写字楼区的开通一起开放。午高峰那套的「调度策略」换成「写字楼区优先」，
//   直到写字楼区到了结局的星级（四星）：那之后再优先它，只是把老街和大学城的订单排到后面，换回「时限优先」，掉回四星以下时再换成「写字楼区优先」。
//   晚高峰那套保持「时限优先」。
//   大学城开通以后，午高峰写字楼区忙，晚高峰大学城忙，不忙的那一头的站里有飞机空着。
//   所以大学城建好第一座站、三个片区各有一座站之后，「协同策略」从「延迟支援」换成「全站协同」，空着的飞机不用等 10 秒。
//   晚高峰那套的「调度策略」仍是「时限优先」：大学城的订单占晚高峰的多数，再优先它就是把别的片区的订单排到后面。
//   不选「老街优先」和「大学城优先」，也不选「短程优先」。
//   买东西，按下面的优先级：
//   甲 开通写字楼区：老街三星之后显示，价格取内容表。新片区是眼前的目标，排在扩建之前，所以攒钱的时候不买别的。
//      写字楼区四星之后显示大学城，同样开通，规则相同，价格取内容表。
//   乙 写字楼区开通后，在写字楼区建第一座站。选址取到本片区已开张的店和本片区的楼平均距离之和最小的一块，不选小屋顶（有中、大屋顶时）。
//      大学城开通后，在大学城建第一座站，选址办法相同，排在写字楼区的第一座站之后。
//   丙 添飞机和停机位：有空停机位的站里，飞机最少的那一座添飞机（并列取编号小的）。所有站的停机位都占满了，
//      而且没到屋顶的上限，就在飞机最少的站加一个停机位，下一次决定再添飞机。
//   丁 屋顶放满之后，在双层货箱、起降口升级、建新站之间选，看最近一场高峰小结的主句：
//      「订单主要在等飞机」先买双层货箱，再建新站，再升起降口。
//      「订单主要在等起降口」先升起降口，再建新站，再买双层货箱。升哪座站：小结的附加句点名等待起飞或等待降落的站，
//      没有点名取上一场小结里有无人机排队的时间占比最大的站，没有各站的记录时取飞机最多的站，都要没到 3 级。
//      「订单主要花在路上」先建新站，再买双层货箱，再升起降口。其余的主句按双层货箱、新站、起降口的顺序。
//      新站建在已开通的片区里，优先选还没有站的片区，其次站最少的片区，选址办法同乙。
//   不买就近降落。它是可以买的改装之一，但这五种玩法的目标是看扩建和换卡的节奏，所以所有玩法都不买它。
// 2 只扩建一座站（singleStation）。只在第一座站上买飞机、停机位、起降口升级和双层货箱，从不建第二座站，会开通写字楼区和大学城。
//   换卡和均衡相同，只是只有一座站，所以「协同策略」不会开放。
// 3 全程不换策略卡（noCards）。从不下换卡的命令，策略卡一直是开局的「先到先送」「全站协同」「单独配送」，其余同均衡。
//   买下双层货箱时，核心会自动把「合单策略」从「单独配送」换成「顺路合并」，这不算玩家换卡（见 campaign/rulesets.ts），所以这一栏会变。
// 4 只买飞机（dronesOnly）。只买飞机和放下这些飞机必须的停机位，不建站，不升起降口，不买货箱，换卡和均衡相同。
//   开通写字楼区和大学城不算「买其他」：它们是片区的开通，不是对运力的投入，不开通就无法继续往前走。
// 5 不操作（idle）。点完开局的五张订单之后什么也不做，作为参照。
//
// ---- 山城 ----
// 山城（city 为 mountain）里均衡和全程不换卡两种玩法在上面的清单之外，多做下面几件事。其余玩法（只扩建一座站、只买飞机、不操作）不建谷地和东坡的站，用不上它们。
//   甲 谷地建站是配送车的底座：谷地有了第一座普通站之后，在环路上挂着的店和楼最多的路口建一座车库，买满两辆车。
//      谷地最近一天的准时率不到 90% 时，再建第二座车库，也买满两辆车。
//   乙 东坡开通并建了站之后，东坡最近一天的退单率不低于四星线（4%）时，按顺序补一样办法：第一座充电站（便宜、早期），第一架货运无人机（贵、中期），
//      第二座充电站，就近降落，长续航电池，第二架货运无人机。
//      充电站建在离东坡站最近的空位上。货运无人机放进西坡最后建的那座站（跨谷单从西坡的店出发），没有两个空停机位时先加停机位。
//      每补一样，隔两个游戏日再看，让日结的统计看得到效果。东坡的退单率低于四星线之后不再补。
//      钱够了（余额不少于货运无人机价格的三倍）也买货运无人机，不看退单率。
//   丙 站位按片区留：谷地、东坡、山顶景区各留一座普通站的名额，名额用完之前不在别处建第二座站。
//      东坡开通并建了站之后，西坡再建第二座站（跨谷单从西坡的店出发，要有足够的飞机），有名额才建。
//      新片区建了第一座站之后，先给它配到 4 架本地飞机，再看别的购买。
//   丁 货运无人机的两个停机位：东坡有了站、货运无人机开放、一架也没买过、东坡还没到四星时，放货运无人机的那座站留着两个停机位不放普通无人机
//      （买飞机、加停机位和采购员的目标都按这个数留）。
// PlayOptions 的 skipMethods 让自动玩家不用其中几样办法（甲的车库和车、乙的充电站、就近降落、货运无人机和长续航电池、丙的西坡第二座站），核对各样办法的作用时用。
import { createPlay } from '../src/app/play.ts';
import { ECONOMY_V1 } from '../src/content/economy_v1.ts';
import type { CityId } from '../src/content/cities_v1.ts';
import { STARS_V1 } from '../src/content/stars_v1.ts';
import { DroneState, FLEET_UPGRADES_V1, GROUP_MEAL_LINE, OrderStatus, LANDING_PADS_V1, applyCommand, cargoAvailable, endingStar, isOriginalCity, businessMaxTier, businessShopSeconds, createState, enableDailyRewards, EVENING_WINDOW, fleetBayUnits, fleetOf, fleetUpgradeLevel, groundStationAt, hashState, isLandingPad, isUnlocked, landingPadCount, landingPadFleetPrice, landingPadLimit, landingPadPrice, liveGroundStations, maxStationsOf, openEarlyDays, mechanicAvailable, milestoneOptions, NOON_WINDOW, orderById, procurementAvailable, quoteCommand, regularStationCount, ruleOpen, stationBayCap, stationCount, step, transferStationAt, transferStationCount, vehiclesOf, DAY_STEPS, mapForCity } from '../src/core/index.ts';
import type { BusinessDayRecord, CampaignState, Command, CommandResult, Order, PeakRecord, RuleColumn, RuleSet, SimState, Station } from '../src/core/index.ts';

// ---- 常量 ----

/** 每局默认运行的游戏日数：40 天，一倍速 240 分钟。结局的目标是 2 到 3 小时，再留一个小时，晚到的局也能看见。 */
export const DEFAULT_DAYS = 40;
/** 开局订单出现之后脚本隔多少步点击，与 tools/campaign.ts 的默认值相同（1 秒）。 */
export const CLICK_DELAY = 10;
/** 每隔多少步做一次决定（1 秒）。 */
export const DECIDE_EVERY = 10;
/** 一次决定里最多连买几样（添一个停机位之后马上添飞机）。 */
const MAX_BUYS_PER_DECISION = 12;

const OLD = 0;
const OFFICE = 1;
const CAMPUS = 2;
/** 山城的第四个片区山顶景区。原城的片区 3 是南岸街市，不在自动玩家的开通清单里。 */
const SUMMIT = 3;

export type PolicyId = 'balanced' | 'singleStation' | 'noCards' | 'dronesOnly' | 'idle';
export const POLICY_IDS: readonly PolicyId[] = ['balanced', 'singleStation', 'noCards', 'dronesOnly', 'idle'];

interface BuyFlags {
  drone: boolean;
  bay: boolean;
  station: boolean;
  gate: boolean;
  box: boolean;
  district: boolean;
}

export interface PolicySpec {
  id: PolicyId;
  name: string; // 汇总表里的名称
  cards: boolean; // 会不会换策略卡
  buys: BuyFlags;
}

const ALL_BUYS: BuyFlags = { drone: true, bay: true, station: true, gate: true, box: true, district: true };

export const POLICIES: Readonly<Record<PolicyId, PolicySpec>> = {
  balanced: { id: 'balanced', name: '均衡', cards: true, buys: ALL_BUYS },
  singleStation: { id: 'singleStation', name: '只扩建一座站', cards: true, buys: { ...ALL_BUYS, station: false } },
  noCards: { id: 'noCards', name: '全程不换卡', cards: false, buys: ALL_BUYS },
  dronesOnly: { id: 'dronesOnly', name: '只买飞机', cards: true, buys: { drone: true, bay: true, station: false, gate: false, box: false, district: true } },
  idle: { id: 'idle', name: '不操作', cards: false, buys: { drone: false, bay: false, station: false, gate: false, box: false, district: false } },
};

// ---- 节点 ----

/** 节奏目标里要记录的节点，加上几个帮助看懂的附加节点。值是第一次发生的步，一局里没有发生为 null。 */
export const MAIN_NODES = [
  'firstPurchase',
  'oldStreet2',
  'oldStreet3',
  'officeShown',
  'secondStation',
  'firstChoice',
  'office3',
  'campusShown',
  'campusOpened',
  'campus3',
  'campus4',
  'ending',
] as const;
export const EXTRA_NODES = ['selectOpen', 'selectSet', 'officeOpened', 'doubleBoxOpen', 'firstGate', 'oldStreet4', 'office4'] as const;
export type MainNodeId = (typeof MAIN_NODES)[number];
export type ExtraNodeId = (typeof EXTRA_NODES)[number];
export type NodeId = MainNodeId | ExtraNodeId;

export interface NodeInfo {
  id: NodeId;
  label: string;
  /** 目标区间，一倍速的分钟。附加节点和没有目标的节点为 null */
  target: readonly [number, number] | null;
  targetText: string;
}

export const NODE_INFO: readonly NodeInfo[] = [
  { id: 'firstPurchase', label: '第一次购买', target: [6, 8], targetText: '6 到 8' },
  { id: 'oldStreet2', label: '老街二星', target: [5.5, 6.5], targetText: '约 6' },
  { id: 'oldStreet3', label: '老街三星', target: [11.5, 12.5], targetText: '约 12' },
  { id: 'officeShown', label: '写字楼区显示', target: [11.5, 12.5], targetText: '约 12' },
  { id: 'secondStation', label: '第二座站建成', target: [15, 20], targetText: '15 到 20' },
  // 双层货箱随价签开放（内容版本 6）以后，价签出现的那一刻（第一天结束，约 6 分钟）就要在双层货箱、加停机位和添飞机之间比较，所以目标取约 6 分钟。
  // 原来的 15 到 25 分钟对应「第一次在扩建老站和建新站之间选择」，那一刻现在由上面「第二座站建成」一行单独看。
  { id: 'firstChoice', label: '第一个需要比较的购买选择', target: [5.5, 6.5], targetText: '约 6' },
  { id: 'office3', label: '写字楼区三星', target: [45, 60], targetText: '45 到 60' },
  { id: 'campusShown', label: '大学城显示（写字楼区四星）', target: null, targetText: '' },
  { id: 'campusOpened', label: '大学城开通', target: null, targetText: '' },
  { id: 'campus3', label: '大学城三星', target: null, targetText: '' },
  { id: 'campus4', label: '大学城四星', target: null, targetText: '' },
  { id: 'ending', label: '三个片区全部四星（结局）', target: [120, 180], targetText: '120 到 180' },
  { id: 'selectOpen', label: '（附）「调度策略」一栏开放', target: null, targetText: '' },
  { id: 'selectSet', label: '（附）第一次换卡', target: null, targetText: '' },
  { id: 'officeOpened', label: '（附）开通写字楼区', target: null, targetText: '' },
  { id: 'doubleBoxOpen', label: '（附）双层货箱开放', target: null, targetText: '' },
  { id: 'firstGate', label: '（附）第一次买起降口升级', target: null, targetText: '' },
  { id: 'oldStreet4', label: '（附）老街四星', target: null, targetText: '' },
  { id: 'office4', label: '（附）写字楼区四星', target: null, targetText: '' },
];

/** 一步对应的一倍速分钟数：一步 0.1 秒。 */
export function stepsToMinutes(steps: number): number {
  return steps / 600;
}

// ---- 一局的记录 ----

export interface PurchaseRecord {
  step: number;
  type: string;
  /** 站号、屋顶编号、片区编号或全机队改装的等级。其余为 null。 */
  target: number | null;
  price: number;
  /** 与上一次购买相隔的步数，第一次购买从第 0 步算起 */
  gap: number;
  /** 这段间隔里，清单上第一个可以买的东西买不起的步数，也就是在攒钱的时间 */
  saving: number;
  balance: number; // 买完之后的余额
  automatic?: true;
}

export interface DayLine {
  district: number;
  star: number; // 日结之后
  n: number; // 最近两天完成的订单数
  onTimePct: number | null;
  cancelPct: number | null;
  kind: string;
}

export interface DayOut {
  day: number; // 从 1 数起
  balance: number; // 这一天最后一步结束时的余额（日结之前）
  income: number; // 这一天送达的订单进账
  spent: number; // 这一天买东西花的钱
  lines: DayLine[]; // 日结之后各开通片区的星级、最近两天的准时率和退单率
  business?: BusinessDayRecord[];
  stations: number; // 日结时没退回的站数
  drones: number; // 日结时的飞机数
  bays: number; // 日结时的停机位总数
  ordered: number; // 这一天下单的订单数，取自日结记录
  onTime: number; // 这一天有结果的订单里准时送达的
  resolved: number; // 这一天有结果的订单数：准时、超时和退单合计
  noonParked: number | null; // 这一天午高峰小结里机队时间停放的百分数，没有小结或没有无人机时为 null
}

export interface CrossRiver {
  /** 开通写字楼区的步 */
  openStep: number;
  /** 开通之后第 1 到 5 个 3600 步里，送往写字楼区的订单数，和其中来自老街的店的订单数 */
  orders: number[];
  fromOld: number[];
}

/**
 * 每个游戏日里，午高峰和晚高峰的下单时段内下单的订单数，按送往的片区分。
 * noon[天][片区]，天从 0 数起，片区的编号与地图一致：0 老街，1 写字楼区，2 大学城。包括退单的订单。
 */
export interface PeakOrders {
  noon: number[][];
  evening: number[][];
}

/**
 * 小结的对照：每场高峰比按开局的卡多准时的单数，按小结生成的先后排，没有对照的场为 null，另有有对照的场数和多准时的总数。
 * 只在玩的时候要求了对照才有，见 PlayOptions 的 shadow。
 */
export interface ShadowStat {
  compared: number;
  total: number;
  gains: (number | null)[];
}

export interface RunRecord {
  policy: PolicyId;
  seed: number;
  days: number;
  nodes: Record<NodeId, number | null>;
  daily: DayOut[];
  peakOrders: PeakOrders;
  purchases: PurchaseRecord[];
  /** 换卡的命令成功了几次（核心自动换的不算） */
  cardChanges: number;
  maxGap: number; // 最长的购买间隔，步，没有购买为 0
  maxSaving: number; // 最长的攒钱时间，步
  crossRiver: CrossRiver | null;
  final: { money: number; spent: number; stars: number[]; open: boolean[]; stations: number; drones: number; bays: number; rules: { select: string; zone: string; pool: string } };
  shadow?: ShadowStat;
  expansion?: { milestones: number; claimed: number; pending: number; firstUnlock: Record<string, number> };
  /** 山城才有：几样办法的使用量，整局合计。送达的订单里，配送车送的、货运无人机送的，以及飞机到充电站充电的次数 */
  mountain?: MountainUse;
  /** 按试玩版运行（SKY_DEMO=1）才有：试玩在哪一次日结结束，记那次日结的步，没有走到为 null */
  demoEnd?: number | null;
  hash: string;
}

export interface MountainUse {
  vehicleOrders: number;
  cargoOrders: number;
  transferVisits: number;
  /** 结局之前做过几次决定，其中几次什么也没买、也没有在攒钱，手上的钱却不少于 IDLE_MONEY：钱堆着没东西买 */
  decisions: number;
  idleDecisions: number;
  /** 空转的决定出现在哪些游戏日（从 1 数起）：下标是游戏日，值是那一天空转的次数 */
  idleByDay: number[];
}

/** 一次决定里什么也没买、也没有要攒的东西时，手上的钱不少于这个数才算堆着。 */
export const IDLE_MONEY = 300;

/** 午晚两套策略里「调度策略」各选哪张卡，用来比较换卡的价值。写字楼区开通之后才分成两套，没开放的卡先用「时限优先」。 */
export interface SelectCards {
  noon: string;
  evening: string;
}

export interface PlayOptions {
  city?: CityId;
  /** 使用新开业经营档的基础飞行速度。缺省保留历史对照速度。 */
  newCareer?: boolean;
  days?: number;
  clickDelay?: number;
  decideEvery?: number;
  /** 覆盖「调度策略」的选法，缺省按各玩法的规则选。只对会换卡的玩法起作用 */
  selectCards?: SelectCards;
  /** 测试用：开局多给的钱，缺省 0 */
  startMoney?: number;
  /** 核对工具需要完整订单历史时可以开启。节奏表在每天结束时累计，不依赖历史保留。 */
  keepHistory?: boolean;
  /** 均衡和全程不换卡的玩法怎样招募机务员、购买全机队改装。缺省不买，打开 expanded 时缺省为 staged：大学城开通之前只买到一级。 */
  maintenance?: MaintenancePolicy;
  /** 让均衡和全程不换卡的玩法也建起降点、招采购员、给业务改档、领阶段奖励。 */
  expanded?: boolean;
  /** 原城是否在开通前攒够起降点和机队的钱。两条路线开通后都先补本地机队。 */
  campusSetup?: boolean;
  /** 试玩片区纸条。新站先补到指定架数再继续日常购物，不改默认策略。 */
  islandFleet?: number;
  /** 滨海对照。首个东岛起降点连机队一起买，后建的点优先配机。 */
  harborPads?: boolean;
  /** 复测用。够付开通费后保留这笔钱，等到指定的日内步再开大学城。 */
  campusOpenTick?: number;
  /** 历史对照用。禁止所有业务订单，包括开局试单。 */
  business?: boolean;
  /** 开通日结二选一：每天日结出两张奖励卡，自动玩家不挑，午高峰开始时按第一张算。缺省不开通，与没有这项内容时逐步相同。 */
  dailyRewards?: boolean;
  /** 按原城新开档的开局前几天玩：开局站点多一个停机位，价签提前开放，前几天老街来单有下限。只对原城起作用。缺省不开，与没有这项内容时逐步相同。 */
  earlyDays?: boolean;
  /** 山城里不用的办法，核对各样办法的作用时用。缺省全用 */
  skipMethods?: readonly MountainMethod[];
  /** 命令和推进经过 createPlay，每场高峰同时按开局的卡算出对照，写进记录的 shadow 字段。对照只加记录，不改变游戏，也不改变自动玩家的决定。缺省不算 */
  shadow?: boolean;
  /** 经过 createPlay 时（shadow 为真）是否开效果记录里不购买的副本，缺省不开：只要小结的对照时，不必为每笔购买多推几份状态 */
  twins?: boolean;
  /** 经过 createPlay 时两种副本是否用轻量的一步推进，缺省是。只有对照轻量与完整两种推进的核对脚本才传 false */
  light?: boolean;
  /**
   * 每一步开始时调用，这时脚本还没有做这一步的决定，核心也还没有执行这一步。只读状态，不得修改。
   * 对照两套策略时用它在某一步复制状态。
   */
  onStep?: (state: SimState) => void;
  /** 仅记录由玩家发起并生效的操作。浏览器回放时仍由采购员自行购买。 */
  onCommand?: (step: number, command: Command) => void;
}

export type MaintenancePolicy = 'early' | 'staged';

export interface PlayOutcome {
  record: RunRecord;
  state: SimState;
}

// ---- 读状态的小函数 ----

function campaignOf(state: SimState): CampaignState {
  if (state.campaign === null) throw new Error('autoplay needs the campaign mode');
  return state.campaign;
}

function liveStations(state: SimState): Station[] {
  return state.stations.filter((s) => !s.removed);
}

function stationDistrict(state: SimState, id: number): number {
  const roof = (campaignOf(state).stations[id] as { roof: number }).roof;
  return mapForCity(state.config.city).roofs[roof]!.district;
}

function gateLevel(state: SimState, id: number): number {
  return (campaignOf(state).stations[id] as { gateLevel: number }).gateLevel;
}

function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

function meanDistance(from: { x: number; y: number }, points: readonly { x: number; y: number }[]): number {
  if (points.length === 0) return 0;
  let sum = 0;
  for (const p of points) sum += distance(from, p);
  return sum / points.length;
}

/**
 * 在一个片区里选一块屋顶建站：没有站的屋顶里，到本片区已开张的店和到本片区的楼的平均距离之和最小的一块。
 * 有中、大屋顶时不选小屋顶。距离相同取下标小的。没有空屋顶时返回 -1。
 */
export function chooseRoof(state: SimState, district: number): number {
  const campaign = campaignOf(state);
  const map = mapForCity(state.config.city);
  const free: number[] = [];
  map.roofs.forEach((roof, i) => {
    if (roof.district === district && campaign.roofStation[i] === -1) free.push(i);
  });
  if (free.length === 0) return -1;
  const roomy = free.filter((i) => map.roofs[i]!.size !== 'small');
  const pool = roomy.length > 0 ? roomy : free;
  const shops = map.shops.filter((s, i) => s.district === district && campaign.shopOpen[i] === true);
  const buildings = map.buildings.filter((b) => b.district === district);
  let best = -1;
  let bestScore = Infinity;
  for (const i of pool) {
    const roof = map.roofs[i]!;
    const score = meanDistance(roof, shops) + meanDistance(roof, buildings);
    if (score < bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return best;
}

/** 飞机最少的站，并列取编号小的。 */
function fewestDrones(state: SimState, stations: readonly Station[]): Station | null {
  let best: Station | null = null;
  let bestFleet = Infinity;
  for (const s of stations) {
    const fleet = fleetOf(state, s.id);
    if (fleet < bestFleet) {
      best = s;
      bestFleet = fleet;
    }
  }
  return best;
}

/** 添飞机或加停机位：有空停机位的站里飞机最少的添飞机，没有空停机位而且没到屋顶上限的站里飞机最少的加停机位。都没有返回 null。 */
function growthCommand(state: SimState, spec: PolicySpec, memory: MountainMemory): Command | null {
  const live = liveStations(state);
  if (spec.buys.drone) {
    const withFree = live.filter((s) => fleetOf(state, s.id) < s.bays - heldBays(state, s.id, memory));
    const pick = fewestDrones(state, withFree);
    if (pick !== null) return { type: 'buyDrone', station: pick.id };
  }
  if (spec.buys.bay) {
    const growable = live.filter((s) => fleetOf(state, s.id) >= s.bays - heldBays(state, s.id, memory) && s.bays < stationBayCap(state, s.id));
    const pick = fewestDrones(state, growable);
    if (pick !== null) return { type: 'buyBay', station: pick.id };
  }
  return null;
}

/**
 * 升起降口的站，都要没到 3 级，按下面的顺序取：
 * 1 最近一场小结的附加句是「等待起飞」或「等待降落」时，升它点名的站。
 * 2 否则升最近一场小结各站的行里，至少有 1 架无人机排队的时间占比（queuePct）最大的站，并列取编号小的。
 * 3 最近一场没有各站的行（没有小结，或者存档格式 3 以前的记录）时，升飞机最多的站，并列取编号小的。
 * 新规则下「等待起飞」排在「等待降落」前面，「等待降落」很少出现，所以只认「等待降落」时第 1 条几乎不会触发。
 */
export function gateCommand(state: SimState, last: PeakRecord | undefined): Command | null {
  const live = liveStations(state).filter((s) => gateLevel(state, s.id) < 3);
  if (live.length === 0) return null;
  const extra = last?.extra ?? null;
  const named = extra !== null && (extra.id === 'takeoffWait' || extra.id === 'landQueue') ? live.find((s) => s.id === extra.station) : undefined;
  if (named !== undefined) return { type: 'upgradeGate', station: named.id };
  let busiest: { id: number; queuePct: number } | null = null;
  for (const row of last?.stations ?? []) {
    if (!live.some((s) => s.id === row.station)) continue;
    if (busiest === null || row.queuePct > busiest.queuePct || (row.queuePct === busiest.queuePct && row.station < busiest.id)) busiest = { id: row.station, queuePct: row.queuePct };
  }
  if (busiest !== null) return { type: 'upgradeGate', station: busiest.id };
  let best = live[0] as Station;
  for (const s of live) if (fleetOf(state, s.id) > fleetOf(state, best.id)) best = s;
  return { type: 'upgradeGate', station: best.id };
}

/** 建新站：已开通的片区里，优先选还没有站的片区，其次站最少的片区，片区编号小的优先，片区里选址见 chooseRoof。 */
function stationCommand(state: SimState): Command | null {
  // 山城的谷地、东坡、山顶景区各留一座站的名额，名额用完之前不在别处建第二座
  if (isMountain(state) && regularStationCount(state) + stationsStillNeeded(state) >= maxStationsOf(state.config.city)) return null;
  const campaign = campaignOf(state);
  const live = liveStations(state).filter((station) => !isLandingPad(state, station.id));
  const open = campaign.districts.map((d, k) => ({ k, open: d.open })).filter((d) => d.open);
  const ranked = open
    .map((d) => ({ k: d.k, count: live.filter((s) => stationDistrict(state, s.id) === d.k).length }))
    .sort((a, b) => a.count - b.count || a.k - b.k);
  for (const d of ranked) {
    const roof = chooseRoof(state, d.k);
    if (roof >= 0) return { type: 'buildStation', roof };
  }
  return null;
}

/** 屋顶放满之后在双层货箱、起降口升级、建新站之间选，按最近一场高峰小结的主句排顺序。 */
function fullRoofChoices(state: SimState, spec: PolicySpec, expanded: boolean): Command[] {
  const campaign = campaignOf(state);
  const peaks = campaign.peaks;
  const last = peaks.length > 0 ? (peaks[peaks.length - 1] as PeakRecord) : undefined;
  const box: Command | null = spec.buys.box ? { type: 'buyDoubleBox' } : null;
  const gate = spec.buys.gate ? gateCommand(state, last) : null;
  // 给尚未开通的大学城留一座普通站点，特别是两次操作之间可能跨过几天时。
  const reserveCampus = expanded && campaign.districts[CAMPUS]?.open !== true && regularStationCount(state) >= maxStationsOf(state.config.city) - 1;
  const station = spec.buys.station && !reserveCampus ? stationCommand(state) : null;
  const main = last?.main.id;
  let order: (Command | null)[];
  if (main === 'waitGate') order = [gate, station, box];
  else if (main === 'road') order = [station, box, gate];
  else order = [box, station, gate]; // 等飞机，以及不需要处理的情形
  return order.filter((c): c is Command => c !== null);
}

/** 这个片区里有没有没退回的站。 */
function hasStationIn(state: SimState, district: number): boolean {
  return liveStations(state).some((s) => !isLandingPad(state, s.id) && stationDistrict(state, s.id) === district);
}

// ---- 山城的几样办法 ----

/** 两次补救之间隔的步数：两个游戏日，让日结的统计看得到上一样的效果。 */
const REMEDY_GAP = 2 * DAY_STEPS;
/** 货运无人机最多买几架。 */
const MOUNTAIN_CARGO_LIMIT = 2;
/** 谷地最近一天的准时率（百分数）不到这条线，就建第二座车库。 */
const VALLEY_ONTIME_LINE = 90;

/** 山城里的几样办法，核对各样办法的作用时可以让自动玩家不用其中几样（PlayOptions 的 skipMethods）。 */
export type MountainMethod = 'ground' | 'transfer' | 'nearest' | 'cargo' | 'battery' | 'westSecond';
export const MOUNTAIN_METHODS: readonly MountainMethod[] = ['ground', 'transfer', 'nearest', 'cargo', 'battery', 'westSecond'];

/** 山城里要记的一点点：上一次买补救办法的步，以及不用哪几样办法。 */
export interface MountainMemory {
  lastRemedyStep: number;
  skip: ReadonlySet<MountainMethod>;
}

export function newMountainMemory(skip: readonly MountainMethod[] = []): MountainMemory {
  return { lastRemedyStep: -REMEDY_GAP, skip: new Set(skip) };
}

function isMountain(state: SimState): boolean {
  return state.config.city === 'mountain';
}

/** 一个片区最近一次日结的那一行，没有时为 undefined。 */
function latestLine(state: SimState, district: number): { n: number; onTimePct: number | null; cancelPct: number | null } | undefined {
  const days = campaignOf(state).days;
  return days[days.length - 1]?.districts.find((line) => line.district === district);
}

/** 山城里谷地、东坡、山顶景区各留一座普通站的名额：这几个片区里还没有普通站的有几个。 */
function stationsStillNeeded(state: SimState): number {
  return [OFFICE, CAMPUS, SUMMIT].filter((district) => !hasStationIn(state, district)).length;
}

/** 东坡的普通站，有几座取编号小的。 */
function eastStation(state: SimState): Station | undefined {
  return liveStations(state).find((station) => !isLandingPad(state, station.id) && stationDistrict(state, station.id) === CAMPUS);
}

/** 没有退回的货运无人机数。 */
function cargoCount(state: SimState): number {
  return state.drones.filter((drone) => !drone.removed && drone.kind === 'cargo').length;
}

/** 货运无人机放在哪座站：西坡最后建的那座普通站（跨谷单从西坡的店出发），没有时为 undefined。 */
function cargoHost(state: SimState): Station | undefined {
  const west = liveStations(state).filter((station) => !isLandingPad(state, station.id) && stationDistrict(state, station.id) === OLD);
  return west[west.length - 1];
}

/**
 * 放货运无人机的站要留着不放普通无人机的停机位数：东坡有了站、货运无人机开放、还没买过、东坡还没到四星时留两个，给第一架货运无人机。
 * 买飞机、加停机位和采购员都按这个数留。
 */
function heldBays(state: SimState, station: number, memory: MountainMemory): number {
  if (!isMountain(state) || memory.skip.has('cargo') || !cargoAvailable(state) || cargoCount(state) > 0 || eastStation(state) === undefined) return 0;
  if (cargoHost(state)?.id !== station || (campaignOf(state).districts[CAMPUS]?.star ?? 0) >= STARS_V1.endingStar) return 0;
  return 2;
}

/** 新片区的第一座站先配到这么多架本地飞机。 */
const MOUNTAIN_STARTER_FLEET = 4;

/** 新片区的第一座站配飞机：谷地、东坡、山顶景区各自的第一座站，飞机不到 MOUNTAIN_STARTER_FLEET 架时先添飞机，没有空停机位就加停机位。 */
function starterCommands(state: SimState, memory: MountainMemory): Command[] {
  const out: Command[] = [];
  for (const district of [OFFICE, CAMPUS, SUMMIT]) {
    const station = liveStations(state).find((s) => !isLandingPad(state, s.id) && stationDistrict(state, s.id) === district);
    if (station === undefined || fleetOf(state, station.id) >= Math.min(MOUNTAIN_STARTER_FLEET, stationBayCap(state, station.id))) continue;
    if (fleetOf(state, station.id) < station.bays - heldBays(state, station.id, memory)) out.push({ type: 'buyDrone', station: station.id });
    else if (station.bays < stationBayCap(state, station.id)) out.push({ type: 'buyBay', station: station.id });
  }
  return out;
}

/** 车库的路口：还没有站的路口里，挂着的店和楼最多的一个，并列取编号小的。没有可建的路口时返回 -1。 */
function groundNode(state: SimState): number {
  const ground = state.ground;
  const rules = ground?.rules;
  if (ground === undefined || rules === undefined) return -1;
  let best = -1;
  let bestCount = -1;
  for (const node of rules.stationNodes) {
    if (groundStationAt(ground, node) >= 0) continue;
    const spot = ground.network.nodes[node];
    const attached = (spot?.shops.length ?? 0) + (spot?.buildings.length ?? 0);
    if (attached > bestCount) {
      best = node;
      bestCount = attached;
    }
  }
  return best;
}

/**
 * 甲：谷地建站是配送车的底座。谷地有了第一座普通站之后，先建第一座车库，把车位买满，
 * 谷地最近一天的准时率不到 VALLEY_ONTIME_LINE 时再建第二座。
 */
function groundCommands(state: SimState, memory: MountainMemory): Command[] {
  if (memory.skip.has('ground')) return [];
  const ground = state.ground;
  const rules = ground?.rules;
  if (ground === undefined || rules === undefined || !hasStationIn(state, rules.district)) return [];
  const stations = liveGroundStations(ground);
  for (const id of stations) if (vehiclesOf(ground, id) < rules.vehicleSlots) return [{ type: 'buyVehicle', station: id }];
  const valley = latestLine(state, rules.district);
  const behind = valley !== undefined && valley.n >= STARS_V1.minSample && (valley.onTimePct ?? 100) < VALLEY_ONTIME_LINE;
  if (stations.length > 0 && !(stations.length < rules.maxStations && behind)) return [];
  const node = groundNode(state);
  return node < 0 ? [] : [{ type: 'buildGroundStation', node }];
}

/** 充电站的位置：没有站的候选位置里离东坡站最近的一处，没有时返回 -1。 */
function transferSpot(state: SimState): number {
  const transfer = state.transfer;
  const rules = transfer?.rules;
  const east = eastStation(state);
  if (transfer === undefined || rules === undefined || east === undefined) return -1;
  let best = -1;
  let bestDistance = Infinity;
  rules.spots.forEach((spot, i) => {
    if (transferStationAt(transfer, i) >= 0) return;
    const d = distance(spot, east);
    if (d < bestDistance) {
      best = i;
      bestDistance = d;
    }
  });
  return best;
}

/** 货运无人机放进 cargoHost：有两个空停机位就买，没有就加停机位（没到屋顶上限时）。 */
function cargoCommand(state: SimState): Command | null {
  const host = cargoHost(state);
  if (host === undefined || !cargoAvailable(state) || cargoCount(state) >= MOUNTAIN_CARGO_LIMIT) return null;
  if (host.bays - fleetBayUnits(state, host.id) >= 2) return { type: 'buyCargoDrone', station: host.id };
  return host.bays < stationBayCap(state, host.id) ? { type: 'buyBay', station: host.id } : null;
}

/**
 * 东坡开通并建了站之后，西坡再建第二座普通站：跨谷单从西坡的店出发，一座站的飞机不够。有站位的名额才建（谷地、东坡、山顶景区的名额先留）。
 */
function westSecondCommands(state: SimState, memory: MountainMemory): Command[] {
  if (memory.skip.has('westSecond') || campaignOf(state).districts[CAMPUS]?.open !== true || eastStation(state) === undefined) return [];
  const west = liveStations(state).filter((station) => !isLandingPad(state, station.id) && stationDistrict(state, station.id) === OLD);
  if (west.length !== 1 || regularStationCount(state) + stationsStillNeeded(state) >= maxStationsOf(state.config.city)) return [];
  const roof = chooseRoof(state, OLD);
  return roof < 0 ? [] : [{ type: 'buildStation', roof }];
}

/**
 * 乙：东坡开通并建了站之后，东坡最近一天的退单率不低于四星线时，按顺序补一样办法，上一次补过之后隔够两个游戏日：
 * 第一座充电站，第一架货运无人机，第二座充电站，就近降落，长续航电池，第二架货运无人机。返回还没买的几样，按这个顺序。
 * 就近降落排在充电站和货运无人机之后：买了就近降落，回站按最近的站算，跨谷单大多不再需要充电站，充电站就没有用武之地了。
 */
function remedyCommands(state: SimState, memory: MountainMemory): Command[] {
  const campaign = campaignOf(state);
  if (campaign.districts[CAMPUS]?.open !== true || eastStation(state) === undefined) return [];
  const east = latestLine(state, CAMPUS);
  const line = STARS_V1.rules.find((rule) => rule.star === STARS_V1.endingStar)?.cancelBelow ?? 4;
  if (east === undefined || east.n < STARS_V1.minSample || east.cancelPct === null || east.cancelPct < line) return [];
  if (state.step - memory.lastRemedyStep < REMEDY_GAP) return [];
  const transfers = state.transfer === undefined ? 0 : transferStationCount(state.transfer);
  const spot = transferSpot(state);
  const cargo = cargoCommand(state);
  const owned = cargoCount(state);
  const out: Command[] = [];
  const { skip } = memory;
  if (!skip.has('transfer') && transfers < 1 && spot >= 0) out.push({ type: 'buildTransferStation', spot });
  if (!skip.has('cargo') && owned < 1 && cargo !== null) out.push(cargo);
  if (!skip.has('transfer') && transfers < 2 && spot >= 0) out.push({ type: 'buildTransferStation', spot });
  if (!skip.has('nearest') && !campaign.nearestOwned && stationCount(state) >= ECONOMY_V1.nearestLandingMinStations) out.push({ type: 'buyNearestLanding' });
  if (!skip.has('battery') && state.equipment.mechanicHired && state.equipment.batteryFactor !== FLEET_UPGRADES_V1.battery.factor) out.push({ type: 'upgradeBattery' });
  if (!skip.has('cargo') && owned < 2 && cargo !== null) out.push(cargo);
  return out;
}

/** 钱够了买货运无人机：余额不少于货运无人机价格的三倍时买，不看退单率。 */
function richCargoCommands(state: SimState, memory: MountainMemory): Command[] {
  if (memory.skip.has('cargo')) return [];
  const command = cargoCommand(state);
  if (command === null || command.type !== 'buyCargoDrone') return [];
  return campaignOf(state).money >= 3 * quoteCommand(state, command).price ? [command] : [];
}

/** 买了这几样就算补过一样办法，开始隔两个游戏日。 */
function isRemedy(command: Command): boolean {
  return command.type === 'buildTransferStation' || command.type === 'buyNearestLanding' || command.type === 'upgradeBattery' || command.type === 'buyCargoDrone';
}

/** 有第三个普通站点后，在已开通片区的空屋顶中选一处起降点。 */
function padCommand(state: SimState): Command | null {
  if (regularStationCount(state) < 3 || landingPadCount(state) >= Math.min(2, landingPadLimit(state))) return null;
  const campaign = campaignOf(state);
  const map = mapForCity(state.config.city);
  const district = campaign.districts[CAMPUS]?.open ? CAMPUS : OFFICE;
  const shops = map.shops.filter((shop, i) => shop.district === district && campaign.shopOpen[i] === true);
  const working = liveStations(state);
  let roof = -1;
  let best = 0;
  for (const [id, candidate] of map.roofs.entries()) {
    if (candidate.district !== district || campaign.roofStation[id] !== -1) continue;
    const score = shops.reduce((sum, shop) => sum + Math.max(0,
      Math.min(...working.map((station) => distance(station, shop))) - distance(candidate, shop)), 0);
    if (score > best) {
      best = score;
      roof = id;
    }
  }
  return roof < 0 ? null : { type: 'buildLandingPad', roof };
}

/** 有扩机空间且等无人机更久时优先扩机。其余情况下先提速，再交替购买两类改装。 */
function maintenanceCommand(state: SimState, growth: Command | null, policy: MaintenancePolicy): Command | null {
  if (!mechanicAvailable(state)) return null;
  const segments = campaignOf(state).peaks.at(-1)?.segments;
  if (growth !== null && (segments == null || segments.road <= segments.waitDrone)) return null;
  if (!state.equipment.mechanicHired) return { type: 'hireMechanic' };
  const speed = fleetUpgradeLevel(state, 'speed');
  const handling = fleetUpgradeLevel(state, 'handling');
  const earlyStages = policy === 'staged' && campaignOf(state).districts[CAMPUS]?.open !== true;
  const speedLimit = earlyStages ? 1 : FLEET_UPGRADES_V1.speed.prices.length;
  const handlingLimit = earlyStages ? 1 : FLEET_UPGRADES_V1.handling.prices.length;
  if (speed <= handling && speed < speedLimit) {
    return { type: 'upgradeFlightSpeed', level: speed + 1 };
  }
  if (handling < handlingLimit) return { type: 'upgradeHandling', level: handling + 1 };
  return null;
}

/** 购物清单，按优先级。每个命令的开放条件由核心的报价判断，这里不重复。 */
export function shoppingList(state: SimState, spec: PolicySpec, maintenance?: MaintenancePolicy, expanded = false, campusSetup = false, memory: MountainMemory = newMountainMemory(), islandFleet = 0): Command[] {
  const campaign = campaignOf(state);
  const list: Command[] = [];
  const office = campaign.districts[OFFICE] as { open: boolean };
  const campus = campaign.districts[CAMPUS] as { open: boolean };
  const prepareCampus = expanded && isOriginalCity(state.config.city);
  const mountain = state.config.city === 'mountain';
  const padSlot = prepareCampus && landingPadCount(state) < landingPadLimit(state);
  // 片区还没显示或上一个片区还没到三星时，核心的报价说不能买，清单跳过它，继续看后面的
  if (spec.buys.district && !office.open) list.push({ type: 'openDistrict', district: OFFICE });
  if (spec.buys.district && office.open && !campus.open) {
    const open: Command = { type: 'openDistrict', district: CAMPUS };
    if (campusSetup && padSlot && isUnlocked(state, 'showCampus') && campaign.districts[OFFICE]!.star >= ECONOMY_V1.districtOpenStars) {
      const roof = chooseRoof(state, CAMPUS);
      const setup = roof < 0 ? 0 : landingPadPrice(landingPadCount(state), roof, state.config.city) + landingPadFleetPrice();
      if (campaign.money < quoteCommand(state, open).price + setup) return [];
    }
    list.push(open);
  }
  if (prepareCampus && campus.open) {
    const sites = liveStations(state).filter((station) => stationDistrict(state, station.id) === CAMPUS);
    if (sites.length === 0 && spec.buys.station && padSlot) {
      const roof = chooseRoof(state, CAMPUS);
      if (roof >= 0) return [...list, { type: 'buildLandingPad', roof }];
    }
    // 只开通时按片区纸条补足四架，再恢复日常采购。攒够再开的玩法沿用逐站扩机计划。
    const goal = LANDING_PADS_V1.bayLimit;
    const needsFleet = campusSetup || sites.reduce((n, station) => n + fleetOf(state, station.id), 0) < goal;
    const starter = needsFleet && sites.find((station) => fleetOf(state, station.id) < Math.min(goal, stationBayCap(state, station.id)));
    if (starter && spec.buys.drone) {
      if (fleetOf(state, starter.id) < starter.bays) list.push({ type: 'buyDrone', station: starter.id });
      else if (spec.buys.bay && starter.bays < stationBayCap(state, starter.id)) list.push({ type: 'buyBay', station: starter.id });
    }
  }
  // 山城的山顶景区在东坡开通之后开通，规则同前两个片区：先开通，再建第一座站
  if (spec.buys.district && mountain && campus.open && campaign.districts[SUMMIT]?.open === false) list.push({ type: 'openDistrict', district: SUMMIT });
  for (const district of mountain ? [OFFICE, CAMPUS, SUMMIT] : [OFFICE, CAMPUS]) {
    const open = campaign.districts[district]?.open === true;
    if (spec.buys.station && open && !hasStationIn(state, district)) {
      const roof = chooseRoof(state, district);
      if (roof >= 0) list.push({ type: 'buildStation', roof });
    }
  }
  if (state.config.city === 'harbor' && islandFleet > 0 && spec.buys.drone) {
    for (const district of [OFFICE, CAMPUS]) {
      const sites = liveStations(state).filter(s => stationDistrict(state, s.id) === district);
      const count = sites.reduce((sum, s) => sum + fleetOf(state, s.id), 0);
      const site = sites.find(s => fleetOf(state, s.id) < stationBayCap(state, s.id));
      if (site && count < islandFleet) {
        if (fleetOf(state, site.id) < site.bays) list.push({ type: 'buyDrone', station: site.id });
        else if (spec.buys.bay) list.push({ type: 'buyBay', station: site.id });
      }
    }
  }
  // 山城的几样办法：谷地的车库和车，东坡退单多时补的充电站、就近降落和货运无人机
  if (mountain && spec.buys.station) list.push(...(spec.buys.drone ? starterCommands(state, memory) : []), ...groundCommands(state, memory), ...westSecondCommands(state, memory), ...remedyCommands(state, memory), ...richCargoCommands(state, memory));
  // 第二座站建成且已有基本运力后，先用双层货箱再看全机队改装。
  if (expanded && spec.buys.box && state.capacity < ECONOMY_V1.doubleBoxCapacity &&
    regularStationCount(state) >= 2 && state.drones.length >= 5) list.push({ type: 'buyDoubleBox' });
  const growth = growthCommand(state, spec, memory);
  if (maintenance !== undefined && (spec.id === 'balanced' || spec.id === 'noCards')) {
    const command = maintenanceCommand(state, growth, maintenance);
    if (command !== null) list.push(command);
  }
  if (expanded) {
    if (!state.procurement.hired && procurementAvailable(state)) list.push({ type: 'hireProcurement' });
    const pad = padCommand(state);
    if (pad !== null) list.push(pad);
  }
  if (growth !== null && !state.procurement.hired) list.push(growth);
  else list.push(...fullRoofChoices(state, spec, expanded));
  return list;
}

// ---- 换卡 ----

type PeakName = 'noon' | 'evening';

/**
 * 某一套策略里各栏现在该选哪张卡。栏还没开放时不写，由核心的开放条件决定。
 * 「{片区}优先」开放之后，午高峰那套在写字楼区没到结局星级时选写字楼区，晚高峰那套和没有分成两套时选「时限优先」。
 * 「协同策略」：大学城建站之前选「延迟支援」，三个片区各有一座站之后选「全站协同」。
 */
function wantedRules(state: SimState, peak: PeakName | null, selectCards?: SelectCards): Partial<Record<RuleColumn, string>> {
  const want: Partial<Record<RuleColumn, string>> = {};
  if (isUnlocked(state, 'selectColumn')) {
    if (selectCards !== undefined && peak !== null) {
      const id = selectCards[peak];
      want.select = ruleOpen(state, 'select', id) ? id : 'deadline';
    } else {
      // 午高峰优先写字楼区，直到它到了结局的星级：那之后再优先它就是白白把老街和大学城的订单排到后面
      const office = campaignOf(state).districts[OFFICE] as { star: number };
      want.select = peak === 'noon' && isUnlocked(state, 'prioDistrict') && office.star < endingStar(state.config.city) ? 'prioOffice' : 'deadline';
    }
  }
  if (isUnlocked(state, 'zoneColumn')) want.zone = hasStationIn(state, CAMPUS) ? 'global' : 'hybrid';
  return want;
}

/** 要换的卡，一栏一条命令。还没分成两套时改现在的一套，分成两套之后午晚各改各的。 */
export function ruleCommands(state: SimState, spec: PolicySpec, selectCards?: SelectCards): Command[] {
  if (!spec.cards) return [];
  const sets = campaignOf(state).ruleSets;
  const commands: Command[] = [];
  const consider = (peak: PeakName | null, current: Record<RuleColumn, string>): void => {
    const want = wantedRules(state, peak, selectCards);
    for (const column of ['select', 'zone'] as const) {
      const id = want[column];
      if (id === undefined || current[column] === id) continue;
      const rules: Partial<RuleSet> = {};
      rules[column] = id;
      commands.push(peak === null ? { type: 'setRules', rules } : { type: 'setRules', rules, peak });
    }
  };
  if (sets === null) consider(null, state.rules);
  else {
    consider('noon', sets.noon);
    consider('evening', sets.evening);
  }
  return commands;
}

// ---- 一局 ----

function targetOf(command: Command): number | null {
  switch (command.type) {
    case 'buyDrone':
    case 'buyCargoDrone':
    case 'buyBay':
    case 'upgradeGate':
    case 'buyVehicle':
      return command.station;
    case 'buildStation':
    case 'buildLandingPad':
      return command.roof;
    case 'buildGroundStation':
      return command.node;
    case 'buildTransferStation':
      return command.spot;
    case 'openDistrict':
      return command.district;
    case 'upgradeFlightSpeed':
    case 'upgradeHandling':
      return command.level;
    default:
      return null;
  }
}

/** 开局的五张订单：出现 clickDelay 步之后点击。 */
function clickOpening(state: SimState, clickDelay: number, run: (command: Command) => CommandResult): void {
  const campaign = campaignOf(state);
  if (campaign.opening.done) return;
  for (const id of campaign.opening.orders) {
    const order = orderById(state, id);
    if (order !== undefined && order.manualAt < 0 && state.step >= order.tOrder + clickDelay) {
      run({ type: 'prioritizeOrder', order: id });
    }
  }
}

/** 试单通过后签约。均衡玩法参考全城近两日的准时率，决定是否升档。 */
function businessCommand(state: SimState, policy: PolicyId, line = GROUP_MEAL_LINE, expanded = false): Command | null {
  const campaign = campaignOf(state);
  const business = campaign.business.lines[line];
  if (business === undefined || business.pending !== null) return null;
  if (business.phase === 'trial' && (business.trialResult !== null || line !== GROUP_MEAL_LINE) && business.trialDay === null) {
    return { type: 'retryBusinessTrial', line };
  }
  if (business.phase === 'ready') {
    if (line !== GROUP_MEAL_LINE) return { type: 'signBusiness', line };
    let bestShop: number | null = null;
    let bestSeconds = Number.POSITIVE_INFINITY;
    for (const shop of business.candidates) {
      const seconds = businessShopSeconds(state, shop);
      if (seconds !== null && seconds < bestSeconds) {
        bestShop = shop;
        bestSeconds = seconds;
      }
    }
    return bestShop === null ? null : { type: 'signBusiness', line, shop: bestShop };
  }
  if (policy !== 'balanced') return null;
  if (business.phase === 'paused') return { type: 'setBusinessPaused', line, paused: false };
  const maxTier = expanded ? businessMaxTier(state, line) : business.maxTier;
  if (business.phase !== 'active' || business.tier >= maxTier) return null;
  const latest = campaign.days[campaign.days.length - 1];
  const update = latest?.business.find((row) => row.line === line);
  if (latest === undefined || (!expanded && update?.event !== 'tierUnlocked')) return null;
  const orders = latest.districts.reduce((total, row) => total + row.n, 0);
  const onTime = latest.districts.reduce((total, row) => total + row.onTime, 0);
  return orders > 0 && 100 * onTime >= 80 * orders ? { type: 'setBusinessTier', line, tier: expanded ? business.tier + 1 : maxTier } : null;
}

function claimRewards(state: SimState, run: (command: Command) => CommandResult): void {
  const progress = campaignOf(state).progress;
  for (const milestone of progress.milestones) {
    const options = milestoneOptions(progress, milestone.id, regularStationCount(state));
    const reward = options.includes('businessSlot') ? 'businessSlot' : options.includes('halfPrice') ? 'halfPrice' : options[0];
    if (reward !== undefined) run({ type: 'claimMilestoneReward', milestone: milestone.id, reward });
  }
}

function manageProcurement(state: SimState, run: (command: Command) => CommandResult, reserve: number, memory: MountainMemory): void {
  if (!state.procurement.hired) return;
  if (state.procurement.reserve !== reserve) run({ type: 'setProcurementReserve', reserve });
  for (const station of liveStations(state)) {
    const cap = stationBayCap(state, station.id);
    const count = isLandingPad(state, station.id) && isOriginalCity(state.config.city) ? Math.min(2, cap) : cap;
    const drones = Math.max(0, count - heldBays(state, station.id, memory));
    const target = state.procurement.targets.find((entry) => entry.station === station.id);
    if (target?.bays !== count || target.drones !== drones) {
      run({ type: 'setProcurementTarget', station: station.id, bays: count, drones });
    }
  }
}

function expansionRecord(state: SimState, purchases: readonly PurchaseRecord[]): NonNullable<RunRecord['expansion']> {
  const campaign = campaignOf(state);
  const { milestones } = campaign.progress;
  const claimed = milestones.filter((milestone) => milestone.reward !== null).length;
  const firstUnlock: Record<string, number> = {};
  for (const [item, step] of Object.entries(campaign.unlocks)) if (step >= 0) firstUnlock[item] = step;
  const [second, third] = purchases.filter((row) => row.type === 'buildStation');
  if (second !== undefined) {
    firstUnlock.mechanic = second.step;
    firstUnlock.landingPad = second.step;
  }
  if (third !== undefined) firstUnlock.procurement = third.step;
  for (const tip of campaign.tips) {
    if (tip.business === undefined) continue;
    if (tip.id === 'businessOpened') firstUnlock[`business-${tip.business.line}`] ??= tip.step;
    if (tip.id === 'businessTrialPassed') firstUnlock[`business-sign-${tip.business.line}`] ??= tip.step;
    if (tip.id === 'businessTierUnlocked') firstUnlock[`business-tier-${tip.business.line}-${tip.business.tier}`] ??= tip.step;
  }
  for (const milestone of milestones) firstUnlock[`milestone-${milestone.id}`] = milestone.step;
  return { milestones: milestones.length, claimed, pending: milestones.length - claimed, firstUnlock };
}

/** 从日结记录和购买记录里提取节点。 */
export function extractNodes(state: SimState, purchases: readonly PurchaseRecord[], cardStep: number | null): Record<NodeId, number | null> {
  const campaign = campaignOf(state);
  const starAt = (district: number, star: number): number | null => {
    for (const record of campaign.days) {
      const line = record.districts.find((l) => l.district === district);
      if (line !== undefined && line.star >= star) return record.step;
    }
    return null;
  };
  const unlockAt = (step: number): number | null => (step >= 0 ? step : null);
  const first = (type: string, target?: number): number | null =>
    purchases.find((p) => p.type === type && (target === undefined || p.target === target))?.step ?? null;
  const secondStation = first('buildStation');
  const doubleBoxOpen = unlockAt(campaign.unlocks.doubleBox);
  const firstGate = first('upgradeGate');
  const choices = [secondStation, doubleBoxOpen, firstGate].filter((v): v is number => v !== null);
  return {
    firstPurchase: purchases.length > 0 ? (purchases[0] as PurchaseRecord).step : null,
    oldStreet2: starAt(OLD, 2),
    oldStreet3: starAt(OLD, 3),
    officeShown: unlockAt(campaign.unlocks.showOffice),
    secondStation,
    firstChoice: choices.length > 0 ? Math.min(...choices) : null,
    office3: starAt(OFFICE, 3),
    campusShown: unlockAt(campaign.unlocks.showCampus),
    campusOpened: first('openDistrict', CAMPUS),
    campus3: starAt(CAMPUS, 3),
    campus4: starAt(CAMPUS, 4),
    ending: campaign.ending === null ? null : campaign.ending.step,
    selectOpen: unlockAt(campaign.unlocks.selectColumn),
    selectSet: cardStep,
    officeOpened: first('openDistrict', OFFICE),
    doubleBoxOpen,
    firstGate,
    oldStreet4: starAt(OLD, 4),
    office4: starAt(OFFICE, 4),
  };
}

function emptyPeakOrders(districts: number, days: number): PeakOrders {
  const make = (): number[][] => Array.from({ length: Math.ceil(days) }, () => new Array<number>(districts).fill(0));
  return { noon: make(), evening: make() };
}

function countPeakOrder(peaks: PeakOrders, order: Order): void {
  const day = Math.floor(order.tOrder / DAY_STEPS);
  const tick = order.tOrder % DAY_STEPS;
  let row: number[] | undefined;
  if (tick >= NOON_WINDOW.start && tick < NOON_WINDOW.end) row = peaks.noon[day];
  else if (tick >= EVENING_WINDOW.start && tick < EVENING_WINDOW.end) row = peaks.evening[day];
  if (row !== undefined) row[order.district] = (row[order.district] as number) + 1;
}

/** 数每个游戏日两场高峰的下单时段内，送往各片区的订单。days 带小数时（玩到某一天的中途），最后不满一天的那天也数。 */
export function peakOrdersOf(state: SimState, days: number): PeakOrders {
  const out = emptyPeakOrders(campaignOf(state).districts.length, days);
  for (const order of state.orders) countPeakOrder(out, order);
  return out;
}

/**
 * 按一种玩法从开局玩 days 个游戏日。最后一天的日结在第 days × 3600 步开始时才做，所以多走一步，让它进记录。
 * 返回这一局的记录和结束时的状态（测试要看状态）。
 */
export function playGame(policyId: PolicyId, seed: number, options: PlayOptions = {}): PlayOutcome {
  const days = options.days ?? DEFAULT_DAYS;
  const clickDelay = options.clickDelay ?? CLICK_DELAY;
  const decideEvery = options.decideEvery ?? DECIDE_EVERY;
  const spec = POLICIES[policyId];
  const state = createState({ mode: 'campaign', seed, city: options.city, keepHistory: options.keepHistory ?? false });
  if (options.newCareer === true) state.equipment.starterSpeedFactor = FLEET_UPGRADES_V1.starterSpeedFactor;
  if (options.dailyRewards === true) enableDailyRewards(state);
  if (options.earlyDays === true && isOriginalCity(options.city)) openEarlyDays(state);
  const campaign = campaignOf(state);
  campaign.money += options.startMoney ?? 0;
  if (options.business === false) campaign.business.lines = [];
  const managed = options.expanded === true && (policyId === 'balanced' || policyId === 'noCards');
  const maintenance = options.maintenance ?? (managed ? 'staged' : undefined);

  const purchases: PurchaseRecord[] = [];
  const snapshots: { balance: number; stations: number; drones: number; bays: number }[] = [];
  let lastPurchase = 0;
  let saving = 0;
  let cardChanges = 0;
  let cardStep: number | null = null;
  const peakOrders = emptyPeakOrders(campaign.districts.length, days);
  const memory = newMountainMemory(options.skipMethods);
  const use: MountainUse | null = isMountain(state) ? { vehicleOrders: 0, cargoOrders: 0, transferVisits: 0, decisions: 0, idleDecisions: 0, idleByDay: [] } : null;
  const charging: boolean[] = [];
  let useScanStep = 0;
  let crossRiver: CrossRiver | null = null;
  let nextOrder = 0;

  function recordPurchase(command: Command, price: number, automatic?: true): void {
    const at = state.step;
    purchases.push({ step: at, type: command.type, target: targetOf(command), price, gap: at - lastPurchase, saving, balance: campaign.money, ...(automatic ? { automatic } : {}) });
    if (command.type === 'openDistrict' && command.district === OFFICE) {
      crossRiver = { openStep: at, orders: [0, 0, 0, 0, 0], fromOld: [0, 0, 0, 0, 0] };
    }
    lastPurchase = at;
    saving = 0;
  }

  // 扩展玩法的自动采购通过会话入口。没有对照要求时无需创建两类副本。
  const play = options.shadow === true || managed ? createPlay(state, {
    baseline: options.shadow === true, twins: options.twins ?? false, light: options.light,
    onProcurement: (command, price) => recordPurchase(command, price, true),
  }) : null;
  const run = (command: Command): CommandResult => {
    const result = play === null ? applyCommand(state, command) : play.command(command);
    if (result.ok) options.onCommand?.(state.step, command);
    return result;
  };

  function collectOrders(): void {
    // 在日结之前统计当天新下的订单，避免在结束时读已移出的订单。
    for (let i = nextOrder - state.orderBase; i < state.orders.length; i++) {
      const order = state.orders[i] as Order;
      countPeakOrder(peakOrders, order);
      if (crossRiver === null || order.district !== OFFICE || order.tOrder < crossRiver.openStep) continue;
      const day = Math.floor((order.tOrder - crossRiver.openStep) / DAY_STEPS);
      if (day >= crossRiver.orders.length) continue;
      crossRiver.orders[day] = (crossRiver.orders[day] as number) + 1;
      const shop = state.world.merchants[order.merchant];
      if (shop?.district === OLD) crossRiver.fromOld[day] = (crossRiver.fromOld[day] as number) + 1;
    }
    nextOrder = state.orderBase + state.orders.length;
  }

  /** 清单上第一个可以买的东西：钱够就买，钱不够就等着攒。买了返回 true。 */
  let reserved = 0;
  const openTick = options.campusOpenTick;
  if (openTick !== undefined && (!Number.isInteger(openTick) || openTick < 0 || openTick >= DAY_STEPS ||
      DAY_STEPS % decideEvery !== 0 || openTick % decideEvery !== 0)) throw new RangeError('campusOpenTick must be a daily decision step');
  const buyNext = (): boolean => {
    const preparePads = options.harborPads && state.config.city === 'harbor' && spec.buys.drone && spec.buys.bay;
    const pad = preparePads && liveStations(state).find(site => isLandingPad(state, site.id) &&
      stationDistrict(state, site.id) === CAMPUS && fleetOf(state, site.id) < stationBayCap(state, site.id));
    const choices = shoppingList(state, spec, maintenance, managed, options.campusSetup, memory, options.islandFleet);
    if (pad) choices.unshift({ type: fleetOf(state, pad.id) < pad.bays ? 'buyDrone' : 'buyBay', station: pad.id });
    for (const command of choices) {
      const quote = quoteCommand(state, command);
      if (preparePads && command.type === 'buildLandingPad' && landingPadCount(state) === 0 &&
          mapForCity('harbor').roofs[command.roof]?.district === CAMPUS && (quote.ok || quote.reason === 'notEnoughMoney')) {
        const total = quote.price + landingPadFleetPrice();
        if (campaign.money < total) {
          saving += decideEvery;
          reserved = total;
          return false;
        }
      }
      if (quote.ok) {
        if (openTick !== undefined && command.type === 'openDistrict' && command.district === CAMPUS &&
            isOriginalCity(state.config.city) && state.step % DAY_STEPS !== openTick) {
          reserved = quote.price;
          return false;
        }
        const result = run(command);
        if (!result.ok) return false;
        recordPurchase(command, quote.price);
        if (isRemedy(command)) memory.lastRemedyStep = state.step;
        return true;
      }
      if (quote.reason === 'notEnoughMoney') {
        saving += decideEvery;
        reserved = quote.price;
        return false;
      }
    }
    return false;
  };

  const total = days * DAY_STEPS + 1;
  for (let i = 0; i < total; i++) {
    options.onStep?.(state);
    clickOpening(state, clickDelay, run);
    if (state.step % decideEvery === 0) {
      if (managed) claimRewards(state, run);
      for (const command of ruleCommands(state, spec, options.selectCards)) {
        if (run(command).ok) {
          cardChanges += 1;
          if (cardStep === null) cardStep = state.step;
        }
      }
      reserved = 0;
      const bought = purchases.length;
      for (let n = 0; n < MAX_BUYS_PER_DECISION; n++) if (!buyNext()) break;
      if (use !== null && campaign.ending === null && state.step > 0) {
        use.decisions += 1;
        if (purchases.length === bought && reserved === 0 && campaign.money >= IDLE_MONEY) {
          use.idleDecisions += 1;
          const day = Math.floor(state.step / DAY_STEPS) + 1;
          use.idleByDay[day] = (use.idleByDay[day] ?? 0) + 1;
        }
      }
      if (managed) {
        manageProcurement(state, run, reserved, memory);
        for (const line of campaign.business.lines.keys()) {
          const command = businessCommand(state, policyId, line, true);
          if (command !== null) run(command);
        }
      } else {
        const command = businessCommand(state, policyId);
        if (command !== null) run(command);
      }
    }
    if (play === null) step(state);
    else play.step();
    if (use !== null && state.transfer !== undefined && state.transfer.stations.length > 0) {
      for (const drone of state.drones) {
        const now = drone.state === DroneState.Charge;
        if (now && charging[drone.id] !== true) use.transferVisits += 1;
        charging[drone.id] = now;
      }
    }
    if (state.step % DAY_STEPS === 0) {
      // 一天最后一步结束，日结之前
      collectOrders();
      if (use !== null) {
        // 这一天里送达的订单：车送的和货运无人机送的各有几单。送达的订单还留在 state.orders 里
        for (const order of state.orders) {
          if (order.status !== OrderStatus.Delivered || order.tDeliver <= useScanStep || order.tDeliver > state.step) continue;
          if (order.vehicle !== undefined) use.vehicleOrders += 1;
          else if (state.drones[order.drone]?.kind === 'cargo') use.cargoOrders += 1;
        }
        useScanStep = state.step;
      }
      const live = liveStations(state);
      snapshots.push({
        balance: campaign.money,
        stations: live.length,
        drones: state.drones.filter((d) => !d.removed).length,
        bays: live.reduce((sum, s) => sum + s.bays, 0),
      });
    }
  }
  collectOrders();

  const daily: DayOut[] = Array.from({ length: days }, (_, d) => {
    const record = campaign.days[d];
    const from = d * DAY_STEPS;
    const snapshot = snapshots[d] as (typeof snapshots)[number];
    return {
      day: d + 1,
      balance: snapshot.balance,
      income: campaign.income[d] ?? 0,
      spent: purchases.filter((p) => p.step >= from && p.step < from + DAY_STEPS).reduce((sum, p) => sum + p.price, 0),
      lines: (record?.districts ?? []).map((l) => ({ district: l.district, star: l.star, n: l.n, onTimePct: l.onTimePct, cancelPct: l.cancelPct, kind: l.kind })),
      ...(record?.business.length ? { business: record.business } : {}),
      stations: snapshot.stations,
      drones: snapshot.drones,
      bays: snapshot.bays,
      ordered: record?.ordered ?? 0,
      onTime: record?.onTime ?? 0,
      resolved: record?.resolved ?? 0,
      noonParked: campaign.peaks.find((p) => p.day === d && p.peak === 'noon')?.fleet?.parked ?? null,
    };
  });

  const live = liveStations(state);
  const record: RunRecord = {
    policy: policyId,
    seed,
    days,
    nodes: extractNodes(state, purchases, cardStep),
    daily,
    peakOrders,
    purchases,
    cardChanges,
    maxGap: purchases.reduce((m, p) => Math.max(m, p.gap), 0),
    maxSaving: purchases.reduce((m, p) => Math.max(m, p.saving), 0),
    crossRiver,
    final: {
      money: campaign.money,
      spent: campaign.spent,
      stars: campaign.districts.map((d) => d.star),
      open: campaign.districts.map((d) => d.open),
      stations: live.length,
      drones: state.drones.filter((d) => !d.removed).length,
      bays: live.reduce((sum, s) => sum + s.bays, 0),
      rules: { ...state.rules },
    },
    hash: hashState(state),
  };
  if (options.expanded === true) record.expansion = expansionRecord(state, purchases);
  if (use !== null) record.mountain = use;
  if (options.shadow === true) {
    const gains = campaign.peaks.map((p) => (p.baseline === null ? null : p.onTime - p.baseline.onTime));
    const known = gains.filter((g): g is number => g !== null);
    record.shadow = { compared: known.length, total: known.reduce((sum, g) => sum + g, 0), gains };
  }
  return { record, state };
}
