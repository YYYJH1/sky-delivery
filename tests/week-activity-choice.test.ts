import { describe, expect, it } from 'vitest';
import {
  FESTIVAL_MARKET, GROUP_MEAL_LINE, WEEKEND_MARKET, hashState, weekendMarketOffer,
} from '../src/core/index.ts';
import { weekActivityChoice } from '../src/ui/week-activity-choice.ts';
import { campaignOf, must } from './campaign-helpers.ts';
import { at, bookActivity, eastStationWithFleet, fiveDistrictCity, signGroupMeal, south } from './staff-helpers.ts';

function start(number: number) {
  const state = fiveDistrictCity();
  must(state, { type: 'startOperatingWeek' });
  const campaign = campaignOf(state);
  const week = campaign.operatingWeek!;
  week.number = number;
  return { state, campaign, week, choice: () => weekActivityChoice(state, week) };
}

describe('经营周的次日活动建议', () => {
  it.each([
    [1, 1, 'compact', 75, 8],
    [2, 2, 'gradTogether', 1550, 6],
    [3, 3, 'ordinary', 1550, 6],
    [4, 4, 'trainShared', 1575, 8],
    [5, 0, 'singleShop', 100, 6],
    [6, 1, 'compact', 75, 8],
  ] as const)('第 %i 周只选一场，查看不改变存档，按建议能预约', (number, district, mode, tick, count) => {
    const { state, choice } = start(number);
    const before = hashState(state);
    expect(choice()).toEqual({ district, mode, tick, count });
    expect(hashState(state)).toEqual(before);
    if (district === south) must(state, { type: 'bookSouthMarketFair', day: 1, slot: 'early' });
    else bookActivity(state, district, mode);
    expect(choice()).toBeNull();
  });

  it('毕业季有团餐班组才分批，停餐后合送，过期后改日常接力', () => {
    const { state, campaign, choice } = start(2);
    const shop = signGroupMeal(state);
    expect(choice()?.mode).toBe('gradWest');
    campaign.business.lines[GROUP_MEAL_LINE]!.pending = { paused: true, shop, day: 1, tier: 1 };
    expect(choice()?.mode).toBe('gradTogether');
    at(state, 4, 100);
    expect(choice()?.mode).toBe('shared');
  });

  it('东站没有接驳记录时用日常机队，缺区就顺延到老街，全部歇业时不建议', () => {
    const { state, campaign, choice } = start(4);
    const station = eastStationWithFleet(state);
    expect(choice()?.mode).toBe('trainShared');
    state.drones.find(drone => drone.home === station)!.removed = true;
    expect(choice()?.mode).toBe('trainShared');
    campaign.districts[4]!.open = false;
    expect(choice()?.district).toBe(0);
    campaign.shopOpen.fill(false);
    expect(choice()).toBeNull();
  });

  it('第六天优先夜市，缺一家摊位改周末场，最后一天不再约到下一周', () => {
    const { state, campaign, choice } = start(1);
    at(state, 5, 100);
    expect(choice()).toEqual({ district: south, mode: 'festival', tick: FESTIVAL_MARKET.ticks.early, count: FESTIVAL_MARKET.count });
    const stall = weekendMarketOffer(state)!.shop;
    campaign.shopOpen[stall === FESTIVAL_MARKET.shop ? FESTIVAL_MARKET.returnShop : FESTIVAL_MARKET.shop] = false;
    expect(choice()).toEqual({ district: south, mode: 'weekend', tick: WEEKEND_MARKET.ticks.early, count: WEEKEND_MARKET.count });
    at(state, 6, 0);
    expect(choice()).toBeNull();
  });

  it('旧档按开周时的三区轮换，次日已约其他片区就不再推荐', () => {
    const { state, week, choice } = start(3);
    delete week.districts;
    at(state, 5, 100);
    expect(choice()?.district).toBe(0);
    bookActivity(state, 1, 'compact');
    expect(choice()).toBeNull();
  });
});
