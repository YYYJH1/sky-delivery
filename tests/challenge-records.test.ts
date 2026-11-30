import { describe, expect, it } from 'vitest';
import { DOUBLE_PEAK_CHALLENGE, WATER_MARKET_CHALLENGE, createChallenge, gradeDoublePeakTarget } from '../src/app/challenge.ts';
import { MemoryStore } from '../src/save/index.ts';
import { challengeUnlocked, readChallengeRecords, saveChallengeRecord } from '../src/ui/challenge-mode.ts';

const namespace = 'challenge-records.';
const firstLegacyKey = `${namespace}challenge.double-peak.v1`;
const marketLegacyKey = `${namespace}challenge.water-market.v1`;
const marketKey = `${namespace}challenge.water-market.v${WATER_MARKET_CHALLENGE.version}`;
const firstLegacy = '{ "noon": 75, "evening": 76, "stretch": true, "onTime": 142 }';
const marketLegacy = '{ "rates": [95, 96], "stretch": false, "onTime": 47 }';

function marketResult(market: number, oldStreet: number) {
  const view = createChallenge('water-market').view();
  const onTimeByGoal = [market, oldStreet];
  const goals = view.goals.map((goal, index) => {
    const n = 10;
    const onTime = onTimeByGoal[index]!;
    return { ...goal, result: gradeDoublePeakTarget({ n, onTime, late: n - onTime, cancelled: 0, pending: 0 }, goal.target) };
  });
  return { ...view, phase: 'complete' as const, goals, passed: goals.every(({ result }) => result.passed) };
}

describe('调度挑战改版后的成绩', () => {
  it('保留先前解锁，坏的新成绩也可回读旧版成绩和首关原字段', async () => {
    expect(marketKey).not.toBe(marketLegacyKey);
    const store = new MemoryStore({ [firstLegacyKey]: firstLegacy, [marketLegacyKey]: marketLegacy, [marketKey]: '{' });
    const before = store.snapshot();

    const records = await readChallengeRecords(store, namespace);
    expect(records['double-peak']).toEqual({ rates: [75, 76], stretch: true, onTime: 142,
      ...(DOUBLE_PEAK_CHALLENGE.version > 1 ? { previousVersion: true } : {}) });
    expect(records['water-market']).toEqual({ rates: [95, 96], stretch: false, onTime: 47, previousVersion: true });
    expect(challengeUnlocked(records, 'rain-shift')).toBe(true);
    expect(challengeUnlocked(records, 'meal-rush')).toBe(false);
    expect(store.snapshot()).toEqual(before);
  });

  it('改版后的首份通关成绩独立写入，后续同版只留更好的成绩', async () => {
    const store = new MemoryStore({ [marketLegacyKey]: marketLegacy });
    await saveChallengeRecord(store, marketResult(2, 2), namespace);
    expect(await store.get(marketKey)).toBeNull();

    await saveChallengeRecord(store, marketResult(6, 8), namespace);
    expect((await readChallengeRecords(store, namespace))['water-market']).toEqual({ rates: [60, 80], stretch: false, onTime: 14 });
    await saveChallengeRecord(store, marketResult(6, 7), namespace);
    expect((await readChallengeRecords(store, namespace))['water-market']?.rates).toEqual([60, 80]);
    await saveChallengeRecord(store, marketResult(7, 8), namespace);
    expect((await readChallengeRecords(store, namespace))['water-market']?.rates).toEqual([70, 80]);
    expect(await store.get(marketLegacyKey)).toBe(marketLegacy);
  });
});
