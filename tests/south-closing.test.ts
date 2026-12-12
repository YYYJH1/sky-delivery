import { expect, it } from 'vitest';
import { closingMap, runClosing } from '../src/app/index.ts';

it('收市两组都能达标。只改站位或只换出餐时段都能改变成绩，另换两组备餐时间复测', () => {
  for (const group of ['near', 'far'] as const) {
    const map = closingMap(group);
    expect(map.homes.reduce((total, home) => total + home.count, 0)).toBe(21);
    for (const variant of [0, 1, 2]) {
      const results = (['north', 'south'] as const).flatMap(roof =>
        (['early', 'late'] as const).map(slot => runClosing(group, roof, slot, variant)));
      expect(results.map(r => r.met)).toEqual(group === 'near' ? [true, false, false, false] : [false, false, false, true]);
      for (const r of results) {
        if (r.cluster) expect(map.homes.some(home => home.id === r.cluster!.building)).toBe(true);
        if (r.met) expect([r.market, r.ordinary, r.tea]).toEqual([group === 'near' ? 6 : 5, 12, 3]);
      }
    }
  }
});
