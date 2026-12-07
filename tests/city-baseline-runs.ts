// 原城和水乡的经营模式（没有路网，没有定时限飞）的逐步哈希基线：定义哪些运行、怎样把每一步的状态哈希折成一个校验链。
// 校验链在加地面车和定时限飞之前的提交（6552d25）上生成，存在 tests/fixtures/city-baseline.json。
// 生成和比对用同一份运行定义，所以这个文件里只能用 6552d25 就有的接口。
import { createState, hashState, previewDispatch, step } from '../src/core/index.ts';
import type { CityId, SimState } from '../src/core/index.ts';
import { Hasher } from '../src/core/hash.ts';
import { applyDebug, parseGameParams } from '../src/ui/debug-params.ts';
import { campaignScript } from './save-helpers.ts';

/** 每隔多少个状态哈希记一个检查点：校验链对不上时，用它看是从哪一段开始不同的。 */
export const MARK_EVERY = 250;

export interface CityChain {
  /** 一共折进了多少个状态哈希。 */
  hashes: number;
  /** 全部状态哈希（和每 25 步一次的派单预览）依次折成的校验链。 */
  chain: string;
  /** 每 MARK_EVERY 个状态哈希处的校验链，键是个数。 */
  marks: Record<string, string>;
}

/** 老街和写字楼区（水乡是老街和渡口集市）都开通，各项开放全部打开，有一笔钱，已经快进过开局的五张订单。 */
function richCity(city: CityId | undefined, seed: number, money: number): SimState {
  const state = createState({ mode: 'campaign', seed, ...(city === undefined ? {} : { city }) });
  applyDebug(state, parseGameParams(`?seed=${seed}&ff=100&open=1&stars=3,2&unlock=all&money=${money}`));
  return state;
}

/** 经营模式里带脚本的一局：命令穿插在运行里，每一步的状态哈希折进校验链，每 25 步折进一次派单预览。 */
function campaignRun(city: CityId | undefined, seed: number, money: number, steps: number): CityChain {
  const state = richCity(city, seed, money);
  const hasher = new Hasher();
  const marks: Record<string, string> = {};
  let count = 0;
  const add = (text: string): void => {
    hasher.str(text);
    count += 1;
    if (count % MARK_EVERY === 0) marks[String(count)] = hasher.digest();
  };
  add(hashState(state));
  for (let i = 0; i < steps; i++) {
    campaignScript(state);
    if (state.step % 25 === 0) {
      const { ids, dispatching } = previewDispatch(state);
      add(`p${dispatching}:${ids.join(',')}`);
    }
    step(state);
    add(hashState(state));
  }
  return { hashes: count, chain: hasher.digest(), marks };
}

export interface CityRun {
  name: string;
  run(): CityChain;
}

/** 原城两局、水乡两局，每局三个多游戏日，种子和资金不同。 */
export const CITY_RUNS: readonly CityRun[] = [
  { name: 'original-seed9', run: () => campaignRun(undefined, 9, 6000, 12000) },
  { name: 'original-seed31', run: () => campaignRun('original', 31, 12000, 11000) },
  { name: 'water-seed5', run: () => campaignRun('waterTown', 5, 6000, 12000) },
  { name: 'water-seed23', run: () => campaignRun('waterTown', 23, 9000, 11000) },
];
