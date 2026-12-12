// 没有配送车时的逐步哈希基线：定义哪些运行、怎样把每一步的状态哈希折成一个校验链。
// 校验链在加配送车之前的提交（8fa5087）上生成，存在 tests/fixtures/ground-baseline.json。
// 生成和比对用同一份运行定义，所以这个文件里不能用配送车的接口。
import { CHALLENGES, createChallenge, createEastTrainsChallenge, createFirstShiftChallenge } from '../src/app/challenge.ts';
import { createState, hashState, previewDispatch, step, stepLight } from '../src/core/index.ts';
import type { ConfigOverrides, FlightRestriction, SimState } from '../src/core/index.ts';
import { Hasher } from '../src/core/hash.ts';
import { BUSY, applyScript, campaignScript, richCampaign } from './save-helpers.ts';

/** 每隔多少步记一个检查点：校验链对不上时，用它看是从哪一段开始不同的。 */
export const MARK_EVERY = 250;

export interface ChainEntry {
  /** 一共折进了多少个状态哈希。 */
  hashes: number;
  /** 全部状态哈希（和派单预览）依次折成的校验链。 */
  chain: string;
  /** 每 MARK_EVERY 个状态哈希处的校验链，键是个数。 */
  marks: Record<string, string>;
}

/** 运行时的两个可选钩子，给「状态里多了一个字段但行为不变」的对照用。缺省时什么也不改，校验链就是基线的那一条。 */
export interface RunOptions {
  /** 状态创建之后、开始运行之前，对状态做的事。 */
  prepare?(state: SimState): void;
  /** 取哈希之前，把状态换成要哈希的样子，例如去掉多出来的字段。 */
  view?(state: SimState): SimState;
}

/** 把一串状态哈希折成校验链。 */
class Chain {
  private readonly hasher = new Hasher();
  private count = 0;
  private readonly marks: Record<string, string> = {};

  private readonly view: (state: SimState) => SimState;

  constructor(view: ((state: SimState) => SimState) | undefined) {
    this.view = view ?? ((state) => state);
  }

  /** 折进一个字符串（状态哈希，或者派单预览的摘要）。 */
  add(text: string): void {
    this.hasher.str(text);
    this.count += 1;
    if (this.count % MARK_EVERY === 0) this.marks[String(this.count)] = this.hasher.digest();
  }

  /** 折进当前状态的哈希。 */
  state(state: SimState): void {
    this.add(hashState(this.view(state)));
  }

  /** 折进派单预览：谁先谁后，这一轮会派出几张。 */
  preview(state: SimState): void {
    const { ids, dispatching } = previewDispatch(state);
    this.add(`p${dispatching}:${ids.join(',')}`);
  }

  entry(): ChainEntry {
    return { hashes: this.count, chain: this.hasher.digest(), marks: this.marks };
  }
}

/** 沙盒：一座以上的站，来单略多于运力，换卡、插队，每 25 步折进一次派单预览。 */
function sandbox(steps: number, light: boolean, extra: ConfigOverrides, options: RunOptions): ChainEntry {
  const state = createState({ ...BUSY, ...extra });
  options.prepare?.(state);
  const chain = new Chain(options.view);
  chain.state(state);
  for (let i = 0; i < steps; i++) {
    applyScript(state);
    if (state.step % 25 === 0) chain.preview(state);
    if (light) stepLight(state);
    else step(state);
    chain.state(state);
  }
  return chain.entry();
}

/** 覆盖写字楼区的一块限飞区，从第 700 步到第 2400 步。 */
const RESTRICTION: FlightRestriction = { x0: 1500, y0: 100, x1: 2100, y1: 700, start: 700, end: 2400 };

/** 经营模式：开局的订单、买东西、换卡、建站、开片区，一局脚本。 */
function campaign(steps: number, options: RunOptions): ChainEntry {
  const state = richCampaign(7, 8000);
  options.prepare?.(state);
  const chain = new Chain(options.view);
  chain.state(state);
  for (let i = 0; i < steps; i++) {
    campaignScript(state);
    if (state.step % 25 === 0) chain.preview(state);
    step(state);
    chain.state(state);
  }
  return chain.entry();
}

/** 能开班、逐步推进的短关会话。 */
interface Session {
  readonly state: SimState;
  phase(): string;
  start(): void;
  step(): void;
}

/** 短关：开班之后逐步推进到结束。开班时的预热不单独折进校验链，开班后的第一个状态已经包含了它。 */
function challenge(session: Session, options: RunOptions): ChainEntry {
  options.prepare?.(session.state);
  const chain = new Chain(options.view);
  session.start();
  chain.state(session.state);
  while (session.phase() === 'running') {
    if (session.state.step % 25 === 0) chain.preview(session.state);
    session.step();
    chain.state(session.state);
  }
  return chain.entry();
}

export interface BaselineRun {
  name: string;
  run(options?: RunOptions): ChainEntry;
}

/** 七个短关里的五关调度挑战、老街首班、东站两班车，加上沙盒（含限飞、轻量派单）和经营模式。 */
export const BASELINE_RUNS: readonly BaselineRun[] = [
  { name: 'sandbox', run: (options = {}) => sandbox(4600, false, {}, options) },
  { name: 'sandbox-light', run: (options = {}) => sandbox(3000, true, {}, options) },
  { name: 'sandbox-restricted', run: (options = {}) => sandbox(3600, false, { flightRestriction: RESTRICTION }, options) },
  { name: 'campaign-rich', run: (options = {}) => campaign(7000, options) },
  // 东站两班车进了调度挑战的顺序，但基线是用它自己的创建函数生成的，下面单列，这里跳过
  ...CHALLENGES.filter(({ id }) => id !== 'east-trains')
    .map((definition): BaselineRun => ({ name: definition.id, run: (options = {}) => challenge(createChallenge(definition.id), options) })),
  { name: 'first-shift', run: (options = {}) => challenge(createFirstShiftChallenge(), options) },
  { name: 'east-trains', run: (options = {}) => challenge(createEastTrainsChallenge(), options) },
];
