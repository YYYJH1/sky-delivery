// 置顶小窗画面下方的一行文字：三级取法和先后，高峰里的准时数的口径，
// 小窗文档里带过去的字体和颜色，文字每秒最多改一次、没变不改，关掉再打开。窗口和文档用假的，不开浏览器。
import { describe, expect, it } from 'vitest';
import { BASE_COLORS, LOOK_NAMES, LOOK_VARIANTS } from '../src/content/palette.ts';
import { STR, fmt, peakName, stationNumeral } from '../src/content/strings.zh.ts';
import { DAY_STEPS, EVENING_WINDOW, NOON_WINDOW, PROMISE_STEPS, liveRows } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { miniStatus, peakScore } from '../src/ui/mini-status.ts';
import { MINI_MAP_HEIGHT, MINI_STATUS_HEIGHT, MINI_WIDTH, STATUS_INTERVAL_MS, miniStyle, openMiniWindow } from '../src/ui/mini-window.ts';
import type { MiniEnv } from '../src/ui/mini-window.ts';
import { clockText } from '../src/ui/schedule.ts';
import { eastContactLine, mealPackerLine, stationAttendantLine } from '../src/ui/staff.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, outcomeOrder, quietState } from './campaign-helpers.ts';
import { at, bookEast, eastStationWithFleet, fiveDistrictCity, officeStation, signGroupMeal } from './staff-helpers.ts';

const SPACE = '　';

describe('词表：小窗里一行文字的三种写法', () => {
  it('逐字核对，中间的空格是全角空格，第几天的写法和日程纸条相同', () => {
    const t = STR.cityLife;
    expect(fmt(t.miniStaff, { name: '林晓', status: `二号站专班${SPACE}2 架` })).toBe(`林晓${SPACE}二号站专班${SPACE}2 架`);
    expect(fmt(t.miniPeak, { peak: '午高峰', onTime: 7, total: 9 })).toBe(`午高峰${SPACE}准时 7/9`);
    expect(fmt(t.miniClock, { day: 3, time: '12:05' })).toBe(`第 3 天${SPACE}12:05`);
    expect(t.miniClock).toBe(STR.hud.schedule.dayTime);
  });
});

describe('其他时候：第几天和时刻', () => {
  it('没有人物状态也不在高峰里：写第几天和日程纸条上的时刻', () => {
    const state = quietState();
    expect(miniStatus(state)).toBe(`第 1 天${SPACE}9:30`);
    state.step = DAY_STEPS + 1800;
    expect(miniStatus(state)).toBe(`第 2 天${SPACE}${clockText(DAY_STEPS + 1800)}`);
    expect(miniStatus(state)).toBe(`第 2 天${SPACE}15:30`);
  });

  it('高峰的判定同日程纸条：下单时段一结束就不写高峰了，哪怕小票下面的结果还在', () => {
    const state = quietState();
    state.step = NOON_WINDOW.end - 1;
    expect(miniStatus(state)).toContain('午高峰');
    state.step = NOON_WINDOW.end;
    expect(liveRows(state)).not.toBeNull();
    expect(miniStatus(state)).toBe(`第 1 天${SPACE}${clockText(NOON_WINDOW.end)}`);
  });
});

describe('高峰进行中：高峰名和准时数', () => {
  /** 午高峰里已经有结果的订单：老街 3 张准时、1 张超时、1 张取消，写字楼区 2 张准时、1 张超时。写字楼区开通。 */
  function noonWithResults(): SimState {
    const state = quietState();
    campaignOf(state).districts[1]!.open = true;
    const base = NOON_WINDOW.start;
    for (let i = 0; i < 3; i++) outcomeOrder(state, { district: 0, tOrder: base + 10 + i, delivered: base + 10 + i + 200 });
    outcomeOrder(state, { district: 0, tOrder: base + 20, delivered: base + 20 + PROMISE_STEPS + 100 });
    outcomeOrder(state, { district: 0, tOrder: base + 25, cancelled: base + 125 });
    for (let i = 0; i < 2; i++) outcomeOrder(state, { district: 1, tOrder: base + 30 + i, delivered: base + 30 + i + 200 });
    outcomeOrder(state, { district: 1, tOrder: base + 40, delivered: base + 40 + PROMISE_STEPS + 100 });
    state.step = base + 600;
    return state;
  }

  it('准时数和总数是各片区已有结果的订单合起来：准时、超时、取消都在总数里', () => {
    const state = noonWithResults();
    expect(peakScore(state)).toEqual({ onTime: 5, total: 8 });
    expect(miniStatus(state)).toBe(`午高峰${SPACE}准时 5/8`);
  });

  it('和小票下面各片区的结果同一口径：把核心给出的各片区的数加起来', () => {
    const state = noonWithResults();
    const live = liveRows(state)!;
    expect(live.rows.map((row) => [row.onTime, row.late, row.cancelled])).toEqual([[3, 1, 1], [2, 1, 0]]);
    const onTime = live.rows.reduce((sum, row) => sum + row.onTime, 0);
    const total = live.rows.reduce((sum, row) => sum + row.onTime + row.late + row.cancelled, 0);
    expect(miniStatus(state)).toBe(fmt(STR.cityLife.miniPeak, { peak: peakName('noon'), onTime, total }));
  });

  it('还在路上、没到承诺时间的订单不算：现在说不上准时还是超时', () => {
    const state = noonWithResults();
    outcomeOrder(state, { district: 0, tOrder: state.step - 10 });
    expect(peakScore(state)).toEqual({ onTime: 5, total: 8 });
  });

  it('高峰刚开始还没有结果：准时 0/0', () => {
    const state = quietState();
    state.step = NOON_WINDOW.start;
    expect(miniStatus(state)).toBe(`午高峰${SPACE}准时 0/0`);
  });

  it('晚高峰写晚高峰，只数这一场里下单的订单，午高峰的不算', () => {
    const state = noonWithResults();
    outcomeOrder(state, { district: 0, tOrder: EVENING_WINDOW.start + 10, delivered: EVENING_WINDOW.start + 210 });
    state.step = EVENING_WINDOW.start + 300;
    expect(miniStatus(state)).toBe(`晚高峰${SPACE}准时 1/1`);
  });

  it('不在高峰里没有这个数', () => {
    const state = quietState();
    state.step = 100;
    expect(peakScore(state)).toBeNull();
  });
});

describe('人物有状态时先写人物，按林晓、何晴、孟川的先后', () => {
  /** 写字楼区有站，东站有站和两架飞机，约好了东站两班车。站前留机时林晓有状态，只是合用飞机时他没有。 */
  function trainDay(mode: 'trainShared' | 'trainStaged') {
    const state = fiveDistrictCity();
    officeStation(state);
    const station = eastStationWithFleet(state);
    const day = bookEast(state, mode, mode === 'trainStaged' ? station : undefined);
    return { state, day, station };
  }

  it('三个人都有状态：写林晓', () => {
    const { state, day } = trainDay('trainStaged');
    signGroupMeal(state);
    at(state, day, 0);
    const attendant = stationAttendantLine(state);
    expect(attendant).not.toBeNull();
    expect(mealPackerLine(state)).not.toBeNull();
    expect(eastContactLine(state)).not.toBeNull();
    expect(miniStatus(state)).toBe(`${STR.staff.stationAttendantName}${SPACE}${attendant}`);
  });

  it('林晓没有状态、何晴有：写何晴', () => {
    const { state, day } = trainDay('trainShared');
    signGroupMeal(state);
    at(state, day, 0);
    expect(stationAttendantLine(state)).toBeNull();
    expect(mealPackerLine(state)).not.toBeNull();
    expect(eastContactLine(state)).not.toBeNull();
    expect(miniStatus(state)).toBe(`${STR.staff.mealPackerName}${SPACE}${mealPackerLine(state)}`);
  });

  it('林晓和何晴都没有状态、孟川有：写孟川', () => {
    const { state, day } = trainDay('trainShared');
    at(state, day, 0);
    expect(stationAttendantLine(state)).toBeNull();
    expect(mealPackerLine(state)).toBeNull();
    expect(miniStatus(state)).toBe(`${STR.staff.eastContactName}${SPACE}14:45、15:15 两班车，各 4 单`);
    expect(miniStatus(state)).toBe(`${STR.staff.eastContactName}${SPACE}${eastContactLine(state)}`);
  });

  it('人物的状态排在高峰的准时数前面：午高峰里孟川有话就写孟川', () => {
    const { state, day } = trainDay('trainShared');
    at(state, day, NOON_WINDOW.start + 100);
    expect(miniStatus(state)).toBe(`${STR.staff.eastContactName}${SPACE}${eastContactLine(state)}`);
  });

  it('人物都没有话了才轮到高峰和时刻：第二班车到站之后、结算之前孟川没有话', () => {
    const { state, day } = trainDay('trainShared');
    at(state, day, 1800);
    expect(eastContactLine(state)).toBeNull();
    expect(miniStatus(state)).toBe(`第 ${day + 1} 天${SPACE}${clockText(1800)}`);
  });

  it('刷新读档之后：同一个状态写同一行字，人物、高峰和时刻三种情形都一样', () => {
    const reloaded = (state: SimState): SimState => {
      const saved = serializeSave(state, 0);
      if (!saved.ok) throw new Error(saved.reason.message);
      const loaded = parseSave(saved.text);
      if (!loaded.ok) throw new Error(loaded.reason.message);
      return loaded.state;
    };
    const { state, day } = trainDay('trainStaged');
    at(state, day, 0);
    expect(miniStatus(state)).toContain(STR.staff.stationAttendantName);
    expect(miniStatus(reloaded(state))).toBe(miniStatus(state));
    const peak = quietState();
    peak.step = NOON_WINDOW.start + 100;
    outcomeOrder(peak, { district: 0, tOrder: NOON_WINDOW.start + 10, delivered: NOON_WINDOW.start + 210 });
    expect(miniStatus(peak)).toBe(`午高峰${SPACE}准时 1/1`);
    expect(miniStatus(reloaded(peak))).toBe(miniStatus(peak));
    const quiet = quietState();
    quiet.step = DAY_STEPS + 4000;
    expect(miniStatus(reloaded(quiet))).toBe(miniStatus(quiet));
  });

  it('站号用汉字：林晓的话里写着二号站这样的叫法', () => {
    const { state, day, station } = trainDay('trainStaged');
    at(state, day, 0);
    expect(miniStatus(state)).toContain(`${stationNumeral(station + 1)}号站`);
  });
});

// ---- 小窗文档 ----

/** 假的文档节点：记下子节点、属性，和文字被写了几次。 */
class FakeNode {
  readonly children: FakeNode[] = [];
  readonly attributes = new Map<string, string>();
  readonly drawn: [number, number][] = [];
  className = '';
  rel = '';
  href = '';
  lang = '';
  width = 0;
  height = 0;
  textWrites = 0;
  readonly tag: string;
  private text = '';

  constructor(tag: string) {
    this.tag = tag;
  }

  get textContent(): string {
    return this.text;
  }

  set textContent(value: string) {
    this.text = value;
    this.textWrites += 1;
  }

  append(...nodes: FakeNode[]): void {
    this.children.push(...nodes);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getContext(): { drawImage(image: unknown, x: number, y: number, w: number, h: number): void } {
    return { drawImage: (_image, _x, _y, w, h) => void this.drawn.push([w, h]) };
  }
}

class FakeDocument {
  title = '';
  readonly documentElement = new FakeNode('html');
  readonly head = new FakeNode('head');
  readonly body = new FakeNode('body');

  createElement(tag: string): FakeNode {
    return new FakeNode(tag);
  }
}

class FakePopup {
  readonly document = new FakeDocument();
  closed = false;
  innerWidth = 480;
  innerHeight = 300;
  devicePixelRatio = 1;
  private readonly listeners = new Map<string, (() => void)[]>();

  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  focus(): void {}

  requestAnimationFrame(): number {
    return 1;
  }

  cancelAnimationFrame(): void {}

  /** 关掉小窗：页面隐藏事件只发给还没触发过的监听。 */
  close(): void {
    this.closed = true;
    for (const listener of this.listeners.get('pagehide') ?? []) listener();
    this.listeners.delete('pagehide');
  }
}

const FONT_SHEET = 'https://example.test/game/fonts/fonts.css';
const FONT_FAMILY = 'SkyPixel, "Noto Sans CJK SC", sans-serif';

async function openFake(onClose: () => void = () => undefined) {
  const popup = new FakePopup();
  const sizes: { width: number; height: number }[] = [];
  const env: MiniEnv = {
    host: { requestWindow: async (size) => { sizes.push(size); return popup; } },
    fontSheet: FONT_SHEET,
    fontFamily: FONT_FAMILY,
  };
  const mini = await openMiniWindow('楼顶外卖站', onClose, env);
  const [sheet, style] = popup.document.head.children as [FakeNode, FakeNode];
  const [canvas, line] = popup.document.body.children as [FakeNode, FakeNode];
  return { popup, sizes, mini, sheet, style, canvas, line };
}

/** 两个颜色的对比度，WCAG 的算法，十六进制写法。 */
function contrast(a: string, b: string): number {
  const light = (hex: string): number => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('小窗文档里带过去的字体和颜色', () => {
  it('窗口比地图画面高出文字一行，文档里有地图画布和这一行文字', async () => {
    const { sizes, popup, canvas, line } = await openFake();
    expect(sizes).toEqual([{ width: MINI_WIDTH, height: MINI_MAP_HEIGHT + MINI_STATUS_HEIGHT }]);
    expect(popup.document.title).toBe('楼顶外卖站');
    expect(popup.document.documentElement.lang).toBe('zh-CN');
    expect([canvas.tag, line.tag]).toEqual(['canvas', 'div']);
    expect(line.className).toBe('status');
    expect(line.attributes.get('data-part')).toBe('mini-status');
    expect(line.textContent).toBe('');
  });

  it('点阵字体的样式表按主页面里那一份的完整地址引用，字体族取自主页面', async () => {
    const { sheet, style } = await openFake();
    expect(sheet.tag).toBe('link');
    expect([sheet.rel, sheet.href]).toEqual(['stylesheet', FONT_SHEET]);
    expect(style.textContent).toContain(`font: 12px/18px ${FONT_FAMILY}`);
    expect(style.textContent).toContain('font-size: 24px');
  });

  it('底色是小票白，字是热敏黑，颜色都取自色表', async () => {
    const { style } = await openFake();
    expect(style.textContent).toBe(miniStyle(FONT_FAMILY));
    expect(style.textContent).toContain(`background: ${BASE_COLORS.slip}`);
    expect(style.textContent).toContain(`color: ${BASE_COLORS.therm}`);
  });

  it('白天和夜间都看得清：这两个颜色在四种状态下不变，对比度很高', () => {
    for (const look of LOOK_NAMES) {
      expect(Object.keys(LOOK_VARIANTS[look])).not.toContain('slip');
      expect(Object.keys(LOOK_VARIANTS[look])).not.toContain('therm');
    }
    expect(contrast(BASE_COLORS.therm, BASE_COLORS.slip)).toBeGreaterThan(12);
  });

  it('没有画中画入口时打不开', async () => {
    const env: MiniEnv = { host: undefined, fontSheet: FONT_SHEET, fontFamily: FONT_FAMILY };
    await expect(openMiniWindow('楼顶外卖站', () => undefined, env)).rejects.toThrow('unavailable');
  });
});

describe('画面照常复制，加了文字一行也不受影响', () => {
  it('画布按窗口宽度和设备像素比取大小，高度跟着地图画面的比例', async () => {
    const { popup, mini, canvas } = await openFake();
    const source = { width: 1920, height: 1080 };
    mini.draw(source);
    expect([canvas.width, canvas.height]).toEqual([480, 270]);
    popup.devicePixelRatio = 2;
    mini.draw(source);
    expect([canvas.width, canvas.height]).toEqual([960, 540]);
    expect(canvas.drawn).toEqual([[480, 270], [960, 540]]);
  });

  it('地图画布还没画出来（宽高为 0）或者小窗已经关了，不画', async () => {
    const { popup, mini, canvas } = await openFake();
    mini.draw({ width: 0, height: 0 });
    popup.close();
    mini.draw({ width: 1920, height: 1080 });
    expect(canvas.drawn).toEqual([]);
  });
});

describe('文字每秒最多改一次，没变不改', () => {
  it('第一次马上写；不满一秒不读也不改；满一秒读一次，文字变了才改 DOM', async () => {
    const { mini, line } = await openFake();
    let current = `第 1 天${SPACE}9:30`;
    let reads = 0;
    const read = (): string => {
      reads += 1;
      return current;
    };
    const T = 50_000;
    mini.status(read, T);
    expect([reads, line.textWrites, line.textContent]).toEqual([1, 1, current]);

    current = `第 1 天${SPACE}9:40`;
    mini.status(read, T + 16);
    mini.status(read, T + STATUS_INTERVAL_MS - 1);
    expect([reads, line.textWrites, line.textContent]).toEqual([1, 1, `第 1 天${SPACE}9:30`]);

    mini.status(read, T + STATUS_INTERVAL_MS);
    expect([reads, line.textWrites, line.textContent]).toEqual([2, 2, current]);

    // 满一秒读到的文字和现在显示的一样：不动 DOM
    mini.status(read, T + 2 * STATUS_INTERVAL_MS);
    expect([reads, line.textWrites]).toEqual([3, 2]);
    // 间隔从上一次检查算起，每一秒最多一次
    mini.status(read, T + 2 * STATUS_INTERVAL_MS + 999);
    expect(reads).toBe(3);
  });

  it('一秒里帧再多，DOM 也只改一次：60 帧一秒，文字每帧都在变', async () => {
    const { mini, line } = await openFake();
    let n = 0;
    const read = (): string => `第 1 天${SPACE}${n++}`;
    for (let frame = 0; frame < 180; frame++) mini.status(read, 10_000 + (frame * 1000) / 60);
    // 三秒共 180 帧，检查的时刻是 0、1000、2000 毫秒
    expect(line.textWrites).toBe(3);
  });

  it('游戏暂停（文字不变）时一次也不改', async () => {
    const { mini, line } = await openFake();
    const read = (): string => `第 1 天${SPACE}9:30`;
    for (let second = 0; second < 10; second++) mini.status(read, second * 1000);
    expect(line.textWrites).toBe(1);
  });

  it('小窗关掉之后不再读、不再改', async () => {
    const { popup, mini, line } = await openFake();
    let reads = 0;
    const read = (): string => {
      reads += 1;
      return '字';
    };
    mini.status(read, 0);
    popup.close();
    mini.status(read, 5000);
    expect([reads, line.textWrites]).toEqual([1, 1]);
  });
});

describe('关掉再打开', () => {
  it('小窗关掉时通知页面一次；再打开是全新的一行，马上写，不沿用上一次的时间', async () => {
    let closed = 0;
    const first = await openFake(() => void (closed += 1));
    first.mini.status(() => '甲', 100_000);
    expect(first.line.textContent).toBe('甲');
    first.popup.close();
    first.popup.close();
    expect(closed).toBe(1);

    const second = await openFake();
    expect(second.line.textContent).toBe('');
    // 新小窗的时间戳比上一个小也照写
    second.mini.status(() => '乙', 5);
    expect(second.line.textContent).toBe('乙');
    expect(second.line.textWrites).toBe(1);
  });
});
