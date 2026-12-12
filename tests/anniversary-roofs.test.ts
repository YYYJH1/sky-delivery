import { describe, expect, it } from 'vitest';
import { ANNIVERSARIES, DAY_STEPS, canDecorate, hashState } from '../src/core/index.ts';
import { ROOF_ART } from '../src/content/roof-art.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { decorationView } from '../src/ui/neighborhood.ts';
import { campaignOf, dayRecordStub, expectRejected, must } from './campaign-helpers.ts';
import { fiveDistrictCity, officeStation } from './staff-helpers.ts';

describe('本局营业纪念品', () => {
  it.each(ANNIVERSARIES)('满 $day 天后才能装，预览和换装不改资金与机位', ({ day, id }) => {
    const s = fiveDistrictCity();
    const c = campaignOf(s);
    c.days = Array.from({ length: day - 1 }, (_, i) => dayRecordStub(i));
    s.step = day * DAY_STEPS;
    const equip = { type: 'decorateStation', station: 0, decoration: id } as const;
    expect(canDecorate(s, 0, id)).toBe(false);
    expectRejected(s, equip, 'decorationLocked');
    c.days.push(dayRecordStub(day - 1));
    s.step++;
    const before = hashState(s);
    expect(decorationView(s, 0, false)?.souvenirs[0]?.id).toBe(id);
    expect(hashState(s)).toBe(before);
    must(s, equip);
    expect(c.stations[0]!.decoration).toBe(id);
    const saved = serializeSave(s, 0);
    if (!saved.ok) throw Error(saved.reason.message);
    const read = parseSave(saved.text);
    if (!read.ok) throw Error(read.reason.message);
    expect(hashState(read.state)).toBe(hashState(s));
    must(read.state, { ...equip, decoration: 'none' });
    expect(hashState(read.state)).toBe(before);
    expect(canDecorate(fiveDistrictCity(), 0, id)).toBe(false);
  });

  it('站点退回时清理装饰，重建后仍可免费换上', () => {
    const s = fiveDistrictCity();
    const c = campaignOf(s);
    c.days = Array.from({ length: 30 }, (_, i) => dayRecordStub(i));
    s.step = 30 * DAY_STEPS + 1;
    const cash = c.money;
    const station = officeStation(s);
    must(s, { type: 'decorateStation', station, decoration: 'roofSign' });
    must(s, { type: 'refundStation', station });
    expect(c.stations[station]?.decoration).toBeUndefined();
    expect(c.money).toBe(cash);
    expect(canDecorate(s, station, 'roofSign')).toBe(false);
    expect(canDecorate(s, officeStation(s), 'roofSign')).toBe(true);
  });

  it('三种图案都在屋顶预留的 24 × 12 范围内', () => {
    for (const item of ANNIVERSARIES) {
      const art = ROOF_ART[item.id];
      expect(art.length).toBeGreaterThan(0);
      for (const [x, y, w, h] of art) {
        expect(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 24 && y + h <= 12).toBe(true);
      }
    }
  });
});
