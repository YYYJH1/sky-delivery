// 画面和界面数据的节奏：每个驱动周期里画不画地图、算不算界面数据，以及游戏停着、没有动静的时候能不能不再每帧回调。
// 只管「怎样驱动和画」，不碰游戏状态，模拟的步数由运行循环（loop.ts）按墙上的时间决定，和这里无关。
// 纯逻辑，不碰 DOM，不读系统时钟，时间都由调用方传入（单调时钟，毫秒）。
//
// 谁在看决定画多快：
//   front      页面可见而且有焦点：60 帧。屏幕刷新率比 60 高时（75、120、144 赫兹）也只画 60 帧。
//   unfocused  页面可见但没有焦点：30 帧。
//   mini       主页面看不见，只有置顶小窗在看：20 帧，界面数据不算，回到前台时一次补上。
//   none       没有人看：不画，也不算界面数据。
// 游戏在走时每个周期都画（飞机在动），受上面的帧率限制。游戏停着时，只有这几种情况才画：状态变了，有输入，
// 画面里有靠墙上时间在变的东西，离上次画已经够久（兜底，防止漏掉某个触发，最多让画面落后一个 IDLE_REFRESH_MS）。

/** 界面数据最多这么久算一次，毫秒。每秒不超过十次。 */
export const UI_INTERVAL_MS = 100;
/** 有输入之后，继续按正常节奏画这么久，毫秒：悬停的提示、点开的纸条、刚出现的动画都在这段时间里收尾。 */
export const INPUT_GRACE_MS = 1800;
/** 游戏停着又没有任何动静时，兜底重画的间隔，毫秒。 */
export const IDLE_REFRESH_MS = 2000;
/** 游戏停着又没有任何动静时，兜底重算界面数据的间隔，毫秒。 */
export const IDLE_UI_MS = 2000;
/** 各种情形下画面的帧率上限。 */
export const FRONT_FPS = 60;
export const UNFOCUSED_FPS = 30;
export const MINI_FPS = 20;
/** 帧率上限按「下一次最早什么时候可以画」一格一格往后排，帧回调早到这么多毫秒以内也算到点，免得 60 赫兹的屏幕上因为几毫秒的抖动丢帧。 */
export const FRAME_TOLERANCE_MS = 4;

export type Audience = 'front' | 'unfocused' | 'mini' | 'none';

/** 窗口现在的样子：看不看得见（页面不可见，或者桌面外壳说窗口最小化了），有没有开着置顶小窗，页面有没有焦点。 */
export interface WindowView {
  readonly hidden: boolean;
  readonly mini: boolean;
  readonly focused: boolean;
}

/** 谁在看：窗口看不见时，只有开着的置顶小窗在看，没有小窗就没有人看。可见时，有焦点的是前台，没有焦点的降帧。 */
export function audienceOf(view: WindowView): Audience {
  if (view.hidden) return view.mini ? 'mini' : 'none';
  return view.focused ? 'front' : 'unfocused';
}

/** 一个驱动周期里调用方知道的事实。 */
export interface FrameFacts {
  /** 单调时钟，毫秒。 */
  readonly nowMs: number;
  readonly audience: Audience;
  /** 游戏在走：没有暂停，也没有被菜单、标题画面、展开的小结停住。 */
  readonly running: boolean;
  /** 画面里有靠墙上时间在变的东西：镜头在挪，人物在走，片区在淡入淡出，航线回放在放，提前烘焙还没做完。 */
  readonly animating: boolean;
}

export interface FramePlan {
  /** 这个周期要画地图。 */
  readonly render: boolean;
  /** 这个周期要重算界面数据。 */
  readonly ui: boolean;
}

export interface Pacer {
  /** 玩家有输入（鼠标、键盘、窗口大小），或者窗口刚回到前台。 */
  input(nowMs: number): void;
  /** 游戏状态变了：走了步数，执行了命令。画面和界面数据都要更新一次。 */
  changed(): void;
  /** 马上要画一次，也要重算一次界面数据，不管上次是什么时候：回到前台，换了窗口大小。 */
  invalidate(): void;
  /** 这个周期画什么。返回要画时记下这次的时间，所以每个周期只能调用一次。 */
  plan(facts: FrameFacts): FramePlan;
  /** 现在不需要每帧都回调了：游戏停着，没有动画，没有待画的更新，也过了输入的缓冲期。驱动据此改用低频的定时器。 */
  idle(facts: FrameFacts): boolean;
}

export interface PacerOptions {
  uiIntervalMs?: number;
  inputGraceMs?: number;
  idleRefreshMs?: number;
  idleUiMs?: number;
  frontFps?: number;
  unfocusedFps?: number;
  miniFps?: number;
}

export function createPacer(options: PacerOptions = {}): Pacer {
  const uiInterval = options.uiIntervalMs ?? UI_INTERVAL_MS;
  const grace = options.inputGraceMs ?? INPUT_GRACE_MS;
  const idleRender = options.idleRefreshMs ?? IDLE_REFRESH_MS;
  const idleUi = options.idleUiMs ?? IDLE_UI_MS;
  const gaps: Readonly<Record<Exclude<Audience, 'none'>, number>> = {
    front: 1000 / (options.frontFps ?? FRONT_FPS),
    unfocused: 1000 / (options.unfocusedFps ?? UNFOCUSED_FPS),
    mini: 1000 / (options.miniFps ?? MINI_FPS),
  };

  let lastInput = Number.NEGATIVE_INFINITY;
  let lastRender = Number.NEGATIVE_INFINITY;
  let lastUi = Number.NEGATIVE_INFINITY;
  // 状态变了、还没画出来或还没算进界面数据的标记。没有人看的时候不清，回到前台时一次补上
  let renderDirty = true;
  let uiDirty = true;
  // 帧率上限：下一次最早什么时候可以画，和上一次画的是哪种情形下的
  let nextRenderAt = Number.NEGATIVE_INFINITY;
  let lastAudience: Audience = 'front';

  return {
    input(nowMs: number): void {
      lastInput = nowMs;
    },

    changed(): void {
      renderDirty = true;
      uiDirty = true;
    },

    invalidate(): void {
      renderDirty = true;
      uiDirty = true;
      lastRender = Number.NEGATIVE_INFINITY;
      lastUi = Number.NEGATIVE_INFINITY;
      nextRenderAt = Number.NEGATIVE_INFINITY;
    },

    plan(facts: FrameFacts): FramePlan {
      const { nowMs, audience } = facts;
      if (audience === 'none') return { render: false, ui: false };
      const gap = gaps[audience];
      // 换了一种情形（有了焦点，小窗不再是唯一在看的）：帧率上限从头排
      if (audience !== lastAudience) {
        lastAudience = audience;
        nextRenderAt = Number.NEGATIVE_INFINITY;
      }
      const interacting = nowMs - lastInput < grace;
      const sinceRender = nowMs - lastRender;
      const lively = facts.running || facts.animating || interacting || renderDirty;
      const render = nowMs >= nextRenderAt - FRAME_TOLERANCE_MS && (lively || sinceRender >= idleRender);
      if (render) {
        lastRender = nowMs;
        renderDirty = false;
        // 一格一格往后排：这一帧是按排好的时刻画的，下一格从那个时刻往后数，早到几毫秒不会让后面的帧挪位置。落后超过一格就从现在排起，不追着补
        const scheduled = Number.isFinite(nextRenderAt) && nowMs - nextRenderAt <= gap ? nextRenderAt : nowMs;
        nextRenderAt = scheduled + gap;
      }
      // 小窗里看不到界面，不算。界面数据的标记留着，回到前台第一周期就补上
      let ui = false;
      if (audience !== 'mini') {
        const sinceUi = nowMs - lastUi;
        ui = sinceUi >= uiInterval && (uiDirty || interacting || sinceUi >= idleUi);
        if (ui) {
          lastUi = nowMs;
          uiDirty = false;
        }
      }
      return { render, ui };
    },

    idle(facts: FrameFacts): boolean {
      if (facts.running || facts.animating || renderDirty || uiDirty) return false;
      return facts.nowMs - lastInput >= grace;
    },
  };
}
