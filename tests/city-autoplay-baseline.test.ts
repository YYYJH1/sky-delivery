// 内容 15。原城大学城开业首周错峰。还原地图摘要和内容版本后，水乡和原城开区前的 45 个检查点与旧值相同。
// 原城种子 45 只开通，67290 步开区前的六次记录不变。开区后先建起降点，再给新站配机，更新后五次记录。
// 原城和水乡的逐步结果不受山城和山城用的机制（续航系数、货运无人机、配送车、每天的限飞）影响：自动玩家玩若干局，
// 每三个游戏日记一次状态哈希，与固定下来的期望值逐位相同。期望值包含结局之前的事件（第二个片区开通后第 3 天起每 3 天一次）：
// 第一个检查点（第 3 天开始）早于第一次事件的预报，与没有事件时的哈希相同，之后的检查点含事件。
// 每一项的键是城市、订单种子、游戏日数，带 expanded 的用扩展玩法（机务员、起降点、业务、采购员、阶段奖励、日结二选一）。
// 有两局玩到了结局，原城那一局在结局之后追加了南岸街市和东站街区。
// 带 expanded 的两项是在日结二选一从第 3 次日结起出卡时算出的，所以跑它们时把内容表里的起始日临时放回 2，跑完回复。起始日本身由日结二选一的测试管。
import { describe, expect, it } from 'vitest';
import { DAILY_REWARD_V1 } from '../src/content/daily_reward_v1.ts';
import { DAY_STEPS, hashState } from '../src/core/index.ts';
import { playGame } from '../tools/autoplay-lib.ts';

const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  'original:42:12': ['1f69d26b137a76bd', 'da337ea9f82f1867', 'fb57005efb43dd04', 'e7dc55a367340b74', '66024cdf3cd91650'],
  'original:43:12': ['2c5bf5e026497215', '77571e4749ebc7d3', 'cbba6cf0f0af6fb3', 'b578d9e479229bd0', '2aa1b4f262c5802e'],
  'waterTown:42:12': ['b147c247f73741c0', '68b9aba11f6fd5cc', 'e8a8d3e630bb8994', '720db4a6e80c3613', 'd563b62a974d51cc'],
  'waterTown:43:12': ['fad4834fda39475a', '5c3814c0c1f225c8', '374923a73d27cba8', 'fc19c4bd6f836623', '133d6ee053f20c22'],
  'original:44:45': [
    'acd5c2c652f7ad04', '634fb328b58d5174', 'f691ecd743f6f4e0', 'ef5e97baed6e6dc8', '28d1ab71654c7e86', '7f964eab5cadb37a',
    '2612c669f94347d1', '8302c7f7afc679f1', '95bef6f2265e9e4c', '11c71bab525508b5', 'c7015b92a99a82ff', '170030729fb34d7d',
    '281df1ce1f4f0912', '8c7626d78b63eefe', '5c6e0d1b7383117d', 'b965ac3834cc38ef',
  ],
  'original:45:30:expanded': [
    '79d474efed87dde2', 'da201701c09325af', 'a1afdfe0a0195f3a', '35b843eb8b3d047e', '2c05f4c096c9d7c6', '19a25412847409fe',
    '2ab891a7ce8f4c66', '18b03f7174579745', '0ba14a9d2adeaed6', 'fedfd06ef8ac7b2d', '2002122a4ebbff23',
  ],
  'waterTown:44:40:expanded': [
    'f3071b661d47bf96', 'c2b92c715497e255', '49c9c7f9a3aa9175', 'a3a1534f355100bb', '5ff7b7ef4ddf5996', '73f5e91849909bd7',
    '41285864a8224dfa', '92d42b099ae34e14', 'ba3a911c06af77fe', '4156b3b1c765b5c1', '74d76db2b86ec650', '3a921b28d8f8b484',
    '2384a40904f31d6b', 'acad031af13a10f2',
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
