// 原城新开经营档的前几天。只有带 campaign.earlyDays 的局按这里的规则走，没有这个字段的局逐步结果不受影响。
// 做三件事：
// 1 开局站点的停机位补到内容表的数，补上的停机位不算买来的
// 2 价签在资金够买第一架无人机时就开放，最晚等到内容表给定的那场高峰小结，判断在 unlocks.ts 的 refreshUnlocks
// 3 前几天老街的随机订单有下限：按当天进度应当到的单数多于实际到的单数时补一单，补单在 arrivals.ts
// 数在内容表 content/early_days_v1.ts。
import { EARLY_DAYS_V1 } from '../../content/early_days_v1.ts';
import { DT } from '../constants.ts';
import { interpolateCurve } from '../systems/curve.ts';
import type { CampaignState, EarlyDays, SimState } from '../types.ts';

/**
 * 游戏日 day 的下限。内容表给了固定值的日子直接取固定值。其余日子看前一天日结里老街有没有升星：
 * 升了星，取前一天来单数的倍数（不超过上限，但至少比前一天多一单）。没升星返回 0，不给已经忙不过来的玩家加单。
 * 内容表没有排到的日子返回 0。
 */
function dayFloor(campaign: CampaignState, day: number): number {
  const row = EARLY_DAYS_V1.floors[day];
  if (row === undefined) return 0;
  if (row.base > 0) return row.base;
  const last = campaign.days[day - 1];
  if (last === undefined || !last.districts.some((line) => line.district === 0 && line.kind === 'starUp')) return 0;
  // 先减一个极小的数再向上取整，免得 1.1 × 40 算成 44.000000000000007 后取到 45
  return Math.max(last.ordered + 1, Math.min(Math.ceil(row.growth * last.ordered - 1e-9), row.cap));
}

/** 游戏日 day 到天内第 tickOfDay 步时，应当完成下限的几成。内容表没有排到的日子为 0。 */
export function earlyPace(day: number, tickOfDay: number): number {
  const row = EARLY_DAYS_V1.floors[day];
  if (row === undefined) return 0;
  return interpolateCurve(row.pace.map((point) => point[0]), row.pace.map((point) => point[1]), tickOfDay * DT);
}

/** 换到游戏日 day：计数清零，定下这一天的下限，开始计数时的进度取 0。第 day - 1 天的日结要已经做完。 */
export function startEarlyDay(campaign: CampaignState, early: EarlyDays, day: number): void {
  early.day = day;
  early.orders = 0;
  early.floor = dayFloor(campaign, day);
  early.from = 0;
}

/** 按天内第 tickOfDay 步的进度，这一天老街应当到的随机订单数。 */
export function earlyOrderTarget(early: EarlyDays, tickOfDay: number): number {
  // 加一个极小的数再向下取整，免得 10 × (0.7 - 0.4) 这样的乘积因为浮点误差少一单
  return Math.floor(early.floor * (earlyPace(early.day, tickOfDay) - early.from) + 1e-9);
}

/**
 * 新开局时调用一次：记下这一局按前几天的规则走，开局站点的停机位补到内容表的数。已经带这项的局面和沙盒不动。
 * 只在开局的步调用。是不是原城由调用方判断。
 */
export function openEarlyDays(state: SimState): void {
  const campaign = state.campaign;
  if (campaign === null || campaign.earlyDays !== undefined) return;
  const early: EarlyDays = { day: 0, orders: 0, floor: 0, from: 0 };
  startEarlyDay(campaign, early, 0);
  campaign.earlyDays = early;
  // 补停机位的做法同 buyBay，只是不记进 campaign.stations 的 bays，所以不能退
  const home = state.stations[0];
  if (home !== undefined && home.bays < EARLY_DAYS_V1.startBays) home.bays = EARLY_DAYS_V1.startBays;
}

/** 这一局按前几天的规则走，并且价签还没有开放。 */
export function earlyTagsPending(state: SimState): boolean {
  const campaign = state.campaign;
  return campaign !== null && campaign.earlyDays !== undefined && campaign.unlocks.priceTags < 0;
}
