// SimState 的字段表。核心给状态加字段或改字段时，改这里：
//   1. 新增的顶层字段，在 SIM_STATE_SHAPE 里加一行。
//   2. 某类记录（订单、飞机、站点、经营模式的各种记录）多了字段，在对应的 fields({...}) 里按类型加上字段名。
//   3. 字段表之外的字段不会让校验失败，所以忘了加也不会拒绝存档，只是那个字段没有被检查类型。
//   4. 字段的含义变了，或者必须有的字段多了，要升 SAVE_VERSION 并在迁移表里写旧版本到新版本的函数，
//      让旧存档在校验之前先变成新的样子。
// 通常只检查类型。业务档位和店铺索引另查范围，按秒统计的起点另查是否晚于当前步。
// 结束的订单会被清理，订单在数组里的下标不一定等于它的编号。
// 凡是由除法或取整算出来的数（百分数、四段时间的份额），这里一律按「数字」检查，不要求是整数：
// 多挡一种本来不会出现的损坏，不值得冒「合法的存档被拒绝」的风险，那样玩家就存不了档。
import { ANNIVERSARIES, CITY_IDS, BUSINESS_V1, DAILY_REWARD_KINDS, DAILY_REWARD_V1, DAY_STEPS, DISPATCH_BACKLOG_MAX, DroneState, DISPATCH_PERIODS, DISTRICT_EAST_STATION, FESTIVAL_MARKET, DISTRICT_ACTIVITIES, DISTRICT_ACTIVITY_LOG_LIMIT, FLEET_UPGRADES_V1, HANDBOOK_DECORATION_IDS, MILESTONE_IDS, MILESTONE_REWARDS, OPERATING_WEEK_DAYS, REWARD_LIMITS, ROAD_MODES, WEEKEND_MARKET, southFairRules, STEPS_PER_SECOND, VehicleState, isDistrictActivityDistrict, isGroundDispatchMode, mapForCity, reservesDistrictActivityCrew } from '../core/index.ts';
import type { Drone, GroundState, TransferState } from '../core/index.ts';
import { arr, bool, fields, int, isRecord, natural, nullable, num, obj, recordOf, report, str } from './validate.ts';
import type { Check, Ctx, Shape } from './validate.ts';

/**
 * 允许出现非有限数字（NaN、Infinity）的字段，按路径写，[*] 代表任意下标。
 * 核对过：SimState 里没有合法的非有限数字。核心里的 Infinity 只出现在派单时的临时变量，
 * NaN 只出现在按需计算的指标里，都不在状态里。所以这张表是空的。
 * 要注意 JSON 写不出非有限的数字，它们会变成 null。以后如果核心真的在状态里放了这样的数字，
 * 光在这里放行不够，序列化时还要给它们一个专门的写法，并升存档版本。
 */
export const NON_FINITE_ALLOWED: readonly string[] = [];

const RNG_STATE: Check = obj(fields({ int: 'a b c d' }));
const RULES: Check = obj(fields({ str: 'select zone pool' }));
const FLIGHT_RESTRICTION_SHAPE = obj(fields({ num: 'x0 y0 x1 y1', natural: 'start end' }));
const FLIGHT_RESTRICTION: Check = (value, ctx) => {
  FLIGHT_RESTRICTION_SHAPE(value, ctx);
  if (!isRecord(value)) return;
  const { x0, x1, y0, y1, start, end } = value;
  if (typeof x0 === 'number' && typeof x1 === 'number' && x1 <= x0 ||
      typeof y0 === 'number' && typeof y1 === 'number' && y1 <= y0 ||
      typeof start === 'number' && typeof end === 'number' && (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start)) {
    report(ctx, 'invalid flight restriction bounds or time window');
  }
};

/** 每天定时的限飞：区域和一次性的相同，start 和 end 是天内的步，end 不超过一天的步数。 */
const DAILY_RESTRICTION: Check = (value, ctx) => {
  FLIGHT_RESTRICTION(value, ctx);
  if (isRecord(value) && typeof value.end === 'number' && value.end > DAY_STEPS) report(ctx, 'expected a daily flight restriction to end within the day');
};

/** 城市续航系数：大于 0、不超过 4 的数。 */
const RANGE_FACTOR: Check = (value, ctx) => {
  num(value, ctx);
  if (typeof value === 'number' && Number.isFinite(value) && !(value > 0 && value <= 4)) report(ctx, 'expected a range factor greater than 0 and at most 4');
};

const CONFIG: Check = obj({
  ...fields({
    str: 'scenario layout mode returnRule',
    int: 'mapSeed seed drones extraBays capacity',
    num: 'peakRate gateInterval chargeTime',
    bool: 'constantRate noonDestinations keepHistory',
  }),
  rules: RULES,
  orderEndStep: nullable(int),
}, { city: oneOf(CITY_IDS), flightRestriction: FLIGHT_RESTRICTION, dailyRestriction: DAILY_RESTRICTION, rangeFactor: RANGE_FACTOR, cargo: bool, reserveLanding: bool });

const WORLD: Check = obj({
  ...fields({ num: 'width height', str: 'digest' }),
  districts: arr(obj(fields({ str: 'id', num: 'x0 x1 y0 y1' }))),
  merchants: arr(obj(fields({ num: 'x y weight', int: 'district rank' }))),
  buildings: arr(obj(fields({ num: 'x y', int: 'district' }))),
  buildingsByDistrict: arr(arr(int)),
  cumWeights: arr(arr(num)),
});

const STATION: Check = obj({
  ...fields({ int: 'id bays occupied gateFree gateInterval', num: 'x y', bool: 'removed' }),
  queue: arr(int),
});

function boundedInt(min: number, max: number): Check {
  return (value, ctx) => {
    int(value, ctx);
    if (typeof value === 'number' && Number.isInteger(value) && (value < min || value > max)) {
      report(ctx, `expected an integer between ${min} and ${max}`);
    }
  };
}

const BUSINESS_LINE_ID = boundedInt(0, 6);
const BUSINESS_TIER = boundedInt(1, Math.max(...BUSINESS_V1.lines.map((line) => line.tiers.length)));
const ORIGINAL_MAP = mapForCity('original');
/** 店编号的上限按店最多的那座城市算：山城有 40 家店，比原城多。 */
const MAX_SHOPS = Math.max(...CITY_IDS.map((city) => mapForCity(city).shops.length));
const SHOP_ID = boundedInt(0, MAX_SHOPS - 1);
const ROOF_ID = boundedInt(0, ORIGINAL_MAP.roofs.length - 1);
const BUILDING_ID = boundedInt(0, ORIGINAL_MAP.buildings.length - 1);
const ACTIVITY_DISTRICT: Check = (value, ctx) => {
  if (!isDistrictActivityDistrict(value)) report(ctx, 'expected a district with an activity');
};

function oneOf(labels: readonly string[]): Check {
  return (value, ctx) => {
    if (typeof value !== 'string' || !labels.includes(value)) report(ctx, 'unexpected value');
  };
}

function upgradeFactor(allowed: readonly number[]): Check {
  return (value, ctx) => {
    num(value, ctx);
    if (typeof value === 'number' && Number.isFinite(value) && !allowed.includes(value)) {
      report(ctx, 'expected a fleet upgrade factor');
    }
  };
}

const EQUIPMENT: Check = obj({
  mechanicHired: bool,
  speedFactor: upgradeFactor(FLEET_UPGRADES_V1.speed.factors),
  handlingFactor: upgradeFactor(FLEET_UPGRADES_V1.handling.factors),
}, {
  starterSpeedFactor: upgradeFactor([1, FLEET_UPGRADES_V1.starterSpeedFactor]),
  batteryFactor: upgradeFactor([1, FLEET_UPGRADES_V1.battery.factor]),
  airPickup: bool,
});
const PROCUREMENT: Check = obj({
  hired: bool,
  reserve: natural,
  targets: arr(obj(fields({ natural: 'station bays drones' }))),
}, {
  reserveCampus: bool,
  reserveSpecialist: bool,
});

// tEnd 是起飞、降落、取餐和送达的结束时刻：作业用时乘改装和日结奖励的系数（交接加速是 0.65），所以不一定是整数，按数字检查。
const DRONE: Check = obj({
  ...fields({
    int: 'id home state station load target queuedAt departed',
    num: 'x y battery tx ty tEnd',
    bool: 'returning stranded removed',
  }),
  route: arr(obj(fields({ int: 'kind order' }))),
  onboard: arr(int),
}, { reserve: natural, loan: oneOf(['active', 'retiring']), kind: oneOf(['cargo']), transfer: natural, farTrip: bool });

const ORDER: Check = obj({
  ...fields({
    int: 'id tOrder merchant building district portion units prepDone home status tAssign tArrive tPick tDeliver tCancel drone departed gateWait manualAt',
    num: 'amount dMB rev tip',
    bool: 'early shared',
  }),
  line: boundedInt(-1, 6),
}, { regular: bool, weekSupport: bool, southMarketFair: bool, festivalLeg: oneOf(['out', 'back']), districtActivity: ACTIVITY_DISTRICT, graduation: bool, districtActivityCrew: bool, vehicle: natural });

const STATS: Check = obj({
  stranded: int,
  landWait: arr(arr(num)),
  bayEmpty: arr(arr(num)),
  bayTotal: arr(arr(num)),
  early: arr(obj(fields({ int: 'step order day peak', str: 'rule' }))),
  ruleChanges: arr(obj(fields({ int: 'step', str: 'column from to' }))),
  flightTotal: arr(num),
  flightLoaded: arr(num),
});

// ---- 经营模式（state.campaign）----

/** 一笔可以当天原价退回的购买。 */
const PURCHASE: Check = obj(fields({ int: 'day', num: 'paid' }));

const DAY_DISTRICT: Check = obj({
  ...fields({ int: 'district fromStar star n onTime cancelled', str: 'kind' }),
  onTimePct: nullable(num),
  cancelPct: nullable(num),
  needOnTimePct: nullable(num),
  needCancelPct: nullable(num),
  newShops: arr(obj(fields({ int: 'shop', str: 'direction' }))),
});

/** 日结效果保留购买前的数值。机队改装可以从没有该指标的旧高峰小结开始跟踪。 */
const EFFECT_LINE_FIELDS = {
  ...fields({ str: 'kind peak', int: 'beforeDay afterDay', num: 'after twin' }),
  station: nullable(int),
  level: nullable(int),
};
const CHECK_EFFECT = obj({ ...EFFECT_LINE_FIELDS, before: num });
const CHECK_EQUIPMENT_EFFECT = obj({ ...EFFECT_LINE_FIELDS, before: nullable(num) });
const EFFECT_LINE: Check = (value, ctx) => {
  const check = isRecord(value) && (value.kind === 'flightSpeed' || value.kind === 'handling' || value.kind === 'landingPad' || value.kind === 'tripleBox') ? CHECK_EQUIPMENT_EFFECT : CHECK_EFFECT;
  check(value, ctx);
};

const BUSINESS_RESULT: Check = obj(fields({ natural: 'day total onTime' }));
const BUSINESS_BATCH: Check = obj({
  ...fields({ natural: 'day firstOrder total', bool: 'trial' }), shop: nullable(SHOP_ID), tier: BUSINESS_TIER,
}, { planned: arr(obj({ ...fields({ natural: 'tick prepSteps' }), shop: SHOP_ID, building: BUILDING_ID })), orderIds: arr(natural) });
const EVENT_TIME = fields({ natural: 'day start end' });
const BUSINESS_EVENTS: Record<string, Check> = {
  rain: obj({ ...EVENT_TIME, kind: oneOf(['rain']) }),
  festival: obj({ ...EVENT_TIME, kind: oneOf(['festival']), shop: SHOP_ID }),
  businessSurge: obj({ ...EVENT_TIME, kind: oneOf(['businessSurge']), line: boundedInt(0, 5) }),
};
const BUSINESS_EVENT: Check = (value, ctx) => {
  const kind = isRecord(value) ? value.kind : undefined;
  const check = typeof kind === 'string' && Object.hasOwn(BUSINESS_EVENTS, kind) ? BUSINESS_EVENTS[kind] : undefined;
  if (check === undefined) report(ctx, 'unknown business event');
  else check(value, ctx);
};
const LARGE_OFFER: Check = obj({
  ...fields({ natural: 'day count', bool: 'accepted' }),
  shop: SHOP_ID,
  building: BUILDING_ID,
  batch: nullable(BUSINESS_BATCH),
  result: nullable(BUSINESS_RESULT),
}, { dispatchDay: natural });
const BUSINESS_DAY: Check = obj({
  ...fields({ natural: 'total onTime' }),
  line: BUSINESS_LINE_ID,
  tier: nullable(BUSINESS_TIER),
  event: nullable(str),
  eventTier: nullable(BUSINESS_TIER),
}, { pending: bool });
const BUSINESS_LINE: Check = obj({
  ...fields({ str: 'phase', natural: 'goodDays badDays' }),
  tier: BUSINESS_TIER,
  maxTier: BUSINESS_TIER,
  openDay: nullable(natural),
  candidates: arr(SHOP_ID),
  shop: nullable(SHOP_ID),
  trialDay: nullable(natural),
  trialResult: nullable(BUSINESS_RESULT),
  startDay: nullable(natural),
  pending: nullable(obj({ ...fields({ natural: 'day', bool: 'paused' }), shop: nullable(SHOP_ID), tier: BUSINESS_TIER }, { end: bool })),
  batch: nullable(BUSINESS_BATCH),
  recent: arr(BUSINESS_RESULT),
}, { trialSign: oneOf(['requested', 'slotsFull']) });
const BUSINESS: Check = obj({ officeOpenedDay: nullable(natural), lines: arr(BUSINESS_LINE) }, {
  expansion: obj({
    sinceDay: natural,
    specialistHired: bool,
    today: nullable(BUSINESS_EVENT),
    tomorrow: nullable(BUSINESS_EVENT),
    offer: nullable(LARGE_OFFER),
  }),
  events: obj({ today: nullable(BUSINESS_EVENT), tomorrow: nullable(BUSINESS_EVENT) }, { last: oneOf(['rain', 'festival', 'businessSurge']) }),
});

const DAY_RECORD: Check = obj({
  ...fields({ int: 'day step ordered resolved onTime late cancelled pending peaksJudged peaksCleared', num: 'income' }),
  districts: arr(DAY_DISTRICT),
  busy: nullable(arr(num)),
  effects: arr(EFFECT_LINE),
  business: arr(BUSINESS_DAY),
}, { businessNotice: BUSINESS_EVENT });

/** 副本（不购买的一份）在一场高峰里的指标，数是除法算出来的，按数字检查。 */
const EFFECT_TWIN: Check = obj(fields({ int: 'day', str: 'peak', num: 'value' }));

/** 一笔购买的效果跟踪：购买前的数值，还要写几次日结，和副本记下的数。 */
const EFFECT_WATCH: Check = obj({
  ...fields({ str: 'kind', int: 'step', natural: 'left' }),
  station: nullable(int),
  level: nullable(int),
  peak: nullable(str),
  beforeDay: nullable(int),
  before: nullable(num),
  twins: arr(EFFECT_TWIN),
}, { merchantIds: arr(SHOP_ID) });

/** 数据员的推演次数。 */
const FORECAST: Check = obj(fields({ natural: 'charges' }));

/** 小结对照：同一批订单按开局策略的结果。 */
const PEAK_BASELINE: Check = obj({
  ...fields({ int: 'orders onTime late lateOpen cancelled', num: 'revenue', bool: 'lowLoad' }),
  districts: arr(obj({ ...fields({ int: 'district n onTime' }), pct: nullable(num) })),
});

/** 机队时间构成：五项是按最大余数分配出来的百分数，按数字检查。 */
const PEAK_FLEET: Check = obj(fields({ num: 'loaded empty work queue parked' }));

/** 小结里一座站的一行。 */
const PEAK_STATION_ROW: Check = obj({
  ...fields({ int: 'station sorties', num: 'landWaitAvg takeoffWaitPct queuePct' }),
  gateWait: nullable(num),
  fleet: nullable(PEAK_FLEET),
});

const DELIVERY_COUNT = obj(fields({ natural: 'onTime total' }));
const PEAK_RECORD: Check = obj({
  ...fields({ int: 'day step orders onTime late lateOpen cancelled', num: 'revenue', str: 'peak select', bool: 'changedMidPeak' }),
  districts: arr(
    obj({
      ...fields({ int: 'district n onTime' }),
      pct: nullable(num),
      delta: nullable(num),
      line: nullable(num),
      met: nullable(bool),
    }),
  ),
  segments: nullable(obj(fields({ num: 'waitDrone waitGate waitPrep road' }))),
  early: nullable(int),
  main: obj(fields({ str: 'id' })),
  extra: nullable(obj(fields({ str: 'id' }))),
  cleared: nullable(bool),
  baseline: nullable(PEAK_BASELINE),
  fleet: nullable(PEAK_FLEET),
  fleetBack: nullable(num), // 回站飞行占比，下取整的百分数，按数字检查
  roadSeconds: nullable(num),
  handlingSeconds: nullable(num),
  stations: arr(PEAK_STATION_ROW),
}, {
  merchantWait: arr(obj(fields({ natural: 'steps orders' }))),
  nightReview: obj({ market: DELIVERY_COUNT, outside: DELIVERY_COUNT }),
  campusReview: obj({ ...fields({ natural: 'local fromOffice campus' }), office: DELIVERY_COUNT }),
});

/** 最近一场高峰各片区的目标。 */
const PEAK_GOALS: Check = obj({
  ...fields({ int: 'day step', str: 'peak' }),
  goals: arr(obj({ ...fields({ int: 'district', str: 'kind basis' }), line: nullable(num) })),
});

/** 机队时间和排队的计数：当场高峰的，和当天各时刻的。back 是按归属站累计的回站飞行架·步数。 */
const PEAK_TALLY: Check = obj({
  ...fields({ natural: 'steps handlingSteps' }),
  fleet: arr(arr(natural)),
  back: arr(natural),
  takeoffWait: arr(natural),
  queue: arr(natural),
  sorties: arr(natural),
});

const DAY_TALLY: Check = obj({ drones: arr(natural), used: arr(natural) });

const TIP_RECORD: Check = obj({
  ...fields({ str: 'id', int: 'step', bool: 'read' }),
  station: nullable(int),
}, { business: obj({ line: BUSINESS_LINE_ID }, {
  ...fields({ natural: 'count onTime' }),
  tier: BUSINESS_TIER,
  trialSign: oneOf(['signed', 'slotsFull']),
}) });

const SERVICE_PROGRESS: Check = obj({
  onTime: natural,
  milestones: arr(obj({ id: oneOf(MILESTONE_IDS), step: natural, roof: ROOF_ID, reward: nullable(oneOf(MILESTONE_REWARDS)) })),
  rewards: obj({
    businessSlots: boundedInt(0, REWARD_LIMITS.businessSlots),
    padSlots: boundedInt(0, REWARD_LIMITS.padSlots),
    forecastSlots: boundedInt(0, REWARD_LIMITS.forecastSlots),
    discounts: boundedInt(0, REWARD_LIMITS.discounts),
    businessTiers: arr(boundedInt(0, 1)),
  }),
});

const DISPATCHER_PLANS: Check = arr(obj({
  rules: RULES,
  fallback: nullable(obj({ backlog: boundedInt(1, DISPATCH_BACKLOG_MAX), select: str })),
}));
const DISPATCHER: Check = obj({
  periods(value, ctx) {
    DISPATCHER_PLANS(value, ctx);
    if (Array.isArray(value) && value.length !== DISPATCH_PERIODS.length) report(ctx, 'unexpected dispatch period count');
  },
  since: int,
  triggeredAt: nullable(natural),
  manual: bool,
});

const DISTRICT_ID = boundedInt(0, ORIGINAL_MAP.districts.length - 1);
const WEEK_FOCUS = { day: natural, district: DISTRICT_ID, peak: oneOf(['noon', 'evening']) };
const WEEK_MEAL_MODE = oneOf(['concentrated', 'split']);
const WEEK_DAY = obj({
  ...WEEK_FOCUS,
  ...fields({ natural: 'onTime total otherOnTime otherTotal supportOnTime supportTotal mealOnTime mealTotal', bool: 'met' }),
}, {
  donor: obj({ district: DISTRICT_ID, ordinary: DELIVERY_COUNT }),
  mealBatches: arr(DELIVERY_COUNT),
  fair: obj({ slot: oneOf(['early', 'late']), market: DELIVERY_COUNT, tea: DELIVERY_COUNT, south: DELIVERY_COUNT }, {
    weekend: obj({ batches: arr(DELIVERY_COUNT), fee: natural, net: num }, {
      assisted: boundedInt(0, WEEKEND_MARKET.count),
      festival: obj({ pickups: boundedInt(0, FESTIVAL_MARKET.waveSize), supper: DELIVERY_COUNT }),
    }),
  }),
});
const WEEK_SUPPORT = obj({
  ...WEEK_FOCUS, station: natural,
  drones(value, ctx) {
    arr(natural)(value, ctx);
    if (Array.isArray(value) && (value.length < 1 || value.length > 2 || new Set(value).size !== value.length)) {
      report(ctx, 'expected one or two distinct support drones');
    }
  },
});
const OPERATING_WEEK: Check = obj({
  number: boundedInt(1, Number.MAX_SAFE_INTEGER),
  startDay: natural,
  days(value, ctx) {
    arr(WEEK_DAY)(value, ctx);
    if (Array.isArray(value) && value.length > OPERATING_WEEK_DAYS) report(ctx, 'too many week results');
  },
  support(value, ctx) {
    arr(WEEK_SUPPORT)(value, ctx);
    if (Array.isArray(value) && value.length > OPERATING_WEEK_DAYS) report(ctx, 'too many support assignments');
  },
  mealPlan: WEEK_MEAL_MODE,
  mealNext: nullable(obj({ day: natural, mode: WEEK_MEAL_MODE })),
}, {
  commission: oneOf(['support', 'meals']),
  autoSplit: bool,
  activitySkipped: bool,
  previousStamps: obj({ support: natural, meals: natural }),
  districts(value, ctx) {
    arr(DISTRICT_ID)(value, ctx);
    if (Array.isArray(value) && (value.length < 3 || value.length > ORIGINAL_MAP.districts.length || new Set(value).size !== value.length)) {
      report(ctx, 'expected a set of three to five operating districts');
    }
  },
});

const FAIR: Check = (value, ctx) => {
  const weekend = isRecord(value) ? value.weekend : undefined;
  const mode = isRecord(weekend) && (weekend.mode === 'split' || weekend.mode === 'concentrated' || weekend.mode === 'festival') ? weekend.mode : undefined;
  const { count, reward, waveSize } = southFairRules(mode);
  obj({
    day: natural,
    shop: SHOP_ID,
    slot: oneOf(['early', 'late']),
    orderIds(value, ctx) {
      arr(natural)(value, ctx);
      if (Array.isArray(value) && (value.length > count || value.length % waveSize !== 0 || new Set(value).size !== value.length)) {
        report(ctx, 'expected distinct order ids in complete fair waves');
      }
    },
    result: nullable(obj({
      onTime: boundedInt(0, count),
      total: boundedInt(count, count),
      bonus: boundedInt(0, reward),
    })),
  }, { weekend: mode === 'festival'
    ? obj({ mode: oneOf(['festival']), helper: (v, c) => { if (v !== false) report(c, 'unexpected festival helper'); }, fee: boundedInt(0, 0), pickups: boundedInt(0, waveSize) })
    : obj({ mode: WEEK_MEAL_MODE, helper: bool, fee: natural }, { assisted: boundedInt(0, count) }) })(value, ctx);
};

const TRAIN_CHOICE = { train: oneOf(['first', 'second']) };
function checkTrain(value: Record<string, unknown>, ctx: Ctx): void {
  if (isRecord(value.crew) && value.crew.train !== undefined && (value.mode !== 'trainStaged' || value.district !== DISTRICT_EAST_STATION)) {
    report(ctx, 'only staged trains can select a crew window');
  }
}

const ACTIVITY_MODES = Object.values(DISTRICT_ACTIVITIES).flatMap((rule) => [...rule.modes]);

const ACTIVITY_SHAPE: Check = obj({
  day: natural,
  district: ACTIVITY_DISTRICT,
  shops: arr(SHOP_ID),
  mode: oneOf(ACTIVITY_MODES),
  crew: nullable(obj({
    station: natural,
    drones(value, ctx) {
      arr(natural)(value, ctx);
      if (Array.isArray(value) && (value.length < 1 || value.length > 2 || new Set(value).size !== value.length)) {
        report(ctx, 'expected one or two distinct activity drones');
      }
    },
  }, TRAIN_CHOICE)),
  orderIds: arr(natural),
  result: nullable(obj(fields({ natural: 'onTime total bonus crewOnTime' }))),
});

const DISTRICT_ACTIVITY: Check = (value, ctx) => {
  ACTIVITY_SHAPE(value, ctx);
  if (isRecord(value)) checkTrain(value, ctx);
  if (!isRecord(value) || !isDistrictActivityDistrict(value.district)) return;
  const rule = DISTRICT_ACTIVITIES[value.district];
  const modes: readonly string[] = rule.modes;
  if (typeof value.mode !== 'string' || !modes.includes(value.mode) ||
      (value.crew !== null) !== reservesDistrictActivityCrew(value.mode)) {
    report(ctx, 'district activity mode and crew must match the district');
  }
  if (Array.isArray(value.shops) && (value.shops.length !== (value.mode === 'twoShops' ? 2 : 1) || new Set(value.shops).size !== value.shops.length)) {
    report(ctx, 'activity shops do not match the packing plan');
  }
  if (Array.isArray(value.orderIds) && (value.orderIds.length > rule.count || new Set(value.orderIds).size !== value.orderIds.length)) {
    report(ctx, 'too many or duplicate activity order ids');
  }
};

const ACTIVITY_BATCH: Check = (value, ctx) => {
  obj({ shop: SHOP_ID, onTime: natural, total: natural })(value, ctx);
  if (isRecord(value) && typeof value.onTime === 'number' && typeof value.total === 'number' && value.onTime > value.total) {
    report(ctx, 'a batch cannot have more on-time orders than orders');
  }
};

const ACTIVITY_RECORD_SHAPE: Check = obj({
  ...fields({ natural: 'day onTime late cancelled' }),
  district: ACTIVITY_DISTRICT,
  mode: oneOf(ACTIVITY_MODES),
  crew: nullable(obj({ station: natural, count: boundedInt(1, 2) }, TRAIN_CHOICE)),
  batches: arr(ACTIVITY_BATCH),
  peakDistrict: DISTRICT_ID,
  peakPct: nullable(boundedInt(0, 100)),
}, { southEvening: DELIVERY_COUNT, trainOrdinary: obj({ first: DELIVERY_COUNT, second: DELIVERY_COUNT }) });

/** 活动记录：查类型、范围和有没有抽调。不查各项加起来是不是活动的单数，内容表改了单数之后旧记录照样能读。 */
const ACTIVITY_RECORD: Check = (value, ctx) => {
  ACTIVITY_RECORD_SHAPE(value, ctx);
  if (isRecord(value)) {
    checkTrain(value, ctx);
    if (value.trainOrdinary !== undefined && value.district !== DISTRICT_EAST_STATION) report(ctx, 'only east station has train counts');
  }
  if (isRecord(value) && typeof value.mode === 'string' && (value.crew !== null) !== reservesDistrictActivityCrew(value.mode)) {
    report(ctx, 'district activity record crew must match the mode');
  }
};

const ACTIVITY_LOG: Check = (value, ctx) => {
  arr(ACTIVITY_RECORD)(value, ctx);
  if (Array.isArray(value) && value.length > DISTRICT_ACTIVITY_LOG_LIMIT) report(ctx, 'too many district activity records');
};

/** 日结二选一：两张卡之内，选择要么没挑要么是其中一张，借来的架数不超过内容表里的数。 */
const DAILY_REWARD: Check = (value, ctx) => {
  obj({
    ...fields({ int: 'day', bool: 'locked' }),
    cards: arr(oneOf(DAILY_REWARD_KINDS)),
    choice: nullable(natural),
    lent: boundedInt(0, DAILY_REWARD_V1.loanCount),
  })(value, ctx);
  if (!isRecord(value) || !Array.isArray(value.cards)) return;
  if (value.cards.length > 2 || (typeof value.choice === 'number' && value.choice >= value.cards.length)) {
    report(ctx, 'expected at most two reward cards and a choice among them');
  }
};
/**
 * 成就：每项目标第一次达成的游戏日和至今最好的一次，键是目标编号。键的名单会随内容增减，所以不写死，
 * 只要求每一项都是非负整数。可以没有，没有就是成就还是空的。
 */
const HANDBOOK: Check = obj({ done: recordOf(natural), best: recordOf(natural) });

const CAMPAIGN: Check = obj({
  ...fields({ int: 'contentVersion delivered', num: 'money spent refunded', bool: 'nearestOwned' }),
  income: arr(num),
  districts: arr(obj(fields({ bool: 'open', int: 'star' }))),
  shopOpen: arr(bool),
  cumWeights: arr(arr(num)),
  roofStation: arr(int),
  stations: arr(obj({ ...fields({ int: 'roof gateLevel' }), built: PURCHASE, bays: arr(PURCHASE) }, {
    kind: oneOf(['landingPad']), gatePaid: natural,
    extension: obj({ roof: ROOF_ID, purchase: PURCHASE }),
    decoration: oneOf(['plants', 'lantern', 'awning', 'flag', ...HANDBOOK_DECORATION_IDS, ...ANNIVERSARIES.map(item => item.id)]),
  })),
  drones: arr(PURCHASE),
  opening: obj({ orders: arr(int), done: bool }),
  rating: arr(obj(fields({ int: 'misses noUpgrade' }))),
  // 各项开放的键会随内容增减，所以不写死名单，只要求每一项都是整数（-1 表示还没开放）
  unlocks: recordOf(int),
  ruleSets: nullable(obj({ noon: RULES, evening: RULES })),
  days: arr(DAY_RECORD),
  peaks: arr(PEAK_RECORD),
  tips: arr(TIP_RECORD),
  ending: nullable(obj(fields({ int: 'step days orders' }))),
  goals: nullable(PEAK_GOALS),
  away: arr(obj(fields({ int: 'step', num: 'seconds amount' }))),
  tally: obj({ peak: PEAK_TALLY, day: DAY_TALLY }),
  forecast: FORECAST,
  business: BUSINESS,
  effectWatches: arr(EFFECT_WATCH),
  progress: SERVICE_PROGRESS,
}, {
  dispatcher: DISPATCHER,
  campusOpenedAt: natural,
  operatingWeek: OPERATING_WEEK,
  southMarketFair: FAIR,
  districtActivity: DISTRICT_ACTIVITY,
  districtActivityLog: ACTIVITY_LOG,
  dailyReward: DAILY_REWARD,
  earlyDays: obj(fields({ natural: 'day orders floor', num: 'from' })),
  handbook: HANDBOOK,
  neighborhood: arr(obj({
    ...fields({ natural: 'onTime repeats' }), building: BUILDING_ID, shop: SHOP_ID,
  })),
});

// ---- 地面配送（state.ground）----
// 没有车的状态没有这个字段，所以它是可选的顶层字段，不在 SIM_STATE_SHAPE 里。
// 除了类型，还检查各处的编号都在路网里、路段真的连着、车的位置落在路段上，免得读进来一份坏档之后，车在移动时才出错。

const GROUND_SHAPE: Check = obj({
  network: obj({
    nodes: arr(obj({ ...fields({ num: 'x y' }), shops: arr(natural), buildings: arr(natural) })),
    edges: arr(obj({ ...fields({ natural: 'a b' }), modes: arr(oneOf(ROAD_MODES)) })),
  }),
  mode: oneOf(['eta', 'reserveDuringRestriction']),
  stations: arr(obj(fields({ natural: 'node' }), { built: PURCHASE, removed: bool })),
  vehicles: arr(obj({
    ...fields({ natural: 'id home at', int: 'capacity state tEnd load', num: 'offset' }),
    path: arr(natural),
    route: arr(obj(fields({ int: 'kind order' }))),
    onboard: arr(int),
  }, { bought: PURCHASE, removed: bool })),
}, {
  rules: obj({ ...fields({ natural: 'district stationPrice vehiclePrice', int: 'maxStations vehicleSlots vehicleCapacity' }), stationNodes: arr(natural) }),
});

const VEHICLE_STATES: readonly number[] = Object.values(VehicleState);
const MOVING_STATES: readonly number[] = [VehicleState.ToShop, VehicleState.ToDoor, VehicleState.Return];
const BUSY_STATES: readonly number[] = [VehicleState.ToShop, VehicleState.Prep, VehicleState.Pick, VehicleState.ToDoor, VehicleState.Drop];

const GROUND: Check = (value, ctx) => {
  const before = ctx.total;
  GROUND_SHAPE(value, ctx);
  if (ctx.total > before || !isRecord(value)) return; // 结构不对，不再做关联检查
  const ground = value as unknown as GroundState;
  const bad = (path: (string | number)[], message: string): void => {
    ctx.path.push(...path);
    report(ctx, message);
    ctx.path.splice(ctx.path.length - path.length, path.length);
  };
  const { nodes, edges } = ground.network;
  if (nodes.length === 0) bad(['network', 'nodes'], 'expected at least one road node');
  const joined = new Map<string, number>();
  edges.forEach((edge, i) => {
    const from = nodes[edge.a];
    const to = nodes[edge.b];
    if (edge.a >= edge.b || to === undefined || from === undefined) {
      bad(['network', 'edges', i], 'expected two different road nodes with the lower number first');
      return;
    }
    if (joined.has(`${edge.a},${edge.b}`)) bad(['network', 'edges', i], 'the same road is listed twice');
    if (from.x === to.x && from.y === to.y) bad(['network', 'edges', i], 'a road joins two nodes at the same position');
    if (edge.modes.length === 0) bad(['network', 'edges', i], 'expected at least one way of travelling');
    joined.set(`${edge.a},${edge.b}`, Math.sqrt((to.x - from.x) * (to.x - from.x) + (to.y - from.y) * (to.y - from.y)));
  });
  const seen = { shops: new Set<number>(), buildings: new Set<number>() };
  nodes.forEach((node, i) => {
    for (const kind of ['shops', 'buildings'] as const) {
      for (const id of node[kind]) {
        if (seen[kind].has(id)) bad(['network', 'nodes', i, kind], `${kind === 'shops' ? 'shop' : 'building'} ${id} is attached to more than one road node`);
        seen[kind].add(id);
      }
    }
  });
  ground.stations.forEach((station, i) => {
    if (station.node >= nodes.length) bad(['stations', i, 'node'], 'expected a road node');
  });
  const rules = ground.rules;
  if (rules !== undefined) {
    if (rules.stationNodes.some((node) => node >= nodes.length)) bad(['rules', 'stationNodes'], 'expected road nodes');
    if (new Set(rules.stationNodes).size !== rules.stationNodes.length) bad(['rules', 'stationNodes'], 'the same road node is listed twice');
    if (rules.maxStations < 1 || rules.vehicleSlots < 1 || rules.vehicleCapacity < 1) bad(['rules'], 'expected at least one station, one vehicle slot and one portion');
  }
  const lengthOf = (a: number, b: number): number | undefined => joined.get(`${Math.min(a, b)},${Math.max(a, b)}`);
  ground.vehicles.forEach((v, i) => {
    const problem = (key: string, message: string): void => bad(['vehicles', i, key], message);
    if (v.id !== i) problem('id', 'expected the vehicle number to equal its position');
    if (v.home >= ground.stations.length) problem('home', 'expected a ground station');
    else if (v.removed !== true && ground.stations[v.home]?.removed === true) problem('home', 'expected a vehicle that is still in use to belong to a ground station that is still in use');
    if (v.removed === true && (v.state !== VehicleState.Idle || v.route.length > 0 || v.onboard.length > 0)) problem('removed', 'expected a refunded vehicle to be idle and empty');
    if (v.capacity < 1) problem('capacity', 'expected a capacity of at least one portion');
    if (!VEHICLE_STATES.includes(v.state)) problem('state', 'unknown vehicle state');
    if (v.load < 0) problem('load', 'expected a non-negative load');
    if (v.route.some((stop) => stop.kind !== 0 && stop.kind !== 1)) problem('route', 'expected pickup or drop stops');
    if (v.at >= nodes.length || v.path.some((node) => node >= nodes.length)) {
      problem('path', 'expected road nodes');
      return;
    }
    let previous = v.at;
    for (const node of v.path) {
      if (lengthOf(previous, node) === undefined) {
        problem('path', 'expected each step of the path to follow a road');
        return;
      }
      previous = node;
    }
    const first = v.path[0];
    const length = first === undefined ? 0 : (lengthOf(v.at, first) as number);
    if (v.offset < 0 || v.offset > length) problem('offset', 'expected the position to lie on the road it is travelling');
    if (MOVING_STATES.includes(v.state) && v.path.length === 0) problem('path', 'expected a moving vehicle to have a road ahead');
    if (BUSY_STATES.includes(v.state) !== (v.route.length > 0)) problem('route', 'expected a route exactly when the vehicle has a task');
  });
  if (!isGroundDispatchMode(ground.mode)) bad(['mode'], 'unknown ground dispatch mode');
};

// ---- 充电站（state.transfer）----
// 没有建过充电站的状态没有这个字段，所以它是可选的顶层字段，不在 SIM_STATE_SHAPE 里。
// 它和飞机互相指着：飞机的 transfer 指向一座充电站，充电站的排队名单里是在旁边排队的飞机。这些关联放在 STATE_CHECK 里检查，
// 免得读进来一份坏档之后，飞机去了一座不存在的充电站，或者排队的飞机永远没人放行。

const TRANSFER_SHAPE: Check = obj({
  stations: arr(obj({ ...fields({ natural: 'id', int: 'slots', num: 'x y' }), queue: arr(natural) }, { spot: natural, built: PURCHASE, removed: bool, visits: obj(fields({ natural: 'day count' })) })),
}, {
  rules: obj({
    ...fields({ natural: 'district price', int: 'slots maxStations' }),
    spots: arr(obj(fields({ num: 'x y' }))),
  }),
});

const TRANSFER_DRONE_STATES: readonly number[] = [DroneState.Fly, DroneState.TransferQueue, DroneState.Charge];

/** 充电站和飞机的关联。形状已经通过之后才调用。 */
function checkTransferLinks(state: Record<string, unknown>, ctx: Ctx): void {
  const transfer = state.transfer as TransferState | undefined;
  const drones = state.drones as Drone[];
  const stations = state.stations as unknown[];
  const bad = (path: (string | number)[], message: string): void => {
    ctx.path.push(...path);
    report(ctx, message);
    ctx.path.splice(ctx.path.length - path.length, path.length);
  };
  const charging = new Map<number, number>();
  drones.forEach((d, i) => {
    const onTransferState = d.state === DroneState.TransferQueue || d.state === DroneState.Charge;
    if (d.farTrip !== undefined && (d.farTrip !== true || d.route.length === 0)) bad(['drones', i, 'farTrip'], 'expected a far-trip mark only on a drone that has a task');
    if (d.transfer === undefined) {
      if (onTransferState) bad(['drones', i, 'transfer'], 'expected a drone queueing or charging at a transfer station to say which one');
      return;
    }
    const at = transfer?.stations[d.transfer];
    if (at === undefined || at.removed === true) {
      bad(['drones', i, 'transfer'], 'expected a transfer station that is still in use');
      return;
    }
    if (!TRANSFER_DRONE_STATES.includes(d.state)) bad(['drones', i, 'state'], 'expected a drone with a transfer station to be flying, queueing or charging');
    if (!d.returning || d.route.length > 0) bad(['drones', i, 'transfer'], 'expected a drone with a transfer station to be flying home without a task');
    if (d.target < 0 || d.target >= stations.length) bad(['drones', i, 'target'], 'expected the station a drone returns to after charging');
    if (d.state === DroneState.Charge) charging.set(d.transfer, (charging.get(d.transfer) ?? 0) + 1);
    if (d.state === DroneState.TransferQueue && !at.queue.includes(i)) bad(['drones', i, 'state'], 'expected a drone queueing at a transfer station to be in its queue');
  });
  if (transfer === undefined) return;
  const rules = transfer.rules;
  transfer.stations.forEach((t, i) => {
    if (t.id !== i) bad(['transfer', 'stations', i, 'id'], 'expected the transfer station number to equal its position');
    if (t.slots < 1) bad(['transfer', 'stations', i, 'slots'], 'expected at least one charging slot');
    if ((charging.get(i) ?? 0) > t.slots) bad(['transfer', 'stations', i], 'expected no more drones charging than charging slots');
    if (t.removed === true && (t.queue.length > 0 || drones.some((d) => d.transfer === i))) bad(['transfer', 'stations', i, 'removed'], 'expected a refunded transfer station to have no drones');
    if (new Set(t.queue).size !== t.queue.length) bad(['transfer', 'stations', i, 'queue'], 'the same drone is queued twice');
    t.queue.forEach((id, k) => {
      const d = drones[id];
      if (d === undefined || d.removed || d.state !== DroneState.TransferQueue || d.transfer !== i) bad(['transfer', 'stations', i, 'queue', k], 'expected a queued drone waiting at this transfer station');
    });
    if (rules !== undefined && t.spot !== undefined && t.spot >= rules.spots.length) bad(['transfer', 'stations', i, 'spot'], 'expected a candidate spot');
  });
  if (rules !== undefined) {
    if (rules.spots.length === 0 || rules.slots < 1 || rules.maxStations < 1) bad(['transfer', 'rules'], 'expected at least one spot, one charging slot and one station');
  }
}

/** SimState 的顶层字段表。 */
export const SIM_STATE_SHAPE: Shape = {
  config: CONFIG,
  world: WORLD,
  step: natural,
  rng: obj({ orders: RNG_STATE, dispatch: RNG_STATE, business: RNG_STATE }, { eastStation: RNG_STATE }),
  rules: RULES,
  capacity: int,
  returnRule: str,
  equipment: EQUIPMENT,
  procurement: PROCUREMENT,
  stations: arr(STATION),
  drones: arr(DRONE),
  orders: arr(ORDER),
  orderBase: natural,
  pending: arr(int),
  openQueue: arr(int),
  stats: STATS,
  secondBase: natural,
  campaign: nullable(CAMPAIGN),
};

const checkShape = obj(SIM_STATE_SHAPE, { ground: GROUND, transfer: TRANSFER_SHAPE });

/** 默认的状态检查。按秒统计的起点不能晚于当前步。 */
export const STATE_CHECK: Check = (value, ctx) => {
  const before = ctx.total;
  checkShape(value, ctx);
  if (!isRecord(value)) return;
  if (ctx.total === before) checkTransferLinks(value, ctx);
  const { secondBase, step } = value;
  if (typeof secondBase === 'number' && typeof step === 'number' && secondBase > Math.floor(step / STEPS_PER_SECOND)) {
    ctx.path.push('secondBase');
    report(ctx, 'history begins after the current step');
    ctx.path.pop();
  }
};
