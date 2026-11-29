import { LANDING_PADS_V1 } from '../core/index.ts';
import type { Command, SimState } from '../core/index.ts';
import { forecastBatch } from './forecast.ts';

export type RoofQuality = 'better' | 'middle' | 'worse' | 'plain';

export interface RoofForecastRow {
  readonly roof: number;
  readonly differences: readonly number[];
}

export interface RoofForecastResult {
  readonly roof: number;
  readonly quality: RoofQuality;
}

/** 同一批局面共用基线，每块候选屋顶以配置两架无人机的结果比较。 */
export function roofForecast(state: SimState, roofs: readonly number[], salt = 0): RoofForecastRow[] {
  const options: Command[] = roofs.map((roof) => ({ type: 'buildLandingPad', roof }));
  return forecastBatch(state, options, { sequences: LANDING_PADS_V1.forecastSequences, salt })
    .flatMap((result, i) => result.ok ? [{ roof: roofs[i] as number, differences: result.onTimeDiffs }] : []);
}

function tierAt(value: number, all: readonly number[]): Exclude<RoofQuality, 'plain'> {
  const rank = all.filter((other) => other < value).length + (all.filter((other) => other === value).length - 1) / 2;
  const tails = Math.floor(all.length / 3);
  if (rank < tails) return 'worse';
  if (rank >= all.length - tails) return 'better';
  return 'middle';
}

/**
 * 三档按平均准时单增量分组。只标较差时，需至少六套序列都把该屋顶放在后档。
 * 同分按中间位置归档，结果不受候选输入顺序影响。
 */
export function classifyRoofs(rows: readonly RoofForecastRow[], mode: 'terciles' | 'worseOnly'): RoofForecastResult[] {
  if (mode === 'terciles') {
    const means = rows.map((row) => row.differences.reduce((sum, d) => sum + d, 0) / row.differences.length);
    return rows.map((row, i) => ({ roof: row.roof, quality: tierAt(means[i] as number, means) }));
  }
  const sequences = rows[0]?.differences.length ?? 0;
  const columns = Array.from({ length: sequences }, (_, i) => rows.map((row) => row.differences[i] as number));
  return rows.map((row) => {
    const low = row.differences.filter((value, i) => tierAt(value, columns[i] as number[]) === 'worse').length;
    return { roof: row.roof, quality: low >= 6 ? 'worse' : 'plain' };
  });
}
