// 存档的格式：一个对象，带格式标识、版本号、内容版本和保存时间，里面是完整的 SimState，序列化成 JSON 字符串。
// 写之前和读之后都做同一套校验：字段表、深度扫描，读旧版本时先做迁移。
// 模块里不读系统时钟，保存时间由调用方传入。
// 写进存储的文本有两种写法：这里的 JSON 原文（版本 1 的存档都是这样存的），或者压缩之后的导出码写法，见 code.ts。
import { CONTENT_VERSION, eastStationCanReveal, expandEastStation, expandSouthMarket, isOriginalCity, southMarketShown } from '../core/index.ts';
import type { SimState } from '../core/index.ts';
import { MIGRATIONS, addBusinessFields, addEquipmentFields, migrateSave } from './migrate.ts';
import type { MigrationTable, SaveData } from './migrate.ts';
import { NON_FINITE_ALLOWED, STATE_CHECK } from './schema.ts';
import { MAX_ISSUES, compileAllowList, describe, int, isRecord, newCtx, num, obj, scanValues, str } from './validate.ts';
import type { Check, Issue } from './validate.ts';

/** 格式标识：用来认出这是本游戏的存档，不是别的 JSON。 */
export const SAVE_FORMAT = 'sky-delivery-save';

/**
 * 存档版本号，整数。存档的结构有不兼容的改动时加一，并在迁移表里补上旧版本到新版本的函数。
 * 版本 2：外层的内容版本从字符串改成整数，和内容表的版本号 src/content/version.ts 是同一个数。
 * 状态里加了经营模式的 campaign，以及它的 away 字段，字段表据此扩充。迁移见 migrate.ts。
 * 版本 3：经营模式的高峰小结和日结多了目标线、达标标记、小结对照和每场的达标场数，campaign 多了最近一场高峰的目标 goals。
 * 这些字段都可以是 null 或 0，旧存档里没有的由迁移补上。
 * 版本 4：campaign 多了 nearestOwned（买下了就近降落，买下之后可以开关）和 tally（机队时间和排队的计数）。
 * 高峰小结多了 fleet（机队时间构成）、fleetBack（回站飞行占比）和 stations（各站的一行），日结多了 busy（各时刻的运力占用）。
 * 这些字段在旧存档的记录里可以是 null 或空数组，由迁移补上。
 * 双层货箱改为随价签开放，价签已开放而它还没开放的存档由迁移补开。
 * 同一个格式里还加了数据员和效果记录（它们和版本 4 的其余改动在 v0.3.0 一起首次发布，所以没有另升版本）：campaign 多了 forecast（推演次数）和
 * effectWatches（购买的效果跟踪，含副本记下的数 twins），日结多了 effects（效果行，含不购买时的数 twin），
 * 各项开放多了 dataClerk（数据员，随价签开放，价签已开放的存档由迁移补开）。
 * 效果记录改为与不购买的副本对照之前写出的格式 4 存档，跟踪里没有 twins，效果行里没有 twin，读档会被字段表拒绝。
 * 版本 5：状态多了 orderBase（orders 数组第一张订单的编号，也就是已经移出状态的订单张数）和 secondBase（按秒记的三张表的起点），
 * 配置多了 keepHistory（保留全部历史）。旧存档由迁移补成 0、0、false，读档和迁移都不移出任何东西。
 * 团餐和机务员在同一格式里加上业务状态、订单的业务编号、独立随机数流、日结业务行、机队改装和高峰耗时指标。
 * 版本 6：新增第二批的起降点、下午茶、夜宵、采购员与服务成绩。服务成绩从既有日结与未日结的订单恢复。
 * 版本 7：第三、四批的设施、业务事件、分时策略、常客和城市编号。旧档没有这些可选字段时按原城处理。
 * 同一格式中增加大单确认后的配送日、试单签约预约和结果。缺省时沿用已确认的大单日期与手动签约流程。
 * 大学城和商务专员留款为可选设置，旧档读入时默认关闭。
 * 地面配送车在版本 7 的格式里加了两个可选字段：状态里的 ground（路网、车库和车）和订单里的 vehicle（承运的车）。
 * 只有带车的状态才有它们，没有车的状态存出来的文本与原来逐字相同，旧存档读进来没有车、哈希不变，所以没有为它升版本、写迁移。
 * 版本 8：经营模式多了片区活动的记录 districtActivityLog（最近 7 场已结算的活动，只用于显示）。这一项可以没有，没有就是还没有记录，
 * 所以旧档读入时记录从空开始，迁移不改任何已有的值。
 * 版本 9：几项内容各自多了可选字段或取值，缺省都是没有这项内容。版本 8 的游戏读不懂它们。字段表只认四种屋顶装饰，规则表里没有 income，
 * 借来的无人机会被当成自己的无人机留下。所以升版本。版本 8 的游戏读到版本 9 的存档时，在版本检查处返回 newer-version，不去读存档的内容。
 *   campaign.dailyReward：日结二选一。day 是这组卡管哪一天。cards 是出的卡，至多两张。choice 是挑的第几张，没挑为 null。
 *     locked 表示午高峰已经开始，效果已经生效。lent 是借用无人机借来了几架。
 *   campaign.handbook：成就。done 是每项目标第一次达成的游戏日，best 是每项目标至今最好的一次。键是目标编号，没达成的项没有键。
 *   campaign.stations[].decoration：屋顶装饰多了风向袋 windsock、鸽笼 dovecote、晾衣绳 clothesline 三个取值。
 *   equipment.airPickup：返程接单。有这一项就是买下了，值是开关现在开着还是关着。
 *   drones[].loan：日结二选一借来的无人机。active 是借用中，retiring 是到了收回的时候。
 *   drones[].tEnd：字段表从整数放宽成数字。交接加速把起飞、降落、取餐和送达的用时乘 0.65，结束时刻不一定是整数。
 *   调度策略多了一个编号 income（收入优先）。它出现在 rules.select、campaign.ruleSets、campaign.dispatcher 和高峰小结的 select 里。
 *     这些字段按字符串检查，字段表不用改。
 *   config.dailyRestriction：每天定时的限飞（山城的夜市）。区域和天内的起止步。没有这一项就是没有每天的限飞。
 *   config.rangeFactor、config.cargo 和 drones[].kind：城市续航系数（满电航程是基础电池的几倍，缺省是 1）、货运无人机开放、机型（货运无人机是 cargo，
 *     普通无人机没有这一项）。三项都没有就是没有这项内容，满电航程取基础电池，停机位一架占一个。
 *   drones[].reserve 和 config.reserveLanding：就近降落开着时，手上有任务的飞机派单时预约的降落站的编号。没有预约的飞机没有 reserve，读入时补成没有预约。
 *     reserveLanding 设为 false 是不预约，没有这一项就是预约。
 *   ground.rules、ground.stations[].built 和 removed、ground.vehicles[].bought 和 removed：经营模式的车库和车。
 *     rules 是城市地图表给的建站和买车规则，built、bought 是建成和买下的那一天（当天退回按原价），removed 表示已经退回。
 *     版本 7 加的 ground 只在挑战里有，经营模式从版本 9 起才有。
 *   transfer 和 drones[].transfer：充电站。transfer.stations 是已建的充电站（位置、充电位数、在旁边排队的飞机编号 queue，经营模式里还有建在哪个候选位置 spot、
 *     建成的那一天和实付的钱 built，退回的 removed，哪一天接到过几次充电 visits），transfer.rules 是城市地图表给的建站规则（候选位置、价格、充电位数、站数上限）。
 *     drones[].transfer 是正飞往、在旁边排队或正在充电的那座充电站的编号，飞机的状态多了 9（在充电站旁边排队）和 10（在充电站充电）。
 *     这些字段都可以没有，没有就是没有充电站，飞机的状态也只会是原来的 0 到 8。
 * 挑战换过订单的成绩不在存档里。它们存在存储里的 challenge.{关卡}.v{关卡版本}.orders，读出来时各自校验，不属于存档格式，也不随存档迁移。
 *   southMarketFair.weekend 和经营周每日记录 fair.weekend 可缺省。旧档仍按普通赶集的三批各两份续送。
 *   大学城毕业季沿用片区活动的 mode、批次和订单编号。订单可有 graduation 标记，旧社团单不带。
 *   节庆夜市使用 weekend.mode 的 festival 取值。两批用 festivalLeg 区分，pickups 只记第二批直接返程接单。
 *   晚高峰可带 nightReview，按限飞期间下单的时刻记录夜市和区外准时数。
 *   配送协调员从车库、路网和当天的限飞时段推算，无需另存人员状态。
 *   operatingWeek.commission 与 previousStamps 可缺省，旧周不追记委托。
 *   campaign.stations[].decoration 增加三件营业纪念品，解锁条件取自本局日结。
 *   东站留机可带 crew.train，省略时沿用两班。活动记录的 trainOrdinary 分列首、次班到站时段的全城普通单。
 *   operatingWeek.activitySkipped 只在跳过当周的活动建议时写入，下一周和旧档都默认展示建议。
 *   operatingWeek.autoSplit 缺省为关，旧周的出餐计划照旧。
 *   周末集市的 assisted 记录现场加急份数。已请帮工但没有该记录的旧预约仍用提前备餐。
 *   campaign.earlyDays：开局前几天的来单计数，内容版本 16 起原城新开的经营档才有。day、orders、floor 是第几个游戏日、这一天老街到了几张随机订单和这一天的下限，
 *     from 是开始计数时的进度。开局站点补上的停机位记在 stations[].bays 里。写字楼区开业头一周的来单、建站按第几座定价，也看有没有这一项。
 *     这是可选字段，没有就按原来的规则走，旧存档读进来模拟和哈希不变。
 *     内容版本 15 及以前的游戏读到带它的存档也能读（字段表之外的字段不拒绝），只是不再补单，价签开放后双层货箱和数据员随即开放，所以没有为它升版本、写迁移。
 * 迁移只做一件事：读入版本 8 及以前的经营档时开通日结二选一，把 campaign.dailyReward 补成还没有出过卡的初始值。出卡的条件与新档一样：日结做完的那一天不早于内容表里的起始日，这一次日结就出卡。
 * 沙盒模式没有 campaign，不开通。已经有这一项的存档原样保留，其余的字段一个不补。
 */
export const SAVE_VERSION = 9;

/**
 * 内容版本号，取自内容表的 src/content/version.ts。内容表（地图、价格、星级线等）改到会影响已有存档时，
 * 在那里把它加一。内容表不进存档，存档只记这个版本号。读到内容版本不同的存档时照常读，内容表按当前版本生效，
 * 读档的结果里标出 contentChanged。
 */
export { CONTENT_VERSION };

/** 存档文本的长度上限（字符数）。超过的直接拒绝，不去解析。 */
export const MAX_SAVE_CHARS = 64 * 1024 * 1024;

export interface SaveFile {
  format: typeof SAVE_FORMAT;
  version: number;
  contentVersion: number;
  /** 保存时的墙上时间，毫秒，由调用方传入。 */
  savedAt: number;
  /** 浏览器写档时刻。会话从离开的时刻计算收益，两个时刻可能不同。 */
  writtenAt?: number;
  state: SimState;
}

/** 读档或写档没有通过的原因。 */
export type FailureCode =
  | 'parse' // 不是合法的 JSON，例如被截断
  | 'size' // 文本太长
  | 'format' // 不是对象，或格式标识不对
  | 'version' // 版本号缺失或不是非负整数
  | 'newer-version' // 版本号比这个游戏认识的新
  | 'migrate' // 缺少某一步迁移，或迁移出错
  | 'schema' // 缺少必要的字段，或字段类型不对
  | 'non-finite' // 数字是 NaN 或无穷（在 JSON 里表现为 null）
  | 'serialize' // 状态无法写成 JSON
  | 'code' // 导出码的写法不对
  | 'checksum' // 导出码的校验和对不上
  | 'inflate'; // 导出码解压失败

export interface FailureReason {
  code: FailureCode;
  message: string;
  /** 具体哪些字段有问题，最多 MAX_ISSUES 条。 */
  issues: Issue[];
}

export interface FormatOptions {
  /** 当前存档版本。默认 SAVE_VERSION。测试里用更高的版本号演示迁移。 */
  currentVersion?: number;
  /** 迁移表。默认 MIGRATIONS。 */
  migrations?: MigrationTable;
  /** 状态的字段表。默认 STATE_CHECK。核心给 SimState 加了字段、字段表也扩充之后，从这里换进去。 */
  stateCheck?: Check;
  /** 允许出现非有限数字的字段路径。默认 NON_FINITE_ALLOWED。 */
  allowNonFinite?: readonly string[];
  /** 当前内容版本。默认 CONTENT_VERSION。 */
  contentVersion?: number;
}

export function failure(code: FailureCode, message: string, issues: Issue[] = []): { ok: false; reason: FailureReason } {
  return { ok: false, reason: { code, message, issues } };
}

function summarize(issues: Issue[]): string {
  const first = issues[0];
  if (first === undefined) return 'invalid save';
  const where = first.path === '' ? '' : `${first.path}: `;
  // 记下的问题最多 MAX_ISSUES 条，到了这个数说明后面可能还有
  const more = issues.length > 1 ? ` (and ${issues.length - 1}${issues.length >= MAX_ISSUES ? '+' : ''} more)` : '';
  return `${where}${first.message}${more}`;
}

/** 整份存档的检查：外层字段加上里面的状态，再对全部内容做深度扫描。 */
export function validateSaveData(data: SaveData, options: FormatOptions = {}): Issue[] {
  const ctx = newCtx();
  obj({ format: str, version: int, contentVersion: int, savedAt: num, state: options.stateCheck ?? STATE_CHECK }, { writtenAt: num })(data, ctx);
  scanValues(data, ctx, compileAllowList(options.allowNonFinite ?? NON_FINITE_ALLOWED));
  return ctx.issues;
}

export type SerializeResult = { ok: true; text: string } | { ok: false; reason: FailureReason };

/**
 * 把状态写成存档文本。写之前先做同样的校验，状态里有 NaN、无穷或 JSON 存不下的东西时拒绝，
 * 免得把一份读不回来的存档写进去，顶掉好的备份。
 */
export function serializeSave(state: SimState, savedAtMs: number, options: FormatOptions = {}, writtenAtMs?: number): SerializeResult {
  const file: SaveFile = {
    format: SAVE_FORMAT,
    version: options.currentVersion ?? SAVE_VERSION,
    contentVersion: options.contentVersion ?? CONTENT_VERSION,
    savedAt: savedAtMs,
    ...(writtenAtMs === undefined ? {} : { writtenAt: writtenAtMs }),
    state,
  };
  const issues = validateSaveData(file as unknown as SaveData, options);
  if (issues.length > 0) {
    const code = issues.some((issue) => issue.kind === 'non-finite') ? 'non-finite' : 'schema';
    return failure(code, summarize(issues), issues);
  }
  try {
    return { ok: true, text: JSON.stringify(file) };
  } catch (error) {
    return failure('serialize', error instanceof Error ? error.message : String(error));
  }
}

export interface LoadedSave {
  ok: true;
  state: SimState;
  /** 存档里记的保存时间（墙上时间，毫秒）。 */
  savedAt: number;
  writtenAt?: number;
  /** 迁移之后的版本，等于当前版本。 */
  version: number;
  contentVersion: number;
  /** 存档的内容版本与当前的内容版本不同。内容表按当前版本生效，读档照常进行，界面不需要提示。 */
  contentChanged: boolean;
  /** 存档文件原来的版本号，没有迁移时为 null。 */
  migratedFrom: number | null;
}

export type ParseResult = LoadedSave | { ok: false; reason: FailureReason };

/** 解析、迁移、校验一份已经 JSON.parse 过的存档对象。 */
export function parseSaveData(data: unknown, options: FormatOptions = {}): ParseResult {
  const current = options.currentVersion ?? SAVE_VERSION;
  if (!isRecord(data)) return failure('format', `a save must be a JSON object, got ${describe(data)}`);
  if (data.format !== SAVE_FORMAT) return failure('format', `unknown format ${describe(data.format)}`);
  const version = data.version;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) {
    return failure('version', `the save version must be a non-negative integer, got ${describe(version)}`);
  }
  if (version > current) {
    return failure('newer-version', `the save version ${version} is newer than the supported version ${current}`);
  }
  let work: SaveData = data;
  let migratedFrom: number | null = null;
  if (version < current) {
    const migrated = migrateSave(work, version, current, options.migrations ?? MIGRATIONS);
    if (!migrated.ok) return failure('migrate', migrated.message);
    work = migrated.data;
    migratedFrom = version;
  } else if (options.stateCheck === undefined && current === SAVE_VERSION && typeof work.contentVersion === 'number') {
    // 格式 5 在开发期间新增业务和改装字段。按内容版本补齐对应的历史字段。
    if (work.contentVersion <= 6) addBusinessFields(work);
    if (work.contentVersion <= 7) addEquipmentFields(work);
  }
  const issues = validateSaveData(work, options);
  if (issues.length > 0) {
    const code = issues.some((issue) => issue.kind === 'non-finite') ? 'non-finite' : 'schema';
    return failure(code, summarize(issues), issues);
  }
  const contentVersion = work.contentVersion as number;
  let state = work.state as SimState;
  if (options.stateCheck === undefined && isOriginalCity(state.config.city)) {
    const needsSouth = contentVersion < CONTENT_VERSION && state.campaign?.ending != null && !southMarketShown(state);
    const needsEast = eastStationCanReveal(state);
    if (needsSouth || needsEast) {
      state = structuredClone(state);
      if (needsSouth) expandSouthMarket(state);
      if (needsEast) expandEastStation(state);
    }
  }
  // 没有降落预约的飞机在存档里省略 reserve，没有去充电站的飞机省略 transfer，读回来补上，让所有飞机的对象形状相同
  for (const drone of state.drones) {
    if (!('reserve' in drone)) drone.reserve = undefined;
    if (!('transfer' in drone)) drone.transfer = undefined;
    if (!('farTrip' in drone)) drone.farTrip = undefined;
  }
  return {
    ok: true,
    state,
    savedAt: work.savedAt as number,
    ...(typeof work.writtenAt === 'number' ? { writtenAt: work.writtenAt } : {}),
    version: current,
    contentVersion,
    contentChanged: contentVersion !== (options.contentVersion ?? CONTENT_VERSION),
    migratedFrom,
  };
}

/** 解析一份存档文本。 */
export function parseSave(text: string, options: FormatOptions = {}): ParseResult {
  if (typeof text !== 'string') return failure('format', `a save must be text, got ${describe(text)}`);
  if (text.length > MAX_SAVE_CHARS) return failure('size', `the save text is longer than ${MAX_SAVE_CHARS} characters`);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return failure('parse', `not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  return parseSaveData(data, options);
}
