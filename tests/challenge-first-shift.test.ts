import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CHALLENGES, FIRST_SHIFT_CHALLENGE, challengeDeliveryHotspots, createFirstShiftChallenge, gradeDoublePeakTarget } from '../src/app/challenge.ts';
import type { FirstShiftChallenge } from '../src/app/challenge.ts';
import { FIRST_SHIFT_TRAFFIC } from '../src/app/challenge-traffic.ts';
import { PROMISE_STEPS, STEP_PHASES, fleetOf, hashState, isUnlocked, mapForCity, quoteCommand } from '../src/core/index.ts';
import type { Command, UnlockKey } from '../src/core/index.ts';

type Card = 'fifo' | 'deadline';
type RoundScore = readonly [onTime: number, late: number, cancelled: number, pending: number];

function command(challenge: FirstShiftChallenge, action: Command): void {
  expect(challenge.command(action)).toMatchObject({ ok: true });
}

function prepare(challenge: FirstShiftChallenge, card: Card, drone: boolean): void {
  if (card !== 'fifo') command(challenge, { type: 'setRules', rules: { select: card } });
  if (drone) {
    command(challenge, { type: 'buyBay', station: 0 });
    command(challenge, { type: 'buyDrone', station: 0 });
  }
}

function advanceTo(challenge: FirstShiftChallenge, step: number): void {
  while (challenge.state.step < step) challenge.step();
  expect(challenge.state.step).toBe(step);
}

function play(card: Card, drone: boolean): FirstShiftChallenge {
  const challenge = createFirstShiftChallenge();
  prepare(challenge, card, drone);
  challenge.start();
  while (challenge.phase() === 'running') challenge.step();
  return challenge;
}

const DELIVERY_PHASES = STEP_PHASES.filter(({ name }) => name !== 'daily' && name !== 'arrivals' && name !== 'tips');

/** 判定之后不再来单，继续推进到每张订单都有结局，返回各张订单从下单到送达的步数。 */
function drain(challenge: FirstShiftChallenge): number[] {
  const { state } = challenge;
  for (let i = 0; i < 1800; i++) {
    for (const phase of DELIVERY_PHASES) phase.run(state);
    state.step += 1;
  }
  expect(state.orders.every((order) => order.tDeliver >= 0)).toBe(true);
  return state.orders.map((order) => order.tDeliver - order.tOrder);
}

function roundScores(challenge: FirstShiftChallenge): RoundScore[] {
  return challenge.view().goals.map(({ result }) => [result!.onTime, result!.late, result!.cancelled, result!.pending]);
}

interface Approach {
  readonly label: string;
  readonly card: Card;
  readonly drone: boolean;
  readonly spent: number;
  readonly rounds: readonly RoundScore[];
  readonly passed: boolean;
  readonly stretch: boolean;
  readonly overlap: number;
  readonly durations: readonly number[];
}

/**
 * 每种做法在固定订单上的结果：两波判定时的准时、超时、取消、尚未处理，是否通关和进阶，
 * 第二波首单到达时第一波还在途的订单数，以及 12 张订单各自从下单到送达的步数。
 */
const APPROACHES = [
  { label: '什么都不做', card: 'fifo', drone: false, spent: 0, rounds: [[3, 3, 0, 0], [5, 1, 0, 0]], passed: false, stretch: false, overlap: 2, durations: [163, 180, 254, 353, 394, 350, 116, 181, 206, 314, 200, 120] },
  { label: '只换时限优先', card: 'deadline', drone: false, spent: 0, rounds: [[5, 1, 0, 0], [5, 1, 0, 0]], passed: true, stretch: false, overlap: 1, durations: [163, 180, 282, 478, 271, 284, 116, 190, 316, 212, 210, 120] },
  { label: '只补一架', card: 'fifo', drone: true, spent: 180, rounds: [[4, 2, 0, 0], [6, 0, 0, 0]], passed: true, stretch: false, overlap: 0, durations: [163, 180, 162, 325, 311, 207, 116, 137, 188, 212, 194, 120] },
  { label: '时限优先加补一架', card: 'deadline', drone: true, spent: 180, rounds: [[6, 0, 0, 0], [6, 0, 0, 0]], passed: true, stretch: true, overlap: 0, durations: [163, 180, 278, 162, 283, 203, 116, 137, 188, 212, 194, 120] },
] as const satisfies readonly Approach[];

describe('老街首班', () => {
  it('从原城的老街开局：一座预置站点、两架飞机、预算刚好补一架，不在地图册里', () => {
    const challenge = createFirstShiftChallenge();
    const { definition, state } = challenge;
    expect(CHALLENGES.map(({ id }) => id)).toEqual(['double-peak', 'water-market', 'rain-shift', 'meal-rush', 'plaza-relay', 'east-trains']);
    expect(definition).toBe(FIRST_SHIFT_CHALLENGE);
    expect(definition).toMatchObject({ id: 'first-shift', city: 'original', startStep: 0, previewStep: 0, stretchTarget: 100, budget: 180 });
    expect(state.campaign?.stations.map(({ roof }) => roof)).toEqual([0]);
    expect(state.campaign?.districts.map(({ open }) => open)).toEqual([true, false, false]);
    expect(state.stations.map((station) => [station.bays, fleetOf(state, station.id)])).toEqual([[2, 2]]);
    expect(state.capacity).toBe(1);
    expect(state.rules).toEqual({ select: 'fifo', zone: 'global', pool: 'single' });
    expect(state.equipment.starterSpeedFactor).toBe(0.95);
    // 调度台只开「调度策略」一栏，栏里是先到先送和时限优先。
    // 短程优先要写字楼三星，协同策略和合单策略要有第二座站、双层货箱，片区优先要开通写字楼区。
    const columns: readonly UnlockKey[] = ['selectColumn', 'roundtrip', 'zoneColumn', 'poolColumn', 'prioDistrict'];
    expect(columns.map((key) => isUnlocked(state, key))).toEqual([true, false, false, false, false]);
    expect(state.campaign?.tips).toEqual([]);
    expect(state.step).toBe(0);
    expect(state.orders).toHaveLength(0);
    // 补第三架要先加第三个停机位：105 加 75，刚好用完预算，再补一架买不起。
    expect(quoteCommand(state, { type: 'buyBay', station: 0 })).toMatchObject({ ok: true, price: 105 });
    expect(challenge.view()).toMatchObject({ id: 'first-shift', phase: 'setup', budget: 180, remainingBudget: 180, spent: 0, passed: null, stretch: null });
    challenge.step();
    expect(state.step).toBe(0);
    prepare(challenge, 'fifo', true);
    expect(challenge.view().remainingBudget).toBe(0);
    expect(state.campaign?.tips).toEqual([]);
    expect(challenge.command({ type: 'buyBay', station: 0 })).toMatchObject({ ok: false, reason: 'notEnoughMoney' });
    expect(challenge.command({ type: 'buyDrone', station: 0 })).toMatchObject({ ok: false, reason: 'fleetFull' });
  });

  it('两波各 6 单：第一波送往老街中心的六栋楼，第二波送往边缘的六栋楼，一班在 1 倍速下 2 到 4 分钟', () => {
    const [first, second] = [FIRST_SHIFT_TRAFFIC.slice(0, 6), FIRST_SHIFT_TRAFFIC.slice(6)];
    expect(FIRST_SHIFT_TRAFFIC).toHaveLength(12);
    expect(first.map(([, , building]) => building)).toEqual([14, 6, 18, 3, 12, 9]);
    expect(second.map(([, , building]) => building)).toEqual([7, 19, 16, 13, 1, 4]);
    const { buildings } = mapForCity('original');
    const { shopOpen } = createFirstShiftChallenge().state.campaign!;
    expect([...first, ...second].every(([, shop, building]) => buildings[building]!.district === 0 && shopOpen[shop] === true)).toBe(true);
    expect(FIRST_SHIFT_TRAFFIC.every(([, , , portions]) => portions === 1)).toBe(true);
    // 第二波首单到达时，第一波最后一单的承诺时间还没到。
    expect(second[0]![0]).toBeLessThan(first[5]![0] + PROMISE_STEPS);
    expect(second[0]![0]).toBeGreaterThan(first[5]![0]);
    const { endStep, goals } = FIRST_SHIFT_CHALLENGE;
    expect(goals.map(({ key }) => key)).toEqual(['street-center', 'street-edge']);
    expect(endStep).toBe(FIRST_SHIFT_TRAFFIC[11]![0] + PROMISE_STEPS + 1);
    expect(endStep).toBeGreaterThanOrEqual(1200);
    expect(endStep).toBeLessThanOrEqual(2400);
    // 第一波在第 650 步判定：晚于它最后一单的承诺时间，早于整班结束。
    expect(goals.map(({ target, scoreStep, cutoff }) => [target, scoreStep, cutoff])).toEqual([[60, 650, 650], [60, endStep, endStep]]);
    expect(650).toBeGreaterThan(first[5]![0] + PROMISE_STEPS);
    expect(650).toBeLessThan(endStep);
    expect(goals.map(({ orderSpan }) => [orderSpan.start, orderSpan.end])).toEqual([
      [first[0]![0], first[5]![0] + 1], [second[0]![0], second[5]![0] + 1],
    ]);
    expect(challengeDeliveryHotspots(FIRST_SHIFT_CHALLENGE)).toEqual([...first, ...second].map(([, , building]) => building));
  });

  it('开班前只开放调度策略一栏和给这座站补一架飞机，开班后不再接受操作', () => {
    const challenge = createFirstShiftChallenge();
    const { state } = challenge;
    for (const select of ['fifo', 'deadline'] as const) {
      expect(challenge.commandAllowed({ type: 'setRules', rules: { select } })).toBe(true);
    }
    expect(challenge.commandAllowed({ type: 'setRules', rules: { zone: 'hybrid' } })).toBe(false);
    expect(challenge.commandAllowed({ type: 'setRules', rules: { pool: 'any' } })).toBe(false);
    expect(challenge.commandAllowed({ type: 'setRules', rules: { select: 'deadline', zone: 'strict' } })).toBe(false);
    expect(challenge.commandAllowed({ type: 'setRules', peak: 'noon', rules: { select: 'deadline' } })).toBe(false);
    // 短程优先和三张片区优先在这一关里仍锁着。
    for (const select of ['roundtrip', 'prioOld', 'prioOffice', 'prioCampus'] as const) {
      expect(challenge.command({ type: 'setRules', rules: { select } })).toMatchObject({ ok: false, reason: 'ruleLocked' });
    }
    expect(challenge.command({ type: 'setRules', rules: { zone: 'hybrid' } })).toMatchObject({ ok: false, reason: 'unknownCommand' });
    expect(challenge.commandAllowed({ type: 'buyBay', station: 0 })).toBe(true);
    expect(challenge.commandAllowed({ type: 'buyDrone', station: 0 })).toBe(true);
    expect(challenge.commandAllowed({ type: 'buyBay', station: 1 })).toBe(false);
    for (const action of [
      { type: 'buyDoubleBox' }, { type: 'upgradeGate', station: 0 }, { type: 'hireDispatcher' }, { type: 'buildStation', roof: 1 },
      { type: 'openDistrict', district: 1 }, { type: 'prioritizeOrder', order: 0 }, { type: 'refundDrone', drone: 0 },
    ] as const satisfies readonly Command[]) {
      expect(challenge.commandAllowed(action)).toBe(false);
    }
    expect(state.rules.select).toBe('fifo');

    command(challenge, { type: 'setRules', rules: { select: 'deadline' } });
    expect(state.rules.select).toBe('deadline');
    challenge.start();
    expect(challenge.phase()).toBe('running');
    const before = hashState(state);
    expect(challenge.commandAllowed({ type: 'setRules', rules: { select: 'fifo' } })).toBe(false);
    expect(challenge.command({ type: 'setRules', rules: { select: 'fifo' } })).toMatchObject({ ok: false });
    expect(challenge.command({ type: 'buyBay', station: 0 })).toMatchObject({ ok: false });
    expect(hashState(state)).toBe(before);
  });

  it.each(APPROACHES)('$label 在固定订单上的逐波成绩和逐张用时', ({ card, drone, spent, rounds, passed, stretch, overlap, durations }) => {
    const challenge = play(card, drone);
    const view = challenge.view();
    expect(view).toMatchObject({ phase: 'complete', spent, remainingBudget: 180 - spent, passed, stretch });
    expect(roundScores(challenge)).toEqual(rounds);
    expect(view.goals.map(({ missedCluster }) => missedCluster !== null)).toEqual(rounds.map(([onTime]) => onTime < 4));
    expect(view.goals.map(({ result }) => [result!.n, result!.required])).toEqual([[6, 4], [6, 4]]);
    expect(view.goals.map(({ result }) => result!.passed)).toEqual(rounds.map(([onTime]) => onTime >= 4));
    // 进阶要求两波的 6 单全部准时。
    expect(stretch).toBe(rounds.every(([onTime]) => onTime === 6));
    expect(challenge.state.orders).toHaveLength(12);
    const traffic = challenge.state.orders.map((order) => [order.tOrder, order.merchant, order.building, order.prepDone, order.portion]);
    expect(createHash('sha256').update(JSON.stringify(traffic)).digest('hex')).toBe(
      '5f273e39d5c4adbaeaf5bf6328d72fa107a82064c38921fe9f4034970ee41817',
    );
    expect(challenge.state.stations.map((station) => fleetOf(challenge.state, station.id))).toEqual([drone ? 3 : 2]);
    // 第二波首单到达时，第一波还有几单在途。
    const start = FIRST_SHIFT_TRAFFIC[6]![0];
    expect(challenge.state.orders.slice(0, 6).filter((order) => order.tDeliver > start).length).toBe(overlap);
    // 两波判定时每张订单都已送达：继续推进不会改变任何一波的准时、超时和取消。
    expect(drain(challenge)).toEqual(durations);
    expect(challenge.state.orders.every((order) => order.tCancel < 0)).toBe(true);
    const settled = [0, 6].map((from) => {
      const steps = durations.slice(from, from + 6);
      const onTime = steps.filter((count) => count <= PROMISE_STEPS).length;
      return [onTime, 6 - onTime, 0, 0];
    });
    expect(settled).toEqual(rounds);
  });

  it('第一波在第 650 步判定，判定时订单都已送达，第二波的订单不计入它', () => {
    for (const [card, drone] of [['fifo', false], ['deadline', false], ['deadline', true]] as const) {
      const challenge = createFirstShiftChallenge();
      prepare(challenge, card, drone);
      challenge.start();
      advanceTo(challenge, 649);
      expect(challenge.view().goals.map(({ result }) => result)).toEqual([null, null]);
      challenge.step();
      const [first, second] = challenge.view().goals;
      expect(first!.result).toMatchObject({ n: 6, pending: 0, cancelled: 0 });
      expect(first!.result!.onTime + first!.result!.late).toBe(6);
      expect(second!.result).toBeNull();
      expect(challenge.phase()).toBe('running');
    }
  });

  it('只加停机位不补飞机，结果和不加相同，白花 105', () => {
    for (const [card, scores] of [['fifo', [[3, 3, 0, 0], [5, 1, 0, 0]]], ['deadline', [[5, 1, 0, 0], [5, 1, 0, 0]]]] as const) {
      const challenge = createFirstShiftChallenge();
      if (card !== 'fifo') command(challenge, { type: 'setRules', rules: { select: card } });
      command(challenge, { type: 'buyBay', station: 0 });
      challenge.start();
      while (challenge.phase() === 'running') challenge.step();
      expect(challenge.view()).toMatchObject({ spent: 105, remainingBudget: 75, passed: card === 'deadline', stretch: false });
      expect(roundScores(challenge)).toEqual(scores);
    }
  });

  it('没有通关的一波给出最集中的未准时订单，供重试时改一个决定', () => {
    const [first, second] = play('fifo', false).view().goals;
    expect(first!.missedCluster).toEqual({ district: 0, orderSpan: { start: 90, end: 216 }, missed: 3 });
    expect(second!.missedCluster).toBeNull();
  });

  it('同样的操作两次结果逐张相同', () => {
    for (const [card, drone] of [['fifo', false], ['deadline', false], ['deadline', true]] as const) {
      const [a, b] = [play(card, drone), play(card, drone)];
      const orders = (challenge: FirstShiftChallenge) => challenge.state.orders.map((order) => [
        order.id, order.tOrder, order.merchant, order.building, order.tAssign, order.tPick, order.tDeliver, order.tCancel, order.drone, order.status,
      ]);
      expect(orders(a)).toEqual(orders(b));
      expect(a.view()).toEqual(b.view());
      expect(hashState(a.state)).toBe(hashState(b.state));
    }
  });

  it('不做任何事至少一波不达标，换策略和补一架任选一样能通关，两样都用才进阶，且各保一波', () => {
    const results = new Map<string, FirstShiftChallenge>(APPROACHES.map((approach) => [approach.label, play(approach.card, approach.drone)]));
    const on = (label: string) => roundScores(results.get(label)!).map(([onTime]) => onTime);
    expect(on('什么都不做').some((onTime) => onTime < 4)).toBe(true);
    expect(['只换时限优先', '只补一架', '时限优先加补一架'].map((label) => results.get(label)!.view().passed)).toEqual([true, true, true]);
    expect(APPROACHES.map(({ label }) => results.get(label)!.view().stretch)).toEqual([false, false, false, true]);
    const [swap, drone] = [on('只换时限优先'), on('只补一架')];
    expect(swap[0]).toBeGreaterThan(drone[0]!);
    expect(swap[1]).toBeLessThan(drone[1]!);
  });

  it('每波至少准时 4 单通关，两波的 6 单都准时才进阶', () => {
    const score = (onTime: number) => ({ n: 6, onTime, late: 6 - onTime, cancelled: 0, pending: 0 });
    const [first, second] = FIRST_SHIFT_CHALLENGE.goals;
    expect(gradeDoublePeakTarget(score(3), first.target)).toMatchObject({ required: 4, shortfall: 1, passed: false });
    expect(gradeDoublePeakTarget(score(4), first.target)).toMatchObject({ required: 4, shortfall: 0, passed: true });
    expect(gradeDoublePeakTarget(score(5), FIRST_SHIFT_CHALLENGE.stretchTarget)).toMatchObject({ required: 6, shortfall: 1, passed: false });
    expect(gradeDoublePeakTarget(score(6), FIRST_SHIFT_CHALLENGE.stretchTarget)).toMatchObject({ required: 6, shortfall: 0, passed: true });
    expect(second.target).toBe(first.target);
  });
});
