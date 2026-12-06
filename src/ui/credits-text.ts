// 许可全文的原文。构建时用 Vite 的 ?raw 打进游戏，所以网页、itch.io 包、桌面版和用 file:// 打开的页面都能看到，不另外请求文件。
// 第三方程序库的许可说明是 licenses/third-party_zh.md，内容与 THIRD_PARTY_NOTICES_zh.md 相同，更新时两份一起改。
// 字体的来源和许可说明是 public/fonts/SOURCES_zh.md，网页版也把它放在 fonts/ 下。
import thirdParty from '../../licenses/third-party_zh.md?raw';
import fontSources from '../../public/fonts/SOURCES_zh.md?raw';

/** 第三方程序库的许可说明，含各个包的许可证原文和随游戏附带的字体的版权说明。 */
export const THIRD_PARTY_TEXT: string = thirdParty;

/** 字体的来源、改动和原件的校验值。 */
export const FONT_SOURCES_TEXT: string = fontSources;
