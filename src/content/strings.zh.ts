// 中文词表：游戏内全部给玩家看的文字都放在这里，别处的代码里不写中文字符串。
// 一样东西只有一个名称，以这里的写法为准。文字按出现的位置分组：常驻界面、调度台、改装、高峰小结、日结、
// 引导便签、系统提示、命令失败的原因、目标与对照（metrics）、店名与订单备注。
//
// 占位符写成 {name}，用 fmt() 填入。参数缺失、多余或不是有限数时 fmt() 抛错，类型检查也会指出。
//
// 几处写法的约定：
// - 一行里有几件各自摆放的东西（速度纸条、价签、菜单、日程纸条），拆成一条一个键，不写进同一个字符串。
// - 高峰小结和日结的长小票逐行拆开，只放文字，对齐和分隔线由界面排。
// - 小结的标题和时段里的高峰名、起止时刻是参数 {peak}、{start}、{end}。
// - common.money 和 common.percent 是金额和百分数的通用写法。
// - 文字里写死的数字（秒数、起降口间隔、增减的百分比）要和内容表、核心里的数值一致，改数值时要同步改这里。
//   改装名称里的价格是 {price} 参数，价格由界面从核心取，不写在这里。
// - 栏目名、卡名、价签是不带标点的名词或动宾短语，卡面说明动词开头且不加句号，
//   教程便签和系统提示是句号收尾的完整句，命令失败的原因是不加句号的短语。
//
// 用法：
//   fmt(STR.hud.ticket, { balance: 120, earned: 35 })    文字写成 STR 里的字面量，类型检查核对参数名
//   reasonText('notEnoughMoney', { shortfall: 30 })      命令失败的提示，按核心返回的原因取
//   ruleCard('prioOffice')                               规则编号对应的名称、说明、代价，名称里带片区
//   districtName(1)  peakName('noon')  stationNumeral(2) 片区、高峰、站号的写法
//   SHOPS[0]  notesFor(kind, building)                   店名与菜名，订单备注
//
// 常用的参数名：
//   amount 金额  balance 资金  earned 今日收入  revenue 收入  price 价格  refund 退还的钱
//   shortfall 还差多少钱  cost 费用  district 片区  previous 上一片区  station 站号（汉字，用 stationNumeral）
//   count 数量  seconds 秒数  day 第几天  time 时刻  peak 高峰名  star 星级  limit 上限
//   onTime 准时率  cancelRate 取消率  needOnTime 要求的准时率  needCancelRate 要求的取消率
//   city 城市名  career 经营档名  clock 游戏内的时刻  money 资金（标题画面的小票）
//   level 起降口等级  after twin 效果记录里现在的数和不购买时的数（核心存原始的数，界面里秒数和单数保留一位小数，百分数取整数）
//   marginText needText 片区纸条补充行的两段文字（已经填好的句子）  text 改装单里适用条件和对应指标的一段文字
//   runs better worse 推演的订单序列数，更好和更差的次数  option 推演的选项名称  column 调度台的栏名  card 卡名  reason 失败原因
//
// 这里的文字不用分号和破折号，不出现程序内部的名称。

import { MOUNTAIN_SHOP_DISH_KINDS } from './mountain_rules_v1.ts';
import { MOUNTAIN_RANGE_FACTOR } from './mountain_v1.ts';
import { SHOP_DISH_KINDS_V1 } from './shop_kinds_v1.ts';
import type { DishKind } from './shop_kinds_v1.ts';
import type { CityId } from './cities_v1.ts';

export type { DishKind } from './shop_kinds_v1.ts';

// ---- 占位符的类型和填入函数 ----

/** 从模板里取出花括号里的参数名：'资金 ¥{balance}' 得到 'balance'。 */
export type ParamNames<S extends string> = S extends `${string}{${infer P}}${infer Rest}` ? P | ParamNames<Rest> : never;

export type ParamValue = string | number;

/** 模板需要的参数：每个占位符一项，多一项或少一项都是类型错误。 */
export type FmtParams<S extends string> = { readonly [K in ParamNames<S>]: ParamValue };

/** 没有占位符的模板不带参数，有占位符的模板带一个参数对象。 */
export type FmtArgs<S extends string> = [ParamNames<S>] extends [never] ? [] : [params: FmtParams<S>];

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

function formatTemplate(template: string, params: Readonly<Record<string, ParamValue>> | undefined): string {
  const given = params ?? {};
  const used = new Set<string>();
  const text = template.replace(PLACEHOLDER, (_match, name: string) => {
    const value = Object.hasOwn(given, name) ? given[name] : undefined;
    if (value === undefined) throw new Error(`strings: missing param "${name}" for template "${template}"`);
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error(`strings: param "${name}" is not a finite number for template "${template}"`);
    }
    used.add(name);
    return String(value);
  });
  for (const key of Object.keys(given)) {
    if (!used.has(key)) throw new Error(`strings: unexpected param "${key}" for template "${template}"`);
  }
  if (/[{}]/.test(text)) throw new Error(`strings: malformed placeholder in template "${template}"`);
  return text;
}

/**
 * 把参数填进模板：fmt(STR.hud.ticket, { balance: 120, earned: 35 })。
 * 参数缺失、多余或不是有限数时抛错。模板用 STR 里的字面量，类型检查会核对参数名。
 */
export function fmt<S extends string>(template: S, ...args: FmtArgs<S>): string {
  return formatTemplate(template, args[0] as Readonly<Record<string, ParamValue>> | undefined);
}

// ---- 名称：片区、高峰、站 ----

/** 各片区的名称，下标是核心里的片区序号。 */
export const DISTRICTS = ['老街', '写字楼区', '大学城', '南岸街市', '东站街区'] as const;
/** 各城市的片区名，下标同各自地图里的片区序号。 */
export const HARBOR_DISTRICTS = ['堤岸内港', '西岛渔市', '东岛海湾'] as const;
export const MOUNTAIN_DISTRICTS = ['西坡餐街', '谷地广场', '东坡小区', '山顶景区'] as const;
export type DistrictIndex = 0 | 1 | 2 | 3 | 4;

export function districtName(index: DistrictIndex, city?: CityId): string {
  if (index === 1 && city === 'waterTown') return STR.city.waterMarket;
  if (city === 'mountain' || city === 'harbor') {
    const local = ((city === 'harbor' ? HARBOR_DISTRICTS : MOUNTAIN_DISTRICTS) as readonly string[])[index];
    if (local === undefined) throw new RangeError(`strings: no ${city} district ${String(index)}`);
    return local;
  }
  const name = DISTRICTS[index];
  if (name === undefined) throw new RangeError(`strings: no district ${String(index)}`);
  return name;
}

/** 两个订单高峰。 */
export const PEAKS = { noon: '午高峰', evening: '晚高峰' } as const;
export type PeakKey = keyof typeof PEAKS;

export function peakName(peak: PeakKey): string {
  if (!Object.hasOwn(PEAKS, peak)) throw new RangeError(`strings: no peak ${String(peak)}`);
  return PEAKS[peak];
}

const NUMERALS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'] as const;

/** 站号的汉字写法：1 得到「一」，11 以上用数字。用在 {station}号站 里。 */
export function stationNumeral(n: number): string {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`strings: bad station number ${String(n)}`);
  return NUMERALS[n] ?? String(n);
}

/** 星级的汉字写法，与站号相同：3 得到「三」。用在「升{star}星」里。 */
export function starNumeral(n: number): string {
  return stationNumeral(n);
}

/** 新店位置里的方位词。核心给出方位的编号，见 placeDirection。 */
export const PLACE_WORDS = { east: '东边', south: '南边', west: '西边', north: '北边', middle: '中间' } as const;
export type PlaceWord = keyof typeof PLACE_WORDS;

/** 新店的位置：片区加方位，例如「老街北边」。用在日结的新店一行里。 */
export function placeName(district: DistrictIndex, direction: PlaceWord, city?: CityId): string {
  if (!Object.hasOwn(PLACE_WORDS, direction)) throw new RangeError(`strings: no direction ${String(direction)}`);
  return `${districtName(district, city)}${PLACE_WORDS[direction]}`;
}

// 要在几处出现的文案只写一次。
const SETTINGS = '设置';
const CREDITS = '制作人员';
const NEED_DOUBLE_BOX = '需要先购买双层货箱';
const NEED_TWO_STATIONS = '需要先建成第二个站点';
const NEED_MECHANIC = '需要先招聘机务员';
const SPEED_WHEN = '在途时间较长，例如跨片区配送较多';
const SPEED_METRIC = '每单在途秒数';
const HANDOVER_WHEN = '起飞、降落、取餐或送达占用时间较多';
const HANDOVER_METRIC = '每单作业秒数（不含等待出餐）';
const DAY_TIME = '第 {day} 天　{time}';
// 日结二选一的提示里写出改选的入口，名称与入口的按钮和页面标题相同
const SERVICE_PAGE = '配送数据';
const DAY_END_REOPEN = '查看最近日结';
const REWARD_DEFAULT_MARK = '默认';
// 山城无人机的满电航程是原城和水乡的百分之几，取自内容表的续航系数
const MOUNTAIN_RANGE_PERCENT = Math.round(MOUNTAIN_RANGE_FACTOR * 100);

// ---- 界面文字 ----

export const STR = {
  cityLife: {
    miniWindow: '置顶小窗',
    miniUnavailable: '暂时无法打开置顶小窗。',
    miniStaff: '{name}　{status}',
    miniPeak: '{peak}　准时 {onTime}/{total}',
    miniClock: DAY_TIME,
    decoration: '屋顶装饰',
    decorations: { none: '撤下装饰', plants: '盆栽', lantern: '灯串', awning: '条纹遮阳棚', flag: '信号旗', windsock: '风向袋', dovecote: '鸽笼', clothesline: '晾衣绳',
      roofSign: '蓝底站牌', starLights: '星光灯架', centurySign: '百日灯牌',
    },
    souvenirTerms: '免费，可随时撤下。资金仍为 ¥{balance}。',
    souvenirWear: '换上{name}',
    souvenirOn: '已装{name}',
    decorationGate: '片区达到{star}星后解锁',
    decorationFlagGate: '通过任意一关调度挑战后解锁',
    decorationHandbookGate: '达成 {count} 项成就后解锁',
    regulars: '常客档案',
    enable: '记录常客',
    intro: '开始记录后，同一楼宇的普通订单准时送达满 {count} 单，就有机会收到常客复购。',
    none: '暂无符合条件的常客',
    record: '楼宇 {building}　准时送达 {onTime} 单　准时复购 {repeats} 单',
    regularTag: '常客复购　{order}',
  },
  city: {
    original: '原城',
    waterTown: '水乡',
    mountain: '山城',
    harbor: '滨海',
    travelHarbor: '前往滨海',
    harborTip: '西岛午市忙。开通前留够建站和买首架无人机的钱。',
    pierPrio: '开通西岛渔市后解锁',
    pierRoundtrip: '西岛渔市达到三星后解锁',
    pierTea: '西岛渔市达到二星后开放',
    waterMarket: '渡口集市',
    current: '当前城市　{city}',
    travelWater: '前往水乡',
    travelMountain: '前往山城',
    travelOriginal: '返回原城',
    waterBrief: '水乡另存一档，屋顶少。小、中、大屋顶的停机位上限分别是 4、6、8 个。渡口集市的订单在下午四点前后最集中。',
    marketTip: '点击地图上的价签，开通渡口集市。集市订单在下午四点前后最集中。',
    marketPrio: '开通渡口集市后解锁',
    marketRoundtrip: '渡口集市达到三星后解锁',
    marketTea: '渡口集市达到二星后开放',
    valleyTip: '点击地图上的价签，开通谷地广场。谷地广场晚上有夜市。订单集中在晚高峰。',
    valleyPrio: '开通谷地广场后解锁',
    valleyRoundtrip: '谷地广场达到三星后解锁',
    mountainPool: '需要先购买双层货箱或货运无人机',
    valleyTea: '谷地广场达到二星后开放',
  },
  coast: {
    title: '滨海试线',
    tag: '独立练习',
    brief: '从码头送货上岛，再从岛上取餐送回堤岸。换个站位，看看哪一程更快。',
    enter: '试跑滨海',
    leave: '返回地图',
    practice: '练习进度只保留到退出，经营档和挑战成绩不变。',
    routes: ['内港错峰', '内港齐发', '双岛齐发', '双岛错峰'],
    passed: '已达标',
    routesLabel: '选择班次',
    route: '第 {index} 班',
    schedule: {
      port: '两处码头挨得近。两船{when}，每船向一座岛送 6 单。',
      islands: '两处码头分列东西两岸。两船{when}，每船向一座岛送 6 单。',
      close: '同时到港',
      later: '相隔 {minutes} 分钟到港',
      last: '两船各送 6 单。东船晚 {minutes} 分钟到港，先送东岛西侧的楼。',
    },
    goal: '17 单中至少 {target} 单准时。\n5 单回程餐中至少 {backTarget} 单准时。',
    goalLabel: '本班目标',
    roofs: '新增站点',
    stations: { central: '港口一站', split: '两岛分站' },
    central: '在港口集中配 4 架无人机。',
    split: '西岛、东岛各配 2 架无人机。',
    budget: '建站配机 ¥{spent} / ¥{budget}',
    base: '堤岸站另有 2 架可用。',
    choose: '也可以点地图上的空屋顶换站。',
    wait: '待派',
    flying: '配送中',
    completed: '送达',
    dispatch: '订单进度',
    firstBack: '{time} 开始，回程的无人机可直接去{shop}取餐。',
    arrival: '下一批　{time} · {boat}',
    returnHome: '所有订单已处理，等待无人机回站。',
    underWay: '本班不再接新单，还有 {pending} 单待送达。',
    change: '换站再试，沿用这 17 单。',
    shop: '回程取餐',
    vendors: { pier: '码头店', outer: '外湾店' },
    pickup: '在岛上取餐，送回堤岸。返航途中可直接接单。',
    legend: { base: '堤岸站', station: '各站配机', home: '收货楼', stall: '取餐店', late: '未准时' },
    mapName: '滨海站位和配送路线',
    quay: '堤岸住区',
    westIsland: '西岛',
    eastIsland: '东岛',
    westDock: '西码头',
    eastDock: '东码头',
    hub: '港口',
    join: '、',
    legs: { west: '西岛送货', east: '东岛送货', back: '回程送餐' },
    legTime: '{time} 起',
    legCount: '准时 {done}/{total}',
    start: '开始试送',
    hold: '暂停',
    resume: '继续',
    skip: '看结果',
    restart: '重新安排',
    swap: '换站再试',
    swapShop: '换店再试',
    eastFirst: '东船首单',
    next: '下一班',
    speed: '速度',
    done: '本班达标',
    notMet: '本班未达标',
    collection: '四班都已达标',
    handled: '已送达 {done}/{total} 单',
    total: '准时 {done}/{total} 单',
    gap: '还差 {count} 单准时送达。',
    gapBack: '回程还差 {count} 单准时送达。',
    gapBoth: '还差 {total} 单准时，其中回程还差 {back} 单。',
    retryShop: '两种站位都没达标，换个取餐点再试。',
    fromAir: '返航接单',
    support: '跨岸接单',
    empty: '全队空载飞行',
    queue: '全队起降排队',
    lost: '取消',
    nOrders: '{count} 单',
    seconds: '{duration} 秒',
    missed: '未准时　{parts}',
    before: '同一班次和取餐店',
    lessEmpty: '{name}少空飞 {seconds} 秒。',
    lessQueue: '{name}少排队 {seconds} 秒。',
    compare: '{name}　准时 {done}/17　回程 {back}/5',
  },
  mapPicker: {
    title: '地图',
    citiesTab: '城市经营',
    active: '当前经营',
    locked: '未解锁',
    newCity: '尚未开始',
    saved: '已有存档',
    reading: '正在读取进度',
    day: '第 {day} 天',
    unlock: '完成原城经营后开放',
    unlockMountain: '完成水乡经营后开放',
    unlockHarbor: '完成山城经营后开放',
    start: '开始经营',
    resume: '继续经营',
    startChallenge: '进入挑战',
    replayChallenge: '再玩一班',
    stationLegend: '起始站点',
    deliveryLegend: '主要收货楼',
    mealShopLegend: '主要取餐店',
    cities: {
      original: '沿老街、写字楼和大学城逐区开站，分配午晚高峰的运力。',
      waterTown: '沿河选站，屋顶停机位较少。渡口集市的订单在午后集中。',
      harbor: '堤岸外有两座岛。午市多送西岛，傍晚多送东岛。岛上的餐馆也接内港的订单。',
      mountain: `西坡的店和东坡的楼之间隔着谷地。山城无人机的满电航程只有原城和水乡的 ${MOUNTAIN_RANGE_PERCENT}%。山顶景区每七天的最后两天订单翻倍。`,
    },
  },
  savePanel: {
    title: '存档',
    cities: '存档所在城市',
    career: {
      title: '经营档',
      slot: '经营档 {slot}',
      empty: '空位',
      current: '正在经营',
      rename: '改经营档名',
      importTarget: '保存到经营档',
      namedCity: '{city}「{name}」',
    },
    newGame: {
      title: '新开一局',
      cities: '选择新局城市',
      lockedCity: '{city}（未解锁）',
      opening: '在{city}从第 1 天 9:30 开始。',
      preserve: '{city}「{name}」的进度（{progress}）会保留。',
      room: '新局保存在{slot}，接下来会单独自动保存。',
      full: '这座城的两个经营档都已使用。',
      manage: '管理经营档',
      choose: '选择要替换的经营档。',
      replace: '替换{city}的「{name}」',
      affected: '这个经营档的进度会被替换。要保留其中的内容，可以先导出。',
      archived: '自动档（{progress}）',
      exportAuto: '导出自动档',
      review: '替换此档',
      confirm: '确认替换并开始',
      start: '开始新一局',
      back: '返回选择',
    },
    current: '当前经营',
    auto: '自动档',
    progress: '第 {day} 天 {clock}',
    savedAt: '保存于 {time}',
    writtenProgress: '上次保存的进度为{progress}',
    recovered: '已从自动备份读档',
    noAuto: '尚未自动保存',
    notSaved: '当前进度尚未保存',
    saving: '正在保存',
    reading: '正在读取存档',
    failed: '保存失败，可以重试',
    unknownTime: '时间未知',
    saveNow: '立即保存',
    manual: '手动档',
    slot: '手动档 {slot}',
    empty: '空档',
    damaged: '存档无法读取',
    // 经营档和手动档的档位标签，用在存档来自较新的游戏版本的时候。这个版本不能读也不能写。
    newer: '存档来自较新的版本',
    write: '另存当前',
    overwrite: '覆盖存档',
    rename: '改名',
    restore: '读档',
    more: '更多',
    slotMore: '{slot}的更多操作',
    storageHint: '进度保存在这个浏览器中。换设备前可导出存档码。',
    // 桌面版的存档是这台电脑上的文件
    storageHintDesktop: '进度保存在这台电脑上。换设备前可导出存档码。',
    undo: '撤销上次读档',
    exportCurrent: '导出当前进度',
    exportAuto: '导出自动档',
    exportSlot: '导出',
    exportTitle: '存档码',
    exportHint: '选中下面的存档码，复制并保存。',
    import: '导入存档',
    importCode: '粘贴存档码',
    importPreview: '预览',
    importDetails: '导入预览',
    importDate: '原档保存于 {time}',
    importTarget: '保存到',
    chooseSlot: '选择要替换的手动档',
    importOption: '{slot} · {name}',
    importAction: '存入手动档',
    name: '存档名称',
    cancel: '取消',
    writeAction: '保存',
    renameAction: '确认改名',
    restoreAction: '确认读档',
    undoAction: '确认撤销',
    overwriteAction: '确认覆盖',
    overwritePrompt: '将替换「{name}」中的进度（{progress}）。',
    damagedPrompt: '将替换这份无法读取的存档。',
    destination: '将继续{city}的「{name}」（{progress}）。',
    here: '目前进度为{progress}。',
    keepCurrent: '读档前会保留这份经营档的当前进度，可在「更多」里撤销。',
    undoPrompt: '将回到{city}上次读取手动档前的进度（{progress}）。',
    undoCurrent: '这次读档后新玩的进度会被替换。',
    importOverwrite: '将把导入的进度存入{city}的{slot}。',
    readFailed: '暂时读不到存档。重新打开存档页可以再试一次。',
    writeFailed: '未能保存，请重试。',
    conflict: '这份存档刚刚发生了变化。请重新选择。',
    importBad: '存档码无效。请核对是否完整复制。',
    // 导入存档预览的提示，用在存档码来自较新的游戏版本的时候。这个版本不能读这样的存档码。
    importNewer: '存档码来自较新的游戏版本，无法导入。',
    imported: '已存入手动档。可在对应城市的存档列表中读取。',
    checkpointSaved: '手动档已保存。',
    renamed: '存档已改名。',
    careerRenamed: '经营档已改名。',
    createFailed: '未能建立新局，当前经营可继续。',
    careerOccupied: '档位的进度已更新。请重新确认。',
    exportFailed: '未能导出存档，请重试。',
    copied: '存档码已复制。',
  },
  southMarket: {
    brief: '南边还有一片街市。开通后午后订单会变多，晚饭前后最忙。',
    preview: '午后开始忙起来，晚饭前后最忙。街市订单优先从本区店铺取餐。',
    budget: '开通、建站并配两架无人机共 ¥{price} 起',
    buildBudget: '本区建站并配两架 ¥{price} 起',
    roofBudget: '这个屋顶建站并配两架 ¥{price}',
    chooseRoof: '查看南岸屋顶',
    focus: '查看本区',
    overview: '全城总览',
  },
  southFair: {
    festival: {
      title: '节庆夜市',
      entry: '明日南岸 · 周末集市或节庆夜市',
      offer: '第 {day} 天 · 晚上送两批',
      route: '{first}先往西送 {count} 份，{second}再往东送 {count} 份。',
      target: '准时送到 {required}/{total} 份，另奖 ¥{reward}。早场赶上晚高峰，晚场挨着夜宵。',
      trial: '第二批可试用返程接单，空机能在回站途中取货。',
      on: '返程接单已开，两批都按现有改装派单。',
      off: '返程接单已关，无人机先回站。可在「改装」里重新开启。',
      confirm: '免费预约夜市',
      booked: '第 {day} 天节庆夜市 · {time} 出餐，先到{shop}取货。',
      next: '{time} 由{shop}接着往东送。',
      planned: '节庆夜市 · {time} · 查看安排',
      mark: '节庆夜市 · {time}',
      result: '第 {day} 天节庆夜市　准时 {onTime}/{total} 份　奖励 ¥{bonus}',
      pickups: '第二批有 {count} 单由返航空机直接接走。',
      first: '夜市 · 往西送',
      back: '夜市 · 往东送',
      detail: '节庆夜市 {time}　准时 {market}　夜宵准时 {supper}',
      net: '夜市收入 ¥{net}，含奖励',
    },
    weekend: {
      title: '周末集市',
      entry: '明日周末集市 · 选出餐时段',
      ordinary: '普通赶集',
      brief: '东边 {first} 号楼和 {second} 号楼订了 {count} 份点心。准时送到 {need} 份，另奖 ¥{reward}。',
      timing: '早场接在午高峰后。晚场可能赶上下午茶。',
      yesterday: '昨天下午茶准时 {onTime}/{total} 份。晚场会和下午茶共用机队。',
      single: '整批 {count} 份',
      split: '何晴分两批 · 各 {count} 份',
      splitTimes: '{first}、{second}',
      free: '自己打包',
      help: '加请帮工 ¥{fee}',
      charge: '无人机到店等餐时加急，最多省一半备餐时间。资金 ¥{balance}，付完还剩 ¥{left}。',
      short: '资金 ¥{balance}，请帮工还差 ¥{need}。自己打包可免费参加。',
      balance: '资金 ¥{balance}。帮工只给到店等餐的无人机加急。',
      confirm: '免费预约',
      pay: '付 ¥{fee} 并预约',
      skip: '关掉可跳过，不扣钱。周目标照常计算。',
      booked: '周末集市 · 第 {day} 天 {time}，{shop}出餐',
      paid: '已付帮工费 ¥{fee}',
      assisted: '帮工到店加急 {count} 份',
      planned: '周末集市 · {time} · 查看安排',
      mark: '周末集市 · {time}',
      result: '第 {day} 天周末集市　准时 {onTime}/{total} 份　奖励 ¥{bonus}',
    },
    practice: {
      title: '南岸收市 · 选址练习',
      back: '返回赶集预约',
      intro: '练习用独立的 {count} 架无人机。只试排班，不花钱，也不会预约活动。',
      near: '甲 · 北街短单',
      far: '乙 · 南街远单',
      east: '丙 · 东边两栋楼',
      period: '普通单 {start} 至 {end}，下午茶 {tea}。',
      aim: '准时目标　赶集 {market}/{all} 份　普通单 {ordinary}/{total} 单',
      roof: '站位',
      time: '出餐',
      north: '北侧屋顶',
      south: '南侧屋顶',
      map: '南岸摊街，上北下南',
      northMark: '北',
      southMark: '南',
      key: '方框是屋顶，实心方框是所选站位。三角是店，圈内是楼号。双圈标出赶集单的收货楼。',
      run: '试送一次',
      previous: '上次',
      current: '本次',
      results: '{which} · {roof} {time} · {met}',
      counts: '准时　赶集 {market}/{total}　普通单 {ordinary}/{all}　下午茶 {tea}/{teaTotal}',
      missed: '{building} 号楼在 {start} 至 {end} 下的订单中，有 {count} 单没能准时送到。',
      hint: '换个站位或时刻再试，可比较两次结果。',
    },
    title: '南岸赶集',
    entry: '赶集活动',
    resultEntry: '赶集结果',
    brief: '集市点心分三批送往南岸各处。准时送到 {need}/{total} 份，额外奖励 ¥{bonus}。',
    offer: '第 {day} 天 · {shop}',
    early: '{time} 出餐',
    late: '{time} 出餐',
    timing: '早档接在午高峰后。晚档可能遇上下午茶，按机队空闲时段选。',
    scheduled: '第 {day} 天 {time} · {shop}出餐',
    active: '已出餐 {sent}/{total} 份，活动结束后自动结算。',
    result: '第 {day} 天赶集结算　准时 {onTime}/{total} 份　奖励 ¥{bonus}',
    mark: '南岸赶集 · {time}',
    availableAgain: '最早第 {day} 天再出餐。',
    order: '赶集活动订单',
  },
  eastStation: {
    preview: '站前取货集中，站后送货分散。开通后可接两班列车的接驳订单。',
    chooseRoof: '查看东站屋顶',
    trainCrewNeeded: '在东站建站并至少配一架无人机，就能安排站前留机。',
    trainTimetable: '到站时刻 {times} · 每班 {count} 单',
    nextTrain: '下一班 {time} 到站 · {count} 单',
    reserve: '预约站前留机',
    crewPlan: '{station}号站留 {count} 架 · {which}',
    departures: { first: '首班', second: '次班', both: '两班' },
    windows: { first: '只留首班', second: '只留次班', both: '两班都留' },
    shift: '留机班次',
    fleet: '留机架数',
    adviceNew: '孟川建议先用日常机队，看看哪班需要留机。',
    adviceMet: '上次准时 {done} 单，已达标。孟川建议用日常机队。',
    adviceBusy: '东站没有多余的无人机。孟川建议用日常机队。',
    advicePeak: '第 {day} 天{peak}，{area}普通单准时 {done}/{total}，还差 {short} 单达标。孟川建议先用日常机队。',
    adviceHold: '上次准时 {done} 单，未达标。孟川建议{which}留 1 架。',
    left: '留机时，本站还有 {count} 架可接普通单。',
    noneLeft: '留机时，本站没有无人机可接新普通单。',
    ordinary: '全城普通单准时　首班前后 {first}　次班前后 {second}',
    noOrders: '无单',
    crewResult: '站前留机准时送达 {onTime} 单',
  },
  districtMap: {
    harbor: [
      '午市向西送，晚市向东送。两头都忙时，靠海的屋顶方便支援两座岛。',
      '午市的订单集中在渔市。北边的屋顶靠近码头，中间的大屋顶能多停几架。',
      '岛中建站，送海湾住户近。北岸靠近内港，适合加个起降点，接岛上送回内港的单。',
    ],
    guides: [
      '小店和院门分散在巷子里。先用中心站跑短程。同一家店有两单时可以合并送。',
      '写字楼区隔河，午饭前后的订单最密。先在本区配机，再根据起降口的排队情况补运力。',
      '宿舍沿校园东西分布。晚高峰先留足本地运力，西侧宿舍飞得远时可补一个起降点。',
      '摊位沿街分布，午后逐渐忙起来。先用南岸站跑近单，傍晚再从外区调机支援。',
      '沿铁路找站台。站前小屋顶靠近取货点，站后大屋顶可多停几架，方便兼顾南侧住户。',
    ],
  },
  districtActivities: {
    entry: '片区活动',
    tabs: '选择活动片区',
    oldBreakfast: {
      title: '邻里早市',
      help: '何晴可以让一家店集中出餐，便于同店合单，也可以让两家店各备一半，分摊取餐压力。',
      one: '一店出餐 · {shop}',
      two: '两店出餐 · {first}、{second}',
    },
    officeLunch: {
      title: '会议午餐',
      help: '何晴提前打包会议餐。一次发完可以尽早送达，分两批能减少同时等机的订单。',
    },
    graduation: {
      title: '大学城毕业季',
      choices: '毕业季或社团接力',
      brief: '毕业合影加餐，{shop}给西边 7 号和东边 12 号宿舍各送 3 份。',
      order: '出餐顺序',
      fleet: '本区 {count} 架无人机',
      noon: '上次午高峰准时 {done}/{total} 单',
      busy: '午高峰没达标。可以先补本区运力，或让林晓带专班送社团单。',
      result: '第 {day} 天毕业季　准时 {onTime}/{total} 单　奖励 ¥{bonus}',
      hint: '西楼路远。何晴分批时，第二批在 {time} 出餐。',
      solo: '有团餐合约时，可让何晴分两批打包。',
      book: '预约毕业季',
      together: '两栋一起送',
      west: '西楼先送',
      east: '东楼先送',
      batches: '西楼准时 {west}/3　东楼准时 {east}/3',
      next: '{time} 再送{side} 3 份',
      westSide: '西楼',
      eastSide: '东楼',
    },
    campusRelay: {
      title: '社团接力',
      help: '社团物资分三批送。林晓可从一座站抽调无人机，活动期间只接社团单。就近出机更容易赶上。',
    },
    eastStationRelay: {
      title: '列车接驳',
      help: '两班都接。选好班次后，林晓在到站前后各 {minutes} 分钟留机，留出的无人机只接列车单。',
    },
    modes: {
      singleShop: '一店集配',
      twoShops: '两店分单',
      compact: '集中出餐',
      split: '分批出餐',
      shared: '使用日常运力',
      gradTogether: '毕业季 · 两栋一起送',
      gradWest: '毕业季 · 先西后东',
      gradEast: '毕业季 · 先东后西',
      dedicated: '安排社团专班',
      trainShared: '用日常机队接驳',
      trainStaged: '东站提前留机',
    },
    timing: '{mode} · {times}',
    timeJoin: '、',
    date: '安排第 {day} 天',
    goal: '准时送达 {need}/{total} 单，额外奖励 ¥{bonus}。每天可安排一项活动。',
    plan: '第 {day} 天 · {mode} · {times}',
    progress: '已发出 {sent}/{total} 单',
    result: '第 {day} 天结算　准时 {onTime}/{total} 单　奖励 ¥{bonus}',
    crewResult: '专班准时送达 {onTime} 单',
    crewPlan: '{station}号站留出 {count} 架专班机',
    station: '{station}号站 · {district} · {fleet} 架',
    chooseStation: '选择出机站',
    count: '{count} 架',
    reserve: '安排专班',
    waiting: '第 {day} 天已排「{name}」。结算后可继续安排。',
    closed: '暂无可预约的活动。',
    mark: '{name} · {times}',
    recent: '最近几场',
    recentLine: '第 {day} 天　{mode}　准时 {onTime}/{total}',
    recentCrewLine: '第 {day} 天　{mode}　准时 {onTime}/{total}　{station}号站 {count} 架',
    trains: '首班准时 {firstOnTime}/{firstTotal}　次班准时 {secondOnTime}/{secondTotal}',
    recentOutcome: '超时 {late}　取消 {cancelled}',
    recentOutcomePeak: '超时 {late}　取消 {cancelled}　{district}晚高峰准时率 {rate}%',
    noRecent: '这个片区还没有办过活动。',
  },
  dispatchPlan: {
    title: '分时调度',
    manualTab: '当前派单',
    planTab: '分时预案',
    role: '调度员',
    name: '程青',
    current: '当前生效策略',
    hire: '招聘调度员 ¥{price}',
    intro: '为五个时段选择策略。待派订单积压时可切换预案。',
    periods: ['早间', '午高峰', '午后', '晚高峰', '夜间'],
    active: '当前时段　{period}',
    plan: '按分时策略派单',
    fallback: '条件预案',
    threshold: '待派订单达到 {count} 单，启用{rule}',
    pending: '待派订单数',
    off: '关闭预案',
    triggered: '达到 {count} 单待派订单，已启用{rule}',
    manual: '执行手动策略，到下一时段恢复分时调度',
    resume: '恢复分时调度',
    save: '保存策略',
  },
  report: {
    title: '经营周报',
    jump: '周报',
    interval: '第 {from} 至 {lastDay} 天',
    totals: '准时 {onTime} / {total} 单　收入 ¥{income}',
    margin: '较上周准时率 {delta} 个百分点',
    increase: '+{delta}',
    district: '片区记录',
    fiveStars: '达到五星',
    stable: '近两日完成满 40 单且准时率达到 90%',
    bothRushes: '同日午晚高峰均达标',
    date: '第 {day} 天达成',
    open: '尚未达成',
  },
  operatingWeek: {
    title: '经营周',
    invitation: '筹备经营周',
    intro: '保留现有机队，连续经营七天。每天轮到一个片区迎接更多高峰订单。',
    goals: '七天内至少 {days} 天达标。重点片区准时率至少 {target}%，其余片区合计至少 {other}%。',
    samples: '分别至少有 {target} 单和 {other} 单才计入达标。',
    samplesEast: '重点片区至少 {target} 单，东站至少 {east} 单。其余片区合计至少 {other} 单。',
    start: '开始下一周',
    startFirst: '开始本周',
    commission: {
      title: '本周委托',
      next: '下周委托',
      skip: '不接委托',
      optional: '可选一项，完成后收一枚纪念章。不会影响经营周评定。',
      support: '林晓 · 跨区支援',
      meals: '何晴 · 团餐分批',
      supportRule: '支援单至少一单且全部准时，出借区普通单准时率至少 {rate}%。',
      mealsRule: '两批团餐都有单且全部准时。',
      rememberSplit: '开班就分两批，以后接团餐委托时沿用',
      manualSplit: '开班后可手动分批。',
      lastMeals: '上次团餐准时 {onTime}/{total} 份。',
      suggestSplit: '上次集中出餐，准时 {onTime}/{total} 份。建议分两批试试。',
      goal: '一周内做到 {days} 天，周末盖章。',
      progress: '{name}　已做到 {done} 天，还差 {left} 天。',
      reached: '{name}　已做到 {done} 天，周末盖章。',
      earned: '{name}　达成 {done} 天，收到一枚纪念章。',
      missed: '{name}　差 {left} 天完成委托。',
      record: '纪念章　跨区支援 {support} 枚　团餐分批 {meals} 枚',
      dutySupport: '林晓支援 {shifts} 场，准时 {support} 单。',
      dutyIdle: '林晓支援 {shifts} 场，支援机没有接到单。',
      dutyMeals: '何晴分批 {splits} 天，其中 {perfect} 天两批都准时。',
      met: '当天委托达标',
      noAssignment: '当天没安排支援，未计入委托。',
      noSupport: '支援机没接到单，未计入委托。',
      lastShift: '上次支援{target}准时 {help}，{from}普通单准时 {local}。',
      lateSupport: '未计入委托，支援单未全部准时。',
      local: '未计入委托，出借区普通单准时率未达标。',
      noLocal: '未计入委托，出借区同期没有普通单。',
      noSplit: '未计入委托，当天未分两批送团餐。',
      lateMeals: '未计入委托，两批团餐未全部准时。',
    },
    queue: '安排明天开班',
    range: '第 {week} 周 · 第 {first} 至 {last} 天',
    waiting: '明天开班，现在可以安排人员。',
    progress: '已结算 {done} / {days} 天 · {met} 天达标',
    milestone: '目标 {goal} 周 · 已完成 {finished} 周',
    milestoneMet: '{goal} 周目标已完成 · 累计经营 {finished} 周',
    review: '全城日结对照 · 相隔七天',
    singleDay: '第 {day} 天',
    dayRange: '第 {first} 至 {last} 天',
    period: '{range}　收入 ¥{income}　准时 {score}',
    noHistory: '本周日结记录不全',
    noPrior: '暂无七天前的完整记录',
    passed: '本周达标 · {met} 天达标',
    missed: '本周结算 · {met} 天达标，还差 {left} 天',
    shift: '第 {day} 天 · {district}{peak}',
    support: '跨区支援',
    supportDescription: '支援机本场只送重点片区。',
    supportHistory: '所选 {count} 架 · 昨日{peak}准时送达的普通单',
    supportLoad: '{home} {local} 单　·　{focus} {target} 单　·　其余片区 {other} 单',
    supportAdvice: {
      offer: '{station}号站有 {idle} 架空机。{district}昨日同期准时 {onTime}/{total} 单。',
      sample: '上次同期订单太少，暂不建议借机。',
      steady: '重点区上次同期准时 {onTime}/{total} 单，暂不需要支援。',
      local: '没有外区站符合留机条件，建议先不借。',
      busy: '合适的站暂时腾不出空机，建议稍后再看。',
      far: '飞去取餐预计就要用掉一半时限，建议先不借。',
    },
    borrowOne: '借 1 架支援',
    supportStation: '支援站',
    supportCount: '支援机',
    station: '{station}号站 · {district} · {fleet} 架',
    chooseStation: '选择支援站',
    count: '{count} 架',
    saveSupport: '安排这场支援',
    clearSupport: '取消这场安排',
    savedSupport: '已安排 {station}号站留出 {count} 架',
    activeSupport: '本场由 {station}号站支援{district}，留出 {count} 架。',
    noStations: '外区需要有一座营业站和至少一架本地无人机。',
    noSupportShifts: '本周的支援安排已截止。',
    meals: '团餐分批',
    mealLine: '从第 {day} 天起 · {shop}',
    mealHint: '集中出餐能早点出发。分批能给普通单留些空档。',
    splitEnabled: '已安排分批。改回集中出餐就会取消沿用。',
    splitRequired: '团餐委托要分两批，当天才有机会计入。',
    splitHistory: '上次首批准时 {first}，第二批准时 {second}。',
    concentrated: '{first} 集中出餐',
    split: '{first}、{second} 分批出餐',
    mealSchedule: '团餐两批，{first} 和 {second} 出餐',
    setUpMeal: '查看团餐业务',
    needsMeal: '签约并启用团餐后，何晴可以调整出餐批次。',
    noMealDay: '本周的出餐安排已截止。',
    history: '七天排班与实绩',
    details: '看明细',
    hide: '收起',
    donorDetail: '林晓 · 支援机准时 {help}　{district}同期普通单准时 {ordinary}',
    mealDetail: '何晴 · 团餐集中出餐　准时 {count}',
    splitDetail: '何晴 · 团餐分批出餐　首批准时 {first}　二批准时 {second}',
    dayPassed: '当天高峰达标，计入周评。',
    dayShort: '当天高峰未达标，{why}。',
    reasonJoin: '，',
    lowVolume: '{area}不足 {min} 单',
    lowRate: '{area}准时率低于 {rate}%',
    weekendDetail: '周末集市 {time}　准时 {market}　下午茶准时 {tea}',
    weekendBatches: '何晴 · 首批准时 {first}　二批准时 {second}',
    weekendNet: '集市净收入 ¥{net}　已计奖励，扣除帮工费 ¥{fee}',
    marketDetail: '南岸赶集 {time}　准时 {market}　下午茶准时 {tea}',
    southDetail: '南岸街市晚高峰普通单准时 {onTime}/{total}',
    marketResult: '第 {day} 天 · 南岸赶集　准时 {onTime}/{total}',
    focusColumn: '排班',
    focusRate: '重点片区',
    otherRate: '其余片区',
    supportRate: '支援机准时',
    mealRate: '团餐准时',
    score: '{onTime}/{total}',
    met: '达标',
    short: '未达标',
    upcoming: '待结算',
    empty: '无',
    activities: '本周的片区活动',
    activityResult: '第 {day} 天　{name}　准时 {onTime}/{total}',
    activityBooked: '第 {day} 天　{name}　已安排',
    noActivities: '本周还没有安排片区活动。',
    suggestActivity: '本周推荐 · 明日 {time} 开始 · 共 {count} 单',
    activityMode: '{area} · {name} · {mode}',
    skipActivity: '收起本周建议',
    skippedActivity: '本周建议已收起。',
    manualActivity: '本周建议已收起。仍可手动预约。',
    seeActivity: '查看{activity}',
    bookActivity: '安排{activity}',
  },
  challenge: {
    rainPracticeNotice: '雨中无人机速度降低 8%，配送车照常行驶。夜市 10 单，东坡 8 单。',
    menu: '调度挑战',
    practice: {
      normal: '正式班次',
      heading: '练习 · {name}',
      notice: '练习不计入通关和最佳成绩。',
      start: '开始练习',
      passed: '练习达标',
      missed: '练习未达标',
      rainEarly: { name: '早雨', hint: '17:30 至 18:30，谷地下雨，夜市限飞。雨中无人机飞得慢，配送车照常走。夜市仍有 10 单。' },
      rainLate: { name: '晚雨', hint: '18:20 至 19:20，谷地下雨，夜市限飞。夜市仍有 10 单。解禁后还要往东坡送餐。' },
      nightClose: { name: '夜市收摊', hint: '18:35 起夜市连来 10 单。18:50 解禁，东坡还会来 4 单。' },
      plazaExit: { name: '广场散场', hint: '16:00 起广场内有 10 单。16:20 解禁后，广场外连来 12 单。' },
      westFirst: { name: '西岸先到', hint: '西岸 15:50 开始下单，东岸 15:54 开始。两岸各 6 单。' },
      ferryReturn: { name: '返程取餐', hint: '本班可在返程途中接单。两岸各 6 单，16:06 起每隔 5 分钟再来一单。后面 5 单都要准时。' },
      returnScore: '返程时段　准时 {onTime}/{total} 单',
      returnMiss: '回程单没能全部准时。试试两岸各建一座站，每站配两架。',
      eastFirst: { name: '东岸先到', hint: '东岸 15:51 开始下单，西岸 16:05 开始。两岸各 6 单。' },
    },
    stages: {
      'first-shift': {
        title: '老街首班',
        area: '原城 · 老街',
        brief: '一座站、两架无人机，两波各 6 单。第一波送往街心，第二波送往老街边缘的楼。',
        help: '开班前可以换一张调度策略卡，也可以用预算加一个停机位、补一架无人机。换策略主要帮第一波，补机主要帮第二波。',
      },
      'double-peak': {
        title: '午晚双高峰',
        area: '原城 · 写字楼区、大学城',
        brief: '午餐送往写字楼，晚餐集中到大学城宿舍。两场可用不同的调度策略。',
        help: '午高峰先看写字楼站，晚高峰再看大学城站。开班前可分别设调度策略、补机或升级起降口。值班时仍可换策略。',
      },
      'water-market': {
        title: '渡口下午场',
        area: '水乡 · 渡口集市、老街',
        brief: '午后订单先集中到集市东侧，再转向西侧。给渡口选屋顶时，也要给老街留运力。',
        help: '集市可增建一座起降点。东侧屋顶靠近取餐店，西侧屋顶更便宜。开班前比一比报价和配机余款。',
      },
      'rain-shift': {
        title: '雨中晚班',
        area: '原城 · 大学城及周边',
        brief: '大学城东南站先顾雨中的宿舍，雨停后还要接住全城新单。',
        help: '雨中重点盯东侧宿舍。调度员已到岗，可设置晚高峰积压预案，也可在开班前升级起降口，或开启就近降落。',
      },
      'meal-rush': {
        title: '团餐交接',
        area: '原城 · 写字楼区两家团餐店',
        brief: '两家店轮流出餐，每批送往两栋楼。只有一批能优先派送。',
        help: '北侧站离第一家店较近，第二批要飞得更远。下单前可为其中一批安排专班，也要给普通订单留运力。',
      },
      'plaza-relay': {
        title: '广场接驳',
        area: '原城 · 写字楼广场',
        brief: '广场以南设站。限飞时有绕行长单，解禁后接下一波写字楼订单。',
        help: '经过广场的订单会自动绕行，西侧仍有短程订单。可给广场南边的站补一架无人机或升级起降口，为解禁后的订单留运力。',
      },
      'east-trains': {
        title: '东站两班车',
        area: '原城 · 东站街区、南岸街市',
        brief: '两班车各到 4 单。东站留机能接住列车单，从南岸借来的无人机会占用南岸傍晚的运力。',
        help: '开班前可以让东站留机，也可以让林晓从南岸借 1 到 2 架，选接哪一班。准备预算能补一架无人机。',
      },
      'twin-ferries': {
        title: '双渡口',
        area: '水乡 · 渡口集市、老街',
        brief: '两岸渡口同时各发一批，每批 6 单。可以两岸各配机，也可以集中到一座大屋顶。',
        help: '两岸各建一座站时，每座站最多配 2 架。大屋顶的站最多配 4 架，但离两岸都要飞一段。',
      },
      'plaza-ground': {
        title: '广场地面配送',
        area: '原城 · 写字楼广场',
        brief: '广场限飞时，只有配送车能把订单送进广场。配送车较慢，但不受限飞影响。',
        help: '开班前选派单方式。也可以给写字楼站补一架无人机，为广场外的订单留运力。',
      },
      'valley-night': {
        title: '谷地夜市',
        area: '山城 · 谷地广场、东坡小区',
        brief: '夜市限飞时，只有配送车能把订单送进夜市。西坡站的无人机满电无法往返东坡较远的楼。送往这些楼的订单需要充电站或货运无人机。',
        help: '开班前选择车库的路口和派单方式。车库自带一辆配送车。准备预算可再购买一辆配送车、新建充电站，或改为购买一架货运无人机。充电站建在谷地东北角。',
      },
    },
    goals: {
      'street-center': '第一波　街心',
      'street-edge': '第二波　老街边缘',
      'office-noon': '午高峰　写字楼区',
      'campus-evening': '晚高峰　大学城',
      'market-peak': '渡口集市',
      'old-street-shift': '老街',
      'campus-rain': '雨中大学城',
      'city-after-rain': '雨停后全城',
      'meal-contract': '团餐',
      'meal-ordinary': '普通订单',
      'plaza-restriction': '限飞期间订单',
      'plaza-recovery': '解禁后订单',
      'east-trains-orders': '列车单',
      'south-market-evening': '南岸普通单',
      'west-ferry': '西岸渡口',
      'east-ferry': '东岸渡口',
      'plaza-ground-inside': '广场内订单',
      'plaza-ground-other': '其余订单',
      'valley-night-inside': '夜市内订单',
      'valley-night-east': '东坡订单',
    },
    // 东站两班车另列的一行，不计入通关
    listed: '大学城晚高峰准时率　{rate}%（不计入通关）',
    // 东站两班车开班前的选择，值班纸条和结算纸条上也用这几句写出所选的做法
    eastTrains: {
      staging: '东站留机',
      loan: '向南岸借机',
      loanCount: '借 {count} 架',
      trains: { first: '只接第一班', second: '只接第二班', both: '两班都接' },
    },
    // 双渡口开班纸条上的几行，值班纸条和结算纸条上也用「站位」这一行。中间的空格是全角空格
    twinFerries: {
      westPickup: '西岸取餐　{shop}',
      eastPickup: '东岸取餐　{shop}',
      layout: '站位　{kind}',
      kinds: { none: '还没有建站', single: '只建了一岸', split: '两岸各配', central: '集中到大屋顶', mixed: '大屋顶加一岸' },
      remaining: '还能配 {count} 架',
      // 合计上限已用满时，购买无人机一项下面写的原因
      capReached: '可配的无人机已达上限',
      mixedCap: '建了大屋顶和一岸的站时，两座站合计最多配 3 架。',
    },
    // 广场地面配送开班前的选择，值班纸条和结算纸条上用「派单方式」那一行和补机的一句写出所选的做法。派单方式一行和补机一句里的空格是全角空格。
    // reasonCount 是值班纸条上数订单原因的一行里的一项，原因的词用下面 orderReason 里的三个词，几项之间隔一个全角空格
    plazaGround: {
      modes: { eta: '按预计送达派单', reserveDuringRestriction: '限飞时只接广场内订单' },
      modeLine: '派单方式　{mode}',
      extraDrone: '给写字楼站补一架无人机　¥{price}',
      extraDroneChosen: '已给写字楼站补一架无人机',
      reasonCount: '{reason} {count} 单',
    },
    // 谷地夜市开班前的选择，值班纸条和结算纸条上用「车库」「派单方式」和购买的几句写出所选的做法。几行里的空格是全角空格
    valleyNight: {
      stationLabel: '车库位置',
      stations: { near: '夜市南口', far: '夜市北口' },
      modes: { eta: '按预计送达派单', reserveDuringRestriction: '限飞时只接夜市内订单' },
      stationLine: '车库　{station}',
      modeLine: '派单方式　{mode}',
      vehicle: '购买配送车　¥{price}',
      transfer: '新建充电站　¥{price}',
      cargo: '购买货运无人机　¥{price}',
      vehicleChosen: '已购买配送车',
      transferChosen: '已新建充电站',
      cargoChosen: '已购买货运无人机',
    },
    // 订单详情里写的原因：由配送车承运，取餐点或送达点在限飞区里要等限飞解除，飞机正在绕着限飞区飞
    orderReason: { ground: '地面配送', waitingForLift: '等待解禁', detour: '绕飞中' },
    fleet: '{stations} 个站点，{drones} 架无人机',
    budget: '准备预算 ¥{amount}',
    remaining: '剩余 ¥{amount}',
    dispatchCard: '调度策略　{card}',
    goal: '{label}准时率至少 {target}%',
    arrivalWindow: '下单时段 {start} 至 {end}',
    arrivalTime: '{time} 下单',
    mapView: '地图视角',
    mapOverview: '全图',
    start: '开始值班',
    retry: '同题重试',
    return: '返回经营',
    next: '下一关',
    padFleet: '建成后预算可配 {count} 架',
    dispatcher: '设置积压预案',
    purchaseClosed: '购买与招聘只在开班前开放。',
    actionUnavailable: '请使用本关显示的调度工具。',
    best: '最佳成绩　午高峰 {noon}%　晚高峰 {evening}%',
    bestRates: '最佳一班　{first}% / {second}%',
    previousBest: '旧版通关　{first}% / {second}%',
    locked: '上一关通过后开放',
    firstShiftLocked: '原城第一次日结后开放',
    twinFerriesLocked: '通过「渡口下午场」后开放',
    plazaGroundLocked: '通过「广场接驳」后开放',
    valleyNightLocked: '完成水乡经营后开放',
    firstShiftEntry: '试试老街首班',
    lunch: {
      title: '午餐练习',
      brief: '两批团餐共用一个专班。换一批再试，比较普通单和团餐的准时数。',
      help: '两批团餐只能选一批用专班，开班后自动执行。练习用独立机队，不影响经营、签约和通关。',
      batch: '第 {batch} 批',
      when: '{time} 下单 · {count} 份',
      target: '准时目标　团餐 20 份，普通单 59 单',
      stop: '{shop} · 送往 {count} 栋楼',
      selected: '第 {batch} 批使用专班',
      result: '团餐 {meals}/24 份　普通单 {ordinary}/97 单',
      last: '上次 · 第 {batch} 批',
      now: '本次 · 第 {batch} 批',
      retry: '改选后重试',
      next: '练习不会签约。',
      change: '准时变化　团餐 {meals} 份　普通单 {ordinary} 单',
    },
    cleared: '已通过',
    allCleared: '调度挑战六关全部通过',
    passed: '挑战通过',
    missed: '挑战未通过',
    advanced: '进阶达标',
    firstClear: '首次通过，解锁屋顶装饰「信号旗」。',
    stretchGoal: '两项目标准时率都达到 {target}%，可获进阶成绩。',
    // 各项目标的进阶线不同时逐项写，例如「列车单准时率达到 100%、南岸普通单准时率达到 75%，可获进阶成绩。」
    stretchGoalEach: '{goals}，可获进阶成绩。',
    stretchGoalPart: '{label}准时率达到 {target}%',
    stretchGoalJoin: '、',
    rate: '准时 {onTime}/{total} 单（{rate}%）',
    runningStatus: '{score}　{status}',
    target: '目标 {target}%',
    shortfall: '还差 {count} 单准时',
    retryHint: {
      title: '重试建议',
      atTime: '{district} {time} 下单，{count} 单未准时。',
      inWindow: '{district} {start} 至 {end} 下单，{count} 单未准时。',
      side: { east: '{district}东侧', west: '{district}西侧' },
      goals: {
        'street-center': '开班前试把调度策略换成「时限优先」。',
        'street-edge': '开班前用预算加一个停机位，再补一架无人机。',
        'office-noon': '打开「午高峰策略」，在「片区优先」中选择写字楼区。',
        'campus-evening': '打开「晚高峰策略」，在「片区优先」中选择大学城。',
        'market-peak': '开班前用「看起降点屋顶」选一座集市屋顶，再给新起降点配无人机。',
        'old-street-shift': '在集市东侧近店屋顶配两架无人机，再用老街的空余停机位补一架。',
        'campus-rain': '开班前试升级大学城东南站的起降口。',
        'city-after-rain': '开班前打开「设置积压预案」，试在晚高峰待派满 18 单时切到「短程优先」。',
        'meal-contract': '重试时可在下单前选一批团餐安排专班。',
        'meal-ordinary': '试在第一批团餐下单前安排专班，为午高峰的普通单留出运力。',
        'plaza-restriction': '开班前打开写字楼站，给广场南侧加一架无人机。',
        'plaza-recovery': '值班纸条显示「已解禁」时，在调度台试切到「短程优先」。',
        'east-trains-orders': '开班前试让东站留机，或向南岸借机接第二班。',
        'south-market-evening': '借机时只接一班，给南岸留下傍晚的运力。',
        'west-ferry': '试在西岸靠老街的小屋顶建站。',
        'east-ferry': '试把东岸的站换到离集市更近的屋顶。',
        'plaza-ground-inside': '试选「限飞时只接广场内订单」。',
        'plaza-ground-other': '试选「按预计送达派单」，或给写字楼站补一架无人机。',
        'valley-night-inside': '试把车库建在夜市南口，或再购买一辆配送车。',
        'valley-night-east': '试在谷地新建充电站，或购买一架货运无人机。',
      },
      marketRoof: {
        east: '开班前试用东侧近店屋顶，给起降点配两架无人机。',
        west: '开班前试用西侧低价屋顶，给起降点配三架无人机。',
      },
      mealBatch: '在 {time} 下单前，为第 {batch} 批团餐安排专班。',
    },
    otherOrders: '超时送达 {late} 单　取消 {cancelled} 单　未完成 {pending} 单',
    oldStreet: '老街两场高峰　准时 {onTime}/{total} 单',
    rainEffect: '雨天订单多 {orders}%，飞行慢 {speed}%。',
    triggered: '积压预案在 {time} 触发',
    untriggered: '本班积压预案未触发',
    mealBatch: '第 {batchNumber} 批团餐　{time} 下单　{count} 份',
    mealPending: '{count} 份待派',
    mealOrdinaryPending: '普通订单待派 {count} 单',
    mealWindow: '{start} 起，{end} 前可安排',
    mealAction: '安排专班',
    mealActionLabel: '为第 {batchNumber} 批团餐安排专班',
    mealSelected: '已安排专班',
    mealChoice: '团餐专班安排给第 {batchNumber} 批',
    mealUnused: '本班未安排团餐专班',
    mealPriorityUnavailable: '请在纸条标出的时段内安排专班，每班限一次。',
    // 更换订单组：通过的关卡在开班纸条上换到另一组订单，编号 0 是原来的订单。换过的订单单独记成绩。中间的空格是全角空格
    orders: {
      switch: '更换订单组',
      original: '恢复原订单组',
      label: '订单组 {orders}',
      help: '本组订单的成绩单独记录，不计入通关、进阶成绩和首次通过奖励。',
      score: '订单组 {orders}　准时 {onTime}/{total}',
    },
    // 挑战码写在开班纸条和结算纸条上，复制后发给别人，别人在地图册里输入就能打开同一关的同一组订单
    code: {
      label: '挑战码',
      copy: '复制',
      copied: '挑战码已复制。',
      selected: '已选中挑战码。请手动复制。',
      enter: '输入挑战码',
      placeholder: 'XXXX-XXXX',
      open: '打开',
      format: '挑战码共 8 位，不含 0、1 和字母 A、E、I、L、O、U。',
      invalid: '挑战码无效。请核对后重新输入。',
      version: '挑战码来自其他游戏版本，无法使用。',
      locked: '「{stage}」在{condition}。',
    },
    airspace: {
      label: '广场限飞',
      range: '{start} 至 {end}',
      upcoming: '即将限飞',
      active: '正在限飞',
      cleared: '已解禁',
      focus: '查看限飞范围',
      overview: '返回全图',
      plan: '打开调度台',
      officeStation: '查看写字楼站',
    },
  },
  cityWeek: {
    title: '本城七日记',
    week: '第 {week} 周　达标 {passed} 天，已统计 {count} 天',
    last: '上周达标 {passed} 天，共统计 {count} 天。',
    goal: '第 {day} 天目标　{rule}',
    original: '午晚高峰各片区准时率都达到 65%。',
    waterTown: '渡口集市午晚高峰准时率都达到 70%。',
    mountain: '限飞期间，谷地夜市至少一半的订单准时送达。',
    harbor: '西岛午高峰和东岛晚高峰准时率都达到 98%。',
    start: '从结局次日算起，每晚营业结束后记成绩。',
    day: '第 {day} 天',
    pass: '达标',
    miss: '未达标',
    unknown: '未统计',
    future: '待营业',
    today: '营业中',
    scores: '{onTime}/{total} 单',
    lowest: '各场各区中准时率最低的一项',
    market: '夜市限飞时段',
    pair: '午高峰 · 晚高峰',
  },
  shiftReview: {
    title: '午晚调度对照',
    header: '第 {day} 天{peak}　准时送达',
    score: '{name}　{onTime}/{total} 单',
    other: '其他片区',
    outside: '夜市以外',
    market: '谷地夜市',
    restricted: '限飞期间下单',
    open: '查看{peak}策略',
    shared: '查看调度台',
    previous: '上次 {onTime}/{total} 单',
    original: '先看哪个片区没送准的单最多，再安排支援。',
    waterTown: '调整跨区支援后，记得核对渡口集市以外的准时数。',
    mountain: '给夜市留车后，比较限飞期间两边的准时数。',
    harbor: '午高峰看西岛，晚高峰看东岛。调机后也要看内港。',
  },
  service: {
    daysOpen: '本局已营业 {count} 天',
    anniversary: '满 {day} 天 · 获得{name}',
    souvenirWhere: '在站点「屋顶装饰」里换上',
    latestSouvenir: '屋顶装饰 · {name}（第 {day} 天）',
    upcoming: '离 {day} 天纪念还差 {left} 天',
    nextDate: '点站点换上 · 下次第 {day} 天',
    button: '服务成绩 {count} 单',
    ready: '{count} 项奖励待选',
    page: SERVICE_PAGE,
    endingReopen: '查看经营结局',
    next: '累计准时 {count} / {target} 单',
    complete: '已达成全部准时单数目标',
    record: '第 {day} 天',
    dayRate: '第 {day} 天　{onTime} / {total} 单准时（{rate}%）',
    recent: '近期日结',
    milestones: '里程碑',
    firstDay: '尚无日结记录',
    onTime: '累计准时 {count} 单',
    district: '{name}首次达到{star}星',
    business: '{name}首次升至三档',
    fullDay: '全天准时率首次达到 95%',
    discounts: '半价改装剩余 {count} 次',
    shiftRecords: '班次记录',
    shiftRecordsEmpty: '通过调度挑战里的任意一关后，成绩记在这里。',
    shiftPassedOn: '{year} 年 {month} 月 {day} 日首次通过',
    shiftPassedUnknown: '首次通过的日期未记录',
    rewards: {
      businessSlot: '业务名额加 1',
      padSlot: '起降点名额加 1',
      forecastSlot: '推演累积上限加 1',
      tierGroup: '开放团餐五档',
      tierTea: '开放下午茶五档',
      tierNight: '开放夜宵五档',
      halfPrice: '下一次改装半价',
    },
  },
  /** 常驻界面 */
  hud: {
    closePanel: '关闭',
    openPanel: '展开',
    cancelBuild: '取消选址',
    newStationPrompt: '选择一块空屋顶建站。',
    // 左上小票
    ticket: '资金　¥{balance}　今日收入 ¥{earned}',
    // 日程纸条。午高峰、晚高峰两个标签用 PEAKS。
    // 运力占用带在时间轴下面：busyLabel 写在带的起点，鼠标停在带上时显示 busyHint
    schedule: {
      dayTime: DAY_TIME,
      busyLabel: '运力占用',
      busyHint: '显示昨日各时段执行任务或充电的无人机比例',
      marketWindow: '集市订单 {start} 至 {end}',
      marketPeak: '集市订单最集中　{start} 至 {end}',
      // 山城每天定时的限飞：纸条上的段名，状态和时段的写法同广场接驳的 challenge.airspace
      nightMarket: '夜市限飞',
      // 纸条顶行放不下限飞段名的全名时，夜市限飞和广场限飞都改写成这个短名
      airspaceShort: '限飞',
    },
    // 速度纸条
    speed: { pause: '暂停', x1: '1×', x2: '2×', x3: '3×', menu: '菜单' },
    // 价签
    price: {
      buildStation: '新建站点 ¥{price}',
      lastStationSlot: '仅剩 1 个站点名额，可留给后续片区。',
      buildLandingPad: '新建起降点 ¥{price}',
      addBay: '新增停机位 ¥{price}',
      addDrone: '购买无人机 ¥{price}',
      addCargo: '购买货运无人机 ¥{price}',
      buildGroundStation: '新建车库 ¥{price}',
      buildTransferStation: '新建充电站 ¥{price}',
      upgrades: '改装',
      // 地图上显示了、还没开通的片区中间的价签
      openDistrict: '开通{district} ¥{price}',
    },
    office: {
      readyDay: '第 {day} 天早上可开通',
      budget: '建议预留 ¥{total} 起',
      breakdown: '开通 ¥{opening} · 建站 ¥{station} 起 · 两架无人机 ¥{fleet}',
      preview: '查看屋顶报价',
      shortfall: '要配齐还差 ¥{amount}',
      previewTotal: '开通并配两架 ¥{price}',
      buildTotal: '建站并配两架 ¥{price}',
      buildFrom: '建站并配两架　¥{price} 起',
      fleet: '本地无人机 {count}/{target}　补齐需 ¥{price}',
      chooseRoof: '选写字楼屋顶',
      buyDrone: '购买本区无人机 ¥{price}',
      viewStation: '查看本站',
    },
    // 大学城的开通价签：开通并配齐起降点和 4 架无人机，或者只开通
    campus: {
      open: '开通并配齐 ¥{total}',
      openOnly: '只开通 ¥{price}',
      shortfall: '要配齐还差 ¥{amount}',
      buildTotal: '建起降点并配 4 架 ¥{price}',
      bundleNote: '配齐指一座起降点和 4 架无人机',
      padStart: '起降点和首架无人机共 ¥{price} 起',
      stationStart: '建站和首架无人机共 ¥{price} 起',
      roofTotal: '另购首架无人机后共 ¥{price}',
      chooseStation: '选建站屋顶',
      noSite: '暂无可建站的屋顶',
      gap: '还差 ¥{amount}',
    },
    pad: {
      roof: '起降点　停机位上限 {limit}　¥{price}',
      limit: '起降点 {count}/{limit}',
      forecast: '推演候选屋顶',
      scope: '各屋顶按配置 {drones} 架无人机、{sequences} 组订单推演',
      result: '已比较 {count} 块屋顶',
      noDifference: '本次未辨出明显较差的屋顶',
      quality: { better: '推演较好', middle: '推演一般', worse: '推演较差' },
    },
    // 片区纸条
    districtNote: {
      collapse: '收起',
      expand: '片区状态',
      // 二星的准时率线由内容表给出（{needOnTime}），现在是 55%
      firstDay: '{district}　升二星需准时率不低于 {needOnTime}%　今日 {onTime}%',
      toTwoStars: '{district}　升二星需准时率不低于 {needOnTime}%　近两日 {onTime}%',
      // 还没有订单完成时，纸条不写准时率
      noData: '{district}　暂无完成订单',
      // 近两日完成的订单少于内容表的下限（{min}）时，日结不改星级
      tooFew: '{district}　近两日完成订单不足 {min} 单，日结星级不变',
      toThreeStarsUp: '{district}　升{star}星需准时率不低于 {needOnTime}%，取消率低于 {needCancelRate}%　近两日准时率 {onTime}%，取消率 {cancelRate}%',
      maxStars: '{district}　已达五星　近两日准时率 {onTime}%，取消率 {cancelRate}%',
      // 纸条在白天显示，下一次日结就在当晚，所以写「今日日结」。日结小票上的同一句写「明日日结」
      dropByOnTime: '{district}　保星需准时率不低于 {needOnTime}%　近两日 {onTime}%，今日日结仍未达标将降一星',
      dropByCancel: '{district}　保星需取消率低于 {needCancelRate}%　近两日 {cancelRate}%，今日日结仍未达标将降一星',
      padRoofs: '看起降点屋顶',
      campusOpening: '开业第 {day} 天，订单量约为平时的 {percent}%',
      campusRamp: '开业第 {day} 天，普通单约为平时的 {percent}%。配齐 4 架或到第 8 天恢复正常。',
      campusFleet: '本地无人机 {count} 架，建议 {target} 架',
      campusStation: '查看大学城站点',
      islandStation: '查看岛上站点',
      bayEvening: '上次晚高峰，东岛准时送达 {done}/{total} 单',
      bayPadCost: '起降点和 4 架无人机共 ¥{price} 起',
      bayPadChoose: '选址配机',
      bayPadOrder: '点屋顶即按所选架数建点并扣款。',
      padAlone: '只建起降点 ¥{price}',
      padTotal: '建起降点并配 {count} 架 ¥{price}',
      padShort: '还差 ¥{amount}',
      padLeft: '买后余款 ¥{amount}',
      padEmpty: '只建点',
      padCount: '{count} 架',
      allPads: '全城单买起降点 ¥{price} 起',
      bayPadFleet: '{station} 号起降点已有 {count}/{target} 架无人机',
      islandBudget: '开通、建站、买首架 ¥{price} 起',
    },
    // 站点上空
    holding: '{count} 架等待降落',
    // 站点旁，与上一条并列：已接单、等起降口放行的无人机
    takeoffQueue: '{count} 架等待起飞',
    // 票杆旁
    overflow: '+{count}',
    // 订单悬停
    orderHover: '{building}　{dish}　已等待 {seconds} 秒',
    // 菜单
    menu: { resume: '继续', dispatchSettings: '调度设置', guide: '新手指南', quit: '保存并暂停' },
    // 候选屋顶，选择建站时
    roof: {
      size: { small: '小', medium: '中', large: '大' },
      line: '{size}屋顶　停机位上限 {limit}　¥{price}',
      distance: '至本片区店铺平均 {shops} 秒，至本片区楼宇平均 {buildings} 秒',
      // 地图上屋顶旁边的文字块要窄，上面那一句拆成两行写
      distanceShops: '至本片区店铺平均 {seconds} 秒',
      distanceBuildings: '至本片区楼宇平均 {seconds} 秒',
    },
    extension: {
      choose: '扩建屋顶',
      prompt: '选择附近一块空屋顶，与原站共用起降口。',
      installed: '已扩建屋顶',
      candidate: '{size}　停机位上限 +{limit}　¥{price}',
      traits: {
        small: '扩建费用减免 25%',
        medium: '自带 2 个停机位',
        large: '起降间隔缩短 0.1 秒',
      },
    },
    // 楼名，按楼的种类生成，编号在各片区里分种类从 1 或 A 开始数，医院不占住宅的序号。订单悬停时写成「{片区} {楼名}」，例如「老街 7 号院」。
    // 片区和楼名之间隔一个空格
    buildingName: {
      residence: '{index} 号院',
      office: '{letter} 座',
      dorm: '{index} 号宿舍楼',
      inn: '{index} 号民宿',
      hospital: '医院',
      place: '{district} {name}',
    },
    // 改装单里每个节点说明下面的两行：适用条件和对应指标。{text} 是各节点自己的文字，见 upgrades 里的 when 和 metric
    upgradeLines: {
      aircraft: '无人机改装',
      station: '站点设施',
      cruise: '巡航速度 {speed}／秒',
      battery: '满电航程 {range}',
      capacity: '每趟最多 {count} 份',
      when: '适用条件　{text}',
      metric: '对应指标　{text}',
    },
    // 选中一座站时旁边的小卡。
    // 站号写成「{station}号站」，{station} 用 stationNumeral，等降落的架数用上面的 holding，等起飞的架数用 takeoffQueue。
    // 下面是最近一场高峰里这座站的一行（recent 是块的标题，{peak} 用高峰名），没有这座站的记录时只写 none，
    // 再下面是本站可购买的几项（buyTitle），文字沿用价签和改装的名称。机队时间构成的文字在 summary.fleet
    card: {
      title: '{station}号站',
      padTitle: '{station}号起降点',
      bays: '停机位 {count}/{limit}',
      drones: '无人机 {count} 架',
      gate: '起降口 {level} 级',
      recent: '最近一场{peak}',
      none: '暂无高峰记录',
      gateWait: '起降排队　{seconds} 秒',
      gateWaitNone: '起降排队　无数据',
      landWait: '等待降落　平均 {count} 架',
      sorties: '派出架次　{count}',
      buyTitle: '本站可购买',
      expandFleet: '加停机位和无人机 ¥{price}',
      // 站里有货运无人机时，在无人机一行下面写几架。占停机位、速度、航程、载量写在购买货运无人机一项下面，数取自内容表 cargo_v1
      cargo: '其中货运无人机 {count} 架',
      cargoSpec: '占 {bays} 个停机位　速度较慢　航程较长　每趟最多 {capacity} 份',
    },
    // 山城谷地环路上的车库：新建时在路口上的价签，选中一座车库时旁边的小卡。
    // 站号写成「{station}号车库」，{station} 用 stationNumeral。派单方式的两个名称在山城里同谷地夜市的 challenge.valleyNight.modes，
    // 别的城市同广场地面配送的 challenge.plazaGround.modes，界面按城市取（ui/ground.ts 的 groundModeLabels）。
    // 退回一行的写法与站点小卡和充电站相同：当日{购买或新建}的{对象}可退还 ¥{refund}。
    ground: {
      prompt: '选择环路上的一个路口建车库。',
      limit: '车库 {count}/{limit}',
      nodeTag: '建车库 ¥{price}',
      title: '{station}号车库',
      slots: '本库车位 {count}/{limit}',
      buyTitle: '可购买',
      buyVehicle: '购买配送车 ¥{price}',
      vehicleSpec: '只在谷地行驶　不受限飞和电量影响　每趟最多 {capacity} 份',
      mode: '全城派单方式',
      refundVehicle: '当日购买的配送车可退还 ¥{refund}。',
      refundStation: '当日新建的车库可退还 ¥{refund}。',
    },
    // 山城谷地四角的充电站：新建时在候选位置上的价签，选中一座充电站时旁边的小卡。
    // 站号写成「{station}号充电站」，{station} 用 stationNumeral。小卡写充电位的占用、排队的无人机数和今日充电的次数，
    // 排队一行只在有无人机排队时写。退回一行在当日新建时写，现在退不了时变淡，下面写原因（reasons 里 transferBusy 和 transferNeeded）
    transfer: {
      prompt: '选择谷地四角的一处空地建充电站。',
      limit: '充电站 {count}/{limit}',
      spotTag: '建充电站 ¥{price}',
      title: '{station}号充电站',
      desc: '为送远途订单的无人机充电',
      slots: '充电位 {count}/{limit}',
      queue: '{count} 架等待充电',
      visits: '今日充电 {count} 次',
      refund: '当日新建的充电站可退还 ¥{refund}。',
    },
    // 数据员的推演：入口按钮，改装单顶部的次数，推演单上的各行。option 是推演的选项名称，{station} 用 stationNumeral，
    // {level} 是起降口升到的等级，{column} 是调度台的栏名，{card} 是卡名，{peak} 是高峰名。
    // 推演单上准时订单的平均值保留一位小数，收入取整数。平均值的绝对值小于 0.05 单或 0.5 元时写持平
    forecast: {
      button: '推演',
      showOptions: '显示推演按钮',
      hideOptions: '隐藏推演按钮',
      reopen: '查看最近推演',
      charges: '推演次数 {count}/{max}',
      running: '推演中',
      title: '推演　{option}',
      hint: '用同一批订单对比当前方案和「{option}」',
      verdict: { better: '准时单数通常更多', worse: '准时单数通常更少', unclear: '准时单数差别不明显' },
      incomeNote: '购置 ¥{price}，未计入上述配送收入。',
      tally: '推演 {runs} 次，准时单数较多的有 {better} 次，较少的有 {worse} 次',
      onTimeMore: '准时订单平均多 {count} 单',
      onTimeLess: '准时订单平均少 {count} 单',
      onTimeSame: '准时订单平均持平',
      revenueMore: '收入平均增加 ¥{amount}',
      revenueLess: '收入平均减少 ¥{amount}',
      revenueSame: '收入平均持平',
      unclear: '全城准时单数差别不明显',
      districtTitle: '各片区准时单数变化',
      districtMore: '{district}　平均多 {count} 单',
      districtLess: '{district}　平均少 {count} 单',
      districtSame: '{district}　平均持平',
      scope: '与推演开始时的方案对照，统计至接下来第二场高峰小结',
      apply: '采用策略',
      businessScope: '对照改档生效当日的两场高峰小结',
      applied: '{option}。',
      stale: '策略已调整，请重新推演。',
      failed: '无法推演　{reason}',
      option: {
        addBay: '{station}号站新增停机位',
        addDrone: '{station}号站购买无人机',
        expandFleet: '{station}号站加 1 个停机位和 1 架无人机',
        gate: '{station}号站起降口 {level} 级',
        doubleBox: '双层货箱',
        tripleBox: '三层货箱',
        nearestBuy: '就近降落',
        nearestOn: '开启就近降落',
        nearestOff: '关闭就近降落',
        airPickupBuy: '返程接单',
        airPickupOn: '开启返程接单',
        airPickupOff: '关闭返程接单',
        flightSpeed: '机型提速 {level} 级',
        battery: '长续航电池',
        quickHandover: '快速交接 {level} 级',
        card: '{column}改为{card}',
        cardInPeak: '{peak}{column}改为{card}',
      },
    },
  },

  /**
   * 游戏外壳：标题画面，菜单里新增的两项，设置页，制作人员页。
   * 标题画面的小票写三行：城市和经营档名，游戏日和时刻，资金。没有经营档时只写一行。
   * 城市名、经营档名、游戏日和时刻的写法沿用词表里已有的条目和格式函数，这里只写三行的版式。
   * 「退出」只在桌面版的标题画面上有。
   */
  shell: {
    title: {
      name: '楼顶外卖站',
      career: '{city}　{career}',
      progress: '第 {day} 天　{clock}',
      money: '资金 ¥{money}',
      noCareer: '还没有经营档',
      resume: '继续经营',
      start: '开始经营',
      newGame: '新开一局',
      maps: '地图与挑战',
      settings: SETTINGS,
      credits: CREDITS,
      quit: '退出',
    },
    menu: { backToTitle: '返回标题画面', settings: SETTINGS },
    settings: {
      title: SETTINGS,
      master: '总音量',
      effects: '音效',
      ambient: '环境声',
      music: '音乐',
      sound: '声音',
      soundOn: '开',
      muteOnBlur: '窗口在后台时静音',
      fullscreen: '全屏',
      enterFullscreen: '进入全屏',
      exitFullscreen: '退出全屏',
      version: '版本',
      close: '关闭',
    },
    /** 结局纸条上的按钮 */
    ending: { credits: CREDITS },
    /** 制作人员页。关闭按钮用面板通用的「关闭」（hud.closePanel）。 */
    credits: {
      title: CREDITS,
      make: '制作',
      fonts: '字体',
      libraries: '程序库',
      licenses: '许可全文',
      author: 'Jiahao You',
      showLicenses: '查看许可全文',
      hideLicenses: '收起',
      /** 许可全文里第一份说明开头的一段。说明文件自己的开头是写给仓库读者的，页面里换成这一段。 */
      licenseIntro: '《楼顶外卖站》的游戏代码以 MIT 许可发布。下面列出游戏用到的第三方程序库和字体。每一项附有许可证原文或许可说明的位置。',
      /** 程序库清单下面的一句，只在桌面版出现。 */
      desktopRuntimeNote: 'Electron 运行时所含 Chromium 等组件的许可说明见程序目录中的 LICENSES.chromium.html。',
    },
  },

  /**
   * 成就：菜单里的一页，十二项可选目标，每项一行，写目标和达成的游戏日，没达成的写最佳成绩。
   * 每达成若干项解锁一种屋顶装饰，装饰的名称在 cityLife.decorations。目标的门槛是参数，取自内容表 handbook_v1.ts。
   * 目标是名词短语，不加句号。
   */
  handbook: {
    title: '成就',
    close: '关闭',
    progress: '已达成 {done} 项，共 {total} 项',
    reward: '每达成 {count} 项，解锁一种屋顶装饰',
    rewardUnlocked: '{name}　已解锁',
    rewardLocked: '{name}　达成 {need} 项后解锁',
    doneDay: '第 {day} 天',
    stamp: '达成',
    noRecord: '尚无记录',
    // 达成目标之后的系统提示。目标和装饰的名称各用「」括起来，几个名称之间用顿号，一次达成四项以上时只写项数
    quote: '「{name}」',
    noticeJoin: '、',
    noticeGoals: '已达成成就{goals}。',
    noticeCount: '已达成 {count} 项成就。',
    noticeDecorations: '屋顶装饰{names}已解锁。',
    // 每项目标的写法与核心的判定一致（core/campaign/handbook.ts）：「不少于」和「达到」都含门槛本身。
    // 少量站点一项看老街、写字楼区和大学城三个片区，站点数把起降点也算在内
    goals: {
      noonOnTime: '单场午高峰订单不少于 {orders} 单且准时率达到 {pct}%',
      eveningOnTime: '单场晚高峰订单不少于 {orders} 单且准时率达到 {pct}%',
      cleanPeak: '单场高峰订单不少于 {orders} 单且无超时和取消',
      noCancelDay: '单日订单不少于 {orders} 单且无取消',
      onTimeDay: '单日准时送达不少于 {orders} 单',
      incomeDay: '单日收入达到 ¥{income}',
      steadyDays: '连续 {days} 天，每天完成订单不少于 {orders} 单且准时率达到 {pct}%',
      fewStations: `${DISTRICTS[0]}、${DISTRICTS[1]}和${DISTRICTS[2]}同时达到{stars}星时，站点和起降点合计不超过 {stations} 个`,
      groupMeal: '一次团餐全部准时送达',
      businessTier: '签约业务不少于 {count} 条且均在{tier}及以上',
      droneDay: '单架无人机单日送达不少于 {orders} 单',
      allFiveStars: '结局后原城各片区均达到{stars}星',
    },
    best: {
      noonOnTime: '最佳　{value}%',
      eveningOnTime: '最佳　{value}%',
      cleanPeak: '最佳　超时和取消共 {value} 单',
      noCancelDay: '最佳　取消 {value} 单',
      onTimeDay: '最佳　{value} 单',
      incomeDay: '最佳　¥{value}',
      steadyDays: '最佳　连续 {value} 天',
      fewStations: '最佳　{value} 个片区达到{stars}星',
      groupMeal: '最佳　准时率 {value}%',
      businessTier: '最佳　{value} 条业务达到{tier}',
      droneDay: '最佳　{value} 单',
      allFiveStars: '最佳　{value} 个片区达到{stars}星',
    },
  },

  /** 各处共用的金额和百分数的写法 */
  common: {
    money: '¥{amount}',
    percent: '{value}%',
  },

  /**
   * 调度台。三栏的标题、未开放时的提示、白板底部的小票条，以及十张卡的文案。
   * 卡的文案按核心的规则编号放：三张「{片区}优先」在界面上合成一张，名称带片区，用 ruleCard() 取。
   */
  board: {
    title: '调度台',
    // 收起时标题下的小字。展开后的两个页签用 PEAKS
    collapsed: { noon: '午高峰策略', evening: '晚高峰策略', all: '全天策略' },
    columns: { select: '调度策略', pool: '合单策略', zone: '协同策略' },
    // 栏未开放时显示的条件
    locked: {
      pool: NEED_DOUBLE_BOX,
      zone: NEED_TWO_STATIONS,
      // 随内容表 UNLOCKS_V1.prioOpensWith 指定的片区开通一起开放
      prioDistrict: '开通写字楼区后解锁',
      roundtrip: '写字楼区达到三星后解锁',
      // 签下的业务有了第一天的正式配送记录之后开放，见 core/campaign/unlocks.ts 的 businessStarted
      income: '签约业务并配送一天后解锁',
    },
    // 选「{片区}优先」时
    prioName: '片区优先',
    pickDistrict: '选择优先配送的片区',
    // 每张卡上的按钮：点了翻到背面，看一段这张卡规则的演示，再点翻回正面。{card} 是卡名，读屏用
    demo: '查看演示',
    demoLabel: '{card}演示',
    // 白板底部的小票条
    lastPeak: '昨日{peak}　准时率 {onTime}%　取消 {cancelled}　收入 ¥{revenue}',
    lastPeakNone: '昨日该时段暂无记录',
    cards: {
      // 调度策略
      fifo: { name: '先到先送', desc: '按下单先后安排配送', cost: '积压时，临近时限的订单仍需排队' },
      deadline: { name: '时限优先', desc: '优先派出临近时限、仍可准时送达的订单', cost: '预计超时的订单排在后面' },
      roundtrip: { name: '短程优先', desc: '按取餐、配送和回站的飞行总用时排序', cost: '飞行用时较长的订单排在后面' },
      prioDistrict: { name: '{district}优先', desc: '优先派出送往所选片区的订单', cost: '送往其他片区的订单排在后面' },
      income: { name: '收入优先', desc: '按预计收入除以飞行总用时排序', cost: '收入低或用时长的订单排在后面' },
      // 合单策略。「单独配送」经营模式不用：内容表 rules_v1 没有它，调度台、改装列表和小结里都不会出现。
      // 这张卡的文字留着，沙盒模式还在用
      single: { name: '单独配送', desc: '每趟只配送一单', cost: '每单占用一架无人机一个往返' },
      same: { name: '同店合并', desc: '合并同一店铺的订单', cost: '不同店铺的顺路订单仍分开配送' },
      any: { name: '顺路合并', desc: '可合并不同店铺的顺路订单', cost: '原订单的预计送达时间最多延后 6 秒' },
      // 协同策略
      global: { name: '全站协同', desc: '各站点均可接单，优先派出最快到店的空闲无人机', cost: '跨片区订单可能占用其他片区的运力' },
      hybrid: { name: '延迟支援', desc: '先由离店最近的站点接单，下单满 10 秒后开放支援', cost: '前 10 秒无法使用其他站点的闲置运力' },
      strict: { name: '仅限最近站点', desc: '仅由离店铺最近的站点接单', cost: '最近站点无法接单时，订单继续等待' },
    },
  },

  /**
   * 改装。每个节点有名称、说明、适用条件（when）和对应指标（metric），后两项写在说明下面，模板见 hud.upgradeLines。
   * 没开放的节点多一条 locked，写开放的条件。这里的每一项都带 desc，不放别的类型的文字
   */
  upgrades: {
    // 名称里的价格是 {price} 参数，由界面从核心取
    doubleBox: { name: '双层货箱 ¥{price}', desc: '每趟最多携带两单，大单占满两层', when: '经常有同店或顺路订单等待派出', metric: '每趟单数' },
    tripleBox: { name: '三层货箱 ¥{price}', desc: '每趟最多携带三张普通订单，大单占两层', when: '双层货箱经常装满，且还有同店或顺路订单等待', metric: '每趟单数' },
    // 买下之后这一行变成开关，写法与就近降落相同
    airPickup: {
      name: '返程接单 ¥{price}',
      desc: '回站途中或在站点上空等待降落的空闲无人机可直接接单',
      // 有每天定时限飞的城市（山城）才有这一行，写在说明下面，写法同适用条件。
      // 暂停从限飞开始前一趟飞行的最长用时（核心的 longestTripSteps）处起，到限飞结束为止。{start} 和 {end} 是时刻，起点由界面按现在的电池、提速和货运无人机算出
      pause: '暂停时段　每天 {start} 至 {end}',
      when: '订单等待派出时无人机回站飞行较多',
      metric: '回站飞行占比、等待无人机用时',
      ownedName: '返程接单',
      ownedOn: '已开启',
      ownedOff: '已关闭',
      turnOn: '开启',
      turnOff: '关闭',
    },
    gate2: { name: '起降口 2 级 ¥{price}', desc: '起降间隔从 1.2 秒缩短至 0.8 秒', when: '站点有无人机等待起飞或降落', metric: '起降排队秒数、等待降落架数' },
    // 这座站还没到 2 级时，3 级一行写 locked，不能点
    gate3: {
      name: '起降口 3 级 ¥{price}',
      desc: '起降间隔缩短至 0.4 秒，可两架同时起降',
      when: '起降口 2 级时仍有无人机排队',
      metric: '起降排队秒数、等待降落架数',
      locked: '需要先升级至起降口 2 级',
    },
    // 买下之后这一行变成开关：名称不带价格（ownedName），第二行写现在的状态（ownedOn、ownedOff），旁边是切换的按钮（turnOn、turnOff）
    nearbyLanding: {
      name: '就近降落 ¥{price}',
      desc: '送达后优先飞往有空闲停机位的最近站点',
      when: '各站起降口均为 3 级，只有两个站点时配合全站协同',
      metric: '回站飞行占比',
      locked: NEED_TWO_STATIONS,
      ownedName: '就近降落',
      ownedOn: '已开启',
      ownedOff: '已关闭',
      turnOn: '开启',
      turnOff: '关闭',
    },
    flightSpeed1: {
      name: '机型提速 1 级 ¥{price}',
      desc: '将全队飞行速度提高至基础速度的 105%',
      when: SPEED_WHEN,
      metric: SPEED_METRIC,
    },
    flightSpeed2: {
      name: '机型提速 2 级 ¥{price}',
      desc: '将全队飞行速度提高至基础速度的 110%',
      when: SPEED_WHEN,
      metric: SPEED_METRIC,
    },
    flightSpeed3: {
      name: '机型提速 3 级 ¥{price}',
      desc: '将全队飞行速度提高至基础速度的 115%',
      when: SPEED_WHEN,
      metric: SPEED_METRIC,
    },
    battery: {
      name: '长续航电池 ¥{price}',
      desc: '全队满电航程增加 25%，充满电需要更久',
      when: '跨片区配送或长距离订单较多',
      metric: '满电航程',
    },
    quickHandover1: {
      name: '快速交接 1 级 ¥{price}',
      desc: '将起飞、降落、取餐和送达用时缩短至基础的 75%',
      when: HANDOVER_WHEN,
      metric: HANDOVER_METRIC,
    },
    quickHandover2: {
      name: '快速交接 2 级 ¥{price}',
      desc: '将起飞、降落、取餐和送达用时缩短至基础的 50%',
      when: HANDOVER_WHEN,
      metric: HANDOVER_METRIC,
    },
  },

  staff: {
    dataClerk: '数据员',
    stationAttendant: '值班站务员',
    stationAttendantName: '林晓',
    mealPacker: '团餐打包员',
    mealPackerName: '何晴',
    eastContact: '东站接驳员',
    eastContactName: '孟川',
    coordinatorName: '程悦',
    coordinator: '配送协调员',
    nightShift: {
      before: '{start} 夜市限飞，在库 {idle}/{total} 辆',
      active: '夜市待派 {waiting} 单，在库 {idle}/{total} 辆',
      previous: '昨晚准时　夜市 {market}　区外 {outside}',
      shift: '程悦 · 夜市限飞 {start} 至 {end}',
      counts: '全城在库 {idle}/{total} 辆，夜市待派 {waiting} 单',
      early: '现在选好留车方式。只在限飞时生效，每晚沿用。',
      shared: '车辆也接区外单。夜市忙时，可给夜市留车。',
      reserved: '限飞期间，车辆只接取餐或送达在夜市内的单。',
    },
    mechanic: '机务员',
    mechanicName: '周岚',
    nameBadge: '{role}　{name}',
    hire: '招聘机务员 ¥{price}',
    desc: '可安装长续航电池、进阶提速和快速交接',
    hired: '已到岗',
    // 地图上人物名牌下面的状态一行。{time} 是日程条的时刻写法，{station} 是「{站号}号站」，
    // {onTime}/{total} 是准时数和总数，分批时带 first 和 second 各一组，{ordinal} 是第几班车（汉字）。
    status: {
      mechanicNext: '可装{item}',
      mechanicSave: '{item}　还差 ¥{gap}',
      mechanicDone: '提速、交接和电池均已改好',
      attendantWaiting: '{time} 起在{station}留机',
      attendantWorking: '{station}专班　{count} 架',
      supportWaiting: '{time} {station}支援{district}',
      supportWorking: '{station}支援{district}　{count} 架',
      attendantDone: '已收班',
      packerSplit: '{firstTime} 出 {firstCount} 份　{secondTime} 出 {secondCount} 份',
      packerFirst: '首批已取 {picked}/{count} 份　二批 {time}',
      packerBoth: '两批已出　已取 {picked}/{count} 份',
      packerOne: '{time} 出 {count} 份',
      packerSplitResult: '首批准时 {firstOnTime}/{firstTotal}　二批准时 {secondOnTime}/{secondTotal}',
      packerResult: '准时 {onTime}/{total}',
      contactTimetable: '{firstTime}、{secondTime} 两班车，各 {count} 单',
      contactNext: '第二班车 {time} 到站',
      contactArrived: '第二班已到　送达 {delivered}/{count} 单',
      contactAllOnTime: '两班车的 {total} 单全部准时送达。',
      contactLate: '第{ordinal}班车有 {count} 单未准时。',
    },
  },

  procurement: {
    title: '采购',
    role: '采购员',
    name: '许宁',
    hire: '招聘采购员 ¥{price}',
    desc: '按目标补齐停机位和无人机，采购后保留指定资金。',
    reserve: '保留资金（元）',
    bayReserve: '为东岛留款',
    bayReserveCancel: '取消东岛留款',
    bayReserveBefore: '开启后，采购员等东岛海湾出现再预留 ¥{price}。',
    bayReserveAfter: '开启后，采购员至少保留 ¥{price}，直到东岛海湾开通。',
    campusReserve: '为大学城留款',
    campusReserveCancel: '取消大学城留款',
    campusReserveBefore: '开启后，采购员等大学城出现再保留 ¥{price}。',
    campusReserveAfter: '开启后，采购员至少保留 ¥{price}，直到大学城开通。',
    eastReserve: '为东坡小区留款',
    eastReserveCancel: '取消东坡小区留款',
    eastReserveBefore: '开启后，采购员等东坡小区出现再保留 ¥{price}。',
    eastReserveAfter: '开启后，采购员至少保留 ¥{price}，直到东坡小区开通。',
    specialistReserve: '为商务专员留款',
    specialistReserveCancel: '取消招聘留款',
    specialistReserveHelp: '采购员至少保留 ¥{price}，商务专员到岗后解除。',
    station: '{station}号站',
    pad: '{station}号起降点',
    current: '现有停机位 {bays} 个，无人机 {drones} 架',
    bays: '目标停机位',
    drones: '目标无人机',
    zero: '两项目标均设为 0，可停止该处采购。',
    noTargets: '先给站点设目标，许宁会按预算自动采购。',
    allSet: '各站的采购目标都已完成',
    drone: '无人机',
    bay: '停机位',
    awaitBay: '{station}等空位，再买无人机',
    checkTarget: '{station}暂时无法增设停机位',
    nextItem: '下一笔　{station}{item} ¥{price}',
    awaitReserve: '{station}{item}　留 ¥{reserve} 后还差 ¥{gap}',
    awaitFunds: '{station}{item}还差 ¥{gap}',
    campusFirst: '大学城开业首周优先补本区机队，达到所设目标或本区满 4 架后恢复原顺序。',
    save: '保存',
  },

  business: {
    title: '业务',
    titleWithActions: '业务 {count} 项待办',
    tabPending: '待办',
    groupMeal: '团餐',
    badge: '团',
    lines: ['团餐', '下午茶', '夜宵', '早餐', '急送', '跨片区专线', '一次性大单'],
    badges: ['团', '茶', '夜', '早', '急', '跨', '大'],
    tiers: ['一档', '二档', '三档', '四档', '五档'],
    slots: '次日签约名额 {used}/{limit}',
    lockedMeal: '建好第二个站点后，店家会安排团餐试单。',
    mealPreview: '第 {day} 天 11:10 自动试送 {count} 份团餐，到时看「业务」。',
    mealScheduled: '第 {day} 天 11:10 有团餐试单，送完到「业务」看结果。',
    mealRunning: '团餐试单配送中，送完到「业务」看结果。',
    mealRetry: '这次试单没通过。到「业务」里选团餐，点「再试一次」。',
    mealFull: '团餐试单已通过，签约名额已满。到「业务」查看现有合约。',
    mealSign: '团餐试单已通过。到「业务」里选店签约，次日开送。',
    mealCheck: '回到「业务」查看团餐安排。',
    lockedTea: '写字楼区达到二星后开放',
    lockedNight: '累计准时送达 1,000 单后开放',
    startTrial: '安排试单',
    startBreakfastTrial: '安排早餐试单',
    trialAutoSign: '试单通过后签约',
    trialSignWaiting: '试单通过且有空余名额时，次日开始接单',
    trialSignSlotsFull: '签约名额已满。结束一份现有合约可腾出名额，暂停仍占名额。',
    trialScheduled: '试单　{when} {time}，{count} 份',
    trialDispatched: '试单已开始，共 {count} 份',
    today: '今日',
    tomorrow: '明日',
    trialToday: '试单　今天 11:10，{shop}，{count} 份',
    trialTomorrow: '试单　明日 11:10，{count} 份',
    trialRunning: '试单　{shop}，{count} 份配送中',
    trialPassed: '试单准时 {onTime} 份，共 {total} 份，可以签约',
    trialPassedFull: '试单准时 {onTime} 份，共 {total} 份。通过时签约名额已满。',
    trialFailed: '试单准时 {onTime} 份，共 {total} 份，至少要 {need} 份',
    retry: '再试一次',
    shop: '{shop}　离最近的站点 {seconds} 秒',
    chooseAnotherShop: '换一家',
    sign: '签约',
    changeShop: '更换店铺',
    signed: '{tier}　每天 11:10，{count} 份',
    signedWindow: '{tier}　每天 {start} 至 {end}，{count} 份',
    teaDispatch: '咖啡店和糖水店陆续出单。每批向同一栋楼配送两到三单',
    // 山城的糖水类店是茶铺、冰粉店、凉糕店和凉虾店，所以单独写一句
    teaDispatchMountain: '咖啡店、茶铺和甜品店陆续出单。每批向同一栋楼配送两到三单',
    nightDispatch: '炒饭店和烧烤店陆续出单。大学城开通后约 40% 的订单跨片区',
    nightDispatchHarbor: '炒饭店和烧烤店陆续出单。东岛开通后，部分夜宵要跨海配送',
    nightDispatchMountain: '炒饭店和烧烤店陆续出单。东坡小区开通后约 40% 的订单跨片区',
    breakfastDispatch: '早餐店在 9:55 至 10:40 陆续出单，送往同片区',
    expressDispatch: '同片区短程，承诺 {seconds} 秒送达。每份价格提高 55%',
    crossDispatch: '每单都送往另一个片区，承诺 {seconds} 秒送达。每份价格提高 45%',
    specialistRole: '商务专员',
    specialistName: '许文宜',
    specialistHire: '招聘商务专员 ¥{price}',
    specialistEffect: '增加 {count} 个签约名额。两批一次性大单的出餐时间至少相隔 {days} 天',
    specialistHired: '商务专员　{staff}',
    largeOffer: '{shop}至{building}，共 {count} 份',
    largePayout: '全部准时的基础收入约 ¥{pay}，超时按每份用时扣减',
    offerDay: '第 {day} 天',
    largeInvitation: '第 {deadline} 天结束前可接单。接单后次日 {time} 出餐',
    largeAccept: '接下一次性大单',
    largeAccepted: '已接单，{when} {time} 出餐',
    largeWorking: '本批大单正在配送',
    largeExpired: '这批大单的接单时间已过',
    largeResult: '一次性大单　准时 {onTime} 份，共 {total} 份',
    rainNotice: '{when} {start} 至 {end} 有雨，普通订单量增加 15%，单价提高 20%，飞行速度降低 8%',
    festivalNotice: '{when} {start} 至 {end}，{shop}店庆，订单量增至平时的三倍',
    surgeNotice: '{when} {time}，{line}预计多约四分之一的订单',
    // 事件日的说明。日程纸条上写在事件那一条的下面，日结小票上写在明日事件预报的下面。只在结局之前并且 BUSINESS_EVENTS_V1.protectStars 为真时显示。eventStarNote 给下雨和店庆。surgeStarNote 给业务突增
    eventStarNote: '该场高峰不计入降星',
    surgeStarNote: '该批订单不计入降星',
    tomorrowChanges: '业务预告　{changes}',
    changeSeparator: '、',
    tomorrowSign: '明日开始接单',
    recentOne: '上一批准时率 {first}%',
    recentTwo: '最近两批准时率 {first}%、{second}%',
    unlockNext: '连续 2 天不低于 85% 开放下一档',
    autoLower: '连续 2 天低于 60% 自动降一档',
    autoPause: '连续 2 天低于 60% 自动暂停',
    changeTier: '改为{tier}',
    tierCount: '{count} 份',
    pause: '暂停',
    resume: '恢复',
    paused: '业务已暂停',
    orderHover: '{line}　{order}',
    queuedShop: '明日更换为 {shop}',
    queuedTier: '明日改为{tier}',
    queuedPause: '明日暂停',
    queuedResume: '明日恢复',
    end: '明日解约',
    queuedEnd: '已安排明日解约',
    forecastTier: '团餐改为{tier}',
    otherForecastTier: '{line}改为{tier}',
    orderDayScope: '对照改档生效日的订单，统计至次日 11:30',
    daily: '团餐　{tier} {total} 份，准时 {onTime} 份',
    trialLabel: '试单',
    dayUnlocked: '团餐已开放{tier}。',
    dayLowered: '团餐已降为{tier}。',
    dayPaused: '团餐已暂停。',
    dailyLine: '{line}　{tier} {total} 份，准时 {onTime} 份',
    dailyPending: '{line}　{tier} {total} 份，仍在结算',
    dayLineUnlocked: '{line}已开放{tier}。',
    dayLineLowered: '{line}已降为{tier}。',
    dayLinePaused: '{line}已暂停。',
    otherOpened: '{line}已开放。可在业务中安排试单。',
    otherTrialPassed: '{line}试单通过，可以在业务中签约。',
    otherTrialSigned: '{line}试单通过，已签约。明日开始接单。',
    otherTrialSlotsFull: '{line}试单通过，签约名额已满。',
    otherTrialFailed: '{line}试单准时 {onTime} 份，可以在业务中再试一次。',
    otherTierUnlocked: '{line}可以改为{tier}。',
    otherDowngraded: '{line}连续两天准时率低于 60%，已降为{tier}。',
    otherPaused: '{line}连续两天准时率低于 60%，已暂停。',
  },

  /** 高峰小结。 */
  summary: {
    bay: {
      title: '东岛新起降点',
      yesterday: '建点当天晚高峰　东岛准时 {onTime}/{total} 单',
      today: '今天晚高峰　东岛准时 {onTime}/{total} 单',
      station: '{station}号起降点今晚派出 {count} 趟',
    },
    title: '{peak}小结',
    night: {
      title: '夜市限飞期间的订单',
      market: '夜市内准时 {onTime}/{total} 单',
      outside: '区外准时 {onTime}/{total} 单',
      hint: '取餐或送达在夜市内都算夜市单。点车库可调整下次派单。',
    },
    campus: {
      title: '大学城开业 · 首个完整晚高峰',
      local: '结算时大学城有 {local} 架本地无人机。',
      setup: '第 3 至 7 天按本地机队接单，配齐 4 架可接满。',
      stagger: '大学城开业首周，写字楼错峰订餐，优先选本区店铺。',
      support: '大学城 {total} 单普通单，写字楼区接了 {count} 单。',
      office: '同期写字楼区普通单准时 {onTime}/{total} 单。',
    },
    period: '第 {day} 天  {start}-{end}',
    rows: { orders: '接单', onTime: '准时送达', late: '已超时', lateOpen: '其中仍未送达', cancelled: '已取消', revenue: '收入' },
    districtHeader: '各片区准时率',
    districtExplain: '准时送达单数 ÷ 该片区接单数',
    // 这个片区这一场没有订单，写在准时率那一列
    districtNoOrders: '无订单',
    deltaHeader: '较昨日（百分点）',
    timeHeader: '订单耗时',
    timeExplain: '只统计已送达订单。用时包含下单后的等待和配送。',
    segments: { waitDrone: '等待无人机 {share}%', waitGate: '起降排队 {share}%', waitPrep: '等待出餐 {share}%', road: '飞行与取送餐 {share}%' },
    // 机队时间构成：一场高峰里全部无人机的时间分在哪五段，五个数加起来是 100。作业包括等待出餐，排队包括等待起飞和等待降落。
    // 站点小卡里本站的同一项用同样的标题和文字
    fleetHeader: '机队时间构成',
    fleetExplain: '合计高峰内全队用时。空载指飞去取餐或送完回站。',
    fleet: { loaded: '载货飞行 {share}%', empty: '空载飞行 {share}%', work: '作业 {share}%', queue: '排队 {share}%', parked: '停放 {share}%' },
    // 这一段先写当前策略卡的名称，再写下面两行。一场高峰里换过策略时只写 switched
    early: { count: '{count} 单', suffix: '较按下单顺序提前派出', switched: '本场中途调整过策略' },
    // 说明的主句，取第一个满足条件的
    main: {
      noOrders: '本场无订单。',
      noDelivered: '截至小结，尚无订单送达。',
      onTimeHigh: '本场准时率 {onTime}%。',
      waitDrone: '在已送达的订单中，等待无人机的平均用时最长。',
      waitGate: '在已送达的订单中，起降排队的平均用时最长。',
      road: '已送达的订单中，飞行与取送餐最耗时。',
      waitPrep: '在已送达的订单中，等待出餐的平均用时最长。',
    },
    // 说明的附加句，最多一句
    extra: {
      takeoffWait: '本场{station}号站有 {percent}% 的时间出现起飞排队。',
      landQueue: '{station}号站平均有 {count} 架无人机等待降落。',
      bayIdle: '{station}号站的停机位有 {percent}% 的时间空闲。',
      emptyFlight: '本场无人机有 {percent}% 的时间空载飞行。',
      notNearest: '已派出的订单中，{percent}% 由非最近站点配送。',
      districtLow: '{district}准时率 {onTime}%。',
    },
    actions: { openBoard: '调度设置', next: '继续' },
  },

  /**
   * 航线回放：高峰小结底部和配送数据里的入口，地图上方的回放条。
   * 回放条写标题、重播和关闭两个按钮、画到的时刻，下面一行是各站的趟数和单数，每站一段，末尾是一句图例。
   * 每段开头的 {name} 是站点小卡的标题：站点写「{站号}号站」，起降点写「{站号}号起降点」，用 hud.card.title 和 hud.card.padTitle。
   */
  routes: {
    open: '航线回放',
    replay: '重播',
    close: '关闭',
    title: '第 {day} 天{peak}航线',
    station: '{name}　{trips} 趟　{orders} 单',
    legend: '虚线表示超时。叉号表示取消。',
    // 有配送车的城市（山城）在图例末尾再写一句：配送车送的订单没有航线可画
    legendGround: '由配送车送达的订单不显示航线。',
    // 配送数据里列出最近几场还能回放的高峰
    recent: '近期高峰',
    recentRow: '第 {day} 天{peak}　{orders} 单',
  },

  /** 日结 */
  dayEnd: {
    title: '日结',
    reopen: DAY_END_REOPEN,
    day: '第 {day} 天',
    rows: {
      ordered: '今日订单',
      resolved: '今日完成',
      onTime: '准时送达',
      late: '超时送达',
      cancelled: '取消',
      pending: '未完成',
      revenue: '收入',
    },
    starUp: '{district}升至{star}星，明日订单量增加 25%。',
    newShop: '{place}新店「{shop}」明日开业。',
    starKept: '{district}保持{star}星。',
    officeReview: {
      onTime: '近两日准时率 {rate}%（{count}/{total} 单），升四星需达到 {target}%。',
      cancel: '近两日取消率 {rate}%（{count}/{total} 单），升四星需低于 {target}%。',
      inspect: '查看写字楼区',
    },
    noOrders: '{district}近两日无订单，星级不变。',
    // 完成的订单少于内容表的下限
    tooFewOrders: '{district}近两日完成订单不足 {min} 单，星级不变。',
    dropByOnTime: '{district}近两日准时率 {onTime}%，低于保星线 {needOnTime}%，明日日结仍未达标将降一星。',
    dropByCancel: '{district}近两日取消率 {cancelRate}%，未低于保星要求的 {needCancelRate}%，明日日结仍未达标将降一星。',
    starDown: '{district}降至{star}星，明日订单量减少 20%。',
    // 效果记录：购买改装之后的几次日结里，每笔购买写两句。第一句是改装的名称，第二句是这项改装对应的指标，写现在的数值和不购买时同一场高峰的数值。日结小票上这两句分成两行。键与核心的 EffectKind 一致。
    // {station} 用 stationNumeral，{level} 是起降口的等级，{after} 是现在的数，{twin} 是不购买时的数。秒数和单数保留一位小数，百分数取整数
    effect: {
      landingPad: '{station}号起降点。附近店铺等待无人机平均 {after} 秒，未建时 {twin} 秒。',
      gate: '{station}号站起降口 {level} 级。起降排队 {after} 秒，不升级时 {twin} 秒。',
      doubleBox: '双层货箱。每趟 {after} 单，不购买时 {twin} 单。',
      tripleBox: '三层货箱。每趟 {after} 单，不购买时 {twin} 单。',
      nearest: '就近降落。回站飞行 {after}%，不开启时 {twin}%。',
      flightSpeed: '机型提速 {level} 级。每单在途 {after} 秒，不升级时 {twin} 秒。',
      handling: '快速交接 {level} 级。每单作业 {after} 秒，不升级时 {twin} 秒。',
    },
    // 日结二选一：日结小票下面的两张加成卡。加成从午高峰开始生效，到下一次日结时失效。
    // 提示里写出午高峰开始前改选的入口（配送数据页里的「查看最近日结」），和没选时生效的那一张（写「默认」的第一张）。
    // {count} 是借用的架数，{percent} 是百分数。卡面说明动词开头，省略主语，不加句号。
    // 适用条件的写法同改装单：飞行加速和交接加速的条件沿用机型提速和快速交接的 when
    reward: {
      heading: '明日加成',
      hint: `二选一，不选就用「${REWARD_DEFAULT_MARK}」。明日午高峰生效，日结时结束。生效前可在「${SERVICE_PAGE}」里点「${DAY_END_REOPEN}」改选。`,
      locked: '加成已生效，到下一次日结失效。',
      chosen: '已选',
      defaulted: REWARD_DEFAULT_MARK,
      lent: '已借用 {count} 架无人机。',
      notLent: '未能借用无人机。各站点均无空闲停机位。',
      cards: {
        loan: { name: '借用无人机', effect: '午高峰起借用 {count} 架无人机', when: '适用条件　订单多于运力' },
        price: { name: '午高峰加价', effect: '午高峰订单金额增加 {percent}%', when: '适用条件　运力有余' },
        speed: { name: '飞行加速', effect: '无人机飞行速度提高 {percent}%', when: `适用条件　${SPEED_WHEN}` },
        handover: { name: '交接加速', effect: '起飞、降落、取餐和送达用时减少 {percent}%', when: `适用条件　${HANDOVER_WHEN}` },
      },
    },
    // 借来的无人机在地图上的小牌，写在飞机旁边
    loanTag: '借用',
  },

  /** 引导便签。注释是出现的时机。 */
  tutorial: {
    title: '新手指南',
    intro: '按经营进度查看操作。随时可以回来查阅。',
    show: '开启自动提示',
    hide: '关闭自动提示',
    skip: '跳过本条',
    acknowledge: '知道了',
    open: '查看说明',
    sectionClosed: '开放条件',
    ready: '可以使用',
    done: '已了解',
    locked: '尚未开放',
    topics: {
      firstOrder: { title: '派出第一架无人机', body: '点地图上的订单小票，派一架无人机去取餐。送达后收入记在左上角。', when: '第一张订单出现' },
      autoDispatchOn: { title: '自动派单', body: '开局的订单送完后，空闲无人机会自动接单。', when: '开局的订单全部送达' },
      firstRedOrder: { title: '给待派单提优先级', body: '标红的小票等得较久。想让哪张待派单先送，就点那张小票。', when: '自动派单后出现等待较久的订单' },
      boardReady: { title: '调整派单', body: '从菜单打开「调度设置」，可调整派单先后、合单和跨站协同。需要检查一场高峰时，也可从高峰小结打开。', when: '调度设置开放后' },
      canAddBay: { title: '为本站购买无人机', body: '点屋顶上的站点查看空位和报价。有空位时购买无人机，没有空位时先新增停机位。', when: '日结后资金达到购置门槛' },
      dataClerk: { title: '比较两种方案', body: '在「配送数据」点「显示推演按钮」，再选择要比较的改装、业务或派单方案。', when: '数据员到岗后' },
      gateBusy: { title: '处理起降排队', body: '点提示中的站点查看起降等待。本站起降排队较长时，可查看升级起降口的价格。', when: '本站某场高峰出现较长的起降等待' },
      openOffice: { title: '开通新片区', body: '点地图上的片区价签，先看开放日期、建站和配机的预算。', when: '地图上出现可筹备的片区' },
      harbor: { title: '在两座岛上选站', body: '从堤岸内港起步。西岛忙午市，东岛忙晚市。开通后，点片区纸条建站配机。', when: '从地图进入滨海' },
      waterTown: { title: '在水乡选站', body: '水乡屋顶停机位较少。先看渡口下午的订单时段，再选能兼顾取餐距离和停机位的屋顶。', when: '从地图进入水乡' },
      clock: { title: '暂停和倍速', body: '用右上角的暂停键留时间看地图。准备好后可用 1×、2× 或 3× 继续。', when: '开始自动派单后提示' },
      buildPad: { title: '选择起降点', body: '点「新建起降点」看屋顶容量、价格和到店位置。起降点适合给附近的店加一点本地运力。', when: '取得起降点名额' },
      procurement: { title: '安排采购', body: '在「采购」里给各站设目标机数和停机位，再给新片区留出预算。', when: '采购员可以招聘' },
      dispatchPlan: { title: '设置分时预案', body: '调度员到岗后，可以为不同时段保存调度策略。手动改策略会覆盖当前时段，之后按预案继续。', when: '调度设置中出现「分时预案」' },
      operatingWeek: { title: '开始经营周', body: '在经营周纸条上看每日重点片区。选择跨区支援的站点，有团餐时也可安排分批。', when: '原城完成首次经营目标后' },
      business: { title: '查看试单与签约', body: '团餐首批自动试送。到「业务」看结果，没通过可点「再试一次」。通过后可先「换一家」选店，再点「签约」，次日开送。', when: '有可接的试单或合同时' },
      maps: { title: '地图与挑战', body: '点「菜单」里的「地图」切换城市，或选一关试试。练习和挑战用独立机队。点「返回经营」就能接着玩原来那一局。', when: '菜单随时可以打开' },
      saves: { title: '存档与新开一局', body: '想保留这一刻？点「菜单」里的「存档」，在空位点「另存当前」。每局可留三份手动档。想从头玩，在「新开一局」选空的经营档。每座城有两局，随时能从「存档」切回。换设备前先「导出当前进度」。', when: '菜单随时可以打开' },
      activities: { title: '预约片区活动', body: '点「片区活动」预约明天，全城每天限一场。', when: '片区开放活动预约后' },
      mountain: {
        title: '处理远途订单',
        body: '从西坡往返东坡较远的楼，满电航程不足。购买货运无人机，或在谷地建充电站。',
        when: '从地图进入山城',
      },
      valleyGround: { title: '在谷地建车库', body: '点「新建车库」，选环路上的路口。在车库购买配送车。配送车送谷地内订单，不受限飞和电量影响。', when: '谷地广场开通后' },
      transferStation: { title: '在谷地建充电站', body: '点「新建充电站」，选谷地四角的一处空地。远途订单送达后，无人机在此充电再回站。', when: '谷地广场开通后' },
      cargoDrone: { title: '购买货运无人机', body: '点屋顶上的站点，在小卡里购买货运无人机。用它送远途订单。航程较长、载量较大、速度较慢。每架占两个停机位。', when: '日结后资金达到购置门槛' },
      nightMarket: { title: '夜市限飞', body: '在日程纸条查看限飞时段。限飞前半小时，程悦到有车的车库值班。点她可给夜市留车。', when: '谷地广场开通后' },
    },
  },
  tips: {
    // 开局第一张订单
    firstOrder: '点击订单，派出一架无人机。',
    // 第五张订单送达
    autoDispatchOn: '已开启自动派单。',
    // 自动派单后第一次有订单变红
    firstRedOrder: '点击待派订单，可提高派单优先级。',
    // 第一场午高峰小结之后
    boardReady: '从菜单打开调度设置，可以调整派单顺序。',
    // 第一次日结之后，资金达到价签开放的数（内容表 UNLOCKS_V1.priceTagsBalance）
    canAddBay: '点屋顶上的站点查看空位。有空位时购买无人机，没有空位时先新增停机位。',
    // 与上一条同时：价签开放时数据员到岗，推演不收费
    dataClerk: '在配送数据里开启推演，可以比较两种方案。',
    // 第一次有站点在一场高峰里有无人机排队（等待起飞或等待降落）的时间大于一成，内容表 NOTES_V1.gateBusyPct
    gateBusy: '{station}号站出现起降排队。可在改装中查看起降口。',
    // 老街三星
    openOffice: '写字楼区已显示。先看报价和开通日期。',
    businessOpened: '团餐今天 11:10 有一批试单，共 {count} 份。',
    businessTrialPassed: '团餐试单通过，可以在业务中签约。',
    businessTrialFailed: '团餐试单准时 {onTime} 份，可以在业务中再试一次。',
    businessTierUnlocked: '团餐可以改为{tier}。',
    businessDowngraded: '团餐连续两天准时率低于 60%，已降为{tier}。',
    businessPaused: '团餐连续两天准时率低于 60%，已暂停。',
  },

  /** 系统提示里不是命令失败的几条。命令失败的原因在 reasons。 */
  system: {
    // 选中当天买的东西时，小卡里按退的是什么分别写：写法同车库和充电站的退回一行。键是 RefundOption 的 what
    refundAvailable: {
      drone: '当日购买的无人机可退还 ¥{refund}。',
      cargo: '当日购买的货运无人机可退还 ¥{refund}。',
      bay: '当日新增的停机位可退还 ¥{refund}。',
      station: '当日新建的站点可退还 ¥{refund}。',
      pad: '当日新建的起降点可退还 ¥{refund}。',
    },
    refunded: '已退还 ¥{refund}。',
    districtOpened: '{district}已开通。',
    mechanicHired: '机务员已到岗。',
    procurementHired: '采购员已到岗。',
    procurementSaved: '采购设置已保存。',
    // 改装单里切换就近降落的开关之后
    nearestOn: '就近降落已开启。',
    nearestOff: '就近降落已关闭。',
    // 改装单里切换返程接单的开关之后
    airPickupOn: '返程接单已开启。',
    airPickupOff: '返程接单已关闭。',
    saved: '已保存。',
    saveCorrupt: '存档已损坏，已恢复为 {savedAt} 的备份。',
    awayIncome: '获得离线收益 ¥{amount}。',
    // 打开页面时读到的存档里还有之前购买的改装的效果跟踪，已经删掉，之后的日结不写这些改装的效果行
    effectsDropped: '重新打开页面后，日结不再对照之前购买的改装。',
    ending: '三个片区均已达到四星。共送达 {orders} 单，用时 {days} 天。',
    endingMountain: '四个片区均已达到四星。共送达 {orders} 单，用时 {days} 天。',
    endingBreakfastNote: '试送 {count} 份。签约需空余名额。',
    // 同一个浏览器里另开了一个页面时，这个页面停止运行
    otherPage: '游戏已在其他页面打开。',
    // 四份存档都读不出来，开了新游戏。主存档读不出来、换成备份时见 saveCorrupt
    saveAllBad: '存档已损坏，已开始新游戏。',
    // 存档是更新的版本写的，这个版本读不了：存档没有坏，也不会被动。开了新游戏，这一局不自动保存。
    // 打开页面时显示，这一局里点保存、切换城市、换存档被拒绝时也显示
    saveNewerVersion: '存档来自较新的版本，无法读取。已开始新游戏。本局无法保存。请用较新版本打开存档。',
    // 保存没有成功，例如浏览器的存储空间满了。导出存档是菜单里的一项
    saveFailed: '保存失败，可先导出存档。',
    // 浏览器没有 WebGL，地图画不出来。界面其余部分照常显示。词表里不写技术名词，浏览器里这一项通常叫「使用图形加速功能」
    noWebGl: '无法绘制地图，请在浏览器设置中开启图形加速。',
  },

  /**
   * 命令失败的原因。键是核心返回的原因代码，界面里的对照见 src/ui/reasons.ts。
   * 写成不加句号的短语，不附带建议。
   */
  reasons: {
    // 资金不足
    notEnoughMoney: '资金不足，还差 ¥{shortfall}',
    // 没有空停机位，屋顶还能加
    noFreeBay: '该站点没有空闲停机位',
    bayTotalFull: '无人机总数已达停机位总数',
    // 买货运无人机要空着两个停机位
    cargoNeedsBays: '货运无人机需要 {count} 个空闲停机位',
    // 没有空停机位，屋顶已经放满
    bayLimitReached: '停机位已达上限（{limit} 个）',
    // 没有选中站点
    noStationSelected: '请先选择站点',
    // 片区未达到开通条件
    needThreeStars: '需要{previous}达到三星',
    // 「合单策略」未开放
    needDoubleBox: NEED_DOUBLE_BOX,
    // 「协同策略」和「就近降落」未开放
    needTwoStations: NEED_TWO_STATIONS,
    mechanicRequired: NEED_MECHANIC,
    mechanicUnavailable: '建成第二个站点后可招聘机务员',
    procurementUnavailable: '建成第三个站点后可招聘采购员',
    procurementRequired: '需要先招聘采购员',
    procurementTargetInvalid: '目标数量超出停机位限制',
    procurementReserveInvalid: '保留资金须为非负整数',
    milestoneRewardUnavailable: '该奖励当前不可领取',
    dispatcherUnavailable: '全城达到四星后可招聘调度员',
    dispatchPlanInvalid: '分时策略或条件预案无效',
    neighborhoodLocked: '常客与装饰尚未开放',
    decorationLocked: '片区星级未达到装饰条件',
    upgradeLevelLocked: '需要先完成上一级改装',
    needPreviousFlightSpeed: '需要先升级至机型提速 {level} 级',
    needPreviousQuickHandover: '需要先升级至快速交接 {level} 级',
    // 站的数量到了上限
    stationLimitReached: '站点已达上限（{limit} 个）',
    landingPadLimitReached: '起降点已达名额上限（{limit} 个）',
    // 在已经有站的屋顶上建站
    rooftopTaken: '该屋顶已有站点',
    // 在还没有开通的片区建站
    districtClosed: '{district}尚未开通',
    // 退以前买的东西
    refundOnlyToday: '仅当日购买可退',
    // 退一架不在停机位上的无人机（在飞、在起降口排队、等着降落），或者已经接了单的无人机
    droneBusy: '无人机尚未回站',
    // 退一座还有无人机的站点。站点内不能有无人机，先把无人机退掉
    stationDronesAway: '需要先退还站点内的无人机',
    // 在已经有车库的路口建车库
    groundNodeTaken: '该路口已有车库',
    // 车库的数量到了上限
    groundStationLimit: '车库已达上限',
    // 车库的车位放满了
    vehicleSlotsFull: '车位已达上限',
    // 退一辆不在车库里的配送车（在送单、在回站的路上），或者已经接了单的配送车
    vehicleBusy: '配送车尚未返回车库',
    // 退一座还有配送车的车库，先把车退掉
    groundStationHasVehicles: '需要先退还车库内的配送车',
    // 在已经有充电站的候选位置建充电站
    transferSpotTaken: '该位置已有充电站',
    // 充电站的数量到了上限
    transferStationLimit: '充电站已达上限',
    // 退一座还有无人机正飞往、排队或充电的充电站
    transferBusy: '充电站正在使用',
    // 退一座还有无人机送完远途订单要来充电的充电站
    transferNeeded: '送远途订单的无人机需要在此充电',
    // 退停机位之后无人机数会超过停机位数
    bayInUse: '停机位不足以停放现有无人机',
    // 重复购买只能买一次的改装
    alreadyOwned: '已购买',
    // 价签还没开放时买东西。界面在开放前不显示价签，这条很少出现
    priceTagsLocked: '第一天日结后、资金达到 ¥{amount} 时解锁',
    // 双层货箱还没开放。它随价签一起开放，价签没开放时先报价签的原因，所以界面里很少出现这一条
    doubleBoxLocked: '与价签同时解锁',
    postEndingLocked: '首次结局后开放',
    roofNotNearby: '扩建需要同一片区内的邻近屋顶',
    // 片区还没在地图上出现。显示的条件在内容表 UNLOCKS_V1.show 里：{previous} 是要升星的片区，{star} 是星级的汉字
    districtHidden: '{previous}达到{star}星后显示',
    officePreparing: '写字楼区明早开放，今天可以先看屋顶报价',
    // 换到一张还没开放的卡。数据员还没到岗时点推演也用这一条
    ruleLocked: '尚未解锁',
    // 推演次数用完了。每场高峰结束后加一次
    noForecastCharge: '推演次数不足',
    businessTierLocked: '这一档还没有开放',
    businessSpecialistLocked: '首次达到城市经营目标后可招聘商务专员',
    largeOrderUnavailable: '这批一次性大单已接下或不再开放',
    businessNotSigned: '还没有签约',
    businessSlotsFull: '签约名额已满',
    businessUnavailable: '这条业务尚未开放',
    businessShopsClosed: '还没有符合条件的店铺营业',
    businessTrialPending: '试单尚未结束',
    businessChangePending: '上一批业务还在结算，结算后生效',
    operatingWeekUnavailable: '原城结局后可以安排经营周',
    operatingWeekActive: '本周经营还在进行',
    weekSupportLocked: '这场高峰的支援安排已截止',
    weekSupportInvalid: '请选择外区营业站和该站已有的无人机',
    weekMealLocked: '这天的团餐已经开始备发',
    weekMealInvalid: '无法采用这个出餐批次',
    southMarketFairUnavailable: '这场赶集活动已报名，或暂未开放',
    districtActivityUnavailable: '活动时段已约满，或所选出机站不可用',
    // 日结二选一：午高峰开始之后加成已经生效，不能再改
    dailyRewardUnavailable: '午高峰开始后无法改选',
    // 点了一张已经派出、或者已经点过的订单
    orderNotWaiting: '订单已在配送或已排在最前',
    // 起降口已经是最高级
    gateMax: '起降口已是最高等级',
    // 开通一个已经开通的片区
    alreadyOpen: '该片区已开通',
    // 其余正常操作不会碰到的原因
    generic: '暂时无法操作',
  },

  /**
   * 每场高峰的目标和达标，小结里与开局策略的对照，纪录，片区纸条上的余量和还差几单。
   * 开局策略是指调度策略和协同策略两栏用开局的卡，合单策略与玩家的选择相同。
   */
  metrics: {
    // 高峰进行中，日程纸条下面每个开通的片区一行：准时、超时、取消的订单数，和这一场的目标
    live: {
      row: '{district}　准时 {onTime}　超时 {late}　取消 {cancelled}',
      // 目标是这一场要达到的准时率
      goal: '本场目标 准时率 {line}%',
      streak: '还需连续准时送达 {count} 单',
      unlikely: '预计本场难达标，先处理积压订单',
      missed: '本场已无法达标，先处理积压订单',
      finished: '本场已结束，等候小结',
      // 这一场全部准时，最近两天的准时率也到不了星级线，目标改用星级线本身
      goalCappedUp: '本场目标 准时率 {line}%，预计仅靠本场无法升星',
      goalCappedKeep: '本场目标 准时率 {line}%，预计仅靠本场无法保星',
      // 这一场一单也不准时，最近两天的准时率也不低于星级线，不设目标
      enoughUp: '准时率已高于升星线，本场不设目标',
      enoughKeep: '准时率已高于保星线，本场不设目标',
    },
    // 小结里各片区一行的达标，和整张小结的标记
    summary: {
      goal: '目标 {line}%',
      met: '已达标',
      missed: '未达标',
      cleared: '本场全部达标且无取消',
      // 连续几场全部达标且无取消，现在的和最多的。没有设目标的场次不算断，没有全部达标或有取消才断
      streak: '连续全部达标 {now} 场，最多 {best} 场',
    },
    // 小结里与开局策略的对照
    compare: {
      header: '与开局策略对照',
      // 开局策略用的两张卡：调度策略一张，协同策略一张
      cards: '{select}，{zone}',
      row: '准时 {onTime}　取消 {cancelled}　收入 ¥{revenue}',
      // 准时单数的差不为 0 时，写多或少几单
      more: '准时订单较开局策略多 {count} 单',
      less: '准时订单较开局策略少 {count} 单',
      // 差的绝对值小于 ⌈内容表 GOALS_V1.compareUnclearK × √这一场的来单数⌉ 时，改写这两句，代替 more 和 less，数照写
      moreUnclear: '准时订单较开局策略多 {count} 单，差别不明显',
      lessUnclear: '准时订单较开局策略少 {count} 单，差别不明显',
      // 准时单数相同
      same: '准时订单与开局策略相同',
      // 订单不多于运力，两种策略的准时单数相同时写这一句，代替 same
      lowLoad: '本场订单未超出运力，两种策略结果接近',
    },
    // 纪录，写在数的后面
    record: {
      best: '纪录 {value}',
      bestMoney: '纪录 ¥{amount}',
      broken: '新纪录',
    },
    // 日结里今天达标的场数，和累计的对照
    dayEnd: {
      goals: '今日评定 {judged} 场高峰，{cleared} 场全部达标且无取消。',
      gainMore: '累计准时订单较开局策略多 {count} 单。',
      gainLess: '累计准时订单较开局策略少 {count} 单。',
    },
    // 片区纸条的补充，写在升星条件的后面
    note: {
      margin: '保星线 {need}%，当前高 {points} 个百分点',
      marginLow: '保星线 {need}%，当前低 {points} 个百分点',
      marginEven: '保星线 {need}%，当前持平',
      // 从现在起还要连续准时几单，最近两天的准时率才到升星线
      shortfall: '准时率达到升星线还需连续 {count} 单准时',
      // 两段都有时：余量在前，还要连续准时几单在后，中间空一个全角空格
      both: '{marginText}　{needText}',
    },
  },

} as const;

export type StringTable = typeof STR;
/** 命令失败的原因，界面按它取提示文字。 */
export type ReasonKey = keyof StringTable['reasons'];

/** 取一条命令失败的提示：reasonText('notEnoughMoney', { shortfall: 30 })。 */
export function reasonText<K extends ReasonKey>(key: K, ...args: FmtArgs<StringTable['reasons'][K]>): string {
  if (!Object.hasOwn(STR.reasons, key)) throw new RangeError(`strings: no reason ${String(key)}`);
  return formatTemplate(STR.reasons[key], args[0] as Readonly<Record<string, ParamValue>> | undefined);
}

// ---- 策略卡 ----

/** 核心里的规则编号，一张卡一个。 */
export const RULE_IDS = [
  'fifo',
  'deadline',
  'roundtrip',
  'prioOld',
  'prioOffice',
  'prioCampus',
  'income',
  'single',
  'same',
  'any',
  'global',
  'hybrid',
  'strict',
] as const;
export type RuleId = (typeof RULE_IDS)[number];

export type RuleColumnKey = keyof StringTable['board']['columns'];

/**
 * 每一栏有哪几张卡，按调度台上的顺序。这是核心规则注册表里的全部卡，沙盒模式用。
 * 经营模式的调度台只列内容表 rules_v1 里的卡，其中「合单策略」一栏没有「单独配送」。
 */
export const COLUMN_RULES: Readonly<Record<RuleColumnKey, readonly RuleId[]>> = {
  select: ['fifo', 'deadline', 'roundtrip', 'prioOld', 'prioOffice', 'prioCampus', 'income'],
  pool: ['single', 'same', 'any'],
  zone: ['global', 'hybrid', 'strict'],
};

/** 三张「{片区}优先」对应的片区序号。界面上它们合成一张，名称是「{片区}优先」。 */
const PRIO_DISTRICT = { prioOld: 0, prioOffice: 1, prioCampus: 2 } as const satisfies Record<string, DistrictIndex>;
type PrioId = keyof typeof PRIO_DISTRICT;

export interface RuleCardText {
  readonly name: string; // 卡名
  readonly desc: string; // 卡面的一句规则说明
  readonly cost: string; // 点开后显示的代价
}

function isPrio(id: string): id is PrioId {
  return Object.hasOwn(PRIO_DISTRICT, id);
}

/** 一张卡的名称、说明和代价。 */
export function ruleCard(id: RuleId, city?: CityId): RuleCardText {
  if (isPrio(id)) {
    const card = STR.board.cards.prioDistrict;
    return { name: fmt(card.name, { district: districtName(PRIO_DISTRICT[id], city) }), desc: card.desc, cost: card.cost };
  }
  if (!Object.hasOwn(STR.board.cards, id)) throw new RangeError(`strings: no rule card ${String(id)}`);
  return STR.board.cards[id];
}

export function ruleName(id: RuleId): string {
  return ruleCard(id).name;
}

// ---- 店名、菜名与订单备注 ----

/**
 * 菜品的类别，用来给订单备注挑适用的。括号里是中文的叫法。
 * noodle（面）riceNoodle（粉）riceBowl（盖饭）malatang（麻辣烫）dumpling（饺子）
 * friedRice（炒饭）coffee（咖啡）pancake（煎饼）grill（烧烤）sweetSoup（糖水）
 */
/** 楼的类别：home（住宅）office（写字楼）dorm（宿舍）。 */
export type BuildingKind = 'home' | 'office' | 'dorm';

export interface ShopText {
  readonly name: string; // 店名
  readonly dish: string; // 菜名
  readonly kind: DishKind;
  readonly district: DistrictIndex;
}

/**
 * 店名下标为地图店铺编号。南岸街市店铺从 28 号开始。
 * 店名用常见的家庭小店式命名，不用现实中的连锁品牌名。
 */
const SHOP_TEXT: readonly Omit<ShopText, 'kind'>[] = [
  // 老街，14 家
  { name: '老陈面馆', dish: '牛肉面', district: 0 },
  { name: '阿芬米粉', dish: '肉丝米粉', district: 0 },
  { name: '赵记盖浇饭', dish: '鱼香肉丝盖饭', district: 0 },
  { name: '巷口麻辣烫', dish: '麻辣烫', district: 0 },
  { name: '王姨饺子', dish: '韭菜鸡蛋水饺', district: 0 },
  { name: '小周炒饭', dish: '蛋炒饭', district: 0 },
  { name: '后门煎饼', dish: '煎饼加蛋', district: 0 },
  { name: '河边糖水', dish: '绿豆沙', district: 0 },
  { name: '吴叔排骨面', dish: '排骨面', district: 0 },
  { name: '拐角酸辣粉', dish: '酸辣粉', district: 0 },
  { name: '林姐锅贴', dish: '牛肉锅贴', district: 0 },
  { name: '小马盖饭', dish: '红烧肉盖饭', district: 0 },
  { name: '天井茶铺', dish: '冰柠檬茶', district: 0 },
  { name: '东门鸡蛋灌饼', dish: '鸡蛋灌饼', district: 0 },
  // 写字楼区，6 家
  { name: '二楼咖啡', dish: '冰美式', district: 1 },
  { name: '转角咖啡', dish: '冰拿铁', district: 1 },
  { name: '阿乐简餐', dish: '咖喱鸡排饭', district: 1 },
  { name: '老魏小厨', dish: '青椒肉丝盖饭', district: 1 },
  { name: '汪记面食', dish: '番茄鸡蛋面', district: 1 },
  { name: '楼下炒饭', dish: '扬州炒饭', district: 1 },
  // 大学城，8 家
  { name: '大学路烧烤', dish: '烤串十串', district: 2 },
  { name: '校门口手抓饼', dish: '手抓饼加肠', district: 2 },
  { name: '西门冒菜', dish: '牛肉冒菜', district: 2 },
  { name: '后街烤串', dish: '烤鸡翅四串', district: 2 },
  { name: '北门肥肠粉', dish: '肥肠粉', district: 2 },
  { name: '老贺馄饨', dish: '鲜肉小馄饨', district: 2 },
  { name: '小夏冰粉', dish: '红糖冰粉', district: 2 },
  { name: '阿强夜宵', dish: '腊肠炒饭', district: 2 },
  { name: '南岸饼铺', dish: '葱花煎饼', district: 3 },
  { name: '树荫茶摊', dish: '桂花凉茶', district: 3 },
  { name: '桥南烤串', dish: '孜然羊肉串', district: 3 },
  { name: '堤边盖饭', dish: '茄汁鸡丁饭', district: 3 },
  { name: '站前便当', dish: '香菇鸡肉饭', district: 4 },
  { name: '长途茶铺', dish: '冰柠檬茶', district: 4 },
  { name: '东站面档', dish: '青菜肉丝面', district: 4 },
  { name: '站后饭馆', dish: '蛋炒饭', district: 4 },
];

export const SHOPS: readonly ShopText[] = SHOP_TEXT.map((shop, id) => {
  const kind = SHOP_DISH_KINDS_V1[id];
  if (kind === undefined) throw new RangeError(`strings: missing dish kind for shop ${id}`);
  return { ...shop, kind };
});

/**
 * 山城的店名，下标为山城地图的店铺编号：西坡餐街 0 到 16，谷地广场 17 到 28，东坡小区 29 到 34，山顶景区 35 到 39。
 * 片区内按热度从高到低排。口味取小面、抄手、豆花饭、凉糕、火锅、烧烤这类山城常见的吃食，店名同样用家庭小店式的命名，不用现实中的连锁品牌名。
 */
const MOUNTAIN_SHOP_TEXT: readonly Omit<ShopText, 'kind'>[] = [
  // 西坡餐街，17 家
  { name: '坡顶小面', dish: '麻辣小面', district: 0 },
  { name: '梯坎酸辣粉', dish: '酸辣粉', district: 0 },
  { name: '阿兰豆花饭', dish: '豆花饭', district: 0 },
  { name: '转角抄手', dish: '红油抄手', district: 0 },
  { name: '老石冒菜', dish: '肥牛冒菜', district: 0 },
  { name: '半山凉糕', dish: '红糖凉糕', district: 0 },
  { name: '吊脚楼串串', dish: '牛油串串', district: 0 },
  { name: '石阶烧烤', dish: '烤五花肉', district: 0 },
  { name: '陈姨糍粑', dish: '黄豆粉糍粑', district: 0 },
  { name: '巷尾担担面', dish: '担担面', district: 0 },
  { name: '江边鸡杂', dish: '鸡杂饭', district: 0 },
  { name: '青石凉粉', dish: '豌豆凉粉', district: 0 },
  { name: '坡下小火锅', dish: '毛肚小火锅', district: 0 },
  { name: '老井冰粉', dish: '水果冰粉', district: 0 },
  { name: '马师傅炒饭', dish: '酱油炒饭', district: 0 },
  { name: '码头烤鱼', dish: '麻辣烤鱼', district: 0 },
  { name: '杨记豌杂面', dish: '豌杂面', district: 0 },
  // 谷地广场，12 家
  { name: '坝子锅盔', dish: '牛肉锅盔', district: 1 },
  { name: '桥头酸辣粉', dish: '酸辣粉', district: 1 },
  { name: '老周烤串', dish: '烤牛肉串', district: 1 },
  { name: '广场咖啡', dish: '冰美式', district: 1 },
  { name: '钟楼茶铺', dish: '桂花冰茶', district: 1 },
  { name: '井边凉虾', dish: '红糖凉虾', district: 1 },
  { name: '石桥牛杂面', dish: '牛杂小面', district: 1 },
  { name: '孙记炒饭', dish: '回锅肉炒饭', district: 1 },
  { name: '亭子烧白饭', dish: '烧白饭', district: 1 },
  { name: '张姐冰粉', dish: '醪糟冰粉', district: 1 },
  { name: '二楼火锅', dish: '鸳鸯小锅', district: 1 },
  { name: '市口抄手', dish: '清汤抄手', district: 1 },
  // 东坡小区，6 家
  { name: '院口豆花饭', dish: '豆花饭', district: 2 },
  { name: '坡上冒菜', dish: '麻辣冒菜', district: 2 },
  { name: '东院包子', dish: '鲜肉包子', district: 2 },
  { name: '老刘炒饭', dish: '蛋炒饭', district: 2 },
  { name: '梯口小面', dish: '杂酱小面', district: 2 },
  { name: '家属院烧烤', dish: '烤鸡翅', district: 2 },
  // 山顶景区，5 家
  { name: '观景台咖啡', dish: '冰拿铁', district: 3 },
  { name: '云顶茶舍', dish: '山楂冰茶', district: 3 },
  { name: '山门小面', dish: '小面加蛋', district: 3 },
  { name: '索道烧烤', dish: '烤香肠', district: 3 },
  { name: '山顶小锅', dish: '菌汤小火锅', district: 3 },
];

export const MOUNTAIN_SHOPS: readonly ShopText[] = MOUNTAIN_SHOP_TEXT.map((shop, id) => {
  const kind = MOUNTAIN_SHOP_DISH_KINDS[id];
  if (kind === undefined) throw new RangeError(`strings: missing dish kind for mountain shop ${id}`);
  return { ...shop, kind };
});

// 滨海与原城前三个片区沿用相同的菜品类别和店铺编号。
const HARBOR_MENU = [
  ['港边面馆', '黄鱼面'], ['秀姨米粉', '虾干米粉'], ['码头盖饭', '照烧鱼排饭'], ['海风麻辣烫', '鱼丸麻辣烫'],
  ['阿秋水饺', '鲅鱼水饺'], ['船厂炒饭', '海苔炒饭'], ['堤口煎饼', '鸡蛋煎饼'], ['榕树糖水', '椰奶西米露'],
  ['石阶汤面', '虾仁汤面'], ['轮渡米粉', '鱼片米粉'], ['小满饺子', '三鲜饺子'], ['仓前小灶', '葱油鸡饭'],
  ['老钟糖水', '绿豆沙'], ['潮生煎饼', '葱花煎饼'],
  ['渔市咖啡', '冰美式'], ['西堤咖啡', '椰香拿铁'], ['阿平鱼饭', '豆豉鱼饭'], ['小船便当', '烤鱼便当'],
  ['西岛面馆', '蛤蜊汤面'], ['渔灯炒饭', '虾仁炒饭'],
  ['东湾烧烤', '烤鱿鱼'], ['沙滩煎饼', '紫菜煎饼'], ['小屿麻辣烫', '海带麻辣烫'], ['灯塔烧烤', '烤扇贝'],
  ['海湾米粉', '海鲜米粉'], ['白帆水饺', '虾仁水饺'], ['椰林糖水', '椰子冻'], ['东岛炒饭', '蟹肉炒饭'],
] as const;

export const HARBOR_SHOPS: readonly ShopText[] = HARBOR_MENU.map(([name, dish], id) => ({
  name, dish, kind: SHOPS[id]!.kind, district: SHOPS[id]!.district,
}));

export function shopsOf(city?: CityId): readonly ShopText[] {
  if (city === 'harbor') return HARBOR_SHOPS;
  return city === 'mountain' ? MOUNTAIN_SHOPS : SHOPS;
}

export interface OrderNote {
  readonly id: string;
  readonly text: string; // 顾客写在订单上的短句，每条不超过十五个字
  readonly dishes?: readonly DishKind[]; // 只出现在这些菜品的订单上，不写就是不限菜品
  readonly building?: BuildingKind; // 只出现在送往这类楼的订单上，不写就是不限
}

/**
 * 订单备注，显示在订单悬停信息里，出现概率约三成（概率在内容表里）。
 * 每条带适用条件，抽取时先按订单的菜品和送达的楼筛选，再从适用的里面抽。
 */
export const ORDER_NOTES: readonly OrderNote[] = [
  { id: 'noCilantro', text: '不要香菜', dishes: ['noodle', 'riceNoodle', 'malatang'] },
  { id: 'lessIceSugar', text: '少冰，三分糖', dishes: ['coffee', 'sweetSoup'] },
  { id: 'soupSeparate', text: '汤和面分开装', dishes: ['noodle', 'riceNoodle'] },
  { id: 'extraSpicy', text: '多放辣，谢谢', dishes: ['noodle', 'riceNoodle', 'riceBowl', 'malatang', 'grill'] },
  { id: 'noScallion', text: '不要葱，一点都不要', dishes: ['noodle', 'riceNoodle', 'friedRice', 'pancake'] },
  { id: 'moreRice', text: '米饭多一点', dishes: ['riceBowl'] },
  { id: 'wideNoodles', text: '粉要宽的', dishes: ['riceNoodle'] },
  { id: 'chiliSeparate', text: '辣椒单放', dishes: ['noodle', 'riceNoodle', 'dumpling', 'pancake'] },
  { id: 'extraEgg', text: '加个蛋，煎老一点', dishes: ['friedRice', 'riceBowl', 'noodle'] },
  { id: 'notSpicy', text: '别放辣，上次放了', dishes: ['noodle', 'riceNoodle', 'riceBowl', 'malatang'] },
  { id: 'moreVinegar', text: '多给点醋', dishes: ['dumpling', 'noodle'] },
  { id: 'twoChopsticks', text: '筷子要两双' },
  { id: 'roofCabinet', text: '放楼顶柜子就行，我自己上去拿' },
  { id: 'noNotice', text: '到了不用通知，我看得见' },
  { id: 'balconyBasket', text: '阳台有个筐，放筐里', building: 'home' },
  { id: 'childSleeping', text: '别从卧室那边飞，孩子在睡', building: 'home' },
  { id: 'dogChases', text: '我家狗会追飞机，放高一点', building: 'home' },
  { id: 'pantryWindow', text: '开会呢，放 12 楼茶水间窗台', building: 'office' },
  { id: 'redTowel', text: '宿舍六楼，窗外挂着红毛巾的那间', building: 'dorm' },
  { id: 'classAfternoon', text: '下午有课，麻烦快一点', building: 'dorm' },
];

/** 适用于这份菜品、送往这类楼的备注。 */
export function notesFor(kind: DishKind, building: BuildingKind): readonly OrderNote[] {
  return ORDER_NOTES.filter(
    (note) => (note.dishes === undefined || note.dishes.includes(kind)) && (note.building === undefined || note.building === building),
  );
}
