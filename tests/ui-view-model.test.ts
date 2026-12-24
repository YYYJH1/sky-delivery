// 从状态算出界面数据：小票、日程、价签、改装、站点小卡、退回按钮、候选屋顶。
// 期望的价格和上限都由价格表（ECONOMY_V1）和核心的算价函数得出，不写死数字，价格表重新校准之后这里不用改。
import { describe, expect, it } from 'vitest';
import { ECONOMY_V1 } from '../src/content/economy_v1.ts';
import { MAP_V1 } from '../src/content/map_v1.ts';
import { STARS_V1 } from '../src/content/stars_v1.ts';
import { STR, fmt } from '../src/content/strings.ts';
import { DAY_STEPS, DroneState, LANDING_PADS_V1, advance, applyCommand, bayPrice, createState, dronePrice, gatePrice, hashState, openEarlyDays, pushTip, stationPrice } from '../src/core/index.ts';
import type { PeakRecord } from '../src/core/index.ts';
import { fastForward } from '../src/ui/debug-params.ts';
import { DEFAULT_VIEW, computeUiData, refundLine, refundOption, upgradeRows, wholeMoney } from '../src/ui/view-model.ts';
import { candidateRoofs } from '../src/ui/roofs.ts';
import { campaignOf, campaignState, must, quietState, runningState, unlockAll, withMoney } from './campaign-helpers.ts';

function data(state: ReturnType<typeof campaignState>): NonNullable<ReturnType<typeof computeUiData>> {
  const d = computeUiData(state);
  if (d === null) throw new Error('no ui data');
  return d;
}

it('写字楼开通后按当前报价提示本地站和两架无人机，配齐后收起', () => {
  const state = withMoney(quietState());
  const campaign = campaignOf(state);
  campaign.districts[0]!.star = 3;
  expect(data(state).officeSetup).toBeNull();
  must(state, { type: 'openDistrict', district: 1 });
  const roofs = MAP_V1.roofs.flatMap((roof, index) => roof.district === 1 ? [index] : []);
  const plan = Math.min(...roofs.map((roof) => stationPrice(1, roof))) + dronePrice(1) + dronePrice(2);
  campaign.money = plan - 10.4;
  expect(data(state).officeSetup).toEqual({ kind: 'roof', total: plan, shortfall: 11 });
  withMoney(state);
  const station = must(state, { type: 'buildStation', roof: roofs[0]! });
  campaign.money = dronePrice(1) - 0.01;
  expect(data(state).officeSetup).toMatchObject({ kind: 'fleet', station, count: 0, total: dronePrice(1) + dronePrice(2),
    buy: { ok: false, price: dronePrice(1), reason: 'notEnoughMoney' } });
  campaign.money = dronePrice(1);
  must(state, { type: 'buyDrone', station });
  expect(data(state).officeSetup).toMatchObject({ kind: 'fleet', station, count: 1, total: dronePrice(2), shortfall: dronePrice(2) });
  withMoney(state);
  must(state, { type: 'buyDrone', station });
  expect(data(state).officeSetup).toBeNull();
});

describe('小票和日程', () => {
  it('开局：第 1 天 9:30，资金 0，今日收入 0，不在高峰里', () => {
    const d = data(campaignState());
    expect(d).toMatchObject({ step: 0, day: 1, clock: '9:30', dayFraction: 0, peak: null, balance: 0, earned: 0 });
  });

  it('渡口集市开通后标出 15:50 至 16:40 的订单集中时段，不算额外的高峰', () => {
    const waterTown = withMoney(quietState({ city: 'waterTown' }));
    campaignOf(waterTown).districts[0]!.star = 3;
    expect(data(waterTown).marketBand).toBeNull();
    must(waterTown, { type: 'openDistrict', district: 1 });
    waterTown.step = 2000;
    expect(data(waterTown)).toMatchObject({
      marketBand: { from: 1900 / DAY_STEPS, to: 2150 / DAY_STEPS, start: '15:50', end: '16:40' },
      peak: null,
    });

    const original = withMoney(quietState());
    campaignOf(original).districts[0]!.star = 3;
    must(original, { type: 'openDistrict', district: 1 });
    expect(data(original).marketBand).toBeNull();
  });

  it('余额向下取整：显示的数够买什么，就真的能买', () => {
    expect(wholeMoney(120.9)).toBe(120);
    expect(wholeMoney(120)).toBe(120);
    expect(wholeMoney(0.4)).toBe(0);
    expect(wholeMoney(-3)).toBe(0);
    expect(wholeMoney(69.9999999999)).toBe(70); // 浮点误差留了余量
    const price = bayPrice(3); // 开局的站下一个停机位的价格
    const state = campaignState();
    campaignOf(state).money = price + 0.4;
    expect(data(state).balance).toBe(price);
    unlockAll(state);
    expect(applyCommand(state, { type: 'buyBay', station: 0 }).ok).toBe(true);
  });

  it('今日收入取当天的 income，按送达那一天算，前一天的不计入', () => {
    const state = campaignState();
    const camp = campaignOf(state);
    camp.income = [310.7, 55.2];
    expect(data(state).earned).toBe(310);
    state.step = DAY_STEPS + 10;
    expect(data(state).earned).toBe(55);
    state.step = 2 * DAY_STEPS;
    expect(data(state).earned).toBe(0); // 第三天还没有进账
  });

  it('时刻和高峰跟着步数走', () => {
    const state = campaignState();
    state.step = 700;
    expect(data(state)).toMatchObject({ day: 1, clock: '11:50', peak: 'noon' });
    state.step = DAY_STEPS + 2300;
    expect(data(state)).toMatchObject({ day: 2, peak: 'evening' });
  });

  it('真实运行：替玩家点完开局的订单，跑到 90 秒，送达的订单有了进账，第一天没买东西，进账就是余额', () => {
    const state = campaignState();
    fastForward(state, 90);
    const d = data(state);
    expect(d.clock).toBe('12:30');
    expect(d.balance).toBeGreaterThan(0);
    expect(d.earned).toBe(d.balance);
  });
});

describe('站点小卡', () => {
  it('开局只有一座站：一号站，自带的停机位和飞机，上限按它所在的屋顶（中屋顶），起降口 1 级，没有飞机等降落', () => {
    const d = data(campaignState());
    expect(MAP_V1.roofs.find((r) => r.opening)?.size).toBe('medium');
    expect(d.stations).toHaveLength(1);
    expect(d.stations[0]).toMatchObject({
      id: 0,
      number: 1,
      bays: ECONOMY_V1.baysAtBuild,
      bayLimit: ECONOMY_V1.bayCap.medium,
      drones: ECONOMY_V1.openingDrones,
      gateLevel: 1,
      holding: 0,
    });
    expect(d.fallbackStation).toBe(0);
  });

  it('买了停机位和飞机，小卡里的数跟着变', () => {
    const state = withMoney(unlockAll(campaignState()));
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyDrone', station: 0 });
    must(state, { type: 'upgradeGate', station: 0 });
    expect(data(state).stations[0]).toMatchObject({ bays: 3, drones: 3, gateLevel: 2 });
  });

  it('新建的站：编号是它的编号加一，上限按屋顶大小，退回的站不再出现，编号不回收', () => {
    const state = withMoney(unlockAll(campaignState()));
    const a = must(state, { type: 'buildStation', roof: 4 }); // 老街的大屋顶
    const b = must(state, { type: 'buildStation', roof: 1 }); // 老街的小屋顶
    expect(data(state).stations.map((s) => [s.number, s.bayLimit])).toEqual([
      [1, ECONOMY_V1.bayCap.medium],
      [a + 1, ECONOMY_V1.bayCap.large],
      [b + 1, ECONOMY_V1.bayCap.small],
    ]);
    must(state, { type: 'refundStation', station: a });
    expect(data(state).stations.map((s) => s.number)).toEqual([1, b + 1]);
    const c = must(state, { type: 'buildStation', roof: 3 });
    expect(c).toBe(3);
    expect(data(state).stations.map((s) => s.number)).toEqual([1, 3, 4]);
  });

  it('等降落的架数：状态是 LandQueue 的飞机', () => {
    const state = campaignState();
    const drone = state.drones[0]!;
    drone.state = DroneState.LandQueue;
    drone.station = 0;
    expect(data(state).stations[0]?.holding).toBe(1);
    drone.removed = true;
    expect(data(state).stations[0]?.holding).toBe(0);
  });

  it('小卡里带这座站的两张价签和起降口一行', () => {
    const state = withMoney(unlockAll(campaignState()));
    const card = data(state).stations[0]!;
    expect(card.tags.addBay).toMatchObject({ price: bayPrice(3), ok: true });
    expect(card.tags.addDrone).toMatchObject({ price: dronePrice(3), ok: false, reason: 'fleetFull' });
    expect(card.gate).toMatchObject({ key: 'gate2', price: gatePrice(2), note: 'desc' });
  });

  it('等待起飞的架数：在起降口队列里的，和停在停机位上已经接了单（路线不空）的，不含停着不动、等降落、已退回和别的站的', () => {
    const state = campaignState();
    expect(data(state).stations[0]?.takeoffWaiting).toBe(0);
    const [a, b] = state.drones as [(typeof state.drones)[number], (typeof state.drones)[number]];
    a.state = DroneState.TakeoffQueue;
    expect(data(state).stations[0]?.takeoffWaiting).toBe(1);
    b.state = DroneState.Dock;
    b.route = [{ kind: 0, order: 0 }];
    expect(data(state).stations[0]?.takeoffWaiting).toBe(2);
    b.route = [];
    expect(data(state).stations[0]?.takeoffWaiting).toBe(1);
    a.state = DroneState.LandQueue;
    expect(data(state).stations[0]?.takeoffWaiting).toBe(0);
    expect(data(state).stations[0]?.holding).toBe(1);
    a.state = DroneState.TakeoffQueue;
    a.removed = true;
    expect(data(state).stations[0]?.takeoffWaiting).toBe(0);
    a.removed = false;
    a.station = 5; // 别的站
    expect(data(state).stations[0]?.takeoffWaiting).toBe(0);
  });

  it('小卡里带最近一场高峰的一行和本站可购买的三项', () => {
    const state = withMoney(unlockAll(campaignState()));
    const card = data(state).stations[0]!;
    expect(card.recent).toEqual({ kind: 'none', text: '暂无高峰记录' });
    expect(card.buy.map((l) => l.key)).toEqual(['bay', 'drone', 'gate']);
    expect(card.buy.map((l) => l.text)).toEqual([`新增停机位 ¥${bayPrice(3)}`, `购买无人机 ¥${dronePrice(3)}`, `起降口 2 级 ¥${gatePrice(2)}`]);
    expect(card.gates.map((g) => g.key)).toEqual(['gate2', 'gate3']);
  });

  it('真实运行：第一场午高峰的小结生成之后，一号站的小卡里有这一场的一行，新建的站没有', () => {
    const state = withMoney(runningState(42), 10_000);
    advance(state, 1801);
    const peaks = campaignOf(state).peaks;
    expect(peaks).toHaveLength(1);
    expect(peaks[0]?.stations.map((r) => r.station)).toEqual([0]);
    const first = data(state).stations[0]!;
    expect(first.recent).toMatchObject({ kind: 'row', title: '最近一场午高峰' });
    unlockAll(state);
    const second = must(state, { type: 'buildStation', roof: 1 });
    expect(data(state).stations.find((s) => s.id === second)?.recent).toEqual({ kind: 'none', text: '暂无高峰记录' });
  });

  it('迁移来的旧记录没有各站的行：小卡里只写暂无高峰记录', () => {
    const state = runningState(42);
    advance(state, 1801);
    const record: PeakRecord = campaignOf(state).peaks[0]!;
    record.stations = [];
    record.fleet = null;
    expect(data(state).stations[0]?.recent).toEqual({ kind: 'none', text: '暂无高峰记录' });
  });
});

describe('退回按钮', () => {
  it('开局自带的东西不能退：开局的站、飞机和停机位都不是今天买的', () => {
    const state = withMoney(campaignState());
    expect(data(state).stations[0]?.refund).toBeNull();
    expect(refundOption(state, 0)).toBeNull();
  });

  it('今天买的飞机可以退，退回的钱是当时付的钱', () => {
    const state = withMoney(quietState());
    must(state, { type: 'buyBay', station: 0 });
    const drone = must(state, { type: 'buyDrone', station: 0 });
    expect(refundOption(state, 0)).toEqual({ what: 'drone', command: { type: 'refundDrone', drone }, amount: dronePrice(3) });
  });

  it('先退飞机，再退停机位，最后退站：买的顺序倒过来', () => {
    const state = withMoney(quietState());
    const station = must(state, { type: 'buildStation', roof: 1 });
    const bay = must(state, { type: 'buyBay', station });
    expect(bay).toBe(station);
    must(state, { type: 'buyDrone', station });
    const first = refundOption(state, station);
    expect(first?.what).toBe('drone');
    expect(first?.amount).toBe(dronePrice(1)); // 新站上的第一架飞机
    expect(applyCommand(state, first!.command).ok).toBe(true);
    const second = refundOption(state, station);
    expect(second).toMatchObject({ what: 'bay', amount: bayPrice(3), command: { type: 'refundBay', station } });
    expect(applyCommand(state, second!.command).ok).toBe(true);
    const third = refundOption(state, station);
    expect(third?.what).toBe('station');
    // 退站：站价加上当天买的停机位，这里停机位已经退掉了
    expect(third?.amount).toBe(stationPrice(1, 1));
    expect(applyCommand(state, third!.command).ok).toBe(true);
    expect(refundOption(state, station)).toBeNull();
  });

  it('小卡里退回一行按退的东西分别写：无人机、停机位、站点、起降点，货运无人机见山城的界面测试', () => {
    const state = withMoney(quietState());
    const station = must(state, { type: 'buildStation', roof: 1 });
    must(state, { type: 'buyBay', station });
    must(state, { type: 'buyDrone', station });
    const lines: string[] = [];
    for (let i = 0; i < 3; i++) {
      const option = refundOption(state, station)!;
      lines.push(`${option.what} ${refundLine(option)}`);
      expect(applyCommand(state, option.command).ok).toBe(true);
    }
    expect(lines).toEqual([
      `drone 当日购买的无人机可退还 ¥${dronePrice(1)}。`,
      `bay 当日新增的停机位可退还 ¥${bayPrice(3)}。`,
      `station 当日新建的站点可退还 ¥${stationPrice(1, 1)}。`,
    ]);
    // 起降点退整座站，写起降点，退回的钱取自核心的报价
    const pads = withMoney(quietState());
    for (const roof of [1, 2, 3]) must(pads, { type: 'buildStation', roof });
    const pad = must(pads, { type: 'buildLandingPad', roof: 4 });
    const option = refundOption(pads, pad)!;
    expect(option).toMatchObject({ what: 'pad', command: { type: 'refundStation', station: pad } });
    expect(refundLine(option)).toBe(`当日新建的起降点可退还 ¥${option.amount}。`);
    expect(data(pads).stations.find((card) => card.id === pad)?.refund).toEqual(option);
    // 普通站点退整座站仍然写站点
    expect(refundOption(pads, 1)).toMatchObject({ what: 'station' });
  });

  it('过了日界，前一天买的不能退', () => {
    const state = withMoney(quietState());
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyDrone', station: 0 });
    expect(refundOption(state, 0)).not.toBeNull();
    state.step = DAY_STEPS;
    expect(refundOption(state, 0)).toBeNull();
  });

  it('退回的钱显示的是核心的报价，退回之后余额正好加上这笔钱', () => {
    const state = withMoney(quietState(), 1000);
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyDrone', station: 0 });
    const option = refundOption(state, 0);
    const before = campaignOf(state).money;
    expect(applyCommand(state, option!.command).ok).toBe(true);
    expect(campaignOf(state).money).toBe(before + option!.amount);
  });
});

describe('新建站点和改装', () => {
  it('新建站点：价格是最便宜的候选屋顶，开局钱不够，变淡，但能进入选屋顶的状态', () => {
    const b = data(campaignState()).build;
    expect(b.tag).toMatchObject({ price: Math.min(...b.candidates.map((c) => stationPrice(1, c.roof))), ok: false, dim: true });
    expect(b.canEnter).toBe(true);
    expect(b.candidates.map((c) => c.roof)).toEqual([1, 2, 3, 4, 5]);
  });

  it('旧规则的局选第二座站的屋顶时写第三座站的最低价，别的时候不写', () => {
    const state = withMoney(quietState(), 100_000);
    const roofs = data(state).build.candidates.map((c) => c.roof);
    const third = Math.min(...roofs.map((roof) => stationPrice(2, roof)));
    expect(data(state).buildPrompt).toBe(fmt(STR.hud.secondStationPrompt, { price: third }));
    expect(third).toBeGreaterThan(3 * Math.max(...roofs.map((roof) => stationPrice(1, roof))));
    must(state, { type: 'buildStation', roof: 1 });
    expect(data(state).buildPrompt).toBe(STR.hud.newStationPrompt);
    expect(data(state).build.tag.price).toBeGreaterThanOrEqual(third);
  });

  it('新开的局，写字楼区露面以后写明那里的第一座和其余的各从多少钱起，那里有了站就不写', () => {
    const state = withMoney(quietState({}, false), 100_000);
    openEarlyDays(state);
    const campaign = campaignOf(state);
    campaign.unlocks.priceTags = 0;
    const lowest = (district: number, count: number): number =>
      Math.min(...MAP_V1.roofs.flatMap((roof, i) => (roof.district === district && campaign.roofStation[i] === -1 ? [stationPrice(count, i)] : [])));
    // 写字楼区还没露面，不提它
    expect(data(state).buildPrompt).toBe(STR.hud.newStationPrompt);
    expect(data(state).build.tag.price).toBe(lowest(0, 2));
    // 露面以后，开通前后写法一样
    campaign.unlocks.showOffice = 0;
    campaign.districts[0]!.star = 3;
    const both = fmt(STR.hud.officeStationPrompt, { first: lowest(1, 1), other: lowest(0, 2) });
    expect(data(state).buildPrompt).toBe(both);
    must(state, { type: 'openDistrict', district: 1 });
    expect(data(state).buildPrompt).toBe(both);
    expect(data(state).build.tag.price).toBe(lowest(1, 1));
    must(state, { type: 'buildStation', roof: MAP_V1.roofs.findIndex((roof) => roof.district === 1) });
    expect(data(state).buildPrompt).toBe(STR.hud.newStationPrompt);
  });

  it('站数到上限之后不能进入选屋顶的状态', () => {
    const state = withMoney(quietState(), 100_000);
    for (const roof of [1, 2, 3]) must(state, { type: 'buildStation', roof });
    expect(data(state).build.canEnter).toBe(false);
  });

  it('改装：双层货箱、就近降落（只有一座站时没开放）、没选站时起降口列 2 级和 3 级，价格取自价格表', () => {
    const d = data(unlockAll(campaignState()));
    expect(d.doubleBox).toMatchObject({ key: 'doubleBox', price: ECONOMY_V1.doubleBoxPrice, note: 'desc' });
    expect(d.nearbyLanding).toMatchObject({ key: 'nearbyLanding', price: ECONOMY_V1.nearestLandingPrice, note: 'locked' });
    expect(d.gatesWithoutStation).toMatchObject([
      { key: 'gate2', price: gatePrice(2), note: 'needStation' },
      { key: 'gate3', price: gatePrice(3), note: 'needStation' },
    ]);
  });
});

describe('改装单', () => {
  const keys = (rows: ReturnType<typeof upgradeRows>): string[] => rows.map((r) => r.key);

  it('列出现有改装和两条机务改装线，选中不同站点不改变节点顺序', () => {
    const d = data(unlockAll(campaignState()));
    const all = ['doubleBox', 'gate2', 'gate3', 'nearbyLanding', 'flightSpeed1', 'flightSpeed2', 'flightSpeed3', 'quickHandover1', 'quickHandover2', 'battery'];
    expect(keys(upgradeRows(d, null))).toEqual(all);
    expect(keys(upgradeRows(d, 0))).toEqual(all);
  });

  it('价签出现之后双层货箱总是列出：不看停机位满没满，也不看小结的主句，没钱也列', () => {
    const state = campaignState();
    unlockAll(state);
    withMoney(state, 0);
    expect(data(state).tagsShown).toBe(true);
    expect(upgradeRows(data(state), null)[0]).toMatchObject({ key: 'doubleBox', note: 'desc', dim: true });
  });

  it('没选站点：起降口两行都写请先选择站点。选中的站已经退回时同样', () => {
    const state = withMoney(unlockAll(campaignState()));
    const d = data(state);
    expect(upgradeRows(d, null).slice(1, 3).map((r) => r.note)).toEqual(['needStation', 'needStation']);
    expect(upgradeRows(d, 7).slice(1, 3).map((r) => r.note)).toEqual(['needStation', 'needStation']);
  });

  it('选中一座站：起降口两行看这座站的等级', () => {
    const state = withMoney(unlockAll(campaignState()));
    expect(upgradeRows(data(state), 0).slice(1, 3).map((r) => r.note)).toEqual(['desc', 'locked']);
    must(state, { type: 'upgradeGate', station: 0 });
    expect(upgradeRows(data(state), 0).slice(1, 3).map((r) => r.note)).toEqual(['owned', 'desc']);
    must(state, { type: 'upgradeGate', station: 0 });
    expect(upgradeRows(data(state), 0).slice(1, 3).map((r) => r.note)).toEqual(['owned', 'owned']);
  });

  it('就近降落一行的三种状态：没开放，能买，买下之后是开关', () => {
    const state = withMoney(unlockAll(campaignState()));
    expect(upgradeRows(data(state), null)[3]?.note).toBe('locked');
    must(state, { type: 'buildStation', roof: 1 });
    expect(upgradeRows(data(state), null)[3]?.note).toBe('desc');
    must(state, { type: 'buyNearestLanding' });
    expect(upgradeRows(data(state), null)[3]).toMatchObject({ note: 'toggle', on: true });
    must(state, { type: 'setNearestLanding', on: false });
    expect(upgradeRows(data(state), null)[3]).toMatchObject({ note: 'toggle', on: false });
  });
});

describe('日程纸条上的运力占用带', () => {
  /** 一条带占用百分数的日结记录，24 个数。 */
  const busyDay = (busy: number[] | null): ReturnType<typeof campaignOf>['days'][number] => ({
    day: 0,
    step: DAY_STEPS,
    ordered: 0,
    resolved: 0,
    onTime: 0,
    late: 0,
    cancelled: 0,
    pending: 0,
    income: 0,
    districts: [],
    peaksJudged: 0,
    peaksCleared: 0,
    busy,
    effects: [],
    business: [],
  });

  it('还没有日结记录：没有这条带', () => {
    expect(data(campaignState()).busy).toBeNull();
  });

  it('最近一次日结的记录里有 24 个数：24 格，每格的占用百分数就是记录里的数', () => {
    const state = campaignState();
    const values = Array.from({ length: 24 }, (_, i) => i * 4);
    campaignOf(state).days.push(busyDay(values));
    const busy = data(state).busy;
    expect(busy).toHaveLength(24);
    expect(busy?.map((c) => c.pct)).toEqual(values);
  });

  it('取最近一次日结：前一天的记录不再用', () => {
    const state = campaignState();
    campaignOf(state).days.push(busyDay(new Array<number>(24).fill(10)), busyDay(new Array<number>(24).fill(70)));
    expect(data(state).busy?.every((c) => c.pct === 70)).toBe(true);
  });

  it('从旧存档迁移来的记录没有占用数：不显示这条带', () => {
    const state = campaignState();
    campaignOf(state).days.push(busyDay(null));
    expect(data(state).busy).toBeNull();
  });

  it('真实运行：第一天结束时记下第一天的占用，第二天起纸条上有这条带，每格都是 0 到 100 的整数', () => {
    const state = runningState(42);
    expect(data(state).busy).toBeNull();
    advance(state, DAY_STEPS + 1);
    const busy = data(state).busy;
    expect(busy).toHaveLength(24);
    expect(busy?.every((c) => Number.isInteger(c.pct) && c.pct >= 0 && c.pct <= 100)).toBe(true);
    expect(busy?.map((c) => c.pct)).toEqual(campaignOf(state).days[0]?.busy);
  });
});

describe('片区纸条、调度台、小结、日结、便签、结局的字段', () => {
  it('开局：纸条是老街的，一星写升二星要做到什么和已完成 0 单，没有调度台、小结、日结、便签、结局', () => {
    const d = data(campaignState());
    const needOnTime = STARS_V1.rules.find((r) => r.star === 2)!.onTimeMin;
    expect(d.note).toMatchObject({ district: 0, name: '老街', star: 1, kind: 'noData', text: fmt(STR.hud.districtNote.secondStarToday, { district: '老街', min: STARS_V1.minSample, needOnTime, done: 0 }) });
    expect(d.noteChoices).toEqual([0]);
    expect(d).toMatchObject({ board: null, summary: null, dayEnd: null, tip: null, ending: null });
  });

  it('界面自己的选择：看哪个片区的纸条，没开通的片区换成编号最小的已开通的', () => {
    const state = campaignState();
    expect(computeUiData(state, { ...DEFAULT_VIEW, noteDistrict: 2 })?.note.district).toBe(0);
    campaignOf(state).districts[1]!.open = true;
    expect(computeUiData(state, { ...DEFAULT_VIEW, noteDistrict: 1 })?.note.name).toBe('写字楼区');
    expect(computeUiData(state)?.noteChoices).toEqual([0, 1]);
  });

  it('原城写字楼三星且大学城尚未显示时，仍有可用屋顶和起降点名额才出现入口', () => {
    const state = withMoney(quietState());
    const campaign = campaignOf(state);
    const office = campaign.districts[1]!;
    office.open = true;
    office.star = 2;
    campaign.unlocks.showCampus = -1;
    const officeRoofs = MAP_V1.roofs.flatMap((roof, index) => roof.district === 1 ? [index] : []);
    must(state, { type: 'buildStation', roof: officeRoofs[0]! });
    const officeNote = () => computeUiData(state, { ...DEFAULT_VIEW, noteDistrict: 1 })?.note.padRoofs;
    expect(officeNote()).toBe(false);

    office.star = 3;
    campaign.money = 0;
    expect(officeNote()).toBe(true);
    expect(data(state).note.padRoofs).toBe(false);

    campaign.unlocks.showCampus = state.step;
    expect(officeNote()).toBe(false);
    campaign.unlocks.showCampus = -1;

    const roofs = [...campaign.roofStation];
    for (const roof of officeRoofs) campaign.roofStation[roof] = 1;
    expect(data(state).padBuild?.canEnter).toBe(true);
    expect(officeNote()).toBe(false);
    campaign.roofStation = roofs;

    withMoney(state);
    must(state, { type: 'buildLandingPad', roof: officeRoofs[1]! });
    expect(officeNote()).toBe(true);
    must(state, { type: 'buildLandingPad', roof: officeRoofs[2]! });
    expect(officeNote()).toBe(false);
  });

  it('大学城无本地站时提示建点和首架预算，起降点名额用完改用常规站', () => {
    const state = withMoney(quietState());
    const campaign = campaignOf(state);
    campaign.districts[1] = { open: true, star: 4 };
    must(state, { type: 'openDistrict', district: 2 });
    const officeRoofs = MAP_V1.roofs.flatMap((roof, index) => roof.district === 1 ? [index] : []);
    const note = () => computeUiData(state, { ...DEFAULT_VIEW, noteDistrict: 2 })?.note.campusFleet;
    const text = fmt(STR.hud.districtNote.campusFleet, { count: 0, target: LANDING_PADS_V1.bayLimit });
    const total = (kind: 'buildStation' | 'buildLandingPad') => Math.min(...candidateRoofs(state, kind)
      .filter(r => r.district === 2).map(r => r.price)) + dronePrice(1);
    expect(note()).toEqual({ text, action: { kind: 'roof', build: 'buildStation', total: total('buildStation'), shortfall: 0 } });

    must(state, { type: 'buildStation', roof: officeRoofs[0]! });
    campaign.money = 0;
    const pad = total('buildLandingPad');
    expect(note()).toEqual({ text, action: { kind: 'roof', build: 'buildLandingPad', total: pad, shortfall: pad } });
    campaign.money = pad - 0.01;
    expect(note()?.action).toMatchObject({ shortfall: 1 });
    expect(data(state).note.campusFleet).toBeNull();

    withMoney(state);
    must(state, { type: 'buildLandingPad', roof: officeRoofs[1]! });
    must(state, { type: 'buildLandingPad', roof: officeRoofs[2]! });
    expect(note()).toEqual({ text, action: { kind: 'roof', build: 'buildStation', total: total('buildStation'), shortfall: 0 } });
    for (const roof of MAP_V1.roofs.flatMap((r, i) => r.district === 0 && campaign.roofStation[i] === -1 ? [i] : []).slice(0, 2)) {
      must(state, { type: 'buildStation', roof });
    }
    expect(note()).toEqual({ text, action: null });
  });

  it('大学城有站点时优先选择能添无人机的站，合计四架后收起入口', () => {
    const state = withMoney(quietState());
    const campaign = campaignOf(state);
    campaign.districts[1] = { open: true, star: 4 };
    must(state, { type: 'openDistrict', district: 2 });
    const officeRoof = MAP_V1.roofs.findIndex((roof) => roof.district === 1);
    must(state, { type: 'buildStation', roof: officeRoof });
    const campusRoofs = MAP_V1.roofs.flatMap((roof, index) => roof.district === 2 ? [index] : []);
    const pad = must(state, { type: 'buildLandingPad', roof: campusRoofs[0]! });
    const note = () => computeUiData(state, { ...DEFAULT_VIEW, noteDistrict: 2 })?.note.campusFleet;
    const first = { type: 'buyDrone', price: dronePrice(1), shortfall: 0 };
    expect(note()?.action).toEqual({ kind: 'station', station: pad, next: first });
    campaign.money = dronePrice(1) - 1;
    expect(note()?.action).toMatchObject({ next: { ...first, shortfall: 1 } });
    withMoney(state);

    for (let n = 0; n < LANDING_PADS_V1.baysAtBuild; n++) must(state, { type: 'buyDrone', station: pad });
    expect(note()?.action).toMatchObject({ next: { type: 'buyBay', price: bayPrice(3), shortfall: 0 } });
    const station = must(state, { type: 'buildStation', roof: campusRoofs[1]! });
    expect(note()).toEqual({
      text: fmt(STR.hud.districtNote.campusFleet, { count: LANDING_PADS_V1.baysAtBuild, target: LANDING_PADS_V1.bayLimit }),
      action: { kind: 'station', station, next: first },
    });
    for (let n = LANDING_PADS_V1.baysAtBuild; n < LANDING_PADS_V1.bayLimit; n++) must(state, { type: 'buyDrone', station });
    expect(note()).toBeNull();

    const waterTown = quietState({ city: 'waterTown' });
    campaignOf(waterTown).districts[2]!.open = true;
    expect(computeUiData(waterTown, { ...DEFAULT_VIEW, noteDistrict: 2 })?.note.campusFleet).toBeNull();
  });

  it('日结小票的内容只在日结小票开着时才算：开着时是最近一次日结', () => {
    const state = runningState(42);
    advance(state, DAY_STEPS + 1);
    expect(computeUiData(state, { ...DEFAULT_VIEW, dayEndOpen: false })?.dayEnd).toBeNull();
    expect(computeUiData(state, { ...DEFAULT_VIEW, dayEndOpen: true })?.dayEnd).toMatchObject({ title: '日结', day: '第 1 天' });
  });

  it('最近的小结只在今天有：生成之后有，第二天没有', () => {
    const state = runningState(42);
    advance(state, 1801);
    expect(computeUiData(state)?.summary).toMatchObject({ title: '午高峰小结' });
    advance(state, DAY_STEPS);
    expect(campaignOf(state).peaks).toHaveLength(3); // 第一天的午晚两场，第二天的午高峰
    expect(computeUiData(state)?.summary).toMatchObject({ title: '午高峰小结', period: '第 2 天  11:30-14:30' });
    state.step = 2 * DAY_STEPS + 10;
    expect(computeUiData(state)?.summary).toBeNull();
  });

  it('白板跟着选择：页签选的那一套、调度台有没有', () => {
    const state = unlockAll(campaignState());
    expect(computeUiData(state)?.board?.title).toBe('调度台');
    expect(computeUiData(state, { ...DEFAULT_VIEW, boardPeak: 'evening' })?.board?.shownPeak).toBeNull(); // 没分成两套
  });

  it('便签和结局：最早没读的一张，结局的整句', () => {
    const state = campaignState();
    pushTip(state, 'autoDispatchOn');
    expect(computeUiData(state)?.tip).toEqual({ id: 'autoDispatchOn', text: STR.tips.autoDispatchOn, queued: 0 });
    campaignOf(state).ending = { step: 5, days: 4, orders: 12 };
    expect(computeUiData(state)?.ending).toBe(fmt(STR.system.ending, { orders: 12, days: 4 }));
  });

  it('价签、双层货箱、开通价签的显示跟着开放项', () => {
    const state = campaignState();
    expect(computeUiData(state)).toMatchObject({ tagsShown: false, doubleBoxShown: false, openTags: [] });
    unlockAll(state);
    const d = data(state);
    expect(d.tagsShown).toBe(true);
    expect(d.doubleBoxShown).toBe(true);
    expect(d.openTags.map((t) => t.district)).toEqual([1, 2]);
  });
});

describe('只读', () => {
  it('算界面数据不改状态', () => {
    const state = withMoney(campaignState(), 900);
    advance(state, 300);
    const before = hashState(state);
    const json = JSON.stringify(state);
    computeUiData(state);
    computeUiData(state);
    expect(hashState(state)).toBe(before);
    expect(JSON.stringify(state)).toBe(json);
  });

  it('沙盒模式没有余额和站点的经营数据，返回 null', () => {
    expect(computeUiData(createState({}))).toBeNull();
  });

  it('同一个状态算两次，结果完全相同', () => {
    const state = withMoney(campaignState(), 900);
    advance(state, 200);
    expect(JSON.stringify(computeUiData(state))).toBe(JSON.stringify(computeUiData(state)));
  });
});
