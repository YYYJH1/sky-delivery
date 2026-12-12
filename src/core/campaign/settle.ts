// 日结：每个游戏日结束时算一次。第 d 天的日结在第 (d + 1) × 3600 步开始时、产生订单之前做，
// 所以新一天的订单量用的是新的星级，升星后新开张的店也从新的一天起能抽到。
// 日结做的事：
// 1 统计今天下单、今天有结果、还没完成的订单数，今天的进账
// 2 口碑：每个开通的片区按最近两天的统计升星或掉星，星级变了就重算开张的店
// 3 记录，包括每个片区的一行、当天各时刻的运力占用和购买改装之后的效果，以及当天片区活动的记录里相邻片区晚高峰的准时率
// 4 靠日结判断的开放项：「调度策略」一栏最晚在第二天的日结时开放，片区的显示，「短程优先」，「{片区}优先」，价签
// 5 结局：原城和水乡是三个片区都到了四星，山城是四个片区都到了四星
// 6 开通了日结二选一的经营档，出第二天的两张奖励卡
// 7 成就：用这一天的记录和日结之后的局面判定成就里的目标（handbook.ts）
import { mapForCity } from '../cities.ts';
import { UNLOCKS_V1 } from '../../content/unlocks_v1.ts';
import { DAY_STEPS } from '../constants.ts';
import { eventSchedule, orderPromiseSteps } from '../business-conditions.ts';
import type { DayDistrictRecord, DayRecord, Order, SimState } from '../types.ts';
import { endingDistrictCount, endingStar, showRules } from './city-rules.ts';
import { settleBusiness } from './business.ts';
import { offerDailyReward } from './daily-reward.ts';
import { recordDistrictActivityPeaks } from './district-activities.ts';
import { settleEffects } from './effects.ts';
import { takeDayBusy } from './fleet.ts';
import { judgeHandbookDay } from './handbook.ts';
import { expandEastStation, expandSouthMarket, refreshShops } from './map.ts';
import { settleOperatingWeekDay } from './operating-week.ts';
import { newShopAt } from './places.ts';
import { recordServiceDay } from './progress.ts';
import { MAX_ORDER_LIFE, decideStar, emptyCounts, pct, protectedRanges, resultStep, tallyResults, windowOfDay } from './rating.ts';
import type { ResultCounts } from './rating.ts';
import { peakRecord } from './summary.ts';
import { refreshUnlocks, showKeyOf, unlock } from './unlocks.ts';

/** 今天下单的数量、今天有结果的数量（分准时送达、超时送达、退单）、还没有结果的数量。 */
function countDay(state: SimState, day: number): Pick<DayRecord, 'ordered' | 'resolved' | 'onTime' | 'late' | 'cancelled' | 'pending'> {
  const from = day * DAY_STEPS;
  const to = from + DAY_STEPS;
  let ordered = 0;
  let onTime = 0;
  let late = 0;
  let cancelled = 0;
  let pending = 0;
  const orders = state.orders;
  for (let i = orders.length - 1; i >= 0; i--) {
    const o = orders[i] as Order;
    if (o.tOrder < from - MAX_ORDER_LIFE) break;
    if (o.tOrder >= from && o.tOrder < to) ordered += 1;
    const r = resultStep(o);
    if (r < 0) {
      pending += 1;
    } else if (r >= from && r < to) {
      if (o.tDeliver < 0) cancelled += 1;
      else if (o.tDeliver - o.tOrder <= orderPromiseSteps(o)) onTime += 1;
      else late += 1;
    }
  }
  return { ordered, resolved: onTime + late + cancelled, onTime, late, cancelled, pending };
}

/** 做第 day 天的日结，返回并存下这一天的记录。state.step 应当是 (day + 1) × 3600，日程阶段保证了这一点。 */
export function settleDay(state: SimState, day: number): DayRecord {
  const campaign = state.campaign;
  if (campaign === null) throw new Error('settlement is only for the campaign mode');
  const counts = countDay(state, day);
  const span = windowOfDay(day);
  const byDistrict = tallyResults(state, span.from, span.to);
  // 结局之前的事件所在的高峰里下单的订单不计入掉星的判断，只计入升星
  const ranges = protectedRanges(state, day);
  const withoutEvents = ranges.length === 0 ? null : tallyResults(state, span.from, span.to, ranges);
  const shopsBefore = campaign.shopOpen.slice();

  // 口碑：每个开通的片区按最近两天的统计决定。各片区互不影响
  let changed = false;
  const lines: DayDistrictRecord[] = [];
  campaign.districts.forEach((info, k) => {
    if (!info.open) return;
    const rating = campaign.rating[k] as { misses: number; noUpgrade: number };
    const c = byDistrict[k] ?? emptyCounts();
    const d = decideStar(info.star, rating.misses, rating.noUpgrade, c, withoutEvents?.[k]);
    lines.push({
      district: k,
      kind: d.kind,
      fromStar: info.star,
      star: d.star,
      n: c.n,
      onTime: c.onTime,
      cancelled: c.cancelled,
      onTimePct: pct(c.onTime, c.n),
      cancelPct: pct(c.cancelled, c.n),
      needOnTimePct: d.needOnTimePct,
      needCancelPct: d.needCancelPct,
      newShops: [],
    });
    if (d.star !== info.star) changed = true;
    info.star = d.star;
    rating.misses = d.misses;
    rating.noUpgrade = d.noUpgrade;
  });
  if (changed) {
    // 升星的片区里到了开张星级的店开张，掉星时已经开张的店不关。订单量的倍数从这一刻起（新的一天）用新的星级
    refreshShops(state);
    for (const line of lines) {
      if (line.kind !== 'starUp') continue;
      mapForCity(state.config.city).shops.forEach((shop, i) => {
        if (shop.district === line.district && !shopsBefore[i] && campaign.shopOpen[i] === true) line.newShops.push(newShopAt(i, state.config.city));
      });
    }
  }

  // 今天的高峰里判过目标的场数，和其中全部达标的场数
  const peaksOfDay = campaign.peaks.filter((p) => p.day === day);
  const notice = eventSchedule(state)?.tomorrow;
  const record: DayRecord = {
    day,
    step: state.step,
    ...counts,
    income: campaign.income[day] ?? 0,
    districts: lines,
    peaksJudged: peaksOfDay.filter((p) => p.cleared !== null).length,
    peaksCleared: peaksOfDay.filter((p) => p.cleared === true).length,
    busy: takeDayBusy(state), // 读出当天各时刻的占用，并把当天的计数清零
    effects: settleEffects(state), // 购买改装之后的几次日结里，写这项改装对应的指标现在的数值和不购买时的数值
    business: settleBusiness(state, day),
    ...(notice?.day === day + 1 ? { businessNotice: notice } : {}),
  };
  campaign.days.push(record);
  settleOperatingWeekDay(state, day, record.business);
  recordDistrictActivityPeaks(state, day, peakRecord(state, day, 'evening'));
  recordServiceDay(campaign, record, state.config.city);

  // 靠日结判断的开放项。便签随开放项一起放出，顺序是：调度台、价签、写字楼区
  if (day >= UNLOCKS_V1.selectLatestDay) unlock(state, 'selectColumn');
  refreshUnlocks(state);
  for (const rule of showRules(state.config.city)) {
    const from = campaign.districts[rule.after];
    const key = showKeyOf(rule.district);
    if (from !== undefined && key !== null && from.open && from.star >= rule.star) unlock(state, key);
  }
  const roundtrip = campaign.districts[UNLOCKS_V1.roundtripDistrict];
  if (roundtrip !== undefined && roundtrip.open && roundtrip.star >= UNLOCKS_V1.roundtripStar) unlock(state, 'roundtrip');
  if (prioDistrictOpens(state, byDistrict)) unlock(state, 'prioDistrict');

  if (campaign.ending === null && campaign.districts.slice(0, endingDistrictCount(state)).every((d) => d.open && d.star >= endingStar(state.config.city))) {
    campaign.ending = { step: state.step, days: day + 1, orders: campaign.delivered };
  }
  expandSouthMarket(state);
  expandEastStation(state);
  offerDailyReward(state, day);
  judgeHandbookDay(state, record); // 成就：看日结之后的局面，只写 campaign.handbook
  return record;
}

/**
 * 「{片区}优先」的条件：写字楼区连续两次日结没有升星，并且它最近两天的准时率比其他开通片区合在一起的最近两天准时率低 20 个百分点以上。
 * 「以上」按不小于算。写字楼区或其他片区最近两天没有完成的订单时，没法比，不算。
 */
function prioDistrictOpens(state: SimState, byDistrict: readonly ResultCounts[]): boolean {
  const campaign = state.campaign;
  if (campaign === null) return false;
  const k = UNLOCKS_V1.prioDistrict;
  const info = campaign.districts[k];
  const rating = campaign.rating[k];
  if (info === undefined || rating === undefined || !info.open || rating.noUpgrade < UNLOCKS_V1.prioNoUpgrade) return false;
  const office = byDistrict[k] ?? emptyCounts();
  const others = emptyCounts();
  campaign.districts.forEach((d, j) => {
    if (j === k || !d.open) return;
    const c = byDistrict[j] ?? emptyCounts();
    others.n += c.n;
    others.onTime += c.onTime;
  });
  if (office.n === 0 || others.n === 0) return false;
  // 其他片区的准时率 others.onTime / others.n 减去写字楼区的 office.onTime / office.n，不小于 gap / 100
  return 100 * (others.onTime * office.n - office.onTime * others.n) >= UNLOCKS_V1.prioGapPoints * others.n * office.n;
}
