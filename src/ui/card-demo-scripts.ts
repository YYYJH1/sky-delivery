// 每张调度策略卡背面示意的脚本，格式见 card-demo.ts。键就是调度台上卡的键（board.ts 的 BoardCard.key），
// 三张「{片区}优先」在界面上合成一张，键是 prio。调度台上新加一张卡，要在 DEMOS 里补一段脚本，测试会核对。
// 一段脚本讲一张卡的规则：几张订单同时在等，这张卡的规则让无人机取走它们的先后和别的卡不一样。
// 位置和时间是示意，不是模拟的结果。新写的脚本要满足：一个循环约 4 秒，东西不叠在一起，行程符合这张卡的规则，
// tests/ui-card-demo.test.ts 逐张核对。
import type { DemoDrone, DemoScript, DemoStation, DemoStop, DemoTrip } from './card-demo.ts';

const S1: DemoStation = { id: 'a', x: 4, y: 32, color: 'steel', number: '1' };
const S2: DemoStation = { id: 'b', x: 156, y: 32, color: 'amber', number: '2' };
const D1: DemoDrone = { id: 'd1', station: 'a' };
const D2: DemoDrone = { id: 'd2', station: 'b' };

const pick = (order: string): DemoStop => ({ kind: 'pick', order });
const drop = (order: string): DemoStop => ({ kind: 'drop', order });
/** 一趟只送一单：取走，送到，回站。 */
const single = (drone: string, start: number, order: string): DemoTrip => ({ drone, start, stops: [pick(order), drop(order)] });

/** 先到先送：三张小票按下单先后标 1、2、3，无人机依次取走，不管送去哪里。 */
const FIFO: DemoScript = {
  stations: [S1],
  drones: [D1],
  shops: [{ id: 'x', x: 62, y: 30, slots: 3 }],
  pads: [
    { id: 'p1', x: 132, y: 74 },
    { id: 'p2', x: 96, y: 84 },
    { id: 'p3', x: 64, y: 86 },
  ],
  orders: [
    { id: 'o1', shop: 'x', slot: 0, pad: 'p1', placedAt: 0.05, bar: 9, drain: 0.2, label: '1' },
    { id: 'o2', shop: 'x', slot: 1, pad: 'p2', placedAt: 0.25, bar: 9, drain: 0.2, label: '2' },
    { id: 'o3', shop: 'x', slot: 2, pad: 'p3', placedAt: 0.45, bar: 9, drain: 0.2, label: '3' },
  ],
  trips: [single('d1', 0.7, 'o1'), single('d1', 0.7, 'o2'), single('d1', 0.7, 'o3')],
  numbering: 'pick',
  speed: 215,
  trails: 'fade',
};

/** 时限优先：先取剩余时间最少而还赶得上的一张，已经赶不上的一张最后取。 */
const DEADLINE: DemoScript = {
  stations: [S1],
  drones: [D1],
  shops: [{ id: 'x', x: 62, y: 30, slots: 3 }],
  pads: [
    { id: 'p1', x: 132, y: 74 },
    { id: 'p2', x: 96, y: 84 },
    { id: 'p3', x: 64, y: 86 },
  ],
  orders: [
    // 已经赶不上：计时条用完，最先下单，最后取
    { id: 'late', shop: 'x', slot: 0, pad: 'p3', placedAt: 0.05, bar: 0, drain: 0 },
    // 时间充裕
    { id: 'roomy', shop: 'x', slot: 1, pad: 'p2', placedAt: 0.25, bar: 9, drain: 0.25 },
    // 剩余最少而还赶得上：最后下单，最先取
    { id: 'tight', shop: 'x', slot: 2, pad: 'p1', placedAt: 0.45, bar: 3, drain: 0.3 },
  ],
  trips: [single('d1', 0.7, 'tight'), single('d1', 0.7, 'roomy'), single('d1', 0.7, 'late')],
  numbering: 'pick',
  speed: 215,
  trails: 'fade',
};

/** 短程优先：一家近店和一家远店，先送往返用时短的订单，远店的订单虽然先下单也排在后面。 */
const ROUNDTRIP: DemoScript = {
  stations: [S1],
  drones: [D1],
  shops: [
    { id: 'near', x: 58, y: 34, slots: 1 },
    { id: 'far', x: 134, y: 30, slots: 1 },
  ],
  pads: [
    { id: 'pn', x: 88, y: 80 },
    { id: 'pf', x: 188, y: 72 },
  ],
  orders: [
    { id: 'far', shop: 'far', slot: 0, pad: 'pf', placedAt: 0.05, bar: 9, drain: 0.2 },
    { id: 'near', shop: 'near', slot: 0, pad: 'pn', placedAt: 0.3, bar: 9, drain: 0.2 },
  ],
  trips: [single('d1', 0.7, 'near'), single('d1', 0.7, 'far')],
  numbering: 'pick',
  speed: 195,
  trails: 'keep',
};

/** {片区}优先：小票按片区着色，选中的片区（圈起来的绿色一片）先送，别的片区的订单即使先下单也排在后面。 */
const PRIO: DemoScript = {
  stations: [S1],
  drones: [D1],
  shops: [{ id: 'x', x: 62, y: 30, slots: 3 }],
  pads: [
    { id: 'pb', x: 84, y: 84, hue: 'amber' },
    { id: 'pa1', x: 128, y: 76, hue: 'green' },
    { id: 'pa2', x: 164, y: 62, hue: 'green' },
  ],
  rings: [{ x: 110, y: 46, w: 72, h: 46 }],
  orders: [
    { id: 'other', shop: 'x', slot: 0, pad: 'pb', placedAt: 0.05, bar: 9, drain: 0.2, hue: 'amber' },
    { id: 'chosen1', shop: 'x', slot: 1, pad: 'pa1', placedAt: 0.25, bar: 9, drain: 0.2, hue: 'green' },
    { id: 'chosen2', shop: 'x', slot: 2, pad: 'pa2', placedAt: 0.45, bar: 9, drain: 0.2, hue: 'green' },
  ],
  trips: [single('d1', 0.7, 'chosen1'), single('d1', 0.7, 'chosen2'), single('d1', 0.7, 'other')],
  numbering: 'pick',
  speed: 215,
  trails: 'fade',
};

/**
 * 收入优先：先取单位用时预计收入最高的订单。一家店挂着三张小票，各标一个金额，收货点的远近不同，每趟只送一单。
 * 取走的先后按金额除以整趟的飞行距离排。¥15 的楼不远，排第一，它既不是最近的，也不是金额最大的。
 * ¥20 的金额最大，楼最远，排第二。¥5 的楼最近，金额最少，排最后，所以和短程优先不同。
 * 小票的间距放宽，金额才不会挤在一起。
 */
const INCOME: DemoScript = {
  stations: [S1],
  drones: [D1],
  shops: [{ id: 'x', x: 60, y: 27, slots: 3, gap: 26 }],
  pads: [
    { id: 'pn', x: 68, y: 84 },
    { id: 'pm', x: 106, y: 80 },
    { id: 'pf', x: 186, y: 72 },
  ],
  orders: [
    { id: 'near', shop: 'x', slot: 0, pad: 'pn', placedAt: 0.05, bar: 9, drain: 0.2, amount: 5 },
    { id: 'mid', shop: 'x', slot: 1, pad: 'pm', placedAt: 0.25, bar: 9, drain: 0.2, amount: 15 },
    { id: 'far', shop: 'x', slot: 2, pad: 'pf', placedAt: 0.45, bar: 9, drain: 0.2, amount: 20 },
  ],
  trips: [single('d1', 0.7, 'mid'), single('d1', 0.7, 'far'), single('d1', 0.7, 'near')],
  numbering: 'pick',
  speed: 240,
  trails: 'keep',
};

/** 同店合并：同一家店的两张订单装在一趟里，另一家店的订单单独送。 */
const SAME: DemoScript = {
  stations: [S1],
  drones: [D1],
  shops: [
    { id: 'x', x: 62, y: 30, slots: 2 },
    { id: 'y', x: 114, y: 68, slots: 1 },
  ],
  pads: [
    { id: 'px1', x: 146, y: 28 },
    { id: 'px2', x: 180, y: 40 },
    { id: 'py', x: 166, y: 82 },
  ],
  orders: [
    { id: 'x1', shop: 'x', slot: 0, pad: 'px1', placedAt: 0.05, bar: 9, drain: 0.2 },
    { id: 'y1', shop: 'y', slot: 0, pad: 'py', placedAt: 0.25, bar: 9, drain: 0.2 },
    { id: 'x2', shop: 'x', slot: 1, pad: 'px2', placedAt: 0.45, bar: 9, drain: 0.2 },
  ],
  trips: [
    { drone: 'd1', start: 0.7, stops: [pick('x1'), pick('x2'), drop('x1'), drop('x2')] },
    single('d1', 0.7, 'y1'),
  ],
  numbering: 'trip',
  speed: 215,
  trails: 'keep',
};

/** 顺路合并：两家店在去收货点的路上，顺路装进一趟，再依次送到。 */
const ANY: DemoScript = {
  stations: [S1],
  drones: [D1],
  shops: [
    { id: 'x', x: 58, y: 34, slots: 1 },
    { id: 'z', x: 104, y: 34, slots: 1 },
  ],
  pads: [
    { id: 'pa', x: 158, y: 56 },
    { id: 'pb', x: 186, y: 76 },
  ],
  orders: [
    { id: 'ox', shop: 'x', slot: 0, pad: 'pa', placedAt: 0.05, bar: 9, drain: 0.2 },
    { id: 'oz', shop: 'z', slot: 0, pad: 'pb', placedAt: 0.3, bar: 9, drain: 0.2 },
  ],
  trips: [{ drone: 'd1', start: 0.7, stops: [pick('ox'), pick('oz'), drop('ox'), drop('oz')] }],
  numbering: 'trip',
  speed: 170,
  trails: 'keep',
};

/** 全站协同：每张订单由最快到店的空闲无人机去送，一座站的无人机忙时，另一座站的无人机飞过来。 */
const GLOBAL: DemoScript = {
  stations: [S1, S2],
  drones: [D1, D2],
  shops: [{ id: 'x', x: 66, y: 30, slots: 3 }],
  pads: [
    { id: 'p1', x: 62, y: 84 },
    { id: 'p2', x: 134, y: 84 },
    { id: 'p3', x: 98, y: 86 },
  ],
  orders: [
    { id: 'a1', shop: 'x', slot: 0, pad: 'p1', placedAt: 0.05, bar: 9, drain: 0.2 },
    { id: 'a2', shop: 'x', slot: 1, pad: 'p2', placedAt: 0.7, bar: 9, drain: 0.2 },
    { id: 'a3', shop: 'x', slot: 2, pad: 'p3', placedAt: 1.5, bar: 9, drain: 0.2 },
  ],
  trips: [single('d1', 0.45, 'a1'), single('d2', 0.95, 'a2'), single('d1', 1.65, 'a3')],
  numbering: 'none',
  speed: 190,
  trails: 'keep',
};

/** 延迟支援：先只有最近的一座站接单，等一会儿以后另一座站才来支援。 */
const HYBRID: DemoScript = {
  stations: [S1, S2],
  drones: [D1, D2],
  shops: [{ id: 'x', x: 66, y: 30, slots: 2 }],
  pads: [
    { id: 'p1', x: 138, y: 84 },
    { id: 'p2', x: 64, y: 84 },
  ],
  orders: [
    { id: 'h1', shop: 'x', slot: 0, pad: 'p1', placedAt: 0.05, bar: 9, drain: 0.2 },
    { id: 'h2', shop: 'x', slot: 1, pad: 'p2', placedAt: 0.1, bar: 9, drain: 0.2, holdUntil: 1.3 },
  ],
  trips: [single('d1', 0.45, 'h1'), single('d2', 1.3, 'h2')],
  numbering: 'none',
  speed: 190,
  trails: 'keep',
};

/** 仅限最近站点：每张订单只由离店最近的站点接，最近的站点没有空闲无人机时，订单继续等，别的站点闲着也不来。 */
const STRICT: DemoScript = {
  stations: [S1, S2],
  drones: [D1, D2],
  shops: [
    { id: 'x', x: 66, y: 30, slots: 2 },
    { id: 'y', x: 122, y: 30, slots: 1 },
  ],
  pads: [
    { id: 'p1', x: 134, y: 84 },
    { id: 'p2', x: 64, y: 84 },
    { id: 'p3', x: 176, y: 86 },
  ],
  orders: [
    { id: 's1', shop: 'x', slot: 0, pad: 'p1', placedAt: 0.05, bar: 9, drain: 0.2 },
    { id: 's2', shop: 'x', slot: 1, pad: 'p2', placedAt: 0.1, bar: 6, drain: 3 },
    { id: 's3', shop: 'y', slot: 0, pad: 'p3', placedAt: 0.05, bar: 9, drain: 0.2 },
  ],
  trips: [single('d1', 0.45, 's1'), single('d1', 0.45, 's2'), single('d2', 0.45, 's3')],
  numbering: 'none',
  speed: 190,
  trails: 'keep',
};

export const DEMOS: Readonly<Record<string, DemoScript>> = {
  fifo: FIFO,
  deadline: DEADLINE,
  roundtrip: ROUNDTRIP,
  prio: PRIO,
  income: INCOME,
  same: SAME,
  any: ANY,
  global: GLOBAL,
  hybrid: HYBRID,
  strict: STRICT,
};

/** 一张卡有没有示意。键是调度台上卡的键。 */
export function demoOf(key: string): DemoScript | null {
  return Object.hasOwn(DEMOS, key) ? (DEMOS[key] as DemoScript) : null;
}
