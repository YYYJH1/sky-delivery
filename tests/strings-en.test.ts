// 英文词表：写了的条目逐条核对 strings.en.ts 开头列的几条规则，核对的办法另用故意写错的例子证明能查出问题。
import { describe, expect, it } from 'vitest';
import { EN } from '../src/content/strings.en.ts';
import { ZH } from '../src/content/strings.zh.ts';

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)(?::[^{}|]*\|[^{}|]*)?\}/g;
/** 全角标点和全角字母数字，全角空格单独按个数核对。 */
const FULL_WIDTH = /[\u3001-\u303f\uff00-\uffef]/u;
/** 弯引号、长横、箭头。 */
const BANNED = /[\u2018-\u201f\u2012-\u2015\u2190-\u21ff\u27f0-\u27ff\u2900-\u297f]/u;

/** 带点的缩写后面跟着空格。日结和提示把「句点加空格」当成一句的结尾，会在这里另起一行。 */
const DOTTED = /\b(?:vs|avg|approx|min|max|sec|etc|e\.g|i\.e)\. /iu;

/** 占位符以外的文字里写着的数，例如 1.2、9:30、1,000。 */
const NUMBER = /\d+(?:[.,:]\d+)*/g;

const paramNames = (text: string): string => [...new Set([...text.matchAll(PLACEHOLDER)].map((match) => match[1]!))].sort().join(' ');
const wideSpaces = (text: string): number => text.split('\u3000').length - 1;
const numbers = (text: string): string[] => text.replace(PLACEHOLDER, ' ').match(NUMBER) ?? [];

/** 英文词表 en 里违反规则的地方，带路径。zh 是同一位置的中文。 */
function problemsIn(en: unknown, zh: unknown, path: string): string[] {
  if (typeof en === 'string') {
    if (typeof zh !== 'string') return [`${path}: 中文词表里没有这一条文字`];
    const found: string[] = [];
    if (paramNames(en) !== paramNames(zh)) found.push(`${path}: 参数名和中文不同`);
    if (/[{}]/.test(en.replace(PLACEHOLDER, ''))) found.push(`${path}: 花括号写错了`);
    if (wideSpaces(en) !== wideSpaces(zh)) found.push(`${path}: 全角空格的个数和中文不同`);
    if (/\p{Script=Han}/u.test(en)) found.push(`${path}: 有汉字`);
    if (FULL_WIDTH.test(en)) found.push(`${path}: 有全角标点`);
    if (BANNED.test(en)) found.push(`${path}: 有弯引号、长横或箭头`);
    if (DOTTED.test(en)) found.push(`${path}: 缩写带了点`);
    // 中文里两个参数可以直接相连，英文里会连成一个词
    if (/\}\{/.test(en)) found.push(`${path}: 两个参数直接相连`);
    // 中文用汉字写的数（两架、第一波）英文可以写成数字，反过来不行
    for (const number of numbers(zh)) if (!numbers(en).includes(number)) found.push(`${path}: 少了数字 ${number}`);
    return found;
  }
  if (en === undefined) return [];
  if (en === null || typeof en !== 'object') return [`${path}: 只能写文字`];
  if (zh === null || typeof zh !== 'object') return [`${path}: 中文词表里这里不是一组条目`];
  return Object.entries(en).flatMap(([key, value]) => Object.hasOwn(zh, key)
    ? problemsIn(value, (zh as Readonly<Record<string, unknown>>)[key], `${path}.${key}`)
    : [`${path}.${key}: 中文词表里没有这个键`]);
}

interface Entry { readonly path: string; readonly zh: string; readonly en: string | null }

/** 中文词表的每一条文字和它的译文，没有译文时 en 是 null。 */
function entriesOf(zh: unknown, en: unknown, path = ''): Entry[] {
  if (typeof zh === 'string') return [{ path, zh, en: typeof en === 'string' ? en : null }];
  if (zh === null || typeof zh !== 'object') return [];
  return Object.entries(zh).flatMap(([key, value]) => entriesOf(value, (en as Readonly<Record<string, unknown>> | undefined)?.[key], path === '' ? key : `${path}.${key}`));
}

/** 价签上的名称后面跟着价格，正文提到它时不写价格。 */
const withoutPrice = (text: string): string => text.replace(/[ \u3000]?¥\{price\}$/u, '');

/** 中文用「」提到一个按钮或页面时，英文要写那个按钮或页面自己的英文名称。返回对不上的条目。大小写不算。 */
function namesNotKept(entries: readonly Entry[]): string[] {
  const translated = entries.flatMap(({ path, zh, en }) => (en === null ? [] : [{ path, zh, en }]));
  return translated.flatMap(({ path, zh, en }) => [...zh.matchAll(/「([^「」{}]+)」/gu)].flatMap(([, name]) => {
    const names = translated.filter((entry) => withoutPrice(entry.zh) === name).map((entry) => withoutPrice(entry.en).toLowerCase());
    return names.some((wanted) => en.toLowerCase().includes(wanted)) ? [] : [`${path}: 「${name}」`];
  }));
}

describe('英文词表守的规则', () => {
  it('现有的条目都合格', () => {
    expect(problemsIn(EN, ZH, 'EN')).toEqual([]);
  });

  it('正文提到的按钮和页面，写的是它们自己的英文名称', () => {
    expect(namesNotKept(entriesOf(ZH, EN))).toEqual([]);
    const zh = { save: '另存当前', price: '新建站点 ¥{price}', help: '点「另存当前」，再点「新建站点」。' };
    expect(namesNotKept(entriesOf(zh, { save: 'Save here', price: 'New station ¥{price}', help: 'Click save here, then New station.' }))).toEqual([]);
    expect(namesNotKept(entriesOf(zh, { save: 'Save here', price: 'New station ¥{price}', help: 'Click Save as, then New station.' }))).toEqual(['help: 「另存当前」']);
    expect(namesNotKept(entriesOf(zh, { price: 'New station ¥{price}', help: 'Click Save here, then New station.' }))).toEqual(['help: 「另存当前」']);
  });

  it('店名不超过 20 个字符', () => {
    const names = (EN.SHOPS ?? []).map((shop) => shop?.name ?? '');
    expect(names).toHaveLength(ZH.SHOPS.length);
    expect(names.filter((name) => name.length > 20)).toEqual([]);
  });

  const zh = { hud: { ticket: '资金\u3000¥{balance}', orders: '共 {count} 单' }, list: ['甲', '乙'], district: 2 };
  const check = (en: unknown): string[] => problemsIn(en, zh, 'EN');

  it('写对的条目查不出问题，单复数算用到了参数', () => {
    expect(check({ hud: { ticket: 'Cash\u3000¥{balance}', orders: '{count} {count:order|orders}' }, list: ['A', undefined] })).toEqual([]);
    expect(check({ hud: { orders: '{count:One order|Several orders}' } })).toEqual([]);
    expect(check({})).toEqual([]);
  });

  it('参数名不同、花括号写错', () => {
    expect(check({ hud: { orders: '{total} orders' } })).toEqual(['EN.hud.orders: 参数名和中文不同']);
    expect(check({ hud: { orders: 'orders' } })).toEqual(['EN.hud.orders: 参数名和中文不同']);
    expect(check({ hud: { orders: '{count} {count:order}' } })).toEqual(['EN.hud.orders: 花括号写错了']);
  });

  it('全角空格的个数不同', () => {
    expect(check({ hud: { ticket: 'Cash ¥{balance}' } })).toEqual(['EN.hud.ticket: 全角空格的个数和中文不同']);
  });

  it('汉字、全角标点、弯引号、长横、箭头', () => {
    expect(check({ list: ['单'] })).toEqual(['EN.list.0: 有汉字']);
    expect(check({ list: ['A，B'] })).toEqual(['EN.list.0: 有全角标点']);
    for (const text of ['\u201cA\u201d', 'it\u2019s', 'A \u2014 B', 'A \u2013 B', 'A \u2192 B']) {
      expect(check({ list: [text] }), text).toEqual(['EN.list.0: 有弯引号、长横或箭头']);
    }
  });

  it('带点的缩写', () => {
    expect(check({ list: ['3 s, vs. 8 s without it.'] })).toEqual(['EN.list.0: 缩写带了点']);
    expect(check({ list: ['3 s, vs 8 s without it. Up to the max.'] })).toEqual([]);
  });

  it('两个参数直接相连、少了写死的数字', () => {
    const rush = { peak: '{peak}{column}改为{card}', gap: '起降间隔从 1.2 秒缩短至 0.8 秒', batch: '第一批' };
    expect(problemsIn({ peak: '{peak} {column}: {card}', gap: 'From 1.2 to 0.8 seconds', batch: 'Batch 1' }, rush, 'EN')).toEqual([]);
    expect(problemsIn({ peak: '{peak}{column}: {card}', gap: 'Down to 0.8 seconds' }, rush, 'EN')).toEqual(['EN.peak: 两个参数直接相连', 'EN.gap: 少了数字 1.2']);
    // 参数里的数字不算写死的数字
    expect(problemsIn({ a: '{n1} orders' }, { a: '{n1} 单' }, 'EN')).toEqual([]);
  });

  it('中文词表里没有的键、类型对不上、不是文字', () => {
    expect(check({ hud: { extra: 'Extra' } })).toEqual(['EN.hud.extra: 中文词表里没有这个键']);
    expect(check({ list: ['A', 'B', 'C'] })).toEqual(['EN.list.2: 中文词表里没有这个键']);
    expect(check({ hud: 'Cash' })).toEqual(['EN.hud: 中文词表里没有这一条文字']);
    expect(check({ district: 1 })).toEqual(['EN.district: 只能写文字']);
  });
});
