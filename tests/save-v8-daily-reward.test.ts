// 旧格式的存档（版本 8）：读进来给经营档开通日结二选一，其余的一个不改。出卡从读档之后、日结做完的那一天到了内容表里起始日的第一次日结起，第二天午高峰起生效。
// 样本用版本 8 的代码生成：原城的经营档，自动玩家（均衡玩法，扩展系统，新开业的机型，种子 42）打到第 9 天的第 1081 步，
// 两座站，15 架无人机，已有 9 次日结和 18 场高峰小结，还没有日结二选一和站长手册。
// 样本之后继续推进 12 × 600 步，每 600 步的哈希也是用版本 8 的代码记下的。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  createChallenge, createEastTrainsChallenge, createFirstShiftChallenge, createPlazaGroundChallenge, createTwinFerriesChallenge, CHALLENGES,
} from '../src/app/challenge.ts';
import { DAILY_REWARD_V1 } from '../src/content/daily_reward_v1.ts';
import type { DailyRewardKind } from '../src/content/daily_reward_v1.ts';
import {
  DAY_STEPS, NOON_WINDOW, activeRewardKind, advance, applyCommand, createState, enableDailyRewards, hashState, rewardAmountFactor, rewardHandlingFactor,
  rewardSpeedFactor,
} from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { MIGRATIONS, MemoryStore, SAVE_VERSION, decodeSaveCode, encodeSaveText, loadGame, parseSave, serializeSave, slotKey } from '../src/save/index.ts';
import type { FormatOptions, LoadedSave } from '../src/save/index.ts';
import { boot } from '../src/ui/boot.ts';
import { playGame } from '../tools/autoplay-lib.ts';
import { campaignOf } from './campaign-helpers.ts';
import { BUSY, WALL, runState } from './save-helpers.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

function v8Text(): string {
  return gunzipSync(readFileSync(join(HERE, 'fixtures', 'save-v8-campaign.json.gz'))).toString('utf8');
}

/** 版本 8 样本里记着的事实，生成样本的当时从状态里读出来的。 */
const V8 = {
  chars: 162_033,
  step: 33_481,
  day: 9,
  contentVersion: 14,
  orders: 230,
  delivered: 810,
  stations: 2,
  drones: 15,
  days: 9,
  peaks: 18,
  hash: '5325aba4def83443',
  /** 从样本的状态起，每推进 600 步的哈希，没有日结二选一。 */
  next: [
    '6a8b5c6418a00ec2', '97e9123429e27d84', '5f2adaa59b63bef0', '9802f75f861318d1', 'c287dbd3ed98f0a9', 'ee8d9c2cf6813f38',
    'd2e4e9bc4d2b09d5', '0b2e255f432fa113', '79765fe5c15f45de', '96af1e9e7c47f748', 'a0b66f1332e3a55d', 'ed239576397af6ed',
  ],
};

/** 读档时给经营档开通的日结二选一：还没有出过卡，没有选择，也没有借来的无人机。 */
const OPENED = { day: -1, cards: [], choice: null, locked: true, lent: 0 };
/** 读档之后第一次出卡的那一天：样本所在的这一天已经到了内容表里的起始日就是这一天，没到就要等到起始日。 */
const OFFER_DAY = Math.max(V8.day, DAILY_REWARD_V1.firstDay);
/** 样本所在这一天的日结，在第 (day + 1) × 3600 步开始时做。 */
const SAMPLE_SETTLE_STEP = (V8.day + 1) * DAY_STEPS;
/** 出第一次卡的那一天的日结，在第 (OFFER_DAY + 1) × 3600 步开始时做。 */
const SETTLE_STEP = (OFFER_DAY + 1) * DAY_STEPS;
/** 第二天的午高峰开始，没挑的奖励在这一步生效。 */
const NOON_STEP = SETTLE_STEP + NOON_WINDOW.start;

function parsed(text: string = v8Text(), options?: FormatOptions): LoadedSave {
  const result = parseSave(text, options);
  if (!result.ok) throw new Error(result.reason.message);
  return result;
}

/** 读进样本：经营档开通了日结二选一。 */
function loaded(): SimState {
  return parsed().state;
}

/** 读进样本再拿掉开通的标记，就是版本 8 的代码读到的状态。 */
function withoutReward(): SimState {
  const state = loaded();
  delete campaignOf(state).dailyReward;
  return state;
}

/** 状态拿掉日结二选一之后的哈希，不动原状态。 */
function hashWithoutReward(state: SimState): string {
  const copy = structuredClone(state);
  delete campaignOf(copy).dailyReward;
  return hashState(copy);
}

function reward(state: SimState) {
  const found = campaignOf(state).dailyReward;
  if (found === undefined) throw new Error('daily reward is not enabled');
  return found;
}

/** 这张卡生效时，下单、飞行和起降动作各读到的倍数。 */
function expectEffect(state: SimState, kind: DailyRewardKind): void {
  expect(activeRewardKind(state)).toBe(kind);
  expect(rewardSpeedFactor(state)).toBe(kind === 'speed' ? DAILY_REWARD_V1.speedFactor : 1);
  expect(rewardHandlingFactor(state)).toBe(kind === 'handover' ? DAILY_REWARD_V1.handoverFactor : 1);
  // 午高峰加价只管午高峰下单的订单：量的是这一天午高峰里的一单
  const noonOrder = Math.floor(state.step / DAY_STEPS) * DAY_STEPS + NOON_WINDOW.start + 10;
  expect(rewardAmountFactor(state, noonOrder)).toBe(kind === 'price' ? DAILY_REWARD_V1.priceFactor : 1);
  expect(state.drones.filter((d) => d.loan === 'active')).toHaveLength(kind === 'loan' ? DAILY_REWARD_V1.loanCount : 0);
}

describe('旧格式的存档（版本 8）', () => {
  it('样本确实是版本 8 的写法：没有日结二选一、站长手册、空中接单和借来的无人机', () => {
    const text = v8Text();
    expect(text).toHaveLength(V8.chars);
    const raw = JSON.parse(text) as Record<string, any>;
    expect(raw.version).toBe(8);
    expect(raw.contentVersion).toBe(V8.contentVersion);
    expect(raw.savedAt).toBe(WALL);
    expect(raw.state.step).toBe(V8.step);
    expect(raw.state.config.city ?? 'original').toBe('original');
    expect(raw.state.campaign.dailyReward).toBeUndefined();
    expect(raw.state.campaign.handbook).toBeUndefined();
    expect(raw.state.equipment.airPickup).toBeUndefined();
    expect(raw.state.drones.every((d: Record<string, unknown>) => d.loan === undefined)).toBe(true);
    expect(raw.state.orders).toHaveLength(V8.orders);
    expect(raw.state.campaign.days).toHaveLength(V8.days);
    expect(raw.state.campaign.peaks).toHaveLength(V8.peaks);
  });

  it('能读：先迁移再校验，经营档开通日结二选一，其余的一个没改，哈希与版本 8 的代码相同', () => {
    const result = parsed();
    expect(result.migratedFrom).toBe(8);
    expect(result.version).toBe(SAVE_VERSION);
    expect(result.savedAt).toBe(WALL);
    const state = result.state;
    const campaign = campaignOf(state);
    expect(state.step).toBe(V8.step);
    expect(state.drones.filter((d) => !d.removed)).toHaveLength(V8.drones);
    expect(state.stations.filter((s) => !s.removed)).toHaveLength(V8.stations);
    expect(campaign.delivered).toBe(V8.delivered);
    // 开通的值是还没有出过卡的初始值，状态里这一项之外与样本逐字段相同
    expect(campaign.dailyReward).toEqual(OPENED);
    delete campaign.dailyReward;
    expect(state).toEqual((JSON.parse(v8Text()) as { state: SimState }).state);
    expect(hashState(state)).toBe(V8.hash);
  });

  it('迁移写下的初始值与新开的经营档开通时的一样', () => {
    const state = createState({ mode: 'campaign', seed: 3 });
    enableDailyRewards(state);
    expect(reward(state)).toEqual(OPENED);
  });

  it('迁移函数本身：只给经营档补上这一项，已经有的、沙盒和缺了状态的存档原样返回', () => {
    const migrate = MIGRATIONS[8]!;
    expect(migrate({ state: { campaign: {} } })).toEqual({ state: { campaign: { dailyReward: OPENED } } });
    const kept = { day: 3, cards: ['price', 'speed'], choice: 1, locked: false, lent: 0 };
    expect(migrate({ state: { campaign: { dailyReward: kept } } })).toEqual({ state: { campaign: { dailyReward: kept } } });
    expect(migrate({ state: { campaign: null } })).toEqual({ state: { campaign: null } });
    expect(migrate({ state: null })).toEqual({ state: null });
    expect(migrate({})).toEqual({});
  });

  it('开通的标记进哈希：读进来的状态与样本的哈希不同，拿掉标记之后相同', () => {
    const state = loaded();
    expect(hashState(state)).not.toBe(V8.hash);
    expect(hashWithoutReward(state)).toBe(V8.hash);
  });

  it('读进来再存：写出来是当前的版本，读回来不再迁移，状态和哈希都不变', () => {
    const state = loaded();
    const saved = serializeSave(state, WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    const raw = JSON.parse(saved.text) as { version: number; state: { campaign: { dailyReward: unknown } } };
    expect(raw.version).toBe(SAVE_VERSION);
    expect(raw.state.campaign.dailyReward).toEqual(OPENED);
    const back = parsed(saved.text);
    expect(back.migratedFrom).toBeNull();
    expect(back.state).toEqual(state);
    expect(hashState(back.state)).toBe(hashState(state));
  });

  it('已经带着日结二选一的版本 8 存档（开通之后写出的）读进来原样保留，不被改回初始值', () => {
    const state = loaded();
    advance(state, SETTLE_STEP + 2 - state.step);
    const offered = structuredClone(reward(state));
    expect(offered.cards).toHaveLength(2);
    const saved = serializeSave(state, WALL, { currentVersion: 8 });
    if (!saved.ok) throw new Error(saved.reason.message);
    expect((JSON.parse(saved.text) as { version: number }).version).toBe(8);
    const back = parsed(saved.text);
    expect(back.migratedFrom).toBe(8);
    expect(reward(back.state)).toEqual(offered);
    expect(back.state).toEqual(state);
  });

  it('从存储里读（页面载入的路径）和导入导出码，都开通日结二选一', async () => {
    const store = new MemoryStore();
    await store.set(slotKey('main'), v8Text());
    const booted = await boot(store, WALL, { seed: 1 });
    expect(booted.status).toBe('ok');
    expect(booted.notice).toBeNull();
    expect(booted.away).toBeNull();
    expect(reward(booted.state)).toEqual(OPENED);
    // 页面载入时另外会删掉效果跟踪（样本里有两条），只有这一处和读档本身不同
    const tracked = campaignOf(loaded()).effectWatches.length;
    expect(tracked).toBeGreaterThan(0);
    expect(booted.effectsDropped).toBe(tracked);
    expect(campaignOf(booted.state).effectWatches).toEqual([]);

    const code = await encodeSaveText(v8Text());
    const imported = await decodeSaveCode(code);
    if (!imported.ok) throw new Error(imported.reason.message);
    expect(imported.migratedFrom).toBe(8);
    expect(reward(imported.state)).toEqual(OPENED);
    expect(hashWithoutReward(imported.state)).toBe(V8.hash);
  });
});

describe('读档之后出第一次卡的日结，第二天午高峰起生效', () => {
  /** 读进样本，推进到出第一次卡的日结刚做完：返回读进来的状态，和拿掉开通标记、按版本 8 的代码推进的对照状态。 */
  function settled(): { state: SimState; twin: SimState } {
    const state = loaded();
    const twin = withoutReward();
    // 样本之后到样本这一天的日结之前：两份状态逐步相同，也与版本 8 的代码记下的哈希相同
    for (let i = 0; i < V8.next.length && state.step + 600 < SAMPLE_SETTLE_STEP; i++) {
      advance(state, 600);
      advance(twin, 600);
      expect(hashWithoutReward(state), `第 ${i + 1} 个检查点`).toBe(V8.next[i]);
      expect(hashState(twin), `第 ${i + 1} 个检查点`).toBe(V8.next[i]);
      expect(reward(state)).toEqual(OPENED);
    }
    // 之后到出第一次卡的日结之前：没有出卡，两份状态仍然只差开通的标记
    while (state.step + 600 < SETTLE_STEP) {
      advance(state, 600);
      advance(twin, 600);
      expect(hashWithoutReward(state), `第 ${state.step} 步`).toBe(hashState(twin));
      expect(reward(state)).toEqual(OPENED);
    }
    advance(state, SETTLE_STEP - state.step);
    advance(twin, SETTLE_STEP - twin.step);
    expect(reward(state)).toEqual(OPENED);
    // 日结在这一步开始时做
    advance(state, 1);
    advance(twin, 1);
    return { state, twin };
  }

  it('日结之前逐步与版本 8 的代码相同，日结出卡之后有了第二天的两张卡，状态里别的都没变', () => {
    const { state, twin } = settled();
    const today = reward(state);
    expect(state.step).toBe(SETTLE_STEP + 1);
    expect(today.day).toBe(OFFER_DAY + 1);
    expect(today.cards).toHaveLength(2);
    expect(new Set(today.cards).size).toBe(2);
    expect(today.choice).toBeNull();
    expect(today.locked).toBe(false);
    expect(today.lent).toBe(0);
    // 出卡不碰任何随机数流，也不改订单和无人机：除了卡本身，状态与没有开通的相同
    expect(state.rng).toEqual(twin.rng);
    expect(hashWithoutReward(state)).toBe(hashState(twin));
    expect(campaignOf(twin).dailyReward).toBeUndefined();
  });

  it('午高峰开始之前奖励不生效，午高峰开始时没挑的按第一张算，效果管到这一天结束', () => {
    const { state, twin } = settled();
    const { cards } = reward(state);
    advance(state, NOON_STEP - 1 - state.step);
    advance(twin, NOON_STEP - 1 - twin.step);
    expect(state.step).toBe(NOON_STEP - 1);
    expect(reward(state)).toMatchObject({ locked: false, choice: null });
    expect(activeRewardKind(state)).toBeNull();
    expect([rewardSpeedFactor(state), rewardHandlingFactor(state), rewardAmountFactor(state, NOON_STEP + 10)]).toEqual([1, 1, 1]);
    expect(hashWithoutReward(state)).toBe(hashState(twin));
    // 午高峰开始的这一步：写进选择，生效
    advance(state, 2);
    advance(twin, 2);
    expect(reward(state)).toMatchObject({ locked: true, choice: 0 });
    expectEffect(state, cards[0] as DailyRewardKind);
    // 生效之后两局才不同
    advance(state, 600);
    advance(twin, 600);
    expect(hashWithoutReward(state)).not.toBe(hashState(twin));
    // 效果管到这一天的最后一步，下一次日结时失效并出新的卡
    advance(state, SETTLE_STEP + DAY_STEPS - 1 - state.step);
    expect(state.step).toBe(SETTLE_STEP + DAY_STEPS - 1);
    expectEffect(state, cards[0] as DailyRewardKind);
    advance(state, 2);
    expect(activeRewardKind(state)).toBeNull();
    expect([rewardSpeedFactor(state), rewardHandlingFactor(state), rewardAmountFactor(state, NOON_STEP + DAY_STEPS + 10)]).toEqual([1, 1, 1]);
    const next = reward(state);
    expect(next.day).toBe(OFFER_DAY + 2);
    expect(next.cards).toHaveLength(2);
    expect(next).toMatchObject({ choice: null, locked: false });
  });

  it('午高峰开始之前挑了第二张，生效的是第二张，午高峰开始之后不能再改', () => {
    const { state } = settled();
    const { cards } = reward(state);
    expect(applyCommand(state, { type: 'chooseDailyReward', card: 1 })).toEqual({ ok: true, id: 1 });
    expect(reward(state).choice).toBe(1);
    advance(state, NOON_STEP + 1 - state.step);
    expect(reward(state)).toMatchObject({ locked: true, choice: 1 });
    expectEffect(state, cards[1] as DailyRewardKind);
    expect(applyCommand(state, { type: 'chooseDailyReward', card: 0 })).toEqual({ ok: false, reason: 'dailyRewardUnavailable' });
    expect(reward(state).choice).toBe(1);
  });
});

/** 把内容表里的起始日临时改掉，跑完回复。 */
function withFirstDay<T>(day: number, run: () => T): T {
  const table = DAILY_REWARD_V1 as { firstDay: number };
  const before = table.firstDay;
  table.firstDay = day;
  try {
    return run();
  } finally {
    table.firstDay = before;
  }
}

describe('读档之后第一次出卡的日子取决于内容表里的起始日', () => {
  it('读档时还没到起始日：起始日之前的日结不出卡，起始日那一天的日结出第一次卡', () => {
    withFirstDay(V8.day + 2, () => {
      const state = loaded();
      // 样本所在这一天和下一天的日结都在起始日之前
      advance(state, (V8.day + 2) * DAY_STEPS + 1 - state.step);
      expect(reward(state)).toEqual(OPENED);
      // 起始日那一天的日结出卡，卡管下一天
      advance(state, DAY_STEPS);
      expect(reward(state).day).toBe(V8.day + 3);
      expect(reward(state).cards).toHaveLength(2);
      expect(reward(state)).toMatchObject({ choice: null, locked: false, lent: 0 });
    });
  });

  it('读档时已经过了起始日：读档之后的第一次日结就出第一次卡', () => {
    withFirstDay(V8.day - 4, () => {
      const state = loaded();
      advance(state, (V8.day + 1) * DAY_STEPS - state.step);
      expect(reward(state)).toEqual(OPENED);
      advance(state, 1);
      expect(reward(state).day).toBe(V8.day + 1);
      expect(reward(state).cards).toHaveLength(2);
    });
  });
});

describe('奖励生效期间的状态能存档', () => {
  /** 一局打到出第一次卡之后第 4 天开头的自动玩家状态，开通日结二选一，这一天的两张卡改成交接加速和午高峰加价。 */
  function handoverDay(): SimState {
    const { state } = playGame('balanced', 42, { days: DAILY_REWARD_V1.firstDay + 4, dailyRewards: true });
    const today = reward(state);
    expect(today.day).toBe(Math.floor(state.step / DAY_STEPS));
    today.cards = ['handover', 'price'];
    today.choice = 0;
    return state;
  }

  it('交接加速把起飞、降落、取餐和送达的用时乘 0.65，无人机的结束时刻不是整数，仍然能存能读', () => {
    const state = handoverDay();
    advance(state, NOON_WINDOW.start + 50 - (state.step % DAY_STEPS));
    expect(activeRewardKind(state)).toBe('handover');
    let fractional = 0;
    let checks = 0;
    for (let i = 0; i < 1_200; i += 25) {
      advance(state, 25);
      if (state.drones.some((d) => !d.removed && !Number.isInteger(d.tEnd))) fractional += 1;
      const saved = serializeSave(state, WALL);
      if (!saved.ok) throw new Error(`step ${state.step}: ${saved.reason.message}`);
      checks += 1;
      if (checks % 12 === 0) {
        const back = parsed(saved.text);
        expect(back.migratedFrom).toBeNull();
        expect(back.state).toEqual(state);
        expect(hashState(back.state)).toBe(hashState(state));
      }
    }
    // 这一段里确实出现过非整数的结束时刻，不是什么都没碰到
    expect(fractional).toBeGreaterThan(0);
  });

  it('读回来的状态接着推进，与不存档一路推进的哈希相同', () => {
    const state = handoverDay();
    advance(state, NOON_WINDOW.start + 300 - (state.step % DAY_STEPS));
    const saved = serializeSave(state, WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    const back = parsed(saved.text).state;
    advance(state, 400);
    advance(back, 400);
    expect(hashState(back)).toBe(hashState(state));
  });
});

describe('别的存档和挑战', () => {
  /** 用当前的代码打一局、按版本 8 的写法存出来：没有用到新内容，写出来的文本与版本 8 的代码写的相同。 */
  function textAtVersion8(state: SimState): string {
    const saved = serializeSave(state, WALL, { currentVersion: 8 });
    if (!saved.ok) throw new Error(saved.reason.message);
    expect((JSON.parse(saved.text) as { version: number }).version).toBe(8);
    return saved.text;
  }

  it('水乡的经营档读入版本 8 也开通，其余的一个没改', () => {
    const { state } = playGame('balanced', 17, { city: 'waterTown', days: 5.3, newCareer: true });
    expect(state.config.city).toBe('waterTown');
    expect(campaignOf(state).dailyReward).toBeUndefined();
    const result = parsed(textAtVersion8(state));
    expect(result.migratedFrom).toBe(8);
    expect(reward(result.state)).toEqual(OPENED);
    delete campaignOf(result.state).dailyReward;
    expect(result.state).toEqual(state);
  });

  it('沙盒模式没有经营档，读入版本 8 的存档什么也不加', () => {
    const state = runState({ ...BUSY, seed: 5 }, 300);
    expect(state.campaign).toBeNull();
    const result = parsed(textAtVersion8(state));
    expect(result.migratedFrom).toBe(8);
    expect(result.state.campaign).toBeNull();
    expect(result.state).toEqual(state);
  });

  it('调度挑战的状态不存档，也不开通日结二选一', () => {
    const sessions = [
      ...CHALLENGES.map((definition) => createChallenge(definition.id)),
      createFirstShiftChallenge(),
      createEastTrainsChallenge(),
      createTwinFerriesChallenge(),
      createPlazaGroundChallenge(),
    ];
    expect(sessions.length).toBeGreaterThanOrEqual(9);
    for (const session of sessions) expect(session.state.campaign?.dailyReward, session.definition.id).toBeUndefined();
  });

  it('版本 8 的游戏读到版本 9 的存档：在版本检查处返回 newer-version，不去读存档的内容', () => {
    const saved = serializeSave(loaded(), WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    expect(SAVE_VERSION).toBe(9);
    const old = parseSave(saved.text, { currentVersion: 8 });
    expect(old.ok).toBe(false);
    if (old.ok) return;
    expect(old.reason.code).toBe('newer-version');
    expect(old.reason.message).toContain('9');
    expect(old.reason.message).toContain('8');
    // 存档里带着版本 8 的字段表不认的屋顶装饰，也在版本检查处就拦下，不当作损坏的存档
    const raw = JSON.parse(saved.text) as { state: { campaign: { stations: { decoration?: string }[] } } };
    raw.state.campaign.stations[0]!.decoration = 'windsock';
    const decorated = parseSave(JSON.stringify(raw), { currentVersion: 8 });
    expect(decorated.ok ? 'ok' : decorated.reason.code).toBe('newer-version');
  });

  it('版本 8 的游戏从存储里读到版本 9 的存档：读不了，状态是 newer-version，不算损坏，存档原文不删不改', async () => {
    const saved = serializeSave(loaded(), WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    const store = new MemoryStore();
    await store.set(slotKey('main'), saved.text);
    const outcome = await loadGame(store, WALL, { currentVersion: 8 });
    expect(outcome.status).toBe('newer-version');
    expect(outcome.damaged).toBe(false);
    expect(outcome.state).toBeNull();
    expect(outcome.failures[0]).toMatchObject({ slot: 'main', kind: 'invalid', reason: { code: 'newer-version' } });
    expect(outcome.quarantined).toEqual([]);
    expect(await store.keys()).toEqual([slotKey('main')]);
    expect(await store.get(slotKey('main'))).toBe(saved.text);
  });
});
