// 画面和界面数据的节奏：游戏在走时每帧画，停着又没有动静时不画，没有焦点时 30 帧，只有小窗在看时 20 帧，没有人看时不画不算。
import { describe, expect, it } from 'vitest';
import { FRAME_TOLERANCE_MS, FRONT_FPS, IDLE_REFRESH_MS, IDLE_UI_MS, INPUT_GRACE_MS, MINI_FPS, UI_INTERVAL_MS, UNFOCUSED_FPS, audienceOf, createPacer } from '../src/app/index.ts';
import type { Audience, FrameFacts, Pacer } from '../src/app/index.ts';

const FRAME = 1000 / 60;

function facts(nowMs: number, over: Partial<FrameFacts> = {}): FrameFacts {
  return { nowMs, audience: 'front', running: false, animating: false, ...over };
}

/** 从 from 开始每个渲染帧（60 赫兹）问一次，问 ms 毫秒，返回画了几次、算了几次界面数据。stepEvery 是每隔几帧游戏状态变一次（走了步数），0 表示不变。 */
function frames(pacer: Pacer, from: number, ms: number, over: Partial<FrameFacts> = {}, stepEvery = 0): { renders: number; uis: number; last: number } {
  let renders = 0;
  let uis = 0;
  let t = from;
  for (let i = 0; t < from + ms; t += FRAME, i++) {
    if (stepEvery > 0 && i % stepEvery === 0) pacer.changed();
    const plan = pacer.plan(facts(t, over));
    if (plan.render) renders += 1;
    if (plan.ui) uis += 1;
  }
  return { renders, uis, last: t };
}

/** 把开头那一次「第一次一定要画」的更新用掉，之后的统计才是稳定的。 */
function settled(over: Partial<FrameFacts> = {}): { pacer: Pacer; at: number } {
  const pacer = createPacer();
  const first = pacer.plan(facts(0, over));
  expect(first).toEqual({ render: true, ui: over.audience !== 'mini' });
  return { pacer, at: FRAME };
}

describe('游戏在走：每个渲染帧都画，界面数据每 100 毫秒算一次', () => {
  it('前台、有焦点、游戏在走：一秒 60 帧都画，界面数据一秒 10 次', () => {
    const { pacer, at } = settled({ running: true });
    // 一倍速：每 100 毫秒走一步，大约每 6 帧一次
    const { renders, uis } = frames(pacer, at, 1000, { running: true }, 6);
    expect(renders).toBeGreaterThanOrEqual(60);
    expect(renders).toBeLessThanOrEqual(61);
    expect(uis).toBeGreaterThanOrEqual(9);
    expect(uis).toBeLessThanOrEqual(10);
  });

  it('游戏在走，状态每个周期都变（走了步数）：界面数据仍然每 UI_INTERVAL_MS 最多算一次', () => {
    const { pacer, at } = settled({ running: true });
    let uis = 0;
    for (let t = at; t < at + 1000; t += FRAME) {
      pacer.changed();
      if (pacer.plan(facts(t, { running: true })).ui) uis += 1;
    }
    expect(uis).toBeLessThanOrEqual(1000 / UI_INTERVAL_MS + 1);
    expect(uis).toBeGreaterThanOrEqual(1000 / UI_INTERVAL_MS - 1);
  });
});

describe('游戏停着：没有动静就不画', () => {
  it('输入缓冲期过后，不再每帧画：一秒内最多兜底画一次，界面数据也最多兜底算一次', () => {
    const { pacer, at } = settled();
    pacer.input(at);
    const after = at + INPUT_GRACE_MS + 100;
    // 缓冲期里照常画
    const during = frames(pacer, at, INPUT_GRACE_MS - 100);
    expect(during.renders).toBeGreaterThan(90);
    expect(frames(pacer, during.last, 300).renders).toBeGreaterThan(0);
    const quiet = frames(pacer, after, 5000);
    expect(quiet.renders).toBeLessThanOrEqual(Math.ceil(5000 / IDLE_REFRESH_MS) + 1);
    expect(quiet.uis).toBeLessThanOrEqual(Math.ceil(5000 / IDLE_UI_MS) + 1);
  });

  it('状态变了（命令、步数）：停着时也画一次，也算一次界面数据，之后又安静', () => {
    const { pacer, at } = settled();
    const quiet = at + INPUT_GRACE_MS + 500;
    expect(frames(pacer, at, INPUT_GRACE_MS + 500).renders).toBeGreaterThan(0);
    // 先让它安静下来，再制造一次变化
    const { last } = frames(pacer, quiet, 2000);
    pacer.changed();
    const t = last + 150;
    expect(pacer.plan(facts(t))).toEqual({ render: true, ui: true });
    expect(pacer.plan(facts(t + FRAME))).toEqual({ render: false, ui: false });
  });

  it('画面里有靠墙上时间在变的东西（镜头在挪、人物在走）：停着也每帧画', () => {
    const { pacer, at } = settled();
    const { renders } = frames(pacer, at + INPUT_GRACE_MS + 1000, 1000, { animating: true });
    expect(renders).toBeGreaterThanOrEqual(60);
    expect(renders).toBeLessThanOrEqual(61);
  });

  it('没有动静时说空闲，有输入、状态变了、有动画、游戏在走时都不空闲，输入的缓冲期过了才空闲', () => {
    const { pacer, at } = settled();
    // 刚开始：第一次画过之后标记清掉，但输入的缓冲期没过
    pacer.input(at);
    expect(pacer.idle(facts(at + 10))).toBe(false);
    expect(pacer.idle(facts(at + INPUT_GRACE_MS + 1))).toBe(true);
    expect(pacer.idle(facts(at + INPUT_GRACE_MS + 1, { running: true }))).toBe(false);
    expect(pacer.idle(facts(at + INPUT_GRACE_MS + 1, { animating: true }))).toBe(false);
    pacer.changed();
    expect(pacer.idle(facts(at + INPUT_GRACE_MS + 1))).toBe(false);
    pacer.plan(facts(at + INPUT_GRACE_MS + 2));
    expect(pacer.idle(facts(at + INPUT_GRACE_MS + 3))).toBe(true);
  });

  it('invalidate：马上画一次，也算一次界面数据，不管上次是什么时候', () => {
    const { pacer, at } = settled();
    const quiet = at + INPUT_GRACE_MS + 500;
    frames(pacer, quiet, 100);
    pacer.invalidate();
    expect(pacer.plan(facts(quiet + 200))).toEqual({ render: true, ui: true });
    expect(pacer.idle(facts(quiet + 300))).toBe(true);
  });
});

describe('谁在看', () => {
  it('窗口看得见：有焦点是前台，没有焦点降帧，开不开小窗都一样', () => {
    expect(audienceOf({ hidden: false, mini: false, focused: true })).toBe('front');
    expect(audienceOf({ hidden: false, mini: true, focused: true })).toBe('front');
    expect(audienceOf({ hidden: false, mini: false, focused: false })).toBe('unfocused');
    expect(audienceOf({ hidden: false, mini: true, focused: false })).toBe('unfocused');
  });

  it('窗口看不见（页面不可见，或者桌面外壳说最小化了）：开着小窗只有小窗在看，没有小窗就没有人看，焦点不起作用', () => {
    expect(audienceOf({ hidden: true, mini: true, focused: false })).toBe('mini');
    expect(audienceOf({ hidden: true, mini: true, focused: true })).toBe('mini');
    expect(audienceOf({ hidden: true, mini: false, focused: false })).toBe('none');
    expect(audienceOf({ hidden: true, mini: false, focused: true })).toBe('none');
  });
});

describe('谁在看决定画多快', () => {
  const audiences: readonly [Audience, number][] = [['front', 60], ['unfocused', 30], ['mini', 20]];

  it.each(audiences)('游戏在走时：%s 一秒大约画 %i 帧', (audience, expected) => {
    const { pacer, at } = settled({ running: true, audience });
    const { renders } = frames(pacer, at, 2000, { running: true, audience });
    expect(renders / 2).toBeGreaterThanOrEqual(expected - 3);
    expect(renders / 2).toBeLessThanOrEqual(expected + 1);
  });

  it('两次画之间的间隔不小于帧率对应的间隔减去一点抖动的余量', () => {
    for (const [audience, fps] of [['front', FRONT_FPS], ['unfocused', UNFOCUSED_FPS], ['mini', MINI_FPS]] as const) {
      const { pacer, at } = settled({ running: true, audience });
      const times: number[] = [];
      for (let t = at; t < at + 1000; t += FRAME) if (pacer.plan(facts(t, { running: true, audience })).render) times.push(t);
      for (let i = 1; i < times.length; i++) expect((times[i] as number) - (times[i - 1] as number)).toBeGreaterThanOrEqual(1000 / fps - FRAME_TOLERANCE_MS - 0.001);
    }
  });

  it.each([75, 90, 120, 144, 240])('屏幕 %i 赫兹：前台游戏在走时也只画 60 帧左右，不画满屏幕的刷新率', (hz) => {
    const pacer = createPacer();
    const gap = 1000 / hz;
    let renders = 0;
    for (let t = 0; t < 3000; t += gap) if (pacer.plan(facts(t, { running: true })).render) renders += 1;
    expect(renders / 3).toBeGreaterThanOrEqual(54);
    expect(renders / 3).toBeLessThanOrEqual(61);
  });

  it('60 赫兹的屏幕：几毫秒的时间抖动不会丢帧', () => {
    const pacer = createPacer();
    let renders = 0;
    let t = 0;
    for (let i = 0; i < 600; i++) {
      t += FRAME + (i % 2 === 0 ? 1.5 : -1.5);
      if (pacer.plan(facts(t, { running: true })).render) renders += 1;
    }
    expect(renders).toBe(600);
  });

  it('从没有焦点回到前台：帧率上限从头排，第一帧马上画', () => {
    const { pacer, at } = settled({ running: true, audience: 'unfocused' });
    frames(pacer, at, 500, { running: true, audience: 'unfocused' });
    expect(pacer.plan(facts(at + 510, { running: true, audience: 'front' })).render).toBe(true);
  });

  it('没有人看：不画，不算界面数据；回到前台的第一个周期把落下的一次补上', () => {
    const { pacer, at } = settled({ running: true });
    for (let t = at; t < at + 2000; t += FRAME) {
      pacer.changed();
      expect(pacer.plan(facts(t, { running: true, audience: 'none' }))).toEqual({ render: false, ui: false });
    }
    expect(pacer.plan(facts(at + 2000, { running: true }))).toEqual({ render: true, ui: true });
  });

  it('只有小窗在看：画，不算界面数据，界面数据的标记留着，回到前台时补上', () => {
    const { pacer, at } = settled({ running: true });
    let uis = 0;
    for (let t = at; t < at + 1000; t += FRAME) {
      pacer.changed();
      if (pacer.plan(facts(t, { running: true, audience: 'mini' })).ui) uis += 1;
    }
    expect(uis).toBe(0);
    expect(pacer.plan(facts(at + 1000, { running: true })).ui).toBe(true);
  });
});
