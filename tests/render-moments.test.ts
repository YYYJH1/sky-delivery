// 地图上几个时刻的短动作：动到哪里，什么时候停，减少动态效果时画成什么样，以及从状态里看出刚装好了什么。
import { describe, expect, it } from 'vitest';
import { DAY_STEPS } from '../src/core/index.ts';
import {
  Births,
  COIN_MS,
  DRONE_MS,
  GATE_MS,
  InstallTracker,
  NOTE_MS,
  PRESS_MS,
  QUEUED_MS,
  RIPPLE_MS,
  ROOF_MS,
  RUSH_RING_MS,
  SLOT_MS,
  STAMP_MS,
  WARN_MS,
  WARN_SCALE,
  awningPull,
  awningReached,
  coin,
  dropIn,
  fleetPulse,
  gateScale,
  noteAlpha,
  pressScale,
  queuedAlpha,
  ripple,
  roofScale,
  rushRing,
  rushStart,
  rushStation,
  slotScale,
  stampScale,
  stepsToMs,
  warnScale,
  warnSway,
} from '../src/render/moments.ts';
import { must, quietState, withMoney } from './campaign-helpers.ts';

describe('短动作到点停在静止的样子', () => {
  it('放大和落位的动作结束后正好是平时的大小，中间不会小到看不见', () => {
    const settled: [(ms: number) => number, number, number][] = [
      [stampScale, STAMP_MS, 1],
      [slotScale, SLOT_MS, 1],
      [gateScale, GATE_MS, 1],
      [roofScale, ROOF_MS, 1],
      [pressScale, PRESS_MS, 1],
      [warnScale, WARN_MS, WARN_SCALE],
      [dropIn, DRONE_MS, 1],
    ];
    for (const [scale, ms, rest] of settled) {
      expect(scale(ms)).toBe(rest);
      expect(scale(ms * 10)).toBe(rest);
      expect(scale(Number.POSITIVE_INFINITY)).toBe(rest);
      for (let t = 0; t <= ms; t += 10) expect(Number.isFinite(scale(t))).toBe(true);
    }
    for (let t = 0; t <= STAMP_MS; t += 10) expect(stampScale(t)).toBeGreaterThan(0.85);
    expect(stampScale(0)).toBeGreaterThan(1.5);
    expect(slotScale(0)).toBeGreaterThan(1.5);
    expect(dropIn(0)).toBe(0);
  });

  it('收入的数字往上走一段停住再淡出，过了时间就没有了，减少动态效果时不移动', () => {
    expect(coin(0, false)).toEqual({ rise: 0, alpha: 1 });
    expect(coin(COIN_MS / 2, false)?.rise).toBe(1);
    expect(coin(COIN_MS - 1, false)?.alpha).toBeLessThan(0.05);
    expect(coin(COIN_MS, false)).toBeNull();
    expect(coin(-1, false)).toBeNull();
    expect(coin(Number.POSITIVE_INFINITY, false)).toBeNull();
    expect(coin(0, true)).toEqual({ rise: 1, alpha: 1 });
  });

  it('向外走的圈越走越大、越走越淡，减少动态效果时不画', () => {
    let last = { scale: 0, alpha: 1 };
    for (let t = 0; t < RIPPLE_MS; t += 20) {
      const now = ripple(t, false);
      expect(now).not.toBeNull();
      expect(now!.scale).toBeGreaterThan(last.scale);
      expect(now!.alpha).toBeLessThan(last.alpha);
      last = now!;
    }
    expect(ripple(RIPPLE_MS, false)).toBeNull();
    expect(ripple(10, true)).toBeNull();
    expect(rushRing(0, false)?.radius).toBe(0);
    expect(rushRing(RUSH_RING_MS / 2, false)?.radius).toBeCloseTo(0.5, 9);
    expect(rushRing(RUSH_RING_MS, false)).toBeNull();
    expect(rushRing(100, true)).toBeNull();
  });

  it('圈走到哪家店哪家店的雨棚才拉出来，从平时的长度开始，拉完就不再另画', () => {
    const rest = 0.6;
    expect(awningReached(0, 0.5, false)).toBe(false);
    expect(awningPull(0, 0.5, rest, false)).toBeNull();
    const start = RUSH_RING_MS / 2;
    expect(awningReached(start, 0.5, false)).toBe(true);
    expect(awningPull(start, 0.5, rest, false)).toBeCloseTo(rest, 9);
    expect(awningPull(start + 200, 0.5, rest, false)).toBeGreaterThan(rest);
    expect(awningPull(start + 2000, 0.5, rest, false)).toBeNull();
    // 减少动态效果时一开高峰就是拉长的样子
    expect(awningReached(0, 1, true)).toBe(true);
    expect(awningPull(start, 0.5, rest, true)).toBeNull();
  });

  it('快超时的小票左右摆不超过 4 度，几张不会一起摆', () => {
    for (let t = 0; t < 3000; t += 50) expect(Math.abs(warnSway(t, 3))).toBeLessThanOrEqual(4);
    expect(warnSway(500, 1)).not.toBeCloseTo(warnSway(500, 2), 1);
  });

  it('全机队改装时飞机挨个胀大一下，前后都是平时的大小', () => {
    expect(fleetPulse(0, 0)).toBe(1);
    expect(fleetPulse(200, 0)).toBeGreaterThan(1.2);
    expect(fleetPulse(200, 5)).toBe(1);
    expect(fleetPulse(500, 5)).toBeGreaterThan(1.1);
    expect(fleetPulse(5000, 5)).toBe(1);
  });

  it('写的字到时间淡出，不会一直留着', () => {
    expect(noteAlpha(0)).toBe(1);
    expect(noteAlpha(NOTE_MS - 1)).toBeLessThan(0.05);
    expect(noteAlpha(NOTE_MS)).toBe(0);
    expect(queuedAlpha(0)).toBe(1);
    expect(queuedAlpha(QUEUED_MS)).toBe(0);
  });
});

describe('一样东西出现了多久', () => {
  it('步数按倍速换成毫秒，游戏停着时只有刚刚发生的算 0', () => {
    expect(stepsToMs(5, 1)).toBe(500);
    expect(stepsToMs(6, 3)).toBe(200);
    expect(stepsToMs(0, 0)).toBe(0);
    expect(stepsToMs(3, 0)).toBe(Number.POSITIVE_INFINITY);
  });

  it('刚出现的从它出现的那一刻算起，早就在那里的不补动作', () => {
    const births = new Births();
    births.begin();
    expect(births.age(1, 60, 1000)).toBe(60);
    expect(births.age(2, 900, 1000)).toBe(Number.POSITIVE_INFINITY);
    births.end();
    expect(births.active(1000, 500)).toBe(true);
    births.begin();
    // 第二次问起按记下的时刻算，不再看传进来的步数
    expect(births.age(1, 9999, 1300)).toBe(360);
    births.end();
    expect(births.active(1300, 300)).toBe(false);
  });

  it('有一帧没有问到就忘掉，再出现时重新算', () => {
    const births = new Births();
    births.begin();
    births.age(7, 0, 100);
    births.end();
    births.begin();
    births.end();
    births.begin();
    expect(births.age(7, 0, 5000)).toBe(0);
    births.reset();
    expect(births.active(5000, 1000)).toBe(false);
  });
});

describe('从状态里看出刚装好了什么', () => {
  it('第一次看见的都算原来就有，买了停机位、无人机和起降口各记一次', () => {
    const state = withMoney(quietState());
    const tracker = new InstallTracker();
    tracker.update(state, 0);
    expect(tracker.active).toBe(false);
    const bays = state.stations[0]!.bays;
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyDrone', station: 0 });
    must(state, { type: 'upgradeGate', station: 0 });
    tracker.update(state, 100);
    expect(tracker.age('bay', 0, 150, bays)).toBe(50);
    expect(tracker.age('bay', 0, 150, bays - 1)).toBeNull();
    expect(tracker.age('drone', 0, 150, state.drones.at(-1)!.id)).toBe(50);
    expect(tracker.age('gate', 0, 150)).toBe(50);
    expect(tracker.notes(0, 150).map((one) => one.kind)).toEqual(['bay', 'gate', 'drone']);
    expect(tracker.notes(0, 150).find((one) => one.kind === 'gate')?.index).toBe(2);
    expect(tracker.notes(1, 150)).toEqual([]);
  });

  it('连着买两架写在一起，过了时间就忘掉，重置之后不会把现有的当成新装的', () => {
    const state = withMoney(quietState());
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyBay', station: 0 });
    const tracker = new InstallTracker();
    tracker.update(state, 0);
    must(state, { type: 'buyDrone', station: 0 });
    tracker.update(state, 100);
    must(state, { type: 'buyDrone', station: 0 });
    tracker.update(state, 600);
    expect(tracker.notes(0, 700)).toMatchObject([{ kind: 'drone', count: 2, ageMs: 100 }]);
    tracker.update(state, 600 + NOTE_MS);
    expect(tracker.active).toBe(false);
    tracker.reset();
    must(state, { type: 'buyBay', station: 0 });
    tracker.update(state, 9000);
    expect(tracker.active).toBe(false);
  });

  it('新建的站只写一行，不把它带来的停机位和无人机另写出来', () => {
    const state = withMoney(quietState());
    const tracker = new InstallTracker();
    tracker.update(state, 0);
    must(state, { type: 'buildStation', roof: 3 });
    const id = state.stations.at(-1)!.id;
    tracker.update(state, 10);
    expect(tracker.notes(id, 20).map((one) => one.kind)).toEqual(['station']);
    expect(tracker.age('station', id, 20)).toBe(10);
  });

  it('改装全机队记在 -1 号上', () => {
    const state = withMoney(quietState());
    const tracker = new InstallTracker();
    tracker.update(state, 0);
    must(state, { type: 'buyDoubleBox' });
    tracker.update(state, 10);
    expect(tracker.age('fleet', -1, 30)).toBe(20);
    expect(tracker.notes(0, 30)).toEqual([]);
  });
});

describe('开高峰', () => {
  it('下单时段里返回它的第一步，时段外为 null，每天都一样', () => {
    expect(rushStart(599)).toBeNull();
    expect(rushStart(600)).toBe(600);
    expect(rushStart(1499.5)).toBe(600);
    expect(rushStart(1500)).toBeNull();
    expect(rushStart(2150)).toBe(2150);
    expect(rushStart(DAY_STEPS + 700)).toBe(DAY_STEPS + 600);
  });

  it('圈从编号最小的常规站走出去', () => {
    expect(rushStation(quietState())).toBe(0);
  });
});
