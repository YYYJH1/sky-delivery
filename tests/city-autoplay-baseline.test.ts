// 内容 15。原城大学城开业首周错峰。还原地图摘要和内容版本后，水乡和原城开区前的 45 个检查点与旧值相同。
// 原城种子 45 只开通，67290 步开区前的六次记录不变。开区后先建起降点，再给新站配机，更新后五次记录。
// 原城和水乡的逐步结果不受山城和山城用的机制（续航系数、货运无人机、配送车、每天的限飞）影响：自动玩家玩若干局，
// 每三个游戏日记一次状态哈希，与固定下来的期望值逐位相同。期望值包含结局之前的事件（第二个片区开通后第 3 天起每 3 天一次）：
// 第一个检查点（第 3 天开始）早于第一次事件的预报，与没有事件时的哈希相同，之后的检查点含事件。
// 每一项的键是城市、订单种子、游戏日数，带 expanded 的用扩展玩法（机务员、起降点、业务、采购员、阶段奖励、日结二选一）。
// 有两局玩到了结局，原城那一局在结局之后追加了南岸街市和东站街区。
// 带 expanded 的两项是在日结二选一从第 3 次日结起出卡时算出的，所以跑它们时把内容表里的起始日临时放回 2，跑完回复。起始日本身由日结二选一的测试管。
// 内容 16 只给原城新开的经营档加了开局前几天的规则，这里的局都不带它。内容版本号和原版地图版本号固定在 15，
// 模拟结果有任何变化仍然会体现在哈希里。便签记录也进哈希。gateBusy 和 firstRedOrder 两条便签多了出现条件，
// 期望值按现在的条件算，去掉便签记录后逐步状态与改条件之前相同。
// 货箱的「每趟几单」改成从订单里数以后，买过货箱的几局在跟踪还没删的检查点上换了期望值。把跟踪里货箱的数抹成 0 再算，改前改后逐步相同。
import { describe, expect, it, vi } from 'vitest';
import { DAILY_REWARD_V1 } from '../src/content/daily_reward_v1.ts';
import { DAY_STEPS, hashState } from '../src/core/index.ts';
import { playGame } from '../tools/autoplay-lib.ts';

vi.mock('../src/content/version.ts', () => ({ CONTENT_VERSION: 15 }));
vi.mock(import('../src/content/map_v1.ts'), async (importOriginal) => {
  const maps = await importOriginal();
  return { ...maps, MAP_V1: { ...maps.MAP_V1, version: 15 }, ORIGINAL_MAP: { ...maps.ORIGINAL_MAP, version: 15 } };
});

const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  'original:42:12': ['a9a9c8f9233098a5', '2344e7a7a23bc506', '290da8da469f0ae1', '5b8b7210256b3ee1', 'a91fef3e8123ddfa'],
  'original:43:12': ['407fb5de703ab370', 'c0a1eaf7e3f1b4f0', 'abf981a1bf991749', 'd4f623e4c0753db7', '989218c0e8fe6b12'],
  'waterTown:42:12': ['b147c247f73741c0', '2981d880abb04801', '26fffef5957ead0b', '11e4f18748ba6d51', '8158c57686ac6cf5'],
  'waterTown:43:12': ['76d8a76f19df6074', 'b6722548ce79b937', 'a4b15559ef284e5b', 'c00666075ce6621c', '857f4362104adb26'],
  'original:44:45': [
    'c0f0073a1e52b5e5', 'c05c802f341a5356', '8d39324e53450332', '02f7f80e8c9562d7', 'b0441ed3be2195e6', '428b501565457053',
    '59e375eda4893c0c', 'a524da3b21e12c14', 'f2c9fd499d8e2ef0', 'b901d98e78ae69ae', 'f5818b9d4153d226', '227c4053e163af20',
    'ff532726ed400cac', 'fcf2f2d3e4a50fed', '1ba79f8ba142115f', 'ac4256a900d42e23',
  ],
  'original:45:30:expanded': [
    'a3c465a699842e80', '6eb40306aa679d08', '9d2fef6737b62834', '2407ed24507ac269', '80d2c2ba65f4b3e3', '7e4d29d5d9a18bfe',
    '1be8190589685da6', 'efba96be8b0ac456', '5dcd70bc1d12fe2e', '34f4993d55db20b8', 'ec2e83dd5de633ba',
  ],
  'waterTown:44:40:expanded': [
    '35c85de27bf5201c', '6e96e7e57e95b907', '41d5f6b3aea918a7', '9cb9befc32b868af', '273b2ef5cbe0a427', 'c307273bb67cf59a',
    'f6bb78de9ff1345f', 'cd116f5a5a6dc86a', 'd731688e81bed616', '6274b366e3595124', '44b25792fba549ec', '8ae14986e520051a',
    '0ba78a89daeb31b6', 'bc8b0481eb530c86',
  ],
};

/** 期望值算出时日结二选一的起始日。 */
const BASELINE_FIRST_DAY = 2;

function hashesOf(key: string): string[] {
  const [city, seed, days, expanded] = key.split(':') as ['original' | 'waterTown', string, string, string | undefined];
  const hashes: string[] = [];
  const table = DAILY_REWARD_V1 as { firstDay: number };
  const firstDay = table.firstDay;
  if (expanded === 'expanded') table.firstDay = BASELINE_FIRST_DAY;
  try {
    const result = playGame('balanced', Number(seed), {
      city, days: Number(days), newCareer: true,
      ...(expanded === 'expanded' ? { expanded: true, maintenance: 'early' as const, dailyRewards: true } : {}),
      onStep: (state) => {
        if (state.step > 0 && state.step % (DAY_STEPS * 3) === 0) hashes.push(hashState(state));
      },
    });
    hashes.push(result.record.hash);
  } finally {
    table.firstDay = firstDay;
  }
  return hashes;
}

describe('原城和水乡的逐步结果与固定的期望值相同', () => {
  for (const [key, expected] of Object.entries(EXPECTED)) {
    it(`${key}：每三个游戏日的状态哈希和局末的哈希逐位相同`, () => {
      expect(hashesOf(key)).toEqual(expected);
    });
  }

  it('同一局重复玩，山城的结果也逐位相同', () => {
    const a = playGame('balanced', 42, { city: 'mountain', days: 6, newCareer: true });
    const b = playGame('balanced', 42, { city: 'mountain', days: 6, newCareer: true });
    expect(a.record.hash).toBe(b.record.hash);
    expect(a.record.hash).not.toBe(playGame('balanced', 42, { city: 'waterTown', days: 6, newCareer: true }).record.hash);
  });
});
