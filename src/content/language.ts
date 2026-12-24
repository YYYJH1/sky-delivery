// 界面语言。整个页面只在载入时定一次，换语言后重新载入页面，所以别处照旧可以在文件载入时取用词表。
import { DEMO, STORAGE_NAME } from './edition.ts';

export type Language = 'zh' | 'en';

/** 玩家可以选的语言。英文只有试玩版里会出现的文字，所以完整版只提供中文。只有一种时设置页不显示语言一行。 */
export const LANGUAGES: readonly Language[] = DEMO ? ['zh', 'en'] : ['zh'];

/** 玩家选过的语言在 localStorage 里的键。 */
export const LANGUAGE_KEY = `${STORAGE_NAME}-language`;

/**
 * 决定用哪种语言。只提供一种时就用它。存着的选择在提供的语言里就用它。
 * 否则按浏览器的语言列表，取第一个以 zh 或 en 开头并且有提供的。都没有时，提供英文就用英文，不然用第一种。
 */
export function chooseLanguage(offered: readonly Language[], stored: string | null, preferred: readonly string[]): Language {
  if (offered.length === 1) return offered[0]!;
  const kept = offered.find((language) => language === stored);
  if (kept !== undefined) return kept;
  for (const tag of preferred) {
    const match = offered.find((language) => tag.startsWith(language));
    if (match !== undefined) return match;
  }
  return offered.includes('en') ? 'en' : offered[0]!;
}

/** 浏览器里用得到的几样东西。这个目录按没有 DOM 类型的配置编译，所以自己写最小的类型。 */
interface Browser {
  readonly document?: unknown;
  readonly navigator?: { readonly languages?: readonly string[] };
  readonly localStorage?: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  };
}

const browser = globalThis as unknown as Browser;

/** 没有页面的地方（测试、脚本、后台线程）一律是中文。Node 自己也有 navigator.language，不能拿它判断。 */
function initialLanguage(): Language {
  if (browser.document === undefined) return 'zh';
  let stored: string | null = null;
  try {
    stored = browser.localStorage?.getItem(LANGUAGE_KEY) ?? null;
  } catch {
    // 浏览器不让读时当作没有选过
  }
  return chooseLanguage(LANGUAGES, stored, browser.navigator?.languages ?? []);
}

/** 这个页面用的语言。 */
export const LANGUAGE: Language = initialLanguage();

/** 写在页面 html 元素的 lang 上的值。 */
export const PAGE_LANG: string = LANGUAGE === 'zh' ? 'zh-CN' : 'en';

/** 记下玩家选的语言，下次载入页面时用。写不进去时返回 false。 */
export function storeLanguage(language: Language): boolean {
  try {
    const storage = browser.localStorage;
    if (storage === undefined) return false;
    storage.setItem(LANGUAGE_KEY, language);
    return true;
  } catch {
    return false;
  }
}
