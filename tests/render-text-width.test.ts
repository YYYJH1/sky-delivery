// 文字宽度：有汉字时按字数算，与改用实际宽度之前逐个相同。没有汉字时按四种字体的实际宽度。
// 日程段名、便签、路口名称牌、人物名牌和地图上的片区名用它。中文城市与原来相同，英文片区名放得进各自的片区，不压站点。
import { describe, expect, it } from 'vitest';
import type { CityId } from '../src/content/cities_v1.ts';
import { DISTRICTS, HARBOR_DISTRICTS, MOUNTAIN_DISTRICTS, STR, districtName } from '../src/content/strings.ts';
import type { DistrictIndex } from '../src/content/strings.ts';
import { mapForCity } from '../src/core/index.ts';
import { districtNameBox, labelSpacing } from '../src/render/city.ts';
import { overlaps } from '../src/render/geometry.ts';
import { HELIPAD_NEAR, generateMapCity } from '../src/render/map-spec.ts';
import { hasHan, textEm } from '../src/render/text-width.ts';
import type { TextFont } from '../src/render/text-width.ts';
import { staffPlateWidth } from '../src/render/textures.ts';
import { mapLayoutFor } from '../src/ui/map-state.ts';
import { nameWidth } from '../src/ui/schedule.ts';
import { valleyNightNodes } from '../src/ui/state.ts';
import { TIP_MAX_WIDTH, TIP_MIN_WIDTH, tipWidth } from '../src/ui/tip-anchor.ts';

const NODES_PATH = '../src/ui/valley-night-map.tsx';
const { ValleyNightNodes } = (await import(/* @vite-ignore */ NODES_PATH)) as { ValleyNightNodes: () => unknown };

const FONTS: readonly TextFont[] = ['SkySerif', 'SkyHand', 'SkySans', 'SkySansBold'];

/** 词表里所有带汉字的文字，含各分区和片区名。传给下面几处的名称都在里面，不带汉字的只有拼接用的几条格式。 */
function lexicon(): string[] {
  const out: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === 'string') {
      if (/\p{Script=Han}/u.test(value)) out.push(value);
      return;
    }
    if (value !== null && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk([STR, DISTRICTS, HARBOR_DISTRICTS, MOUNTAIN_DISTRICTS]);
  return out;
}

// 改用实际宽度之前的算法：按字数乘字号
const count = (text: string): number => [...text].length;
const oldNameWidth = (text: string): number => count(text) * 14;
const oldTipWidth = (text: string): number => {
  const breaks = String.fromCodePoint(0xff0c, 0x3002, 0x3001, 0xff1b, 0xff1a, 0xff01, 0xff1f);
  const chars = count(text);
  const longest = Math.max(...text.split(new RegExp(`(?<=[${breaks}])`, 'u')).map(count));
  const cells = chars <= 11 ? chars : longest;
  return Math.min(304, Math.max(204, cells * 22 + 36 + 4));
};
const oldPlateWidth = (text: string): number => count(text) * 16 + 2 * 6;
const oldLabelBoxWidth = (text: string): number => count(text) * 30 + (count(text) - 1) * 12 + 8;
const oldStaffPlateWidth = (name: string, title: string | null): number => Math.max(44, Math.max(name.length, title?.length ?? 0) * 14 + 10);

/** 路口名称牌的宽，取部件画出的每块牌子。 */
function plateWidths(texts: readonly string[], selected: (i: number) => boolean): number[] {
  valleyNightNodes.value = texts.map((text, i) => ({ station: 'near', text, x: 0, y: 0, selected: selected(i) }));
  const widths: number[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node === null || typeof node !== 'object') return;
    const { type, props } = node as { type?: unknown; props?: Record<string, unknown> };
    if (type === 'rect') widths.push(Number(props?.width));
    walk(props?.children);
  };
  walk(ValleyNightNodes());
  valleyNightNodes.value = [];
  return widths;
}

describe('textEm', () => {
  it('有汉字时一个字一个字号，空格、数字和标点也按字算', () => {
    for (const font of FONTS) {
      expect(textEm('晚高峰', font)).toBe(3);
      expect(textEm('晚高峰 17:00', font)).toBe(9);
      expect(textEm('', font)).toBe(0);
    }
  });

  it('没有汉字时把每个字符的实际宽度加起来，四种字体各不相同', () => {
    expect(textEm('A', 'SkySerif')).toBeCloseTo(0.746, 9);
    expect(textEm('A', 'SkyHand')).toBeCloseTo(0.636, 9);
    expect(textEm('A', 'SkySans')).toBeCloseTo(0.608, 9);
    expect(textEm('A', 'SkySansBold')).toBeCloseTo(0.642, 9);
    expect(textEm('AV', 'SkySerif')).toBeCloseTo(0.746 + 0.734, 9);
    expect(textEm('i i', 'SkyHand')).toBeCloseTo(0.228 + 0.3 + 0.228, 9);
  });

  it('半角可打印字符每一个都在表里，表外的字符按一个字号', () => {
    for (const font of FONTS) {
      for (let code = 0x20; code <= 0x7e; code++) {
        const em = textEm(String.fromCharCode(code), font);
        expect(em, `${font} ${code}`).toBeGreaterThan(0.2);
        expect(em, `${font} ${code}`).toBeLessThan(1.1);
      }
      expect(textEm('¥', font)).toBe(1);
      expect(textEm('\n', font)).toBe(1);
    }
    expect(hasHan('Lin Xiao')).toBe(false);
    expect(hasHan('Lin 晓')).toBe(true);
  });
});

describe('中文与按字数算时逐个相同', () => {
  const texts = lexicon();

  it('词表里取得到足够多的中文', () => {
    expect(texts.length).toBeGreaterThan(1500);
  });

  it('日程段名', () => {
    for (const text of texts) expect(nameWidth(text), text).toBe(oldNameWidth(text));
  });

  it('便签', () => {
    for (const text of texts) expect(tipWidth(text), text).toBe(oldTipWidth(text));
  });

  it('路口名称牌，选中和没选中的都一样', () => {
    for (const selected of [() => true, () => false]) expect(plateWidths(texts, selected)).toEqual(texts.map(oldPlateWidth));
  });

  it('地图上的片区名：框的宽和字距', () => {
    for (const text of texts) {
      expect(districtNameBox({ district: 0, x: 0, y: 0 }, text).w, text).toBe(oldLabelBoxWidth(text));
      expect(labelSpacing(text), text).toBe(12);
    }
  });

  it('人物名牌：每个人物的姓名和职务', () => {
    const people: readonly (readonly [string, string | null])[] = [
      [STR.staff.dataClerk, null],
      [STR.staff.mechanicName, STR.staff.mechanic],
      [STR.procurement.name, STR.procurement.role],
      [STR.business.specialistName, null],
      [STR.dispatchPlan.name, null],
      [STR.staff.stationAttendantName, STR.staff.stationAttendant],
      [STR.staff.mealPackerName, STR.staff.mealPacker],
      [STR.staff.eastContactName, STR.staff.eastContact],
      [STR.staff.coordinatorName, STR.staff.coordinator],
    ];
    for (const [name, title] of people) expect(staffPlateWidth(name, title), name).toBe(oldStaffPlateWidth(name, title));
  });
});

describe('英文按实际宽度', () => {
  it('短的便签一行写完，长的用最宽的', () => {
    const short = 'Tap the slip.';
    expect(tipWidth(short)).toBe(TIP_MIN_WIDTH);
    const middle = 'Tap a slip to send it.';
    expect(tipWidth(middle)).toBe(Math.ceil(textEm(middle, 'SkyHand') * 22) + 40);
    expect(tipWidth(middle)).toBeGreaterThan(TIP_MIN_WIDTH);
    expect(tipWidth(middle)).toBeLessThan(TIP_MAX_WIDTH);
    expect(tipWidth('Tap a slip to send it, then watch the drone fly to the roof.')).toBe(TIP_MAX_WIDTH);
  });

  it('路口名称牌和人物名牌按实际宽度，比按字数算的窄', () => {
    const [normal, chosen] = plateWidths(['North Gate', 'North Gate'], (i) => i === 1);
    expect(normal).toBeCloseTo(textEm('North Gate', 'SkySans') * 16 + 12, 9);
    expect(chosen).toBeCloseTo(textEm('North Gate', 'SkySansBold') * 16 + 12, 9);
    expect(chosen).toBeGreaterThan(normal!);
    expect(chosen).toBeLessThan(oldPlateWidth('North Gate'));
    expect(staffPlateWidth('Meng Chuan', 'mechanic')).toBe(Math.ceil(Math.max(textEm('Meng Chuan', 'SkyHand'), textEm('mechanic', 'SkySerif')) * 14) + 10);
    expect(staffPlateWidth('Lin Xiao', null)).toBeLessThan(oldStaffPlateWidth('Lin Xiao', null));
  });

  it('片区名的字距收紧', () => {
    expect(labelSpacing('Old Street')).toBe(2);
    expect(districtNameBox({ district: 0, x: 0, y: 0 }, 'Old Street').w).toBeCloseTo(textEm('Old Street', 'SkySerif') * 30 + 9 * 2 + 8, 9);
  });
});

// 改用实际宽度之前生成的片区名位置。名字长度与留位字数不同的片区（原城和水乡的大学城、原城的南岸街市）也要留在原处
const CHINESE_LABELS: Readonly<Record<CityId, readonly (readonly [number, number, number])[]>> = {
  original: [[0, 252, 430.19163609409907], [1, 1658, 537.2191929067492], [2, 1238, 1174.4997531007975], [3, 188, 1357.7847851114957], [4, 2832, 1333]],
  waterTown: [[0, 422.5327122224954, 458.350860934877], [1, 1658, 205.69828869924808], [2, 1371.5831908360124, 1288.7139439198888]],
  mountain: [[0, 262, 545.5668784145732], [1, 999.7220509052275, 572.1131234724406], [2, 2356.6710944273746, 1281.4088622850345], [3, 1144, 106]],
  harbor: [[0, 1047.3743582966897, 314], [1, 372, 1149], [2, 1624, 1053]],
};
/** 英文片区名的长度按以后会用的名称取。 */
const ENGLISH_NAMES: Readonly<Record<CityId, readonly string[]>> = {
  original: ['Old Street', 'Office District', 'University', 'South Bank', 'East Station'],
  waterTown: ['Old Street', 'Water Market', 'University'],
  mountain: ['West Slope Eats', 'Valley Plaza', 'East Slope Court', 'Summit Lookout'],
  harbor: ['Inner Harbor', 'West Isle Market', 'East Isle Bay'],
};
const CITY_IDS: readonly CityId[] = ['original', 'waterTown', 'mountain', 'harbor'];

function cityOf(city: CityId, names?: (district: number) => string) {
  const map = mapForCity(city);
  return generateMapCity(map, mapLayoutFor(map).region, city === 'original' ? HELIPAD_NEAR : undefined, names);
}

describe('地图上的片区名', () => {
  it('给了中文名称和不给名称生成的城市完全相同，片区名位置同改动之前', () => {
    for (const city of CITY_IDS) {
      const named = cityOf(city, (d) => districtName(d as DistrictIndex, city));
      expect(JSON.stringify(named), city).toBe(JSON.stringify(cityOf(city)));
      expect(named.labels.map((label) => [label.district, label.x, label.y]), city).toEqual(CHINESE_LABELS[city]);
    }
  });

  it('英文名称：每个片区都放得下，框在片区里面，不压站点屋顶和店名', () => {
    for (const city of CITY_IDS) {
      const map = mapForCity(city);
      const names = ENGLISH_NAMES[city];
      const result = cityOf(city, (d) => names[d]!);
      expect(result.labels.map((label) => label.district).sort(), city).toEqual(map.districts.map((_, i) => i));
      // 店名占的框和生成城市时用的一样
      const shopNames = result.shops.map((shop) => ({ x: shop.name.x - 2, y: shop.name.y - 14, w: 13 * 6 + 4, h: 18 }));
      for (const label of result.labels) {
        const district = map.districts[label.district]!;
        const box = districtNameBox(label, names[label.district]!);
        expect(box.x, names[label.district]).toBeGreaterThanOrEqual(district.x0);
        expect(box.x + box.w, names[label.district]).toBeLessThanOrEqual(district.x1);
        expect(box.y, names[label.district]).toBeGreaterThanOrEqual(district.y0);
        expect(box.y + box.h, names[label.district]).toBeLessThanOrEqual(district.y1);
        expect(result.stations.filter((station) => overlaps(station.rect, box)).map((station) => station.roof), names[label.district]).toEqual([]);
        expect(shopNames.filter((frame) => overlaps(frame, box)), names[label.district]).toEqual([]);
      }
    }
  });
});
