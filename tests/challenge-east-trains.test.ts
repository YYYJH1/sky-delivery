import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CHALLENGES, DOUBLE_PEAK_CHALLENGE, EAST_TRAINS_CHALLENGE, FIRST_SHIFT_CHALLENGE, MEAL_RUSH_CHALLENGE, PLAZA_RELAY_CHALLENGE, RAIN_SHIFT_CHALLENGE,
  WATER_MARKET_CHALLENGE, challengeDeliveryHotspots, createEastTrainsChallenge, gradeDoublePeakTarget,
} from '../src/app/challenge.ts';
import type { EastTrainsChallenge } from '../src/app/challenge.ts';
import { EAST_TRAINS_TRAFFIC } from '../src/app/challenge-traffic.ts';
import { EAST_TRAINS_LAYOUT, EAST_TRAINS_SHOP, EAST_TRAINS_STATIONS, EAST_TRAINS_WINDOWS, loanSpan } from '../src/app/east-trains.ts';
import type { EastTrainsPlan } from '../src/app/east-trains.ts';
import {
  DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET, DroneState, PROMISE_STEPS, activeDistrictActivityCrew, addOrder, bayPrice, buildRound, createState,
  dronePrice, fleetOf, hashState, mapForCity, quoteCommand, step,
} from '../src/core/index.ts';
import type { Command, SimState } from '../src/core/index.ts';

type Extra = 'none' | 'east' | 'south';
const { east, south, campus } = EAST_TRAINS_STATIONS;
const START = EAST_TRAINS_LAYOUT.startStep;

function command(challenge: EastTrainsChallenge, action: Command): void {
  expect(challenge.command(action)).toMatchObject({ ok: true });
}

function advanceTo(challenge: EastTrainsChallenge, target: number): void {
  while (challenge.state.step < target) challenge.step();
  expect(challenge.state.step).toBe(target);
}

/** 创建一场：选好做法、按需补一架，不开班。 */
function prepare(plan: Partial<EastTrainsPlan>, extra: Extra = 'none'): EastTrainsChallenge {
  const challenge = createEastTrainsChallenge();
  expect(challenge.eastTrains.setPlan(plan)).toBe(true);
  if (extra !== 'none') {
    const station = extra === 'east' ? east : south;
    command(challenge, { type: 'buyBay', station });
    command(challenge, { type: 'buyDrone', station });
  }
  return challenge;
}

function play(plan: Partial<EastTrainsPlan>, extra: Extra = 'none'): EastTrainsChallenge {
  const challenge = prepare(plan, extra);
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  return challenge;
}

/** 这一轮派单里，这架空闲的飞机能不能接这张订单。 */
function canTake(state: SimState, drone: number, order: number): boolean {
  const round = buildRound(state);
  const i = round.free.findIndex((candidate) => candidate.id === drone);
  const k = round.orders.findIndex((candidate) => candidate.id === order);
  return i >= 0 && k >= 0 && round.ok[i * round.orders.length + k] === 1;
}

/** 在东站放一张普通单和一张列车单，用来看哪些飞机接得了。 */
function addPair(state: SimState): { ordinary: number; train: number } {
  const ordinary = addOrder(state, { merchant: 33, building: 52, portion: 1, prepSteps: 60 });
  const train = addOrder(state, { merchant: EAST_TRAINS_SHOP, building: 53, portion: 1, prepSteps: 60 });
  train.districtActivity = DISTRICT_EAST_STATION;
  return { ordinary: ordinary.id, train: train.id };
}

const crewOf = (state: SimState): readonly number[] => activeDistrictActivityCrew(state)?.drones ?? [];

type Approach = readonly [staging: boolean, loanCount: 0 | 1 | 2, loanTrains: 'first' | 'second' | 'both', extra: Extra];

/**
 * 全部 42 种做法在固定订单上的结果，格式是：列车单 准时/超时/取消，南岸 准时/超时/取消，大学城晚高峰准时率，通关 P，进阶 S。
 */
const MATRIX: readonly (readonly [...Approach, string])[] = [
  [false, 0, 'both', 'none', '3/0/5|14/2/0|100|--'],
  [false, 0, 'both', 'east', '7/0/1|14/2/0|100|P-'],
  [false, 0, 'both', 'south', '3/0/5|16/0/0|100|--'],
  [false, 1, 'first', 'none', '4/1/3|14/2/0|100|--'],
  [false, 1, 'first', 'east', '6/2/0|14/2/0|100|P-'],
  [false, 1, 'first', 'south', '4/1/3|16/0/0|100|--'],
  [false, 1, 'second', 'none', '5/0/3|14/2/0|100|--'],
  [false, 1, 'second', 'east', '8/0/0|13/3/0|100|PS'],
  [false, 1, 'second', 'south', '5/0/3|15/1/0|100|--'],
  [false, 1, 'both', 'none', '5/1/2|14/2/0|100|--'],
  [false, 1, 'both', 'east', '7/1/0|13/3/0|100|P-'],
  [false, 1, 'both', 'south', '5/1/2|15/1/0|100|--'],
  [false, 2, 'first', 'none', '5/1/2|14/2/0|100|--'],
  [false, 2, 'first', 'east', '7/1/0|14/2/0|100|P-'],
  [false, 2, 'first', 'south', '5/1/2|16/0/0|100|--'],
  [false, 2, 'second', 'none', '6/1/1|11/5/0|100|--'],
  [false, 2, 'second', 'east', '8/0/0|11/5/0|100|--'],
  [false, 2, 'second', 'south', '6/1/1|14/2/0|100|P-'],
  [false, 2, 'both', 'none', '8/0/0|11/5/0|92|--'],
  [false, 2, 'both', 'east', '8/0/0|11/4/1|92|--'],
  [false, 2, 'both', 'south', '8/0/0|14/2/0|100|PS'],
  [true, 0, 'both', 'none', '6/0/2|14/2/0|100|P-'],
  [true, 0, 'both', 'east', '8/0/0|14/2/0|100|PS'],
  [true, 0, 'both', 'south', '6/0/2|16/0/0|100|P-'],
  [true, 1, 'first', 'none', '6/1/1|14/2/0|100|P-'],
  [true, 1, 'first', 'east', '8/0/0|14/2/0|100|PS'],
  [true, 1, 'first', 'south', '6/1/1|16/0/0|100|P-'],
  [true, 1, 'second', 'none', '8/0/0|13/3/0|100|PS'],
  [true, 1, 'second', 'east', '8/0/0|13/3/0|100|PS'],
  [true, 1, 'second', 'south', '8/0/0|14/2/0|100|PS'],
  [true, 1, 'both', 'none', '8/0/0|12/4/0|100|PS'],
  [true, 1, 'both', 'east', '8/0/0|13/3/0|100|PS'],
  [true, 1, 'both', 'south', '8/0/0|14/2/0|100|PS'],
  [true, 2, 'first', 'none', '7/1/0|14/2/0|100|P-'],
  [true, 2, 'first', 'east', '8/0/0|14/2/0|100|PS'],
  [true, 2, 'first', 'south', '7/1/0|16/0/0|100|P-'],
  [true, 2, 'second', 'none', '8/0/0|11/4/1|100|--'],
  [true, 2, 'second', 'east', '8/0/0|11/5/0|100|--'],
  [true, 2, 'second', 'south', '8/0/0|13/3/0|100|PS'],
  [true, 2, 'both', 'none', '8/0/0|11/5/0|100|--'],
  [true, 2, 'both', 'east', '8/0/0|11/5/0|100|--'],
  [true, 2, 'both', 'south', '8/0/0|14/2/0|100|PS'],
];

function signature(challenge: EastTrainsChallenge): string {
  const view = challenge.view();
  const [trains, market] = view.goals.map(({ result }) => result!);
  const cell = (score: { onTime: number; late: number; cancelled: number }) => `${score.onTime}/${score.late}/${score.cancelled}`;
  return `${cell(trains!)}|${cell(market!)}|${view.listed!.rate}|${view.passed ? 'P' : '-'}${view.stretch ? 'S' : '-'}`;
}

const LOAN_NAMES = { first: '第一班', second: '第二班', both: '两班' } as const;
const EXTRA_NAMES = { none: '不补', east: '补东站', south: '补南岸站' } as const;

function name([staging, loanCount, loanTrains, extra]: Approach): string {
  return [staging ? '留机' : '不留机', loanCount === 0 ? '不借' : `借 ${loanCount} 架${LOAN_NAMES[loanTrains]}`, EXTRA_NAMES[extra]].join('，');
}

const cache = new Map<string, EastTrainsChallenge>();
function played(approach: Approach): EastTrainsChallenge {
  const key = approach.join();
  let challenge = cache.get(key);
  if (challenge === undefined) {
    const [staging, loanCount, loanTrains, extra] = approach;
    challenge = play({ staging, loanCount, loanTrains }, extra);
    cache.set(key, challenge);
  }
  return challenge;
}

const NOTHING: Approach = [false, 0, 'both', 'none'];
const STAGING: Approach = [true, 0, 'both', 'none'];

describe('东站两班车的开班布局', () => {
  it('原城五区都开通，东站站前小屋顶、南岸、大学城各一座站，开局自带的老街站点退回，是 CHALLENGES 里的第六关', () => {
    expect(CHALLENGES.map(({ id }) => id)).toEqual(['double-peak', 'water-market', 'rain-shift', 'meal-rush', 'plaza-relay', 'east-trains']);
    const challenge = createEastTrainsChallenge();
    const { definition, state } = challenge;
    const campaign = state.campaign!;
    expect(definition).toBe(EAST_TRAINS_CHALLENGE);
    expect(definition).toMatchObject({
      id: 'east-trains', version: 1, city: 'original', startStep: 1500, previewStep: 1500, endStep: 3401, stretchTarget: 100,
      budget: bayPrice(5) + dronePrice(5), stations: { east: 1, south: 2, campus: 3 }, focusDistricts: [4, 3],
    });
    expect(definition.budget).toBe(327);
    // 站点依次是东站、南岸、大学城，站前小屋顶是东站唯一的小屋顶。
    const roofs = mapForCity('original').roofs;
    expect(campaign.stations.map(({ roof }) => roof)).toEqual([0, ...definition.stationRoofs]);
    expect(definition.stationRoofs.map((roof) => [roofs[roof]!.district, roofs[roof]!.size])).toEqual([[4, 'small'], [3, 'medium'], [2, 'medium']]);
    expect(roofs.filter(({ district, size }) => district === 4 && size === 'small')).toHaveLength(1);
    expect(state.stations.map((station) => [station.removed, station.bays, fleetOf(state, station.id), station.gateInterval])).toEqual([
      [true, 0, 0, 12], [false, 2, 2, 12], [false, 4, 4, 12], [false, 3, 3, 12],
    ]);
    expect(campaign.districts.map(({ open, star }) => [open, star])).toEqual([[true, 3], [true, 3], [true, 3], [true, 3], [true, 3]]);
    expect(state.rules).toEqual({ select: 'deadline', zone: 'strict', pool: 'single' });
    expect(campaign.ruleSets).toBeNull();
    expect(state.capacity).toBe(1);
    expect(state.returnRule).toBe('home');
    expect([state.step, state.orders.length, campaign.money, campaign.spent]).toEqual([1500, 0, 327, 0]);
    expect(campaign.districtActivity).toBeUndefined();
    expect(campaign.tips).toEqual([]);
    expect(challenge.view()).toMatchObject({
      id: 'east-trains', phase: 'setup', budget: 327, remainingBudget: 327, passed: null, stretch: null, stretchTarget: 100,
      eastTrains: { plan: { staging: false, loanCount: 0, loanTrains: 'both' }, lent: [] },
    });
    expect(challenge.view().listed).toMatchObject({ key: 'campus-evening', district: 2, orderSpan: { start: 2150, end: 3100 }, result: null, rate: null });
    challenge.step();
    expect(state.step).toBe(1500);
  });

  it('订单表：两班车各 4 单从东站首店出餐，南岸 16:00 到 18:00 有 16 单，大学城晚高峰 14 单，1 倍速下一班不到 4 分钟', () => {
    const buildings = mapForCity('original').buildings;
    const { shopOpen } = createEastTrainsChallenge().state.campaign!;
    expect(EAST_TRAINS_TRAFFIC.map(([tick]) => tick)).toEqual(EAST_TRAINS_TRAFFIC.map(([tick]) => tick).sort((a, b) => a - b));
    expect(EAST_TRAINS_TRAFFIC.every(([, shop, building, portions]) => shopOpen[shop] === true && buildings[building] !== undefined && portions === 1)).toBe(true);
    const trains = EAST_TRAINS_TRAFFIC.filter(([, , , , , , activity]) => activity !== undefined);
    expect(trains.map(([tick]) => START + tick)).toEqual([1575, 1575, 1575, 1575, 1725, 1725, 1725, 1725]);
    expect(trains.every(([, shop, building, , prep, line, activity]) =>
      shop === EAST_TRAINS_SHOP && buildings[building]!.district === DISTRICT_EAST_STATION && prep >= 40 && prep <= 100 && line === -1 && activity === 4)).toBe(true);
    expect(new Set(trains.map(([, , building]) => building)).size).toBe(8);
    const at = (district: number, from: number, to: number) => EAST_TRAINS_TRAFFIC.filter(([tick, , building, , , , activity]) =>
      activity === undefined && buildings[building]!.district === district && START + tick >= from && START + tick < to).length;
    expect(at(DISTRICT_EAST_STATION, 0, 4000)).toBe(6);
    expect(at(DISTRICT_SOUTH_MARKET, 1950, 2550)).toBe(16);
    expect(at(DISTRICT_SOUTH_MARKET, 0, 1950)).toBeGreaterThan(0);
    expect(at(DISTRICT_SOUTH_MARKET, 2550, 4000)).toBeGreaterThan(0);
    expect(at(2, 2150, 3100)).toBe(14);
    // 南岸 16:00 到 18:00 的订单比这之前和之后任一段都多，所有来单都在晚高峰结束之前。
    expect(at(DISTRICT_SOUTH_MARKET, 1950, 2550)).toBeGreaterThan(at(DISTRICT_SOUTH_MARKET, 0, 1950) + at(DISTRICT_SOUTH_MARKET, 2550, 4000));
    expect(EAST_TRAINS_TRAFFIC.every(([tick]) => START + tick < 3100)).toBe(true);
    const { startStep, endStep, goals, listed } = EAST_TRAINS_CHALLENGE;
    expect(endStep - startStep).toBe(1901);
    expect((endStep - startStep) / 10).toBeLessThanOrEqual(4 * 60);
    expect(goals.map(({ key, district, target, orderSpan, scoreStep }) => [key, district, target, orderSpan.start, orderSpan.end, scoreStep])).toEqual([
      ['east-trains-orders', 4, 75, 1575, 1726, 2200], ['south-market-evening', 3, 75, 1950, 2550, 3401],
    ]);
    expect([listed.key, listed.district, listed.orderSpan.start, listed.orderSpan.end, listed.scoreStep]).toEqual(['campus-evening', 2, 2150, 3100, 3401]);
    // 两班车的承诺时间之后就能判定列车单，晚于它们最后一单可能的结局。
    expect(goals[0].scoreStep).toBeGreaterThan(1725 + PROMISE_STEPS);
    const hotspots = challengeDeliveryHotspots(EAST_TRAINS_CHALLENGE);
    expect(hotspots.slice(0, 8)).toEqual([...new Set(trains.map(([, , building]) => building))]);
    expect(hotspots).toHaveLength(10);
    expect(hotspots.slice(8).every((building) => buildings[building]!.district === DISTRICT_SOUTH_MARKET)).toBe(true);
  });

  it('开班前只能给东站或南岸补一架飞机，预算刚好够南岸站补一架，东站补一架后买不起第二架', () => {
    const challenge = createEastTrainsChallenge();
    const { state } = challenge;
    for (const station of [east, south]) {
      expect(challenge.commandAllowed({ type: 'buyBay', station })).toBe(true);
      expect(challenge.commandAllowed({ type: 'buyDrone', station })).toBe(true);
    }
    for (const action of [
      { type: 'buyBay', station: campus }, { type: 'buyDrone', station: campus }, { type: 'buyBay', station: 0 }, { type: 'upgradeGate', station: east },
      { type: 'setRules', rules: { select: 'fifo' } }, { type: 'setRules', rules: { zone: 'global' } }, { type: 'buyDoubleBox' }, { type: 'hireDispatcher' },
      { type: 'buildStation', roof: 20 }, { type: 'prioritizeOrder', order: 0 }, { type: 'refundDrone', drone: 2 }, { type: 'openDistrict', district: 1 },
    ] as const satisfies readonly Command[]) {
      expect(challenge.commandAllowed(action)).toBe(false);
      expect(challenge.command(action)).toMatchObject({ ok: false, reason: 'unknownCommand' });
    }
    // 南岸站：第 5 个停机位 200，第 5 架飞机 127，刚好用完预算。
    expect(quoteCommand(state, { type: 'buyBay', station: south })).toMatchObject({ ok: true, price: bayPrice(5) });
    const spare = createEastTrainsChallenge();
    command(spare, { type: 'buyBay', station: south });
    expect(quoteCommand(spare.state, { type: 'buyDrone', station: south })).toMatchObject({ ok: true, price: dronePrice(5) });
    command(spare, { type: 'buyDrone', station: south });
    expect(spare.view().remainingBudget).toBe(0);
    expect(spare.command({ type: 'buyBay', station: south })).toMatchObject({ ok: false, reason: 'notEnoughMoney' });
    expect(spare.state.stations.map((station) => [station.bays, fleetOf(spare.state, station.id)]).slice(1)).toEqual([[2, 2], [5, 5], [3, 3]]);
    // 东站站前小屋顶：第 3 个停机位 105 加第 3 架飞机 75，余下 147 只够再买一个停机位，买不了第二架飞机。
    command(challenge, { type: 'buyBay', station: east });
    command(challenge, { type: 'buyDrone', station: east });
    expect(challenge.view()).toMatchObject({ spent: 180, remainingBudget: 147 });
    expect(challenge.command({ type: 'buyDrone', station: east })).toMatchObject({ ok: false, reason: 'fleetFull' });
    command(challenge, { type: 'buyBay', station: east });
    expect(challenge.command({ type: 'buyDrone', station: east })).toMatchObject({ ok: false, reason: 'notEnoughMoney' });
    expect(state.campaign!.ruleSets).toBeNull();
  });

  it('开班前的选择：取值不合法时整体不生效，开班之后不再接受', () => {
    const challenge = createEastTrainsChallenge();
    const { eastTrains, state } = challenge;
    expect(eastTrains.plan()).toEqual({ staging: false, loanCount: 0, loanTrains: 'both' });
    expect(eastTrains.setPlan({ staging: true, loanCount: 3 as never })).toBe(false);
    expect(eastTrains.setPlan({ loanTrains: 'third' as never })).toBe(false);
    expect(eastTrains.setPlan({ staging: 'yes' as never })).toBe(false);
    expect(eastTrains.plan()).toEqual({ staging: false, loanCount: 0, loanTrains: 'both' });
    expect(eastTrains.setPlan({ staging: true })).toBe(true);
    expect(eastTrains.setPlan({ loanCount: 2, loanTrains: 'second' })).toBe(true);
    expect(challenge.view().eastTrains).toEqual({ plan: { staging: true, loanCount: 2, loanTrains: 'second' }, lent: [] });
    expect(eastTrains.setPlan({ loanCount: 1 })).toBe(true);
    expect(eastTrains.plan()).toEqual({ staging: true, loanCount: 1, loanTrains: 'second' });
    challenge.start();
    expect(challenge.phase()).toBe('running');
    expect(challenge.view().eastTrains).toEqual({ plan: { staging: true, loanCount: 1, loanTrains: 'second' }, lent: [4] });
    const before = hashState(state);
    expect(eastTrains.setPlan({ staging: false })).toBe(false);
    expect(eastTrains.plan().staging).toBe(true);
    expect(challenge.commandAllowed({ type: 'buyDrone', station: east })).toBe(false);
    expect(challenge.command({ type: 'buyBay', station: east })).toMatchObject({ ok: false });
    expect(hashState(state)).toBe(before);
  });
});

describe('东站留机和南岸临时支援', () => {
  it('留机：站前本地机只在两班车前后各 13 分钟的窗口里算专班，窗口之间放回日常派单', () => {
    const challenge = prepare({ staging: true });
    challenge.start();
    const { state } = challenge;
    const [first, second] = EAST_TRAINS_WINDOWS;
    expect([first, second]).toEqual([{ start: 1510, end: 1640 }, { start: 1660, end: 1790 }]);
    expect(state.campaign!.districtActivity).toMatchObject({ district: 4, day: 0, mode: 'trainStaged', crew: { station: east, drones: [2, 3] }, orderIds: [], result: null });
    const inCrew: number[] = [];
    for (let now = 1500; now <= 1800; now++) {
      advanceTo(challenge, now);
      if (crewOf(state).length > 0) inCrew.push(now);
    }
    expect(inCrew).toEqual([
      ...Array.from({ length: first.end - first.start + 1 }, (_, i) => first.start + i),
      ...Array.from({ length: second.end - second.start + 1 }, (_, i) => second.start + i),
    ]);
  });

  it('留机：窗口里站前本地机接不了普通单，接得了列车单', () => {
    const challenge = prepare({ staging: true });
    challenge.start();
    const { state } = challenge;
    advanceTo(challenge, 1530);
    expect([2, 3].map((id) => state.drones[id]!.state)).toEqual([DroneState.Dock, DroneState.Dock]);
    const { ordinary, train } = addPair(state);
    expect([2, 3].map((id) => canTake(state, id, ordinary))).toEqual([false, false]);
    expect([2, 3].map((id) => canTake(state, id, train))).toEqual([true, true]);
    // 不留机时同一时刻两架都接得了普通单。
    const open = prepare({ staging: false });
    open.start();
    advanceTo(open, 1530);
    const pair = addPair(open.state);
    expect([2, 3].map((id) => canTake(open.state, id, pair.ordinary)).includes(true)).toBe(true);
  });

  it('借 1 架只接第二班：窗口一开才借到东站，只接列车单，窗口结束后飞回南岸站，临时停机位随之撤掉', () => {
    const challenge = prepare({ loanCount: 1, loanTrains: 'second' });
    challenge.start();
    const { state } = challenge;
    const lent = 4;
    expect(challenge.view().eastTrains!.lent).toEqual([lent]);
    const eastStation = state.stations[east]!;
    const southStation = state.stations[south]!;
    const drone = state.drones[lent]!;
    const crew: number[] = [];
    for (let now = 1500; now <= 1800; now++) {
      advanceTo(challenge, now);
      if (crewOf(state).includes(lent)) crew.push(now);
      if (now === 1660) {
        // 第二班的窗口 1660 到 1790：还没开，飞机仍是南岸站的，停在南岸站。
        expect(drone).toMatchObject({ home: south, station: south, state: DroneState.Dock });
        expect([eastStation.bays, southStation.occupied]).toEqual([2, 4]);
      }
      if (now === 1661) {
        expect(drone).toMatchObject({ home: east, station: east, x: eastStation.x, y: eastStation.y });
        expect([eastStation.bays, southStation.occupied]).toEqual([3, 3]);
      }
    }
    expect(crew).toEqual(Array.from({ length: 1790 - 1661 + 1 }, (_, i) => 1661 + i));
    // 窗口结束后归属改回南岸站，手上的单送完之后飞回南岸站，起飞之后东站不再留它的停机位。
    expect(drone.home).toBe(south);
    advanceTo(challenge, 1900);
    expect(eastStation.bays).toBe(2);
    // 窗口里它接的单全是列车单。
    const served = state.orders.filter((order) => order.drone === lent && order.tAssign >= 1660 && order.tAssign <= 1790);
    expect(served.length).toBeGreaterThan(0);
    expect(served.every((order) => order.districtActivity === DISTRICT_EAST_STATION && order.districtActivityCrew === true)).toBe(true);
    advanceTo(challenge, 2400);
    expect(drone.home).toBe(south);
    expect([drone.station === south || drone.station === -1, eastStation.bays]).toEqual([true, 2]);
  });

  it('只接第一班的支援在第一班的窗口里借到东站，窗口一结束就回南岸站，借来的飞机不接第二班', () => {
    const challenge = prepare({ loanCount: 2, loanTrains: 'first' });
    challenge.start();
    const { state } = challenge;
    expect(challenge.view().eastTrains!.lent).toEqual([4, 5]);
    advanceTo(challenge, 1510);
    expect([4, 5].map((id) => state.drones[id]!.home)).toEqual([south, south]);
    advanceTo(challenge, 1511);
    expect([4, 5].map((id) => [state.drones[id]!.home, state.drones[id]!.station])).toEqual([[east, east], [east, east]]);
    expect(state.stations[east]!.bays).toBe(4);
    expect(crewOf(state)).toEqual([4, 5]);
    advanceTo(challenge, 1650);
    expect([4, 5].map((id) => state.drones[id]!.home)).toEqual([south, south]);
    advanceTo(challenge, 1800);
    expect(crewOf(state)).toEqual([]);
    expect(state.stations[east]!.bays).toBe(2);
    // 两架飞机在第二班下单（第 1725 步）之前就已经不属于东站。
    advanceTo(challenge, 2600);
    const second = state.orders.filter((order) => order.districtActivity === 4 && order.tOrder === 1725);
    expect(second.every((order) => order.drone !== 4 && order.drone !== 5)).toBe(true);
    expect([4, 5].map((id) => state.drones[id]!.home)).toEqual([south, south]);
  });

  it('两班都接：第一班窗口一开就借到东站，第二班窗口结束后才回南岸站，两班之间不再专接列车单', () => {
    const challenge = prepare({ loanCount: 2, loanTrains: 'both' });
    challenge.start();
    const { state } = challenge;
    const homes = (): number[] => [4, 5].map((id) => state.drones[id]!.home);
    expect(loanSpan('both')).toEqual({ start: 1510, end: 1791 });
    advanceTo(challenge, 1510);
    expect(homes()).toEqual([south, south]);
    const crew: number[] = [];
    for (let now = 1511; now <= 1800; now++) {
      advanceTo(challenge, now);
      if (now <= 1790) expect(homes()).toEqual([east, east]);
      if (crewOf(state).includes(4)) crew.push(now);
    }
    expect(crew.filter((now) => now >= 1641 && now <= 1659)).toEqual([]);
    expect(crew.filter((now) => now >= 1511 && now <= 1640)).toHaveLength(130);
    expect(crew.filter((now) => now >= 1660 && now <= 1790)).toHaveLength(131);
    expect(homes()).toEqual([south, south]);
    advanceTo(challenge, 1900);
    expect(state.stations[east]!.bays).toBe(2);
  });

  it('窗口内借来的飞机只接得了列车单，东站自己没留机的飞机和南岸站的飞机照常', () => {
    const challenge = prepare({ loanCount: 2, loanTrains: 'first' });
    challenge.start();
    const { state } = challenge;
    advanceTo(challenge, 1540);
    expect([4, 5].map((id) => [state.drones[id]!.home, state.drones[id]!.state])).toEqual([[east, DroneState.Dock], [east, DroneState.Dock]]);
    const { ordinary, train } = addPair(state);
    expect([4, 5].map((id) => canTake(state, id, train))).toEqual([true, true]);
    expect([4, 5].map((id) => canTake(state, id, ordinary))).toEqual([false, false]);
    // 东站自己没留机的飞机窗口里仍能接普通单。
    expect(canTake(state, 3, ordinary)).toBe(true);
    // 南岸站留下的飞机接南岸的订单，借走的飞机在东站，接不了。
    const southOrder = addOrder(state, { merchant: 28, building: 42, portion: 1, prepSteps: 60 });
    expect([6, 7].map((id) => canTake(state, id, southOrder.id))).toEqual([true, true]);
    expect([4, 5].map((id) => canTake(state, id, southOrder.id))).toEqual([false, false]);
  });

  it('补在南岸站的飞机也可以借出，借出的飞机取南岸站里编号最小的几架', () => {
    const challenge = prepare({ loanCount: 2, loanTrains: 'both' }, 'south');
    challenge.start();
    expect(challenge.view().eastTrains!.lent).toEqual([4, 5]);
    expect(fleetOf(challenge.state, south)).toBe(5);
    advanceTo(challenge, 1520);
    expect(fleetOf(challenge.state, south)).toBe(3);
    expect(fleetOf(challenge.state, east)).toBe(4);
  });
});

describe('逐种做法的结果', () => {
  it.each(MATRIX.map((row) => [name([row[0], row[1], row[2], row[3]]), row] as const))('%s', (_, row) => {
    const approach: Approach = [row[0], row[1], row[2], row[3]];
    const challenge = played(approach);
    expect(signature(challenge)).toBe(row[4]);
    const view = challenge.view();
    const [trains, market] = view.goals;
    expect([trains!.result!.n, trains!.result!.required, trains!.result!.pending]).toEqual([8, 6, 0]);
    expect([market!.result!.n, market!.result!.required, market!.result!.pending]).toEqual([16, 12, 0]);
    expect(view.listed!.result).toMatchObject({ n: 14, pending: 0 });
    expect(view.phase).toBe('complete');
    // 判定时每张订单都已有结局，继续推进不会改变成绩。
    expect(challenge.state.orders).toHaveLength(EAST_TRAINS_TRAFFIC.length);
  });

  it('订单表在每种做法下都一样，花费等于补的那架飞机', () => {
    const fingerprints = new Set<string>();
    for (const [staging, loanCount, loanTrains, extra] of MATRIX) {
      const challenge = played([staging, loanCount, loanTrains, extra]);
      const traffic = challenge.state.orders.map((order) => [order.tOrder, order.merchant, order.building, order.prepDone, order.portion]);
      fingerprints.add(createHash('sha256').update(JSON.stringify(traffic)).digest('hex'));
      expect(challenge.view().spent).toBe({ none: 0, east: bayPrice(3) + dronePrice(3), south: bayPrice(5) + dronePrice(5) }[extra]);
    }
    expect(fingerprints.size).toBe(1);
  });

  it('什么都不做至少一项不达标', () => {
    const view = played(NOTHING).view();
    expect(view).toMatchObject({ passed: false, stretch: false });
    expect(view.goals.map(({ result }) => result!.passed)).toEqual([false, true]);
    expect(view.goals[0]!.result).toMatchObject({ onTime: 3, cancelled: 5, shortfall: 3 });
    // 第一班 4 单里 2 单没取走，第二班 4 单里 3 单没取走，重试提示指向漏得最多的第二班。
    expect(view.goals[0]!.missedCluster).toEqual({ district: 4, orderSpan: { start: 1725, end: 1725 }, missed: 3 });
    expect(view.goals[1]!.missedCluster).toBeNull();
  });

  it('只用东站留机能通关，东站自己的普通单变慢', () => {
    const view = played(STAGING).view();
    expect(view).toMatchObject({ passed: true, stretch: false });
    expect(view.goals.map(({ result }) => [result!.onTime, result!.n])).toEqual([[6, 8], [14, 16]]);
    // 东站自己的 6 张普通单：留机的飞机在窗口里不接它们，晚到的多了，还有 2 张等到退单。
    const ordinary = (challenge: EastTrainsChallenge) => {
      const orders = challenge.state.orders.filter((order) => order.district === 4 && order.districtActivity === undefined);
      return {
        n: orders.length, cancelled: orders.filter((order) => order.tCancel >= 0).length,
        onTime: orders.filter((order) => order.tDeliver >= 0 && order.tDeliver - order.tOrder <= PROMISE_STEPS).length,
      };
    };
    expect(ordinary(played(NOTHING))).toEqual({ n: 6, cancelled: 0, onTime: 4 });
    expect(ordinary(played(STAGING))).toEqual({ n: 6, cancelled: 2, onTime: 3 });
  });

  it('向南岸借 2 架两班都接，列车单全部准时，南岸普通单掉到线下', () => {
    for (const staging of [false, true]) {
      const view = played([staging, 2, 'both', 'none']).view();
      expect(view.goals[0]!.result).toMatchObject({ onTime: 8, passed: true });
      expect(view.goals[1]!.result).toMatchObject({ onTime: expect.any(Number), required: 12, passed: false });
      expect(view.goals[1]!.result!.onTime).toBeLessThan(12);
      expect(view).toMatchObject({ passed: false, stretch: false });
      expect(view.goals[1]!.missedCluster).not.toBeNull();
    }
    // 留机加借 1 架两班都接，南岸正好贴着线，仍然通关，也进阶。
    expect(played([true, 1, 'both', 'none']).view().goals[1]!.result).toMatchObject({ onTime: 12, required: 12, passed: true });
  });

  it('至少有一种组合进阶：站前留机加借 1 架只接第二班，或站前留机加东站补一架', () => {
    for (const approach of [[true, 1, 'second', 'none'], [true, 0, 'both', 'east']] as const satisfies readonly Approach[]) {
      const view = played(approach).view();
      expect(view).toMatchObject({ passed: true, stretch: true });
      expect(view.goals[0]!.result).toMatchObject({ onTime: 8, n: 8 });
      expect(view.goals[1]!.result!.onTime).toBeGreaterThanOrEqual(12);
    }
    expect(MATRIX.filter((row) => row[4].endsWith('PS')).length).toBeGreaterThan(5);
  });

  it('两种通关做法各有长处：补东站的列车单更稳，补南岸站的南岸更稳，通关的做法里没有一种两项都最高', () => {
    const score = (approach: Approach) => {
      const view = played(approach).view();
      return { train: view.goals[0]!.result!.onTime, market: view.goals[1]!.result!.onTime, passed: view.passed === true };
    };
    const buyEast = score([true, 0, 'both', 'east']);
    const buySouth = score([true, 0, 'both', 'south']);
    expect(buyEast.passed && buySouth.passed).toBe(true);
    expect(buyEast.train).toBeGreaterThan(buySouth.train);
    expect(buyEast.market).toBeLessThan(buySouth.market);
    const passing = MATRIX.map(([staging, loanCount, loanTrains, extra]) => score([staging, loanCount, loanTrains, extra])).filter(({ passed }) => passed);
    const bestTrain = Math.max(...passing.map(({ train }) => train));
    const bestMarket = Math.max(...passing.map(({ market }) => market));
    expect([bestTrain, bestMarket]).toEqual([8, 16]);
    expect(passing.filter(({ train, market }) => train === bestTrain && market === bestMarket)).toEqual([]);
    // 列车单拿满的做法南岸最多 14，南岸拿满的做法列车单最多 7。
    expect(Math.max(...passing.filter(({ train }) => train === 8).map(({ market }) => market))).toBe(14);
    expect(Math.max(...passing.filter(({ market }) => market === 16).map(({ train }) => train))).toBe(7);
  });

  it('同样的做法两次结果逐张订单相同', () => {
    for (const approach of [NOTHING, [true, 1, 'second', 'none'], [false, 2, 'both', 'south']] as const satisfies readonly Approach[]) {
      const [staging, loanCount, loanTrains, extra] = approach;
      const [a, b] = [played(approach), play({ staging, loanCount, loanTrains }, extra)];
      const rows = (challenge: EastTrainsChallenge) => challenge.state.orders.map((order) => [
        order.id, order.tOrder, order.merchant, order.building, order.tAssign, order.tPick, order.tDeliver, order.tCancel, order.drone, order.status,
      ]);
      expect(rows(a)).toEqual(rows(b));
      expect(a.view()).toEqual(b.view());
      expect(hashState(a.state)).toBe(hashState(b.state));
    }
  });
});

describe('单独的进阶线', () => {
  it('列车单进阶要求 8/8，南岸进阶只要达到通关线，别的关卡没有单独的进阶线', () => {
    const [trains, market] = EAST_TRAINS_CHALLENGE.goals;
    expect(EAST_TRAINS_CHALLENGE.stretchTarget).toBe(100);
    expect('stretchTarget' in trains).toBe(false);
    expect(market.stretchTarget).toBe(75);
    const score = (n: number, onTime: number) => ({ n, onTime, late: n - onTime, cancelled: 0, pending: 0 });
    expect(gradeDoublePeakTarget(score(8, 6), trains.target)).toMatchObject({ required: 6, passed: true });
    expect(gradeDoublePeakTarget(score(8, 7), EAST_TRAINS_CHALLENGE.stretchTarget)).toMatchObject({ required: 8, shortfall: 1, passed: false });
    expect(gradeDoublePeakTarget(score(8, 8), EAST_TRAINS_CHALLENGE.stretchTarget)).toMatchObject({ passed: true });
    expect(gradeDoublePeakTarget(score(16, 12), market.stretchTarget)).toMatchObject({ required: 12, passed: true });
    expect(gradeDoublePeakTarget(score(16, 11), market.stretchTarget)).toMatchObject({ required: 12, passed: false });
    for (const definition of [DOUBLE_PEAK_CHALLENGE, WATER_MARKET_CHALLENGE, RAIN_SHIFT_CHALLENGE, MEAL_RUSH_CHALLENGE, PLAZA_RELAY_CHALLENGE, FIRST_SHIFT_CHALLENGE]) {
      expect(definition.goals.some((goal) => 'stretchTarget' in goal)).toBe(false);
    }
  });

  it('进阶看两项各自的线：列车单 7/8 即使南岸达标也不进阶，列车单 8/8 但南岸没到线也不进阶', () => {
    const sevenOfEight = played([false, 0, 'both', 'east']).view();
    expect(sevenOfEight.goals[1]!.result!.passed).toBe(true);
    expect(sevenOfEight).toMatchObject({ passed: true, stretch: false });
    const southBelow = played([false, 2, 'both', 'none']).view();
    expect(southBelow.goals[0]!.result!.onTime).toBe(8);
    expect(southBelow).toMatchObject({ passed: false, stretch: false });
    const atTheLine = played([true, 1, 'both', 'none']).view();
    expect(atTheLine.goals[1]!.result).toMatchObject({ onTime: 12, required: 12 });
    expect(atTheLine).toMatchObject({ passed: true, stretch: true });
  });
});

describe('列车单的退单和专班优先', () => {
  it('列车单按东站活动单处理：到站 30 秒没人取就退，借来的飞机接的单带专班标记', () => {
    const challenge = played(NOTHING);
    const trains = challenge.state.orders.filter((order) => order.districtActivity === DISTRICT_EAST_STATION);
    expect(trains).toHaveLength(8);
    expect(trains.filter((order) => order.tCancel >= 0).every((order) => order.tCancel - order.tOrder === PROMISE_STEPS)).toBe(true);
    expect(trains.filter((order) => order.tCancel >= 0)).toHaveLength(5);
    const lent = played([true, 1, 'second', 'none']);
    const crewServed = lent.state.orders.filter((order) => order.districtActivityCrew === true);
    expect(crewServed.length).toBeGreaterThan(0);
    expect(crewServed.every((order) => order.districtActivity === DISTRICT_EAST_STATION)).toBe(true);
    expect(crewServed.some((order) => order.drone === 4)).toBe(true);
    expect(lent.state.campaign!.districtActivity!.orderIds).toHaveLength(8);
  });
});

describe('经营模式不受影响', () => {
  it('这一关的借机和留机不留下全局状态：经营局面的逐步哈希与先后顺序无关', () => {
    const hashes = (): string[] => {
      const state = createState({ mode: 'campaign', seed: 11 });
      const out: string[] = [];
      for (let i = 0; i < 400; i++) {
        step(state);
        if (i % 100 === 99) out.push(hashState(state));
      }
      return out;
    };
    const before = hashes();
    play({ staging: true, loanCount: 2, loanTrains: 'both' }, 'south');
    expect(hashes()).toEqual(before);
  });

  it('留机和借机只出现在这一关的会话里：经营局面没有片区活动，别的关卡和老街首班的会话里也没有', () => {
    expect(createState({ mode: 'campaign', seed: 3 }).campaign!.districtActivity).toBeUndefined();
    expect(prepare({ staging: true, loanCount: 1 }).state.campaign!.districtActivity).toBeUndefined();
    const started = prepare({ staging: true, loanCount: 1 });
    started.start();
    expect(started.state.campaign!.districtActivity).toMatchObject({ mode: 'trainStaged' });
    const idle = createEastTrainsChallenge();
    idle.start();
    expect(idle.state.campaign!.districtActivity).toBeUndefined();
  });
});
