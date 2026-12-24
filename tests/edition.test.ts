// 完整版和试玩版的开关：没有设过时是完整版，设成试玩版后存储里的名字全部另用一套，和完整版没有一个相同。
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** 重新载入一遍，读出开关和各处存储用的名字。 */
async function names(demo?: boolean): Promise<{ demo: boolean; list: string[] }> {
  vi.resetModules();
  if (demo !== undefined) vi.stubGlobal('__SKY_DEMO__', demo);
  const { DEMO } = await import('../src/content/edition.ts');
  const { LANGUAGE_KEY } = await import('../src/content/language.ts');
  const { SETTINGS_KEY } = await import('../src/audio/settings.ts');
  const { DEFAULT_DB_NAME, DEFAULT_NAMESPACE, MIGRATED_KEY } = await import('../src/save/index.ts');
  const { DEBUG_NAMESPACE } = await import('../src/ui/debug-params.ts');
  const { RUN_LOCK_NAME } = await import('../src/ui/lock.ts');
  const { TITLE_SKIP_KEY } = await import('../src/ui/page-leave.ts');
  return { demo: DEMO, list: [DEFAULT_DB_NAME, DEFAULT_NAMESPACE, MIGRATED_KEY, DEBUG_NAMESPACE, RUN_LOCK_NAME, TITLE_SKIP_KEY, SETTINGS_KEY, LANGUAGE_KEY] };
}

/** 完整版已经写在玩家浏览器里的名字，改了就读不到原来的存档和偏好。 */
const FULL = [
  'sky-delivery', 'sky-delivery.', 'sky-delivery.meta.migrated', 'sky-delivery.debug.', 'sky-delivery.run', 'sky-delivery.skip-title',
  'sky-delivery-audio', 'sky-delivery-language',
];

/** 把一份嵌套的词表摊平成「路径 → 文字」。 */
function flat(value: unknown, path = ''): Map<string, string> {
  if (typeof value === 'string') return new Map([[path, value]]);
  return new Map(Object.entries(value as object).flatMap(([key, item]) => [...flat(item, `${path}.${key}`)]));
}

const holders = (text: string): string[] => (text.match(/\{\w+\}/g) ?? []).sort();

describe('试玩版换掉的说法', () => {
  it('每一条都盖在 STR 里已有的一条上，写法不同，参数相同', async () => {
    const { ZH } = await import('../src/content/strings.zh.ts');
    const full = flat(ZH.STR);
    for (const [path, text] of flat(ZH.DEMO_TEXT)) {
      expect(full.get(path), path).toBeDefined();
      expect(text, path).not.toBe(full.get(path));
      expect(holders(text), path).toEqual(holders(full.get(path)!));
    }
  });

  it('完整版的词表就是原来那份，试玩版只差这几条', async () => {
    const { ZH } = await import('../src/content/strings.zh.ts');
    const { STR } = await import('../src/content/strings.ts');
    expect(STR).toBe(ZH.STR);
    vi.resetModules();
    vi.stubGlobal('__SKY_DEMO__', true);
    const { STR: demo } = await import('../src/content/strings.ts');
    expect(flat(demo)).toEqual(new Map([...flat(ZH.STR), ...flat(ZH.DEMO_TEXT)]));
  });
});

describe('完整版和试玩版', () => {
  it('没有设过，或者设成 false 时是完整版，存储里的名字不变', async () => {
    expect(await names()).toEqual({ demo: false, list: FULL });
    expect(await names(false)).toEqual({ demo: false, list: FULL });
  });

  it('试玩版的名字各不相同，也不以完整版的存档前缀开头', async () => {
    const { demo, list } = await names(true);
    expect(demo).toBe(true);
    expect(new Set([...list, ...FULL]).size).toBe(list.length + FULL.length);
    // 完整版第一次用 IndexedDB 时按前缀搬 localStorage 里的存档，不能把试玩版的也搬过去
    for (const name of list) expect(name.startsWith('sky-delivery.')).toBe(false);
  });
});
