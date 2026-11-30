import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CHALLENGES, DOUBLE_PEAK_CHALLENGE, MEAL_RUSH_CHALLENGE, createChallenge, createDoublePeakChallenge, gradeDoublePeakTarget } from '../src/app/challenge.ts';
import type { Challenge, DoublePeakChallenge } from '../src/app/challenge.ts';
import { DAY_STEPS, GROUP_MEAL_LINE, activeBusinessEvent, fleetOf, hashState, quoteCommand, summaryStep } from '../src/core/index.ts';
import type { Command, DispatchPlan } from '../src/core/index.ts';

const rules = { select: 'deadline', zone: 'global', pool: 'any' } as const;
const officeRules = { ...rules, select: 'prioOffice' } as const;
const campusRules = { ...rules, select: 'prioCampus' } as const;
const fallback = { backlog: 16, select: 'roundtrip' } as const;

function command(challenge: Challenge, action: Command): void {
  expect(challenge.command(action)).toMatchObject({ ok: true });
}

function advanceTo(challenge: Challenge, step: number): void {
  const count = step - challenge.state.step;
  for (let i = 0; i < count; i++) challenge.step();
  expect(challenge.state.step).toBe(step);
}

function chooseDistricts(challenge: DoublePeakChallenge): void {
  command(challenge, { type: 'setRules', peak: 'noon', rules: { select: 'prioOffice' } });
  command(challenge, { type: 'setRules', peak: 'evening', rules: { select: 'prioCampus' } });
}

function hireDispatcher(challenge: DoublePeakChallenge): void {
  command(challenge, { type: 'hireDispatcher' });
  const plans: DispatchPlan[] = [
    { rules, fallback: null }, { rules: officeRules, fallback }, { rules: officeRules, fallback: null },
    { rules: campusRules, fallback }, { rules: campusRules, fallback: null },
  ];
  plans.forEach((plan, period) => command(challenge, { type: 'setDispatchPlan', period, plan }));
}

function expandCampus(challenge: DoublePeakChallenge): void {
  chooseDistricts(challenge);
  for (const type of ['buyBay', 'buyDrone', 'upgradeGate'] as const) command(challenge, { type, station: 2 });
}

describe('午晚双高峰', () => {
  it('开班前固定机队和预算，开班后允许继续换卡，结算后冻结', () => {
    const challenge = createDoublePeakChallenge();
    const { state } = challenge;
    const start = DOUBLE_PEAK_CHALLENGE.startStep;
    const end = DOUBLE_PEAK_CHALLENGE.endStep;
    expect(state.step).toBe(start);
    expect(state.campaign?.stations.map(({ roof }) => roof)).toEqual([0, 6, 11]);
    expect(state.campaign?.districts).toEqual([{ open: true, star: 2 }, { open: true, star: 2 }, { open: true, star: 2 }]);
    expect(state.stations.map((station) => [station.bays, fleetOf(state, station.id)])).toEqual([[8, 8], [8, 8], [8, 8]]);
    expect(state.capacity).toBe(2);
    expect(state.returnRule).toBe('home');
    expect(challenge.view()).toMatchObject({ phase: 'setup', budget: 1400, remainingBudget: 1400, spent: 0, earned: 0, passed: null, stretch: null });
    challenge.step();
    expect(state.step).toBe(start);

    const addBay = { type: 'buyBay', station: 2 } as const;
    expect(challenge.commandAllowed(addBay)).toBe(true);
    expect(quoteCommand(state, addBay)).toMatchObject({ ok: true, price: 725 });
    command(challenge, addBay);
    expect(challenge.view().remainingBudget).toBe(675);

    challenge.start();
    expect(challenge.phase()).toBe('running');
    expect(challenge.commandAllowed(addBay)).toBe(false);
    const before = hashState(state);
    expect(challenge.command(addBay)).toMatchObject({ ok: false });
    expect(challenge.command({ type: 'prioritizeOrder', order: 5 })).toMatchObject({ ok: false });
    expect(hashState(state)).toBe(before);

    const noonEnd = summaryStep(start / DAY_STEPS, 'noon');
    advanceTo(challenge, noonEnd);
    expect(challenge.view().goals.map(({ result }) => result)).toEqual([null, null]);
    challenge.step();
    expect(challenge.view().goals[0]?.result).toMatchObject({ n: 72, required: 51 });
    expect(challenge.view().goals[1]?.result).toBeNull();
    expect(challenge.view()).toMatchObject({ phase: 'running', remainingBudget: 675, oldStreet: null, passed: null });
    expect(challenge.view().earned).toBeGreaterThan(0);
    command(challenge, { type: 'setRules', peak: 'evening', rules: { select: 'prioCampus' } });

    advanceTo(challenge, end);
    expect(challenge.phase()).toBe('complete');
    expect(state.campaign?.days).toEqual([]);
    expect(state.campaign?.peaks).toEqual([]);
    expect(state.campaign?.business.lines).toEqual([]);
    expect(state.campaign?.business.expansion).toBeUndefined();
    const finished = challenge.view();
    const finishedHash = hashState(state);
    challenge.start();
    challenge.step();
    expect(challenge.command({ type: 'setRules', rules: { select: 'fifo' } })).toMatchObject({ ok: false });
    expect(challenge.view()).toEqual(finished);
    expect(hashState(state)).toBe(finishedHash);
  });

  it.each([
    { label: '默认策略', prepare: () => undefined, score: [48, 77, 25], cost: 0, passed: false },
    { label: '免费分开换卡', prepare: chooseDistricts, score: [55, 87, 22], cost: 0, passed: true },
    { label: '招聘调度员并安排预案', prepare: hireDispatcher, score: [52, 93, 22], cost: 1400, passed: true },
    { label: '补大学城机队并升起降口', prepare: expandCampus, score: [53, 92, 26], cost: 1327, passed: true },
  ])('$label 使用种子 524 的固定订单并复现校准结果', ({ prepare, score, cost, passed }) => {
    const challenge = createDoublePeakChallenge();
    prepare(challenge);
    challenge.start();
    advanceTo(challenge, DOUBLE_PEAK_CHALLENGE.endStep);
    const { goals, oldStreet, ...view } = challenge.view();
    expect(goals.map(({ result }) => [result?.onTime, result?.n, result?.cancelled])).toEqual([[score[0], 72, 0], [score[1], 113, 0]]);
    expect(oldStreet).toMatchObject({ onTime: score[2], n: 33, cancelled: 0 });
    expect(view).toMatchObject({ phase: 'complete', spent: cost, remainingBudget: 1400 - cost, passed, stretch: passed });
    for (const row of [...goals.map(({ result }) => result!), oldStreet!]) {
      expect(row.n).toBe(row.onTime + row.late + row.cancelled + row.pending);
    }
    const { orders } = challenge.state;
    expect(orders).toHaveLength(354);
    const traffic = orders.map((order) => [order.tOrder, order.merchant, order.building, order.prepDone, order.portion]);
    expect(createHash('sha256').update(JSON.stringify(traffic)).digest('hex')).toBe(
      '662e159c8ae516b7a18c6664237c474c9f8ca8e94a8301ea3175e825aca3fa3b',
    );
  });

  it('明确包含等于目标线并按整单数计算差距', () => {
    const score = (onTime: number, n = 10) => ({ n, onTime, late: n - onTime, pending: 0, cancelled: 0 });
    expect(gradeDoublePeakTarget(score(7), 70)).toMatchObject({ required: 7, shortfall: 0, passed: true });
    expect(gradeDoublePeakTarget(score(6), 60)).toMatchObject({ required: 6, shortfall: 0, passed: true });
    expect(gradeDoublePeakTarget(score(6, 9), 70)).toMatchObject({ required: 7, shortfall: 1, passed: false });
  });

  it('只换午峰卡可通关，晚峰准时率仍可继续提高', () => {
    const challenge = createDoublePeakChallenge();
    command(challenge, { type: 'setRules', peak: 'noon', rules: { select: 'prioOffice' } });
    challenge.start();
    advanceTo(challenge, DOUBLE_PEAK_CHALLENGE.endStep);
    const view = challenge.view();
    expect(view).toMatchObject({ passed: true, stretch: false });
    expect(view.goals[1]?.result).toMatchObject({ onTime: 78, n: 113, pending: 2, late: 33, cancelled: 0 });
  });
});

function trafficFingerprint(challenge: Challenge): string {
  const traffic = challenge.state.orders.map((order) => ({
    tick: order.tOrder, building: order.building, merchant: order.merchant,
    prepSteps: order.prepDone - order.tOrder, portion: order.portion,
  }));
  return createHash('sha256').update(JSON.stringify(traffic)).digest('hex');
}

describe('渡口下午场', () => {
  it.each([
    { label: '不增购', roof: null, cost: 0, scores: [[10, 11, 0], [22, 4, 2]], passed: false },
    { label: '近屋顶和老街各补运力', roof: 3, cost: 1429, scores: [[15, 6, 0], [20, 6, 2]], passed: true },
    { label: '远屋顶配三架', roof: 5, cost: 1410, scores: [[12, 9, 0], [24, 3, 1]], passed: true },
  ])('$label 保留两扇计分窗口和原始结果', ({ roof, cost, scores, passed }) => {
    const challenge = createChallenge('water-market');
    const { definition, state } = challenge;
    expect(state.config.city).toBe('waterTown');
    expect(state.campaign?.stations.map(({ roof }) => roof)).toEqual([0, 4, 6]);
    expect(state.stations.map((station) => [station.bays, fleetOf(state, station.id)])).toEqual([[5, 4], [4, 4], [6, 6]]);
    expect(challenge.commandAllowed({ type: 'buildLandingPad', roof: 1 })).toBe(false);
    expect(challenge.commandAllowed({ type: 'setRules', rules: { select: 'fifo' } })).toBe(false);
    if (roof !== null) {
      expect(challenge.command({ type: 'buildLandingPad', roof })).toEqual({ ok: true, id: 3 });
      expect(challenge.commandAllowed({ type: 'buildLandingPad', roof: roof === 3 ? 5 : 3 })).toBe(false);
      command(challenge, { type: 'buyDrone', station: 3 });
      command(challenge, { type: 'buyDrone', station: 3 });
      if (roof === 3) command(challenge, { type: 'buyDrone', station: 0 });
      else {
        command(challenge, { type: 'buyBay', station: 3 });
        command(challenge, { type: 'buyDrone', station: 3 });
      }
    }
    expect(challenge.view().remainingBudget).toBe(1430 - cost);
    challenge.start();
    expect(state.step).toBe(1500);
    expect(state.orders.some((order) => order.tOrder < definition.previewStep)).toBe(true);
    expect(challenge.commandAllowed({ type: 'buyDrone', station: 0 })).toBe(false);
    advanceTo(challenge, 2850);
    expect(challenge.view().goals.map(({ result }) => result)).toEqual([null, null]);
    advanceTo(challenge, definition.endStep);
    const view = challenge.view();
    expect(view).toMatchObject({ phase: 'complete', passed, stretch: null, remainingBudget: 1430 - cost });
    expect(view.goals.map(({ result }) => [result?.n, result?.required, result?.pending])).toEqual([[21, 12, 0], [28, 20, 0]]);
    expect(view.goals.map(({ result }) => [result?.onTime, result?.late, result?.cancelled])).toEqual(scores);
    expect(trafficFingerprint(challenge)).toBe('e363a08e73f80eddf19199bbcff1ddac74ef3db3b242cd323854975fd777bd72');
  });
});

describe('雨中晚班', () => {
  it.each([
    { label: '默认安排', upgrade: null, automatic: false, cost: 0, trigger: null, scores: [[71, 34, 0], [21, 21, 0]], passed: false },
    { label: '短程优先预案', upgrade: null, automatic: true, cost: 0, trigger: 2670, scores: [[73, 32, 0], [28, 14, 0]], passed: true },
    { label: '起降口和预案', upgrade: { type: 'upgradeGate', station: 2 } as const, automatic: true, cost: 240, trigger: 2670,
      scores: [[67, 38, 0], [32, 9, 1]], passed: true },
    { label: '就近降落和预案', upgrade: { type: 'buyNearestLanding' } as const, automatic: true, cost: 300, trigger: 2770,
      scores: [[65, 39, 1], [26, 14, 2]], passed: true },
  ])('$label 保持真实雨况、预案与结算分母', ({ upgrade, automatic, cost, trigger, scores, passed }) => {
    const challenge = createChallenge('rain-shift');
    const { state } = challenge;
    expect(CHALLENGES.map(({ id }) => id)).toEqual(['double-peak', 'water-market', 'rain-shift', 'meal-rush', 'plaza-relay']);
    expect(state.campaign?.dispatcher?.periods[3]?.rules.select).toBe('prioCampus');
    expect(challenge.commandAllowed({ type: 'hireDispatcher' })).toBe(false);
    expect(challenge.commandAllowed({ type: 'buyDrone', station: 0 })).toBe(false);
    if (upgrade !== null) command(challenge, upgrade);
    if (automatic) {
      command(challenge, { type: 'setDispatchPlan', period: 3, plan: { rules: campusRules, fallback } });
    }
    challenge.start();
    expect(state.step).toBe(1900);
    expect(activeBusinessEvent(state)).toBeNull();
    advanceTo(challenge, 2150);
    expect(activeBusinessEvent(state)?.kind).toBe('rain');
    if (trigger !== null) {
      advanceTo(challenge, trigger);
      expect(challenge.view().triggeredAt).toBeNull();
      challenge.step();
      expect(challenge.view().triggeredAt).toBe(trigger);
    }
    advanceTo(challenge, 3101);
    expect(activeBusinessEvent(state)).toBeNull();
    expect(state.campaign?.dispatcher?.triggeredAt).toBeNull();
    expect(challenge.view().triggeredAt).toBe(trigger);
    expect(challenge.view().goals.every(({ result }) => result === null)).toBe(true);
    advanceTo(challenge, challenge.definition.endStep);
    const view = challenge.view();
    expect(view).toMatchObject({ phase: 'complete', passed, stretch: null, triggeredAt: trigger, remainingBudget: 300 - cost });
    expect(view.goals.map(({ result }) => [result?.n, result?.required, result?.cancelled])).toEqual([[105, 53, 0], [42, 26, 0]]);
    expect(view.goals[1]?.result).toMatchObject({ shortfall: passed ? 0 : 5, passed });
    expect(view.goals.map(({ result }) => [result?.onTime, result?.late, result?.pending])).toEqual(scores);
    expect(state.campaign?.days).toEqual([]);
    expect(trafficFingerprint(challenge)).toBe('dee4ff4a1820cd45f95cfc31180f52c033b28d1597cf0b484cd9bb7bdb09d85f');
  });
});

describe('团餐交接', () => {
  it.each([
    { label: '未使用专班', batchNumber: null, contract: 19, ordinary: 69, pending: 4, passed: false },
    { label: '第一批使用专班', batchNumber: 1 as const, contract: 20, ordinary: 84, pending: 1, passed: true },
    { label: '第二批使用专班', batchNumber: 2 as const, contract: 21, ordinary: 69, pending: 3, passed: true },
  ])('$label 的两项成绩使用同一份固定订单', ({ batchNumber, contract, ordinary, pending, passed }) => {
    const challenge = createChallenge('meal-rush');
    expect(challenge.state.stations.map((station) => fleetOf(challenge.state, station.id))).toEqual([8, 8, 8]);
    expect(challenge.commandAllowed({ type: 'setRules', rules: { select: 'fifo' } })).toBe(false);
    expect(challenge.prioritizeMealBatch(1)).toBe(false);
    expect(challenge.view().mealBatches?.map(({ canPrioritize }) => canPrioritize)).toEqual([false, false]);
    challenge.start();
    expect(challenge.state.step).toBe(450);
    expect(challenge.prioritizeMealBatch(2)).toBe(false);
    expect(challenge.view().mealBatches?.map(({ canPrioritize }) => canPrioritize)).toEqual([true, false]);

    if (batchNumber === 1) {
      advanceTo(challenge, 679);
      expect(challenge.prioritizeMealBatch(1)).toBe(true);
      expect(challenge.prioritizeMealBatch(1)).toBe(false);
    }
    advanceTo(challenge, 680);
    expect(challenge.prioritizeMealBatch(1)).toBe(false);
    expect(challenge.view().mealBatches?.map(({ canPrioritize }) => canPrioritize)).toEqual([false, batchNumber !== 1]);
    if (batchNumber === 2) {
      advanceTo(challenge, 1079);
      expect(challenge.prioritizeMealBatch(2)).toBe(true);
    } else if (batchNumber === 1) {
      expect(challenge.prioritizeMealBatch(2)).toBe(false);
    }
    advanceTo(challenge, 1080);
    expect(challenge.prioritizeMealBatch(2)).toBe(false);
    expect(challenge.view().goals.map(({ result }) => result)).toEqual([null, null]);
    advanceTo(challenge, MEAL_RUSH_CHALLENGE.endStep);

    const view = challenge.view();
    expect(view).toMatchObject({ phase: 'complete', passed, stretch: null, spent: 0, remainingBudget: 0 });
    expect(view.goals[0]?.result).toMatchObject({ n: 24, onTime: contract, required: 20, shortfall: passed ? 0 : 1 });
    expect(view.goals[1]?.result).toMatchObject({ n: 108, onTime: ordinary, required: 65, pending });
    expect(view.mealBatches?.map(({ prioritized }) => prioritized)).toEqual([batchNumber === 1, batchNumber === 2]);
    expect(challenge.prioritizeMealBatch(1)).toBe(false);

    const selected = challenge.state.orders.filter((order) => order.manualAt >= 0);
    expect(selected).toHaveLength(batchNumber === null ? 0 : 12);
    if (batchNumber !== null) {
      const release = MEAL_RUSH_CHALLENGE.mealBatches[batchNumber - 1]!.step;
      expect(selected.every((order) => order.line === GROUP_MEAL_LINE && order.tOrder === release && order.manualAt === release)).toBe(true);
    }
    const traffic = challenge.state.orders.map((order) => ({
      tick: order.tOrder, building: order.building, merchant: order.merchant,
      prepSteps: order.prepDone - order.tOrder, portion: order.portion, line: order.line,
    }));
    expect(createHash('sha256').update(JSON.stringify(traffic)).digest('hex')).toBe(
      'ee96e579d4c2cce4460536bba530a830f15d0b7bbd7ec92d86227585f449399d',
    );
  });
});
