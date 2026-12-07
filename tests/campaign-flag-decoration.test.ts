// 屋顶装饰「信号旗」在核心和存档里：不看片区星级，只要求装饰功能已开放和站点有效，
// 随存档保存，旧档里没有它也照旧能读、状态哈希不变，已有三种装饰按星级解锁的规则不变。
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { DECORATIONS, applyCommand, canDecorate, hashState, neighborhoodAvailable, splitRuleSets } from '../src/core/index.ts';
import type { Decoration, SimState } from '../src/core/index.ts';
import { SAVE_VERSION, parseSave, serializeSave } from '../src/save/index.ts';
import { campaignOf, expectRejected, must, quietState, withMoney } from './campaign-helpers.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

/** 达成经营目标、装饰功能已开放的状态，一座站，片区还是一星。 */
function completedCity(): SimState {
  const state = withMoney(quietState());
  splitRuleSets(state);
  campaignOf(state).ending = { step: 0, days: 1, orders: 0 };
  return state;
}

function decorationOf(state: SimState, station = 0): Decoration | undefined {
  return campaignOf(state).stations[station]?.decoration;
}

describe('信号旗不看星级，只要求装饰功能开放和站点有效', () => {
  it('片区一星时盆栽还锁着，信号旗已经能装', () => {
    const state = completedCity();
    expect(campaignOf(state).districts[0]?.star).toBe(1);
    expect(neighborhoodAvailable(state)).toBe(true);
    expect(canDecorate(state, 0, 'plants')).toBe(false);
    expect(canDecorate(state, 0, 'flag')).toBe(true);
    const money = campaignOf(state).money;
    const bays = state.stations[0]?.bays;
    const hash = hashState(state);
    must(state, { type: 'decorateStation', station: 0, decoration: 'flag' });
    expect(decorationOf(state)).toBe('flag');
    expect(hashState(state)).not.toBe(hash);
    // 不花钱，也不改运力
    expect(campaignOf(state).money).toBe(money);
    expect(state.stations[0]?.bays).toBe(bays);
  });

  it('装饰功能没开放时不能装：常客与装饰尚未开放', () => {
    const state = withMoney(quietState());
    expect(neighborhoodAvailable(state)).toBe(false);
    expect(canDecorate(state, 0, 'flag')).toBe(false);
    expectRejected(state, { type: 'decorateStation', station: 0, decoration: 'flag' }, 'neighborhoodLocked');
  });

  it('站点退回了或者不存在：不能装', () => {
    const state = completedCity();
    expect(canDecorate(state, 7, 'flag')).toBe(false);
    expectRejected(state, { type: 'decorateStation', station: 7, decoration: 'flag' }, 'unknownTarget');
    state.stations[0]!.removed = true;
    expect(canDecorate(state, 0, 'flag')).toBe(false);
    expectRejected(state, { type: 'decorateStation', station: 0, decoration: 'flag' }, 'unknownTarget');
  });

  it('可以换成别的装饰，也可以撤下：撤下之后状态和没装过一样', () => {
    const state = completedCity();
    campaignOf(state).districts[0]!.star = 3;
    const hash = hashState(state);
    must(state, { type: 'decorateStation', station: 0, decoration: 'flag' });
    must(state, { type: 'decorateStation', station: 0, decoration: 'plants' });
    expect(decorationOf(state)).toBe('plants');
    must(state, { type: 'decorateStation', station: 0, decoration: 'flag' });
    must(state, { type: 'decorateStation', station: 0, decoration: 'none' });
    expect(decorationOf(state)).toBeUndefined();
    expect(hashState(state)).toBe(hash);
  });

  it('不认识的装饰名被拒绝，状态不变', () => {
    const state = completedCity();
    expectRejected(state, { type: 'decorateStation', station: 0, decoration: 'banner' as Decoration }, 'unknownTarget');
  });
});

describe('已有三种装饰按片区星级解锁的规则不变', () => {
  it('信号旗不在按星级排的名单里：名单还是盆栽、灯串、条纹遮阳棚，门槛是三、四、五星', () => {
    expect(DECORATIONS).toEqual(['plants', 'lantern', 'awning']);
    const state = completedCity();
    const campaign = campaignOf(state);
    const unlocked = (star: number): Decoration[] => {
      campaign.districts[0]!.star = star;
      return DECORATIONS.filter((decoration) => canDecorate(state, 0, decoration));
    };
    expect(unlocked(2)).toEqual([]);
    expect(unlocked(3)).toEqual(['plants']);
    expect(unlocked(4)).toEqual(['plants', 'lantern']);
    expect(unlocked(5)).toEqual(['plants', 'lantern', 'awning']);
  });

  it('星级不够时命令照旧被拒绝，原来的装饰不动', () => {
    const state = completedCity();
    must(state, { type: 'decorateStation', station: 0, decoration: 'flag' });
    expectRejected(state, { type: 'decorateStation', station: 0, decoration: 'lantern' }, 'decorationLocked');
    expect(decorationOf(state)).toBe('flag');
  });
});

describe('存档', () => {
  it('信号旗随存档保存：读回来装饰还在，状态哈希相同，格式版本和内容版本都没有变', () => {
    const state = completedCity();
    must(state, { type: 'decorateStation', station: 0, decoration: 'flag' });
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    const raw = JSON.parse(saved.text) as { version: number };
    expect(raw.version).toBe(SAVE_VERSION);
    const loaded = parseSave(saved.text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    expect(loaded.migratedFrom).toBeNull();
    expect(loaded.contentChanged).toBe(false);
    expect(decorationOf(loaded.state)).toBe('flag');
    expect(hashState(loaded.state)).toBe(hashState(state));
  });

  it('存档里的装饰名只认四种：写成别的名字读不进来', () => {
    const state = completedCity();
    must(state, { type: 'decorateStation', station: 0, decoration: 'flag' });
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    const raw = JSON.parse(saved.text) as { state: { campaign: { stations: { decoration?: string }[] } } };
    raw.state.campaign.stations[0]!.decoration = 'banner';
    const loaded = parseSave(JSON.stringify(raw));
    expect(loaded.ok).toBe(false);
    for (const name of ['plants', 'lantern', 'awning', 'flag']) {
      raw.state.campaign.stations[0]!.decoration = name;
      expect(parseSave(JSON.stringify(raw)).ok, name).toBe(true);
    }
  });

  it('没有装饰的存档读写一遍，文本里不出现 flag', () => {
    const state = completedCity();
    const saved = serializeSave(state, 0);
    if (!saved.ok) throw new Error(saved.reason.message);
    expect(saved.text).not.toContain('flag');
    expect(saved.text).not.toContain('decoration');
  });
});

describe('旧档读入之后的状态哈希和加信号旗之前相同', () => {
  /** 四份旧格式存档读入迁移之后的状态哈希，在加信号旗之前的代码上读出来的。 */
  const OLD_SAVES: readonly (readonly [string, string])[] = [
    ['save-v1-campaign', '98fc3ecbd6b712e7'],
    ['save-v2-campaign', 'aeebb150a58bed2a'],
    ['save-v3-campaign', 'def8a01407023a0f'],
    ['save-v4-campaign', 'a87bde9d06682eb7'],
  ];

  it.each(OLD_SAVES)('%s：能读，哈希不变', (name, expected) => {
    const text = gunzipSync(readFileSync(join(resolve(HERE), 'fixtures', `${name}.json.gz`))).toString('utf8');
    const loaded = parseSave(text);
    if (!loaded.ok) throw new Error(loaded.reason.message);
    // 读入时给经营档开通的日结二选一不在当年的哈希里：核对它是还没有出过卡的初始值，再拿掉
    expect(campaignOf(loaded.state).dailyReward).toEqual({ day: -1, cards: [], choice: null, locked: true, lent: 0 });
    delete campaignOf(loaded.state).dailyReward;
    expect(hashState(loaded.state)).toBe(expected);
    expect(campaignOf(loaded.state).stations.every((station) => station.decoration === undefined)).toBe(true);
  });
});

describe('命令通道', () => {
  it('applyCommand 对信号旗给出的结果和别的装饰一样：成功时返回站的编号', () => {
    const state = completedCity();
    expect(applyCommand(state, { type: 'decorateStation', station: 0, decoration: 'flag' })).toEqual({ ok: true, id: 0 });
  });
});
