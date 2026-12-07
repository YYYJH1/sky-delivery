// 生成山城地图表：src/content/mountain_v1.ts。同样的输入得到逐字节相同的文件，可以随时重做。
// 用法：node --disable-warning=ExperimentalWarning tools/content/make_mountain_v1.ts [--check] [--out 路径] [--gap 1200] [--seed 24]
//   --check  不写文件，只检查现有文件与重新生成的结果是否逐字节相同，不同时退出码为 1
//   --gap、--seed  布局的参数，缺省是做进内容表的那一张（见 mountain-layout.ts 的 MOUNTAIN_DEFAULTS）
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { MOUNTAIN_DEFAULTS, buildMountainLayout, renderMountainTable, validateMountainLayout } from './mountain-layout.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUT = resolve(HERE, '..', '..', 'src', 'content', 'mountain_v1.ts');

function main(): void {
  const { values } = parseArgs({
    options: { check: { type: 'boolean' }, out: { type: 'string' }, gap: { type: 'string' }, seed: { type: 'string' } },
    strict: true,
  });
  const layout = buildMountainLayout({
    gap: values.gap === undefined ? MOUNTAIN_DEFAULTS.gap : Number(values.gap),
    seed: values.seed === undefined ? MOUNTAIN_DEFAULTS.seed : Number(values.seed),
  });
  validateMountainLayout(layout);
  const text = renderMountainTable(layout);
  const out = values.out ?? DEFAULT_OUT;
  if (values.check) {
    const current = readFileSync(out, 'utf8');
    if (current !== text) {
      process.stderr.write(`${out} differs from the regenerated table\n`);
      process.exit(1);
    }
    process.stdout.write('mountain_v1.ts is identical to the regenerated table\n');
  } else {
    writeFileSync(out, text);
    process.stdout.write(`wrote ${out}\n`);
  }
}

main();
