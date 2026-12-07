// 中转站的画法取数：平台的大小和充电位的位置，排队的位置，补电和排队的飞机各落在哪里（位置稳定、落下来的过程），选址时候选位置的虚影，
// 画法本身（只用色板里的颜色，画在纹理里），渲染器怎样用它们。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MOUNTAIN_MAP, MOUNTAIN_TRANSFER, MOUNTAIN_TRANSFER_SPOTS } from '../src/content/mountain_v1.ts';
import { DroneState, attachCampaignTransfer } from '../src/core/index.ts';
import type { Drone, SimState } from '../src/core/index.ts';
import { palFor, themeFor } from '../src/render/look.ts';
import type { Look, Theme } from '../src/render/look.ts';
import { generateMapCity } from '../src/render/map-spec.ts';
import {
  LANDING_STEPS, MARK_RISE, PLATFORM_HEIGHT, PLATFORM_MARGIN, QUEUE_GAP, QUEUE_ROW, SEAT_SCALE, SEAT_SCALE_CARGO, SLOT_PITCH, SLOT_SIZE, TransferSeats, candidateSites, chargeMarkSpot, landingProgress,
  queueOffset, seatPosition, slotOffsets, transferRect, transferSites, transferSize,
} from '../src/render/transfer.ts';
import { mapLayoutFor } from '../src/ui/map-state.ts';
import { campaignOf, must, quietState, withMoney } from './campaign-helpers.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** 去掉注释的源码。 */
const code = (file: string): string => readFileSync(join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/** 山城的经营档：谷地开通，钱很多，不来单。 */
function valley(): SimState {
  const state = quietState({ city: 'mountain' });
  withMoney(state, 100_000);
  campaignOf(state).districts[1]!.open = true;
  return state;
}

/** 让一架飞机停在中转站里：补电或排队，写成核心里状态机的样子。 */
function seatDrone(state: SimState, id: number, station: number, as: 'charge' | 'queue'): Drone {
  const t = state.transfer!.stations[station]!;
  const base = state.drones[0]!;
  const d = state.drones[id] ?? { ...base, id };
  if (state.drones[id] === undefined) state.drones.push(d);
  Object.assign(d, { x: t.x, y: t.y, returning: true, target: 0, route: [], onboard: [], state: as === 'charge' ? DroneState.Charge : DroneState.TransferQueue, transfer: station });
  if (as === 'queue') t.queue.push(id);
  return d;
}

describe('平台的大小和充电位', () => {
  it('两个充电位：宽 62，高 38；一个、三个按充电位数加宽，高不变', () => {
    expect(transferSize(2)).toEqual({ w: 62, h: 38 });
    expect(transferSize(1)).toEqual({ w: 38, h: PLATFORM_HEIGHT });
    expect(transferSize(3)).toEqual({ w: 86, h: PLATFORM_HEIGHT });
    // 没有充电位的规则进不了状态（核心要求至少一个），这里取 1 兜底，不出 0 或负的大小
    expect(transferSize(0).w).toBe(transferSize(1).w);
  });

  it('充电位沿长边排开，居中，相邻相隔 SLOT_PITCH，最外面的充电位离平台边 PLATFORM_MARGIN', () => {
    expect(slotOffsets(2)).toEqual([-SLOT_PITCH / 2, SLOT_PITCH / 2]);
    expect(slotOffsets(1)).toEqual([0]);
    expect(slotOffsets(3)).toEqual([-SLOT_PITCH, 0, SLOT_PITCH]);
    for (const n of [1, 2, 3, 4]) {
      const offsets = slotOffsets(n);
      const { w } = transferSize(n);
      expect(offsets[0]! - SLOT_SIZE / 2 - PLATFORM_MARGIN).toBeCloseTo(-w / 2, 9);
      expect(offsets[n - 1]! + SLOT_SIZE / 2 + PLATFORM_MARGIN).toBeCloseTo(w / 2, 9);
      for (let i = 1; i < n; i++) expect(offsets[i]! - offsets[i - 1]!).toBe(SLOT_PITCH);
    }
  });

  it('充电位里放得下一架落定的无人机：画出来的无人机宽约 33 乘落定时的比例，比充电位的边小', () => {
    expect(33 * SEAT_SCALE).toBeLessThan(SLOT_SIZE);
    expect(SEAT_SCALE_CARGO).toBeLessThan(SEAT_SCALE);
  });
});

describe('排队的位置', () => {
  it('在平台下面，每排和充电位一样多个，下一排再往下，互不重叠，也不压住平台', () => {
    const half = PLATFORM_HEIGHT / 2;
    const spots = Array.from({ length: 6 }, (_, k) => queueOffset(2, k));
    expect(spots[0]).toEqual({ x: -SLOT_PITCH / 2, y: half + QUEUE_GAP });
    expect(spots[1]).toEqual({ x: SLOT_PITCH / 2, y: half + QUEUE_GAP });
    expect(spots[2]).toEqual({ x: -SLOT_PITCH / 2, y: half + QUEUE_GAP + QUEUE_ROW });
    for (const spot of spots) expect(spot.y - 10).toBeGreaterThan(half);
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) expect(Math.hypot(spots[i]!.x - spots[j]!.x, spots[i]!.y - spots[j]!.y)).toBeGreaterThanOrEqual(QUEUE_ROW);
    }
  });
});

describe('每座中转站在地图上的样子', () => {
  it('没有中转站的状态没有；建了的按编号排，位置是候选位置，大小随充电位数；退回的不出现', () => {
    const none = quietState({});
    expect(transferSites(none)).toEqual([]);
    expect(candidateSites(none)).toEqual([]);
    const state = valley();
    expect(transferSites(state)).toEqual([]);
    const a = must(state, { type: 'buildTransferStation', spot: 2 });
    must(state, { type: 'buildTransferStation', spot: 0 });
    const sites = transferSites(state);
    expect(sites.map((s) => [s.station, s.x, s.y, s.slots])).toEqual([[0, MOUNTAIN_TRANSFER_SPOTS[2]!.x, MOUNTAIN_TRANSFER_SPOTS[2]!.y, 2], [1, MOUNTAIN_TRANSFER_SPOTS[0]!.x, MOUNTAIN_TRANSFER_SPOTS[0]!.y, 2]]);
    expect(sites[0]).toMatchObject({ w: 62, h: 38 });
    expect(transferRect(sites[0]!)).toEqual({ x: MOUNTAIN_TRANSFER_SPOTS[2]!.x - 31, y: MOUNTAIN_TRANSFER_SPOTS[2]!.y - 19, w: 62, h: 38 });
    must(state, { type: 'refundTransferStation', station: a });
    expect(transferSites(state).map((s) => s.station)).toEqual([1]);
  });

  it('选址时的候选位置：规则里还没有站的几处，建了的不再有虚影，站数到上限时一个也没有', () => {
    const state = valley();
    expect(candidateSites(state).map((s) => s.spot)).toEqual([0, 1, 2, 3]);
    expect(candidateSites(state)[0]).toMatchObject({ x: MOUNTAIN_TRANSFER_SPOTS[0]!.x, y: MOUNTAIN_TRANSFER_SPOTS[0]!.y, slots: MOUNTAIN_TRANSFER.slots, w: 62, h: 38 });
    must(state, { type: 'buildTransferStation', spot: 1 });
    expect(candidateSites(state).map((s) => s.spot)).toEqual([0, 2, 3]);
    for (const spot of [0, 2, 3]) must(state, { type: 'buildTransferStation', spot });
    expect(candidateSites(state)).toEqual([]);
  });

  it('站数上限小于候选位置数时，到了上限也不画虚影：位置空着但建不了', () => {
    const state = quietState({}, true);
    withMoney(state, 1000);
    attachCampaignTransfer(state, { district: 0, spots: [{ x: 1200, y: 100 }, { x: 1300, y: 400 }, { x: 1400, y: 700 }], price: 70, slots: 3, maxStations: 2 });
    expect(candidateSites(state)).toHaveLength(3);
    expect(candidateSites(state)[0]).toMatchObject({ slots: 3, w: 86 });
    must(state, { type: 'buildTransferStation', spot: 0 });
    expect(candidateSites(state)).toHaveLength(2);
    must(state, { type: 'buildTransferStation', spot: 1 });
    expect(candidateSites(state)).toEqual([]);
  });

  it('山城四个候选位置的平台互不重叠，也不压在候选屋顶上，都在谷地里', () => {
    const rects = MOUNTAIN_TRANSFER_SPOTS.map((p) => transferRect({ x: p.x, y: p.y, ...transferSize(MOUNTAIN_TRANSFER.slots) }));
    const hit = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }, pad = 0): boolean =>
      a.x - pad < b.x + b.w && a.x + a.w + pad > b.x && a.y - pad < b.y + b.h && a.y + a.h + pad > b.y;
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(hit(rects[i]!, rects[j]!)).toBe(false);
    const city = generateMapCity(MOUNTAIN_MAP, mapLayoutFor(MOUNTAIN_MAP).region);
    for (const rect of rects) {
      for (const roof of city.stations) expect(hit(rect, roof.rect, 4)).toBe(false);
    }
    const valleyRect = MOUNTAIN_MAP.districts[1]!;
    for (const rect of rects) {
      expect(rect.x).toBeGreaterThanOrEqual(valleyRect.x0);
      expect(rect.x + rect.w).toBeLessThanOrEqual(valleyRect.x1);
      expect(rect.y).toBeGreaterThanOrEqual(valleyRect.y0);
      expect(rect.y + rect.h).toBeLessThanOrEqual(valleyRect.y1);
    }
  });
});

describe('补电和排队的飞机落在哪里', () => {
  it('补电的飞机各取一个充电位：进来时取编号最小的空位，别的飞机的位置不动，离开之后让出来', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    const seats = new TransferSeats();
    const a = seatDrone(state, 0, 0, 'charge');
    seatDrone(state, 1, 0, 'charge');
    let now = seats.update(state, 100);
    expect(now.get(0)).toMatchObject({ kind: 'charge', station: 0, index: 0 });
    expect(now.get(1)).toMatchObject({ kind: 'charge', station: 0, index: 1 });
    const site = transferSites(state)[0]!;
    expect(now.get(0)!.x).toBe(site.x - SLOT_PITCH / 2);
    expect(now.get(1)!.x).toBe(site.x + SLOT_PITCH / 2);
    expect(now.get(0)!.y).toBe(site.y);
    // 0 号飞走，1 号不动，新来的 2 号取 0 号让出的位置
    Object.assign(a, { state: DroneState.Fly, transfer: undefined });
    now = seats.update(state, 101);
    expect(now.has(0)).toBe(false);
    expect(now.get(1)).toMatchObject({ index: 1 });
    seatDrone(state, 2, 0, 'charge');
    now = seats.update(state, 102);
    expect(now.get(2)).toMatchObject({ index: 0 });
    expect(now.get(1)).toMatchObject({ index: 1 });
  });

  it('排队的飞机按队列里的先后排：前面的走了，后面的往前挪一位', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    const seats = new TransferSeats();
    for (const id of [0, 1]) seatDrone(state, id, 0, 'charge');
    for (const id of [2, 3, 4]) seatDrone(state, id, 0, 'queue');
    const site = transferSites(state)[0]!;
    let now = seats.update(state, 10);
    expect([2, 3, 4].map((id) => now.get(id)!.index)).toEqual([0, 1, 2]);
    expect(now.get(2)).toMatchObject({ kind: 'queue', x: site.x + queueOffset(2, 0).x, y: site.y + queueOffset(2, 0).y });
    expect(now.get(4)).toMatchObject({ x: site.x + queueOffset(2, 2).x, y: site.y + queueOffset(2, 2).y });
    // 排在最前面的 2 号进了充电位，队列里剩 3 号和 4 号，各往前挪一位
    state.transfer!.stations[0]!.queue.shift();
    state.drones[2]!.state = DroneState.Charge;
    state.drones[0]!.state = DroneState.Fly;
    delete state.drones[0]!.transfer;
    now = seats.update(state, 11);
    expect([3, 4].map((id) => now.get(id)!.index)).toEqual([0, 1]);
    expect(now.get(2)).toMatchObject({ kind: 'charge', index: 0 });
  });

  it('退回的中转站没有座位，没有补电和排队的飞机时空表', () => {
    const state = valley();
    const id = must(state, { type: 'buildTransferStation', spot: 0 });
    const seats = new TransferSeats();
    expect(seats.update(state, 0).size).toBe(0);
    expect(seats.update(quietState({}), 0).size).toBe(0);
    must(state, { type: 'refundTransferStation', station: id });
    expect(seats.update(state, 1).size).toBe(0);
  });
});

describe('落下来的过程', () => {
  it('看着飞过来的飞机：到平台的那一刻从平台中心起，LANDING_STEPS 步落到位置上，之后一直是落定的', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    const seats = new TransferSeats();
    const d = seatDrone(state, 0, 0, 'charge');
    // 先看到它飞往中转站
    d.state = DroneState.Fly;
    expect(seats.update(state, 50).size).toBe(0);
    d.state = DroneState.Charge;
    const at = seats.update(state, 60).get(0)!;
    expect(at.age).toBe(0);
    expect(landingProgress(at)).toBe(0);
    const site = transferSites(state)[0]!;
    expect(seatPosition(at)).toEqual({ x: site.x, y: site.y });
    const half = seats.update(state, 60 + LANDING_STEPS / 2).get(0)!;
    expect(landingProgress(half)).toBeCloseTo(0.5, 9);
    expect(seatPosition(half).x).toBeCloseTo((site.x + at.x) / 2, 9);
    const done = seats.update(state, 60 + LANDING_STEPS + 3).get(0)!;
    expect(landingProgress(done)).toBe(1);
    expect(seatPosition(done)).toEqual({ x: done.x, y: done.y });
  });

  it('第一次看就已经在平台上的飞机（读档之后，暂停时打开页面）当它早已落定，不再落一遍', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    seatDrone(state, 0, 0, 'charge');
    seatDrone(state, 1, 0, 'queue');
    const seats = new TransferSeats();
    const now = seats.update(state, 500);
    for (const id of [0, 1]) {
      expect(landingProgress(now.get(id)!)).toBe(1);
      expect(seatPosition(now.get(id)!)).toEqual({ x: now.get(id)!.x, y: now.get(id)!.y });
    }
    // 暂停时画面时刻不变，落定的仍然是落定的
    expect(landingProgress(seats.update(state, 500).get(0)!)).toBe(1);
  });

  it('清掉记忆之后（读档、快进）飞过来的记录也清掉，飞机当作早已落定', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    const d = seatDrone(state, 0, 0, 'charge');
    const seats = new TransferSeats();
    d.state = DroneState.Fly;
    seats.update(state, 10);
    seats.reset();
    d.state = DroneState.Charge;
    expect(landingProgress(seats.update(state, 11).get(0)!)).toBe(1);
  });

  it('离开又回来的飞机重新落一遍', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    const d = seatDrone(state, 0, 0, 'charge');
    const seats = new TransferSeats();
    expect(landingProgress(seats.update(state, 10).get(0)!)).toBe(1);
    d.state = DroneState.Fly;
    delete d.transfer;
    seats.update(state, 11);
    Object.assign(d, { state: DroneState.Fly, transfer: 0 });
    seats.update(state, 20);
    d.state = DroneState.Charge;
    expect(landingProgress(seats.update(state, 21).get(0)!)).toBe(0);
  });
});

describe('补电的标记', () => {
  it('在平台上沿的外面，正对着飞机停的充电位', () => {
    const state = valley();
    must(state, { type: 'buildTransferStation', spot: 0 });
    seatDrone(state, 0, 0, 'charge');
    seatDrone(state, 1, 0, 'charge');
    const seats = new TransferSeats().update(state, 0);
    const site = transferSites(state)[0]!;
    const a = chargeMarkSpot(seats.get(0)!);
    const b = chargeMarkSpot(seats.get(1)!);
    expect(a).toEqual({ x: site.x - SLOT_PITCH / 2, y: site.y - PLATFORM_HEIGHT / 2 - MARK_RISE });
    expect(b.x - a.x).toBe(SLOT_PITCH);
    expect(a.y).toBeLessThan(site.y - PLATFORM_HEIGHT / 2);
  });
});

// ---- 画法 ----

/**
 * 画法在 draw/transfer.ts 里，它引用画布的类型（浏览器的 DOM 类型），测试用的 tsconfig 没有 DOM 库，不能静态引用，这里用变量路径在运行时载入，
 * 传给它的画布是下面的假画布。
 */
type DrawCtx = unknown;
interface TextureBox {
  readonly w: number;
  readonly h: number;
  readonly ox: number;
  readonly oy: number;
}
const DRAW_PATH = '../src/render/draw/transfer.ts';
const {
  CHARGE_MARK_TEXTURE, PLATFORM_PAD, PLATFORM_SHADOW, SELECT_GAP, drawChargeMark, drawTransferGhost, drawTransferPlatform, drawTransferSelection, platformTexture, selectionTexture,
} = (await import(/* @vite-ignore */ DRAW_PATH)) as {
  CHARGE_MARK_TEXTURE: TextureBox;
  PLATFORM_PAD: number;
  PLATFORM_SHADOW: number;
  SELECT_GAP: number;
  drawChargeMark: (ctx: DrawCtx, theme: Theme) => void;
  drawTransferGhost: (ctx: DrawCtx, theme: Theme, slots: number, hovered: boolean) => void;
  drawTransferPlatform: (ctx: DrawCtx, theme: Theme, slots: number) => void;
  drawTransferSelection: (ctx: DrawCtx, theme: Theme, slots: number) => void;
  platformTexture: (slots: number) => TextureBox;
  selectionTexture: (slots: number) => TextureBox;
};

/** 记录画布调用的假画布：只管几何和颜色，不真画。裁剪之后的路径（排线）不计入范围。 */
function fakeCtx() {
  const colors: string[] = [];
  const widths: number[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  let clipped = false;
  const stack: boolean[] = [];
  const point = (x: number, y: number): void => {
    if (clipped) return;
    xs.push(x);
    ys.push(y);
  };
  const state: Record<string, unknown> = {};
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return target[key];
      switch (key) {
        case 'moveTo':
        case 'lineTo':
          return (x: number, y: number) => point(x, y);
        case 'rect':
        case 'strokeRect':
        case 'fillRect':
          return (x: number, y: number, w: number, h: number) => {
            point(x, y);
            point(x + w, y + h);
          };
        case 'arc':
          return (x: number, y: number, r: number) => {
            point(x - r, y - r);
            point(x + r, y + r);
          };
        case 'arcTo':
          return (x1: number, y1: number, x2: number, y2: number) => {
            point(x1, y1);
            point(x2, y2);
          };
        case 'save':
          return () => stack.push(clipped);
        case 'restore':
          return () => {
            clipped = stack.pop() ?? false;
          };
        case 'clip':
          return () => {
            clipped = true;
          };
        default:
          return () => undefined;
      }
    },
    set(target, key: string, value) {
      target[key] = value;
      if (key === 'fillStyle' || key === 'strokeStyle') colors.push(String(value));
      if (key === 'lineWidth') widths.push(Number(value));
      return true;
    },
  });
  return { ctx: ctx as unknown as DrawCtx, colors, widths, bounds: () => ({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }) };
}

/** 颜色是色板里的色值，或者色板里某个色的 rgba（降低不透明度）。 */
function inPalette(color: string, look: Look): boolean {
  const pal = palFor(look);
  const values = Object.values(pal).map((value) => value.toLowerCase());
  if (values.includes(color.toLowerCase())) return true;
  const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(color);
  if (m === null) return false;
  const hex = `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`.toLowerCase();
  return values.includes(hex);
}

describe('画法', () => {
  const LOOKS: readonly Look[] = ['day', 'dusk', 'night', 'rain'];

  it('平台、虚影、选中的圈、补电的标记都只用色板里的颜色，四种状态下都是', () => {
    for (const look of LOOKS) {
      const theme = themeFor(look);
      for (const draw of [
        (ctx: DrawCtx) => drawTransferPlatform(ctx, theme, 2),
        (ctx: DrawCtx) => drawTransferPlatform(ctx, theme, 3),
        (ctx: DrawCtx) => drawTransferGhost(ctx, theme, 2, false),
        (ctx: DrawCtx) => drawTransferGhost(ctx, theme, 2, true),
        (ctx: DrawCtx) => drawTransferSelection(ctx, theme, 2),
        (ctx: DrawCtx) => drawChargeMark(ctx, theme),
      ]) {
        const fake = fakeCtx();
        draw(fake.ctx);
        expect(fake.colors.length).toBeGreaterThan(0);
        for (const color of fake.colors) expect(inPalette(color, look), `${look} ${color}`).toBe(true);
      }
    }
  });

  it('平台没有站点的颜色：只有纸白、街区灰和蓝黑，没有彩钢蓝、琥珀、球场绿、葡萄紫、青色和急红', () => {
    const theme = themeFor('day');
    const fake = fakeCtx();
    drawTransferPlatform(fake.ctx, theme, 2);
    const station = [theme.pal.steel, theme.pal.amber, theme.pal.green, theme.pal.purple, theme.pal.pad, theme.pal.red].map((c) => c.toLowerCase());
    for (const color of fake.colors) expect(station).not.toContain(color.toLowerCase());
    expect(fake.colors.some((c) => c === theme.pal.paper)).toBe(true);
    expect(fake.colors.some((c) => c === theme.pal.ink)).toBe(true);
  });

  it('画在纹理里：平台、虚影、选中的圈和补电标记的笔画都在各自的纹理范围里，原点在平台中心', () => {
    const theme = themeFor('day');
    for (const slots of [1, 2, 3]) {
      const { w, h } = transferSize(slots);
      const box = platformTexture(slots);
      expect(box.ox).toBeGreaterThanOrEqual(w / 2 + PLATFORM_PAD + PLATFORM_SHADOW - 1);
      for (const draw of [
        (ctx: DrawCtx) => drawTransferPlatform(ctx, theme, slots),
        (ctx: DrawCtx) => drawTransferGhost(ctx, theme, slots, true),
      ]) {
        const fake = fakeCtx();
        draw(fake.ctx);
        const b = fake.bounds();
        expect(b.x0 + box.ox).toBeGreaterThanOrEqual(0);
        expect(b.y0 + box.oy).toBeGreaterThanOrEqual(0);
        expect(b.x1 + box.ox).toBeLessThanOrEqual(box.w);
        expect(b.y1 + box.oy).toBeLessThanOrEqual(box.h);
      }
      // 平台外框就是 transferSize，阴影向右下多出 PLATFORM_SHADOW
      const fake = fakeCtx();
      drawTransferPlatform(fake.ctx, theme, slots);
      const b = fake.bounds();
      expect(b.x0).toBeCloseTo(-w / 2, 9);
      expect(b.y0).toBeCloseTo(-h / 2, 9);
      expect(b.x1).toBeCloseTo(w / 2 + PLATFORM_SHADOW, 9);
      expect(b.y1).toBeCloseTo(h / 2 + PLATFORM_SHADOW, 9);
      const ring = fakeCtx();
      drawTransferSelection(ring.ctx, theme, slots);
      const s = ring.bounds();
      const sel = selectionTexture(slots);
      expect(s.x0 + sel.ox).toBeGreaterThanOrEqual(0);
      expect(s.x1 + sel.ox).toBeLessThanOrEqual(sel.w);
      expect(s.y0 + sel.oy).toBeGreaterThanOrEqual(0);
      expect(s.y1 + sel.oy).toBeLessThanOrEqual(sel.h);
      expect(s.x0).toBeCloseTo(-w / 2 - SELECT_GAP, 9);
    }
    const mark = fakeCtx();
    drawChargeMark(mark.ctx, theme);
    const m = mark.bounds();
    expect(m.x0 + CHARGE_MARK_TEXTURE.ox).toBeGreaterThanOrEqual(0);
    expect(m.x1 + CHARGE_MARK_TEXTURE.ox).toBeLessThanOrEqual(CHARGE_MARK_TEXTURE.w);
    expect(m.y0 + CHARGE_MARK_TEXTURE.oy).toBeGreaterThanOrEqual(0);
    expect(m.y1 + CHARGE_MARK_TEXTURE.oy).toBeLessThanOrEqual(CHARGE_MARK_TEXTURE.h);
  });

  it('虚影鼠标在上面时线更粗，充电位数多画几个角标：笔画数随充电位数增加', () => {
    const theme = themeFor('day');
    const plain = fakeCtx();
    drawTransferGhost(plain.ctx, theme, 2, false);
    const hover = fakeCtx();
    drawTransferGhost(hover.ctx, theme, 2, true);
    expect(Math.max(...hover.widths)).toBeGreaterThan(Math.max(...plain.widths));
    const two = fakeCtx();
    drawTransferPlatform(two.ctx, theme, 2);
    const three = fakeCtx();
    drawTransferPlatform(three.ctx, theme, 3);
    expect(three.colors.length).toBeGreaterThan(two.colors.length);
  });
});

describe('渲染器怎样用它们', () => {
  const renderer = code('src/render/map-renderer.ts');

  it('渲染器每帧调用取数函数：平台、候选位置的虚影、座位，平台算屋顶一样的占地（航线在它上面断开，字躲开它）', () => {
    expect(renderer).toContain('transferSites(state)');
    expect(renderer).toContain('candidateSites(state)');
    expect(renderer).toContain('this.transferSeats.update(state, nowSteps)');
    expect(renderer).toContain('roofRects.push(inflate(rect, 3));');
    expect(renderer).toContain('occupied.push(board.boundsOf(rect));');
    expect(renderer).toContain('this.placeTransfers(frame, roofRects, occupied, P);');
  });

  it('平台在站点屋顶的上面，选中圈和停着的飞机的下面，补电的标记在停着的飞机上面，都在飞行的飞机下面', () => {
    const layers = renderer.slice(renderer.indexOf('private readonly layers = {'), renderer.indexOf('private statics!'));
    const order = ['stations', 'transfers', 'selection', 'parked', 'ground', 'marks', 'drones'].map((name) => layers.indexOf(`${name}: new Container()`));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(renderer).toContain('transferPlatforms: mk(layers.transfers, Texture.WHITE),');
    expect(renderer).toContain("transferMarks: mk(layers.marks, this.atlas.get('chargeMark')),");
  });

  it('补电和排队的飞机：落定之后画成停着的样子（没有衬边和影子），落下来的过程里是飞着的样子越落越小，只有补电的飞机旁边有闪电', () => {
    expect(renderer).toContain('case DroneState.Charge:');
    expect(renderer).toContain('case DroneState.TransferQueue: {');
    expect(renderer).toContain('const rest = cargoDrone ? SEAT_SCALE_CARGO : SEAT_SCALE;');
    expect(renderer).toContain("if (seat?.kind === 'charge') this.placeChargeMark(seat, P);");
    expect(renderer).toContain('this.transferSeats.reset();');
  });

  it('游戏页面把选中的中转站和候选位置的虚影交给渲染器，点选的目标每帧换新', () => {
    const game = code('src/ui/game.ts');
    expect(game).toContain('selectedTransfer: selectedTransfer.peek(),');
    expect(game).toContain("transfers: challenge === null ? transferSites(game).map((site) => ({ key: site.station, rect: transferRect(site) })) : [],");
    expect(game).toContain('transferSpots: transferGhosts.map((site) => ({ key: site.spot, rect: transferRect(site) })),');
    expect(game).toContain("hover.kind === 'transferSpot' && hover.spot === site.spot");
  });
});
