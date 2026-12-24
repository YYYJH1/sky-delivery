// 解锁：栏、卡、价签和片区什么时候开放。条件在内容表 unlocks_v1.ts 里。
// 每一项在 campaign.unlocks 里记下开放的那一步，-1 表示还没开放。已经开放的不会再锁上，掉星之后也不锁。
// 靠状态本身判断的几项（站数、载量、片区开通、价签、双层货箱、数据员）由 refreshUnlocks 在每步开始时和每个命令之后检查。
// 靠统计判断的几项在各自的时刻检查：日结（settle.ts）和高峰小结（summary.ts）。
import { EARLY_DAYS_V1 } from '../../content/early_days_v1.ts';
import { ECONOMY_V1 } from '../../content/economy_v1.ts';
import { CAMPAIGN_RULES_V1 } from '../../content/rules_v1.ts';
import { UNLOCKS_V1 } from '../../content/unlocks_v1.ts';
import { isOriginalCity } from '../cities.ts';
import { stationCount } from '../systems/stations.ts';
import type { RuleColumn, SimState, TipId, UnlockKey, Unlocks } from '../types.ts';
import { DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET } from '../world.ts';
import { showRules } from './city-rules.ts';
import { eastStationShown, southMarketShown } from './map.ts';
import { splitRuleSets } from './rulesets.ts';
import { pushTip } from './tips.ts';

/**
 * 一张策略卡锁着的原因：campaign.unlocks 里的开放项，或者从现有记录推出来的条件。
 * 推出来的条件不进 campaign.unlocks，因为那一项是状态哈希的一部分，多一个键所有经营状态的哈希都会变。
 */
export type RuleLock = UnlockKey | 'firstBusiness';

/** 全部开放项，按定义的顺序。哈希和打印都按这个顺序。 */
export const UNLOCK_KEYS: readonly UnlockKey[] = [
  'selectColumn',
  'priceTags',
  'doubleBox',
  'dataClerk',
  'poolColumn',
  'zoneColumn',
  'nearestLanding',
  'ruleSets',
  'prioDistrict',
  'roundtrip',
  'showOffice',
  'showCampus',
];

/** 开放的同时出现的便签。 */
const UNLOCK_TIPS: Readonly<Partial<Record<UnlockKey, TipId>>> = {
  selectColumn: 'boardReady',
  priceTags: 'canAddBay',
  dataClerk: 'dataClerk',
  showOffice: 'openOffice',
};

/** 开局的状态：全部没开放。 */
export function lockedUnlocks(): Unlocks {
  return {
    selectColumn: -1,
    priceTags: -1,
    doubleBox: -1,
    dataClerk: -1,
    poolColumn: -1,
    zoneColumn: -1,
    nearestLanding: -1,
    ruleSets: -1,
    prioDistrict: -1,
    roundtrip: -1,
    showOffice: -1,
    showCampus: -1,
  };
}

/** 显示一个片区对应的开放项：写字楼区是 showOffice，大学城是 showCampus。老街开局就显示，没有对应项。 */
export function showKeyOf(district: number): UnlockKey | null {
  return district === 1 ? 'showOffice' : district === 2 ? 'showCampus' : null;
}

/**
 * 片区 district 现在显示出来了没有：地图上画出来，有开通价签。西坡之类开局就显示的片区总是显示。
 * 原城的南岸街市和东站街区另有条件（southMarketShown、eastStationShown）。
 * 其余片区靠 showKeyOf 的开放项判断。没有开放项的片区（山城的山顶景区）按显示条件判断：
 * 条件里的片区开通了，并且到过条件里的星级（取日结记录里出现过的最高星，掉星之后仍然显示）。
 */
export function districtShown(state: SimState, district: number): boolean {
  const campaign = state.campaign;
  if (campaign === null || district === 0) return true;
  if (isOriginalCity(state.config.city)) {
    if (district === DISTRICT_SOUTH_MARKET) return southMarketShown(state);
    if (district === DISTRICT_EAST_STATION) return eastStationShown(state);
  }
  const key = showKeyOf(district);
  if (key !== null) return isUnlocked(state, key);
  const rule = showRules(state.config.city).find((item) => item.district === district);
  const from = rule === undefined ? undefined : campaign.districts[rule.after];
  if (rule === undefined || from === undefined || !from.open) return false;
  return from.star >= rule.star || campaign.days.some((day) =>
    day.districts.some((line) => line.district === rule.after && Math.max(line.star, line.fromStar) >= rule.star));
}

/** 沙盒模式没有解锁这回事，一律当作开放。 */
export function isUnlocked(state: SimState, key: UnlockKey): boolean {
  return state.campaign === null || state.campaign.unlocks[key] >= 0;
}

/** 开放一项，记下现在的步，有对应的便签就同时放出。已经开放的不动。返回是不是这次开放的。 */
export function unlock(state: SimState, key: UnlockKey): boolean {
  const campaign = state.campaign;
  if (campaign === null || campaign.unlocks[key] >= 0) return false;
  campaign.unlocks[key] = state.step;
  const tip = UNLOCK_TIPS[key];
  if (tip !== undefined) pushTip(state, tip);
  return true;
}

/**
 * 检查靠状态本身判断的开放项。每步开始时调用，每个命令执行之后也调用，所以命令的效果马上看得到。
 * - 有两座以上没退回的站：「协同策略」一栏（三张卡同时开放）和就近降落
 * - 载量不小于双层货箱的载量，也就是买了双层货箱：「合单策略」一栏
 * - 开通写字楼区：午晚两套策略，同时把现在的策略分成两套
 * - 开通内容表 UNLOCKS_V1.prioOpensWith 指定的片区（写字楼区）：「{片区}优先」。内容表里这一项是 null 时不在这里开放，由日结判断
 * - 第一次日结之后余额达到内容表 UNLOCKS_V1.priceTagsBalance：价签
 * - 带 campaign.earlyDays 的局（见 early-days.ts）：开局的订单送完以后，资金达到内容表 EARLY_DAYS_V1.tagsAtMoney 时价签就开放，
 *   最晚等到 tagsAfterPeaks 给定的那场高峰小结生成之后，那时不看余额
 * - 价签开放：双层货箱和数据员同时开放。价签已经开放而它们还没开放的旧存档，读档之后的下一次检查也会补开，开放的步取检查的那一步
 *   数据员到岗时放出「数据员已到岗」的便签，推演不收费，所以不看余额
 *   带 campaign.earlyDays 的局例外：双层货箱和数据员等第一次日结之后才开放
 */
export function refreshUnlocks(state: SimState): void {
  const campaign = state.campaign;
  if (campaign === null) return;
  const stations = stationCount(state);
  if (stations >= UNLOCKS_V1.zoneStations) unlock(state, 'zoneColumn');
  if (stations >= ECONOMY_V1.nearestLandingMinStations) unlock(state, 'nearestLanding');
  if (state.capacity >= ECONOMY_V1.doubleBoxCapacity) unlock(state, 'poolColumn');
  if (campaign.districts[UNLOCKS_V1.ruleSetsDistrict]?.open === true) {
    splitRuleSets(state);
    unlock(state, 'ruleSets');
  }
  if (UNLOCKS_V1.prioOpensWith !== null && campaign.districts[UNLOCKS_V1.prioOpensWith]?.open === true) unlock(state, 'prioDistrict');
  const early = campaign.earlyDays;
  if (early !== undefined) {
    const { tagsAtMoney, tagsAfterPeaks } = EARLY_DAYS_V1;
    if (tagsAtMoney > 0 && campaign.opening.done && campaign.money >= tagsAtMoney) unlock(state, 'priceTags');
    if (tagsAfterPeaks > 0 && campaign.peaks.length >= tagsAfterPeaks) unlock(state, 'priceTags');
  }
  if (campaign.days.length >= 1 && campaign.money >= UNLOCKS_V1.priceTagsBalance) unlock(state, 'priceTags');
  // 双层货箱随价签开放：价签出现时就能比较「加停机位和无人机」与「双层货箱」两笔购买。
  // 数据员也随价签到岗：玩家第一次要比较的购买在价签出现之后，推演不收费，资金不足的购买也可以推演
  if (campaign.unlocks.priceTags >= 0 && (early === undefined || campaign.days.length >= 1)) {
    unlock(state, 'doubleBox');
    unlock(state, 'dataClerk');
  }
}

/**
 * 签下的业务已经有过第一天的正式配送：日结记录里有档位不为空的业务行（档位为空的是试单）。
 * 日结记录只增不删，所以这个条件一旦成立就不会再变假，玩家之后结束合约、暂停或档位下调都不影响。
 * 它只读现有记录，不往状态里加任何字段。
 */
export function businessStarted(state: SimState): boolean {
  return state.campaign?.days.some((day) => day.business.some((row) => row.tier !== null)) ?? false;
}

/**
 * 一张策略卡现在是哪一项锁着的，没锁时为 null。界面按它写「未开放」的条件。经营模式的调度台里没有的卡不在这里管，见 ruleOffered。
 * 「调度策略」一栏没开放时整栏都锁着，包括「先到先送」。栏开放之后，「时限优先」随栏开放，
 * 「短程优先」、「收入优先」和三张「{片区}优先」各自有自己的条件。「协同策略」和「合单策略」整栏一起开放。
 * 「收入优先」的条件是 businessStarted，不在 campaign.unlocks 里。
 */
export function ruleLock(state: SimState, column: RuleColumn, id: string): RuleLock | null {
  if (state.campaign === null) return null;
  if (column === 'pool') return isUnlocked(state, 'poolColumn') ? null : 'poolColumn';
  if (column === 'zone') return isUnlocked(state, 'zoneColumn') ? null : 'zoneColumn';
  if (!isUnlocked(state, 'selectColumn')) return 'selectColumn';
  if (id === 'roundtrip') return isUnlocked(state, 'roundtrip') ? null : 'roundtrip';
  if (id === 'income') return businessStarted(state) ? null : 'firstBusiness';
  if (id === 'prioOld' || id === 'prioOffice' || id === 'prioCampus') return isUnlocked(state, 'prioDistrict') ? null : 'prioDistrict';
  return null;
}

/**
 * 这张策略卡在这一局里是不是玩家能选的卡。沙盒模式的卡都能选。
 * 经营模式只有内容表 CAMPAIGN_RULES_V1 列出的，注册表里别的卡（例如「单独配送」）玩家选不到，也不会开放。
 */
export function ruleOffered(state: SimState, column: RuleColumn, id: string): boolean {
  return state.campaign === null || CAMPAIGN_RULES_V1[column].includes(id);
}

/** 这张策略卡能不能选：经营模式里要在内容表里，并且它所在的栏和它自己的开放条件都满足。 */
export function ruleOpen(state: SimState, column: RuleColumn, id: string): boolean {
  return ruleOffered(state, column, id) && ruleLock(state, column, id) === null;
}
