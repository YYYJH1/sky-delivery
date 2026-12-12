// 山城的经营规则：各片区的来单率、开通价格和显示条件、山顶景区的周末倍数、开局订单、店的菜品类别、医院的急送占比。
// 地图（店、楼、屋顶、环路）在 mountain_v1.ts，由脚本生成。这里的数是手写的。
// 片区下标同 mountain_v1.ts：0 西坡餐街，1 谷地广场，2 东坡小区，3 山顶景区。
import type { DishKind } from './shop_kinds_v1.ts';
import type { CityPricesV1, DistrictRateV1, OpeningOrderV1 } from './table_types.ts';

/** 天内的控制点，三个原片区共用的 17 个点。 */
const DAY_POINTS = [0, 45, 60, 75, 120, 135, 150, 170, 178, 186, 205, 220, 232, 283, 295, 330, 360];

/**
 * 各片区的订单规律，写法同 districts_v1.ts。
 * 西坡的曲线和基础来单率同老街：晚高峰略高于午高峰，开局就开通。
 * 谷地广场的晚高峰是夜市，午高峰是它的六成。东坡小区同大学城的曲线，晚高峰集中。
 * 山顶景区午间游客多，晚上少，每七天里最后两天的周末倍数见 MOUNTAIN_SUMMIT_WEEKEND。
 */
export const MOUNTAIN_DISTRICT_RATES: readonly DistrictRateV1[] = [
  {
    id: 'westSlope',
    baseRate: 10,
    curveSeconds: DAY_POINTS,
    curveRate: [0.15, 0.15, 0.315, 0.7, 0.7, 0.315, 0.21, 0.15, 0.15, 0.15, 0.15, 0.55, 1.0, 1.0, 0.45, 0.15, 0.105],
    opening: [],
  },
  {
    id: 'valleyPlaza',
    baseRate: 30,
    curveSeconds: DAY_POINTS,
    curveRate: [0.1, 0.1, 0.3, 0.6, 0.6, 0.3, 0.2, 0.2, 0.2, 0.25, 0.4, 0.7, 1.0, 1.0, 0.5, 0.2, 0.1],
    opening: [0.35, 0.65],
  },
  {
    id: 'eastSlope',
    baseRate: 48,
    curveSeconds: DAY_POINTS,
    curveRate: [0.2, 0.2, 0.2, 0.3, 0.3, 0.2, 0.2, 0.2, 0.2, 0.2, 0.2, 0.55, 1.0, 1.0, 0.45, 0.2, 0.14],
    opening: [0.35, 0.65],
  },
  {
    id: 'summit',
    baseRate: 22,
    curveSeconds: DAY_POINTS,
    curveRate: [0.1, 0.1, 0.4, 1.0, 1.0, 0.5, 0.3, 0.3, 0.3, 0.3, 0.3, 0.5, 0.6, 0.6, 0.3, 0.15, 0.1],
    opening: [0.35, 0.65],
  },
];

/**
 * 山城的价格表：飞机、停机位、建站、起降口、双层货箱、就近降落、货运无人机和机务员的改装。
 * 车库、车和充电站的价格在地图表里（mountain_v1.ts 的 MOUNTAIN_GROUND_RULES 和 MOUNTAIN_TRANSFER，由生成脚本写出），开通片区的价格是下面的 MOUNTAIN_DISTRICT_OPEN_PRICE。
 */
export const MOUNTAIN_PRICES: CityPricesV1 = {
  droneBase: 75,
  droneGrowth: 1.3,
  bayBase: 105,
  bayGrowth: 1.38,
  stationBase: [330, 1900, 2800, 3600],
  maxStations: 5,
  gatePrice: [0, 240, 900],
  doubleBoxPrice: 180,
  nearestLandingPrice: 600,
  cargoFactor: 4,
  mechanicPrice: 500,
  speedPrices: [480, 2200, 4800],
  handlingPrices: [1200, 3600],
  batteryPrice: 1400,
};

/** 开通各片区的价格，下标是片区编号，西坡开局就开通。 */
export const MOUNTAIN_DISTRICT_OPEN_PRICE: readonly number[] = [0, 200, 2600, 3200];

/**
 * 片区的显示条件：片区 district 在片区 after 达到 star 星时显示价签。写法同 UNLOCKS_V1.show。
 * 谷地和东坡沿用原城的两个显示开放项（西坡三星显示谷地，谷地四星显示东坡）。
 * 山顶景区在东坡开通之后，东坡到过三星时显示，三星也是开通山顶景区要的星级（economy_v1 的 districtOpenStars），所以显示了就能开。
 * 原城和水乡里最后一个片区在上一个片区四星时才显示，东坡的准时率在现有机制下到不了四星，取四星时山顶景区永远不出现。
 */
export const MOUNTAIN_SHOW: readonly { district: number; after: number; star: number }[] = [
  { district: 1, after: 0, star: 3 },
  { district: 2, after: 1, star: 4 },
  { district: 3, after: 2, star: 3 },
];

/** 山城的结局：四个片区都到这一星。初值同原城和水乡的 STARS_V1.endingStar。词表 system.endingMountain 里写着这个星级。 */
export const MOUNTAIN_ENDING_STAR = 4;

/** 山顶景区的周末：游戏日从 0 数起，每 period 天里第 days 里的这几天来单乘 multiplier。 */
export const MOUNTAIN_SUMMIT_WEEKEND = { district: 3, period: 7, days: [5, 6], multiplier: 2 } as const;

/**
 * 抽店时同片区的店的权重倍数，下标是片区编号：西坡 2（同 SAME_DISTRICT_BONUS），谷地和东坡 4，山顶景区 8（对应南岸街市的 SOUTH_MARKET_LOCAL_BONUS）。
 * 谷地和东坡补了自己的店之后，送往东坡的单里西坡的店（跨谷单）占约两成（东坡一星最多 22%，四星起 17.5%），送往谷地的单里谷地自己的店占五成多到六成多。
 * 东坡取 3 时跨谷单更多，但满配之后慢的局停很久、钱堆着，所以取 4。
 */
export const MOUNTAIN_LOCAL_BONUS: readonly number[] = [2, 4, 4, 8];

/** 开局的五张订单，都在西坡：时刻和出餐步数同原城，店取开局就开的店，楼取西坡里离店近的。步是游戏开始后的步，一步 0.1 秒。 */
export const MOUNTAIN_OPENING_ORDERS: readonly OpeningOrderV1[] = [
  { step: 0, merchant: 0, building: 4, portion: 1, prepSteps: 60 },
  { step: 100, merchant: 2, building: 3, portion: 1, prepSteps: 50 },
  { step: 180, merchant: 4, building: 8, portion: 1, prepSteps: 70 },
  { step: 186, merchant: 3, building: 10, portion: 1, prepSteps: 60 },
  { step: 360, merchant: 10, building: 9, portion: 1, prepSteps: 50 },
];

/**
 * 店的菜品类别，按店的下标排。业务候选和订单备注用它。
 * 西坡 0 到 16，谷地 17 到 28，东坡 29 到 34，山顶景区 35 到 39。
 */
export const MOUNTAIN_SHOP_DISH_KINDS: readonly DishKind[] = [
  'noodle', 'riceNoodle', 'riceBowl', 'dumpling', 'malatang', 'sweetSoup', 'malatang', 'grill', 'pancake',
  'noodle', 'riceBowl', 'riceNoodle', 'malatang', 'sweetSoup', 'friedRice', 'grill', 'noodle',
  'pancake', 'riceNoodle', 'grill', 'coffee', 'sweetSoup', 'sweetSoup', 'noodle', 'friedRice', 'riceBowl', 'sweetSoup', 'malatang', 'dumpling',
  'riceBowl', 'malatang', 'dumpling', 'friedRice', 'noodle', 'grill',
  'coffee', 'sweetSoup', 'noodle', 'grill', 'malatang',
];

/**
 * 急送业务里送往医院的占比：地图里有医院时，每张急送单有这么大的概率送往医院，店取离医院最近的几家。
 * 没有医院的地图不受影响。
 */
export const MOUNTAIN_EXPRESS_HOSPITAL_SHARE = 0.5;
/** 送往医院的急送单，从离医院最近的几家已开张的店里选。 */
export const MOUNTAIN_EXPRESS_HOSPITAL_SHOPS = 3;

/**
 * 山城里货运无人机开放：新开的山城经营档配置里带 cargo: true（和城市续航系数 MOUNTAIN_RANGE_FACTOR 一起，由 core/cities.ts 的 cityConfigDefaults 给出）。
 * 改成 false 时山城里买不了货运无人机，货运无人机本身的数在 cargo_v1.ts。
 */
export const MOUNTAIN_CARGO_OPEN = true;
