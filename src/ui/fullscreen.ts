// 全屏：浏览器的全屏接口。设置页里的全屏按钮用它。
// 浏览器没有全屏接口，或者嵌入页没有放行全屏（itch.io 的嵌入页要打开全屏按钮才放行）时，设置页不显示全屏一项。
// 需要的页面接口只写成结构类型，测试里传假的页面。真实的页面由 browserFullscreenDocument() 从全局取。

export interface FullscreenDocument {
  /** 页面有没有被允许进入全屏。 */
  readonly fullscreenEnabled?: boolean;
  /** 现在占满屏幕的元素，不在全屏时为 null。 */
  readonly fullscreenElement?: unknown;
  readonly documentElement: { requestFullscreen?(): Promise<void> };
  exitFullscreen?(): Promise<void>;
  addEventListener(type: 'fullscreenchange', listener: () => void): void;
  removeEventListener(type: 'fullscreenchange', listener: () => void): void;
}

/** 当前页面。经过 globalThis 取，没有页面的环境里返回 null。 */
export function browserFullscreenDocument(): FullscreenDocument | null {
  const g = globalThis as unknown as { document?: FullscreenDocument };
  return g.document ?? null;
}

/** 这个页面能不能进入全屏。 */
export function fullscreenSupported(doc: FullscreenDocument | null): boolean {
  return doc !== null && doc.fullscreenEnabled === true && typeof doc.documentElement.requestFullscreen === 'function';
}

/** 现在是不是全屏。 */
export function isFullscreen(doc: FullscreenDocument | null): boolean {
  return doc !== null && doc.fullscreenElement !== undefined && doc.fullscreenElement !== null;
}

/**
 * 进入或退出全屏：现在是全屏就退出，不是就进入。成功返回 true。
 * 浏览器拒绝时（没有在点击里调用，嵌入页没有放行）返回 false，不抛错。
 */
export async function toggleFullscreen(doc: FullscreenDocument | null): Promise<boolean> {
  if (!fullscreenSupported(doc) || doc === null) return false;
  try {
    if (isFullscreen(doc)) {
      if (typeof doc.exitFullscreen !== 'function') return false;
      await doc.exitFullscreen();
    } else {
      await doc.documentElement.requestFullscreen?.();
    }
    return true;
  } catch {
    return false;
  }
}

/** 全屏状态变化时通知。返回摘掉监听的函数。 */
export function onFullscreenChange(doc: FullscreenDocument | null, listener: () => void): () => void {
  if (doc === null) return () => undefined;
  doc.addEventListener('fullscreenchange', listener);
  return () => doc.removeEventListener('fullscreenchange', listener);
}
