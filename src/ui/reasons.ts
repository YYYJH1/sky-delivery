// 命令失败的原因代码到词表的对照。核心返回英文的原因代码，界面按这张表去词表 STR.reasons 里取提示。
// 正常操作碰不到的代码统一对到词表的 generic，见 REASON_KEYS 里的注释。
// 纯函数，不碰 DOM 和状态。
import type { CityId } from '../content/cities_v1.ts';
import { CARGO_V1 } from '../content/cargo_v1.ts';
import { DEMO } from '../content/edition.ts';
import { EARLY_DAYS_V1 } from '../content/early_days_v1.ts';
import { UNLOCKS_V1 } from '../content/unlocks_v1.ts';
import { DISTRICTS, districtName, reasonText, starNumeral } from '../content/strings.ts';
import type { DistrictIndex, ReasonKey } from '../content/strings.ts';
import { earlyTagsPending, isOriginalCity, landingPadLimit, maxStationsOf, quoteCommand, showRules, stationBayCap, mapForCity } from '../core/index.ts';
import type { Command, CommandFailure, SimState } from '../core/index.ts';

/** 词表里正常操作碰不到的原因共用的一条。 */
export const GENERIC_REASON = 'generic';

/**
 * 核心的每个原因代码对应词表的哪一条。键的类型是 CommandFailure，核心加了新的代码，这里不补就会类型报错。
 * noFreeBay 和 fleetFull 对应两条文字，按屋顶是否已经放满选。priceTagsLocked 也有两条，按这一局的价签在哪一刻开放选。见 failureText。
 * 最后一组是正常操作碰不到的代码：界面只会发出核心认得的命令，它们出现说明界面有错，统一显示 generic。
 */
export const REASON_KEYS: Readonly<Record<CommandFailure, ReasonKey>> = {
  notEnoughMoney: 'notEnoughMoney',
  noFreeBay: 'noFreeBay',
  fleetFull: 'noFreeBay',
  bayTotalFull: 'bayTotalFull',
  bayLimit: 'bayLimitReached',
  stationLimit: 'stationLimitReached',
  landingPadLimit: 'landingPadLimitReached',
  roofTaken: 'rooftopTaken',
  districtClosed: 'districtClosed',
  needStars: 'needThreeStars',
  needTwoStations: 'needTwoStations',
  mechanicUnavailable: 'mechanicUnavailable',
  mechanicRequired: 'mechanicRequired',
  procurementUnavailable: 'procurementUnavailable',
  procurementRequired: 'procurementRequired',
  procurementTargetInvalid: 'procurementTargetInvalid',
  procurementReserveInvalid: 'procurementReserveInvalid',
  milestoneRewardUnavailable: 'milestoneRewardUnavailable',
  dispatcherUnavailable: 'dispatcherUnavailable',
  dispatchPlanInvalid: 'dispatchPlanInvalid',
  neighborhoodLocked: 'neighborhoodLocked',
  decorationLocked: 'decorationLocked',
  upgradeLevelLocked: 'upgradeLevelLocked',
  alreadyOwned: 'alreadyOwned',
  notBoughtToday: 'refundOnlyToday',
  droneBusy: 'droneBusy',
  baysInUse: 'bayInUse',
  stationNotEmpty: 'stationDronesAway',
  groundNodeTaken: 'groundNodeTaken',
  groundStationLimit: 'groundStationLimit',
  vehicleSlotsFull: 'vehicleSlotsFull',
  vehicleBusy: 'vehicleBusy',
  groundStationHasVehicles: 'groundStationHasVehicles',
  transferSpotTaken: 'transferSpotTaken',
  transferStationLimit: 'transferStationLimit',
  transferBusy: 'transferBusy',
  transferNeeded: 'transferNeeded',
  priceTagsLocked: 'priceTagsLocked',
  doubleBoxLocked: 'doubleBoxLocked',
  postEndingLocked: 'postEndingLocked',
  needDoubleBox: 'needDoubleBox',
  roofNotNearby: 'roofNotNearby',
  districtHidden: 'districtHidden',
  officePreparing: 'officePreparing',
  ruleLocked: 'ruleLocked',
  orderNotWaiting: 'orderNotWaiting',
  gateMax: 'gateMax',
  alreadyOpen: 'alreadyOpen',
  noForecastCharge: 'noForecastCharge',
  businessTierLocked: 'businessTierLocked',
  businessSpecialistLocked: 'businessSpecialistLocked',
  largeOrderUnavailable: 'largeOrderUnavailable',
  businessNotSigned: 'businessNotSigned',
  businessSlotsFull: 'businessSlotsFull',
  businessUnavailable: 'businessUnavailable',
  businessShopsClosed: 'businessShopsClosed',
  businessTrialPending: 'businessTrialPending',
  businessChangePending: 'businessChangePending',
  operatingWeekUnavailable: 'operatingWeekUnavailable',
  operatingWeekActive: 'operatingWeekActive',
  weekSupportLocked: 'weekSupportLocked',
  weekSupportInvalid: 'weekSupportInvalid',
  weekMealLocked: 'weekMealLocked',
  weekMealInvalid: 'weekMealInvalid',
  southMarketFairUnavailable: 'southMarketFairUnavailable',
  districtActivityUnavailable: 'districtActivityUnavailable',
  dailyRewardUnavailable: 'dailyRewardUnavailable',
  cargoUnavailable: GENERIC_REASON,
  noRuleSets: GENERIC_REASON,
  alreadyRefunded: GENERIC_REASON,
  unknownTarget: GENERIC_REASON,
  unknownCommand: GENERIC_REASON,
  notCampaign: GENERIC_REASON,
  unknownRule: GENERIC_REASON,
};

/** 取提示文字时要用到的数。 */
export interface FailureContext {
  /** 还差多少钱，余额不够时用。 */
  readonly shortfall?: number;
  /** 屋顶的停机位上限，或者站数上限。 */
  readonly limit?: number;
  /** 这座站的屋顶是不是已经放满了停机位：没有空停机位时选哪一条文字。 */
  readonly roofFull?: boolean;
  /** 片区序号，片区没开通时用。 */
  readonly district?: number;
  readonly city?: CityId;
  /** 一笔钱的数，价签还没开放时写要攒到多少，取自内容表。 */
  readonly amount?: number;
  /** 原城新开的局：资金达到 amount 就开放价签，不等第一次日结。 */
  readonly early?: boolean;
  /** 买货运无人机要空着几个停机位。给了它，没有空停机位的原因写成「货运无人机需要 N 个空闲停机位」。 */
  readonly cargoBays?: number;
}

function need(value: number | undefined, name: string): number {
  if (value === undefined) throw new Error(`ui: failure text needs ${name}`);
  return value;
}

/** 一个失败原因给玩家看的提示。 */
export function failureText(code: CommandFailure, context: FailureContext = {}): string {
  switch (code) {
    case 'notEnoughMoney':
      return reasonText('notEnoughMoney', { shortfall: need(context.shortfall, 'shortfall') });
    case 'noFreeBay':
    case 'fleetFull':
      // 买货运无人机要空着两个停机位，写要几个，不按屋顶是否放满选句子
      if (context.cargoBays !== undefined) return reasonText('cargoNeedsBays', { count: context.cargoBays });
      // 两条提示：屋顶还能加停机位时让玩家先加，屋顶已经放满时让玩家去别的站
      return context.roofFull === true
        ? reasonText('bayLimitReached', { limit: need(context.limit, 'limit') })
        : reasonText('noFreeBay');
    case 'bayTotalFull':
      // 全城的总数已满。这座站自己可能有空位，所以不按屋顶选句子
      return reasonText('bayTotalFull');
    case 'bayLimit':
      return reasonText('bayLimitReached', { limit: need(context.limit, 'limit') });
    case 'stationLimit':
      return reasonText('stationLimitReached', { limit: need(context.limit, 'limit') });
    case 'landingPadLimit':
      return reasonText('landingPadLimitReached', { limit: need(context.limit, 'limit') });
    case 'districtClosed':
      return reasonText('districtClosed', { district: districtName(need(context.district, 'district') as DistrictIndex, context.city) });
    case 'officePreparing':
      return reasonText('officePreparing');
    case 'needStars': {
      const district = need(context.district, 'district');
      if (DISTRICTS[district - 1] === undefined) throw new RangeError(`ui: district ${String(district)} has no previous district`);
      return reasonText('needThreeStars', { previous: districtName((district - 1) as DistrictIndex, context.city) });
    }
    case 'roofTaken':
      return reasonText('rooftopTaken');
    case 'needTwoStations':
      return reasonText('needTwoStations');
    case 'mechanicUnavailable':
    case 'mechanicRequired':
    case 'procurementUnavailable':
    case 'procurementRequired':
    case 'procurementTargetInvalid':
    case 'procurementReserveInvalid':
    case 'milestoneRewardUnavailable':
    case 'dispatcherUnavailable':
    case 'dispatchPlanInvalid':
    case 'neighborhoodLocked':
    case 'decorationLocked':
    case 'upgradeLevelLocked':
      return reasonText(code);
    case 'groundNodeTaken':
    case 'groundStationLimit':
    case 'vehicleSlotsFull':
    case 'vehicleBusy':
    case 'groundStationHasVehicles':
    case 'transferSpotTaken':
    case 'transferStationLimit':
    case 'transferBusy':
    case 'transferNeeded':
      return reasonText(code);
    case 'alreadyOwned':
      return reasonText('alreadyOwned');
    case 'notBoughtToday':
      return reasonText('refundOnlyToday');
    case 'droneBusy':
      return reasonText('droneBusy');
    case 'baysInUse':
      return reasonText('bayInUse');
    case 'stationNotEmpty':
      return reasonText('stationDronesAway');
    case 'priceTagsLocked':
      return reasonText(context.early === true ? 'priceTagsEarly' : 'priceTagsLocked', { amount: need(context.amount, 'amount') });
    case 'doubleBoxLocked':
    case 'postEndingLocked':
    case 'needDoubleBox':
    case 'roofNotNearby':
      return reasonText(code);
    case 'districtHidden': {
      const district = need(context.district, 'district');
      const show = showRules(context.city).find((s) => s.district === district);
      if (show === undefined && !DEMO) throw new RangeError(`ui: district ${String(district)} has no show condition`);
      // 试玩版没有大学城的显示条件，不说它怎样出现
      if (show === undefined) return reasonText('generic');
      return reasonText('districtHidden', { previous: districtName(show.after as DistrictIndex, context.city), star: starNumeral(show.star) });
    }
    case 'ruleLocked':
      return reasonText('ruleLocked');
    case 'noForecastCharge':
      return reasonText('noForecastCharge');
    case 'orderNotWaiting':
      return reasonText('orderNotWaiting');
    case 'gateMax':
      return reasonText('gateMax');
    case 'alreadyOpen':
      return reasonText('alreadyOpen');
    case 'businessTierLocked':
    case 'businessSpecialistLocked':
    case 'largeOrderUnavailable':
    case 'businessNotSigned':
    case 'businessSlotsFull':
    case 'businessUnavailable':
    case 'businessShopsClosed':
    case 'businessTrialPending':
    case 'businessChangePending':
    case 'operatingWeekUnavailable':
    case 'operatingWeekActive':
    case 'weekSupportLocked':
    case 'weekSupportInvalid':
    case 'weekMealLocked':
    case 'weekMealInvalid':
    case 'southMarketFairUnavailable':
    case 'districtActivityUnavailable':
    case 'dailyRewardUnavailable':
      return reasonText(code);
    case 'cargoUnavailable':
    case 'noRuleSets':
    case 'alreadyRefunded':
    case 'unknownTarget':
    case 'unknownCommand':
    case 'notCampaign':
    case 'unknownRule':
      return reasonText('generic');
  }
}

/** 界面自己检查出来的提示，不是核心返回的原因。目前只有没选中站点一条。 */
export type UiHint = 'noStationSelected';

/** 一条提示的文字：核心的失败原因，或者界面自己的提示。 */
export function hintText(hint: CommandFailure | UiHint, context: FailureContext = {}): string {
  return hint === 'noStationSelected' ? reasonText('noStationSelected') : failureText(hint, context);
}

/** 命令失败之后，从状态里取出提示文字要用的数。命令没有执行，状态没有变。 */
export function failureContext(state: SimState, command: Command, code: CommandFailure): FailureContext {
  const campaign = state.campaign;
  switch (code) {
    case 'notEnoughMoney': {
      const quote = quoteCommand(state, command);
      const money = campaign?.money ?? 0;
      // 余额带小数，向上取整：显示还差 ¥1 就是再有 ¥1 就够了
      return { shortfall: Math.max(1, Math.ceil(quote.price - money)) };
    }
    case 'noFreeBay':
    case 'fleetFull':
    case 'bayLimit': {
      if (command.type !== 'buyDrone' && command.type !== 'buyBay' && command.type !== 'buyCargoDrone') return {};
      const info = campaign?.stations[command.station];
      const station = state.stations[command.station];
      if (info === undefined || station === undefined) return {};
      const limit = stationBayCap(state, station.id);
      return { limit, roofFull: station.bays >= limit, ...(command.type === 'buyCargoDrone' ? { cargoBays: CARGO_V1.bayUnits } : {}) };
    }
    case 'stationLimit':
      return { limit: maxStationsOf(state.config.city) };
    case 'landingPadLimit':
      return { limit: landingPadLimit(state) };
    case 'districtClosed': {
      if (command.type === 'buildGroundStation') {
        const district = state.ground?.rules?.district;
        return district === undefined ? {} : { district, ...(isOriginalCity(state.config.city) ? {} : { city: state.config.city }) };
      }
      if (command.type !== 'buildStation' && command.type !== 'buildLandingPad') return {};
      const roof = mapForCity(state.config.city).roofs[command.roof];
      return roof === undefined ? {} : { district: roof.district, ...(isOriginalCity(state.config.city) ? {} : { city: state.config.city }) };
    }
    case 'needStars':
    case 'districtHidden':
      return command.type === 'openDistrict' ? { district: command.district, ...(isOriginalCity(state.config.city) ? {} : { city: state.config.city }) } : {};
    case 'priceTagsLocked':
      return earlyTagsPending(state) ? { early: true, amount: EARLY_DAYS_V1.tagsAtMoney } : { amount: UNLOCKS_V1.priceTagsBalance };
    default:
      return {};
  }
}
