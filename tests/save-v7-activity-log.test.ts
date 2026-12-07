// 旧格式的存档（版本 7）：片区活动的记录从空开始，读进来能继续玩，逐步哈希与读档前相同。
// 样本用版本 7 的代码生成：五片区都开通的经营档，写字楼区有站，第 2 天的会议午餐（分批出餐）已经结算，存在第 2 天的 11:10 之前，
// 所以当前的活动里有一份已结算的结果，但没有记录这一项。样本之后继续推进 12 × 600 步，每 600 步的哈希也是用版本 7 的代码记下的。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { DAY_STEPS, advance, districtActivityOffer, districtActivityRecords, hashState } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { SAVE_VERSION, parseSave, serializeSave } from '../src/save/index.ts';
import type { FailureCode } from '../src/save/index.ts';
import { campaignOf, must } from './campaign-helpers.ts';
import { WALL } from './save-helpers.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

function v7Text(): string {
  return gunzipSync(readFileSync(join(HERE, 'fixtures', 'save-v7-campaign.json.gz'))).toString('utf8');
}

/** 版本 7 样本里记着的事实，生成样本的当时从状态里读出来的。 */
const V7 = {
  chars: 199_772,
  step: 4_600,
  day: 1,
  contentVersion: 14,
  orders: 399,
  delivered: 136,
  stations: 3,
  drones: 6,
  hash: 'a0f0168622c6df3c',
  /** 从样本的状态起，每推进 600 步的哈希。 */
  next: [
    '8f880b61539e8426', '6c7b00316771735a', '9959d0674d47a88d', '3bd139e0705ceb9e', 'c933885157add611', '6c9d6f10b4fad57f',
    '855a92f08bd79b18', '183de584aaa99cf8', '1fe92fbbd7e9210e', 'ee8ff6bf2d8e2318', '2bf33254367df8a1', '256d92d481ebff8c',
  ],
};

/** 读进版本 7 的样本。读入时给经营档开通的日结二选一会改变之后的局面，这里比的是版本 7 的代码记下的哈希，所以先拿掉。 */
function loaded(): SimState {
  const result = parseSave(v7Text());
  if (!result.ok) throw new Error(result.reason.message);
  delete campaignOf(result.state).dailyReward;
  return result.state;
}

function failure(input: string): { code: FailureCode; paths: string[] } {
  const result = parseSave(input);
  if (result.ok) throw new Error('expected the save to be rejected');
  return { code: result.reason.code, paths: result.reason.issues.map((issue) => issue.path) };
}

/** 读进旧档，预约并办完第 3 天的会议午餐。 */
function withRecord(): SimState {
  const state = loaded();
  const offer = districtActivityOffer(state, 1)!;
  must(state, { type: 'bookDistrictActivity', district: 1, day: offer.day, mode: 'compact' });
  advance(state, 3 * DAY_STEPS - state.step);
  expect(campaignOf(state).districtActivity?.result).not.toBeNull();
  return state;
}

describe('旧格式的存档（版本 7）', () => {
  it('样本确实是版本 7 的写法：没有活动记录这一项，当前的活动已经结算', () => {
    const text = v7Text();
    expect(text).toHaveLength(V7.chars);
    const raw = JSON.parse(text) as Record<string, any>;
    expect(raw.version).toBe(7);
    expect(raw.contentVersion).toBe(V7.contentVersion);
    expect(raw.savedAt).toBe(WALL);
    expect(raw.state.step).toBe(V7.step);
    expect(raw.state.campaign.districtActivityLog).toBeUndefined();
    expect(raw.state.campaign.districtActivity).toMatchObject({ district: 1, day: V7.day, mode: 'split', result: { onTime: 3, total: 8 } });
    expect(raw.state.orders).toHaveLength(V7.orders);
  });

  it('能读：先迁移再校验，记录从空开始，已有的值一个没改，哈希与读档前相同', () => {
    const result = parseSave(v7Text());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.migratedFrom).toBe(7);
    expect(result.version).toBe(SAVE_VERSION);
    expect(result.savedAt).toBe(WALL);
    const state = result.state;
    const campaign = campaignOf(state);
    expect(state.step).toBe(V7.step);
    expect(state.stations).toHaveLength(V7.stations);
    expect(state.drones).toHaveLength(V7.drones);
    expect(campaign.delivered).toBe(V7.delivered);
    expect(districtActivityRecords(state)).toEqual([]);
    expect(campaign.districtActivityLog).toBeUndefined();
    expect(campaign.districtActivity).toMatchObject({ day: V7.day, result: { onTime: 3, total: 8 } });
    // 版本 7 到 8 的迁移没有加任何字段。后面版本 9 的迁移给经营档开通日结二选一，拿掉它之后整个状态与样本里的逐字段相同
    expect(campaign.dailyReward).toEqual({ day: -1, cards: [], choice: null, locked: true, lent: 0 });
    delete campaign.dailyReward;
    expect(state).toEqual((JSON.parse(v7Text()) as { state: SimState }).state);
    expect(hashState(state)).toBe(V7.hash);
  });

  it('读进来继续玩：没有新活动时，逐步哈希与版本 7 的代码推进出来的相同，也不产生记录', () => {
    const state = loaded();
    const hashes: string[] = [];
    for (let i = 0; i < V7.next.length; i++) {
      advance(state, 600);
      hashes.push(hashState(state));
    }
    expect(hashes).toEqual(V7.next);
    expect(state.step).toBe(V7.step + 600 * V7.next.length);
    expect(districtActivityRecords(state)).toEqual([]);
    expect('districtActivityLog' in campaignOf(state)).toBe(false);
  });

  it('读进来之后办一场新活动：记录从这一场开始，旧档里已结算的那一场不补进记录', () => {
    const state = withRecord();
    const records = districtActivityRecords(state);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ day: V7.day + 1, district: 1, mode: 'compact', crew: null, peakDistrict: 1 });
    expect(records[0]!.onTime + records[0]!.late + records[0]!.cancelled).toBe(8);
    expect(records[0]!.batches).toHaveLength(1);
    expect(records[0]!.batches[0]!.total).toBe(8);
    // 第 3 天的开头已经日结过，晚高峰的准时率补上了
    expect(records[0]!.peakPct === null || (records[0]!.peakPct >= 0 && records[0]!.peakPct <= 100)).toBe(true);
  });

  it('带记录的存档写出来是当前的版本，读回来状态和哈希都不变', () => {
    const state = withRecord();
    const saved = serializeSave(state, WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    expect((JSON.parse(saved.text) as { version: number }).version).toBe(SAVE_VERSION);
    const back = parseSave(saved.text);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.migratedFrom).toBeNull();
    expect(back.state).toEqual(state);
    expect(hashState(back.state)).toBe(hashState(state));
    expect(districtActivityRecords(back.state)).toEqual(districtActivityRecords(state));
  });
});

describe('活动记录的校验', () => {
  const text = (edit: (log: Record<string, any>[], campaign: Record<string, any>) => void): string => {
    const saved = serializeSave(withRecord(), WALL);
    if (!saved.ok) throw new Error(saved.reason.message);
    const save = JSON.parse(saved.text) as { state: { campaign: Record<string, any> } };
    edit(save.state.campaign.districtActivityLog, save.state.campaign);
    return JSON.stringify(save);
  };

  it('没有改坏的记录通过', () => {
    expect(parseSave(text(() => undefined)).ok).toBe(true);
  });

  it('损坏的记录被拒绝，路径指到那一项', () => {
    const cases: [string, (log: Record<string, any>[]) => void, string][] = [
      ['准时率超过 100', (log) => { log[0]!.peakPct = 101; }, 'peakPct'],
      ['准时数是小数', (log) => { log[0]!.onTime = 1.5; }, 'onTime'],
      ['超时数是负数', (log) => { log[0]!.late = -1; }, 'late'],
      ['不认识的做法', (log) => { log[0]!.mode = 'unknown'; }, 'mode'],
      ['集中出餐却写了抽调', (log) => { log[0]!.crew = { station: 0, count: 1 }; }, '[0]'],
      ['专班却没有抽调', (log) => { log[0]!.mode = 'dedicated'; }, '[0]'],
      ['抽调的架数不是一两架', (log) => { log[0]!.mode = 'dedicated'; log[0]!.crew = { station: 0, count: 3 }; }, 'crew.count'],
      ['片区不是有活动的片区', (log) => { log[0]!.district = 3; }, 'district'],
      ['相邻片区不存在', (log) => { log[0]!.peakDistrict = 9; }, 'peakDistrict'],
      ['一批里准时数比单数多', (log) => { log[0]!.batches[0].onTime = log[0]!.batches[0].total + 1; }, 'batches'],
      ['批的店不存在', (log) => { log[0]!.batches[0].shop = 999; }, 'shop'],
      ['缺字段', (log) => { delete log[0]!.batches; }, 'batches'],
    ];
    for (const [name, edit, path] of cases) {
      const result = failure(text((log) => edit(log)));
      expect(result.code, name).toBe('schema');
      expect(result.paths.some((item) => item.includes('districtActivityLog') && item.includes(path)), `${name}：${result.paths.join(', ')}`).toBe(true);
    }
  });

  it('超过 7 场的记录被拒绝', () => {
    const result = failure(text((log, campaign) => {
      campaign.districtActivityLog = Array.from({ length: 8 }, (_, i) => ({ ...log[0]!, day: i }));
    }));
    expect(result.code).toBe('schema');
    expect(result.paths.some((item) => item.includes('districtActivityLog'))).toBe(true);
  });

  it('七场刚好能存能读', () => {
    const result = parseSave(text((log, campaign) => {
      campaign.districtActivityLog = Array.from({ length: 7 }, (_, i) => ({ ...log[0]!, day: i }));
    }));
    expect(result.ok).toBe(true);
  });
});
