// 全屏：什么时候能用，进入和退出，浏览器拒绝时不出错，状态变化的通知。用假的页面。
import { describe, expect, it } from 'vitest';
import { browserFullscreenDocument, fullscreenSupported, isFullscreen, onFullscreenChange, toggleFullscreen } from '../src/ui/fullscreen.ts';
import type { FullscreenDocument } from '../src/ui/fullscreen.ts';

interface FakePage extends FullscreenDocument {
  fullscreenElement: unknown;
  readonly calls: string[];
  readonly listeners: (() => void)[];
}

/** 假的页面：进入全屏时 fullscreenElement 变成页面元素，退出时变回 null。 */
function fakePage(options: { enabled?: boolean; request?: boolean; exit?: boolean; reject?: boolean } = {}): FakePage {
  const calls: string[] = [];
  const listeners: (() => void)[] = [];
  const page: FakePage = {
    fullscreenEnabled: options.enabled ?? true,
    fullscreenElement: null,
    calls,
    listeners,
    documentElement: options.request === false ? {} : {
      requestFullscreen: async () => {
        calls.push('request');
        if (options.reject === true) throw new Error('not allowed');
        page.fullscreenElement = {};
      },
    },
    addEventListener: (_type, listener) => void listeners.push(listener),
    removeEventListener: (_type, listener) => {
      const at = listeners.indexOf(listener);
      if (at >= 0) listeners.splice(at, 1);
    },
  };
  if (options.exit !== false) {
    page.exitFullscreen = async () => {
      calls.push('exit');
      if (options.reject === true) throw new Error('not allowed');
      page.fullscreenElement = null;
    };
  }
  return page;
}

describe('能不能用全屏', () => {
  it('页面允许全屏，并且有进入全屏的方法：能用', () => {
    expect(fullscreenSupported(fakePage())).toBe(true);
  });

  it('浏览器不允许（没有放行的嵌入页）或者没有这个方法：不能用，设置页不显示全屏一项', () => {
    expect(fullscreenSupported(fakePage({ enabled: false }))).toBe(false);
    expect(fullscreenSupported(fakePage({ request: false }))).toBe(false);
    expect(fullscreenSupported({ documentElement: {}, addEventListener: () => undefined, removeEventListener: () => undefined })).toBe(false);
    expect(fullscreenSupported(null)).toBe(false);
  });
});

describe('现在是不是全屏', () => {
  it('有占满屏幕的元素就是全屏，没有（null 或者没有这个属性）就不是', () => {
    const page = fakePage();
    expect(isFullscreen(page)).toBe(false);
    page.fullscreenElement = {};
    expect(isFullscreen(page)).toBe(true);
    expect(isFullscreen({ documentElement: {}, addEventListener: () => undefined, removeEventListener: () => undefined })).toBe(false);
    expect(isFullscreen(null)).toBe(false);
  });
});

describe('进入和退出', () => {
  it('不在全屏时进入，在全屏时退出，来回能进能出', async () => {
    const page = fakePage();
    expect(await toggleFullscreen(page)).toBe(true);
    expect(isFullscreen(page)).toBe(true);
    expect(await toggleFullscreen(page)).toBe(true);
    expect(isFullscreen(page)).toBe(false);
    expect(await toggleFullscreen(page)).toBe(true);
    expect(page.calls).toEqual(['request', 'exit', 'request']);
  });

  it('浏览器拒绝时返回 false，不抛错，状态不变', async () => {
    const page = fakePage({ reject: true });
    expect(await toggleFullscreen(page)).toBe(false);
    expect(isFullscreen(page)).toBe(false);
    page.fullscreenElement = {};
    expect(await toggleFullscreen(page)).toBe(false);
    expect(isFullscreen(page)).toBe(true);
  });

  it('不能用的页面什么也不做；在全屏里却没有退出的方法时返回 false', async () => {
    const off = fakePage({ enabled: false });
    expect(await toggleFullscreen(off)).toBe(false);
    expect(off.calls).toEqual([]);
    expect(await toggleFullscreen(null)).toBe(false);
    const stuck = fakePage({ exit: false });
    stuck.fullscreenElement = {};
    expect(await toggleFullscreen(stuck)).toBe(false);
  });
});

describe('状态变化的通知', () => {
  it('登记监听，返回的函数能摘掉它', () => {
    const page = fakePage();
    let count = 0;
    const stop = onFullscreenChange(page, () => void (count += 1));
    expect(page.listeners).toHaveLength(1);
    page.listeners[0]?.();
    expect(count).toBe(1);
    stop();
    expect(page.listeners).toHaveLength(0);
  });

  it('没有页面时什么也不登记，摘掉的函数也能调用', () => {
    expect(() => onFullscreenChange(null, () => undefined)()).not.toThrow();
  });

  it('测试环境（node）里没有页面：browserFullscreenDocument 返回 null', () => {
    expect(browserFullscreenDocument()).toBeNull();
  });
});
