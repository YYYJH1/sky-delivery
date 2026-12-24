// 取用文字的入口：当前语言的词表，和按编号、按名字取文字的函数。别处要给玩家看的文字都从这里引入。
// 词表本身是两份数据，中文在 strings.zh.ts，英文在 strings.en.ts。语言在页面载入时定一次（language.ts），
// 所以可以在文件载入时直接取用 STR，换语言后页面重新载入。
//
// 占位符写成 {name}，用 fmt() 填入。参数缺失、多余或不是有限数时 fmt() 抛错，类型检查也会指出。
// 英文另有单数和复数的写法，见 strings.en.ts。
//
// 用法：
//   fmt(STR.hud.ticket, { balance: 120, earned: 35 })    文字写成 STR 里的字面量，类型检查核对参数名
//   reasonText('notEnoughMoney', { shortfall: 30 })      命令失败的提示，按核心返回的原因取
//   ruleCard('prioOffice')                               规则编号对应的名称、说明、代价，名称里带片区
//   districtName(1)  peakName('noon')  stationNumeral(2) 片区、高峰、站号的写法
//   SHOPS[0]  notesFor(kind, building)                   店名与菜名，订单备注

import { MOUNTAIN_SHOP_DISH_KINDS } from './mountain_rules_v1.ts';
import { SHOP_DISH_KINDS_V1 } from './shop_kinds_v1.ts';
import type { DishKind } from './shop_kinds_v1.ts';
import type { CityId } from './cities_v1.ts';
import { DEMO } from './edition.ts';
import { LANGUAGE } from './language.ts';
import type { Language } from './language.ts';
import { EN } from './strings.en.ts';
import { ZH } from './strings.zh.ts';
import type { DistrictIndex } from './strings.zh.ts';

export type { DishKind } from './shop_kinds_v1.ts';
export type { DistrictIndex } from './strings.zh.ts';

// ---- 当前语言的词表 ----

/**
 * 把一份可以省略任意条目的词表盖在完整的词表上：patch 里写了的文字用 patch 的，没写的用 base 的。
 * 键和下标的次序跟 base，base 本身不改。
 */
export function overlay<T>(base: T, patch: unknown): T {
  if (patch === undefined) return base;
  if (typeof base === 'string') return (typeof patch === 'string' ? patch : base) as T;
  if (base === null || typeof base !== 'object') return base;
  const given = patch as Readonly<Record<string, unknown>>;
  if (Array.isArray(base)) return base.map((item, index) => overlay(item, given[index])) as T;
  return Object.fromEntries(Object.entries(base).map(([key, value]) => [key, overlay(value, given[key])])) as T;
}

/** 当前语言的词表。中文直接用 ZH 本身。 */
const LOCAL: typeof ZH = LANGUAGE === 'zh' ? ZH : overlay(ZH, EN);

/** 试玩版再盖上它自己的几条说法。 */
const TABLE: typeof ZH = DEMO ? overlay(LOCAL, { STR: LOCAL.DEMO_TEXT }) : LOCAL;

export const STR = TABLE.STR;

/** 每种语言按钮上写的名称，用它自己的语言写。 */
export const LANGUAGE_NAMES: Readonly<Record<Language, string>> = {
  zh: ZH.STR.shell.settings.languageName,
  en: overlay(ZH.STR.shell.settings, EN.STR?.shell?.settings).languageName,
};

// ---- 占位符的类型和填入函数 ----

/** 花括号里的内容去掉单数和复数的两个词，只留参数名：'count:order|orders' 得到 'count'。 */
type ParamName<P extends string> = P extends `${infer Name}:${string}|${string}` ? Name : P;

/** 从模板里取出花括号里的参数名：'资金 ¥{balance}' 得到 'balance'。 */
export type ParamNames<S extends string> = S extends `${string}{${infer P}}${infer Rest}` ? ParamName<P> | ParamNames<Rest> : never;

export type ParamValue = string | number;

/** 模板需要的参数：每个占位符一项，多一项或少一项都是类型错误。 */
export type FmtParams<S extends string> = { readonly [K in ParamNames<S>]: ParamValue };

/** 没有占位符的模板不带参数，有占位符的模板带一个参数对象。 */
export type FmtArgs<S extends string> = [ParamNames<S>] extends [never] ? [] : [params: FmtParams<S>];

/** {name}，或者带单数和复数两个词的 {name:one|other}。 */
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)(?::([^{}|]*)\|([^{}|]*))?\}/g;

function formatTemplate(template: string, params: Readonly<Record<string, ParamValue>> | undefined): string {
  const given = params ?? {};
  const used = new Set<string>();
  const text = template.replace(PLACEHOLDER, (_match, name: string, one: string | undefined, other: string | undefined) => {
    const value = Object.hasOwn(given, name) ? given[name] : undefined;
    if (value === undefined) throw new Error(`strings: missing param "${name}" for template "${template}"`);
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error(`strings: param "${name}" is not a finite number for template "${template}"`);
    }
    used.add(name);
    // 单数和复数的写法只写两个词里的一个，不写数
    if (one !== undefined) return String(value) === '1' ? one : other!;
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
 * {count:order|orders} 在 count 等于 1 时写前一个词，否则写后一个。
 * 参数缺失、多余或不是有限数时抛错。模板用 STR 里的字面量，类型检查会核对参数名。
 */
export function fmt<S extends string>(template: S, ...args: FmtArgs<S>): string {
  return formatTemplate(template, args[0] as Readonly<Record<string, ParamValue>> | undefined);
}

// ---- 名称：片区、高峰、站 ----

/** 各片区的名称，下标是核心里的片区序号。 */
export const DISTRICTS = TABLE.DISTRICTS;
/** 各城市的片区名，下标同各自地图里的片区序号。 */
export const HARBOR_DISTRICTS = TABLE.HARBOR_DISTRICTS;
export const MOUNTAIN_DISTRICTS = TABLE.MOUNTAIN_DISTRICTS;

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
export const PEAKS = TABLE.PEAKS;
export type PeakKey = keyof typeof PEAKS;

export function peakName(peak: PeakKey): string {
  if (!Object.hasOwn(PEAKS, peak)) throw new RangeError(`strings: no peak ${String(peak)}`);
  return PEAKS[peak];
}

/** 站号的写法：1 在中文里得到「一」，11 以上和英文里用数字。用在 {station}号站 里。 */
export function stationNumeral(n: number): string {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`strings: bad station number ${String(n)}`);
  return (LANGUAGE === 'zh' ? TABLE.NUMERALS[n] : undefined) ?? String(n);
}

/** 星级的写法，与站号相同：3 得到「三」。用在「升{star}星」里。 */
export function starNumeral(n: number): string {
  return stationNumeral(n);
}

/** 新店位置里的方位词。核心给出方位的编号，见 placeDirection。 */
export const PLACE_WORDS = TABLE.PLACE_WORDS;
export type PlaceWord = keyof typeof PLACE_WORDS;

/** 新店的位置：片区加方位，例如「老街北边」。用在日结的新店一行里。 */
export function placeName(district: DistrictIndex, direction: PlaceWord, city?: CityId): string {
  if (!Object.hasOwn(PLACE_WORDS, direction)) throw new RangeError(`strings: no direction ${String(direction)}`);
  return fmt(STR.common.placeName, { district: districtName(district, city), direction: PLACE_WORDS[direction] });
}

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

export const SHOPS: readonly ShopText[] = TABLE.SHOPS.map((shop, id) => {
  const kind = SHOP_DISH_KINDS_V1[id];
  if (kind === undefined) throw new RangeError(`strings: missing dish kind for shop ${id}`);
  return { ...shop, kind };
});

export const MOUNTAIN_SHOPS: readonly ShopText[] = TABLE.MOUNTAIN_SHOPS.map((shop, id) => {
  const kind = MOUNTAIN_SHOP_DISH_KINDS[id];
  if (kind === undefined) throw new RangeError(`strings: missing dish kind for mountain shop ${id}`);
  return { ...shop, kind };
});

export const HARBOR_SHOPS: readonly ShopText[] = TABLE.HARBOR_SHOPS.map(([name, dish], id) => ({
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

/** 每条备注的适用条件，按抽取时的次序。备注的文字在词表里，按 id 取。 */
const NOTE_RULES: readonly (Omit<OrderNote, 'id' | 'text'> & { readonly id: keyof typeof ZH.ORDER_NOTES })[] = [
  { id: 'noCilantro', dishes: ['noodle', 'riceNoodle', 'malatang'] },
  { id: 'lessIceSugar', dishes: ['coffee', 'sweetSoup'] },
  { id: 'soupSeparate', dishes: ['noodle', 'riceNoodle'] },
  { id: 'extraSpicy', dishes: ['noodle', 'riceNoodle', 'riceBowl', 'malatang', 'grill'] },
  { id: 'noScallion', dishes: ['noodle', 'riceNoodle', 'friedRice', 'pancake'] },
  { id: 'moreRice', dishes: ['riceBowl'] },
  { id: 'wideNoodles', dishes: ['riceNoodle'] },
  { id: 'chiliSeparate', dishes: ['noodle', 'riceNoodle', 'dumpling', 'pancake'] },
  { id: 'extraEgg', dishes: ['friedRice', 'riceBowl', 'noodle'] },
  { id: 'notSpicy', dishes: ['noodle', 'riceNoodle', 'riceBowl', 'malatang'] },
  { id: 'moreVinegar', dishes: ['dumpling', 'noodle'] },
  { id: 'twoChopsticks' },
  { id: 'roofCabinet' },
  { id: 'noNotice' },
  { id: 'balconyBasket', building: 'home' },
  { id: 'childSleeping', building: 'home' },
  { id: 'dogChases', building: 'home' },
  { id: 'pantryWindow', building: 'office' },
  { id: 'redTowel', building: 'dorm' },
  { id: 'classAfternoon', building: 'dorm' },
];

/**
 * 订单备注，显示在订单悬停信息里，出现概率约三成（概率在内容表里）。
 * 每条带适用条件，抽取时先按订单的菜品和送达的楼筛选，再从适用的里面抽。
 */
export const ORDER_NOTES: readonly OrderNote[] = NOTE_RULES.map(({ id, ...limits }) => ({ id, text: TABLE.ORDER_NOTES[id], ...limits }));

/** 适用于这份菜品、送往这类楼的备注。 */
export function notesFor(kind: DishKind, building: BuildingKind): readonly OrderNote[] {
  return ORDER_NOTES.filter(
    (note) => (note.dishes === undefined || note.dishes.includes(kind)) && (note.building === undefined || note.building === building),
  );
}
