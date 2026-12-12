// 帧循环的驱动：游戏停着时改用定时器，窗口在后台时照常模拟，两种驱动之间换手，网页版的隐藏和回来不变。
// 用一个有虚拟时钟的假环境：帧回调每 1000/60 毫秒来一次（页面可见时），定时器按虚拟时间到点触发。
import { describe, expect, it } from 'vitest';
import { BACKGROUND_MAX_STEPS, BACKGROUND_TICK_MS, IDLE_POLL_MS, attachBrowser, createSession } from '../src/app/index.ts';
import type { BrowserEnv, DriverHooks, FrameResult, SessionHost } from '../src/app/index.ts';
import { createState } from '../src/core/index.ts';
import { MemoryStore } from '../src/save/index.ts';
import { BUSY, WALL } from './save-helpers.ts';

const FRAME_MS = 50 / 3;

/** 有虚拟时钟的假浏览器。run(ms) 把时间往前走 ms 毫秒，期间到点的帧回调和定时器按先后触发。 */
function virtualBrowser() {
  let now = 0;
  let nextVsync = FRAME_MS;
  let visibility = 'visible';
  let nextId = 1;
  let frameCallback: { id: number; run: (timestampMs: number) => void } | null = null;
  const timers = new Map<number, { at: number; run: () => void }>();
  const documentListeners = new Set<() => void>();
  const pageHideListeners = new Set<() => void>();
  let shellListener: ((hidden: boolean) => void) | null = null;
  const log = { frameRequests: 0, frameCancels: 0, timerStarts: 0, timerClears: 0 };

  const env: BrowserEnv = {
    document: {
      get visibilityState() {
        return visibility;
      },
      addEventListener: (_type, listener) => void documentListeners.add(listener),
      removeEventListener: (_type, listener) => void documentListeners.delete(listener),
    },
    window: {
      addEventListener: (_type, listener) => void pageHideListeners.add(listener),
      removeEventListener: (_type, listener) => void pageHideListeners.delete(listener),
    },
    requestAnimationFrame: (callback) => {
      log.frameRequests += 1;
      // 垂直同步一直在走，登记在空闲几百毫秒之后时，下一次是从现在往后数的第一个
      while (nextVsync <= now) nextVsync += FRAME_MS;
      const id = nextId++;
      frameCallback = { id, run: callback };
      return id;
    },
    cancelAnimationFrame: (handle) => {
      log.frameCancels += 1;
      if (frameCallback?.id === handle) frameCallback = null;
    },
    wallNow: () => WALL + now,
    setTimeout: (callback, ms) => {
      log.timerStarts += 1;
      const id = nextId++;
      timers.set(id, { at: now + ms, run: callback });
      return id;
    },
    clearTimeout: (handle) => {
      log.timerClears += 1;
      timers.delete(handle);
    },
    monotonicNow: () => now,
    windowHidden: (listener) => {
      shellListener = listener;
      return () => {
        shellListener = null;
      };
    },
  };

  function run(ms: number): void {
    const end = now + ms;
    for (;;) {
      const frameAt = frameCallback !== null && visibility === 'visible' ? nextVsync : Number.POSITIVE_INFINITY;
      const [timerId, timer] = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0] ?? [0, null];
      const timerAt = timer === null ? Number.POSITIVE_INFINITY : timer.at;
      const at = Math.min(frameAt, timerAt);
      if (at > end) break;
      now = Math.max(now, at);
      if (frameAt <= timerAt) {
        const callback = frameCallback;
        frameCallback = null;
        nextVsync += FRAME_MS;
        callback?.run(frameAt);
      } else {
        timers.delete(timerId);
        timer?.run();
      }
    }
    now = end;
    // 页面隐藏期间浏览器不出帧：下一帧从现在往后算
    while (nextVsync < now) nextVsync += FRAME_MS;
  }

  return {
    env,
    run,
    now: () => now,
    log,
    pendingFrame: () => frameCallback !== null,
    pendingTimers: () => timers.size,
    setVisibility(value: string): void {
      visibility = value;
      for (const listener of [...documentListeners]) listener();
    },
    shell(hidden: boolean): void {
      shellListener?.(hidden);
    },
    pagehide(): void {
      for (const listener of [...pageHideListeners]) listener();
    },
    listeners: () => documentListeners.size + pageHideListeners.size + (shellListener === null ? 0 : 1),
  };
}

/** 真的会话，host.advance 数走了多少步。 */
function countingSession(speed: 1 | 2 | 3 = 1) {
  const state = createState(BUSY);
  const host: SessionHost = { state: () => state, advance: (steps) => void (steps > 0 && (counter.steps += steps)) };
  const counter = { steps: 0 };
  const session = createSession({ store: new MemoryStore(), host, autosave: false, loop: { speed } });
  return { session, counter };
}

interface Seen {
  frames: { nowMs: number; steps: number; background: boolean }[];
}

function recordingHooks(over: Partial<DriverHooks> = {}): { hooks: DriverHooks; seen: Seen; calls: string[] } {
  const seen: Seen = { frames: [] };
  const calls: string[] = [];
  const hooks: DriverHooks = {
    frame: (nowMs: number, result: FrameResult, background: boolean) => seen.frames.push({ nowMs, steps: result.steps, background }),
    foreground: () => void calls.push('foreground'),
    ...over,
  };
  return { hooks, seen, calls };
}

describe('游戏停着、没有动静：不再每帧回调，改用定时器', () => {
  it('钩子说空闲之后，取消帧回调，每隔 IDLE_POLL_MS 醒一次，每次都推进会话并交给钩子', () => {
    const browser = virtualBrowser();
    const { session } = countingSession();
    let idle = false;
    const { hooks, seen } = recordingHooks({ idle: () => idle });
    attachBrowser(browser.env, session, { hooks });
    browser.run(100);
    const framesBefore = seen.frames.length;
    expect(framesBefore).toBeGreaterThanOrEqual(5);
    expect(browser.pendingFrame()).toBe(true);

    idle = true;
    browser.run(FRAME_MS * 2);
    expect(browser.pendingFrame()).toBe(false);
    expect(browser.pendingTimers()).toBe(1);

    const countAtIdle = seen.frames.length;
    browser.run(IDLE_POLL_MS * 8 + 1);
    expect(seen.frames.length - countAtIdle).toBe(8);
    expect(seen.frames.every((frame) => !frame.background)).toBe(true);
    // 空闲期间一直没有帧回调
    expect(browser.pendingFrame()).toBe(false);
  });

  it('钩子不再说空闲：定时器醒来时改回帧回调', () => {
    const browser = virtualBrowser();
    const { session } = countingSession();
    let idle = true;
    const { hooks } = recordingHooks({ idle: () => idle });
    attachBrowser(browser.env, session, { hooks });
    browser.run(100);
    expect(browser.pendingFrame()).toBe(false);
    idle = false;
    browser.run(IDLE_POLL_MS + 1);
    expect(browser.pendingFrame()).toBe(true);
    expect(browser.pendingTimers()).toBe(0);
  });

  it('wake：空闲时马上改回帧回调，不等下一次定时器；不空闲时什么也不做', () => {
    const browser = virtualBrowser();
    const { session } = countingSession();
    const { hooks } = recordingHooks({ idle: () => true });
    const attached = attachBrowser(browser.env, session, { hooks });
    browser.run(100);
    expect(browser.pendingFrame()).toBe(false);
    attached.wake();
    expect(browser.pendingFrame()).toBe(true);
    expect(browser.pendingTimers()).toBe(0);
    const requests = browser.log.frameRequests;
    attached.wake();
    expect(browser.log.frameRequests).toBe(requests);
  });

  it('环境里没有定时器和单调时钟：一直用帧回调，不会进入空闲', () => {
    const browser = virtualBrowser();
    const { session } = countingSession();
    const { hooks } = recordingHooks({ idle: () => true });
    const bare: BrowserEnv = { ...browser.env };
    delete bare.setTimeout;
    delete bare.clearTimeout;
    delete bare.monotonicNow;
    attachBrowser(bare, session, { hooks });
    browser.run(500);
    expect(browser.pendingFrame()).toBe(true);
    expect(browser.pendingTimers()).toBe(0);
  });

  it('空闲的定时器里钩子出了错：下一次定时器已经登记，循环不会停', () => {
    const browser = virtualBrowser();
    const { session } = countingSession();
    let explode = false;
    const { hooks } = recordingHooks({
      idle: () => true,
      frame: () => {
        if (explode) throw new Error('boom');
      },
    });
    attachBrowser(browser.env, session, { hooks });
    browser.run(100);
    explode = true;
    expect(() => browser.run(IDLE_POLL_MS + 1)).toThrow('boom');
    expect(browser.pendingTimers()).toBe(1);
  });

  it('空闲换手前后，游戏时间照常走：同样的墙上时间，游戏暂停时不走，不暂停时空闲不会发生，步数和每帧驱动时一样', () => {
    const framed = countingSession();
    const framedBrowser = virtualBrowser();
    attachBrowser(framedBrowser.env, framed.session, { hooks: recordingHooks().hooks });
    framedBrowser.run(10_000);

    // 钩子在 5 秒时说空闲，又在 7 秒时说不空闲：两种驱动交替，步数不变
    const mixed = countingSession();
    const mixedBrowser = virtualBrowser();
    const attached = attachBrowser(mixedBrowser.env, mixed.session, { hooks: recordingHooks({ idle: () => mixedBrowser.now() > 5000 && mixedBrowser.now() < 7000 }).hooks });
    mixedBrowser.run(10_000);
    attached.detach();
    expect(Math.abs(mixed.counter.steps - framed.counter.steps)).toBeLessThanOrEqual(2);
    expect(framed.counter.steps).toBeGreaterThanOrEqual(98);
  });
});

describe('窗口在后台：桌面版照常模拟', () => {
  it('页面不可见：不调 hide，帧回调停掉，由 BACKGROUND_TICK_MS 的定时器推进，步数按实际过去的时间算', () => {
    const browser = virtualBrowser();
    const { session, counter } = countingSession();
    const hide: number[] = [];
    const originalHide = session.hide;
    session.hide = (wallMs) => {
      hide.push(wallMs);
      originalHide(wallMs);
    };
    const { hooks, seen } = recordingHooks();
    attachBrowser(browser.env, session, { hooks, simulateInBackground: true });
    browser.run(2000);
    const before = counter.steps;
    expect(before).toBeGreaterThanOrEqual(19);

    browser.setVisibility('hidden');
    expect(hide).toEqual([]);
    expect(browser.pendingFrame()).toBe(false);
    const count = seen.frames.length;
    browser.run(10_000);
    // 10 秒里按 500 毫秒推进：20 次，都标着后台
    expect(seen.frames.length - count).toBe(10_000 / BACKGROUND_TICK_MS);
    expect(seen.frames.slice(count).every((frame) => frame.background)).toBe(true);
    expect(counter.steps - before).toBe(100);
  });

  it('外壳通知窗口最小化（页面自己仍然可见）：同样改用定时器；还原之后改回帧回调，并通知前台钩子', () => {
    const browser = virtualBrowser();
    const { session } = countingSession();
    const { hooks, seen, calls } = recordingHooks();
    attachBrowser(browser.env, session, { hooks, simulateInBackground: true });
    browser.run(500);
    browser.shell(true);
    expect(browser.pendingFrame()).toBe(false);
    expect(browser.pendingTimers()).toBe(1);
    const count = seen.frames.length;
    browser.run(2000);
    expect(seen.frames.slice(count).every((frame) => frame.background)).toBe(true);
    expect(calls).toEqual([]);
    browser.shell(false);
    expect(browser.pendingFrame()).toBe(true);
    expect(browser.pendingTimers()).toBe(0);
    expect(calls).toEqual(['foreground']);
    const back = seen.frames.length;
    browser.run(200);
    expect(seen.frames.slice(back).length).toBeGreaterThan(8);
    expect(seen.frames.slice(back).every((frame) => !frame.background)).toBe(true);
  });

  it('页面不可见又有外壳通知：两个条件都解除才回到前台', () => {
    const browser = virtualBrowser();
    const { session } = countingSession();
    const { hooks, calls } = recordingHooks();
    attachBrowser(browser.env, session, { hooks, simulateInBackground: true });
    browser.shell(true);
    browser.setVisibility('hidden');
    browser.shell(false);
    expect(browser.pendingFrame()).toBe(false);
    expect(calls).toEqual([]);
    browser.setVisibility('visible');
    expect(browser.pendingFrame()).toBe(true);
    expect(calls).toEqual(['foreground']);
  });

  it('一次定时器推进隔得久也不丢步：每次的步数上限是 BACKGROUND_MAX_STEPS，三倍速隔一秒也补得上', () => {
    const browser = virtualBrowser();
    const { session, counter } = countingSession(3);
    attachBrowser(browser.env, session, { hooks: recordingHooks().hooks, simulateInBackground: true });
    browser.run(100);
    browser.shell(true);
    const before = counter.steps;
    browser.run(20_000);
    // 三倍速：20 秒 600 步，500 毫秒一次，每次 15 步，没有被每帧的上限（6 步）截掉
    expect(counter.steps - before).toBe(600);
    expect(BACKGROUND_MAX_STEPS).toBeGreaterThanOrEqual(15);
  });

  it.each([1, 2, 3] as const)('同样的墙上时间，在后台推进的步数和在前台一样（%i 倍速）', (speed) => {
    const front = countingSession(speed);
    const frontBrowser = virtualBrowser();
    attachBrowser(frontBrowser.env, front.session, { hooks: recordingHooks().hooks, simulateInBackground: true });
    frontBrowser.run(30_000);

    const back = countingSession(speed);
    const backBrowser = virtualBrowser();
    attachBrowser(backBrowser.env, back.session, { hooks: recordingHooks().hooks, simulateInBackground: true });
    backBrowser.run(500);
    backBrowser.shell(true);
    backBrowser.run(29_500);
    expect(Math.abs(back.counter.steps - front.counter.steps)).toBeLessThanOrEqual(1);
    expect(front.counter.steps).toBeGreaterThanOrEqual(speed * 300 - 2);
  });

  it('暂停时在后台不走步数，回到前台继续暂停', () => {
    const browser = virtualBrowser();
    const { session, counter } = countingSession();
    attachBrowser(browser.env, session, { hooks: recordingHooks().hooks, simulateInBackground: true });
    browser.run(500);
    session.loop.setPaused(true);
    const before = counter.steps;
    browser.shell(true);
    browser.run(10_000);
    expect(counter.steps).toBe(before);
    browser.shell(false);
    browser.run(1000);
    expect(counter.steps).toBe(before);
  });

  it('后台推进时时间戳不倒退：定时器读的是现在，帧回调给的是帧开始的时刻，换手时取较大的', () => {
    const browser = virtualBrowser();
    const { session } = countingSession();
    const { hooks, seen } = recordingHooks();
    attachBrowser(browser.env, session, { hooks, simulateInBackground: true });
    browser.run(300);
    browser.shell(true);
    browser.run(1100);
    browser.shell(false);
    browser.run(300);
    const stamps = seen.frames.map((frame) => frame.nowMs);
    for (let i = 1; i < stamps.length; i++) expect(stamps[i] as number).toBeGreaterThanOrEqual(stamps[i - 1] as number);
  });

  it('detach：取消定时器和帧回调，移除监听，之后外壳的通知不再起作用', () => {
    const browser = virtualBrowser();
    const { session } = countingSession();
    const { hooks, seen } = recordingHooks();
    const attached = attachBrowser(browser.env, session, { hooks, simulateInBackground: true });
    browser.shell(true);
    expect(browser.pendingTimers()).toBe(1);
    attached.detach();
    expect(browser.pendingTimers()).toBe(0);
    expect(browser.pendingFrame()).toBe(false);
    expect(browser.listeners()).toBe(0);
    const count = seen.frames.length;
    browser.run(5000);
    expect(seen.frames.length).toBe(count);
  });

  it('页面一打开就不可见：直接进入后台模拟，不等第一次事件', () => {
    const browser = virtualBrowser();
    browser.setVisibility('hidden');
    const { session } = countingSession();
    attachBrowser(browser.env, session, { hooks: recordingHooks().hooks, simulateInBackground: true });
    expect(browser.pendingFrame()).toBe(false);
    expect(browser.pendingTimers()).toBe(1);
  });
});

describe('网页版：不可见时不模拟，记下时刻，回来补算', () => {
  it('不传 simulateInBackground：隐藏调 hide，回来调 show，帧回调和定时器都不用', () => {
    const browser = virtualBrowser();
    const { session } = countingSession();
    const calls: string[] = [];
    const originalHide = session.hide;
    const originalShow = session.show;
    session.hide = (wallMs) => {
      calls.push('hide');
      originalHide(wallMs);
    };
    session.show = (wallMs) => {
      calls.push('show');
      return originalShow(wallMs);
    };
    const { hooks } = recordingHooks();
    attachBrowser(browser.env, session, { hooks });
    browser.run(500);
    browser.setVisibility('hidden');
    expect(browser.pendingTimers()).toBe(0);
    browser.run(20_000);
    browser.setVisibility('visible');
    expect(calls).toEqual(['hide', 'show']);
    // 不到一分钟：回来之后欠的步数分几帧补上
    expect(session.loop.owedSteps()).toBeGreaterThan(190);
  });

  it('游戏停着、驱动在用定时器时页面回来：马上改回帧回调', () => {
    const browser = virtualBrowser();
    const { session } = countingSession();
    const { hooks } = recordingHooks({ idle: () => true });
    attachBrowser(browser.env, session, { hooks });
    browser.run(200);
    expect(browser.pendingFrame()).toBe(false);
    browser.setVisibility('hidden');
    browser.run(5000);
    browser.setVisibility('visible');
    expect(browser.pendingFrame()).toBe(true);
    expect(browser.pendingTimers()).toBe(0);
  });

  it('外壳的通知对网页版不起作用', () => {
    const browser = virtualBrowser();
    const { session } = countingSession();
    attachBrowser(browser.env, session, { hooks: recordingHooks().hooks });
    browser.shell(true);
    expect(browser.pendingFrame()).toBe(true);
    expect(browser.pendingTimers()).toBe(0);
  });
});
