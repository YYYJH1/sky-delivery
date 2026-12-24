// 便签贴在页面上一个物件旁边时量出来的位置：目标是纸条上的一个按钮时，同一张纸条里的其余按钮也要让开。
// 小卡量片区纸条在哪里，量到的框和小卡摆放用同一套坐标。
// 便签的部件是 .tsx，测试用的 tsconfig 没有 jsx 设置，用变量路径在运行时载入。
// 不起浏览器：hook 换成当场执行，页面上的元素换成只有位置和父子关系的假元素，看部件量完写进状态的位置。
import { describe, expect, it, vi } from 'vitest';
import type { TipId } from '../src/core/index.ts';
import { rectsOverlap } from '../src/ui/map-layout.ts';
import type { Rect } from '../src/ui/map-layout.ts';
import { noteBox, tutorialView, windowView, windowViewFor } from '../src/ui/state.ts';

/** 便签的元素，和部件量完写进状态的位置。 */
const tip = vi.hoisted(() => ({ element: null as unknown, place: null as { left: number; top: number } | null }));
vi.mock('preact/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('preact/hooks')>()),
  useState: (initial: unknown) => [initial, (next: (prev: unknown) => { left: number; top: number } | null) => { tip.place = next(initial); }],
  useReducer: (_reducer: unknown, initial: unknown) => [initial, () => undefined],
  useLayoutEffect: (effect: () => unknown) => { effect(); },
}));
vi.mock('../src/ui/paper-use.ts', () => ({ usePaper: () => ({ ref: { current: tip.element }, style: {}, size: { w: 0, h: 0 } }) }));

const PATH = '../src/ui/note-panels.tsx';
const { TipNote, useNoteBox } = (await import(/* @vite-ignore */ PATH)) as {
  TipNote: (props: { d: unknown }) => { type: (props: unknown) => unknown; props: unknown };
  useNoteBox: (open?: boolean) => Rect | null;
};

/** 页面元素里量便签位置时用到的部分。marks 是这个元素对得上的选择器。 */
interface FakeElement {
  readonly marks: readonly string[];
  parentElement: FakeElement | null;
  readonly offsetWidth: number;
  readonly offsetHeight: number;
  getBoundingClientRect(): { x: number; y: number; width: number; height: number; right: number; bottom: number };
  contains(node: FakeElement): boolean;
  closest(selector: string): FakeElement | null;
  querySelectorAll(selector: string): FakeElement[];
  querySelector(selector: string): FakeElement | null;
  addEventListener(): void;
  removeEventListener(): void;
}

/** #hud 左上角在窗口里的位置。不放在原点，量到的框要减去它。 */
const HUD = { x: -200, y: -120 };

/** 一个元素。box 是它在 #hud 里的框。 */
function element(marks: readonly string[], box: Rect, children: readonly FakeElement[] = []): FakeElement {
  const x = HUD.x + box.x;
  const y = HUD.y + box.y;
  const matches = (node: FakeElement, selector: string): boolean => selector.split(', ').some((one) => node.marks.includes(one));
  const self: FakeElement = {
    marks,
    parentElement: null,
    offsetWidth: box.w,
    offsetHeight: box.h,
    getBoundingClientRect: () => ({ x, y, width: box.w, height: box.h, right: x + box.w, bottom: y + box.h }),
    contains: (node) => node === self || children.some((child) => child.contains(node)),
    closest: (selector) => (matches(self, selector) ? self : self.parentElement?.closest(selector) ?? null),
    querySelectorAll: (selector) => children.flatMap((child) => [...(matches(child, selector) ? [child] : []), ...child.querySelectorAll(selector)]),
    querySelector: (selector) => self.querySelectorAll(selector)[0] ?? null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  for (const child of children) child.parentElement = self;
  return self;
}

/** 便签排出来的大小，布局像素。 */
const NOTE = { w: 204, h: 90 };

/** 在 1280×720 的页面上贴一张便签，返回它在 #hud 里占的框。things 是页面上别的东西。 */
function stick(id: TipId, things: readonly FakeElement[]): Rect {
  const view = windowViewFor(1280, 720);
  windowView.value = view;
  tutorialView.value = { enabled: true, coach: null, notice: { id, text: '从菜单打开调度设置', queued: 0 }, topics: [], buyOnceAffordable: false };
  const note = element(['[data-part="tip"]'], { x: 0, y: 0, ...NOTE });
  element([], { x: 0, y: 0, w: view.width, h: view.height }, [...things, note]);
  tip.element = note;
  tip.place = null;
  const sticky = TipNote({ d: {} });
  sticky.type(sticky.props);
  expect(tip.place).not.toBeNull();
  return { x: tip.place!.left, y: tip.place!.top, w: NOTE.w * view.scale, h: NOTE.h * view.scale };
}

describe('便签贴在按钮旁边', () => {
  it('目标是纸条上的一个按钮时，同一张纸条里的其余按钮也让开', () => {
    // 右上角的倍速纸条一排按钮，它下面紧挨着小结小票：便签放不到菜单按钮下面，左边正是别的按钮
    const buttons = {
      pause: { x: 1000, y: 14, w: 52, h: 34 },
      x1: { x: 1056, y: 14, w: 40, h: 34 },
      x2: { x: 1100, y: 14, w: 40, h: 34 },
      x3: { x: 1144, y: 14, w: 40, h: 34 },
      menu: { x: 1192, y: 14, w: 70, h: 34 },
    };
    const receipt: Rect = { x: 1120, y: 90, w: 152, h: 420 };
    const speed = element(['.block', '[data-part="speed"]'], { x: 990, y: 8, w: 282, h: 46 },
      Object.entries(buttons).map(([name, box]) => element(['button', `[data-part="${name}"]`], box)));
    const note = stick('boardReady', [speed, element(['.block', '[data-part="ticket"]'], receipt)]);
    for (const [name, box] of Object.entries(buttons)) expect(rectsOverlap(note, box), name).toBe(false);
    expect(rectsOverlap(note, receipt)).toBe(false);
  });

  it('目标不在纸条上时没有别的按钮要让，照旧摆在目标下面', () => {
    const tag: Rect = { x: 500, y: 300, w: 160, h: 44 };
    const note = stick('openOffice', [element(['.tag', 'button', '[data-part="open-tag-1"]'], tag)]);
    expect(note.x).toBeCloseTo(tag.x + tag.w / 2 - note.w / 2, 9);
    // 离目标 10，再加便签歪着放多留的那一圈的一半
    expect(note.y).toBeCloseTo(tag.y + tag.h + 10 + 7 * (2 / 3), 9);
  });
});

describe('小卡量片区纸条', () => {
  it('量到的框相对 #hud，和小卡摆放用的坐标一致：窗口比最小尺寸小、页面滚动过时也对得上', () => {
    const box: Rect = { x: 280, y: 590, w: 508, h: 116 };
    const note = element(['[data-part="district-note"]'], box);
    element(['#hud'], { x: 0, y: 0, w: 1280, h: 720 }, [note]);
    vi.stubGlobal('document', { querySelector: (selector: string) => (note.marks.includes(selector) ? note : null) });
    noteBox.value = null;
    useNoteBox();
    expect(noteBox.value).toEqual(box);
    vi.unstubAllGlobals();
    noteBox.value = null;
  });
});
