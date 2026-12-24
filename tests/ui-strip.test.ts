// 窄条界面：什么形状的窗口算窄条，字多大，镜头对着哪里、挪到头停在哪里，右栏放什么，换窗口时带过来什么。
import { describe, expect, it } from 'vitest';
import { STRIP_LEFT, STRIP_REACH, STRIP_RIGHT, clampFocus, isStrip, panFocus, stripBody, stripCamera, stripCover, stripPane, stripScale } from '../src/ui/strip.ts';
import type { StripFacts, StripWindow } from '../src/ui/strip.ts';
import { MAP_PLAN, contentFor, stationsCenter } from '../src/ui/map-state.ts';
import { windowViewFor } from '../src/ui/state.ts';
import { newCampaign } from '../src/ui/boot.ts';
import { takeResume } from '../src/ui/desktop.ts';
import { FakeTab } from './fake-tab.ts';
import { screenToBoard } from '../src/render/camera.ts';

const WINDOWS: readonly StripWindow[] = [
  { width: 1920, height: 268, dpr: 1 },
  { width: 1280, height: 220, dpr: 1.5 },
  { width: 1536, height: 220, dpr: 1.25 },
  { width: 2560, height: 362, dpr: 1.5 },
  { width: 1920, height: 440, dpr: 1 },
  { width: 1024, height: 220, dpr: 1 },
];
/** 原城先开老街，再开写字楼区，再开大学城。 */
const CONTENTS = [contentFor([true, false, false]), contentFor([true, true, false]), contentFor([true, true, true])];

describe('窗口的形状', () => {
  it('又宽又矮才算窄条。平常的窗口、手机横屏、竖屏、压得太窄的窗口都不算', () => {
    for (const [w, h] of [[1920, 268], [1280, 220], [2560, 440], [1200, 459]] as const) expect(isStrip(w, h), `${w}×${h}`).toBe(true);
    for (const [w, h] of [[1280, 720], [1920, 1080], [1920, 460], [932, 370], [844, 390], [390, 844], [1000, 430], [960, 540]] as const) expect(isStrip(w, h), `${w}×${h}`).toBe(false);
  });

  it('桌面版贴在屏幕底边的窗口一定是窄条，竖着放的窄屏幕上也是', () => {
    expect(windowViewFor(720, 300, true)).toEqual({ width: 720, height: 300, scale: stripScale(300), strip: true });
    expect(windowViewFor(1080, 440, true).strip).toBe(true);
  });

  it('字只跟着窄条的高度缩放：最矮的窄条里 15 像素的字也不小于 12，两栏加起来给地图留得下一半', () => {
    expect(stripScale(270)).toBe(1);
    expect(15 * stripScale(220)).toBeGreaterThan(12);
    expect(stripScale(440)).toBeCloseTo(1.63, 2);
    for (const { width, height } of WINDOWS) {
      const s = stripScale(height);
      // 按设计尺寸算，每种高度下都有 265 以上可用
      expect(height / s, `${width}×${height}`).toBeGreaterThan(265);
      expect((STRIP_LEFT + STRIP_RIGHT) * s, `${width}×${height}`).toBeLessThan(width * 0.52);
    }
  });
});

describe('窄条的镜头', () => {
  it('缩放只跟窗口高度有关，上下看见 640 高的一段，中心落在两栏中间', () => {
    const content = CONTENTS[2] as (typeof CONTENTS)[number];
    for (const view of WINDOWS) {
      const pane = stripPane(stripScale(view.height), { x: content.x + content.w / 2, y: content.y + content.h / 2 });
      const camera = stripCamera(content, view, pane);
      expect(camera.scale).toBeCloseTo(view.height / STRIP_REACH, 9);
      const seen = screenToBoard(camera, pane.left + (view.width - pane.left - pane.right) / 2, view.height / 2);
      expect(seen.x).toBeCloseTo(content.x + content.w / 2, -1);
      expect(seen.y).toBeCloseTo(content.y + content.h / 2, -1);
    }
  });

  it('对着哪里都不会把地图挪出去：地图比看得见的一段大时边贴着边，小的方向居中', () => {
    for (const content of CONTENTS) {
      for (const view of WINDOWS) {
        for (const focus of [{ x: -1e6, y: -1e6 }, { x: 1e6, y: 1e6 }, { x: 0, y: 1e6 }]) {
          const pane = stripPane(stripScale(view.height), focus);
          const camera = stripCamera(content, view, pane);
          const a = screenToBoard(camera, pane.left, 0);
          const b = screenToBoard(camera, view.width - pane.right, view.height);
          const slack = 2 / camera.scale;
          for (const [low, high, start, size] of [[a.x, b.x, content.x, content.w], [a.y, b.y, content.y, content.h]] as const) {
            if (size > high - low) {
              expect(low).toBeGreaterThanOrEqual(start - slack);
              expect(high).toBeLessThanOrEqual(start + size + slack);
            } else {
              expect((low + high) / 2).toBeCloseTo(start + size / 2, -1);
            }
          }
        }
      }
    }
  });

  it('滚轮和拖动：地图跟着手挪同样多的像素，挪到头就停，再往回拖马上动', () => {
    const content = CONTENTS[2] as (typeof CONTENTS)[number];
    const view = WINDOWS[0] as StripWindow;
    const pane = stripPane(stripScale(view.height), { x: content.x + content.w / 2, y: content.y + content.h / 2 });
    const before = stripCamera(content, view, pane);
    const after = stripCamera(content, view, { ...pane, focus: panFocus(content, view, pane, 0, -50) });
    expect(after.y - before.y).toBeCloseTo(-50, 0);
    const far = panFocus(content, view, pane, 0, -9999);
    expect(far).toEqual(clampFocus(content, view, { ...pane, focus: { x: pane.focus.x, y: 1e6 } }));
    const back = panFocus(content, view, { ...pane, focus: far }, 0, 30);
    expect(far.y - back.y).toBeCloseTo(30 / before.scale, 6);
  });

  it('底层一次铺够：镜头挪到哪里，窗口看见的都在铺好的一块里', () => {
    for (const content of CONTENTS) {
      for (const view of WINDOWS) {
        const pane = stripPane(stripScale(view.height), { x: 0, y: 0 });
        const cover = stripCover(content, view, pane);
        for (const fx of [0, 0.3, 1]) {
          for (const fy of [0, 0.6, 1]) {
            const camera = stripCamera(content, view, { ...pane, focus: { x: content.x + content.w * fx, y: content.y + content.h * fy } });
            const a = screenToBoard(camera, 0, 0);
            const b = screenToBoard(camera, view.width, view.height);
            expect(a.x).toBeGreaterThanOrEqual(cover.x - 1e-6);
            expect(a.y).toBeGreaterThanOrEqual(cover.y - 1e-6);
            expect(b.x).toBeLessThanOrEqual(cover.x + cover.w + 1e-6);
            expect(b.y).toBeLessThanOrEqual(cover.y + cover.h + 1e-6);
          }
        }
      }
    }
  });
});

describe('镜头开局对着哪里', () => {
  it('对着还在用的站点的中心，退回的站点不算，一座也没有时对着第一个片区的中心', () => {
    const { board, districts } = MAP_PLAN;
    const state = newCampaign(42, 'original');
    const first = state.stations[0];
    const home = districts[0];
    if (first === undefined || home === undefined) throw new Error('the new career has no station');
    expect(stationsCenter(state, board)).toEqual(board.toBoard(first.x, first.y));
    state.stations.push({ ...first, id: 1, x: first.x + 200, y: first.y - 80 });
    const middle = board.toBoard(first.x + 100, first.y - 40);
    expect(stationsCenter(state, board).x).toBeCloseTo(middle.x, 9);
    expect(stationsCenter(state, board).y).toBeCloseTo(middle.y, 9);
    for (const station of state.stations) station.removed = true;
    expect(stationsCenter(state, board)).toEqual(board.toBoard(home.x + home.w / 2, home.y + home.h / 2));
  });
});

describe('右栏一次只放一样', () => {
  const NONE: StripFacts = { title: false, elsewhere: false, demoEnd: false, picked: false, dayEnd: false, opening: false, live: false, summary: false, shop: false };
  const ORDER = [['title', 'title'], ['elsewhere', 'elsewhere'], ['demoEnd', 'demoEnd'], ['picked', 'station'], ['dayEnd', 'dayEnd'], ['opening', 'opening'], ['live', 'live'], ['summary', 'summary'], ['shop', 'station']] as const;

  it('标题画面排最前，然后是窄条里画不下的一页、试玩结束、点开的站点、日结、开局要自己点的订单、高峰、小结、可以购买的几项。都没有时写怎么看地图', () => {
    expect(stripBody(NONE)).toBe('idle');
    ORDER.forEach(([key, body], i) => {
      // 排在后面的几样同时成立，放的也是它
      const facts: StripFacts = { ...NONE, ...Object.fromEntries(ORDER.slice(i).map(([name]) => [name, true])) };
      expect(stripBody(facts), key).toBe(body);
    });
  });
});

describe('换窗口带过来的暂停和倍速', () => {
  const view = { docked: true, resume: { paused: true, speed: 3 } };

  it('每个窗口只用一次：同一个窗口里换语言、读档重新载入时不再按它跳过标题画面', () => {
    const tab = new FakeTab();
    expect(takeResume(view, tab)).toEqual({ paused: true, speed: 3 });
    expect(takeResume(view, tab)).toBeNull();
    // 新窗口的标签页存储是空的
    expect(takeResume(view, new FakeTab())).toEqual({ paused: true, speed: 3 });
  });

  it('网页、旧版外壳、刚打开程序的窗口都没有可带的，也不留标记', () => {
    const tab = new FakeTab();
    expect(takeResume(undefined, tab)).toBeNull();
    expect(takeResume({ docked: true, resume: null }, tab)).toBeNull();
    expect(tab.items.size).toBe(0);
  });

  it('倍速只认 1、2、3，标签页存储用不了时照样接着玩', () => {
    expect(takeResume({ docked: false, resume: { paused: false, speed: 7 } }, undefined)).toEqual({ paused: false, speed: 1 });
    const blocked = new FakeTab();
    blocked.failGet = true;
    expect(takeResume(view, blocked)).toEqual({ paused: true, speed: 3 });
  });
});
