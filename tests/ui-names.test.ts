// 楼名：老街的住宅「{n} 号院」，写字楼区「{字母}座」，大学城「{n} 号宿舍楼」，编号在各片区内从 1 或 A 开始。
import { describe, expect, it } from 'vitest';
import { EAST_STATION_MAP } from '../src/content/map_v1.ts';
import { DISTRICTS, STR, fmt } from '../src/content/strings.ts';
import { CROSS_DISTRICT_LINE, EXPRESS_LINE, STEPS_PER_SECOND, buildCampaignWorld, mapForCity, orderPromiseSteps } from '../src/core/index.ts';
import { MAP_BUILDING_NAMES, MAP_BUILDING_PLACES, buildingName, buildingNames, letterOf, orderHoverText, placeName } from '../src/ui/names.ts';
import type { BuildingSpec } from '../src/ui/names.ts';

describe('字母编号', () => {
  it('从 A 数到 Z，之后是 AA、AB，一直到 ZZ 和 AAA', () => {
    expect([0, 1, 2, 9, 25].map(letterOf)).toEqual(['A', 'B', 'C', 'J', 'Z']);
    expect([26, 27, 51, 52, 701, 702].map(letterOf)).toEqual(['AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
  });

  it('序号必须是非负整数', () => {
    expect(() => letterOf(-1)).toThrow(RangeError);
    expect(() => letterOf(1.5)).toThrow(RangeError);
  });
});

describe('楼名的写法', () => {
  it('住宅是「{n} 号院」，序号从 0 起，显示时加一', () => {
    expect(buildingName('residence', 0)).toBe('1 号院');
    expect(buildingName('residence', 6)).toBe('7 号院');
    expect(buildingName('residence', 19)).toBe('20 号院');
  });

  it('写字楼是「{字母}座」，从 A 起', () => {
    expect(buildingName('office', 0)).toBe('A 座');
    expect(buildingName('office', 1)).toBe('B 座');
    expect(buildingName('office', 9)).toBe('J 座');
  });

  it('宿舍楼是「{n} 号宿舍楼」', () => {
    expect(buildingName('dorm', 0)).toBe('1 号宿舍楼');
    expect(buildingName('dorm', 11)).toBe('12 号宿舍楼');
  });

  it('序号不合法时报错', () => {
    expect(() => buildingName('residence', -1)).toThrow(RangeError);
    expect(() => buildingName('dorm', 0.5)).toThrow(RangeError);
  });

  it('订单悬停里写成片区加楼名，中间一个空格：老街 7 号院', () => {
    expect(placeName(0, '7 号院')).toBe('老街 7 号院');
    expect(placeName(1, 'A 座')).toBe('写字楼区 A 座');
    expect(placeName(2, '3 号宿舍楼')).toBe('大学城 3 号宿舍楼');
  });
});

describe('一批楼的楼名', () => {
  it('编号按片区各自从头数，下标和传入的顺序相同', () => {
    const names = buildingNames([
      { district: 0, kind: 'residence' },
      { district: 1, kind: 'office' },
      { district: 0, kind: 'residence' },
      { district: 2, kind: 'dorm' },
      { district: 1, kind: 'office' },
    ]);
    expect(names).toEqual(['1 号院', 'A 座', '2 号院', '1 号宿舍楼', 'B 座']);
  });

  it('同一片区里有两种楼时，各种楼分开数序号：医院不占住宅的序号', () => {
    const names = buildingNames([
      { district: 2, kind: 'residence' },
      { district: 2, kind: 'hospital' },
      { district: 2, kind: 'residence' },
      { district: 3, kind: 'inn' },
      { district: 2, kind: 'residence' },
      { district: 3, kind: 'inn' },
    ]);
    expect(names).toEqual(['1 号院', '医院', '2 号院', '1 号民宿', '3 号院', '2 号民宿']);
  });

  it('山城东坡小区的住宅从 1 号院排到最后一栋，没有缺号，医院只有一栋叫「医院」，别的片区的楼名不变', () => {
    const buildings = mapForCity('mountain').buildings;
    const names = buildingNames(buildings);
    const inDistrict = (district: number): string[] => names.filter((_, i) => buildings[i]!.district === district);
    const residences = buildings.filter((b) => b.district === 2 && b.kind === 'residence').length;
    expect(residences).toBe(17);
    expect(inDistrict(2).filter((name) => name !== '医院')).toEqual(Array.from({ length: residences }, (_, i) => `${i + 1} 号院`));
    expect(inDistrict(2).filter((name) => name === '医院')).toHaveLength(1);
    expect(inDistrict(0)).toEqual(Array.from({ length: 12 }, (_, i) => `${i + 1} 号院`));
    expect(inDistrict(1)).toEqual(Array.from({ length: 12 }, (_, i) => `${String.fromCharCode(65 + i)} 座`));
    expect(inDistrict(3)).toEqual(Array.from({ length: 6 }, (_, i) => `${i + 1} 号民宿`));
  });

  it('原城和水乡每个片区只有一种楼，楼名和只按片区数序号时逐栋相同', () => {
    /** 医院不占序号之前的写法：序号只按片区数。 */
    const byDistrictOnly = (buildings: readonly BuildingSpec[]): string[] => {
      const seen = new Map<number, number>();
      return buildings.map((b) => {
        const ordinal = seen.get(b.district) ?? 0;
        seen.set(b.district, ordinal + 1);
        return buildingName(b.kind, ordinal);
      });
    };
    for (const city of ['original', 'waterTown'] as const) {
      const buildings = mapForCity(city).buildings;
      for (const district of new Set(buildings.map((b) => b.district))) {
        expect(new Set(buildings.filter((b) => b.district === district).map((b) => b.kind)).size, `${city} 片区 ${String(district)}`).toBe(1);
      }
      expect(buildingNames(buildings), city).toEqual(byDistrictOnly(buildings));
    }
    // 水乡的三个片区：老街 20 栋住宅，集市 10 栋住宅，大学城 12 栋宿舍
    const water = mapForCity('waterTown').buildings;
    const waterNames = buildingNames(water);
    const of = (district: number): string[] => waterNames.filter((_, i) => water[i]!.district === district);
    expect(of(0)).toEqual(Array.from({ length: 20 }, (_, i) => `${i + 1} 号院`));
    expect(of(1)).toEqual(Array.from({ length: 10 }, (_, i) => `${i + 1} 号院`));
    expect(of(2)).toEqual(Array.from({ length: 12 }, (_, i) => `${i + 1} 号宿舍楼`));
  });

  it('原城各区分别编号，南岸的八个配送点从一号院开始', () => {
    expect(MAP_BUILDING_NAMES).toHaveLength(EAST_STATION_MAP.buildings.length);
    const of = (district: number): string[] => MAP_BUILDING_NAMES.filter((_, i) => EAST_STATION_MAP.buildings[i]?.district === district);
    expect(of(0)).toEqual(Array.from({ length: 20 }, (_, i) => `${i + 1} 号院`));
    expect(of(1)).toEqual(['A 座', 'B 座', 'C 座', 'D 座', 'E 座', 'F 座', 'G 座', 'H 座', 'I 座', 'J 座']);
    expect(of(2)).toEqual(Array.from({ length: 12 }, (_, i) => `${i + 1} 号宿舍楼`));
    expect(of(3)).toEqual(Array.from({ length: 8 }, (_, i) => `${i + 1} 号院`));
  });

  it('地图 v1 的每栋楼都有不同的完整写法，下标与核心的 world.buildings 对得上', () => {
    const world = buildCampaignWorld('original', true);
    expect(MAP_BUILDING_PLACES).toHaveLength(EAST_STATION_MAP.buildings.length);
    expect(new Set(MAP_BUILDING_PLACES).size).toBe(MAP_BUILDING_PLACES.length);
    world.buildings.forEach((b, i) => {
      const district = DISTRICTS[b.district] as string;
      expect(MAP_BUILDING_PLACES[i], String(i)).toMatch(new RegExp(`^${district} `));
    });
    expect(MAP_BUILDING_PLACES[0]).toBe('老街 1 号院');
    expect(MAP_BUILDING_PLACES[20]).toBe('写字楼区 A 座');
    expect(MAP_BUILDING_PLACES[30]).toBe('大学城 1 号宿舍楼');
    expect(orderHoverText({ merchant: 28, building: 42, tOrder: 0 }, 20)).toBe(
      fmt(STR.hud.orderHover, { building: '南岸街市 1 号院', dish: '葱花煎饼', seconds: 2, limit: 30 }));
    expect(orderHoverText({ merchant: 32, building: 50, tOrder: 0 }, 20)).toContain('东站街区');
  });

  it('开局订单里的楼：第 10 号楼是老街 11 号院', () => {
    expect(MAP_BUILDING_PLACES[10]).toBe('老街 11 号院');
  });
});

describe('订单悬停的文字', () => {
  /** 订单悬停的文字，取自词表：楼名、菜名、已等待的秒数、几秒内送达算准时。 */
  const hover = (building: string, dish: string, seconds: number, limit = 30): string =>
    fmt(STR.hud.orderHover, { building, dish, seconds, limit });

  it('楼名带片区，菜名取自店，等的秒数向下取整：老街 11 号院，牛肉面，已等待 12 秒', () => {
    // 店 0 是老陈面馆（牛肉面），楼 10 是老街的第 11 栋
    expect(orderHoverText({ merchant: 0, building: 10, tOrder: 100 }, 100 + 125)).toBe(hover('老街 11 号院', '牛肉面', 12));
    expect(orderHoverText({ merchant: 0, building: 10, tOrder: 100 }, 100 + 129.9)).toBe(hover('老街 11 号院', '牛肉面', 12));
  });

  it('几秒内送达算准时，和核心判准时用同一个数：普通单 30 秒，急送和跨片区专线各按各的', () => {
    const order = { merchant: 0, building: 10, tOrder: 0 };
    expect(orderHoverText(order, 0)).toBe('老街 11 号院　牛肉面　已等待 0 秒，下单后 30 秒内送达算准时');
    for (const line of [EXPRESS_LINE, CROSS_DISTRICT_LINE]) {
      const limit = orderPromiseSteps({ line }) / STEPS_PER_SECOND;
      expect(limit).not.toBe(30);
      expect(orderHoverText({ ...order, line }, 0)).toBe(
        fmt(STR.business.orderHover, { line: STR.business.lines[line]!, order: hover('老街 11 号院', '牛肉面', 0, limit) }));
    }
  });

  it('带着价格的订单在菜名后面写这一单多少钱，零头不写', () => {
    expect(orderHoverText({ merchant: 0, building: 10, tOrder: 0, amount: 12.7 }, 50)).toBe(hover('老街 11 号院', '牛肉面 ¥12', 5));
  });

  it('刚下的单已等待 0 秒，时间倒流也不会出负数', () => {
    expect(orderHoverText({ merchant: 0, building: 10, tOrder: 50 }, 50)).toBe(hover('老街 11 号院', '牛肉面', 0));
    expect(orderHoverText({ merchant: 0, building: 10, tOrder: 50 }, 40)).toBe(hover('老街 11 号院', '牛肉面', 0));
  });

  it('写字楼区和大学城的订单：楼名和菜名各取各的', () => {
    // 店 14 是二楼咖啡（冰美式），楼 20 是写字楼区的 A 座
    expect(orderHoverText({ merchant: 14, building: 20, tOrder: 0 }, 30)).toBe(hover('写字楼区 A 座', '冰美式', 3));
    // 店 20 是大学路烧烤（烤串十串），楼 30 是大学城的 1 号宿舍楼
    expect(orderHoverText({ merchant: 20, building: 30, tOrder: 0 }, 250)).toBe(hover('大学城 1 号宿舍楼', '烤串十串', 25));
  });

  it('开局的第一张订单（店 0，楼 10）悬停的文字', () => {
    expect(orderHoverText({ merchant: 0, building: 10, tOrder: 0 }, 50)).toBe(hover('老街 11 号院', '牛肉面', 5));
  });

  it('指向不存在的店或楼时报错', () => {
    expect(() => orderHoverText({ merchant: 99, building: 0, tOrder: 0 }, 0)).toThrow(RangeError);
    expect(() => orderHoverText({ merchant: 0, building: 99, tOrder: 0 }, 0)).toThrow(RangeError);
  });
});
