// 完整版还是试玩版。vite.config.ts 在构建时把 globalThis.__SKY_DEMO__ 换成 true 或 false，脚本由 tools/edition.ts 按环境变量设好。
// 没有设过就是完整版，测试和平时跑的脚本都是这样。
// 这里的值在文件载入时定下，内容表和词表载入时就读它。

/** 这份程序是不是试玩版。 */
export const DEMO: boolean = (globalThis as unknown as { readonly __SKY_DEMO__?: boolean }).__SKY_DEMO__ === true;

/** 浏览器存储里各种名字的开头。试玩版另用一个，两个版本放在同一个网站上时，存档和偏好也互不相干。 */
export const STORAGE_NAME: string = DEMO ? 'sky-delivery-demo' : 'sky-delivery';
