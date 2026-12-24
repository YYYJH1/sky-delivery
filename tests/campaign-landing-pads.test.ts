import { describe, expect, it } from 'vitest';
import { createPlay } from '../src/app/index.ts';
import { classifyRoofs, roofForecast } from '../src/app/roof-forecast.ts';
import type { RoofForecastRow } from '../src/app/roof-forecast.ts';
import { MAP_V1 } from '../src/content/map_v1.ts';
import { BASE_COLORS, PAD_COLOR_INDEX } from '../src/content/palette.ts';
import {
  LANDING_PADS_V1, addOrder, effectValue, fleetOf, hashState, isLandingPad, landingPadCount,
  landingPadLimit, quoteCommand, recordPeakSummary, regularStationCount, stationBayCap, stationCount, summaryStep,
} from '../src/core/index.ts';
import { mapStationColor } from '../src/render/look.ts';
import { stationPaletteIndex, stationRoofRect } from '../src/render/scene.ts';
import { candidateRoofs } from '../src/ui/roofs.ts';
import { campaignOf, expectRejected, must, quietState, withMoney } from './campaign-helpers.ts';

const command = (roof: number) => ({ type: 'buildLandingPad', roof } as const);

function network(orderEndStep: number | null = 0) {
  const state = withMoney(quietState({ orderEndStep }));
  must(state, { type: 'buildStation', roof: 1 });
  return state;
}

describe('起降点建造', () => {
  it('先建第二座站，起降点的价格和名额与普通站点分开，买下自带两个停机位', () => {
    const state = withMoney(quietState());
    expect(landingPadLimit(state)).toBe(0);
    expectRejected(state, command(4), 'landingPadLimit');
    for (const roof of [1, 2, 3]) must(state, { type: 'buildStation', roof });
    expect(landingPadLimit(state)).toBe(1);
    const before = campaignOf(state).money;
    const expected = Math.round(LANDING_PADS_V1.prices[0] * MAP_V1.roofs[4]!.priceCoef);
    expect(quoteCommand(state, command(4)).price).toBe(expected);
    const pad = must(state, command(4));
    expect(campaignOf(state).money).toBe(before - expected);
    expect(isLandingPad(state, pad)).toBe(true);
    expect(stationCount(state)).toBe(5);
    expect(regularStationCount(state)).toBe(4);
    expect(landingPadCount(state)).toBe(1);
    expect(state.stations[pad]?.bays).toBe(2);
    expect(fleetOf(state, pad)).toBe(0);
    expectRejected(state, { type: 'buildStation', roof: 5 }, 'stationLimit');
    expectRejected(state, command(5), 'landingPadLimit');
    expectRejected(state, command(4), 'roofTaken');
    expect(stationBayCap(state, pad)).toBe(4);
    must(state, { type: 'buyBay', station: pad });
    must(state, { type: 'buyBay', station: pad });
    expectRejected(state, { type: 'buyBay', station: pad }, 'bayLimit');
    must(state, { type: 'upgradeGate', station: pad });
    expect(state.stations[pad]?.gateInterval).toBe(8);
    expect(state.stations[0]?.gateInterval).toBe(12);
    const refund = must(state, { type: 'refundStation', station: pad });
    expect(refund).toBe(pad);
    expect(campaignOf(state).money).toBe(before);
    expect(landingPadCount(state)).toBe(0);
    expect(campaignOf(state).effectWatches.some((watch) => watch.kind === 'landingPad')).toBe(false);
  });

  it('写字楼区达到三星保留加出的名额，阶段奖励再增加两个，到四个封顶', () => {
    const state = network();
    const campaign = campaignOf(state);
    Object.assign(campaign.districts[1]!, { open: true, star: 3 });
    expect(landingPadLimit(state)).toBe(2);
    state.step = 3600;
    // 日结保留写字楼区曾达到的三星。下一步模拟后续掉星。
    const day = { day: 0, districts: [{ district: 1, star: 3 }] };
    campaign.days.push(day as (typeof campaign.days)[number]);
    campaign.districts[1]!.star = 2;
    expect(landingPadLimit(state)).toBe(2);
    campaign.progress.rewards.padSlots = 2;
    expect(landingPadLimit(state)).toBe(4);
    for (const [index, roof] of [2, 3, 4, 5].entries()) {
      expect(quoteCommand(state, command(roof)).price).toBe(Math.round(LANDING_PADS_V1.prices[index]! * MAP_V1.roofs[roof]!.priceCoef));
      must(state, command(roof));
    }
    expectRejected(state, command(6), 'landingPadLimit');
  });

  it('候选屋顶和地图小卡使用起降点的容量、外形及颜色', () => {
    const state = network();
    const candidate = candidateRoofs(state, 'buildLandingPad').find((roof) => roof.roof === 4);
    expect(candidate).toMatchObject({ roof: 4, kind: 'buildLandingPad', bayLimit: 4 });
    const pad = must(state, command(4));
    const ordinary = stationRoofRect(new Map(), state, 0, null).rect;
    const small = stationRoofRect(new Map(), state, pad, null).rect;
    expect(small.w).toBeLessThan(ordinary.w);
    expect(mapStationColor(BASE_COLORS, stationPaletteIndex(state, pad))).toBe(BASE_COLORS.pad);
    expect(stationPaletteIndex(state, pad)).toBe(PAD_COLOR_INDEX);
    expect(stationPaletteIndex(state, 0)).toBe(0);
    expect(candidateRoofs(state).map((roof) => roof.roof)).not.toContain(4);
  });
});

describe('起降点推演与效果', () => {
  it('多个屋顶各用八套序列，资金不足可推演，不修改主局', () => {
    const state = withMoney(network(null), 0);
    campaignOf(state).opening.orders = [0, 1, 2, 3, 4];
    const before = hashState(state);
    const result = roofForecast(state, [2, 3, 0]);
    expect(result.map((row) => row.roof)).toEqual([2, 3]);
    expect(result.every((row) => row.differences.length === 8)).toBe(true);
    expect(hashState(state)).toBe(before);
  });

  it('档位不受输入顺序影响，同分不强行区分，只标反复落在后档的屋顶', () => {
    const rows: RoofForecastRow[] = Array.from({ length: 6 }, (_, roof) => ({ roof, differences: Array(8).fill(roof) }));
    expect(classifyRoofs(rows, 'terciles').map((row) => row.quality)).toEqual(['worse', 'worse', 'middle', 'middle', 'better', 'better']);
    expect(classifyRoofs(rows, 'worseOnly').map((row) => row.quality)).toEqual(['worse', 'worse', 'plain', 'plain', 'plain', 'plain']);
    const tied = rows.map((row) => ({ ...row, differences: Array(8).fill(0) }));
    expect(classifyRoofs(tied, 'worseOnly').every((row) => row.quality === 'plain')).toBe(true);
    expect(classifyRoofs([...rows].reverse(), 'terciles').reverse()).toEqual(classifyRoofs(rows, 'terciles'));
  });

  it('效果使用同一批店的派单等待指标，副本保留后续站点和无人机的编号', () => {
    const state = network();
    state.step = summaryStep(0, 'noon');
    recordPeakSummary(state, 0, 'noon');
    const play = createPlay(state);
    const built = play.command(command(4));
    if (!built.ok) throw new Error(built.reason);
    const watch = play.twinWatches()[0]!;
    expect(watch.kind).toBe('landingPad');
    expect(watch.merchantIds!.length).toBeGreaterThan(0);
    expect(play.command({ type: 'buyDrone', station: built.id }).ok).toBe(true);
    expect(play.command({ type: 'buildStation', roof: 2 }).ok).toBe(true);
    expect(play.command({ type: 'buyDrone', station: state.stations.length - 1 }).ok).toBe(true);
    expect(play.command({ type: 'refundDrone', drone: state.drones.length - 1 }).ok).toBe(true);
    expect(play.twinWatches()).toContain(watch);
    const shop = watch.merchantIds![0]!;
    const outside = state.world.merchants.findIndex((_, i) => !watch.merchantIds!.includes(i));
    for (const [merchant, delay] of [[shop, 30], [outside, 120]] as const) {
      const order = addOrder(state, { merchant, building: 0, portion: 1, prepSteps: 0, tOrder: 4300 });
      order.tAssign = 4300 + delay;
    }
    state.step = summaryStep(1, 'noon');
    const record = recordPeakSummary(state, 1, 'noon');
    expect(effectValue(state, 'landingPad', built.id, record, watch.merchantIds)).toBe(3);
  });
});
