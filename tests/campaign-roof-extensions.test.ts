import { describe, expect, it } from 'vitest';
import { createPlay, forecast } from '../src/app/index.ts';
import { MAP_V1 } from '../src/content/map_v1.ts';
import { OrderStatus, TRIPLE_BOX_PRICE, addOrder, dispatchRound, hashState, quoteCommand, recordPeakSummary, regularStationCount, stationBayCap, step, summaryStep } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import type { StationRoof } from '../src/render/city-types.ts';
import { slotWorldPositions, stationRoofSections } from '../src/render/scene.ts';
import { stationBoxes } from '../src/ui/map-state.ts';
import { extensionCandidates, roofLabelLines } from '../src/ui/roofs.ts';
import { tripleBoxItem } from '../src/ui/tags.ts';
import { campaignOf, expectRejected, must, quietState, withMoney } from './campaign-helpers.ts';

const tripleBox = { type: 'buyTripleBox' } as const;
const extend = (roof: number, station = 0) => ({ type: 'extendStation', station, roof }) as const;

function afterEnding(state: SimState): SimState {
  campaignOf(state).ending = { step: state.step, days: 2, orders: 100 };
  return state;
}

describe('首次结局后的屋顶扩建', () => {
  it('开放前不列扩建，开放后只列邻近空屋顶，按屋顶标出不同特性', () => {
    const state = withMoney(quietState());
    expect(extensionCandidates(state, 0)).toEqual([]);
    expectRejected(state, extend(5), 'postEndingLocked');
    afterEnding(state);
    const roofs = extensionCandidates(state, 0);
    expect(roofs.map(({ roof }) => roof)).toEqual([3, 4, 5]);
    expect(roofs.map((roof) => roofLabelLines(roof).at(-1))).toEqual(['自带 2 个停机位', '起降间隔缩短 0.1 秒', '扩建费用减免 25%']);
    expect(quoteCommand(state, extend(5)).price).toBe(Math.round(1600 * 0.75 * MAP_V1.roofs[5]!.priceCoef));
    expectRejected(state, extend(2), 'roofNotNearby');
    must(state, { type: 'buildStation', roof: 4 });
    expectRejected(state, extend(4), 'roofTaken');
    expect(extensionCandidates(state, 0).map(({ roof }) => roof)).toEqual([3, 5]);
  });

  it('扩建增加同一站的容量和地图停机位，仍然只有原来的一个起降口', () => {
    const state = afterEnding(withMoney(quietState()));
    const station = state.stations[0]!;
    must(state, extend(3));
    expect(station.bays).toBe(4);
    expect(stationBayCap(state, 0)).toBe(18);
    expect(station.gateInterval).toBe(12);
    expect(regularStationCount(state)).toBe(1);
    expectRejected(state, { type: 'buildStation', roof: 3 }, 'roofTaken');
    expectRejected(state, extend(4), 'alreadyOwned');

    const rect = { x: 120, y: 230, w: 124, h: 96 };
    const annex = { x: 390, y: 170, w: 124, h: 96 };
    const roofs = new Map<number, StationRoof>([[0, { roof: 0, building: 0, rect }], [3, { roof: 3, building: 1, rect: annex }]]);
    const sections = stationRoofSections(roofs, state, station, rect, stationBayCap(state, station.id));
    expect(sections.map((section) => [section.annex, section.bays, section.limit])).toEqual([[false, 2, 9], [true, 2, 9]]);
    expect(slotWorldPositions(annex.x, annex.y, annex.w, annex.h, sections[1]!.bays, sections[1]!.limit)).toHaveLength(2);
    expect(stationBoxes(state, roofs)).toEqual([{ id: 0, rect }, { id: 0, rect: annex }]);
  });

  it('大屋顶缩短起降间隔，后续升级保留效果，同日退站释放两处屋顶并退实付', () => {
    const state = afterEnding(withMoney(quietState()));
    const before = campaignOf(state).money;
    const station = must(state, { type: 'buildStation', roof: 5 });
    must(state, extend(4, station));
    expect(state.stations[station]!.gateInterval).toBe(11);
    must(state, { type: 'upgradeGate', station });
    expect(state.stations[station]!.gateInterval).toBe(7);
    must(state, { type: 'refundStation', station });
    expect(campaignOf(state).money).toBe(before);
    expect(campaignOf(state).roofStation.slice(4, 6)).toEqual([-1, -1]);
    expect(campaignOf(state).stations[station]!.extension).toBeUndefined();
  });

  it('另一座城市按其屋顶编号和当地容量扩建', () => {
    const state = afterEnding(withMoney(quietState({ city: 'waterTown' })));
    expect(extensionCandidates(state, 0)).toMatchObject([{ roof: 2, size: 'large', bayLimit: 8 }]);
    must(state, extend(2));
    expect(stationBayCap(state, 0)).toBe(14);
    expect(campaignOf(state).roofStation[2]).toBe(0);
  });
});

describe('三层货箱', () => {
  it('结局后需已有双层货箱，保留合单策略并可用半价改装', () => {
    const state = withMoney(quietState());
    expect(tripleBoxItem(state)).toBeNull();
    expectRejected(state, tripleBox, 'postEndingLocked');
    afterEnding(state);
    expectRejected(state, tripleBox, 'needDoubleBox');
    must(state, { type: 'buyDoubleBox' });
    const beforeRules = { ...state.rules };
    const campaign = campaignOf(state);
    const beforeMoney = campaign.money;
    campaign.progress.rewards.discounts = 1;
    must(state, tripleBox);
    expect(campaign.money).toBe(beforeMoney - TRIPLE_BOX_PRICE / 2);
    expect(campaign.progress.rewards.discounts).toBe(0);
    expect(state.rules).toEqual(beforeRules);
    expect(state.capacity).toBe(3);
    expectRejected(state, tripleBox, 'alreadyOwned');
  });

  it('正常派单可让一架飞机同时携带三单，送达所得逐单入账', () => {
    const state = afterEnding(withMoney(quietState()));
    must(state, { type: 'buyDoubleBox' });
    must(state, tripleBox);
    const station = state.stations[0]!;
    state.drones[1]!.removed = true;
    station.occupied--;
    const distance = (index: number) => {
      const site = state.world.merchants[index]!;
      return Math.hypot(site.x - station.x, site.y - station.y);
    };
    const merchant = state.world.merchants.reduce((best, _, index) => distance(index) < distance(best) ? index : best, 0);
    const building = state.world.buildingsByDistrict[0]![0]!;
    for (let i = 0; i < 3; i++) addOrder(state, { merchant, building, prepSteps: 0, portion: 1 });
    expect(dispatchRound(state).dispatched).toEqual([0, 1, 2]);
    const before = campaignOf(state).money;
    let maximum = 0;
    for (let i = 0; i < 330; i++) {
      step(state);
      maximum = Math.max(maximum, state.drones[0]!.load);
    }
    expect(maximum).toBe(3);
    expect(state.orders.every((order) => order.status === OrderStatus.Delivered)).toBe(true);
    expect(campaignOf(state).money - before).toBeCloseTo(state.orders.reduce((total, order) => total + order.rev, 0));
  });

  it('货箱推演不改主局，实际购买启动该升级的日结对照', () => {
    const state = afterEnding(withMoney(quietState()));
    must(state, { type: 'buyDoubleBox' });
    state.step = summaryStep(0, 'noon');
    recordPeakSummary(state, 0, 'noon');
    const before = hashState(state);
    expect(forecast(state, tripleBox, { sequences: 1 }).ok).toBe(true);
    expect(hashState(state)).toBe(before);
    const play = createPlay(state);
    expect(play.command(tripleBox).ok).toBe(true);
    expect(play.twinWatches().map((watch) => watch.kind)).toEqual(['tripleBox']);
  });
});
