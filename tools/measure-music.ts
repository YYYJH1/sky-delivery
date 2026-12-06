// 量背景音乐的合成用时：白天和夜间各合成一遍，重复几次，打印每一遍的用时，最后给出最小、中位和最大的合计，
// 再打印每段循环的 SHA-256。同一个版本的哈希在任何机器、任何一遍里都一样。
// 第一遍是冷启动：游戏里第一次合成时代码还没有被即时编译优化，用时最长，这一遍最接近玩家实际等待的时间。
// 合计超过预算（默认 1000 毫秒，对应设计要求里「普通笔记本上两段合计在 1 秒以内」）时，退出码是 1。
//
// 用法：node --disable-warning=ExperimentalWarning tools/measure-music.ts [--runs 5] [--rate 24000] [--budget 1000]
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { MUSIC_IDS, renderMusic } from '../src/audio/catalog.ts';
import { MUSIC_RATE } from '../src/audio/music.ts';

const HELP = `用法：node --disable-warning=ExperimentalWarning tools/measure-music.ts [选项]

  --runs <次数>     合成几遍，默认 5。第一遍是冷启动，之后是热的
  --rate <赫兹>     采样率，默认 ${MUSIC_RATE}（游戏里用的采样率）
  --budget <毫秒>   合计用时的预算，默认 1000。冷启动那一遍超出就退出码 1
  --help            显示本说明
`;

function sha256(samples: Float32Array): string {
  return createHash('sha256').update(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)).digest('hex');
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

function main(): number {
  let values;
  try {
    ({ values } = parseArgs({
      options: { runs: { type: 'string' }, rate: { type: 'string' }, budget: { type: 'string' }, help: { type: 'boolean' } },
      strict: true,
    }));
  } catch (error) {
    console.error(`参数有误：${(error as Error).message}\n`);
    console.error(HELP);
    return 2;
  }
  if (values.help === true) {
    console.log(HELP);
    return 0;
  }
  const runs = values.runs === undefined ? 5 : Number(values.runs);
  const rate = values.rate === undefined ? MUSIC_RATE : Number(values.rate);
  const budget = values.budget === undefined ? 1000 : Number(values.budget);
  if (!Number.isInteger(runs) || runs < 1 || runs > 100) {
    console.error(`--runs 要是 1 到 100 之间的整数，收到 ${values.runs ?? ''}`);
    return 2;
  }
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000) {
    console.error(`--rate 要是 8000 到 192000 之间的整数，收到 ${values.rate ?? ''}`);
    return 2;
  }
  if (!Number.isFinite(budget) || budget <= 0) {
    console.error(`--budget 要是正数，收到 ${values.budget ?? ''}`);
    return 2;
  }

  const totals: number[] = [];
  const hashes = new Map<string, string>();
  console.log(`采样率 ${rate} Hz，合成 ${runs} 遍，每遍白天和夜间各一段（毫秒）`);
  console.log('遍数    白天    夜间    合计');
  for (let run = 0; run < runs; run++) {
    const took: number[] = [];
    for (const id of MUSIC_IDS) {
      const start = performance.now();
      const samples = renderMusic(id, rate);
      took.push(performance.now() - start);
      if (run === 0) hashes.set(id, sha256(samples));
    }
    const total = took.reduce((a, b) => a + b, 0);
    totals.push(total);
    const label = run === 0 ? '冷启动' : `第 ${run + 1} 遍`;
    console.log(`${label.padEnd(6)}  ${took.map((t) => t.toFixed(0).padStart(6)).join('  ')}  ${total.toFixed(0).padStart(6)}`);
  }
  console.log(`\n合计：冷启动 ${(totals[0] as number).toFixed(0)}，最小 ${Math.min(...totals).toFixed(0)}，中位 ${median(totals).toFixed(0)}，最大 ${Math.max(...totals).toFixed(0)}（毫秒）`);
  for (const [id, hash] of hashes) console.log(`SHA-256 ${id.padEnd(10)} ${hash}`);
  if ((totals[0] as number) > budget) {
    console.error(`冷启动的合计 ${(totals[0] as number).toFixed(0)} 毫秒超出预算 ${budget} 毫秒`);
    return 1;
  }
  return 0;
}

process.exitCode = main();
