// 在配送数据页比较同一高峰。限飞时只用夜班记录，不能用整场订单代替。
import type { CityId } from '../content/cities_v1.ts';
import { STR, districtName, fmt, peakName } from '../content/strings.zh.ts';
import type { DistrictIndex } from '../content/strings.zh.ts';
import { DAY_STEPS } from '../core/index.ts';
import type { PeakName, PeakRecord, SimState } from '../core/index.ts';

const words = STR.shiftReview;
function counts(p: PeakRecord, city: CityId) {
  const rows = p.districts.filter(r => r.n > 0);
  const one = (d: number) => {
    const r = rows.find(row => row.district === d);
    return r ? [{ name: districtName(d as DistrictIndex, city), onTime: r.onTime, total: r.n }] : [];
  };
  if (city === 'mountain' && p.nightReview) {
    return [{ name: words.market, ...p.nightReview.market }, { name: words.outside, ...p.nightReview.outside }]
      .filter(r => r.total > 0);
  }
  if (city === 'waterTown' && one(1).length) {
    const others = rows.filter(r => r.district !== 1);
    return [...one(1), ...(others.length ? [{ name: words.other,
      total: others.reduce((n, r) => n + r.n, 0), onTime: others.reduce((n, r) => n + r.onTime, 0) }] : [])];
  }
  if (city === 'harbor') return (p.peak === 'noon' ? [1,0,2] : [2,0,1]).flatMap(one);
  return rows.sort((a, b) => (b.n - b.onTime) - (a.n - a.onTime)).flatMap(r => one(r.district));
}

export function shiftReview(state: SimState) {
  const city = state.config.city ?? 'original';
  const records = state.campaign?.peaks.slice(-4) ?? [];
  const seen = new Set<PeakName>();
  return records.reverse().flatMap(p => {
    if (seen.has(p.peak)) return [];
    seen.add(p.peak);
    const night = city === 'mountain' && !!p.nightReview;
    const last = records.find(q => q.peak === p.peak && q.day === p.day - 1 && !!q.nightReview === !!p.nightReview);
    const previous = last ? counts(last, city) : [];
    const rows = counts(p, city).map(r => {
      const old = previous.find(q => q.name === r.name);
      return { text: fmt(words.score, { ...r }), previous: old ? fmt(words.previous, { onTime: old.onTime, total: old.total }) : null };
    });
    if (!rows.length) return [];
    const tip = rows.length < 2 ? null : city === 'mountain' && !night ? words.original
      : city === 'harbor' && rows.length < 3 ? words.original : words[city];
    return [{ peak: p.peak, rows, tip, title: fmt(words.header, { day: p.day + 1, peak: night ? words.restricted : peakName(p.peak) }) }];
  });
}

const week = STR.cityWeek;
function dailyGoal(city: CityId, peaks: PeakRecord[]) {
  const noon = peaks.find(p => p.peak === 'noon');
  const evening = peaks.find(p => p.peak === 'evening');
  const district = (p: PeakRecord | undefined, d: number) => p?.districts.find(r => r.district === d);
  const market = evening?.nightReview?.market;
  const rows: ({onTime: number; n: number} | undefined)[] = city === 'mountain' ? [market && { onTime: market.onTime, n: market.total }]
    : city === 'waterTown' ? [district(noon, 1), district(evening, 1)]
    : city === 'harbor' ? [district(noon, 1), district(evening, 2)]
    : noon?.districts.some(r => r.n > 0) && evening?.districts.some(r => r.n > 0) ? [...noon.districts, ...evening.districts].filter(r => r.n > 0)
      .sort((a, b) => a.onTime * b.n - b.onTime * a.n).slice(0, 1) : [];
  const scores = rows.filter((r): r is {onTime: number; n: number} => !!r && r.n > 0);
  if (!scores.length || scores.length !== rows.length) return null;
  const line = { original: 65, waterTown: 70, mountain: 50, harbor: 98 }[city];
  return {
    pass: scores.every(r => r.onTime * 100 >= line * r.n),
    score: scores.map(r => fmt(week.scores, {onTime: r.onTime, total: r.n})).join(' · '),
  };
}

// 只读最近两周的已结算记录。旧存档缺场次时保留日历位置。
export function cityWeek(state: SimState) {
  const a = state.campaign;
  if (!a?.ending) return null;
  const city = state.config.city ?? 'original';
  const first = a.ending.days;
  const today = Math.floor(state.step / DAY_STEPS);
  const index = Math.max(0, Math.floor((today - first) / 7));
  const start = first + 7 * index;
  const peaks = a.peaks.slice(-30);
  const days = (from: number) => Array.from({length: 7}, (_, i) => {
    const day = from + i;
    const result = day < today ? dailyGoal(city, peaks.filter(p => p.day === day)) : null;
    const status = day > today ? week.future : day === today ? week.today
      : !result ? week.unknown : result.pass ? week.pass : week.miss;
    return {day: fmt(week.day, {day: day + 1}), score: result?.score, status, pass: result?.pass};
  });
  const total = (rows: ReturnType<typeof days>) => ({
    count: rows.filter(r => r.pass !== undefined).length, passed: rows.filter(r => r.pass).length,
  });
  const rows = days(start);
  return {
    rows, ...total(rows),
    title: fmt(week.week, {week: index + 1, ...total(rows)}),
    previous: index ? fmt(week.last, total(days(start - 7))) : null,
    goal: fmt(week.goal, {day: Math.max(first, today) + 1, rule: week[city]}),
    legend: city === 'original' ? week.lowest : city === 'mountain' ? week.market : week.pair,
  };
}
