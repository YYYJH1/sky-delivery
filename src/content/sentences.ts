// 按语言断开一段文字：一段话按句子分成几行，价签上的字分成名称和后面的级数、价格。
import { LANGUAGE } from './language.ts';
import type { Language } from './language.ts';

/**
 * 按句子拆开，句末的标点留在句尾。中文在句号后面拆，英文在句末的 . ! ? 和空格之间拆，拆出来的行首没有空格。
 * 中文句号写成转义，代码里不出现中文标点。
 */
export function sentenceLines(text: string, language: Language = LANGUAGE): string[] {
  const parts = language === 'zh' ? text.split(/(?<=\u3002)/u) : text.split(/(?<=[.!?]) +/u);
  return parts.filter((part) => part !== '');
}

/**
 * 价签上的字，前面多长一段是名称。中文到第一个空格为止，后面是级数和价格。
 * 英文的名称里有空格，到价格前面的空格为止。找不到时整段都是名称。
 */
export function tagNameLength(text: string, language: Language = LANGUAGE): number {
  const at = language === 'zh' ? text.indexOf(' ') : text.lastIndexOf(' ¥');
  return at < 0 ? text.length : at;
}
