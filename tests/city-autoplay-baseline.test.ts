// 原城和水乡的逐步结果不受山城和山城用的机制（续航系数、货运机、地面车、每天的限飞）影响：自动玩家玩若干局，
// 每三个游戏日记一次状态哈希，与固定下来的期望值逐位相同。期望值是没有山城时算出的。
// 每一项的键是城市、订单种子、游戏日数，带 expanded 的用扩展玩法（机务员、起降点、业务、采购员、阶段奖励、日结二选一）。
// 有两局玩到了结局，原城那一局在结局之后追加了南岸街市和东站街区。
// 带 expanded 的两项是在日结二选一从第 3 次日结起出卡时算出的，所以跑它们时把内容表里的起始日临时放回 2，跑完回复。起始日本身由日结二选一的测试管。
import { describe, expect, it } from 'vitest';
import { DAILY_REWARD_V1 } from '../src/content/daily_reward_v1.ts';
import { DAY_STEPS, hashState } from '../src/core/index.ts';
import { playGame } from '../tools/autoplay-lib.ts';

const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  'original:42:12': ['9ff0adb8e362d0e7', 'b787b903378ea2a9', 'daeaa914f7de7676', 'e3d6000d1a2ca5e9', '937d00654a6be207'],
  'original:43:12': ['cf0332eb330d7bf5', '3bcca867a5fb3894', '3be554c8d9956e3c', '829981176a308488', 'b4f60eff4034638a'],
  'waterTown:42:12': ['09e9489f3ce6d366', 'c88f1aa92f402b96', 'a75eb5e366ac957c', '5760451a1e20ee89', 'c040e0a26f05f813'],
  'waterTown:43:12': ['ff82eb69f348c606', 'b62df8d06d44b30f', '677c838efd77cbfc', '480bae107f65aa88', 'e9b69b7136fdb4c3'],
  'original:44:45': [
    '020bfbfd13c5c9f0', '4ad780d0091f63d7', 'dc1f83bddb1f60f3', '76156c659109d158', 'bfcb4ac3a701218c', 'b8f03c2317eee3db',
    '5cbccf8867d155da', '3b68a95eff7177cd', '1a94158778902731', '0c77857c71e2ebad', '71bec04a57b4cd30', 'c17bfdeb0fd03f3c',
    '9127804260004a0d', 'fc01e90bb0d4585c', '436785372e4af932', '70faa33e1e288ffa',
  ],
  'original:45:30:expanded': [
    '21131d71658612cd', '378638f9421faddb', '45f49155e2db3788', 'a683f760a8bb4b05', '95747476944eed19', '10c0bf901bd5fd2f',
    '77b183fad51743cd', 'a3ee1e1d598b231c', '1b435b1f08bcd781', '5d1bb297fe569715', '6e154cb4dc557129',
  ],
  'waterTown:44:40:expanded': [
    '901495f783062147', '8e7b13b11e73c399', 'b5863c2b477cb17f', '6c18480c050f5417', 'bbf8ee2d3aaa691f', 'ad59918214f01c12',
    '7f5ba12c7eba7a9d', 'f41ed4f2783b3936', 'df08b15cf0910dff', 'ca114674756cfc22', '8036618535d952db', 'b71e6c0b284489b7',
    '5d92833a70ea5922', '138519656b85ec2a',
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
