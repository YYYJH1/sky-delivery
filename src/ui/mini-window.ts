// 置顶小窗：浏览器的文档画中画窗口。上面是地图画布的复制，下面是一行文字（见 mini-status.ts）。
// 小窗是一个新文档，不继承主页面的样式和字体，所以这一行用到的点阵字体和颜色在这里带进去：
// 字体样式表用主页面里同一份的地址，字体族取自主页面的 --pixel，颜色取自色表（palette.ts）的小票白和热敏黑，
// 白天和夜间都是这两个固定的颜色，对比不随地图的明暗变。
// 用到的浏览器接口只写成结构类型，测试里传假的窗口和文档。真实的由 browserMiniEnv() 从全局取。
import { PAGE_LANG } from '../content/language.ts';
import { BASE_COLORS } from '../content/palette.ts';

/** 地图画布：画布复制要的宽高。 */
export interface MiniSource {
  readonly width: number;
  readonly height: number;
}

export interface MiniContext {
  drawImage(image: MiniSource, x: number, y: number, width: number, height: number): void;
}

/** 小窗文档里的节点：画布、样式表的链接、样式和文字一行都用得到的成员。 */
export interface MiniNode {
  className: string;
  rel: string;
  href: string;
  width: number;
  height: number;
  textContent: string | null;
  append(...nodes: MiniNode[]): void;
  setAttribute(name: string, value: string): void;
  getContext(kind: '2d'): MiniContext | null;
}

export interface MiniDocument {
  title: string;
  readonly documentElement: { lang: string };
  readonly head: MiniNode;
  readonly body: MiniNode;
  createElement(tag: string): MiniNode;
}

/** 画中画窗口。 */
export interface MiniPopup {
  readonly document: MiniDocument;
  readonly closed: boolean;
  readonly innerWidth: number;
  readonly devicePixelRatio: number;
  addEventListener(type: 'pagehide', listener: () => void, options: { once: true }): void;
  focus(): void;
  requestAnimationFrame(callback: () => void): number;
  cancelAnimationFrame(handle: number): void;
}

interface PictureInPictureHost {
  requestWindow(options: { width: number; height: number }): Promise<MiniPopup>;
}

/** 主页面里用到的全局：画中画入口，样式表的链接，计算后的样式。 */
interface MainPage {
  readonly documentPictureInPicture?: PictureInPictureHost;
  readonly document: {
    readonly baseURI: string;
    readonly documentElement: unknown;
    querySelectorAll(selector: string): ArrayLike<{ readonly href: string }>;
  };
  getComputedStyle(element: unknown): { getPropertyValue(name: string): string };
}

function pageOf(): MainPage {
  return globalThis as unknown as MainPage;
}

export function supportsMiniWindow(): boolean {
  return typeof pageOf().documentPictureInPicture?.requestWindow === 'function';
}

/** 小窗刚打开时的大小：地图画面 480×270，底下一行文字的高度另加。 */
export const MINI_WIDTH = 480;
export const MINI_MAP_HEIGHT = 270;
export const MINI_STATUS_HEIGHT = 32;
/** 底下一行文字最多隔这么久检查一次，毫秒。文字改了才动 DOM，所以每秒最多改一次。 */
export const STATUS_INTERVAL_MS = 1000;

/** 点阵字体的样式表，相对页面的地址。 */
const FONT_SHEET = 'fonts/fonts.css';
/** 主页面读不到字体族时的退路。 */
const FALLBACK_FAMILY = 'SkyPixel, sans-serif';

/** 开小窗要从主页面带过去的东西。 */
export interface MiniEnv {
  readonly host: PictureInPictureHost | undefined;
  /** 点阵字体样式表的完整地址。小窗是新文档，相对地址在里面解析不对。 */
  readonly fontSheet: string;
  /** 点阵字体的字体族，后面跟着找不到字时退回的几种。 */
  readonly fontFamily: string;
}

/** 取主页面现在的环境：画中画入口，字体样式表的地址，点阵字体的字体族。 */
export function browserMiniEnv(): MiniEnv {
  const page = pageOf();
  const linked = Array.from(page.document.querySelectorAll('link[rel="stylesheet"]'))
    .find((link) => link.href.endsWith(`/${FONT_SHEET}`));
  const family = page.getComputedStyle(page.document.documentElement).getPropertyValue('--pixel').trim();
  return {
    host: page.documentPictureInPicture,
    fontSheet: linked?.href ?? new URL(FONT_SHEET, page.document.baseURI).href,
    fontFamily: family === '' ? FALLBACK_FAMILY : family,
  };
}

/**
 * 小窗文档里的样式：地图画布占满上面，文字一行贴在下面。
 * 文字是一张小票的样子：小票白的底，热敏黑的字，点阵字体 12 像素，窗口够宽时放大一倍（点阵字体只在整数倍下清晰）。
 */
export function miniStyle(fontFamily: string): string {
  const { paper, ink, slip, therm } = BASE_COLORS;
  return [
    `html, body { margin: 0; height: 100%; overflow: hidden; background: ${paper}; }`,
    'body { display: flex; flex-direction: column; }',
    'canvas { display: block; flex: 1 1 0; min-height: 0; width: 100%; object-fit: contain; }',
    `.status { flex: none; box-sizing: border-box; padding: 6px 10px; border-top: 2px solid ${ink}; background: ${slip}; color: ${therm};`
      + ` font: 12px/18px ${fontFamily}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;`
      + ' font-kerning: none; font-synthesis: none; text-rendering: optimizeSpeed; -webkit-font-smoothing: none; }',
    '@media (min-width: 720px) { .status { padding: 8px 14px; font-size: 24px; line-height: 32px; } }',
  ].join('\n');
}

export interface MiniWindow {
  readonly window: MiniPopup;
  draw(source: MiniSource): void;
  /**
   * 底下一行文字。距上一次检查不满一秒，什么也不做，read 也不调用。到了时间就调用 read 取文字，和现在显示的一样就不改 DOM。
   * nowMs 是帧循环给的时间戳。
   */
  status(read: () => string, nowMs: number): void;
}

export async function openMiniWindow(title: string, onClose: () => void, env: MiniEnv = browserMiniEnv()): Promise<MiniWindow> {
  if (env.host === undefined) throw new Error('document picture-in-picture is unavailable');
  const popup = await env.host.requestWindow({ width: MINI_WIDTH, height: MINI_MAP_HEIGHT + MINI_STATUS_HEIGHT });
  const doc = popup.document;
  doc.title = title;
  doc.documentElement.lang = PAGE_LANG;
  const sheet = doc.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = env.fontSheet;
  const style = doc.createElement('style');
  style.textContent = miniStyle(env.fontFamily);
  doc.head.append(sheet, style);
  const canvas = doc.createElement('canvas');
  canvas.setAttribute('aria-label', title);
  const line = doc.createElement('div');
  line.className = 'status';
  line.setAttribute('data-part', 'mini-status');
  doc.body.append(canvas, line);
  popup.addEventListener('pagehide', onClose, { once: true });
  const ctx = canvas.getContext('2d');
  let checkedAt = -Infinity;
  let shown = '';
  return {
    window: popup,
    draw(source) {
      if (ctx === null || popup.closed || source.width === 0 || source.height === 0) return;
      const pixelRatio = popup.devicePixelRatio;
      const width = Math.max(1, Math.round(popup.innerWidth * pixelRatio));
      const height = Math.max(1, Math.round(width * source.height / source.width));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.drawImage(source, 0, 0, width, height);
    },
    status(read, nowMs) {
      if (popup.closed || nowMs - checkedAt < STATUS_INTERVAL_MS) return;
      checkedAt = nowMs;
      const text = read();
      if (text === shown) return;
      shown = text;
      line.textContent = text;
    },
  };
}
