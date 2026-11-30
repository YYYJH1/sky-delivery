import { describe, expect, it } from 'vitest';
import { PLAZA_RELAY_CHALLENGE, createChallenge } from '../src/app/index.ts';
import type { Challenge } from '../src/app/index.ts';
import { EVENING_WINDOW, PROMISE_STEPS, activeBusinessEvent, fleetOf, planFlightLeg } from '../src/core/index.ts';

function advanceTo(challenge: Challenge, step: number): void {
  const count = step - challenge.state.step;
  for (let i = 0; i < count; i++) challenge.step();
  expect(challenge.state.step).toBe(step);
}

const definition = PLAZA_RELAY_CHALLENGE;
const { x0, y0, x1, y1, start, end } = definition.airspace;
const { endStep, goals } = definition;

describe('广场接驳', () => {
  it('从原城预置班次开场，限飞时段只在此挑战出现', () => {
    const challenge = createChallenge('plaza-relay');
    const state = challenge.state;
    expect(challenge.definition.city).toBe('original');
    expect(state.config.flightRestriction).toEqual(definition.airspace);
    expect(state.campaign?.ruleSets).toBeNull();
    expect(state.campaign?.stations.map(({ roof }) => roof)).toEqual([0, 9, 11]);
    expect(state.stations.map(({ id, bays }) => [bays, fleetOf(state, id)])).toEqual([[4, 4], [6, 5], [4, 4]]);
    expect(challenge.view()).toMatchObject({ phase: 'setup', remainingBudget: 300, airspace: { area: { x0, y0, x1, y1 }, start, end, phase: 'upcoming' } });
    expect(activeBusinessEvent(state)).toBeNull();
    expect(createChallenge('meal-rush').view().airspace).toBeNull();

    challenge.start();
    expect(state.step).toBe(definition.previewStep);
    expect(challenge.commandAllowed({ type: 'buyDrone', station: 1 })).toBe(false);
    expect(challenge.commandAllowed({ type: 'setRules', rules: { select: 'roundtrip' } })).toBe(true);
    expect(challenge.commandAllowed({ type: 'setRules', peak: 'evening', rules: { select: 'roundtrip' } })).toBe(false);
    advanceTo(challenge, start - 1);
    expect(challenge.view().airspace?.phase).toBe('upcoming');
    advanceTo(challenge, start);
    expect(challenge.view().airspace?.phase).toBe('active');
    advanceTo(challenge, end - 1);
    expect(challenge.view().airspace?.phase).toBe('active');
    advanceTo(challenge, end);
    expect(challenge.view().airspace?.phase).toBe('cleared');
    expect(challenge.view().goals.map(({ result }) => result)).toEqual([null, null]);

    expect(challenge.command({ type: 'setRules', rules: { select: 'roundtrip' } }).ok).toBe(true);
    advanceTo(challenge, EVENING_WINDOW.start + 1);
    expect(state.rules.select).toBe('roundtrip');
    expect(state.campaign?.ruleSets).toBeNull();

    advanceTo(challenge, goals[0].scoreStep);
    expect(challenge.view().goals.map(({ result }) => result?.n ?? null)).toEqual([24, null]);
    advanceTo(challenge, endStep);
    const view = challenge.view();
    expect(view.phase).toBe('complete');
    expect(view.goals.map(({ result }) => [result?.n, result?.required])).toEqual([[24, 20], [12, 10]]);
    expect(goals[1].cutoff).toBeGreaterThan(goals[1].orderSpan.end - 1 + PROMISE_STEPS);
    expect(challenge.commandAllowed({ type: 'setRules', rules: { select: 'fifo' } })).toBe(false);
  });

  it('一条写字楼订单的直飞经过广场，本地短单可按原路飞', () => {
    const { state } = createChallenge('plaza-relay');
    const m = state.world.merchants[16]!;
    const b = state.world.buildings[21]!;
    const localMerchant = state.world.merchants[17]!;
    const localBuilding = state.world.buildings[26]!;
    const openFlight = planFlightLeg(state, m, b, end);
    const restrictedFlight = planFlightLeg(state, m, b, start);
    expect(openFlight?.kind).toBe('direct');
    expect(restrictedFlight?.kind).toBe('detour');
    expect(restrictedFlight!.distance).toBeGreaterThan(openFlight!.distance);
    expect(restrictedFlight?.points.at(-1)).toMatchObject({ x: b.x, y: b.y });
    expect(planFlightLeg(state, localMerchant, localBuilding, start)?.kind).toBe('direct');
  });

  it('投入一架写字楼无人机后通关，限飞期间的实际位置在区外', () => {
    const baseline = createChallenge('plaza-relay');
    baseline.start();
    advanceTo(baseline, endStep);
    expect(baseline.view().passed).toBe(false);
    expect(baseline.view().goals.map(({ missedCluster }) => missedCluster)).toEqual([
      null, { district: 1, orderSpan: { start: end, end: 2100 }, missed: 4 },
    ]);

    const challenge = createChallenge('plaza-relay');
    expect(challenge.command({ type: 'buyDrone', station: 1 }).ok).toBe(true);
    expect(challenge.view().remainingBudget).toBeGreaterThanOrEqual(0);
    expect(challenge.state.campaign?.ruleSets).toBeNull();
    expect(challenge.command({ type: 'upgradeGate', station: 1 }).ok).toBe(false);
    challenge.start();
    advanceTo(challenge, start);
    const violations = [];
    for (let tick = start; tick < end; tick++) {
      challenge.step();
      for (const { id, x, y } of challenge.state.drones) {
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) violations.push({ tick, id, x, y });
      }
    }
    expect(violations).toEqual([]);
    advanceTo(challenge, endStep);
    expect(challenge.view().passed).toBe(true);
    expect(challenge.view().goals[1]?.result?.onTime).toBeGreaterThan(baseline.view().goals[1]!.result!.onTime);
  });

  it('只在解禁时改短程优先也能消化写字楼尾单', () => {
    const challenge = createChallenge('plaza-relay');
    challenge.start();
    advanceTo(challenge, end);
    expect(challenge.command({ type: 'setRules', rules: { select: 'roundtrip' } })).toMatchObject({ ok: true });
    advanceTo(challenge, endStep);
    expect(challenge.view()).toMatchObject({ passed: true, spent: 0 });
    expect(challenge.view().goals.map(({ result }) => result?.onTime)).toEqual([24, 12]);
  });
});
