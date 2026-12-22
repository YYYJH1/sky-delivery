// 日程纸条的时刻换算：一天 3600 步对应 9:30 到 21:30，两个高峰各占一段，标记按步数摆。
import { describe, expect, it } from 'vitest';
import { STR } from '../src/content/strings.zh.ts';
import { BUSINESS_EXPANSION_V1, BUSINESS_LINES, BUSY_SEGMENTS, CROSS_DISTRICT_LINE, DAY_STEPS, EVENING_WINDOW, EXPRESS_LINE, LARGE_ORDER_LINE, NOON_WINDOW, SUMMARY_DELAY, southFairRules } from '../src/core/index.ts';
import {
  BAND_NAME_GAP,
  BUSY_OPACITY_MAX,
  BUSY_OPACITY_MIN,
  DAY_LENGTH_MINUTES,
  DAY_START_MINUTES,
  PEAK_BANDS,
  TICK_MARKS,
  activePeak,
  airspaceNameLeft,
  airspaceNamePlace,
  busyCells,
  busyOpacity,
  centeredNameSpan,
  clockText,
  dayFraction,
  dayNumber,
  lowerNameLefts,
  minuteOfDay,
  nameWidth,
} from '../src/ui/schedule.ts';
import type { LowerName, NameSpan } from '../src/ui/schedule.ts';

describe('游戏内时刻', () => {
  it('一天从 9:30 开始，到 21:30 结束，一天 720 分钟', () => {
    expect(DAY_START_MINUTES).toBe(570);
    expect(DAY_LENGTH_MINUTES).toBe(720);
    expect(clockText(0)).toBe('9:30');
  });

  it('每秒 10 步，每秒走 2 个游戏分钟，每 5 步走 1 分钟', () => {
    expect(clockText(4)).toBe('9:30');
    expect(clockText(5)).toBe('9:31');
    expect(clockText(10)).toBe('9:32');
    expect(clockText(300)).toBe('10:30');
    expect(clockText(1800)).toBe('15:30');
  });

  it('两个高峰的起止时刻：午高峰 11:30 到 14:30，晚高峰 16:40 到 19:50', () => {
    expect(clockText(NOON_WINDOW.start)).toBe('11:30');
    expect(clockText(NOON_WINDOW.end)).toBe('14:30');
    expect(clockText(EVENING_WINDOW.start)).toBe('16:40');
    expect(clockText(EVENING_WINDOW.end)).toBe('19:50');
  });

  it('一天的最后一步是 21:29，下一步是第二天的 9:30', () => {
    expect(clockText(DAY_STEPS - 1)).toBe('21:29');
    expect(clockText(DAY_STEPS)).toBe('9:30');
    expect(dayNumber(DAY_STEPS - 1)).toBe(1);
    expect(dayNumber(DAY_STEPS)).toBe(2);
  });

  it('分钟补零，小时不补零', () => {
    expect(clockText(5 * 35)).toBe('10:05');
    expect(clockText(5 * 31)).toBe('10:01');
    expect(clockText(0)).toBe('9:30');
  });

  it('第几天从 1 数起，每 3600 步加一天', () => {
    expect([0, 3599, 3600, 7199, 7200, 10800].map(dayNumber)).toEqual([1, 1, 2, 2, 3, 4]);
  });

  it('当天过去的分钟数，0 到 719', () => {
    expect(minuteOfDay(0)).toBe(0);
    expect(minuteOfDay(DAY_STEPS - 1)).toBe(719);
    expect(minuteOfDay(DAY_STEPS)).toBe(0);
    expect(minuteOfDay(DAY_STEPS + 1500)).toBe(300);
  });
});

describe('纸条上的位置', () => {
  it('当前时刻的位置是当天已走步数占 3600 的比例，不含 1', () => {
    expect(dayFraction(0)).toBe(0);
    expect(dayFraction(1800)).toBe(0.5);
    expect(dayFraction(DAY_STEPS - 1)).toBeLessThan(1);
    expect(dayFraction(DAY_STEPS)).toBe(0);
    expect(dayFraction(DAY_STEPS + 900)).toBe(0.25);
  });

  it('两个高峰的位置取自核心的窗口', () => {
    expect(PEAK_BANDS.map((b) => b.key)).toEqual(['noon', 'evening']);
    expect(PEAK_BANDS[0]).toEqual({ key: 'noon', from: 600 / 3600, to: 1500 / 3600 });
    expect(PEAK_BANDS[1]).toEqual({ key: 'evening', from: 2150 / 3600, to: 3100 / 3600 });
    for (const band of PEAK_BANDS) {
      expect(band.from).toBeGreaterThan(0);
      expect(band.to).toBeLessThan(1);
      expect(band.from).toBeLessThan(band.to);
    }
    expect(PEAK_BANDS[0]!.to).toBeLessThan(PEAK_BANDS[1]!.from);
  });

  it('刻度每两个小时一格，从 10 点到 20 点，位置与时刻对得上', () => {
    expect(TICK_MARKS.map((t) => t.hour)).toEqual([10, 12, 14, 16, 18, 20]);
    for (const t of TICK_MARKS) {
      const minute = Math.round(t.at * DAY_LENGTH_MINUTES);
      expect(Math.floor((DAY_START_MINUTES + minute) / 60)).toBe(t.hour);
      expect((DAY_START_MINUTES + minute) % 60).toBe(0);
    }
  });

  it('小结在高峰结束 30 秒后生成，晚高峰的小结还在一天之内', () => {
    expect(EVENING_WINDOW.end + SUMMARY_DELAY).toBeLessThan(DAY_STEPS);
  });
});

describe('当前在哪个高峰', () => {
  it('午高峰是 [600, 1500)，晚高峰是 [2150, 3100)，两端含起不含止', () => {
    expect([0, 599].map(activePeak)).toEqual([null, null]);
    expect([600, 1499].map(activePeak)).toEqual(['noon', 'noon']);
    expect([1500, 2149].map(activePeak)).toEqual([null, null]);
    expect([2150, 3099].map(activePeak)).toEqual(['evening', 'evening']);
    expect([3100, 3599].map(activePeak)).toEqual([null, null]);
  });

  it('第二天同样', () => {
    expect(activePeak(DAY_STEPS + 700)).toBe('noon');
    expect(activePeak(DAY_STEPS + 2200)).toBe('evening');
    expect(activePeak(DAY_STEPS + 100)).toBeNull();
  });
});

describe('运力占用带', () => {
  const flat = (value: number): number[] => new Array<number>(BUSY_SEGMENTS).fill(value);

  it('24 格，铺满整条时间轴：第一格从 0 开始，最后一格到 1 结束，首尾相接', () => {
    const cells = busyCells(flat(50)) ?? [];
    expect(cells).toHaveLength(24);
    expect(cells[0]?.from).toBe(0);
    expect(cells[23]?.to).toBe(1);
    cells.forEach((cell, i) => {
      expect(cell.to).toBeGreaterThan(cell.from);
      if (i > 0) expect(cell.from).toBe(cells[i - 1]?.to);
    });
  });

  it('每格 150 步，也就是 30 个游戏分钟：第 i 格从游戏时钟 9:30 加 30i 分钟开始', () => {
    const cells = busyCells(flat(0)) ?? [];
    cells.forEach((cell, i) => {
      expect(cell.from).toBeCloseTo((i * 150) / DAY_STEPS, 12);
      expect(clockText(i * 150)).toBe(clockText(Math.round(cell.from * DAY_STEPS)));
    });
    expect(clockText(0)).toBe('9:30');
    expect(clockText(150)).toBe('10:00');
    expect(clockText(23 * 150)).toBe('21:00');
  });

  it('与刻度对齐：每个整点刻度（10 点到 20 点）正好是某一格的起点，位置用同一个比例', () => {
    const cells = busyCells(flat(0)) ?? [];
    for (const tick of TICK_MARKS) {
      expect(cells.some((c) => Math.abs(c.from - tick.at) < 1e-12), `${tick.hour} 点`).toBe(true);
    }
  });

  it('与高峰区段对齐：午高峰的起止（11:30 和 14:30）正好是格的边界，晚高峰在第 15 格里面', () => {
    const cells = busyCells(flat(0)) ?? [];
    const noon = PEAK_BANDS[0]!;
    expect(cells.some((c) => Math.abs(c.from - noon.from) < 1e-12)).toBe(true);
    expect(cells.some((c) => Math.abs(c.from - noon.to) < 1e-12)).toBe(true);
    const evening = PEAK_BANDS[1]!;
    const start = cells.find((c) => c.from <= evening.from && evening.from < c.to);
    expect(start).toBe(cells[14]); // 16:40 在第 15 格（16:30 到 17:00）里
  });

  it('每格的占用百分数照记录里的，取整后限制在 0 到 100', () => {
    const values = [0, 7, 50, 99, 100, 120, -4, 33.9, ...flat(1).slice(8)];
    const cells = busyCells(values) ?? [];
    expect(cells.slice(0, 8).map((c) => c.pct)).toEqual([0, 7, 50, 99, 100, 100, 0, 33]);
  });

  it('深浅按占用百分数：越多越深，0 最淡，100 最深，都在 10% 到 55% 之内', () => {
    expect(BUSY_OPACITY_MIN).toBe(0.1);
    expect(BUSY_OPACITY_MAX).toBe(0.55);
    expect(busyOpacity(0)).toBe(BUSY_OPACITY_MIN);
    expect(busyOpacity(100)).toBe(BUSY_OPACITY_MAX);
    expect(busyOpacity(50)).toBeCloseTo((BUSY_OPACITY_MIN + BUSY_OPACITY_MAX) / 2, 3);
    let last = -1;
    for (let pct = 0; pct <= 100; pct++) {
      const opacity = busyOpacity(pct);
      expect(opacity).toBeGreaterThanOrEqual(BUSY_OPACITY_MIN);
      expect(opacity).toBeLessThanOrEqual(BUSY_OPACITY_MAX);
      expect(opacity).toBeGreaterThanOrEqual(last);
      last = opacity;
    }
    expect(busyOpacity(-20)).toBe(BUSY_OPACITY_MIN);
    expect(busyOpacity(400)).toBe(BUSY_OPACITY_MAX);
    expect(busyOpacity(Number.NaN)).toBe(BUSY_OPACITY_MIN);
  });

  it('格里带着涂色的不透明度：占用多的格比占用少的格深', () => {
    const cells = busyCells([...flat(10).slice(0, 12), ...flat(90).slice(12)]) ?? [];
    expect(cells[0]?.opacity).toBe(busyOpacity(10));
    expect(cells[23]?.opacity).toBe(busyOpacity(90));
    expect((cells[23]?.opacity ?? 0) > (cells[0]?.opacity ?? 1)).toBe(true);
  });

  it('没有占用数（旧存档的记录，还没有日结）或者个数不是 24：不画这条带', () => {
    expect(busyCells(null)).toBeNull();
    expect(busyCells([])).toBeNull();
    expect(busyCells(flat(10).slice(1))).toBeNull();
    expect(busyCells([...flat(10), 10])).toBeNull();
  });
});

describe('时间轴上方的段名：限飞段名不压别的段名', () => {
  const WIDTH = 520;
  const peakNames = PEAK_BANDS.map((band) => centeredNameSpan(((band.from + band.to) / 2) * WIDTH, band.key === 'noon' ? '午高峰' : '晚高峰'));
  /** 限飞时段 [start, end) 在纸条上的中心。 */
  const centerOf = (start: number, end: number): number => (((start + end) / 2) / DAY_STEPS) * WIDTH;
  const overlaps = (left: number, text: string): boolean => peakNames.some((other) => left < other.to + BAND_NAME_GAP && left + nameWidth(text) + BAND_NAME_GAP > other.from);
  /** 放得下时段名的左端。没有空位时让测试失败。 */
  const leftOf = (center: number, text: string, taken: readonly NameSpan[]): number => {
    const left = airspaceNameLeft(center, text, taken, WIDTH);
    if (left === null) throw new Error(`「${text}」在这一行里没有空位`);
    return left;
  };

  it('一个字 14 宽，段名居中时左右各一半', () => {
    expect(nameWidth('夜市限飞')).toBe(56);
    expect(nameWidth('晚高峰')).toBe(42);
    expect(centeredNameSpan(100, '晚高峰')).toEqual({ from: 79, to: 121 });
  });

  it('山城夜市限飞（第 2500 到 2800 步）落在晚高峰里：段名挪到「晚高峰」的右边，隔一个字宽，不压它', () => {
    const left = leftOf(centerOf(2500, 2800), '夜市限飞', peakNames);
    const evening = peakNames[1]!;
    expect(left).toBeCloseTo(evening.to + BAND_NAME_GAP, 6);
    expect(overlaps(left, '夜市限飞')).toBe(false);
    expect(left + nameWidth('夜市限飞')).toBeLessThanOrEqual(WIDTH);
  });

  it('时段落在别的段名附近时同样不压：午高峰里的限飞也挪开', () => {
    const left = leftOf(centerOf(800, 1100), '广场限飞', peakNames);
    expect(overlaps(left, '广场限飞')).toBe(false);
  });

  it('离所有段名都远时正对着时段写，段名的中心就是时段的中心', () => {
    const center = centerOf(1700, 1900);
    const left = leftOf(center, '夜市限飞', peakNames);
    expect(left + nameWidth('夜市限飞') / 2).toBeCloseTo(center, 6);
  });

  it('时段靠近纸条右端时不超出纸条', () => {
    const left = leftOf(WIDTH - 5, '夜市限飞', []);
    expect(left).toBe(WIDTH - nameWidth('夜市限飞'));
  });

  it('右边放不下时挪到左边', () => {
    const wide = [{ from: 300, to: 520 }];
    const left = leftOf(480, '夜市限飞', wide);
    expect(left + nameWidth('夜市限飞') + BAND_NAME_GAP).toBeLessThanOrEqual(300);
  });

  it('两边都放不下时没有位置：返回 null', () => {
    const full = [{ from: 0, to: 520 }];
    expect(airspaceNameLeft(100, '夜市限飞', full, WIDTH)).toBeNull();
    expect(airspaceNameLeft(WIDTH - 5, '夜市限飞', full, WIDTH)).toBeNull();
  });
});

describe('限飞段名的全名和短名', () => {
  const WIDTH = 520;
  const NAMES = { full: '夜市限飞', short: '限飞' } as const;
  const centerOf = (start: number, end: number): number => (((start + end) / 2) / DAY_STEPS) * WIDTH;
  /** 午、晚高峰的段名，居中在各自的区段上。 */
  const peakNames = PEAK_BANDS.map((band) => centeredNameSpan(((band.from + band.to) / 2) * WIDTH, band.key === 'noon' ? '午高峰' : '晚高峰'));
  const evening = peakNames[1]!;
  /** 一条业务的段名，居中在 tick 起、持续 duration 步的区段上。 */
  const businessName = (tick: number, duration: number, text: string): NameSpan => centeredNameSpan((((tick + duration / 2) / DAY_STEPS)) * WIDTH, text);
  /** 山城顶行挤满的局面：团餐、午高峰、下午茶、晚高峰和夜宵五个段名依次排开。 */
  const crowded = [...peakNames, businessName(500, 0, '团餐'), businessName(1650, 300, '下午茶'), businessName(3150, 400, '夜宵')];
  const apart = (left: number, text: string, taken: readonly NameSpan[]): boolean =>
    taken.every((other) => left + nameWidth(text) + BAND_NAME_GAP <= other.from || left >= other.to + BAND_NAME_GAP);

  it('顶行宽松时画全名，位置同 airspaceNameLeft', () => {
    const center = centerOf(2500, 2800);
    const place = airspaceNamePlace(center, NAMES, peakNames, WIDTH);
    expect(place).toEqual({ text: '夜市限飞', left: airspaceNameLeft(center, '夜市限飞', peakNames, WIDTH) });
    expect(place!.left).toBeCloseTo(evening.to + BAND_NAME_GAP, 6);
  });

  it('夜宵占着晚高峰右边时画短名「限飞」，位置紧靠「晚高峰」且不压任何段名', () => {
    const center = centerOf(2500, 2800);
    expect(airspaceNameLeft(center, '夜市限飞', crowded, WIDTH)).toBeNull();
    const place = airspaceNamePlace(center, NAMES, crowded, WIDTH)!;
    expect(place.text).toBe('限飞');
    expect(place.left).toBeCloseTo(evening.to + BAND_NAME_GAP, 6);
    expect(apart(place.left, place.text, crowded)).toBe(true);
    expect(place.left + nameWidth(place.text)).toBeLessThanOrEqual(WIDTH);
  });

  it('广场限飞放不下全名时同样改写「限飞」', () => {
    const place = airspaceNamePlace(centerOf(2500, 2800), { full: '广场限飞', short: '限飞' }, crowded, WIDTH);
    expect(place?.text).toBe('限飞');
  });

  it('短名也放不下时不画：返回 null', () => {
    // 两段名之间的空隙只有 30。放短名要 28 加两边各一个字宽
    const tight = [{ from: 0, to: 300 }, { from: 330, to: 520 }];
    expect(airspaceNameLeft(centerOf(2500, 2800), '限飞', tight, WIDTH)).toBeNull();
    expect(airspaceNamePlace(centerOf(2500, 2800), NAMES, tight, WIDTH)).toBeNull();
    expect(airspaceNamePlace(100, NAMES, [{ from: 0, to: 520 }], WIDTH)).toBeNull();
  });

  it('空隙刚好放得下短名时画短名：两边各留一个字宽', () => {
    const gap = nameWidth('限飞') + 2 * BAND_NAME_GAP;
    const edge = [{ from: 0, to: 100 }, { from: 100 + gap, to: 520 }];
    expect(airspaceNamePlace(centerOf(2500, 2800), NAMES, edge, WIDTH)).toEqual({ text: '限飞', left: 100 + BAND_NAME_GAP });
    const less = [{ from: 0, to: 100 }, { from: 100 + gap - 1, to: 520 }];
    expect(airspaceNamePlace(centerOf(2500, 2800), NAMES, less, WIDTH)).toBeNull();
  });
});

describe('时间轴下面一行的段名', () => {
  const WIDTH = 520;
  /** 各段名占的左右两端，次序同传入的。 */
  const spansOf = (names: readonly LowerName[]): NameSpan[] =>
    lowerNameLefts(names, WIDTH).map((left, i) => ({ from: left, to: left + nameWidth(names[i]!.text) }));
  /** 两两之间至少隔一个字宽，留浮点误差。 */
  const apart = (spans: readonly NameSpan[]): boolean =>
    spans.every((a, i) => spans.every((b, j) => i >= j || a.to + BAND_NAME_GAP <= b.from + 1e-9 || b.to + BAND_NAME_GAP <= a.from + 1e-9));

  it('一个名字时正对标记居中。没有名字时返回空数组', () => {
    expect(lowerNameLefts([], WIDTH)).toEqual([]);
    expect(lowerNameLefts([{ center: 200, text: '急送' }], WIDTH)).toEqual([200 - nameWidth('急送') / 2]);
  });

  it('返回的次序同传入的，挤在一起时按位置次序往右让，位置相同时先传入的在左', () => {
    const roomy = [{ center: 400, text: '跨片区专线' }, { center: 100, text: '一次性大单' }, { center: 200, text: '急送' }];
    expect(lowerNameLefts(roomy, WIDTH)).toEqual(roomy.map(({ center, text }) => center - nameWidth(text) / 2));
    // 靠左的「赶集活动」居中不动，靠右的「急送」让到它右边一个字宽处，虽然它先传入
    const crowded = [{ center: 210, text: '急送' }, { center: 200, text: '赶集活动' }];
    expect(lowerNameLefts(crowded, WIDTH)).toEqual([200 + nameWidth('赶集活动') / 2 + BAND_NAME_GAP, 200 - nameWidth('赶集活动') / 2]);
    const same = [{ center: 200, text: '急送' }, { center: 200, text: '夜宵' }];
    expect(lowerNameLefts(same, WIDTH)).toEqual([200 - nameWidth('急送') / 2, 200 + nameWidth('急送') / 2 + BAND_NAME_GAP]);
  });

  it('靠右边放不下时往左收，仍不重叠', () => {
    expect(lowerNameLefts([{ center: 515, text: '急送' }], WIDTH)).toEqual([WIDTH - nameWidth('急送')]);
    const names = [{ center: 490, text: '跨片区专线' }, { center: 515, text: '急送' }];
    const spans = spansOf(names);
    expect(spans[1]!.to).toBe(WIDTH);
    expect(spans[0]!.to).toBeCloseTo(spans[1]!.from - BAND_NAME_GAP, 9);
    expect(apart(spans)).toBe(true);
  });

  it('急送、跨片区专线、赶集和一次性大单的真实时刻和名字：每一种组合都隔开、在纸条里、包含自己的标记', () => {
    const at = (step: number): number => (step / DAY_STEPS) * WIDTH;
    const business = (line: number): LowerName => {
      const { tick, duration = 0 } = BUSINESS_LINES[line]!;
      return { center: at(tick + duration / 2), text: STR.business.lines[line]! };
    };
    const large: LowerName = { center: at(BUSINESS_EXPANSION_V1.large.tick), text: STR.business.lines[LARGE_ORDER_LINE]! };
    const modes = [
      [undefined, STR.southFair.entry],
      ['split', STR.southFair.weekend.title],
      ['festival', STR.southFair.festival.title],
    ] as const;
    const fairs: LowerName[] = modes.flatMap(([mode, text]) => {
      const { ticks } = southFairRules(mode);
      return [ticks.early, ticks.late].map((tick) => ({ center: at(tick), text }));
    });
    const others = [business(EXPRESS_LINE), business(CROSS_DISTRICT_LINE), large];
    let combos = 0;
    for (let pick = 0; pick < 2 ** others.length; pick++) {
      for (const fair of [null, ...fairs]) {
        const names = [...others.filter((_, i) => (pick >> i) % 2 === 1), ...(fair === null ? [] : [fair])];
        const spans = spansOf(names);
        const label = JSON.stringify(names);
        expect(apart(spans), label).toBe(true);
        spans.forEach(({ from, to }, i) => {
          expect(from, label).toBeGreaterThanOrEqual(0);
          expect(to, label).toBeLessThanOrEqual(WIDTH);
          expect(from, label).toBeLessThanOrEqual(names[i]!.center);
          expect(to, label).toBeGreaterThanOrEqual(names[i]!.center);
        });
        combos += 1;
      }
    }
    expect(combos).toBe(8 * 7);
  });
});
