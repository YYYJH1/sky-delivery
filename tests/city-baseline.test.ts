// 原城和水乡的经营模式没有路网，也没有定时限飞：加了经营模式的车库、车和每天定时的限飞之后，逐步的状态哈希与加之前完全相同。
// 每一步的状态哈希（和每 25 步一次的派单预览）折成的校验链，要和提交 6552d25 上生成的基线一致。
// 基线在 tests/fixtures/city-baseline.json，运行的定义在 tests/city-baseline-runs.ts。
import './baseline-content-14.ts';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { CityChain } from './city-baseline-runs.ts';
import { CITY_RUNS } from './city-baseline-runs.ts';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, 'fixtures', 'city-baseline.json'), 'utf8')) as {
  commit: string;
  runs: Record<string, CityChain>;
};

describe('原城和水乡的经营模式与加配送车和定时限飞之前逐步一致', () => {
  it('基线覆盖原城和水乡各两局，每局三个多游戏日', () => {
    const names = CITY_RUNS.map((run) => run.name);
    expect(names.filter((name) => name.startsWith('original'))).toHaveLength(2);
    expect(names.filter((name) => name.startsWith('water'))).toHaveLength(2);
    expect(Object.keys(fixture.runs).sort()).toEqual([...names].sort());
    expect(fixture.commit).toBe('6552d25');
    for (const entry of Object.values(fixture.runs)) expect(entry.hashes).toBeGreaterThan(10000);
  });

  it.each(CITY_RUNS.map((run) => [run.name, run] as const))('%s：每一步的状态哈希都与基线相同', (name, run) => {
    const expected = fixture.runs[name] as CityChain;
    const actual = run.run();
    expect(actual.hashes).toBe(expected.hashes);
    // 先比检查点：对不上时，第一个不同的检查点指出从哪一段开始变的
    expect(actual.marks).toEqual(expected.marks);
    expect(actual.chain).toBe(expected.chain);
  });
});
