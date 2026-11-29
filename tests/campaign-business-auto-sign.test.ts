import { describe, expect, it } from 'vitest';
import { BREAKFAST_LINE, BUSINESS_LINES, BUSINESS_V1, CROSS_DISTRICT_LINE, DAY_STEPS, LATE_NIGHT_LINE, businessReservedSlots, businessSchedule, deliverOrder, orderPromiseSteps, refreshShops, settleDay } from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { businessArrivals, businessDayStart, businessTrials } from '../src/core/campaign/business.ts';
import { STR, fmt } from '../src/content/strings.zh.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { businessView } from '../src/ui/business.ts';
import { tipText } from '../src/ui/tips.ts';
import { campaignOf, expectRejected, must, quietState } from './campaign-helpers.ts';

const day = 18;

function completedCity(): SimState {
  const state = quietState({ orderEndStep: null });
  const campaign = campaignOf(state);
  for (const district of campaign.districts) Object.assign(district, { open: true, star: 4 });
  refreshShops(state);
  state.step = day * DAY_STEPS;
  campaign.ending = { step: state.step, days: day, orders: 1000 };
  businessDayStart(state, day);
  return state;
}

function spawnTrial(state: SimState, line: number, trialDay: number): void {
  const rule = BUSINESS_LINES[line]!;
  for (let tick = rule.tick; tick < rule.tick + rule.duration!; tick++) {
    state.step = trialDay * DAY_STEPS + tick;
    businessArrivals(state);
  }
}

function finishTrial(state: SimState, line: number, trialDay: number, onTime: number): void {
  const orders = state.orders.filter((order) => order.line === line && Math.floor(order.tOrder / DAY_STEPS) === trialDay);
  expect(orders).toHaveLength(BUSINESS_V1.trialCount);
  orders.forEach((order, i) => {
    const promise = orderPromiseSteps(order);
    deliverOrder(order, order.tOrder + (i < onTime ? promise : promise + 1));
    state.step = Math.max(state.step, order.tDeliver);
  });
}

function roundTrip(state: SimState): SimState {
  const encoded = serializeSave(state, 100);
  if (!encoded.ok) throw new Error(encoded.reason.message);
  const decoded = parseSave(encoded.text);
  if (!decoded.ok) throw new Error(decoded.reason.message);
  return decoded.state;
}

describe('试单通过后签约', () => {
  it('主动预约签约，保留存档，达到原试单门槛后从次日接单', () => {
    const state = completedCity();
    const line = BREAKFAST_LINE;
    const before = businessReservedSlots(state);
    const view = businessView(state, line)!;
    expect(view.retry?.command).toEqual({ type: 'retryBusinessTrial', line });
    expect(view.autoSign).toEqual({ command: { type: 'retryBusinessTrial', line, signAfterTrial: true }, label: STR.business.trialAutoSign });
    must(state, view.autoSign!.command);
    expect(businessReservedSlots(state)).toBe(before);
    expect(businessView(state, line)?.trial).toContain(STR.business.trialSignWaiting);
    const resumed = roundTrip(state);
    const info = campaignOf(resumed).business.lines[line]!;
    expect(info.trialSign).toBe('requested');
    spawnTrial(resumed, line, day + 1);
    finishTrial(resumed, line, day + 1, BUSINESS_V1.trialNeed);
    businessTrials(resumed);
    const tip = campaignOf(resumed).tips.at(-1)!;
    expect(tip).toMatchObject({ id: 'businessTrialPassed', business: { line, trialSign: 'signed' } });
    expect(tipText(tip)).toBe(fmt(STR.business.otherTrialSigned, { line: STR.business.lines[line] }));
    expect(info).toMatchObject({ phase: 'active', shop: null, startDay: day + 2, trialResult: { onTime: 5 } });
    expect(info.trialSign).toBeUndefined();
    expect(businessReservedSlots(resumed)).toBe(before + 1);
    expect(businessView(resumed, line)?.effective).toContain(STR.business.tomorrowSign);
    expect(businessSchedule(resumed, line)?.trial).toBe(true);

    resumed.step = (day + 2) * DAY_STEPS;
    settleDay(resumed, day + 1);
    businessDayStart(resumed, day + 2);
    expect(businessSchedule(resumed, line)).toMatchObject({ trial: false, day: day + 2 });
  });

  it('通过时只剩一席，按业务顺序确认，另一条保留签约资格和原因', () => {
    const state = completedCity();
    const campaign = campaignOf(state);
    const first = BREAKFAST_LINE;
    const second = CROSS_DISTRICT_LINE;
    Object.assign(campaign.business.lines[0]!, { phase: 'active', shop: 0, startDay: day });
    for (const line of [second, first]) must(state, { type: 'retryBusinessTrial', line, signAfterTrial: true });
    for (const line of [first, second]) spawnTrial(state, line, day + 1);
    for (const line of [second, first]) finishTrial(state, line, day + 1, BUSINESS_V1.trialCount);
    businessTrials(state);
    expect(campaign.business.lines[first]).toMatchObject({ phase: 'active', startDay: day + 2 });
    expect(campaign.business.lines[second]).toMatchObject({ phase: 'ready', trialSign: 'slotsFull', startDay: null });
    expect(campaign.tips.at(-1)?.business).toMatchObject({ line: second, trialSign: 'slotsFull' });
    expect(businessView(state, second)).toMatchObject({ slotsFull: true, slotsNotice: STR.business.trialSignSlotsFull,
      trial: [fmt(STR.business.trialPassedFull, { onTime: 6, total: 6 })] });
    expectRejected(state, { type: 'signBusiness', line: second }, 'businessSlotsFull');

    const resumed = roundTrip(state);
    must(resumed, { type: 'endBusiness', line: 0 });
    expect(businessView(resumed, second)?.slotsFull).toBe(false);
    must(resumed, { type: 'signBusiness', line: second });
    const info = campaignOf(resumed).business.lines[second]!;
    expect(info).toMatchObject({ phase: 'active', startDay: day + 2 });
    expect(info.trialSign).toBeUndefined();
  });

  it('试单未达标后可改选手动流程，旧业务只显示普通试单', () => {
    const state = completedCity();
    const line = BREAKFAST_LINE;
    const campaign = campaignOf(state);
    const info = campaign.business.lines[line]!;
    campaign.business.lines[LATE_NIGHT_LINE]!.phase = 'trial';
    expect(businessView(state, LATE_NIGHT_LINE)?.autoSign).toBeNull();
    expectRejected(state, { type: 'retryBusinessTrial', line: LATE_NIGHT_LINE, signAfterTrial: true }, 'unknownTarget');
    must(state, { type: 'retryBusinessTrial', line, signAfterTrial: true });
    spawnTrial(state, line, day + 1);
    finishTrial(state, line, day + 1, BUSINESS_V1.trialNeed - 1);
    businessTrials(state);
    expect(info).toMatchObject({ phase: 'trial', startDay: null });
    expect(info.trialSign).toBeUndefined();
    expect(campaign.tips.at(-1)?.id).toBe('businessTrialFailed');
    must(state, { type: 'retryBusinessTrial', line });
    state.step = (day + 2) * DAY_STEPS;
    settleDay(state, day + 1);
    businessDayStart(state, day + 2);
    spawnTrial(state, line, day + 2);
    finishTrial(state, line, day + 2, BUSINESS_V1.trialNeed);
    businessTrials(state);
    expect(info).toMatchObject({ phase: 'ready', startDay: null });
    expect(campaign.tips.at(-1)?.business?.trialSign).toBeUndefined();
  });
});
