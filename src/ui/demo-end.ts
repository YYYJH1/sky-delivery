// 试玩版在哪里结束，结束页的小票上写什么。纯函数，不碰 DOM，页面、自动玩家和测试用同一个判断。
// 写字楼区开通和第二座常规站建成两件事都做到以后，再经营 DEMO_EXTRA_DAYS 个游戏日，那一天的日结是试玩的最后一次。
import { STR, districtName, fmt } from '../content/strings.ts';
import type { DistrictIndex } from '../content/strings.ts';
import { DISTRICT_OFFICE, dayOf, isLandingPad, isOriginalCity } from '../core/index.ts';
import type { SimState } from '../core/index.ts';

/** 结束时至少要有几座常规站，开局那座也算。 */
const STATIONS = 2;
/** 两件事做到以后再经营几个游戏日。0 是做到的那天日结就结束。 */
export const DEMO_EXTRA_DAYS = 1;

/** 到第 through 个游戏日（从 0 数起）为止，写字楼区已经开通，第二座常规站也已经建成。 */
function goalsMet(state: SimState, through: number): boolean {
  const { campaign } = state;
  if (campaign === null || !isOriginalCity(state.config.city)) return false;
  if (campaign.districts[DISTRICT_OFFICE]?.open !== true || (campaign.business.officeOpenedDay ?? 0) > through) return false;
  const built = state.stations.filter((station) =>
    !station.removed && !isLandingPad(state, station.id) && (campaign.stations[station.id]?.built.day ?? 0) <= through);
  return built.length >= STATIONS;
}

/**
 * 最近一次日结是不是试玩的最后一次。日结之后才开通或建成的记在下一天，
 * 所以这一局停在日结的那一步之后，再读出来判断，结果不变。
 */
export function demoFinished(state: SimState): boolean {
  const last = state.campaign?.days.at(-1);
  return last !== undefined && goalsMet(state, last.day - DEMO_EXTRA_DAYS);
}

/** 今天是不是试玩的最后一天。从早上起到结束的那次日结之前都是，不在当天中间才变。 */
export function demoLastDay(state: SimState): boolean {
  return goalsMet(state, dayOf(state.step) - DEMO_EXTRA_DAYS) && !demoFinished(state);
}

/** 结束页小票上的内容：经营了几天，送达和取消各几单，准时率，已开通的片区和各自的星级。 */
export interface DemoEndView {
  readonly days: string;
  readonly orders: string;
  readonly onTime: string;
  readonly districts: readonly { readonly name: string; readonly star: number }[];
}

/**
 * 结束页的小票。试玩还没有结束时为 null。单数和准时率是这一局全部日结记录的合计，
 * 准时率的分母是完成的单数，取消的也算在内，下取整。一单也没有完成时写 0。
 * 送达、取消和准时率写在一起，玩家自己能算出这个数。
 */
export function demoEndView(state: SimState): DemoEndView | null {
  const { campaign } = state;
  if (campaign === null || !demoFinished(state)) return null;
  let onTime = 0;
  let late = 0;
  let cancelled = 0;
  for (const day of campaign.days) {
    onTime += day.onTime;
    late += day.late;
    cancelled += day.cancelled;
  }
  const resolved = onTime + late + cancelled;
  return {
    days: fmt(STR.demo.end.days, { days: campaign.days.length }),
    orders: fmt(STR.demo.end.orders, { orders: onTime + late, cancelled }),
    onTime: fmt(STR.demo.end.onTime, { rate: resolved === 0 ? 0 : Math.floor((100 * onTime) / resolved) }),
    districts: campaign.districts.flatMap((district, index) =>
      district.open ? [{ name: districtName(index as DistrictIndex, state.config.city), star: district.star }] : []),
  };
}
