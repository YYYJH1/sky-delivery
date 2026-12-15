import { describe, expect, it } from 'vitest';
import { summarizeForecast } from '../src/app/index.ts';
import { SHOPS, STR, fmt } from '../src/content/strings.zh.ts';
import { businessDayStart } from '../src/core/campaign/business.ts';
import { AFTERNOON_TEA_LINE, BREAKFAST_LINE, BUSINESS_EXPANSION_V1, BUSINESS_V1, DAY_STEPS, GROUP_MEAL_LINE, LARGE_ORDER_LINE, LATE_NIGHT_LINE, addOrder, businessShopSeconds, refreshShops, settleDay } from '../src/core/index.ts';
import { waitingTickets } from '../src/render/scene.ts';
import { businessDayLines, businessPanelView, businessShopCommand, businessView, mealProgress } from '../src/ui/business.ts';
import { doneView, forecastCommand, forecastOptionName } from '../src/ui/forecast.ts';
import { orderHoverText } from '../src/ui/names.ts';
import { currentTip, tipText } from '../src/ui/tips.ts';
import { computeUiData } from '../src/ui/view-model.ts';
import { campaignOf, must, quietState, withMoney } from './campaign-helpers.ts';

const line = GROUP_MEAL_LINE;

function trialState() {
  const state = quietState({ orderEndStep: null });
  const campaign = campaignOf(state);
  const business = campaign.business.lines[line]!;
  const day = 3;
  state.step = DAY_STEPS * day + 100;
  Object.assign(business, { phase: 'trial', candidates: [0, 2, 8], trialDay: day });
  return { state, campaign, business, day };
}

describe('团餐业务视图', () => {
  it('业务入口只计入已经通过且可以签约的团餐', () => {
    const { state, campaign, business } = trialState();
    expect(computeUiData(state)?.businessActionCount).toBe(0);
    expect(computeUiData(state)?.businessPanel).toMatchObject({ actionTabs: [], initialTab: GROUP_MEAL_LINE });
    business.phase = 'ready';
    business.trialDay = null;
    expect(computeUiData(state)?.businessActionCount).toBe(1);
    expect(computeUiData(state)?.businessPanel).toMatchObject({ actionTabs: [GROUP_MEAL_LINE], initialTab: GROUP_MEAL_LINE });
    campaign.business.lines[AFTERNOON_TEA_LINE]!.phase = 'active';
    campaign.business.lines[LATE_NIGHT_LINE]!.phase = 'active';
    expect(computeUiData(state)?.businessActionCount).toBe(0);
    expect(computeUiData(state)?.businessPanel?.actionTabs).toEqual([]);
  });

  it('预告按写字楼缓冲日顺延，次日确实会自动试单', () => {
    const state = quietState({ orderEndStep: null });
    const info = campaignOf(state).business;
    const meal = info.lines[line]!;
    expect(mealProgress(state)).toBeNull();
    meal.openDay = 6;
    expect(mealProgress(state)).toContain('第 7 天');
    info.officeOpenedDay = 6 - BUSINESS_V1.officeBufferDays;
    expect(mealProgress(state)).toContain('第 8 天');
    businessDayStart(state, 6);
    expect(meal.phase).toBe('locked');
    expect(mealProgress(state)).toContain('第 8 天');
    businessDayStart(state, 7);
    expect(meal.trialDay).toBe(7);
    expect(mealProgress(state)).toContain('第 8 天');
  });

  it('开放前没有价签数据，试单当天显示实际店铺、份数和日程时刻', () => {
    expect(computeUiData(quietState())?.business).toBeNull();
    const { state } = trialState();
    const view = computeUiData(state)?.business;
    const closest = [0, 2, 8].sort((a, b) => (businessShopSeconds(state, a) ?? Infinity) - (businessShopSeconds(state, b) ?? Infinity))[0]!;
    expect(view?.trial).toEqual([fmt(STR.business.trialToday, { shop: SHOPS[closest]!.name, count: 6 })]);
    expect(view?.mark).toEqual({ at: 500 / DAY_STEPS, text: STR.business.groupMeal });
    expect(view?.shops).toEqual([]);
  });

  it('团餐签约默认选直飞时间最短的候选店；无可用站点时不提供推荐', () => {
    const { state, business } = trialState();
    const ranked = [...business.candidates].sort((a, b) =>
      (businessShopSeconds(state, a) ?? Infinity) - (businessShopSeconds(state, b) ?? Infinity));
    business.phase = 'ready';
    business.candidates = [...ranked].reverse();
    expect(businessView(state)?.recommendedShop).toBe(ranked[0]);

    state.stations[0]!.removed = true;
    const withoutStation = businessView(state);
    expect(withoutStation?.recommendedShop).toBeNull();
    expect(withoutStation?.shops.map(({ id }) => id)).toEqual(business.candidates);
  });

  it('试单未通过即可安排下一天再试，预约后保留结果并显示新的日期', () => {
    const { state, business, day } = trialState();
    state.step = DAY_STEPS * day + 1000;
    business.trialDay = null;
    business.trialResult = { day, total: BUSINESS_V1.trialCount, onTime: BUSINESS_V1.trialNeed - 1 };
    const view = businessView(state)!;
    expect(view.trial).toEqual([fmt(STR.business.trialFailed, { onTime: 4, total: 6, need: 5 })]);
    expect(view.retry).toEqual({ command: { type: 'retryBusinessTrial', line }, label: STR.business.retry });
    must(state, view.retry!.command);
    const retry = businessView(state);
    expect(retry?.retry).toBeNull();
    expect(retry?.trial.at(-1)).toBe(fmt(STR.business.trialTomorrow, { count: 6 }));
  });

  it('签约和改档走对应命令，明日改档与暂停在面板上分开显示', () => {
    const { state, business, day } = trialState();
    business.phase = 'ready';
    business.trialDay = null;
    business.trialResult = { day, total: 6, onTime: 5 };
    const ready = businessView(state)!;
    expect(ready.trial).toEqual([fmt(STR.business.trialPassed, { onTime: 5, total: 6 })]);
    expect(ready.sign).toBeNull(); // 团餐的签约命令需要包含店铺。
    expect(ready.shops[0]).toMatchObject({ id: 0, text: fmt(STR.business.shop, { shop: SHOPS[0]!.name, seconds: businessShopSeconds(state, 0)?.toFixed(1) ?? '' }) });
    const sign = businessShopCommand(ready, 0);
    expect(sign).toEqual({ type: 'signBusiness', line, shop: 0 });
    must(state, sign);
    business.maxTier = 2;
    const signed = businessView(state)!;
    expect(signed.selectedShop).toBe(0);
    expect(signed.effective).toEqual([STR.business.tomorrowSign]);
    expect(signed.active).not.toContain(STR.business.unlockNext);
    const tier = signed.tiers[0]!;
    expect(tier.label).toBe('改为二档');
    expect(tier.count).toBe('12 份');
    expect(forecastOptionName(tier.forecast!)).toBe('团餐改为二档');
    expect(forecastCommand(tier.forecast!)).toEqual(tier.command);
    const result = summarizeForecast([1], [7], { startStep: state.step, endStep: state.step + 2 * DAY_STEPS, price: 0 });
    expect(doneView(tier.forecast!, result)).toMatchObject({ scope: STR.hud.forecast.businessScope, canApply: false });
    must(state, tier.command);
    must(state, businessShopCommand(signed, 2));
    must(state, signed.toggle!.command);
    const pending = businessView(state)!;
    expect(pending.active[0]).toBe('一档　每天 11:10，6 份');
    expect(pending.effective).toEqual([fmt(STR.business.queuedShop, { shop: SHOPS[2]!.name }), '明日改为二档', '明日暂停']);
    expect(pending.toggle?.label).toBe(STR.business.resume);
    expect(pending.tiers.every((option) => option.forecast === null)).toBe(true);
    business.phase = 'paused';
    business.pending = null;
    expect(businessView(state)?.mark).toBeNull();
  });

  it('小票仅标记团餐订单，重复便签保留各自的步数', () => {
    const { state, campaign } = trialState();
    addOrder(state, { merchant: 0, building: 0, line: -1, portion: 1, prepSteps: 0 });
    addOrder(state, { merchant: 0, building: 0, line, portion: 1, prepSteps: 0 });
    const tickets = waitingTickets(state, state.step)[0]!.shown;
    expect(tickets[0]?.businessLine).toBeUndefined();
    expect(tickets[1]?.businessLine).toBe(line);
    const text = orderHoverText({ merchant: 0, building: 0, tOrder: state.step }, state.step);
    expect(orderHoverText({ merchant: 0, building: 0, tOrder: state.step, line }, state.step)).toBe(fmt(STR.business.orderHover, { line: STR.business.groupMeal, order: text }));

    const meal = campaign.business.lines[line]!;
    meal.trialDay = null;
    meal.trialResult = { day: 0, total: 6, onTime: 3 };
    const first = { id: 'businessTrialFailed', step: 20, station: null, read: false, business: { line, onTime: 2 } } as const;
    const second = { ...first, step: 30, business: { line, onTime: 3 } };
    campaign.tips = [first, second];
    expect(currentTip(state)).toMatchObject({ step: 20, text: tipText(first), queued: 1 });
    must(state, { type: 'readTip', tip: first.id, step: first.step });
    expect(currentTip(state)).toMatchObject({ step: 30, text: tipText(second), queued: 0 });
    must(state, { type: 'retryBusinessTrial', line });
    expect(currentTip(state)).toBeNull();
  });
});

it('商务专员的招聘金额不足时显示向上取整后的差额', () => {
  const { state, campaign, day } = trialState();
  campaign.ending = { step: state.step, days: day, orders: 1000 };
  businessDayStart(state, day);
  const price = BUSINESS_EXPANSION_V1.specialistPrice;
  campaign.money = price - 138.25;
  expect(businessPanelView(state)?.expansion?.staff).toMatchObject({
    text: fmt(STR.business.specialistHire, { price }),
    hire: false,
    reason: fmt(STR.reasons.notEnoughMoney, { shortfall: 139 }),
    reserve: null,
  });
  state.procurement.hired = true;
  state.procurement.reserve = price;
  expect(businessPanelView(state)?.expansion?.staff.reserve).toBeNull();
  state.procurement.reserve = 900;
  expect(businessPanelView(state)?.expansion?.staff.reserve).toBe(false);
  must(state, { type: 'setProcurementSpecialistReserve', enabled: true });
  campaign.money = price;
  expect(businessPanelView(state)?.expansion?.staff).toMatchObject({
    hire: true, reason: null, reserve: true, reserveHelp: fmt(STR.procurement.specialistReserveHelp, { price }),
  });
  must(state, { type: 'hireBusinessSpecialist' });
  expect(businessPanelView(state)?.expansion?.staff.reserve).toBeNull();
});

it('原城结局只在可预约首次早餐试单时显示入口', () => {
  const day = 24;
  function finish(city?: 'waterTown') {
    const state = quietState(city === undefined ? {} : { city });
    const campaign = campaignOf(state);
    state.step = day * DAY_STEPS + 1;
    campaign.districts.forEach((district) => Object.assign(district, { open: true, star: 4 }));
    refreshShops(state);
    expect(computeUiData(state)?.endingBreakfastTrial).toBeNull();
    campaign.ending = { step: state.step, days: day, orders: 2000 };
    businessDayStart(state, day);
    return { state, breakfast: campaign.business.lines[BREAKFAST_LINE]! };
  }
  const { state, breakfast } = finish();
  expect(computeUiData(state)?.endingBreakfastTrial).toBe(BUSINESS_V1.trialCount);
  must(state, { type: 'retryBusinessTrial', line: BREAKFAST_LINE });
  expect(computeUiData(state)?.endingBreakfastTrial).toBeNull();
  breakfast.trialDay = null;
  breakfast.trialResult = { day, total: 6, onTime: 4 };
  expect(computeUiData(state)?.endingBreakfastTrial).toBeNull();
  expect(computeUiData(finish('waterTown').state)?.endingBreakfastTrial).toBeNull();
});

it('价签和页签共用待办，先打开有截止日的大单，再按业务顺序打开待签约页', () => {
  const { state, campaign, day } = trialState();
  withMoney(state);
  campaign.ending = { step: state.step, days: day, orders: 1000 };
  campaign.districts.forEach((district) => Object.assign(district, { open: true, star: 4 }));
  refreshShops(state);
  businessDayStart(state, day);
  campaign.business.lines[AFTERNOON_TEA_LINE]!.phase = 'ready';
  campaign.business.lines[LATE_NIGHT_LINE]!.phase = 'ready';
  expect(computeUiData(state)).toMatchObject({ businessActionCount: 2,
    businessPanel: { actionTabs: [AFTERNOON_TEA_LINE, LATE_NIGHT_LINE], initialTab: AFTERNOON_TEA_LINE } });

  must(state, { type: 'hireBusinessSpecialist' });
  expect(computeUiData(state)).toMatchObject({ businessActionCount: 3,
    businessPanel: { actionTabs: [LARGE_ORDER_LINE, AFTERNOON_TEA_LINE, LATE_NIGHT_LINE], initialTab: LARGE_ORDER_LINE } });
  must(state, { type: 'acceptLargeOrder', offerDay: campaign.business.expansion!.offer!.day });
  expect(computeUiData(state)).toMatchObject({ businessActionCount: 2,
    businessPanel: { actionTabs: [AFTERNOON_TEA_LINE, LATE_NIGHT_LINE], initialTab: AFTERNOON_TEA_LINE } });
});

describe('下午茶与夜宵业务视图', () => {
  it('各自显示试单、签约与日程，名额已满时保留试单结果', () => {
    const { state, campaign, business, day } = trialState();
    const tea = campaign.business.lines[AFTERNOON_TEA_LINE]!;
    const night = campaign.business.lines[LATE_NIGHT_LINE]!;
    Object.assign(business, { phase: 'active', shop: 0, startDay: day });
    Object.assign(tea, { phase: 'trial', trialDay: day });
    Object.assign(night, { phase: 'active', startDay: day });
    const panel = computeUiData(state)?.businessPanel;
    expect(panel?.slots).toBe('次日签约名额 2/2');
    expect(panel?.lines[AFTERNOON_TEA_LINE]).toMatchObject({
      trial: ['试单　今日 15:00，6 份'], mark: { at: 1650 / DAY_STEPS, endAt: 1950 / DAY_STEPS, text: '下午茶' },
    });
    expect(panel?.lines[LATE_NIGHT_LINE]).toMatchObject({
      active: expect.arrayContaining(['一档　每天 20:00 至 21:20，8 份']), mark: { at: 3150 / DAY_STEPS, endAt: 3550 / DAY_STEPS, text: '夜宵' },
    });
    Object.assign(tea, { phase: 'ready', trialDay: null, trialResult: { day, onTime: 5, total: 6 } });
    expect(businessView(state, AFTERNOON_TEA_LINE)).toMatchObject({
      sign: { type: 'signBusiness', line: AFTERNOON_TEA_LINE }, slotsFull: true,
      trial: [fmt(STR.business.trialPassed, { onTime: 5, total: 6 })],
    });
    must(state, { type: 'endBusiness', line: LATE_NIGHT_LINE });
    expect(businessView(state, AFTERNOON_TEA_LINE)?.slotsFull).toBe(false);
  });

  it('夜宵改档使用跨日推演口径，日结在数据齐全后显示准时份数', () => {
    const { state, campaign, day } = trialState();
    const night = campaign.business.lines[LATE_NIGHT_LINE]!;
    Object.assign(night, { phase: 'active', startDay: day, maxTier: 2 });
    const tier = businessView(state, LATE_NIGHT_LINE)?.tiers[0]!;
    expect(forecastOptionName(tier.forecast!)).toBe('夜宵改为二档');
    expect(forecastCommand(tier.forecast!)).toEqual(tier.command);
    const result = summarizeForecast([1], [7], { startStep: state.step, endStep: state.step + 2 * DAY_STEPS, price: 0 });
    expect(doneView(tier.forecast!, result)).toMatchObject({ scope: STR.business.orderDayScope });
    const record = settleDay(state, day);
    const row = { line: LATE_NIGHT_LINE, tier: 2, total: 16, onTime: 9, event: null, eventTier: null, pending: true as const };
    record.business = [row];
    expect(businessDayLines(record)).toEqual(['夜宵　二档 16 份，仍在结算']);
    record.business = [{ ...row, onTime: 12, pending: undefined }];
    expect(businessDayLines(record)).toEqual(['夜宵　二档 16 份，准时 12 份']);
  });
});
