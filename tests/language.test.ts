// 界面语言：定语言的规则，记下选择，英文盖在中文上，单数和复数，按句分行。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LANGUAGE, LANGUAGE_KEY, PAGE_LANG, chooseLanguage, storeLanguage } from '../src/content/language.ts';
import type { Language } from '../src/content/language.ts';
import { sentenceLines, tagNameLength } from '../src/content/sentences.ts';
import { EN } from '../src/content/strings.en.ts';
import { LANGUAGE_NAMES, STR, fmt, overlay } from '../src/content/strings.ts';
import { ZH } from '../src/content/strings.zh.ts';

const BOTH: readonly Language[] = ['zh', 'en'];
const loose = fmt as unknown as (template: string, params?: Record<string, string | number>) => string;

afterEach(() => vi.unstubAllGlobals());

describe('定语言', () => {
  it('没有页面的环境一律是中文，词表就是中文词表本身', () => {
    expect(LANGUAGE).toBe('zh');
    expect(PAGE_LANG).toBe('zh-CN');
    expect(STR).toBe(ZH.STR);
  });

  it('只提供一种语言时就用它', () => {
    expect(chooseLanguage(['zh'], 'en', ['en-US'])).toBe('zh');
    expect(chooseLanguage(['en'], 'zh', ['zh-CN'])).toBe('en');
  });

  it('存着的选择在提供的语言里就用它', () => {
    expect(chooseLanguage(BOTH, 'en', ['zh-CN'])).toBe('en');
    expect(chooseLanguage(BOTH, 'zh', ['en-US'])).toBe('zh');
  });

  it('没有选过、存的认不出来时，按浏览器的语言列表取第一个有提供的', () => {
    expect(chooseLanguage(BOTH, null, ['fr-FR', 'en-GB', 'zh-CN'])).toBe('en');
    expect(chooseLanguage(BOTH, 'fr', ['zh-Hant-TW', 'en-US'])).toBe('zh');
  });

  it('语言列表里没有能用的时用英文', () => {
    expect(chooseLanguage(BOTH, null, ['fr-FR', 'ja'])).toBe('en');
    expect(chooseLanguage(BOTH, null, [])).toBe('en');
  });

  it('记下选择写进 localStorage，写不进去时返回 false', () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', { setItem: (key: string, value: string) => void stored.set(key, value) });
    expect(storeLanguage('en')).toBe(true);
    expect([...stored]).toEqual([[LANGUAGE_KEY, 'en']]);
    vi.stubGlobal('localStorage', { setItem: () => { throw new Error('quota'); } });
    expect(storeLanguage('zh')).toBe(false);
    vi.stubGlobal('localStorage', undefined);
    expect(storeLanguage('zh')).toBe(false);
  });

  it('语言按钮上写各自的名称', () => {
    expect(LANGUAGE_NAMES).toEqual({ zh: '中文', en: 'English' });
  });
});

describe('英文盖在中文上', () => {
  it('只换写了的条目，其余用原来的，键的次序不变，原来的那份不改', () => {
    const base = { a: '甲', b: { c: '乙', d: '丙' }, list: ['一', '二'], district: 3 };
    const result = overlay(base, { b: { d: 'D' }, list: [undefined, 'two'], a: 'A' });
    expect(result).toEqual({ a: 'A', b: { c: '乙', d: 'D' }, list: ['一', 'two'], district: 3 });
    expect(Object.keys(result)).toEqual(['a', 'b', 'list', 'district']);
    expect(base).toEqual({ a: '甲', b: { c: '乙', d: '丙' }, list: ['一', '二'], district: 3 });
  });

  it('整张词表：写了的换成英文，没写的还是中文', () => {
    const merged = overlay(ZH, { STR: { shell: { title: { name: 'Rooftop Takeout' } } } });
    expect(merged.STR.shell.title).toEqual({ ...ZH.STR.shell.title, name: 'Rooftop Takeout' });
    expect(merged.STR.hud).toEqual(ZH.STR.hud);
    expect(merged.SHOPS).toEqual(ZH.SHOPS);
    expect(Object.keys(merged)).toEqual(Object.keys(ZH));
  });

  it('真的英文词表盖上去，店铺的片区、菜品的次序不变', () => {
    const merged = overlay(ZH, EN);
    expect(merged.STR.shell.title.name).toBe('Rooftop Takeout');
    expect(merged.SHOPS.map((shop) => shop.district)).toEqual(ZH.SHOPS.map((shop) => shop.district));
    expect(Object.keys(merged)).toEqual(Object.keys(ZH));
  });
});

describe('fmt 的单数和复数', () => {
  it('参数等于 1 写前一个词，否则写后一个，只写词', () => {
    expect(loose('{count} {count:order|orders}', { count: 1 })).toBe('1 order');
    expect(loose('{count} {count:order|orders}', { count: 0 })).toBe('0 orders');
    expect(loose('{count} {count:order|orders}', { count: 2 })).toBe('2 orders');
    expect(loose('{count:order|orders}', { count: '1' })).toBe('order');
    expect(loose('{count:order|orders}', { count: 1.5 })).toBe('orders');
  });

  it('类型检查从这种写法里认出参数名', () => {
    expect(fmt('{n:day|days} {n}', { n: 3 })).toBe('days 3');
    expect(() => {
      // @ts-expect-error 缺 n
      fmt('{n:day|days}');
    }).toThrow();
  });

  it('花括号写错时照旧抛错', () => {
    for (const bad of ['{count:order}', '{count:a|b|c}', '{:a|b}', '{count|orders}', '{count:order|orders']) {
      expect(() => loose(bad, { count: 1 }), bad).toThrow();
    }
  });
});

/** 中文词表里的全部文字。 */
const texts: string[] = [];
const walk = (value: unknown): void => {
  if (typeof value === 'string') texts.push(value);
  else if (value !== null && typeof value === 'object') Object.values(value).forEach(walk);
};
walk(ZH);

describe('按句分行', () => {
  it('全部中文文字拆出来的和在每个句号后面拆一样', () => {
    expect(texts.length).toBeGreaterThan(1500);
    for (const text of texts) {
      expect(sentenceLines(text, 'zh'), text).toEqual(text.split(/(?<=\u3002)/u).filter((part) => part !== ''));
    }
  });

  it('英文在句末标点和空格之间拆，行首没有空格，小数点不拆', () => {
    expect(sentenceLines('Gate 2. Wait 0.5 s, was 1.4 s!  Done? Yes', 'en')).toEqual(['Gate 2.', 'Wait 0.5 s, was 1.4 s!', 'Done?', 'Yes']);
    expect(sentenceLines('One sentence. ', 'en')).toEqual(['One sentence.']);
    expect(sentenceLines('', 'en')).toEqual([]);
  });
});

describe('价签上的名称', () => {
  const name = (text: string, language: Language) => text.slice(0, tagNameLength(text, language));

  it('中文到第一个空格为止，没有空格时是整段', () => {
    expect(name(fmt(STR.hud.price.buildStation, { price: 1444 }), 'zh')).toBe(STR.hud.price.buildStation.split(' ')[0]);
    expect(name(STR.hud.price.upgrades, 'zh')).toBe(STR.hud.price.upgrades);
    for (const text of texts) expect(name(text, 'zh'), text).toBe(text.split(' ')[0]);
  });

  it('英文到价格前面为止，名称里可以有空格和级数，没有价格时是整段', () => {
    expect(name('New station ¥1444', 'en')).toBe('New station');
    expect(name('Gate level 2 ¥120', 'en')).toBe('Gate level 2');
    expect(name('Refit list', 'en')).toBe('Refit list');
  });
});
