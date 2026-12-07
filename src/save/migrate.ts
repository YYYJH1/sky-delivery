// 存档版本迁移：一张从版本 n 迁到 n+1 的函数表。
// 读到旧版本的存档时，从它的版本起逐版往上迁，迁完再做校验，所以校验只需要认识最新的格式。
import { GROUP_MEAL_LINE, PROMISE_STEPS, addOnTime, createBusinessRng, createBusinessState, createFleetEquipment, dayOf, emptyProcurement, emptyServiceProgress, recordBusinessTier, recordServiceDay } from '../core/index.ts';
import { isRecord } from './validate.ts';

/** 解析后的存档对象，包括外层的 format、version 等字段和里面的 state。 */
export type SaveData = Record<string, unknown>;

/** 把版本 n 的存档改成版本 n+1 的样子。可以直接改传入的对象，也可以返回新对象。version 字段由迁移流程设置。 */
export type Migration = (data: SaveData) => SaveData;

/** 键是迁移前的版本号：表里的 [n] 把版本 n 迁到 n+1。 */
export type MigrationTable = Readonly<Record<number, Migration>>;

/**
 * 版本 1 到版本 2。版本 1 是存档模块最早的格式，经营模式的页面用它存过档。做两件事：
 *   外层的内容版本从字符串改成整数。版本 1 一律写成 'v1'，没有记下真正的内容版本，
 *   经营模式的状态里记着它（campaign.contentVersion），所以优先取它，沙盒模式的状态没有，就取字符串里的数字。
 *   状态补上版本 2 的字段表要求有的字段：经营模式的 campaign 加上 away（离开结算的记录），空数组。
 *   版本 1 的字段表没有检查 capacity、returnRule、mode、removed 和 campaign，版本 1 写出的最早一批存档里可能没有它们，
 *   缺的按沙盒模式的默认值补上，已经有的原样保留。
 * 不改任何已经有的值，所以迁移之后的状态和原来的状态玩起来完全一样。
 */
function migrateV1ToV2(data: SaveData): SaveData {
  const state = data.state;
  if (isRecord(state)) {
    const config = state.config;
    if (isRecord(config)) {
      if (config.mode === undefined) config.mode = 'sandbox';
      if (config.returnRule === undefined) config.returnRule = 'home';
      if (state.capacity === undefined && typeof config.capacity === 'number') state.capacity = config.capacity;
      if (state.returnRule === undefined && typeof config.returnRule === 'string') state.returnRule = config.returnRule;
    }
    if (state.campaign === undefined) state.campaign = null;
    for (const list of [state.stations, state.drones]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) if (isRecord(item) && item.removed === undefined) item.removed = false;
    }
    const campaign = state.campaign;
    if (isRecord(campaign) && campaign.away === undefined) campaign.away = [];
  }
  // 外层的内容版本不是字符串时原样留着，让校验去报告它
  const legacy = data.contentVersion;
  if (typeof legacy === 'string') {
    const campaign = isRecord(state) ? state.campaign : undefined;
    const real = isRecord(campaign) ? campaign.contentVersion : undefined;
    if (typeof real === 'number' && Number.isInteger(real)) {
      data.contentVersion = real;
    } else {
      const digits = /^v(\d+)$/.exec(legacy);
      data.contentVersion = digits === null ? 0 : Number(digits[1]);
    }
  }
  return data;
}

/** 对象里的数组字段，不是数组时当作空的。 */
function listOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/** 补齐团餐上线前的存档。已建过第二座站的玩家在读档后的下一天开始试单。 */
export function addBusinessFields(data: SaveData): void {
  const state = data.state;
  if (!isRecord(state)) return;
  const { config, rng, campaign } = state;
  if (isRecord(config) && typeof config.seed === 'number' && isRecord(rng) && rng.business === undefined) {
    rng.business = createBusinessRng(config.seed);
  }
  for (const order of listOf(state.orders)) if (order.line === undefined) order.line = -1;
  if (!isRecord(campaign)) return;
  if (campaign.business === undefined) {
    const business = createBusinessState();
    const line = business.lines[GROUP_MEAL_LINE];
    if (line !== undefined && Array.isArray(campaign.stations) && campaign.stations.length >= 2 && typeof state.step === 'number') {
      line.openDay = dayOf(state.step) + 1;
    }
    campaign.business = business;
  }
  for (const day of listOf(campaign.days)) if (day.business === undefined) day.business = [];
}

/** 改装开放前的存档沿用原有速度和作业时间。旧小结没有绝对耗时指标。 */
export function addEquipmentFields(data: SaveData): void {
  const state = data.state;
  if (!isRecord(state)) return;
  if (state.equipment === undefined) state.equipment = createFleetEquipment();
  const { campaign } = state;
  if (!isRecord(campaign)) return;
  const { tally } = campaign;
  if (isRecord(tally) && isRecord(tally.peak) && tally.peak.handlingSteps === undefined) {
    tally.peak.handlingSteps = 0;
  }
  for (const peak of listOf(campaign.peaks)) {
    if (peak.roadSeconds === undefined) peak.roadSeconds = null;
    if (peak.handlingSeconds === undefined) peak.handlingSeconds = null;
  }
}

/**
 * 版本 2 到版本 3。经营模式的记录多了几个字段，缺的补默认值，已经有的值一个不改：
 *   campaign.goals：最近一场高峰的目标，null。
 *   每场高峰小结：cleared（整张小结的达标标记）和 baseline（小结对照）为 null，各片区一行的 line 和 met 为 null。
 *   每次日结：peaksJudged 和 peaksCleared（判过目标的场数和其中达标的场数）为 0。
 * 旧存档里的高峰没有设过目标，所以这些默认值就是当时的实情，读进来的状态玩起来与原来完全一样。
 */
function migrateV2ToV3(data: SaveData): SaveData {
  const state = data.state;
  const campaign = isRecord(state) ? state.campaign : undefined;
  if (!isRecord(campaign)) return data;
  if (campaign.goals === undefined) campaign.goals = null;
  for (const peak of listOf(campaign.peaks)) {
    if (peak.cleared === undefined) peak.cleared = null;
    if (peak.baseline === undefined) peak.baseline = null;
    for (const row of listOf(peak.districts)) {
      if (row.line === undefined) row.line = null;
      if (row.met === undefined) row.met = null;
    }
  }
  for (const day of listOf(campaign.days)) {
    if (day.peaksJudged === undefined) day.peaksJudged = 0;
    if (day.peaksCleared === undefined) day.peaksCleared = 0;
  }
  return data;
}

/** 版本 4 的机队时间和排队的计数，全零。迁移里自己写出来，不引用核心，免得以后核心改了计数的样子，旧的迁移跟着变。 */
function zeroTally(stations: number): Record<string, unknown> {
  const zeros = (n: number): number[] => new Array<number>(n).fill(0);
  return {
    peak: {
      steps: 0,
      fleet: Array.from({ length: stations }, () => zeros(5)),
      back: zeros(stations),
      takeoffWait: zeros(stations),
      queue: zeros(stations),
      sorties: zeros(stations),
    },
    day: { drones: zeros(24), used: zeros(24) },
  };
}

/**
 * 版本 3 到版本 4。经营模式的状态多了几个字段，缺的补默认值，已经有的值一个不改，只有下面第 4 项例外：
 *   1 campaign.nearestOwned：买下了就近降落。原来的存档里 state.returnRule 是 nearest 就是买下了，按它补。
 *   2 campaign.tally：机队时间和排队的计数，补成全零，包括回站飞行的计数 back。旧存档没有记过，之后的第一场高峰和第一次日结从读档的那一步起累计。
 *   3 每场高峰小结：fleet（机队时间构成）和 fleetBack（回站飞行占比）为 null，stations（各站的一行）为空数组。每次日结：busy（运力占用）为 null。
 *     旧存档没有记过这些，记录一经生成不再修改，所以旧记录里就是没有。
 *   4 campaign.unlocks.doubleBox：双层货箱改为随价签一起开放。价签已经开放而双层货箱还没开放的存档，
 *     把双层货箱的开放步补成价签的开放步，与新规则下一局从头玩出来的记录一致。核心在下一次检查开放条件时也会补开，
 *     这里先补上，读档之后马上就是新规则下的样子。
 *   5 数据员和效果记录（它们和版本 4 的其余改动在 v0.3.0 一起首次发布，所以不另升版本，这几项补进同一次迁移）：
 *     campaign.forecast：推演次数，补成 0。旧存档没有记过，读档之后每场高峰的小结加一次。
 *     campaign.effectWatches：购买的效果跟踪，补成空数组。每次日结：effects（效果行）为空数组。旧存档没有记过，旧记录里就是没有。
 *       跟踪里副本记下的数（twins）和效果行里不购买时的数（twin）也在同一个版本里：旧存档里没有跟踪和效果行，所以没有它们要补，
 *       万一跟踪已经在，twins 补成空数组。
 *     campaign.unlocks.dataClerk：数据员随价签一起到岗。价签已经开放的存档，补成价签的开放步，与双层货箱同样处理，
 *     没有开放的补成 -1。补开的同时放出「数据员已到岗」的便签，步数取读档时的步，这是迁移对已有内容唯一的追加：
 *     升级上来的玩家价签早已开放，核心不会再放这张便签，不补的话玩家不知道有推演。
 */
function migrateV3ToV4(data: SaveData): SaveData {
  const state = data.state;
  const campaign = isRecord(state) ? state.campaign : undefined;
  if (!isRecord(state) || !isRecord(campaign)) return data;
  if (campaign.nearestOwned === undefined) campaign.nearestOwned = state.returnRule === 'nearest';
  if (campaign.tally === undefined) campaign.tally = zeroTally(Array.isArray(state.stations) ? state.stations.length : 0);
  for (const peak of listOf(campaign.peaks)) {
    if (peak.fleet === undefined) peak.fleet = null;
    if (peak.fleetBack === undefined) peak.fleetBack = null;
    if (peak.stations === undefined) peak.stations = [];
  }
  for (const day of listOf(campaign.days)) {
    if (day.busy === undefined) day.busy = null;
  }
  const unlocks = campaign.unlocks;
  if (isRecord(unlocks)) {
    const tags = unlocks.priceTags;
    const box = unlocks.doubleBox;
    if (typeof tags === 'number' && tags >= 0 && (box === undefined || (typeof box === 'number' && box < 0))) unlocks.doubleBox = tags;
    if (unlocks.dataClerk === undefined) {
      const open = typeof tags === 'number' && tags >= 0;
      unlocks.dataClerk = open ? tags : -1;
      // 价签已经开放的旧存档，数据员是读档时才到岗的：放出「数据员已到岗」的便签，步数取读档时的步，升级上来的玩家才知道有推演
      const tips = campaign.tips;
      if (open && Array.isArray(tips) && !tips.some((tip) => isRecord(tip) && tip.id === 'dataClerk')) {
        tips.push({ id: 'dataClerk', step: typeof state.step === 'number' ? state.step : 0, station: null, read: false });
      }
    }
  }
  if (campaign.forecast === undefined) campaign.forecast = { charges: 0 };
  if (campaign.effectWatches === undefined) campaign.effectWatches = [];
  for (const watch of listOf(campaign.effectWatches)) {
    if (watch.twins === undefined) watch.twins = [];
  }
  for (const day of listOf(campaign.days)) {
    if (day.effects === undefined) day.effects = [];
  }
  return data;
}

/**
 * 版本 4 到版本 5。缺的字段补默认值，已经有的值一个不改，不移出任何订单和统计：
 *   state.orderBase：orders 数组第一张订单的编号，补成 0。旧存档里订单从 0 号起一张不缺，编号等于下标。
 *   state.secondBase：按秒记的三张表的起点，补成 0。旧存档里的表从第 0 秒起一秒不缺。
 *   state.config.keepHistory：保留全部历史，补成 false。
 *   业务状态、随机数流、订单业务编号、日结业务行和机队改装。
 */
function migrateV4ToV5(data: SaveData): SaveData {
  const state = data.state;
  if (!isRecord(state)) return data;
  if (state.orderBase === undefined) state.orderBase = 0;
  if (state.secondBase === undefined) state.secondBase = 0;
  const config = state.config;
  if (isRecord(config) && config.keepHistory === undefined) config.keepHistory = false;
  addBusinessFields(data);
  addEquipmentFields(data);
  return data;
}

/** 从保留的日结和当天剩余订单恢复准时单数和已达到的里程碑。 */
function migrateV5ToV6(data: SaveData): SaveData {
  addBusinessFields(data);
  addEquipmentFields(data);
  const state = data.state;
  if (!isRecord(state)) return data;
  if (state.procurement === undefined) state.procurement = emptyProcurement();
  const campaign = state.campaign;
  if (!isRecord(campaign) || campaign.progress !== undefined) return data;
  const progress = emptyServiceProgress();
  const roofStation = Array.isArray(campaign.roofStation) ? campaign.roofStation as number[] : [];
  const districts = Array.isArray(campaign.districts) ? campaign.districts.map((value) => ({
    open: isRecord(value) && value.open === true,
    star: isRecord(value) && typeof value.star === 'number' ? value.star : 1,
  })) : [];
  const service = { progress, roofStation, districts };
  let settledTo = 0;
  for (const day of listOf(campaign.days)) {
    if (typeof day.step !== 'number' || typeof day.onTime !== 'number' || typeof day.resolved !== 'number') continue;
    settledTo = Math.max(settledTo, day.step);
    const districts = listOf(day.districts).flatMap(({ district, star }) =>
      typeof district === 'number' && district >= 0 && district < 3 && typeof star === 'number' ? [{ district, star }] : [],
    );
    addOnTime(progress, day.onTime, Math.max(0, day.step - 1));
    recordServiceDay(service, { resolved: day.resolved, onTime: day.onTime, districts, step: day.step });
    for (const business of listOf(day.business)) {
      if (typeof business.line === 'number' && typeof business.tier === 'number') {
        recordBusinessTier(service, business.line, business.tier, Math.max(0, day.step - 1));
      }
    }
  }
  for (const order of listOf(state.orders)) {
    const { tOrder, tDeliver } = order;
    if (typeof tOrder === 'number' && typeof tDeliver === 'number' && tDeliver >= settledTo && tDeliver - tOrder <= PROMISE_STEPS) {
      addOnTime(progress, 1, tDeliver);
    }
  }
  campaign.progress = progress;
  return data;
}

/**
 * 版本 7 到版本 8。经营模式多了片区活动的记录 districtActivityLog。它是可选的字段，缺省就是还没有记录，
 * 旧存档读入时记录从空开始，所以这一步不补任何字段，已有的值一个不改。旧存档里已经结算的那一场活动仍在 campaign.districtActivity 里，不补进记录。
 */
function migrateV7ToV8(data: SaveData): SaveData {
  return data;
}

/** 日结二选一刚开通时的值：还没有出过卡，没有选择，也没有借来的无人机。和 core/campaign/daily-reward.ts 的 enableDailyRewards 写下的一样。 */
function initialDailyReward(): Record<string, unknown> {
  return { day: -1, cards: [], choice: null, locked: true, lent: 0 };
}

/**
 * 版本 8 到版本 9。版本 9 的可选字段见 format.ts 的版本 9 说明。这些字段缺省都是没有这项内容，所以迁移不补它们，已有的值一个不改。
 * 只有一件事要做：给原城和水乡的经营档开通日结二选一。旧档里没有 campaign.dailyReward，不补的话旧档永远不出卡。
 * 开通的写法与新开的经营档相同，出卡的条件也与新档一样：日结做完的那一天不早于内容表里的起始日，这一次日结就出卡。
 * 读档时还没到起始日的旧档，要等到起始日那一天的日结才出第一次卡。读档时已经过了起始日的旧档，读档之后的第一次日结就出卡。
 * 已经有 campaign.dailyReward 的存档（版本 8 的存档也可以带着它）原样保留。沙盒模式没有 campaign，不开通。
 * 调度挑战的状态不存档，也不经过迁移，所以挑战里没有这项内容。
 */
function migrateV8ToV9(data: SaveData): SaveData {
  const state = data.state;
  const campaign = isRecord(state) ? state.campaign : undefined;
  if (isRecord(campaign) && campaign.dailyReward === undefined) campaign.dailyReward = initialDailyReward();
  return data;
}

/** 正式的迁移表。键是迁移前的版本号，表里的 [n] 把版本 n 迁到 n+1。 */
export const MIGRATIONS: MigrationTable = {
  1: migrateV1ToV2,
  2: migrateV2ToV3,
  3: migrateV3ToV4,
  4: migrateV4ToV5,
  5: migrateV5ToV6,
  6: (data) => data,
  7: migrateV7ToV8,
  8: migrateV8ToV9,
};

export type MigrateResult = { ok: true; data: SaveData } | { ok: false; message: string };

/** 把存档从版本 from 逐版迁到版本 to。缺少某一步，或某一步出错、没有返回对象，都返回失败，不抛出。 */
export function migrateSave(data: SaveData, from: number, to: number, table: MigrationTable = MIGRATIONS): MigrateResult {
  let current = data;
  for (let version = from; version < to; version++) {
    const step: Migration | undefined = table[version];
    if (step === undefined) return { ok: false, message: `no migration from version ${version} to ${version + 1}` };
    let next: unknown;
    try {
      next = step(current);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      return { ok: false, message: `migration from version ${version} to ${version + 1} failed: ${why}` };
    }
    if (!isRecord(next)) return { ok: false, message: `migration from version ${version} to ${version + 1} did not return an object` };
    next.version = version + 1;
    current = next;
  }
  return { ok: true, data: current };
}
