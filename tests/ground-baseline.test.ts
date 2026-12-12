// 没有配送车时，核心的行为与加配送车之前逐步完全相同：
// 沙盒（含限飞和轻量派单）、经营模式、五关调度挑战、老街首班、东站两班车，
// 每一步的状态哈希（和每 25 步一次的派单预览）折成的校验链，要和加车之前的提交 8fa5087 上生成的基线一致。
// 基线在 tests/fixtures/ground-baseline.json，运行的定义在 tests/ground-baseline-runs.ts。
import './baseline-content-14.ts';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHALLENGES } from '../src/app/challenge.ts';
import { attachGround, createRoadNetwork } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { BASELINE_RUNS } from './ground-baseline-runs.ts';
import type { ChainEntry } from './ground-baseline-runs.ts';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, 'fixtures', 'ground-baseline.json'), 'utf8')) as {
  commit: string;
  runs: Record<string, ChainEntry>;
};

describe('没有配送车时与加车之前逐步一致', () => {
  it('基线覆盖沙盒、经营模式和全部七个短关', () => {
    const names = BASELINE_RUNS.map((run) => run.name);
    for (const challenge of CHALLENGES) expect(names).toContain(challenge.id);
    for (const name of ['sandbox', 'sandbox-light', 'sandbox-restricted', 'campaign-rich', 'first-shift', 'east-trains']) {
      expect(names).toContain(name);
    }
    expect(Object.keys(fixture.runs).sort()).toEqual([...names].sort());
    expect(fixture.commit).toBe('8fa5087');
  });

  it.each(BASELINE_RUNS.map((run) => [run.name, run] as const))('%s：每一步的状态哈希都与基线相同', (name, run) => {
    const expected = fixture.runs[name] as ChainEntry;
    const actual = run.run();
    expect(actual.hashes).toBe(expected.hashes);
    // 先比检查点：对不上时，第一个不同的检查点指出从哪一段开始变的
    expect(actual.marks).toEqual(expected.marks);
    expect(actual.chain).toBe(expected.chain);
  });
});

/** 状态里有地面配送，但是没有车：路网只有一个节点，没有车库。 */
function attachEmptyGround(state: SimState): void {
  attachGround(state, { network: createRoadNetwork({ nodes: [{ x: 0, y: 0 }], edges: [] }), stations: [], vehicles: [] });
}

/** 状态里有地面配送和一辆车，但路网上没有任何一家店或一栋楼：车永远接不到单。 */
function attachIdleVehicle(state: SimState): void {
  attachGround(state, { network: createRoadNetwork({ nodes: [{ x: 0, y: 0 }], edges: [] }), stations: [0], vehicles: [{ station: 0 }] });
}

/** 去掉 ground 字段之后的状态。 */
function withoutGround(state: SimState): SimState {
  const { ground: _ground, ...rest } = state;
  return rest;
}

describe('状态里有地面配送、但是没有车起作用时，与加车之前逐步一致', () => {
  it.each(BASELINE_RUNS.map((run) => [run.name, run] as const))('%s：ground 里没有车，每一步的状态哈希与基线相同', (name, run) => {
    const expected = fixture.runs[name] as ChainEntry;
    const actual = run.run({ prepare: attachEmptyGround });
    expect(actual.hashes).toBe(expected.hashes);
    expect(actual.marks).toEqual(expected.marks);
    expect(actual.chain).toBe(expected.chain);
  });

  it.each(BASELINE_RUNS.map((run) => [run.name, run] as const))('%s：有一辆永远接不到单的车，去掉 ground 字段之后每一步的状态哈希与基线相同', (name, run) => {
    const expected = fixture.runs[name] as ChainEntry;
    const actual = run.run({ prepare: attachIdleVehicle, view: withoutGround });
    expect(actual.hashes).toBe(expected.hashes);
    expect(actual.marks).toEqual(expected.marks);
    expect(actual.chain).toBe(expected.chain);
  });

  it('有车的 ground 字段算进哈希，所以不去掉它时与基线不同', () => {
    const sandbox = BASELINE_RUNS.find((run) => run.name === 'sandbox');
    expect(sandbox?.run({ prepare: attachIdleVehicle }).chain).not.toBe(sandbox?.run().chain);
  });
});
