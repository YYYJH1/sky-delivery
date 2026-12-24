// 日程纸条用到的时刻换算：游戏内一天 360 秒（3600 步）对应 9:30 到 21:30，两个高峰在纸条上各占一段。
// 纯函数，只由步数决定，不读系统时钟，不碰 DOM。
import { WATER_MARKET_RATE } from '../content/cities_v1.ts';
import { textEm } from '../render/text-width.ts';
import { BUSY_SEGMENTS, BUSY_SEGMENT_STEPS, DAY_STEPS, EVENING_WINDOW, NOON_WINDOW, PeakId, STEPS_PER_SECOND, peakAt } from '../core/index.ts';

/** 一天从 9:30 开始，单位是分钟。 */
export const DAY_START_MINUTES = 9 * 60 + 30;
/** 一天有 12 小时，到 21:30。 */
export const DAY_LENGTH_MINUTES = 12 * 60;
/** 每个游戏分钟对应的步数：3600 步对应 720 分钟。 */
export const STEPS_PER_MINUTE = DAY_STEPS / DAY_LENGTH_MINUTES;

/** 第几天，从 1 起。 */
export function dayNumber(step: number): number {
  return Math.floor(step / DAY_STEPS) + 1;
}

/** 当天过去了多少个游戏分钟，0 到 719，不满一分钟的部分舍去。 */
export function minuteOfDay(step: number): number {
  return Math.floor((step % DAY_STEPS) / STEPS_PER_MINUTE);
}

/** 游戏内的时刻，写成 12:05 这样。一天的最后一分钟是 21:29，再过一步就是第二天的 9:30。 */
export function clockText(step: number, dayEnd = false): string {
  const total = DAY_START_MINUTES + (dayEnd ? DAY_LENGTH_MINUTES : minuteOfDay(step));
  const hour = Math.floor(total / 60);
  const minute = total % 60;
  return `${hour}:${String(minute).padStart(2, '0')}`;
}

/** 当前时刻在一天里的位置，0 到 1，不含 1。日程纸条上的标记按它摆。 */
export function dayFraction(step: number): number {
  return (step % DAY_STEPS) / DAY_STEPS;
}

export type PeakKey = 'noon' | 'evening';

export interface PeakBand {
  readonly key: PeakKey;
  /** 起止位置，占一天的比例。 */
  readonly from: number;
  readonly to: number;
}

/** 两个高峰在纸条上的位置，取自核心的高峰窗口。 */
export const PEAK_BANDS: readonly PeakBand[] = [
  { key: 'noon', from: NOON_WINDOW.start / DAY_STEPS, to: NOON_WINDOW.end / DAY_STEPS },
  { key: 'evening', from: EVENING_WINDOW.start / DAY_STEPS, to: EVENING_WINDOW.end / DAY_STEPS },
];

export interface MarketBand {
  readonly from: number;
  readonly to: number;
  readonly start: string;
  readonly end: string;
}

const { curveRate, curveSeconds } = WATER_MARKET_RATE;
const marketMax = Math.max(...curveRate);
const marketFirst = curveRate.indexOf(marketMax);
const marketFall = curveRate.findIndex((rate, index) => index > marketFirst && rate < marketMax);
const marketLast = marketFall < 0 ? curveRate.length - 1 : marketFall - 1;
const marketStart = curveSeconds[marketFirst]! * STEPS_PER_SECOND;
const marketEnd = curveSeconds[marketLast]! * STEPS_PER_SECOND;

/** 渡口集市订单曲线达到峰值的一段，与午晚高峰的判定独立。 */
export const WATER_MARKET_BAND: MarketBand = {
  from: marketStart / DAY_STEPS,
  to: marketEnd / DAY_STEPS,
  start: clockText(marketStart),
  end: clockText(marketEnd),
};

/** 当前落在哪个高峰里，不在高峰里为 null。进入高峰时，纸条上这一段加深。 */
export function activePeak(step: number): PeakKey | null {
  const id = peakAt(step);
  return id === PeakId.Noon ? 'noon' : id === PeakId.Evening ? 'evening' : null;
}

/** 一场高峰的起止时刻，写成 11:30 这样。高峰小结标题下面的一行用它。 */
export function peakClockRange(peak: PeakKey): { readonly start: string; readonly end: string } {
  const span = peak === 'noon' ? NOON_WINDOW : EVENING_WINDOW;
  return { start: clockText(span.start), end: clockText(span.end) };
}

export interface TickMark {
  /** 在一天里的位置，0 到 1。 */
  readonly at: number;
  /** 整点的小时数。 */
  readonly hour: number;
}

/** 刻度：每隔两个小时一格，从 10 点到 20 点。 */
export const TICK_MARKS: readonly TickMark[] = [10, 12, 14, 16, 18, 20].map((hour) => ({
  hour,
  at: (hour * 60 - DAY_START_MINUTES) / DAY_LENGTH_MINUTES,
}));

// ---- 段名的摆放：时间轴上方一行写午高峰、晚高峰、业务和限飞的名，时刻数字下面一行写急送、赶集一类的名，同一行里不叠在一起 ----

/** 段名的字号，同样式表里 .band-name，一个汉字占这么宽，设计像素。 */
export const BAND_NAME_EM = 14;
/** 两个段名之间至少留的空：一个字宽。 */
export const BAND_NAME_GAP = 14;

/** 一个段名在纸条上占的范围，左右两端，纸条坐标。 */
export interface NameSpan {
  readonly from: number;
  readonly to: number;
}

/** 一段文字的宽度。 */
export function nameWidth(text: string): number {
  return textEm(text, 'SkySans') * BAND_NAME_EM;
}

/** 文字居中放在 center 时占的范围。 */
export function centeredNameSpan(center: number, text: string): NameSpan {
  const half = nameWidth(text) / 2;
  return { from: center - half, to: center + half };
}

/**
 * 限飞段名的左端（从左往右写）。限飞时段常落在晚高峰里，正对着时段写会压住「晚高峰」，所以先取正对着时段的位置，
 * 离别的段名不到 BAND_NAME_GAP 时，试挪到它的右边或左边，几个位置里取中心离时段中心最近、不压任何一个段名、也不超出纸条的一个。
 * 都放不下时为 null。center 是时段的中心，taken 是已经占着的段名，width 是纸条的宽。
 */
export function airspaceNameLeft(center: number, text: string, taken: readonly NameSpan[], width: number): number | null {
  const size = nameWidth(text);
  const last = Math.max(0, width - size);
  const clear = (left: number): boolean => taken.every((other) => left + size + BAND_NAME_GAP <= other.from || left >= other.to + BAND_NAME_GAP);
  const wanted = Math.min(last, Math.max(0, center - size / 2));
  const candidates = [wanted, ...taken.flatMap((other) => [other.to + BAND_NAME_GAP, other.from - BAND_NAME_GAP - size])]
    .filter((left) => left >= 0 && left <= last && clear(left))
    .sort((a, b) => Math.abs(a + size / 2 - center) - Math.abs(b + size / 2 - center) || a - b);
  return candidates[0] ?? null;
}

/** 限飞段名在顶行里要画的样子：写的字和左端的位置。 */
export interface AirspaceNamePlace {
  readonly text: string;
  readonly left: number;
}

/**
 * 限飞段名要画的字和位置。先放全名。顶行放不下全名时改放短名。短名也放不下时返回 null 表示不画段名。
 * 限飞的色块照画。段名没画时，玩家仍能从纸条左侧时钟下面那一行读到限飞的时段。
 */
export function airspaceNamePlace(
  center: number,
  names: { readonly full: string; readonly short: string },
  taken: readonly NameSpan[],
  width: number,
): AirspaceNamePlace | null {
  for (const text of [names.full, names.short]) {
    const left = airspaceNameLeft(center, text, taken, width);
    if (left !== null) return { text, left };
  }
  return null;
}

/** 时间轴下面一行里的一个段名：标记在纸条上的横坐标，和要写的字。 */
export interface LowerName {
  readonly center: number;
  readonly text: string;
}

/**
 * 时间轴下面一行段名各自的左端，次序同 names。先正对自己的标记居中，离左边一个不到 BAND_NAME_GAP 时往右让，
 * 最右边一个超出纸条时从右往左收。这一行最多四个名，合起来比纸条窄，总放得下。
 */
export function lowerNameLefts(names: readonly LowerName[], width: number): number[] {
  const order = names.map((_, i) => i).sort((a, b) => names[a]!.center - names[b]!.center || a - b);
  const sizes = names.map((name) => nameWidth(name.text));
  const lefts = names.map((name, i) => name.center - sizes[i]! / 2);
  let floor = 0;
  for (const i of order) {
    lefts[i] = Math.max(lefts[i]!, floor);
    floor = lefts[i]! + sizes[i]! + BAND_NAME_GAP;
  }
  let ceiling = width;
  for (const i of [...order].reverse()) {
    lefts[i] = Math.min(lefts[i]!, ceiling - sizes[i]!);
    ceiling = lefts[i]! - BAND_NAME_GAP;
  }
  return lefts;
}

// ---- 运力占用带：时间轴下面的一条细带，24 格，涂的深浅是前一天这一段里占用的无人机的比例 ----

/** 带上最淡和最深的涂色不透明度。淡色一律用同一种颜色降低不透明度得到，范围是 10% 到 55%。 */
export const BUSY_OPACITY_MIN = 0.1;
export const BUSY_OPACITY_MAX = 0.55;

/** 带上的一格。from 和 to 是起止位置，占一天的比例，与 PEAK_BANDS 的 from、to 和 TICK_MARKS 的 at 同一个量。 */
export interface BusyCell {
  readonly from: number;
  readonly to: number;
  /** 这一段里占用的无人机的百分数，0 到 100 的整数。 */
  readonly pct: number;
  /** 涂色的不透明度，占用越多越深。 */
  readonly opacity: number;
}

/** 占用百分数对应的涂色不透明度：0 是最淡，100 是最深，中间按比例，保留三位小数。 */
export function busyOpacity(pct: number): number {
  const share = Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0)) / 100;
  return Math.round((BUSY_OPACITY_MIN + (BUSY_OPACITY_MAX - BUSY_OPACITY_MIN) * share) * 1000) / 1000;
}

/**
 * 日结记录里的 24 个占用百分数，排成带上的 24 格。第 i 格是一天里第 150i 到 150i + 149 步，也就是游戏时钟从 9:30 起每 30 分钟一格，
 * 24 格正好铺满整条时间轴。没有记录（旧存档，或者还没有日结），或者个数不是 24 时为 null，不画这条带。
 */
export function busyCells(busy: readonly number[] | null): BusyCell[] | null {
  if (busy === null || busy.length !== BUSY_SEGMENTS) return null;
  return busy.map((value, i) => {
    const pct = Math.min(100, Math.max(0, Number.isFinite(value) ? Math.floor(value) : 0));
    return { from: (i * BUSY_SEGMENT_STEPS) / DAY_STEPS, to: ((i + 1) * BUSY_SEGMENT_STEPS) / DAY_STEPS, pct, opacity: busyOpacity(pct) };
  });
}
