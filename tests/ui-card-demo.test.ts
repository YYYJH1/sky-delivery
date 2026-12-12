// 调度策略卡背面的演示：每张卡都有一段，脚本讲的是这张卡的规则，一帧一帧的画面，播放（减少动态效果时只画最后一帧），翻面的状态，
// 以及「演示」按钮的键盘操作。画布上的画法在浏览器里才能跑，这里测脚本、时间和部件的写法。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DISTRICTS, MOUNTAIN_DISTRICTS, RULE_IDS, STR, fmt, ruleCard } from '../src/content/strings.zh.ts';
import { advance } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { PRIO_KEY, PRIO_RULES, computeBoard, offeredRules } from '../src/ui/board.ts';
import {
  DEMO_HEIGHT,
  DEMO_WIDTH,
  REDUCED_MOTION_QUERY,
  SLOT_GAP,
  amountBox,
  amountText,
  boxesOverlap,
  compile,
  demoSeconds,
  finalTime,
  frameAt,
  homeOf,
  padBox,
  pickPoint,
  playbackAt,
  railEnd,
  runDemo,
  shopBox,
  slotPoint,
  stationBox,
  toggleShown,
} from '../src/ui/card-demo.ts';
import type { DemoClock, DemoFrame, DemoScript, DemoStation } from '../src/ui/card-demo.ts';
import { DEMOS, demoOf } from '../src/ui/card-demo-scripts.ts';
import { campaignOf, campaignState, unlockAll } from './campaign-helpers.ts';

const UI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ui');
const read = (name: string): string => readFileSync(join(UI, name), 'utf8');

/** 调度台上每一张卡都开放时（含片区优先）列出的卡的键。 */
function boardKeys(): string[] {
  const state: SimState = unlockAll(campaignState());
  campaignOf(state).districts[1]!.open = true;
  advance(state, 1);
  const view = computeBoard(state, null);
  if (view === null) throw new Error('no board');
  return view.columns.flatMap((column) => column.cards.map((card) => card.key));
}

function demo(key: string): DemoScript {
  const script = demoOf(key);
  if (script === null) throw new Error(`no demo for ${key}`);
  return script;
}

// ---- 每张卡都有演示 ----

describe('每张卡都有演示', () => {
  it('调度台上列出的每一张卡都有一段演示，新加的卡没有演示时这里失败', () => {
    const keys = boardKeys();
    expect(keys.length).toBeGreaterThanOrEqual(9);
    for (const key of keys) expect(demoOf(key), `卡 ${key}`).not.toBeNull();
  });

  it('内容表里每一栏列的卡都有演示，三张「{片区}优先」合成一张，键是 prio', () => {
    for (const column of ['select', 'pool', 'zone'] as const) {
      for (const id of offeredRules(column)) {
        const key = PRIO_RULES.includes(id) ? PRIO_KEY : id;
        expect(demoOf(key), `规则 ${id}`).not.toBeNull();
      }
    }
  });

  it('核心的规则编号里，除了经营模式调度台没有的单独配送，每一个都有演示', () => {
    for (const id of RULE_IDS) {
      if (id === 'single') continue;
      const key = (PRIO_RULES as readonly string[]).includes(id) ? PRIO_KEY : id;
      expect(demoOf(key), `规则 ${id}`).not.toBeNull();
    }
  });

  it('每一段演示都对应调度台上的一张卡，没有多出来的', () => {
    const keys = new Set(boardKeys());
    for (const key of Object.keys(DEMOS)) expect(keys.has(key), `演示 ${key}`).toBe(true);
  });

  it('没有这张卡的键时返回空，不抛错', () => {
    expect(demoOf('nothing')).toBeNull();
    expect(demoOf('constructor')).toBeNull();
  });

  it('按钮文字取自词表，读屏用的名称带卡名', () => {
    expect(STR.board.demo).toBe('查看演示');
    expect(fmt(STR.board.demoLabel, { card: '先到先送' })).toBe('先到先送演示');
  });
});

// ---- 脚本自身没有毛病 ----

describe('脚本自洽', () => {
  const keys = Object.keys(DEMOS);

  it('每个脚本都能编译：引用的站、店、收货点都在，每张订单取一次送一次', () => {
    for (const key of keys) {
      const script = demo(key);
      const line = compile(script);
      expect(line.orders.size, key).toBe(script.orders.length);
      for (const track of line.orders.values()) {
        expect(track.pickedAt, `${key} ${track.order.id}`).toBeGreaterThan(track.order.placedAt);
        expect(track.droppedAt, `${key} ${track.order.id}`).toBeGreaterThan(track.pickedAt);
      }
      for (const id of [...script.stations.map((s) => s.id), ...script.shops.map((s) => s.id), ...script.pads.map((p) => p.id), ...script.orders.map((o) => o.id)]) {
        expect(id.length, key).toBeGreaterThan(0);
      }
    }
  });

  it('订单挂在店的票杆上，位置不超出票杆，同一个位置只挂一张', () => {
    for (const key of keys) {
      const script = demo(key);
      const used = new Set<string>();
      for (const order of script.orders) {
        const shop = script.shops.find((s) => s.id === order.shop);
        expect(shop, `${key} ${order.id}`).toBeDefined();
        expect(order.slot, `${key} ${order.id}`).toBeLessThan(shop!.slots);
        const slot = `${order.shop}:${order.slot}`;
        expect(used.has(slot), `${key} ${slot}`).toBe(false);
        used.add(slot);
        expect(script.pads.some((p) => p.id === order.pad), `${key} ${order.id}`).toBe(true);
      }
    }
  });

  it('一个循环约 4 秒：不短于 3 秒，不长于 5.5 秒', () => {
    for (const key of keys) {
      const seconds = demoSeconds(demo(key));
      expect(seconds, key).toBeGreaterThanOrEqual(3);
      expect(seconds, key).toBeLessThanOrEqual(5.5);
    }
  });

  it('站、店、收货点都在画面里，互相不叠在一起', () => {
    for (const key of keys) {
      const script = demo(key);
      const boxes = [
        ...script.stations.map((s) => ({ name: `站 ${s.id}`, box: stationBox(s) })),
        ...script.shops.map((s) => ({ name: `店 ${s.id}`, box: shopBox(s) })),
        ...script.pads.map((p) => ({ name: `收货点 ${p.id}`, box: padBox(p) })),
      ];
      for (const { name, box } of boxes) {
        expect(box.left, `${key} ${name}`).toBeGreaterThanOrEqual(0);
        expect(box.top, `${key} ${name}`).toBeGreaterThanOrEqual(0);
        expect(box.right, `${key} ${name}`).toBeLessThanOrEqual(DEMO_WIDTH);
        expect(box.bottom, `${key} ${name}`).toBeLessThanOrEqual(DEMO_HEIGHT);
      }
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          expect(boxesOverlap(boxes[i]!.box, boxes[j]!.box), `${key} ${boxes[i]!.name} 和 ${boxes[j]!.name}`).toBe(false);
        }
      }
    }
  });

  it('一架无人机的行程不重叠：前一趟回站以后下一趟才出发', () => {
    for (const key of keys) {
      const line = compile(demo(key));
      for (const track of line.drones) {
        let end = 0;
        for (const s of track.segments) {
          expect(s.t0, `${key} ${track.drone.id}`).toBeGreaterThanOrEqual(end - 1e-9);
          end = s.t1;
        }
      }
    }
  });
});

// ---- 每段演示讲的是这张卡的规则 ----

function pickOrder(script: DemoScript): string[] {
  return [...compile(script).orders.values()].sort((a, b) => a.pickedAt - b.pickedAt).map((t) => t.order.id);
}

function placedOrder(script: DemoScript): string[] {
  return [...script.orders].sort((a, b) => a.placedAt - b.placedAt).map((o) => o.id);
}

function stationOf(script: DemoScript, orderId: string): DemoStation {
  return compile(script).orders.get(orderId)!.station;
}

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** 从这座站出发，到店取餐，送到收货点，回站，一趟的飞行距离。 */
function roundTrip(script: DemoScript, orderId: string): number {
  const order = script.orders.find((o) => o.id === orderId)!;
  const shop = script.shops.find((s) => s.id === order.shop)!;
  const pad = script.pads.find((p) => p.id === order.pad)!;
  const home = homeOf(stationOf(script, orderId));
  const pick = pickPoint(shop, order.slot);
  return dist(home, pick) + dist(pick, pad) + dist(pad, home);
}

function remainingAt(script: DemoScript, orderId: string, t: number): number {
  const order = script.orders.find((o) => o.id === orderId)!;
  return Math.max(0, order.bar - order.drain * Math.max(0, t - order.placedAt));
}

function firstStart(script: DemoScript): number {
  return Math.min(...script.trips.map((trip) => trip.start));
}

describe('先到先送', () => {
  const script = demo('fifo');

  it('按下单的先后取走，小票下面的序号就是取走的先后', () => {
    expect(pickOrder(script)).toEqual(placedOrder(script));
    const line = compile(script);
    for (const order of script.orders) expect(order.label).toBe(String(line.orders.get(order.id)!.ordinal));
    expect(script.orders.map((o) => o.label)).toEqual(['1', '2', '3']);
  });

  it('取走的先后和往返的远近无关：不是近的先送', () => {
    const byDistance = [...script.orders].sort((a, b) => roundTrip(script, a.id) - roundTrip(script, b.id)).map((o) => o.id);
    expect(pickOrder(script)).not.toEqual(byDistance);
  });

  it('每趟只送一单，三单都准时送到', () => {
    const line = compile(script);
    expect(new Set([...line.orders.values()].map((t) => t.trip)).size).toBe(3);
    for (const track of line.orders.values()) expect(track.late).toBe(false);
  });
});

describe('时限优先', () => {
  const script = demo('deadline');
  const line = compile(script);

  it('已经赶不上的一张最后取，其余的按剩余时间从少到多取', () => {
    const order = pickOrder(script);
    const late = script.orders.filter((o) => line.orders.get(o.id)!.late).map((o) => o.id);
    expect(late).toHaveLength(1);
    expect(order[order.length - 1]).toBe(late[0]);
    const at = firstStart(script);
    const reachable = order.filter((id) => !late.includes(id));
    const remaining = reachable.map((id) => remainingAt(script, id, at));
    expect(remaining).toEqual([...remaining].sort((a, b) => a - b));
    expect(new Set(remaining).size).toBe(remaining.length);
  });

  it('不是先到先送：最后下单的那一张反而最先取', () => {
    expect(pickOrder(script)).not.toEqual(placedOrder(script));
    expect(pickOrder(script)[0]).toBe(placedOrder(script)[placedOrder(script).length - 1]);
  });

  it('还赶得上的两张准时送到，赶不上的一张超时送到', () => {
    const lateIds = [...line.orders.values()].filter((t) => t.late).map((t) => t.order.id);
    expect(lateIds).toHaveLength(1);
    expect(script.orders.find((o) => o.id === lateIds[0])!.bar).toBe(0);
  });
});

describe('短程优先', () => {
  const script = demo('roundtrip');

  it('往返用时短的先取', () => {
    const order = pickOrder(script);
    const lengths = order.map((id) => roundTrip(script, id));
    expect(lengths).toEqual([...lengths].sort((a, b) => a - b));
    expect(new Set(lengths).size).toBe(lengths.length);
  });

  it('远店的订单先下单也排在后面，一近一远两家店', () => {
    const placed = placedOrder(script);
    expect(pickOrder(script)).not.toEqual(placed);
    expect(new Set(script.orders.map((o) => o.shop)).size).toBe(2);
    expect(roundTrip(script, placed[0]!)).toBeGreaterThan(2 * roundTrip(script, placed[1]!));
  });
});

describe('{片区}优先', () => {
  const script = demo('prio');
  const chosen = script.pads.filter((p) => p.hue === 'green').map((p) => p.id);

  it('选中的片区（圈起来的、绿色的收货点）的订单先取，别的片区的订单排在后面', () => {
    const order = pickOrder(script);
    const isChosen = (id: string): boolean => chosen.includes(script.orders.find((o) => o.id === id)!.pad);
    const flags = order.map(isChosen);
    expect(flags).toEqual([...flags].sort((a, b) => Number(b) - Number(a)));
    expect(flags.some(Boolean)).toBe(true);
    expect(flags.some((f) => !f)).toBe(true);
  });

  it('最先下单的是别的片区的订单，所以不是先到先送', () => {
    const first = script.orders.find((o) => o.id === placedOrder(script)[0])!;
    expect(chosen.includes(first.pad)).toBe(false);
    expect(pickOrder(script)).not.toEqual(placedOrder(script));
  });

  it('小票和收货点按片区着色，手画的框圈住选中片区的收货点，不圈别的片区', () => {
    for (const order of script.orders) expect(order.hue).toBe(script.pads.find((p) => p.id === order.pad)!.hue);
    const ring = script.rings![0]!;
    const inside = (id: string): boolean => {
      const box = padBox(script.pads.find((p) => p.id === id)!);
      return box.left >= ring.x && box.right <= ring.x + ring.w && box.top >= ring.y && box.bottom <= ring.y + ring.h;
    };
    for (const pad of script.pads) expect(inside(pad.id), pad.id).toBe(chosen.includes(pad.id));
  });
});

/** 在整个循环里一帧一帧找：有没有哪一帧某架无人机带着 n 张订单。 */
function maxCargo(script: DemoScript): number {
  let most = 0;
  for (let t = 0; t < demoSeconds(script); t += 0.02) for (const drone of frameAt(script, t).drones) most = Math.max(most, drone.cargo);
  return most;
}

describe('同店合并', () => {
  const script = demo('same');
  const line = compile(script);

  it('同一家店的两张订单装在同一趟里，另一家店的订单另走一趟', () => {
    const byShop = new Map<string, string[]>();
    for (const order of script.orders) byShop.set(order.shop, [...(byShop.get(order.shop) ?? []), order.id]);
    const pairs = [...byShop.values()].filter((ids) => ids.length === 2);
    const singles = [...byShop.values()].filter((ids) => ids.length === 1);
    expect(pairs).toHaveLength(1);
    expect(singles).toHaveLength(1);
    expect(line.orders.get(pairs[0]![0]!)!.trip).toBe(line.orders.get(pairs[0]![1]!)!.trip);
    expect(line.orders.get(singles[0]![0]!)!.trip).not.toBe(line.orders.get(pairs[0]![0]!)!.trip);
  });

  it('不是先到先送：中间下单的另一家店的订单排在合并的一趟后面', () => {
    expect(placedOrder(script)[1]).toBe(singleOrder());
    expect(pickOrder(script)[pickOrder(script).length - 1]).toBe(singleOrder());
    function singleOrder(): string {
      return script.orders.find((o) => script.orders.filter((x) => x.shop === o.shop).length === 1)!.id;
    }
  });

  it('一趟装两张：飞机带着两张订单飞，收货点上的序号是行程的先后，同一趟的两张序号相同', () => {
    expect(maxCargo(script)).toBe(2);
    expect(script.numbering).toBe('trip');
    const final = frameAt(script, finalTime(script));
    expect(final.marks.map((m) => m.number).sort()).toEqual(['1', '1', '2']);
  });
});

describe('顺路合并', () => {
  const script = demo('any');
  const line = compile(script);

  it('两家不同的店的订单装在同一趟里', () => {
    expect(script.shops).toHaveLength(2);
    const [a, b] = script.orders;
    expect(a!.shop).not.toBe(b!.shop);
    expect(line.orders.get(a!.id)!.trip).toBe(line.orders.get(b!.id)!.trip);
    expect(maxCargo(script)).toBe(2);
  });

  it('两家店在去收货点的路上：绕路不到一成五', () => {
    const [first, second] = pickOrder(script).map((id) => script.orders.find((o) => o.id === id)!);
    const home = homeOf(script.stations[0]!);
    const p1 = pickPoint(script.shops.find((s) => s.id === first!.shop)!, first!.slot);
    const p2 = pickPoint(script.shops.find((s) => s.id === second!.shop)!, second!.slot);
    const pad = script.pads.find((p) => p.id === second!.pad)!;
    expect(dist(home, p1) + dist(p1, p2) + dist(p2, pad)).toBeLessThan(1.15 * dist(home, pad));
  });
});

/** 全站协同的参照：每张订单下单时，从空闲的无人机里挑离店最近的，也就是最快到店的。 */
function nearestIdle(script: DemoScript): string[] {
  const line = compile(script);
  const freeAt = new Map<string, number>(script.drones.map((d) => [d.id, 0] as const));
  const chosen: string[] = [];
  for (const orderId of placedOrder(script)) {
    const order = script.orders.find((o) => o.id === orderId)!;
    const shop = script.shops.find((s) => s.id === order.shop)!;
    const idle = script.drones.filter((d) => freeAt.get(d.id)! <= order.placedAt);
    expect(idle.length, `下单时 ${orderId} 有空闲的无人机`).toBeGreaterThan(0);
    const best = idle.reduce((a, b) => {
      const da = dist(homeOf(script.stations.find((s) => s.id === a.station)!), pickPoint(shop, order.slot));
      const db = dist(homeOf(script.stations.find((s) => s.id === b.station)!), pickPoint(shop, order.slot));
      return da <= db ? a : b;
    });
    chosen.push(best.id);
    const track = line.drones.find((t) => t.drone.id === best.id)!;
    freeAt.set(best.id, track.tripEnds.get(line.orders.get(orderId)!.trip)!);
  }
  return chosen;
}

function nearestStation(script: DemoScript, orderId: string): DemoStation {
  const order = script.orders.find((o) => o.id === orderId)!;
  const point = pickPoint(script.shops.find((s) => s.id === order.shop)!, order.slot);
  return script.stations.reduce((a, b) => (dist(homeOf(a), point) <= dist(homeOf(b), point) ? a : b));
}

describe('全站协同', () => {
  const script = demo('global');
  const line = compile(script);

  it('每张订单由下单时空闲的无人机里最快到店的那一架去送', () => {
    const expected = nearestIdle(script);
    const actual = placedOrder(script).map((id) => line.orders.get(id)!.drone);
    expect(actual).toEqual(expected);
  });

  it('两座站都出了无人机，其中一张订单由不是离店最近的那座站去送', () => {
    expect(new Set([...line.orders.values()].map((t) => t.station.id)).size).toBe(2);
    expect([...line.orders.values()].some((t) => t.station.id !== nearestStation(script, t.order.id).id)).toBe(true);
  });

  it('小票边框的颜色是去送它的那座站的颜色，两座站的颜色都出现', () => {
    const colors = new Set<string>();
    for (let t = 0; t < demoSeconds(script); t += 0.05) for (const ticket of frameAt(script, t).tickets) colors.add(ticket.edge);
    expect(colors).toEqual(new Set(['steel', 'amber']));
  });
});

describe('延迟支援', () => {
  const script = demo('hybrid');
  const line = compile(script);
  const held = script.orders.find((o) => o.holdUntil !== undefined)!;
  const heldTrack = line.orders.get(held.id)!;
  const prompt = script.orders.find((o) => o.holdUntil === undefined)!;

  it('不用等的订单马上由离店最近的站接，要等的订单先等', () => {
    expect(line.orders.get(prompt.id)!.station.id).toBe(nearestStation(script, prompt.id).id);
    expect(line.orders.get(prompt.id)!.pickedAt).toBeLessThan(held.holdUntil!);
    expect(held.holdUntil!).toBeGreaterThan(held.placedAt + 0.5);
  });

  it('等的这一段里，最近的站的无人机一直在忙，等满以后才由另一座站接走', () => {
    const nearest = nearestStation(script, held.id);
    expect(heldTrack.station.id).not.toBe(nearest.id);
    expect(heldTrack.pickedAt).toBeGreaterThanOrEqual(held.holdUntil!);
    const busy = line.orders.get(prompt.id)!;
    const busyTrack = line.drones.find((t) => t.drone.id === busy.drone)!;
    expect(busy.station.id).toBe(nearest.id);
    expect(busy.order.placedAt).toBeLessThanOrEqual(held.placedAt);
    expect(busyTrack.tripEnds.get(busy.trip)!).toBeGreaterThanOrEqual(held.holdUntil!);
  });

  it('等的时候边框是蓝黑，周围的圈一点点画满，等满以后圈没了，边框换成接单的站的颜色', () => {
    const during = frameAt(script, (held.placedAt + held.holdUntil!) / 2).tickets.find((t) => t.id === held.id)!;
    expect(during.edge).toBe('ink');
    expect(during.wait).toBeGreaterThan(0.3);
    expect(during.wait).toBeLessThan(0.7);
    const early = frameAt(script, held.placedAt + 0.3).tickets.find((t) => t.id === held.id)!;
    expect(early.wait!).toBeLessThan(during.wait!);
    const after = frameAt(script, held.holdUntil! + 0.05).tickets.find((t) => t.id === held.id)!;
    expect(after.wait).toBeNull();
    expect(after.edge).toBe(heldTrack.station.color);
  });
});

describe('仅限最近站点', () => {
  const script = demo('strict');
  const line = compile(script);

  it('每张订单都由离店最近的那座站去送', () => {
    for (const track of line.orders.values()) expect(track.station.id, track.order.id).toBe(nearestStation(script, track.order.id).id);
    expect(new Set([...line.orders.values()].map((t) => t.station.id)).size).toBe(2);
  });

  it('最近的站没有空闲无人机时订单继续等：另一座站的无人机早已回站闲着，也不来接', () => {
    const waiting = [...line.orders.values()].filter((t) => {
      const other = line.drones.find((d) => d.station.id !== t.station.id)!;
      const otherIdleFrom = Math.max(...[...other.tripEnds.values()]);
      return t.pickedAt > otherIdleFrom && t.order.placedAt < otherIdleFrom;
    });
    expect(waiting).toHaveLength(1);
    expect(waiting[0]!.station.id).toBe(nearestStation(script, waiting[0]!.order.id).id);
  });

  it('等的代价：这一张订单超时送到，收货点上留的是超时的记号', () => {
    const late = [...line.orders.values()].filter((t) => t.late);
    expect(late).toHaveLength(1);
    const final = frameAt(script, finalTime(script));
    expect(final.marks.filter((m) => m.late)).toHaveLength(1);
  });
});

/** 收入优先的参照：订单金额除以整趟的飞行距离，只看金额和位置，不看脚本里排的行程。 */
function incomeRate(script: DemoScript, orderId: string): number {
  return script.orders.find((o) => o.id === orderId)!.amount! / roundTrip(script, orderId);
}

describe('收入优先', () => {
  const script = demo('income');
  const line = compile(script);
  const byRate = [...script.orders].sort((a, b) => incomeRate(script, b.id) - incomeRate(script, a.id)).map((o) => o.id);

  it('按金额除以整趟飞行距离从高到低取走', () => {
    expect(pickOrder(script)).toEqual(byRate);
  });

  it('单位距离收入两两相差两成五以上，先后一眼看得出，不会因为位置稍有偏差就换了次序', () => {
    for (let i = 1; i < byRate.length; i++) {
      expect(incomeRate(script, byRate[i - 1]!) / incomeRate(script, byRate[i]!), `${byRate[i - 1]} 和 ${byRate[i]}`).toBeGreaterThanOrEqual(1.25);
    }
  });

  it('三张订单各标一个金额，金额和整趟距离都互不相同', () => {
    expect(script.orders).toHaveLength(3);
    const amounts = script.orders.map((o) => o.amount);
    expect(amounts.every((a) => a !== undefined && Number.isInteger(a) && a > 0)).toBe(true);
    expect(new Set(amounts).size).toBe(3);
    expect(new Set(script.orders.map((o) => Math.round(roundTrip(script, o.id)))).size).toBe(3);
  });

  it('先取的一张既不是往返最近的，也不是金额最大的', () => {
    const first = pickOrder(script)[0]!;
    const nearest = [...script.orders].sort((a, b) => roundTrip(script, a.id) - roundTrip(script, b.id))[0]!.id;
    const biggest = [...script.orders].sort((a, b) => b.amount! - a.amount!)[0]!.id;
    expect(first).not.toBe(nearest);
    expect(first).not.toBe(biggest);
  });

  it('和短程优先、先到先送都不同：往返最近的一张排最后，金额最大的排第二，次序与下单先后也对不上', () => {
    const byDistance = [...script.orders].sort((a, b) => roundTrip(script, a.id) - roundTrip(script, b.id)).map((o) => o.id);
    expect(pickOrder(script)).not.toEqual(byDistance);
    expect(pickOrder(script)[2]).toBe(byDistance[0]);
    const biggest = [...script.orders].sort((a, b) => b.amount! - a.amount!)[0]!.id;
    expect(pickOrder(script)[1]).toBe(biggest);
    expect(pickOrder(script)).not.toEqual(placedOrder(script));
  });

  it('每趟只送一单，三单都准时送到', () => {
    expect(new Set([...line.orders.values()].map((t) => t.trip)).size).toBe(3);
    for (const track of line.orders.values()) expect(track.late).toBe(false);
  });

  it('三张小票同时挂在票杆上时，每张下面都写着自己的金额，写法取自词表', () => {
    const tickets = frameAt(script, 0.6).tickets;
    expect(tickets).toHaveLength(3);
    for (const ticket of tickets) expect(ticket.amount, ticket.id).toBe(script.orders.find((o) => o.id === ticket.id)!.amount);
    expect(tickets.map((t) => amountText(t.amount!)).sort()).toEqual(script.orders.map((o) => amountText(o.amount!)).sort());
    expect(amountText(15)).toBe('¥15');
  });

  it('送到以后收货点上写的是这张订单的金额，序号是取走的先后：减少动态效果时只画最后一帧，这一帧里就都有了', () => {
    const frame = frameAt(script, playbackAt(script, 0, true).t);
    expect(frame.marks).toHaveLength(3);
    for (const mark of frame.marks) {
      const order = script.orders.find((o) => script.pads.find((p) => p.id === o.pad)!.x === mark.x)!;
      expect(mark.amount, order.id).toBe(order.amount);
      expect(mark.number, order.id).toBe(String(pickOrder(script).indexOf(order.id) + 1));
    }
  });

  it('小票下面的金额不出画面，不压在站、收货点上，两个金额之间也不相碰', () => {
    const shop = script.shops[0]!;
    const amounts = script.orders.map((o) => ({ name: `金额 ${o.id}`, box: amountBox(shop, o.slot) }));
    const others = [...script.stations.map((s) => ({ name: `站 ${s.id}`, box: stationBox(s) })), ...script.pads.map((p) => ({ name: `收货点 ${p.id}`, box: padBox(p) }))];
    for (const { name, box } of amounts) {
      expect(box.left, name).toBeGreaterThanOrEqual(0);
      expect(box.top, name).toBeGreaterThanOrEqual(0);
      expect(box.right, name).toBeLessThanOrEqual(DEMO_WIDTH);
      expect(box.bottom, name).toBeLessThanOrEqual(DEMO_HEIGHT);
      for (const other of others) expect(boxesOverlap(box, other.box), `${name} 和 ${other.name}`).toBe(false);
    }
    for (let i = 0; i < amounts.length; i++) {
      for (let j = i + 1; j < amounts.length; j++) expect(boxesOverlap(amounts[i]!.box, amounts[j]!.box), `${amounts[i]!.name} 和 ${amounts[j]!.name}`).toBe(false);
    }
  });

  it('票杆的间距放宽：相邻两张小票的中心相距 24 像素以上，三个字符的金额约 19 像素宽，两个金额之间留得出空隙', () => {
    const shop = script.shops[0]!;
    const gap = slotPoint(shop, 1).x - slotPoint(shop, 0).x;
    expect(gap).toBeGreaterThan(SLOT_GAP);
    expect(gap).toBeGreaterThanOrEqual(24);
  });

  it('别的卡的小票和收货点不写金额', () => {
    for (const key of Object.keys(DEMOS)) {
      if (key === 'income') continue;
      const other = demo(key);
      for (let t = 0; t < demoSeconds(other); t += 0.25) {
        const frame = frameAt(other, t);
        expect(frame.tickets.every((x) => x.amount === null), key).toBe(true);
        expect(frame.marks.every((m) => m.amount === null), key).toBe(true);
      }
    }
  });
});

describe('票杆的间距', () => {
  const shop = { id: 'x', x: 62, y: 30, slots: 3 };

  it('不给间距就是默认的间距，给了就照给的排，店的外框跟着变宽', () => {
    expect(slotPoint(shop, 1).x - slotPoint(shop, 0).x).toBe(SLOT_GAP);
    expect(railEnd(shop)).toBe(62 + 3 * SLOT_GAP + 8);
    const wide = { ...shop, gap: 26 };
    expect(slotPoint(wide, 2).x - slotPoint(wide, 0).x).toBe(52);
    expect(slotPoint(wide, 0).x).toBe(62 + 4 + 13);
    expect(railEnd(wide)).toBe(62 + 3 * 26 + 8);
    expect(shopBox(wide).right - shopBox(shop).right).toBe(3 * (26 - SLOT_GAP));
  });
});

// ---- 一帧一帧的画面 ----

describe('某一帧', () => {
  const keys = Object.keys(DEMOS);

  it('开头：无人机都停在站里空着，没有送达的记号', () => {
    for (const key of keys) {
      const frame = frameAt(demo(key), 0);
      for (const drone of frame.drones) {
        expect(drone.cargo, key).toBe(0);
        expect(drone.flying, key).toBe(false);
        expect(drone.heading, key).toBe(0);
      }
      expect(frame.marks, key).toHaveLength(0);
      expect(frame.trails, key).toHaveLength(0);
    }
  });

  it('最后一帧：订单全部送到，小票都取走了，无人机回站停好，航线和记号还完全显示', () => {
    for (const key of keys) {
      const script = demo(key);
      const frame = frameAt(script, finalTime(script));
      expect(frame.tickets, key).toHaveLength(0);
      expect(frame.marks, key).toHaveLength(script.orders.length);
      expect(frame.fade, key).toBe(1);
      for (const drone of frame.drones) {
        const home = homeOf(script.stations.find((s) => s.id === script.drones.find((d) => d.id === drone.id)!.station)!);
        expect(drone.cargo, key).toBe(0);
        expect(Math.hypot(drone.x - home.x, drone.y - home.y), key).toBeLessThan(0.01);
        expect(drone.flying, key).toBe(false);
      }
      expect(frame.pads.every((p) => !p.active), key).toBe(true);
    }
  });

  it('按取走的先后标序号的卡，最后一帧里收货点上的序号是 1 到 n 各一个', () => {
    for (const key of keys) {
      const script = demo(key);
      if (script.numbering !== 'pick') continue;
      const numbers = frameAt(script, finalTime(script)).marks.map((m) => m.number).sort();
      expect(numbers, key).toEqual(script.orders.map((_, i) => String(i + 1)));
    }
  });

  it('循环：过了一个循环又从头开始，快结束时航线和记号淡出', () => {
    for (const key of keys) {
      const script = demo(key);
      const seconds = demoSeconds(script);
      expect(frameAt(script, seconds + 1.234), key).toEqual(frameAt(script, 1.234));
      expect(frameAt(script, seconds - 0.05).fade, key).toBeLessThan(1);
      expect(frameAt(script, seconds - 0.05).fade, key).toBeGreaterThan(0);
      expect(frameAt(script, 0.5).fade, key).toBe(1);
    }
  });

  it('时限优先：开头就能看到已超时、快超时和时间充裕的三张小票', () => {
    const states = new Set(frameAt(demo('deadline'), 0.6).tickets.map((t) => t.state));
    expect(states).toEqual(new Set(['late', 'urgent', 'ok']));
  });

  it('小票出现：下单以后从小放大，之前没有', () => {
    const script = demo('fifo');
    const second = script.orders[1]!;
    expect(frameAt(script, second.placedAt - 0.01).tickets.some((t) => t.id === second.id)).toBe(false);
    const early = frameAt(script, second.placedAt + 0.03).tickets.find((t) => t.id === second.id)!;
    const later = frameAt(script, second.placedAt + 0.5).tickets.find((t) => t.id === second.id)!;
    expect(early.scale).toBeLessThan(later.scale);
    expect(later.scale).toBe(1);
  });

  it('带货的无人机：取走小票以后才有货，送到收货点就卸下', () => {
    const script = demo('fifo');
    const track = compile(script).orders.get('o1')!;
    const cargoAt = (t: number): number => frameAt(script, t).drones[0]!.cargo;
    expect(cargoAt(track.pickedAt - 0.02)).toBe(0);
    expect(cargoAt(track.pickedAt + 0.05)).toBe(1);
    expect(cargoAt(track.droppedAt + 0.02)).toBe(0);
  });
});

// ---- 播放：减少动态效果时只画最后一帧，停掉以后不再画 ----

/** 手动推进的时钟：请求的帧留着，由测试决定什么时候来。 */
function fakeClock(): { clock: DemoClock; pending: Map<number, (now: number) => void>; cancelled: number[]; run: (now: number) => void } {
  const pending = new Map<number, (now: number) => void>();
  const cancelled: number[] = [];
  let next = 1;
  return {
    clock: {
      schedule: (callback) => {
        pending.set(next, callback);
        return next++;
      },
      cancel: (handle) => {
        cancelled.push(handle);
        pending.delete(handle);
      },
    },
    pending,
    cancelled,
    run: (now) => {
      const callbacks = [...pending.values()];
      pending.clear();
      for (const callback of callbacks) callback(now);
    },
  };
}

describe('播放', () => {
  const script = demo('hybrid');

  it('正常播放：按经过的时间取帧，一个循环以后从头', () => {
    const seconds = demoSeconds(script);
    expect(playbackAt(script, 1.5, false)).toEqual({ t: 1.5, animating: true });
    expect(playbackAt(script, seconds + 0.25, false).t).toBeCloseTo(0.25, 9);
  });

  it('减少动态效果：不管过了多久，永远是最后一帧，不再往下播', () => {
    for (const elapsed of [0, 1.5, 99]) expect(playbackAt(script, elapsed, true)).toEqual({ t: finalTime(script), animating: false });
  });

  it('减少动态效果时只画一次，画的是最后一帧，不请求任何下一帧', () => {
    const { clock, pending, run } = fakeClock();
    const drawn: DemoFrame[] = [];
    runDemo(script, true, (frame) => drawn.push(frame), clock, 1000);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toEqual(frameAt(script, finalTime(script)));
    expect(pending.size).toBe(0);
    run(5000);
    expect(drawn).toHaveLength(1);
  });

  it('正常播放：先画第一帧，每来一帧画一帧，画的是开始以后经过的时间', () => {
    const { clock, pending, run } = fakeClock();
    const drawn: DemoFrame[] = [];
    runDemo(script, false, (frame) => drawn.push(frame), clock, 1000);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.t).toBe(0);
    expect(pending.size).toBe(1);
    run(1500);
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toEqual(frameAt(script, 0.5));
    expect(pending.size).toBe(1);
    run(1000 + 1000 * (demoSeconds(script) + 0.25));
    expect(drawn[2]!.t).toBeCloseTo(0.25, 9);
  });

  it('停掉：取消已经请求的下一帧，之后不再画，也不再请求', () => {
    const { clock, pending, cancelled, run } = fakeClock();
    const drawn: DemoFrame[] = [];
    const playing = runDemo(script, false, (frame) => drawn.push(frame), clock, 0);
    run(400);
    expect(drawn).toHaveLength(2);
    playing.stop();
    expect(cancelled).toHaveLength(1);
    expect(pending.size).toBe(0);
    run(800);
    expect(drawn).toHaveLength(2);
    playing.redraw();
    expect(drawn).toHaveLength(2);
  });

  it('字体载入完以后重画：减少动态效果时重画的还是最后一帧', () => {
    const { clock } = fakeClock();
    const drawn: DemoFrame[] = [];
    const playing = runDemo(script, true, (frame) => drawn.push(frame), clock, 0);
    playing.redraw();
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toEqual(drawn[0]);
  });

  it('减少动态效果用的媒体查询是系统的 prefers-reduced-motion', () => {
    expect(REDUCED_MOTION_QUERY).toBe('(prefers-reduced-motion: reduce)');
  });
});

// ---- 翻面的状态 ----

describe('翻面', () => {
  it('同一时间只翻一张：点另一张，这一张翻过去，上一张翻回来', () => {
    expect(toggleShown(null, 'fifo')).toBe('fifo');
    expect(toggleShown('fifo', 'deadline')).toBe('deadline');
  });

  it('再点已经翻着的那一张，翻回正面', () => {
    expect(toggleShown('fifo', 'fifo')).toBeNull();
  });

  it('一连串的点：翻、换、翻回、再翻', () => {
    let shown: string | null = null;
    const seen: (string | null)[] = [];
    for (const key of ['fifo', 'strict', 'strict', 'same']) {
      shown = toggleShown(shown, key);
      seen.push(shown);
    }
    expect(seen).toEqual(['fifo', 'strict', null, 'same']);
  });
});

// ---- 金额的画法 ----

describe('金额的画法', () => {
  const draw = read('card-demo-draw.ts');
  const code = draw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const panel = read('board-panel.tsx');

  it('金额用点阵字体画，和小票上的字一样：字体名由部件传进画法，载入以后重画', () => {
    expect(code).toMatch(/12px \$\{fonts\.pixel\}/);
    expect(panel).toMatch(/pixel: 'SkyPixel'/);
    expect(panel).toMatch(/document\.fonts\.load\('12px SkyPixel'/);
    expect(panel).toMatch(/\.then\(run\.redraw\)/);
  });

  it('金额的文字取自词表，小票下面和收货点上都用同一个写法', () => {
    expect(code.match(/amountText\(amount\)/g)).toHaveLength(2);
    expect(code).not.toMatch(/'¥'|"¥"|`¥/);
  });

  it('颜色走色表：小票下面的字是蓝黑，外面描纸白，收货点上是小票白的纸条加热敏黑的字，没有写死的色值', () => {
    expect(code).toMatch(/theme\.pal\.slip/);
    expect(code).toMatch(/theme\.pal\.therm/);
    expect(code).toMatch(/strokeStyle = theme\.pal\.paper/);
    expect(code).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  });

  it('收货点上有金额时画金额纸条，不画对勾，超时送到的描红边。没有金额的卡照旧画对勾', () => {
    expect(code).toMatch(/if \(mark\.amount !== null\) \{\s*drawAmountSlip\(/);
    expect(code).toMatch(/late \? theme\.pal\.red/);
    expect(code).toMatch(/drawOnTimeMark\(ctx, theme\)/);
  });
});

// ---- 「演示」按钮的键盘操作和部件的写法 ----

describe('键盘和部件', () => {
  const panel = read('board-panel.tsx');
  const toggle = panel.slice(panel.indexOf('function DemoToggle('), panel.indexOf('function Picker('));
  const game = read('game.ts');

  it('「演示」是原生按钮：能 Tab 到，回车和空格由浏览器当作点击，按钮自己不拦按键、不去掉焦点', () => {
    expect(toggle).toMatch(/<button\s[^>]*type="button"/);
    expect(toggle).not.toMatch(/tabIndex/i);
    expect(toggle).not.toMatch(/onKeyDown|onKeyUp|onKeyPress/);
    expect(toggle).not.toMatch(/disabled/);
    expect(toggle).toMatch(/aria-pressed=\{flipped\}/);
    expect(toggle).toMatch(/aria-label=\{fmt\(STR\.board\.demoLabel/);
    expect(toggle).toMatch(/onClick=/);
  });

  it('游戏的全局按键处理遇到按钮上的空格不暂停：空格只翻卡', () => {
    const start = game.indexOf("window.addEventListener('keydown'");
    expect(start).toBeGreaterThan(0);
    const handler = game.slice(start, start + 900);
    const space = handler.indexOf("event.key === ' '");
    const guard = handler.indexOf('target instanceof HTMLButtonElement');
    const pause = handler.indexOf('actions.togglePause()');
    expect(space).toBeGreaterThan(0);
    expect(guard).toBeGreaterThan(space);
    expect(pause).toBeGreaterThan(guard);
    expect(handler.slice(guard, pause)).toMatch(/return;/);
  });

  it('每张卡有「演示」，没有演示的卡不画按钮', () => {
    expect(panel).toMatch(/script === null \? null : <DemoToggle/);
    expect(panel).toMatch(/const script = demoOf\(card\.key\)/);
  });

  it('「演示」在磁贴上，在卡名和推演之间：Tab 的顺序是卡名、演示、推演', () => {
    const host = panel.indexOf('data-part={`card-${card.key}`}>');
    expect(host).toBeGreaterThan(0);
    const magnet = panel.slice(host, panel.indexOf('</div>', host));
    expect(magnet.indexOf('class="magnet-name"')).toBeGreaterThanOrEqual(0);
    expect(magnet.indexOf('<DemoToggle')).toBeGreaterThan(magnet.indexOf('class="magnet-name"'));
    expect(magnet.indexOf('<ForecastButton')).toBeGreaterThan(magnet.indexOf('<DemoToggle'));
  });

  it('背面的小图只在翻到背面时才有，翻回正面或者白板收起，部件卸掉，帧循环随之停掉', () => {
    const canvases = panel.match(/<DemoCanvas/g) ?? [];
    expect(canvases).toHaveLength(1);
    expect(panel.indexOf('flipped && script !== null')).toBeGreaterThan(0);
    expect(panel.indexOf('flipped && script !== null')).toBeLessThan(panel.indexOf('<DemoCanvas'));
    // 小图在磁贴和说明之间：说明和取舍照常显示
    expect(panel.indexOf('flipped && script !== null')).toBeLessThan(panel.indexOf('<div class="magnet-notes"'));
    expect(panel).toMatch(/return run\.stop;/);
    // 白板收起时展开的部件整个卸掉，翻面的状态记在它里面
    expect(panel).toMatch(/function ExpandedBoard[\s\S]*useState<string \| null>\(null\)/);
    expect(panel).toMatch(/return <ExpandedBoard /);
  });

  it('减少动态效果：设置传给播放，翻面时的转动也跳过', () => {
    expect(panel).toMatch(/runDemo\(\s*script,\s*reduced,/);
    expect(panel).toMatch(/window\.matchMedia\(REDUCED_MOTION_QUERY\)/);
    expect(panel).toMatch(/if \(reducedMotion\(\)\) return;/);
  });

  it('翻面只在状态里记一张：同一时间只翻一张，点击不往外传', () => {
    expect(panel).toMatch(/toggleShown\(current, key\)/);
    expect(toggle).toMatch(/event\.stopPropagation\(\)/);
  });

  it('样式放在自己的文件里，由部件导入：焦点有轮廓，没有渐变、模糊和阴影', () => {
    const css = read('card-demo.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(panel).toMatch(/import '\.\/card-demo\.css';/);
    expect(css).toMatch(/\.demo-btn:focus-visible\s*\{[^}]*outline:/);
    expect(css).not.toMatch(/gradient|blur|box-shadow|drop-shadow|text-shadow/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  });

  it('磁贴上一行排得下：最长的卡名、「查看演示」、推演进行中的「推演中」和各处的空隙，合计不超过磁贴的内宽', () => {
    const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
    const style = strip(read('style.css'));
    const demo = strip(read('card-demo.css'));
    const block = (css: string, head: string): string => {
      const at = css.indexOf(head);
      expect(at, head).toBeGreaterThanOrEqual(0);
      return css.slice(at, css.indexOf('}', at));
    };
    /** 一个声明里写的几个像素数，例如 padding: 0 2px 0 6px 得到 [0, 2, 0, 6]。 */
    const nums = (css: string, prop: string): number[] => {
      const found = new RegExp(`(?:^|[\\s;{])${prop}:\\s*([^;]+);`).exec(css);
      expect(found, prop).not.toBeNull();
      return (found![1]!.match(/\d+/g) ?? []).map(Number);
    };
    const board = block(style, '.board.expanded {');
    // 两列磁贴：调度台宽，减两边的内边距和列间距，除以二，再减磁贴左右各 1 的边框
    const inner = (nums(board, 'width')[0]! - 2 * nums(board, 'padding')[1]! - nums(block(style, '.cards {'), 'gap')[1]!) / 2 - 2;
    const names = [
      ...RULE_IDS.map((id) => ruleCard(id).name),
      STR.board.prioName,
      ...[...DISTRICTS, STR.city.waterMarket, ...MOUNTAIN_DISTRICTS].map((district) => fmt(STR.board.cards.prioDistrict.name, { district })),
    ];
    const longest = Math.max(...names.map((name) => [...name].length));
    // 最长的卡名是六个字，例如「写字楼区优先」「东坡小区优先」
    expect(longest).toBe(6);
    const namePadding = nums(block(demo, '.magnet-wrap.has-demo .magnet-name {'), 'padding');
    const forecast = block(style, '.magnet .forecast-btn,\n.picker-choice .forecast-btn {');
    // 卡名以外的部分：卡名左右的空隙，查看演示，推演中
    const rest = namePadding[1]! + namePadding[3]!
      + [...STR.board.demo].length * nums(block(demo, '.magnet .demo-btn {'), 'font-size')[0]! + nums(block(demo, '.magnet .demo-btn {'), 'margin-right')[0]!
      + [...STR.hud.forecast.running].length * nums(forecast, 'font-size')[0]! + nums(block(demo, '.magnet-wrap.has-demo .magnet .forecast-btn {'), 'margin-right')[0]!;
    expect([...STR.board.demo].length).toBe(4);
    expect([...STR.hud.forecast.running].length).toBe(3);
    const normalFont = nums(block(style, '.magnet-name {'), 'font-size')[0]!;
    // 最长的卡名六个字，用 18px。合计不超过内宽
    const used = longest * normalFont + rest;
    expect(used).toBeLessThanOrEqual(inner);
    // 磁贴内宽 227，六个字合计 225：改任何一个数都要重新核对
    expect([inner, used]).toEqual([227, 225]);
    // 所有卡名用同一个字号。样式和部件里都没有按字数缩小卡名的写法
    expect(demo).not.toMatch(/magnet-name\.long/);
    expect(read('board-panel.tsx')).not.toMatch(/LONG_NAME_CHARS|magnet-name long/);
  });
});
