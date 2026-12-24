// 原城新开经营档的前几天（src/core/campaign/early-days.ts）：开局三个停机位、第一场高峰小结开放价签、
// 前几天老街的随机订单有下限，写字楼区开业头一周来单逐天增加，那里的第一座站固定按第二座的价收。
// 没有 campaign.earlyDays 的局与加入这套规则之前逐步相同。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { advanceTo, copyFull, copyShared, forecast, openCopy, sequenceSeed } from '../src/app/forecast.ts';
import { DISTRICT_RATES_V1 } from '../src/content/districts_v1.ts';
import { EARLY_DAYS_V1 } from '../src/content/early_days_v1.ts';
import { ECONOMY_V1 } from '../src/content/economy_v1.ts';
import { MAP_V1 } from '../src/content/map_v1.ts';
import { DAY_STEPS, advance, createState, currentOpeningMultiplier, earlyTagsPending, enableDailyRewards, hashState, officeStationReserved, openEarlyDays, openingPhase,
  quoteCommand, stationPrice, step, summaryStep } from '../src/core/index.ts';
import type { CampaignState, SimState } from '../src/core/index.ts';
import { earlyPace } from '../src/core/campaign/early-days.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, clickOpening, expectRejected, liveDrones, must, quietState, withMoney } from './campaign-helpers.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const WALL = 1_700_000_000_000;
/** 开局固定订单的张数。 */
const OPENING = 5;

/** 原城新开的经营档，前几天的规则打开。 */
function newGame(seed: number): SimState {
  const state = createState({ mode: 'campaign', seed });
  openEarlyDays(state);
  return state;
}

/** 推进到第 end 步之前。开局订单一出现就点掉，别的什么都不做。 */
function playTo(state: SimState, end: number): void {
  while (state.step < end) {
    clickOpening(state);
    step(state);
  }
}

/**
 * 去掉内容版本号、地图摘要和便签记录以后的哈希。前两样随内容版本号变化，便签记录不影响模拟，
 * 这样固定值只跟着模拟结果变。
 */
function simHash(state: SimState): string {
  return hashState({ ...state, world: { ...state.world, digest: '' }, campaign: { ...campaignOf(state), contentVersion: 0, tips: [] } });
}

/** 哈希时不算 earlyDays 这一项，用来比较走和不走这套规则的两份局面。 */
function hashWithoutEarly(state: SimState): string {
  const campaign: CampaignState = { ...campaignOf(state) };
  delete campaign.earlyDays;
  return hashState({ ...state, campaign });
}

// 加入这套规则之前的核心算出的值：原城经营模式，种子 1、2、3，从开局推进 4 天
const BEFORE = {
  plain: ['d6ce8683d47966fe', '161da814bb758e97', 'ae4cc9ce5d2ac03c'],
  dailyRewards: ['6370bf675cb6a6e3', '26567a00428b5fb1', 'b985586c63a2236b'],
};

describe('没有 earlyDays 的局', () => {
  for (const rewards of [false, true]) {
    it(`推进 4 天的结果与加入这套规则之前相同${rewards ? '（开着日结二选一）' : ''}`, () => {
      const hashes = [1, 2, 3].map((seed) => {
        const state = createState({ mode: 'campaign', seed });
        if (rewards) enableDailyRewards(state);
        advance(state, 4 * DAY_STEPS);
        expect(campaignOf(state).earlyDays).toBeUndefined();
        return simHash(state);
      });
      expect(hashes).toEqual(rewards ? BEFORE.dailyRewards : BEFORE.plain);
    });
  }

  it('沙盒不受影响', () => {
    const state = createState({ mode: 'sandbox', seed: 1 });
    const before = hashState(state);
    openEarlyDays(state);
    expect(hashState(state)).toBe(before);
    expect(earlyTagsPending(state)).toBe(false);
  });

  it('旧存档读回来没有这个字段，接着玩、再存再读也没有', () => {
    const text = gunzipSync(readFileSync(join(HERE, 'fixtures', 'save-v8-campaign.json.gz'))).toString('utf8');
    const loaded = parseSave(text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(campaignOf(loaded.state).earlyDays).toBeUndefined();
    advance(loaded.state, DAY_STEPS);
    const saved = serializeSave(loaded.state, WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    const back = parseSave(saved.text);
    if (!back.ok) throw new Error(back.reason.message);
    expect(campaignOf(back.state).earlyDays).toBeUndefined();
    expect(earlyTagsPending(back.state)).toBe(false);
  });
});

describe('开局', () => {
  it('开局站点 3 个停机位、2 架无人机，补上的停机位不能退', () => {
    const state = newGame(1);
    expect(state.stations[0]!.bays).toBe(EARLY_DAYS_V1.startBays);
    expect(state.stations[0]!.bays).toBe(3);
    expect(liveDrones(state)).toHaveLength(2);
    expect(campaignOf(state).stations[0]!.bays).toEqual([]);
    expectRejected(state, { type: 'refundBay', station: 0 }, 'notBoughtToday');
    // 再调一次什么也不改
    const before = hashState(state);
    openEarlyDays(state);
    expect(hashState(state)).toBe(before);
    expect(createState({ mode: 'campaign', seed: 1 }).stations[0]!.bays).toBe(2);
  });

  it('价签在自动派单以后、资金够买第一架无人机的那一步开放，不等第一场午高峰小结。开放的那一步就买得成', () => {
    expect(EARLY_DAYS_V1.tagsAtMoney).toBe(ECONOMY_V1.droneBase);
    const early: number[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const state = newGame(seed);
      const campaign = campaignOf(state);
      while (campaign.unlocks.priceTags < 0) {
        expect(earlyTagsPending(state)).toBe(true);
        // 每步开始时检查：钱够了，下一步就开放。钱不够或者开局的订单没送完，下一步也不开放
        const ready = campaign.opening.done && campaign.money >= EARLY_DAYS_V1.tagsAtMoney;
        clickOpening(state);
        step(state);
        expect(campaign.unlocks.priceTags >= 0).toBe(ready);
      }
      expect(campaign.opening.done).toBe(true);
      expect(campaign.money).toBeGreaterThanOrEqual(EARLY_DAYS_V1.tagsAtMoney);
      expect(state.step).toBeLessThan(summaryStep(0, 'noon'));
      early.push(summaryStep(0, 'noon') - campaign.unlocks.priceTags);
      expect(earlyTagsPending(state)).toBe(false);
      must(state, { type: 'buyDrone', station: 0 });
      expect(campaign.unlocks.doubleBox).toBe(-1);
    }
    // 比等小结早多少步，600 步是 1 倍速下的一分钟
    expect(Math.min(...early)).toBeGreaterThan(200);
  });

  it('最晚在第一场午高峰小结那一步开放，那时余额不够也开放，双层货箱和数据员等第一次日结', () => {
    const state = newGame(4);
    const campaign = campaignOf(state);
    while (campaign.peaks.length === 0) {
      expect(campaign.unlocks.priceTags).toBe(-1);
      expect(earlyTagsPending(state)).toBe(true);
      campaign.money = 0;
      clickOpening(state);
      step(state);
    }
    expect(campaign.peaks[0]).toMatchObject({ day: 0, peak: 'noon', step: summaryStep(0, 'noon') });
    expect(campaign.unlocks.priceTags).toBe(summaryStep(0, 'noon'));
    expect(campaign.money).toBeLessThan(105);
    expect(earlyTagsPending(state)).toBe(false);
    expect(campaign.unlocks.doubleBox).toBe(-1);
    expect(campaign.unlocks.dataClerk).toBe(-1);
    playTo(state, DAY_STEPS);
    expect(campaign.unlocks.doubleBox).toBe(-1);
    expect(campaign.unlocks.dataClerk).toBe(-1);
    step(state); // 第一次日结
    expect(campaign.days).toHaveLength(1);
    expect(campaign.unlocks.doubleBox).toBe(DAY_STEPS);
    expect(campaign.unlocks.dataClerk).toBe(DAY_STEPS);
  });

  it('没有 earlyDays 的局在第一次日结之前价签一直关着', () => {
    const state = createState({ mode: 'campaign', seed: 4 });
    playTo(state, DAY_STEPS);
    expect(campaignOf(state).unlocks.priceTags).toBe(-1);
    expect(earlyTagsPending(state)).toBe(false);
  });
});

describe('前几天的来单下限', () => {
  it('两场高峰应到的单数一天比一天多，中午和晚上都是', () => {
    // 午高峰是天内第 600 到 1500 步，晚高峰是第 2150 到 3100 步。第二、三天按封顶的下限算
    const due = (from: number, to: number): number[] =>
      EARLY_DAYS_V1.floors.map((row, day) => (row.base > 0 ? row.base : row.cap) * (earlyPace(day, to) - earlyPace(day, from)));
    for (const [first, second, third] of [due(600, 1500), due(2150, 3100)]) {
      expect(second!).toBeGreaterThan(first!);
      expect(third!).toBeGreaterThan(second!);
    }
  });

  it('第一天够下限，升星的局第二天不少于下限，没升星的局不补单', () => {
    const [first, second] = [EARLY_DAYS_V1.floors[0]!, EARLY_DAYS_V1.floors[1]!];
    let up = 0;
    let flat = 0;
    let toppedUp = 0;
    for (let seed = 1; seed <= 24; seed++) {
      const state = newGame(seed);
      playTo(state, DAY_STEPS);
      // 第一天：开局订单都有结果以后开始计数，到打烊时随机订单不少于 floor × (1 − from)
      const early = campaignOf(state).earlyDays!;
      expect(early.floor).toBe(first.base);
      const need = Math.floor(first.base * (1 - early.from) + 1e-9);
      const randomOrders = early.orders;
      expect(randomOrders).toBeGreaterThanOrEqual(need);

      step(state); // 第一次日结，第二天的下限在这一步定下
      const day1 = campaignOf(state).days[0]!;
      expect(day1.ordered).toBe(OPENING + randomOrders);
      const starUp = day1.districts.some((line) => line.district === 0 && line.kind === 'starUp');
      const floor = starUp ? Math.max(day1.ordered + 1, Math.min(Math.ceil(second.growth * day1.ordered - 1e-9), second.cap)) : 0;
      expect(campaignOf(state).earlyDays).toMatchObject({ day: 1, floor });

      // 从这一步起不走这套规则的副本，看只有自然来单时是多少
      const natural = copyShared(state);
      delete campaignOf(natural).earlyDays;
      playTo(state, 2 * DAY_STEPS + 1);
      playTo(natural, 2 * DAY_STEPS + 1);
      const ordered = campaignOf(state).days[1]!.ordered;
      if (starUp) {
        up += 1;
        expect(ordered, `seed ${seed}`).toBeGreaterThanOrEqual(floor);
        expect(ordered, `seed ${seed}`).toBeGreaterThan(day1.ordered);
        if (campaignOf(natural).days[1]!.ordered < floor) toppedUp += 1;
      } else {
        flat += 1;
        expect(hashWithoutEarly(state), `seed ${seed}`).toBe(hashWithoutEarly(natural));
      }
    }
    // 两种情况都要出现，并且至少有几局是靠补单才够下限的
    expect(up).toBeGreaterThan(0);
    expect(flat).toBeGreaterThan(0);
    expect(toppedUp).toBeGreaterThan(0);
  }, 120_000);
});

/** 不来单、有钱、各项都开放的局面，写字楼区已经露面。early 为 true 时带前几天的规则。 */
function richState(early: boolean): SimState {
  const state = withMoney(quietState());
  if (early) openEarlyDays(state);
  campaignOf(state).districts[0]!.star = 3;
  return state;
}

const OLD_ROOFS = MAP_V1.roofs.flatMap((roof, i) => (roof.district === 0 && i > 0 ? [i] : []));
const OFFICE_ROOFS = MAP_V1.roofs.flatMap((roof, i) => (roof.district === 1 ? [i] : []));

describe('写字楼区开业头一周', () => {
  it('内容表里是七天，开通当天和片区表相同，第二天不加，往后只增不减，到第八天恢复满额', () => {
    const table = EARLY_DAYS_V1.officeOpening;
    expect(table).toHaveLength(7);
    expect(table[0]).toBe(DISTRICT_RATES_V1[1]!.opening[0]);
    expect(table[1]).toBe(table[0]);
    for (let i = 2; i < table.length; i++) expect(table[i]).toBeGreaterThan(table[i - 1]!);
    expect(table[table.length - 1]).toBeLessThan(1);
  });

  it('新开的局按这张表，旧规则的局仍按片区表的两天', () => {
    for (const early of [true, false]) {
      const state = richState(early);
      advance(state, 2 * DAY_STEPS + 1_234);
      must(state, { type: 'openDistrict', district: 1 });
      const table = early ? EARLY_DAYS_V1.officeOpening : DISTRICT_RATES_V1[1]!.opening;
      table.forEach((multiplier, i) => {
        expect(openingPhase(state, 1), `第 ${i + 1} 天`).toEqual({ day: i + 1, multiplier });
        expect(currentOpeningMultiplier(state, 1)).toBe(multiplier);
        advance(state, DAY_STEPS);
      });
      expect(openingPhase(state, 1)).toBeNull();
      expect(currentOpeningMultiplier(state, 1)).toBe(1);
    }
  });

  it('大学城的开业期不变', () => {
    const state = richState(true);
    campaignOf(state).districts[1] = { open: true, star: 4 };
    must(state, { type: 'openDistrict', district: 2 });
    expect(openingPhase(state, 2)).toEqual({ day: 1, multiplier: DISTRICT_RATES_V1[2]!.opening[0] });
  });
});

describe('第二座站的价留给写字楼区的第一座站', () => {
  const price = (state: SimState, roof: number): number => quoteCommand(state, { type: 'buildStation', roof }).price;

  it('还没开通时，老街每块屋顶都按第三座的价，写字楼区按第二座的价', () => {
    const state = richState(true);
    expect(officeStationReserved(state)).toBe(true);
    for (const roof of OLD_ROOFS) expect(price(state, roof)).toBe(stationPrice(2, roof));
    for (const roof of OFFICE_ROOFS) expect(price(state, roof)).toBe(stationPrice(1, roof));
  });

  it('先建哪一座，两座加起来花的钱都一样，写字楼区的那座不因为老街多了一座就涨价', () => {
    const [old, office] = [OLD_ROOFS[0]!, OFFICE_ROOFS[0]!];
    const spent = [[old, office], [office, old]].map((order) => {
      const state = richState(true);
      must(state, { type: 'openDistrict', district: 1 });
      const before = campaignOf(state).money;
      for (const roof of order) {
        expect(price(state, roof)).toBe(stationPrice(roof === office ? 1 : 2, roof));
        must(state, { type: 'buildStation', roof });
      }
      expect(officeStationReserved(state)).toBe(false);
      // 第四座起两种次序的价也相同
      for (const roof of [OLD_ROOFS[1]!, OFFICE_ROOFS[1]!]) expect(price(state, roof)).toBe(stationPrice(3, roof));
      return before - campaignOf(state).money;
    });
    expect(spent[0]).toBe(spent[1]);
    expect(spent[0]).toBe(stationPrice(1, office) + stationPrice(2, old));
  });

  it('写字楼区的那座当天退掉，价又留回给那里', () => {
    const state = richState(true);
    must(state, { type: 'openDistrict', district: 1 });
    const before = campaignOf(state).money;
    const id = must(state, { type: 'buildStation', roof: OFFICE_ROOFS[0]! });
    expect(price(state, OFFICE_ROOFS[1]!)).toBe(stationPrice(2, OFFICE_ROOFS[1]!));
    must(state, { type: 'refundStation', station: id });
    expect(campaignOf(state).money).toBe(before);
    expect(officeStationReserved(state)).toBe(true);
    expect(price(state, OFFICE_ROOFS[1]!)).toBe(stationPrice(1, OFFICE_ROOFS[1]!));
  });

  it('旧规则的局和别的城市仍按现有的站数定价', () => {
    const state = richState(false);
    must(state, { type: 'openDistrict', district: 1 });
    expect(officeStationReserved(state)).toBe(false);
    for (const roof of [...OLD_ROOFS, ...OFFICE_ROOFS]) expect(price(state, roof)).toBe(stationPrice(1, roof));
    must(state, { type: 'buildStation', roof: OLD_ROOFS[0]! });
    for (const roof of OFFICE_ROOFS) expect(price(state, roof)).toBe(stationPrice(2, roof));
    const waterTown = withMoney(quietState({ city: 'waterTown' }));
    expect(officeStationReserved(waterTown)).toBe(false);
  });
});

describe('副本和存档', () => {
  /** 第二天中段、有下限的局面。 */
  function midSecondDay(): SimState {
    const state = newGame(4);
    playTo(state, DAY_STEPS + 1_200);
    expect(campaignOf(state).earlyDays!.floor).toBeGreaterThan(0);
    return state;
  }

  it('副本用同样的随机流推进，与原局逐步相同', () => {
    const state = midSecondDay();
    for (const copier of [copyShared, copyFull]) {
      const original = copier(state);
      const copy = copier(state);
      for (let i = 0; i < 1_500; i++) {
        step(original);
        step(copy);
        if (hashState(copy) !== hashState(original)) throw new Error(`copy differs at step ${copy.step}`);
      }
      expect(campaignOf(copy).earlyDays).toEqual(campaignOf(original).earlyDays);
    }
  });

  it('推演的副本能正常跑完，换了订单序列的副本同样补到下限', () => {
    const state = midSecondDay();
    const before = hashState(state);
    const option = { type: 'buyDrone', station: 0 } as const;
    const shared = forecast(state, option, { sequences: 4 });
    expect(shared.ok).toBe(true);
    expect(forecast(state, option, { sequences: 4, copy: copyFull })).toEqual(shared);
    expect(hashState(state)).toBe(before);
    for (let i = 0; i < 4; i++) {
      const copy = openCopy(state, sequenceSeed(state, i));
      advanceTo(copy, 2 * DAY_STEPS);
      const early = campaignOf(copy).earlyDays!;
      expect(early.day).toBe(1);
      expect(early.orders).toBeGreaterThanOrEqual(early.floor);
    }
  });

  it('存档读回来接着推进，与不存档的结果相同', () => {
    const state = midSecondDay();
    const saved = serializeSave(state, WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(campaignOf(loaded.state).earlyDays).toEqual(campaignOf(state).earlyDays);
    expect(hashState(loaded.state)).toBe(hashState(state));
    advance(state, DAY_STEPS);
    advance(loaded.state, DAY_STEPS);
    expect(hashState(loaded.state)).toBe(hashState(state));
  });
});
