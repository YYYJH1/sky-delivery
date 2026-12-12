// 山城的几样办法接进经营的几处规则：买第一架货运无人机时「合单策略」一栏开放，山顶景区能建站，站位的上限，山城的价格用在命令上。
import { describe, expect, it } from 'vitest';
import { MOUNTAIN_MAP } from '../src/content/mountain_v1.ts';
import { applyCommand, createState, isUnlocked, mapForCity, quoteCommand, refreshShops, regularStationCount, regularStationSlots, ruleOpen } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { campaignOf, campaignState, quietState } from './campaign-helpers.ts';

const SUMMIT = 3;

/** 山城的安静状态：不产生订单，各项开放打开，钱很多。 */
function mountainQuiet(seed = 7): SimState {
  const state = quietState({ city: 'mountain', seed });
  campaignOf(state).money = 1_000_000;
  return state;
}

/** 货运无人机占两个停机位，开局的站停机位已满，先加两个。 */
function makeRoom(state: SimState, station = 0, bays = 2): void {
  for (let i = 0; i < bays; i++) expect(applyCommand(state, { type: 'buyBay', station }).ok).toBe(true);
}

function openAll(state: SimState): void {
  const campaign = campaignOf(state);
  campaign.districts.forEach((district) => {
    district.open = true;
    district.star = 4;
  });
  refreshShops(state);
}

describe('买第一架货运无人机：「合单策略」一栏开放', () => {
  it('没买双层货箱时「合单策略」锁着，买下第一架货运无人机时一栏开放，「单独配送」自动换成「顺路合并」', () => {
    const state = mountainQuiet();
    const campaign = campaignOf(state);
    campaign.unlocks.poolColumn = -1;
    expect(isUnlocked(state, 'poolColumn')).toBe(false);
    expect(state.rules.pool).toBe('single');
    expect(ruleOpen(state, 'pool', 'any')).toBe(false);
    makeRoom(state);
    expect(applyCommand(state, { type: 'buyCargoDrone', station: 0 }).ok).toBe(true);
    expect(isUnlocked(state, 'poolColumn')).toBe(true);
    expect(state.rules.pool).toBe('any');
    expect(ruleOpen(state, 'pool', 'any')).toBe(true);
    expect(ruleOpen(state, 'pool', 'same')).toBe(true);
  });

  it('玩家把合单策略换回「单独配送」之后，再买货运无人机不动他选的卡', () => {
    const state = mountainQuiet();
    campaignOf(state).unlocks.poolColumn = -1;
    makeRoom(state, 0, 4);
    expect(applyCommand(state, { type: 'buyCargoDrone', station: 0 }).ok).toBe(true);
    state.rules.pool = 'single';
    expect(applyCommand(state, { type: 'buyCargoDrone', station: 0 }).ok).toBe(true);
    expect(state.rules.pool).toBe('single');
  });

  it('先买了双层货箱的局面：一栏早已开放，玩家选的卡在买货运无人机时不变', () => {
    const state = mountainQuiet();
    expect(applyCommand(state, { type: 'buyDoubleBox' }).ok).toBe(true);
    expect(isUnlocked(state, 'poolColumn')).toBe(true);
    makeRoom(state);
    state.rules.pool = 'single';
    expect(applyCommand(state, { type: 'buyCargoDrone', station: 0 }).ok).toBe(true);
    expect(state.rules.pool).toBe('single');
  });

  it('分成午晚两套策略之后，两套的合单策略都换成「顺路合并」', () => {
    const state = mountainQuiet();
    const campaign = campaignOf(state);
    campaign.unlocks.poolColumn = -1;
    campaign.districts[1]!.open = true;
    refreshShops(state);
    // 开通谷地后午晚两套分开（refreshUnlocks 在命令执行之后做这件事）
    makeRoom(state);
    expect(campaign.ruleSets).not.toBeNull();
    campaign.unlocks.poolColumn = -1;
    expect(applyCommand(state, { type: 'buyCargoDrone', station: 0 }).ok).toBe(true);
    expect(campaign.ruleSets!.noon.pool).toBe('any');
    expect(campaign.ruleSets!.evening.pool).toBe('any');
  });

  it('原城没有货运无人机：买不了，「合单策略」仍然锁着', () => {
    const state = quietState({ seed: 7 }, true);
    campaignOf(state).money = 100_000;
    campaignOf(state).unlocks.poolColumn = -1;
    makeRoom(state);
    const result = applyCommand(state, { type: 'buyCargoDrone', station: 0 });
    expect(result).toEqual({ ok: false, reason: 'cargoUnavailable' });
    expect(isUnlocked(state, 'poolColumn')).toBe(false);
  });
});

describe('山顶景区能建站', () => {
  it('景区开通之后，景区的候选屋顶能建站：之前片区 3 的站位被当成原城的南岸街市，一直报站位已满', () => {
    const state = mountainQuiet();
    openAll(state);
    const roofs = mapForCity('mountain').roofs;
    const summitRoof = roofs.findIndex((roof) => roof.district === SUMMIT);
    expect(regularStationSlots(state, SUMMIT)).toBeGreaterThan(0);
    expect(quoteCommand(state, { type: 'buildStation', roof: summitRoof }).ok).toBe(true);
    expect(applyCommand(state, { type: 'buildStation', roof: summitRoof }).ok).toBe(true);
  });

  it('原城的南岸街市站位照旧：结局之前没有，山城的景区不受它影响', () => {
    const original = createState({ mode: 'campaign', seed: 3 });
    expect(regularStationSlots(original, 3)).toBe(0);
    expect(regularStationSlots(original, 4)).toBe(0);
    const water = createState({ mode: 'campaign', seed: 3, city: 'waterTown' });
    expect(regularStationSlots(water, 3)).toBeGreaterThan(0);
  });
});

describe('山城最多 5 座常规站', () => {
  it('开通四个片区后在各片区建站，第 5 座建得成，第 6 座报站位已满。原城是 4 座', () => {
    const state = mountainQuiet();
    openAll(state);
    const roofs = mapForCity('mountain').roofs;
    // 屋顶：西坡 0 到 4，谷地 5 到 7，东坡 8 到 12，景区 13、14。开局的站在屋顶 0
    const order = [7, 8, 13, 4, 12];
    expect(regularStationCount(state)).toBe(1);
    for (const roof of order.slice(0, 4)) expect(applyCommand(state, { type: 'buildStation', roof }).ok, `屋顶 ${roof}`).toBe(true);
    expect(regularStationCount(state)).toBe(5);
    expect(roofs[order[4]!]!.district).toBe(2);
    expect(applyCommand(state, { type: 'buildStation', roof: order[4]! })).toEqual({ ok: false, reason: 'stationLimit' });
    // 原城 4 座
    const original = quietState({ seed: 7 });
    campaignOf(original).money = 1_000_000;
    campaignOf(original).districts.forEach((district) => {
      district.open = true;
    });
    refreshShops(original);
    for (const roof of [5, 9, 14]) expect(applyCommand(original, { type: 'buildStation', roof }).ok).toBe(true);
    expect(regularStationCount(original)).toBe(4);
    expect(applyCommand(original, { type: 'buildStation', roof: 3 })).toEqual({ ok: false, reason: 'stationLimit' });
  });

  it('山城的新档带着自己的价格表：第 2 座站的价格取表里的第一项', () => {
    const state = campaignState({ seed: 4, city: 'mountain' });
    const campaign = campaignOf(state);
    campaign.unlocks.priceTags = 0;
    campaign.districts[1]!.open = true;
    campaign.money = 100_000;
    const roof = MOUNTAIN_MAP.roofs.findIndex((r) => r.district === 1);
    const quote = quoteCommand(state, { type: 'buildStation', roof });
    expect(quote.price).toBe(Math.round(330 * MOUNTAIN_MAP.roofs[roof]!.priceCoef));
  });
});
