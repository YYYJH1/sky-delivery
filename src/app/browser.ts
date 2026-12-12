// 浏览器适配层：把 requestAnimationFrame、visibilitychange、pagehide 接到运行会话上，并决定谁来驱动下一次推进。
// 这一层很薄，不含游戏逻辑，只负责转发事件并带上两种时间。
// 环境对象由调用方传入，测试里传一个假的。真实的环境由 browserEnv() 从全局取。
// 这个文件是 src/app 里唯一碰 DOM 和系统时钟的地方。推演的后台线程要的两样环境信息（逻辑核数，线程的全局环境）也在这里取。
import type { FrameResult } from './loop.ts';
import type { Session } from './session.ts';

/** 窗口在后台时照常模拟：定时器每隔这么久推进一次，毫秒。 */
export const BACKGROUND_TICK_MS = 500;
/** 游戏停着、没有动静时：每隔这么久看一眼有没有要做的事，毫秒。有输入时 wake 会马上改回帧回调。 */
export const IDLE_POLL_MS = 500;
/**
 * 窗口在后台时，定时器每次推进最多补的步数。隔几百毫秒才醒一次，一次要走的步数比渲染帧多，上限也要高：
 * 1200 步是一倍速下的两分钟。机器睡眠醒来后隔了几个小时，超出的部分不补，模拟变慢，不会卡住。
 */
export const BACKGROUND_MAX_STEPS = 1200;

export interface BrowserEnv {
  document: {
    readonly visibilityState: string;
    addEventListener(type: 'visibilitychange', listener: () => void): void;
    removeEventListener(type: 'visibilitychange', listener: () => void): void;
  };
  window: {
    addEventListener(type: 'pagehide', listener: () => void): void;
    removeEventListener(type: 'pagehide', listener: () => void): void;
  };
  /** 注册下一帧的回调。回调收到的是单调的帧时间戳（毫秒）。 */
  requestAnimationFrame(callback: (timestampMs: number) => void): number;
  cancelAnimationFrame(handle: number): void;
  /** 系统时间，毫秒。 */
  wallNow(): number;
  /** 定时器和单调时钟。三样都给了，驱动才会在游戏停着时改用定时器，窗口在后台时才会由定时器照常推进。缺一样就一直用帧回调。 */
  setTimeout?(callback: () => void, ms: number): number;
  clearTimeout?(handle: number): void;
  monotonicNow?(): number;
  /** 桌面外壳通知的窗口状态：窗口最小化或隐藏时 hidden 为真。外壳开了 backgroundThrottling: false，页面自己看不出窗口被最小化了。网页版没有。返回取消订阅的函数。 */
  windowHidden?(listener: (hidden: boolean) => void): () => void;
}

/** 驱动每次推进之后交给调用方的钩子。 */
export interface DriverHooks {
  /**
   * 每次推进之后调用一次。background 为真是窗口在后台，由定时器推进，调用方不要画，也不必算界面数据。
   * result 是这一次推进的结果：steps 大于 0 说明游戏状态走了。
   */
  frame(nowMs: number, result: FrameResult, background: boolean): void;
  /** 现在不需要每帧都回调了（游戏停着，没有动画，没有待更新的画面）：返回真，驱动就停掉帧回调，改成每隔 IDLE_POLL_MS 醒一次。 */
  idle?(nowMs: number): boolean;
  /** 窗口从后台回到前台：画面和界面数据要马上补上。 */
  foreground?(): void;
}

export interface AttachOptions {
  hooks?: DriverHooks;
  /**
   * 窗口在后台时照常模拟，不调 session.hide 和 session.show：页面不可见，或者外壳说窗口最小化了，帧回调就停掉，
   * 改由定时器每隔 BACKGROUND_TICK_MS 推进一次，步数按实际过去的时间算，和前台一样。桌面版传真。
   * 网页版不传：浏览器在不可见时不给帧回调，也把定时器降到每秒一次，所以不可见时只记下时刻，回来时补算，超过一分钟按离开结算。
   */
  simulateInBackground?: boolean;
}

export interface Attached {
  /** 取消帧循环和定时器，移除事件监听。 */
  detach(): void;
  /** 有输入或状态变了：游戏停着、驱动在用定时器的时候，马上改回帧回调。 */
  wake(): void;
}

/**
 * 真实浏览器的环境，从全局的 window 和 document 取。
 * 经过 globalThis 取，并且只用上面的几个结构类型，这样这个文件在没有 DOM 类型的配置下也能通过类型检查，
 * 测试里可以用假的全局对象替换它们。
 */
export function browserEnv(): BrowserEnv {
  const g = globalThis as unknown as {
    window: BrowserEnv['window'] & Pick<BrowserEnv, 'requestAnimationFrame' | 'cancelAnimationFrame'> & {
      setTimeout(callback: () => void, ms: number): number;
      clearTimeout(handle: number): void;
    };
    document: BrowserEnv['document'];
    performance: { now(): number };
  };
  return {
    document: g.document,
    window: g.window,
    requestAnimationFrame: (callback) => g.window.requestAnimationFrame(callback),
    cancelAnimationFrame: (handle) => g.window.cancelAnimationFrame(handle),
    wallNow: () => Date.now(),
    setTimeout: (callback, ms) => g.window.setTimeout(callback, ms),
    clearTimeout: (handle) => g.window.clearTimeout(handle),
    monotonicNow: () => g.performance.now(),
  };
}

/**
 * 接上浏览器事件：
 *   每个渲染帧调用 session.frame。浏览器在窗口不可见时不会触发渲染帧。
 *   visibilitychange 变为 hidden 调用 session.hide，变回 visible 调用 session.show。
 *   pagehide 调用 session.close。
 * 先登记下一帧，再处理这一帧，这样某一帧里出了错，循环也不会就此停下。
 *
 * 有 hooks 时，每次推进之后交给 hooks.frame，由调用方决定画不画。在这几个情况下改用定时器：
 *   游戏停着、没有动静（hooks.idle 为真）：每隔 IDLE_POLL_MS 醒一次，不再每帧回调。wake 马上改回帧回调。
 *   窗口在后台而且 simulateInBackground：每隔 BACKGROUND_TICK_MS 推进一次，窗口回到前台时改回帧回调。
 * 时间戳取单调不减：帧回调给的是帧开始的时刻，定时器读的是现在，两种驱动换手时不会倒退。
 */
export function attachBrowser(env: BrowserEnv, session: Session, options: AttachOptions = {}): Attached {
  const hooks = options.hooks;
  const timers = env.setTimeout !== undefined && env.clearTimeout !== undefined && env.monotonicNow !== undefined;
  const background = options.simulateInBackground === true && timers;
  let mode: 'frames' | 'idle' | 'background' = 'frames';
  let frameHandle: number | null = null;
  let timerHandle: number | null = null;
  let lastNow = Number.NEGATIVE_INFINITY;
  let pageHidden = false;
  let shellHidden = false;
  let detached = false;

  function run(nowMs: number, inBackground: boolean): void {
    const now = Number.isFinite(nowMs) ? Math.max(lastNow, nowMs) : nowMs;
    if (Number.isFinite(now)) lastNow = now;
    const result = session.frame(now, env.wallNow(), inBackground ? BACKGROUND_MAX_STEPS : undefined);
    hooks?.frame(now, result, inBackground);
  }

  function stopScheduling(): void {
    if (frameHandle !== null) env.cancelAnimationFrame(frameHandle);
    frameHandle = null;
    if (timerHandle !== null) env.clearTimeout?.(timerHandle);
    timerHandle = null;
  }

  function startFrames(): void {
    stopScheduling();
    mode = 'frames';
    frameHandle = env.requestAnimationFrame(frameTick);
  }

  function frameTick(timestampMs: number): void {
    frameHandle = env.requestAnimationFrame(frameTick);
    run(timestampMs, false);
    if (timers && hooks?.idle?.(lastNow) === true) startIdle();
  }

  function startIdle(): void {
    stopScheduling();
    mode = 'idle';
    timerHandle = env.setTimeout?.(idleTick, IDLE_POLL_MS) ?? null;
  }

  function idleTick(): void {
    timerHandle = env.setTimeout?.(idleTick, IDLE_POLL_MS) ?? null;
    run(env.monotonicNow?.() ?? lastNow, false);
    // 有了要做的事（钩子里没有说空闲了）：改回帧回调。run 里钩子叫过 wake 的话已经改回来了
    if (mode === 'idle' && hooks?.idle?.(lastNow) !== true) startFrames();
  }

  function startBackground(): void {
    stopScheduling();
    mode = 'background';
    timerHandle = env.setTimeout?.(backgroundTick, BACKGROUND_TICK_MS) ?? null;
  }

  function backgroundTick(): void {
    timerHandle = env.setTimeout?.(backgroundTick, BACKGROUND_TICK_MS) ?? null;
    run(env.monotonicNow?.() ?? lastNow, true);
  }

  function syncBackground(): void {
    if (!background || detached) return;
    const hidden = pageHidden || shellHidden;
    if (hidden && mode !== 'background') {
      startBackground();
    } else if (!hidden && mode === 'background') {
      startFrames();
      hooks?.foreground?.();
    }
  }

  const onVisibility = (): void => {
    const visibility = env.document.visibilityState;
    if (background) {
      if (visibility === 'hidden' || visibility === 'visible') {
        pageHidden = visibility === 'hidden';
        syncBackground();
      }
      return;
    }
    if (visibility === 'hidden') {
      session.hide(env.wallNow());
    } else if (visibility === 'visible') {
      session.show(env.wallNow());
      // 回来的这一刻欠下的步数要靠帧补，空闲时的定时器不等
      if (mode === 'idle') startFrames();
    }
  };
  const onPageHide = (): void => {
    session.close(env.wallNow());
  };

  env.document.addEventListener('visibilitychange', onVisibility);
  env.window.addEventListener('pagehide', onPageHide);
  frameHandle = env.requestAnimationFrame(frameTick);
  let unsubscribe: (() => void) | null = null;
  if (background) {
    pageHidden = env.document.visibilityState === 'hidden';
    unsubscribe = env.windowHidden?.((hidden) => {
      shellHidden = hidden;
      syncBackground();
    }) ?? null;
    syncBackground();
  }

  return {
    detach(): void {
      detached = true;
      stopScheduling();
      unsubscribe?.();
      env.document.removeEventListener('visibilitychange', onVisibility);
      env.window.removeEventListener('pagehide', onPageHide);
    },
    wake(): void {
      if (mode === 'idle' && !detached) startFrames();
    },
  };
}

/**
 * 逻辑核数，取不到时按两核算。推演的后台线程数按它定（forecast-client.ts）。
 * 经过 globalThis 取，没有 DOM 类型的配置下也能通过类型检查。
 */
export function hardwareThreads(): number {
  const nav = (globalThis as unknown as { navigator?: { hardwareConcurrency?: number } }).navigator;
  const cores = nav?.hardwareConcurrency;
  return typeof cores === 'number' && cores > 0 ? Math.floor(cores) : 2;
}

/** Web Worker 里的全局环境：收消息和发消息。 */
export interface WorkerEnv {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

/**
 * 在 Web Worker 的全局环境里返回它，在界面线程和 Node 里返回 null：只有 Worker 里有 WorkerGlobalScope。
 * 后台线程的入口（forecast-worker.ts）靠它判断自己是不是在线程里，所以在别处导入那个文件没有副作用。
 */
export function workerEnv(): WorkerEnv | null {
  const g = globalThis as unknown as {
    WorkerGlobalScope?: unknown;
    postMessage?: (message: unknown) => void;
    addEventListener?: (type: 'message', listener: (event: { data: unknown }) => void) => void;
  };
  if (typeof g.WorkerGlobalScope !== 'function' || typeof g.postMessage !== 'function' || typeof g.addEventListener !== 'function') return null;
  return {
    postMessage: (message) => g.postMessage?.(message),
    addEventListener: (type, listener) => g.addEventListener?.(type, listener),
  };
}
