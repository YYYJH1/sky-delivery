// 命令失败的原因代码到词表的对照：每个核心的原因代码都有一行，对得上的取词表的文字，对不上的显示通用提示。
// 提示里的价格、上限取自内容表（ECONOMY_V1、UNLOCKS_V1），内容表重新校准之后这里不用改。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EARLY_DAYS_V1 } from '../src/content/early_days_v1.ts';
import { ECONOMY_V1 } from '../src/content/economy_v1.ts';
import { STR, fmt } from '../src/content/strings.ts';
import { UNLOCKS_V1 } from '../src/content/unlocks_v1.ts';
import { bayPrice, openEarlyDays, quoteCommand } from '../src/core/index.ts';
import type { CommandFailure } from '../src/core/index.ts';
import { GENERIC_REASON, REASON_KEYS, failureContext, failureText, hintText } from '../src/ui/reasons.ts';
import { campaignState, expectRejected, must, quietState, unlockAll, withMoney } from './campaign-helpers.ts';

/** 从核心的源码里读出 CommandFailure 的全部取值，核心加了新的原因代码，这里就会发现。 */
function coreFailureCodes(): string[] {
  const text = readFileSync(new URL('../src/core/campaign/commands.ts', import.meta.url), 'utf8');
  const start = text.indexOf('export type CommandFailure =');
  const end = text.indexOf(';', start);
  const block = text.slice(start, end);
  return [...block.matchAll(/\|\s*'([A-Za-z]+)'/g)].map((m) => m[1] as string);
}

/** 词表里有、核心不会返回的键：界面自己用的。 */
const UI_ONLY_KEYS = ['noStationSelected', 'priceTagsEarly', 'needDoubleBox', 'needPreviousFlightSpeed', 'needPreviousQuickHandover', 'cargoNeedsBays'];

describe('对照表', () => {
  it('核心的每个原因代码都在表里，表里也没有核心没有的代码', () => {
    const codes = coreFailureCodes();
    expect(codes.length).toBeGreaterThan(15);
    expect(Object.keys(REASON_KEYS).sort()).toEqual([...codes].sort());
  });

  it('表里写的词表键都存在', () => {
    for (const [code, key] of Object.entries(REASON_KEYS)) {
      expect(Object.hasOwn(STR.reasons, key), `${code} -> ${key}`).toBe(true);
    }
  });

  it('词表里的每个键不是被表用到，就是界面自己用的：没有白放的文字', () => {
    const used = new Set<string>(Object.values(REASON_KEYS));
    const unused = Object.keys(STR.reasons).filter((key) => !used.has(key) && !UI_ONLY_KEYS.includes(key));
    expect(unused).toEqual([]);
  });

  it('正常操作碰不到的七个代码统一对到 generic，其余的代码各有自己的文字', () => {
    const generic = Object.entries(REASON_KEYS)
      .filter(([, key]) => key === GENERIC_REASON)
      .map(([code]) => code)
      .sort();
    expect(generic).toEqual([
      'alreadyRefunded', 'cargoUnavailable', 'noRuleSets', 'notCampaign', 'unknownCommand', 'unknownRule', 'unknownTarget',
    ]);
  });

  it('价签、双层货箱、片区显示、策略卡、订单状态、起降口和片区开通这几个代码，各对到词表里同名的条目', () => {
    expect(REASON_KEYS.priceTagsLocked).toBe('priceTagsLocked');
    expect(REASON_KEYS.doubleBoxLocked).toBe('doubleBoxLocked');
    expect(REASON_KEYS.districtHidden).toBe('districtHidden');
    expect(REASON_KEYS.ruleLocked).toBe('ruleLocked');
    expect(REASON_KEYS.orderNotWaiting).toBe('orderNotWaiting');
    expect(REASON_KEYS.gateMax).toBe('gateMax');
    expect(REASON_KEYS.alreadyOpen).toBe('alreadyOpen');
  });

  it('可以对上的代码一一对应：需要两个键的 noFreeBay 和 fleetFull 都落在 noFreeBay，另一条 bayLimitReached 由 bayLimit 用', () => {
    expect(REASON_KEYS.notBoughtToday).toBe('refundOnlyToday');
    expect(REASON_KEYS.baysInUse).toBe('bayInUse');
    expect(REASON_KEYS.stationNotEmpty).toBe('stationDronesAway');
    expect(REASON_KEYS.needStars).toBe('needThreeStars');
    expect(REASON_KEYS.stationLimit).toBe('stationLimitReached');
    expect(REASON_KEYS.roofTaken).toBe('rooftopTaken');
    expect(REASON_KEYS.fleetFull).toBe('noFreeBay');
  });
});

describe('提示文字', () => {
  it('资金不足：写还差多少钱', () => {
    expect(failureText('notEnoughMoney', { shortfall: 30 })).toBe(fmt(STR.reasons.notEnoughMoney, { shortfall: 30 }));
  });

  it('没有空停机位：屋顶还能加写没有空闲停机位，屋顶放满了写已达上限', () => {
    expect(failureText('noFreeBay', { roofFull: false })).toBe(STR.reasons.noFreeBay);
    expect(failureText('fleetFull')).toBe(STR.reasons.noFreeBay);
    expect(failureText('fleetFull', { roofFull: true, limit: 9 })).toBe(fmt(STR.reasons.bayLimitReached, { limit: 9 }));
    expect(failureText('noFreeBay', { roofFull: true, limit: 6 })).toContain('6 个');
  });

  it('全城的无人机总数已达停机位总数：不按屋顶选句子，这座站自己有空位时也写总数已满', () => {
    expect(REASON_KEYS.bayTotalFull).toBe('bayTotalFull');
    expect(failureText('bayTotalFull')).toBe(STR.reasons.bayTotalFull);
    expect(failureText('bayTotalFull', { roofFull: false })).toBe(STR.reasons.bayTotalFull);
    expect(STR.reasons.bayTotalFull).not.toBe(STR.reasons.noFreeBay);
  });

  it('推演次数不足：对到词表里同名的条目，不需要别的数；数据员没到岗时用的是 ruleLocked 的文字', () => {
    expect(REASON_KEYS.noForecastCharge).toBe('noForecastCharge');
    expect(failureText('noForecastCharge')).toBe(STR.reasons.noForecastCharge);
    expect(failureText('noForecastCharge')).toContain('推演次数不足');
    expect(failureText('ruleLocked')).toBe(STR.reasons.ruleLocked);
    expect(failureContext(campaignState(), { type: 'useForecast' }, 'noForecastCharge')).toEqual({});
  });

  it('停机位到了屋顶的上限、站数到了上限', () => {
    expect(failureText('bayLimit', { limit: 12 })).toBe(fmt(STR.reasons.bayLimitReached, { limit: 12 }));
    expect(failureText('stationLimit', { limit: 4 })).toBe(fmt(STR.reasons.stationLimitReached, { limit: 4 }));
  });

  it('片区没开通、上一个片区没到三星：带片区名', () => {
    expect(failureText('districtClosed', { district: 1 })).toBe(fmt(STR.reasons.districtClosed, { district: '写字楼区' }));
    expect(failureText('needStars', { district: 1 })).toBe(fmt(STR.reasons.needThreeStars, { previous: '老街' }));
    expect(failureText('needStars', { district: 2 })).toBe(fmt(STR.reasons.needThreeStars, { previous: '写字楼区' }));
  });

  it('不需要数的原因直接取词表', () => {
    expect(failureText('roofTaken')).toBe(STR.reasons.rooftopTaken);
    expect(failureText('needTwoStations')).toBe(STR.reasons.needTwoStations);
    expect(failureText('alreadyOwned')).toBe(STR.reasons.alreadyOwned);
    expect(failureText('notBoughtToday')).toBe(STR.reasons.refundOnlyToday);
    expect(failureText('droneBusy')).toBe(STR.reasons.droneBusy);
    // 退不了的原因只写状态，不附带建议
    expect(STR.reasons.droneBusy).toBe('无人机尚未回站');
    expect(STR.reasons.vehicleBusy).toBe('配送车尚未返回车库');
    expect(STR.reasons.transferBusy).toBe('充电站正在使用');
    expect(failureText('baysInUse')).toBe(STR.reasons.bayInUse);
    expect(failureText('stationNotEmpty')).toBe(STR.reasons.stationDronesAway);
  });

  it('需要的数没给时报错，不显示错的文字', () => {
    expect(() => failureText('notEnoughMoney')).toThrow(/shortfall/);
    expect(() => failureText('bayLimit')).toThrow(/limit/);
    expect(() => failureText('districtClosed')).toThrow(/district/);
    expect(() => failureText('priceTagsLocked')).toThrow(/amount/);
  });

  it('没有没选中站点这个核心代码，它是界面自己的提示', () => {
    expect(hintText('noStationSelected')).toBe(STR.reasons.noStationSelected);
    expect(hintText('alreadyOwned')).toBe(STR.reasons.alreadyOwned);
  });

  it('新补的几条：价签、双层货箱、片区、策略卡没开放，订单已经派出，起降口最高级，片区已经开通', () => {
    expect(failureText('priceTagsLocked', { amount: UNLOCKS_V1.priceTagsBalance })).toBe(fmt(STR.reasons.priceTagsLocked, { amount: UNLOCKS_V1.priceTagsBalance }));
    expect(failureText('doubleBoxLocked')).toBe(STR.reasons.doubleBoxLocked);
    expect(failureText('districtHidden', { district: 1 })).toBe('老街达到三星后显示');
    expect(failureText('districtHidden', { district: 2 })).toBe('写字楼区达到四星后显示');
    expect(failureText('ruleLocked')).toBe(STR.reasons.ruleLocked);
    expect(failureText('orderNotWaiting')).toBe(STR.reasons.orderNotWaiting);
    expect(failureText('gateMax')).toBe(STR.reasons.gateMax);
    expect(failureText('alreadyOpen')).toBe(STR.reasons.alreadyOpen);
  });

  it('对到 generic 的七个代码显示词表里的通用提示', () => {
    expect(GENERIC_REASON).toBe('generic');
    for (const code of [
      'noRuleSets', 'alreadyRefunded', 'unknownTarget', 'unknownCommand', 'notCampaign', 'unknownRule', 'cargoUnavailable',
    ] as const) {
      expect(failureText(code)).toBe(STR.reasons.generic);
    }
  });

  it('充电站的四个代码各有自己的文字，不用通用提示：位置已有站，站数到上限，有无人机在用，有远途订单在送', () => {
    expect(REASON_KEYS.transferSpotTaken).toBe('transferSpotTaken');
    expect(REASON_KEYS.transferStationLimit).toBe('transferStationLimit');
    expect(REASON_KEYS.transferBusy).toBe('transferBusy');
    expect(REASON_KEYS.transferNeeded).toBe('transferNeeded');
    expect(failureText('transferSpotTaken')).toBe('该位置已有充电站');
    expect(failureText('transferStationLimit')).toBe('充电站已达上限');
    expect(failureText('transferBusy')).toBe('充电站正在使用');
    expect(failureText('transferNeeded')).toBe('送远途订单的无人机需要在此充电');
    const texts = ['transferSpotTaken', 'transferStationLimit', 'transferBusy', 'transferNeeded'].map((code) => failureText(code as CommandFailure));
    expect(new Set(texts).size).toBe(4);
    expect(texts).not.toContain(STR.reasons.generic);
  });

  it('每个代码都能出文字，不抛错，也不是空的', () => {
    const context = { shortfall: 5, limit: 6, district: 1, roofFull: false, amount: UNLOCKS_V1.priceTagsBalance };
    for (const code of Object.keys(REASON_KEYS) as CommandFailure[]) {
      const text = failureText(code, context);
      expect(text.length, code).toBeGreaterThan(2);
    }
  });
});

describe('从状态取提示要用的数', () => {
  it('资金不足：还差的钱是价格减资金，带小数的资金向上取整，至少是 1', () => {
    const state = unlockAll(campaignState());
    const command = { type: 'buyBay', station: 0 } as const;
    const price = bayPrice(3); // 开局的站下一个停机位的价格
    withMoney(state, 20);
    expectRejected(state, command, 'notEnoughMoney');
    expect(failureContext(state, command, 'notEnoughMoney')).toEqual({ shortfall: price - 20 });
    withMoney(state, price - 0.8);
    expect(failureContext(state, command, 'notEnoughMoney')).toEqual({ shortfall: 1 });
    withMoney(state, price - 0.0001);
    expect(failureContext(state, command, 'notEnoughMoney').shortfall).toBe(1);
  });

  it('购买无人机没有空停机位：开局的站停机位和无人机一样多，屋顶是中屋顶，上限取自价格表，没放满', () => {
    const state = withMoney(unlockAll(campaignState()));
    const command = { type: 'buyDrone', station: 0 } as const;
    expectRejected(state, command, 'fleetFull');
    const context = failureContext(state, command, 'fleetFull');
    expect(context).toEqual({ limit: ECONOMY_V1.bayCap.medium, roofFull: false });
    expect(failureText('fleetFull', context)).toBe(STR.reasons.noFreeBay);
  });

  it('停机位加到上限、无人机补满之后再购买无人机：屋顶放满了，提示改成停机位已达上限', () => {
    const cap = ECONOMY_V1.bayCap.medium;
    const state = withMoney(quietState());
    for (let i = ECONOMY_V1.baysAtBuild; i < cap; i++) must(state, { type: 'buyBay', station: 0 });
    for (let i = ECONOMY_V1.openingDrones; i < cap; i++) must(state, { type: 'buyDrone', station: 0 });
    const command = { type: 'buyDrone', station: 0 } as const;
    expectRejected(state, command, 'fleetFull');
    const context = failureContext(state, command, 'fleetFull');
    expect(context).toEqual({ limit: cap, roofFull: true });
    expect(failureText('fleetFull', context)).toBe(fmt(STR.reasons.bayLimitReached, { limit: cap }));
    const bay = { type: 'buyBay', station: 0 } as const;
    expectRejected(state, bay, 'bayLimit');
    expect(failureText('bayLimit', failureContext(state, bay, 'bayLimit'))).toBe(fmt(STR.reasons.bayLimitReached, { limit: cap }));
  });

  it('站数到上限：上限取自价格表', () => {
    expect(failureContext(campaignState(), { type: 'buildStation', roof: 1 }, 'stationLimit')).toEqual({ limit: ECONOMY_V1.maxStations });
  });

  it('价签还没开放：要攒到的资金取自内容表，整条里写的就是它', () => {
    const state = withMoney(campaignState());
    const command = { type: 'buyBay', station: 0 } as const;
    expectRejected(state, command, 'priceTagsLocked');
    const context = failureContext(state, command, 'priceTagsLocked');
    expect(context).toEqual({ amount: UNLOCKS_V1.priceTagsBalance });
    expect(failureText('priceTagsLocked', context)).toBe(fmt(STR.reasons.priceTagsLocked, { amount: UNLOCKS_V1.priceTagsBalance }));
  });

  it('原城新开的局：资金够买第一架无人机时开放，写要攒到多少，不提第一天日结', () => {
    const state = withMoney(campaignState());
    openEarlyDays(state);
    const command = { type: 'buyBay', station: 0 } as const;
    expectRejected(state, command, 'priceTagsLocked');
    const context = failureContext(state, command, 'priceTagsLocked');
    expect(context).toEqual({ early: true, amount: EARLY_DAYS_V1.tagsAtMoney });
    expect(failureText('priceTagsLocked', context)).toBe(fmt(STR.reasons.priceTagsEarly, { amount: EARLY_DAYS_V1.tagsAtMoney }));
  });

  it('片区没开通：建站的屋顶在哪个片区，就是哪个片区', () => {
    const state = withMoney(unlockAll(campaignState()));
    const command = { type: 'buildStation', roof: 7 } as const;
    expectRejected(state, command, 'districtClosed');
    expect(failureContext(state, command, 'districtClosed')).toEqual({ district: 1 });
  });

  it('没有数可取的代码返回空对象，取数不改状态', () => {
    const state = withMoney(campaignState(), 40);
    const json = JSON.stringify(state);
    expect(failureContext(state, { type: 'buyDoubleBox' }, 'alreadyOwned')).toEqual({});
    expect(failureContext(state, { type: 'prioritizeOrder', order: 0 }, 'unknownTarget')).toEqual({});
    expect(quoteCommand(state, { type: 'buyBay', station: 0 }).price).toBe(bayPrice(3));
    expect(JSON.stringify(state)).toBe(json);
  });
});
