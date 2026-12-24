// 许可全文的原文。构建时用 Vite 的 ?raw 打进游戏，所以网页、itch.io 包、桌面版和用 file:// 打开的页面都能看到，不另外请求文件。
// 中英文各两份，按界面语言取。第三方程序库的许可说明是 licenses/third-party_zh.md 和 licenses/third-party.md，
// 内容分别与 THIRD_PARTY_NOTICES_zh.md 和 THIRD_PARTY_NOTICES.md 相同，更新时两份一起改。
// 字体的来源和许可说明是 public/fonts/SOURCES_zh.md 和 SOURCES.md，网页版也把它们放在 fonts/ 下。
import thirdPartyEn from '../../licenses/third-party.md?raw';
import thirdPartyZh from '../../licenses/third-party_zh.md?raw';
import fontSourcesEn from '../../public/fonts/SOURCES.md?raw';
import fontSourcesZh from '../../public/fonts/SOURCES_zh.md?raw';
import { LANGUAGE } from '../content/language.ts';

/** 第三方程序库的许可说明，含各个包的许可证原文和随游戏附带的字体的版权说明。 */
export const THIRD_PARTY_TEXT: string = LANGUAGE === 'zh' ? thirdPartyZh : thirdPartyEn;

/** 字体的来源、改动和原件的校验值。 */
export const FONT_SOURCES_TEXT: string = LANGUAGE === 'zh' ? fontSourcesZh : fontSourcesEn;
