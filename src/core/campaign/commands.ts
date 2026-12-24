// 经营模式里玩家的命令：建站、添飞机（普通无人机和货运无人机）、加停机位、升级起降口、双层货箱、就近降落（买下，以及买下之后的开关）、开通片区、
// 换策略卡、点击订单插队、便签标记已读、数据员的推演（扣一次推演次数），地面配送（建车库、买车、换派单方式），建充电站，以及当天原价退回。
// 起降口升级、双层货箱、就近降落三种购买成功时，另记一条效果跟踪（effects.ts），购买之后的日结里写这项改装的指标现在的数值和不购买时的数值。
// 不购买时的数来自会话层里的副本（src/app/twins.ts），核心只记跟踪。
// 命令在两步之间生效。每个命令先检查条件，不满足时不执行，状态一点不变，返回一个英文的原因代码，界面按代码查词表。
// 价签、双层货箱、片区的显示、调度台的栏和卡都有开放条件（见 unlocks.ts），没开放时命令失败。
// 经营模式的调度台只有内容表 rules_v1 列出的卡，换成表外的卡（例如「单独配送」）同样失败，原因也是 ruleLocked。
// quoteCommand 是只读的，返回某个命令现在的价格和能不能执行，给界面的价签用。
import { BUSINESS_EXPANSION_V1, BUSINESS_LINES, GROUP_MEAL_LINE } from '../../content/business_v1.ts';
import { CARGO_V1 } from '../../content/cargo_v1.ts';
import { ECONOMY_V1 } from '../../content/economy_v1.ts';
import { FLEET_UPGRADES_V1 } from '../../content/fleet_upgrades_v1.ts';
import { LANDING_PADS_V1 } from '../../content/landing_pads_v1.ts';
import { AIR_PICKUP_PRICE, EXTENSION_TRAITS, TRIPLE_BOX_CAPACITY, TRIPLE_BOX_PRICE } from '../../content/postgame_upgrades_v1.ts';
import { isOriginalCity, mapForCity } from '../cities.ts';
import { PROCUREMENT_V1 } from '../../content/procurement_v1.ts';
import { DAY_STEPS, DroneState, OrderStatus, STEPS_PER_SECOND } from '../constants.ts';
import { hasRule } from '../dispatch/registry.ts';
import { VehicleState } from '../ground/constants.ts';
import { isGroundDispatchMode } from '../ground/vehicles.ts';
import type { GroundDispatchMode } from '../ground/types.ts';
import { fleetBatteryCapacity, fleetUpgradeLevel, mechanicAvailable, setHandlingFactor } from '../equipment.ts';
import { bayUnits, cargoAvailable, droneBayUnits, fleetBayUnits, makeDrone } from '../fleet-kinds.ts';
import { prioritizeOrder, setRules } from '../state.ts';
import { reserveInFlightLandings } from '../systems/drones.ts';
import { nearestStation, orderById } from '../systems/orders.ts';
import { bayCount, fleetOf, inboundTo, stationCount } from '../systems/stations.ts';
import type { PeakName } from '../systems/schedule.ts';
import type { Decoration } from '../types.ts';
import type { CampaignState, CampaignStation, DailyReward, DispatchPlan, DistrictActivityCrew, DistrictActivityDistrict, DistrictActivityMode, Drone, EastTrain, MilestoneReward, OperatingWeekMealMode, Order, RuleColumn, RuleSet, SimState, SouthMarketFairSlot, Station, TipId, WeekCommission, WeekendMarketPlan } from '../types.ts';
import { DISTRICT_CAMPUS, DISTRICT_EAST_STATION, DISTRICT_OFFICE, DISTRICT_SOUTH_MARKET } from '../world.ts';
import { activateBusinessContract, allowsTrialAutoSign, businessHasShops, businessMaxTier, businessReservedSlots, businessSlotLimit, largeOrderExpiresDay, openLargeOrderOffer, recordBusinessStation } from './business.ts';
import { canChooseReward, chooseRewardCard } from './daily-reward.ts';
import { watchPurchase } from './effects.ts';
import { DISTRICT_ACTIVITIES, graduationOffer, graduationSplit, isGraduation, districtActivityDonors, districtActivityOffer, reservesDistrictActivityCrew } from './district-activities.ts';
import { groundStationAt, groundStationCount, vehiclesOf } from './ground.ts';
import { transferNeeded } from '../transfer/plan.ts';
import { transferStationAt, transferStationCount, transferUsers } from '../transfer/stations.ts';
import { applyDispatcher, createDispatcher, DISPATCHER_PRICE, DISPATCH_BACKLOG_MAX, dispatcherAvailable, dispatchPeriodAt } from './dispatcher.ts';
import { districtOpenPrice } from './city-rules.ts';
import { isLandingPad, landingPadCount, landingPadLimit, landingPadMerchants, landingPadPrice, regularStationCount, regularStationSlots, stationBayCap, stationPriceCount } from './landing-pads.ts';
import { eastStationShown, refreshShops, southMarketShown } from './map.ts';
import { officePreparationUntilDay } from './opening.ts';
import { nextOperatingWeek, operatingWeekAvailable, operatingWeekDonorDrones, operatingWeekFocus, operatingWeekMealEditDay, operatingWeekMealPlan, operatingWeekSupportEditDay, weekCommissions, OPERATING_WEEK_DAYS } from './operating-week.ts';
import { batteryPrice, bayPrice, cargoPrice, doubleBoxPrice, dronePrice, fleetUpgradePrice, gatePrice, gateUpgradesTotal, mechanicPrice, nearestLandingPrice, stationPrice } from './prices.ts';
import { campusOpeningBudget, procurementAvailable, specialistHiringBudget } from './procurement.ts';
import { applyServiceReward, milestoneOptions } from './progress.ts';
import { DECORATIONS, canDecorate, isAnniversaryDecoration, decorationsAvailable, neighborhoodAvailable } from './neighborhood.ts';
import { isHandbookDecoration } from './handbook.ts';
import { extensionRoof, nearbyRoof, roofExtensionPrice } from './roof-extensions.ts';
import { autoPoolAfterDoubleBox, ruleSetInForce } from './rulesets.ts';
import { WEEKEND_MARKET, festivalMarketOffer, southMarketFairOffer, weekendMarketOffer } from './south-market-fair.ts';
import { districtShown, isUnlocked, refreshUnlocks, ruleOpen, showKeyOf, unlock } from './unlocks.ts';

export type Command =
  | { type: 'buildStation'; roof: number }
  | { type: 'buildLandingPad'; roof: number }
  | { type: 'extendStation'; station: number; roof: number }
  | { type: 'buyDrone'; station: number }
  | { type: 'buyCargoDrone'; station: number } // 货运无人机：占两个停机位，航程长、载量大、速度慢，开放与否见 cargoAvailable
  | { type: 'buyBay'; station: number }
  | { type: 'upgradeGate'; station: number }
  | { type: 'buyDoubleBox' }
  | { type: 'buyTripleBox' }
  | { type: 'buyAirPickup' } // 结局之后的改装：送完单的无人机在回站路上也能接单
  | { type: 'setAirPickup'; on: boolean } // 买下返程接单之后，随时免费开启或关闭
  | { type: 'buyNearestLanding' }
  | { type: 'setNearestLanding'; on: boolean } // 买下就近降落之后，随时免费开启或关闭
  | { type: 'openDistrict'; district: number }
  | { type: 'buildGroundStation'; node: number } // 在地面路网的路口建车库，路口取自城市内容表里的可建路口
  | { type: 'buyVehicle'; station: number } // 给一座车库买一辆车，station 是车库的编号
  | { type: 'setGroundDispatchMode'; mode: GroundDispatchMode } // 车和无人机的派单方式，免费，随时可换
  | { type: 'buildTransferStation'; spot: number } // 在充电站的候选位置建一座充电站，spot 是候选位置的下标（城市内容表 transfer.spots）
  | { type: 'setRules'; rules: Partial<RuleSet>; peak?: PeakName } // 开通写字楼区之后，peak 指定改午高峰还是晚高峰的一套，不写就改现在生效的那一套
  | { type: 'prioritizeOrder'; order: number }
  | { type: 'readTip'; tip: TipId; step?: number }
  | { type: 'retryBusinessTrial'; line: number; signAfterTrial?: boolean }
  | { type: 'signBusiness'; line: number; shop?: number }
  | { type: 'setBusinessShop'; line: number; shop: number }
  | { type: 'setBusinessTier'; line: number; tier: number }
  | { type: 'setBusinessPaused'; line: number; paused: boolean }
  | { type: 'endBusiness'; line: number }
  | { type: 'hireBusinessSpecialist' }
  | { type: 'acceptLargeOrder'; offerDay?: number }
  | { type: 'bookSouthMarketFair'; day: number; slot: SouthMarketFairSlot; weekend?: WeekendMarketPlan }
  | { type: 'bookDistrictActivity'; district: DistrictActivityDistrict; day: number; mode: DistrictActivityMode; donor?: { station: number; count: 1 | 2; train?: EastTrain } }
  | { type: 'useForecast' } // 数据员的推演：免费，扣一次推演次数。推演本身在应用层算，不改模拟，也不做给小结对照的副本
  | { type: 'hireMechanic' }
  | { type: 'upgradeFlightSpeed'; level: number }
  | { type: 'upgradeHandling'; level: number }
  | { type: 'upgradeBattery' }
  | { type: 'hireProcurement' }
  | { type: 'setProcurementTarget'; station: number; bays: number; drones: number }
  | { type: 'setProcurementReserve'; reserve: number }
  | { type: 'setProcurementCampusReserve'; enabled: boolean }
  | { type: 'setProcurementSpecialistReserve'; enabled: boolean }
  | { type: 'claimMilestoneReward'; milestone: string; reward: MilestoneReward }
  | { type: 'hireDispatcher' }
  | { type: 'setDispatchPlan'; period: number; plan: DispatchPlan }
  | { type: 'resumeDispatchPlan' }
  | { type: 'startOperatingWeek'; commission?: WeekCommission; autoSplit?: boolean }
  | { type: 'setWeekSupport'; station: number | null; district: number; count: 1 | 2; peak: PeakName }
  | { type: 'skipWeekActivity' }
  | { type: 'setWeekMealPlan'; mode: OperatingWeekMealMode }
  | { type: 'enableRegulars' }
  | { type: 'decorateStation'; station: number; decoration: Decoration }
  | { type: 'chooseDailyReward'; card: number } // 日结二选一：挑第 card 张奖励卡，午高峰开始之前可以改
  | { type: 'refundDrone'; drone: number }
  | { type: 'refundBay'; station: number }
  | { type: 'refundStation'; station: number }
  | { type: 'refundVehicle'; vehicle: number }
  | { type: 'refundGroundStation'; station: number }
  | { type: 'refundTransferStation'; station: number };

export type CommandType = Command['type'];

/** 命令失败的原因代码。界面按代码查词表，核心里不写中文。 */
export type CommandFailure =
  | 'notCampaign' // 不是经营模式
  | 'unknownCommand' // 没有这种命令
  | 'unknownTarget' // 屋顶、站、飞机、片区、订单、便签或午晚两套里的一套不存在
  | 'districtClosed' // 屋顶所在的片区还没开通
  | 'roofTaken' // 屋顶上已经有站
  | 'stationLimit' // 站数已到上限
  | 'landingPadLimit'
  | 'fleetFull' // 这座站的飞机数已等于停机位数
  | 'noFreeBay' // 这座站没有空着的停机位（占用的和预约降落的已经占满）
  | 'bayTotalFull' // 全城的飞机占的停机位数加上这架要占的已经超过停机位总数。开过就近降落时，这座站自己有空位也可能碰到
  | 'cargoUnavailable' // 这座城市还没有开放货运无人机
  | 'bayLimit' // 停机位数已到屋顶的上限
  | 'gateMax' // 起降口已是最高级
  | 'alreadyOwned' // 双层货箱或就近降落已经买过，就近降落关着时也算买过
  | 'needTwoStations' // 就近降落需要两座以上的站
  | 'alreadyOpen' // 片区已经开通
  | 'needStars' // 上一个片区还没达到三星
  | 'unknownRule' // 策略卡不存在
  | 'orderNotWaiting' // 订单不是等待派单的状态，或者已经点击过
  | 'alreadyRefunded' // 这架飞机或这座站已经退回
  | 'notBoughtToday' // 不是当天买的，或者是开局自带的，不能退
  | 'droneBusy' // 飞机不在停机位上，或手上有任务
  | 'baysInUse' // 退回之后停机位数会小于飞机数或占用数，或者停机位总数会小于飞机总数
  | 'stationNotEmpty' // 这座站还有飞机，先把飞机退掉
  | 'groundNodeTaken' // 这个路口已经有车库
  | 'groundStationLimit' // 车库数已到上限
  | 'vehicleSlotsFull' // 这座车库的车位已满
  | 'vehicleBusy' // 车不在站里，或手上有任务
  | 'groundStationHasVehicles' // 这座车库还有车，先把车退掉
  | 'transferSpotTaken' // 这个候选位置已经有充电站
  | 'transferStationLimit' // 充电站数已到上限
  | 'transferBusy' // 有飞机正在飞往、排队或充电，这座充电站现在退不了
  | 'transferNeeded' // 有飞机在送远途的路线，送完要靠这座充电站充电，现在退不了
  | 'notEnoughMoney' // 余额不够
  | 'priceTagsLocked' // 价签还没开放：第一次日结之后余额达到内容表里的数才开放。带 campaign.earlyDays 的局更早，见 unlocks.ts 的 refreshUnlocks
  | 'doubleBoxLocked' // 双层货箱还没开放：带 campaign.earlyDays 的局价签在资金够买第一架无人机时开放，双层货箱等第一次日结。别的局里它随价签开放，遇不到
  | 'postEndingLocked'
  | 'needDoubleBox'
  | 'roofNotNearby'
  | 'districtHidden' // 这个片区还没显示：内容表 UNLOCKS_V1.show 里显示它的条件还没达到过
  | 'officePreparing' // 原城写字楼区在显示的下一个游戏日才可开通
  | 'ruleLocked' // 这一栏或这张策略卡还没开放，或者经营模式的调度台里没有这张卡。开关就近降落（飞完回哪的规则）时，还没有买下就近降落也是这个原因。使用推演时，数据员还没到岗也是这个原因
  | 'noRuleSets' // 还没有分成午晚两套（开通写字楼区之前），不能指定改哪一套
  | 'noForecastCharge' // 推演次数不足，已经用完
  | 'businessUnavailable'
  | 'businessShopsClosed'
  | 'businessTrialPending'
  | 'businessChangePending'
  | 'businessNotSigned'
  | 'businessSlotsFull'
  | 'businessTierLocked'
  | 'businessSpecialistLocked'
  | 'largeOrderUnavailable'
  | 'southMarketFairUnavailable'
  | 'districtActivityUnavailable'
  | 'mechanicUnavailable'
  | 'mechanicRequired'
  | 'upgradeLevelLocked'
  | 'procurementUnavailable'
  | 'procurementRequired'
  | 'procurementTargetInvalid'
  | 'milestoneRewardUnavailable'
  | 'dispatcherUnavailable'
  | 'dispatchPlanInvalid'
  | 'operatingWeekUnavailable'
  | 'operatingWeekActive'
  | 'weekSupportLocked'
  | 'weekSupportInvalid'
  | 'weekMealLocked'
  | 'weekMealInvalid'
  | 'neighborhoodLocked'
  | 'decorationLocked'
  | 'dailyRewardUnavailable' // 没有可挑的奖励卡，或者午高峰已经开始，选择已经生效
  | 'procurementReserveInvalid';

export type CommandResult = { ok: true; id: number } | { ok: false; reason: CommandFailure };

export type PriceKind = 'buy' | 'refund' | 'free';

export interface CommandQuote {
  ok: boolean;
  reason: CommandFailure | null;
  kind: PriceKind; // 买、退回，或不收费
  price: number; // 买的价格，或退回的金额。不收费的命令为 0。条件不满足时也尽量给出价格，供价签显示
}

interface Plan {
  kind: PriceKind;
  price: number;
  /** 执行命令，返回新建的站或飞机的编号，没有则返回目标的编号，再没有则为 -1。 */
  run(): number;
}

type Evaluation = { ok: true; plan: Plan } | { ok: false; reason: CommandFailure; kind: PriceKind; price: number };

const COLUMNS: readonly RuleColumn[] = ['select', 'zone', 'pool'];

function fail(reason: CommandFailure, kind: PriceKind = 'free', price = 0): Evaluation {
  return { ok: false, reason, kind, price };
}

/** 改装现在的价格：手里有半价机会时是一半，向上取整。 */
export function upgradePrice(campaign: CampaignState, price: number): number {
  return campaign.progress.rewards.discounts > 0 ? Math.ceil(price / 2) : price;
}

function spendUpgrade(campaign: CampaignState, price: number): void {
  spend(campaign, price);
  if (campaign.progress.rewards.discounts > 0) campaign.progress.rewards.discounts--;
}

function plan(kind: PriceKind, price: number, run: () => number): Evaluation {
  return { ok: true, plan: { kind, price, run } };
}

function gateSteps(level: number): number {
  return Math.max(1, Math.round((ECONOMY_V1.gateSeconds[level - 1] as number) * STEPS_PER_SECOND));
}

function spend(campaign: CampaignState, amount: number): void {
  campaign.money -= amount;
  campaign.spent += amount;
}

function refund(campaign: CampaignState, amount: number): void {
  campaign.money += amount;
  campaign.refunded += amount;
}

/** 站的编号是整数，并且这座站存在、没有退回。 */
function liveStation(state: SimState, id: number): Station | null {
  const s = Number.isInteger(id) ? state.stations[id] : undefined;
  return s === undefined || s.removed ? null : s;
}

/** 站或飞机的编号是整数、存在，但已经退回。 */
function isRefunded(items: readonly { removed: boolean }[], id: number): boolean {
  const item = Number.isInteger(id) ? items[id] : undefined;
  return item !== undefined && item.removed;
}

/** 一座站退停机位之后，停机位数不能小于自己机队占的停机位数，也不能小于占用数加预约降落数。 */
function baysNeeded(state: SimState, s: Station): number {
  return Math.max(fleetBayUnits(state, s.id), s.occupied + inboundTo(state, s.id));
}

/** 新建或退回一座站之后，还在等待派单的订单重新找离店最近的站。已派出的订单是历史，不改。 */
function reassignPendingHomes(state: SimState): void {
  for (const id of state.pending) {
    const order = orderById(state, id) as Order;
    const shop = state.world.merchants[order.merchant] as { x: number; y: number };
    order.home = nearestStation(state, shop.x, shop.y);
  }
}

function evaluate(state: SimState, command: Command): Evaluation {
  const campaign = state.campaign;
  if (campaign === null) return fail('notCampaign');
  const today = Math.floor(state.step / DAY_STEPS);

  switch (command.type) {
    case 'buildStation':
    case 'buildLandingPad': {
      const { city } = state.config;
      const roof = Number.isInteger(command.roof) ? mapForCity(city).roofs[command.roof] : undefined;
      if (roof === undefined || campaign.roofStation[command.roof] === undefined) return fail('unknownTarget', 'buy');
      const pad = command.type === 'buildLandingPad';
      const count = pad ? landingPadCount(state) : stationPriceCount(state, roof.district);
      const price = pad ? landingPadPrice(count, command.roof, city) : stationPrice(count, command.roof, city);
      if (!isUnlocked(state, 'priceTags')) return fail('priceTagsLocked', 'buy', price);
      if (campaign.districts[roof.district]?.open !== true) return fail('districtClosed', 'buy', price);
      if (campaign.roofStation[command.roof] !== -1) return fail('roofTaken', 'buy', price);
      if (pad ? count >= landingPadLimit(state) : regularStationSlots(state, roof.district) === 0) {
        return fail(pad ? 'landingPadLimit' : 'stationLimit', 'buy', price);
      }
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        const id = state.stations.length;
        state.stations.push({
          id,
          x: roof.x,
          y: roof.y,
          bays: pad ? LANDING_PADS_V1.baysAtBuild : ECONOMY_V1.baysAtBuild,
          occupied: 0,
          queue: [],
          gateFree: state.step,
          gateInterval: gateSteps(1),
          removed: false,
        });
        state.stats.landWait.push([]);
        state.stats.bayEmpty.push([]);
        state.stats.bayTotal.push([]);
        campaign.stations.push({ roof: command.roof, gateLevel: 1, built: { day: today, paid: price }, bays: [], ...(pad ? { kind: 'landingPad' as const } : {}) });
        if (!pad) recordBusinessStation(state);
        campaign.roofStation[command.roof] = id;
        spend(campaign, price);
        reassignPendingHomes(state);
        if (pad) watchPurchase(state, 'landingPad', id, null, landingPadMerchants(state, id));
        return id;
      });
    }

    case 'buyDrone': {
      const s = liveStation(state, command.station);
      if (s === null) return fail('unknownTarget', 'buy');
      const price = dronePrice(fleetOf(state, s.id) + 1, state.config.city);
      if (!isUnlocked(state, 'priceTags')) return fail('priceTagsLocked', 'buy', price);
      if (fleetBayUnits(state, s.id) >= s.bays) return fail('fleetFull', 'buy', price);
      if (s.occupied + inboundTo(state, s.id) >= s.bays) return fail('noFreeBay', 'buy', price);
      // 开着就近降落时，飞机落在哪座站就归属哪座站，一座站归属的飞机可以多于它的停机位，所以这座站自己有空位还不够。
      // 全城的飞机占的停机位数已经不少于停机位总数时再买一架，总有一架回站时所有的站都没有空位，只能在上空盘旋，电量会耗尽。
      // 从没买过就近降落的局面里每座站归属的飞机占的停机位数不多于停机位，上面两条都通过时总数一定少于停机位总数，这一条不会拦下任何命令
      if (droneBayUnits(state) >= bayCount(state)) return fail('bayTotalFull', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        const id = state.drones.length;
        state.drones.push({
          id,
          x: s.x,
          y: s.y,
          battery: fleetBatteryCapacity(state),
          home: s.id,
          state: DroneState.Dock,
          station: s.id,
          route: [],
          onboard: [],
          load: 0,
          tx: 0,
          ty: 0,
          tEnd: 0,
          returning: false,
          target: -1,
          queuedAt: 0,
          stranded: false,
          departed: -1,
          removed: false,
          reserve: undefined,
          transfer: undefined,
          farTrip: undefined,
        });
        s.occupied += 1;
        campaign.drones.push({ day: today, paid: price });
        spend(campaign, price);
        return id;
      });
    }

    case 'buyCargoDrone': {
      const s = liveStation(state, command.station);
      if (s === null) return fail('unknownTarget', 'buy');
      const price = cargoPrice(fleetOf(state, s.id) + 1, state.config.city);
      if (!cargoAvailable(state)) return fail('cargoUnavailable', 'buy', price);
      if (!isUnlocked(state, 'priceTags')) return fail('priceTagsLocked', 'buy', price);
      // 货运无人机占两个停机位：自己的机队、这座站的占用和预约、全城的停机位总数，三处都要放得下这两个
      const units = CARGO_V1.bayUnits;
      if (fleetBayUnits(state, s.id) + units > s.bays) return fail('fleetFull', 'buy', price);
      if (s.occupied + inboundTo(state, s.id) + units > s.bays) return fail('noFreeBay', 'buy', price);
      if (droneBayUnits(state) + units > bayCount(state)) return fail('bayTotalFull', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        const id = state.drones.length;
        state.drones.push(makeDrone(state, id, s, 'cargo'));
        s.occupied += units;
        campaign.drones.push({ day: today, paid: price });
        spend(campaign, price);
        // 买第一架货运无人机时「合单策略」一栏开放，同双层货箱：这一栏自动从「单独配送」换成「顺路合并」，否则货运无人机的载量用不上。
        // 栏已经开放（先买了双层货箱）时不动玩家选好的卡
        if (unlock(state, 'poolColumn')) autoPoolAfterDoubleBox(state);
        return id;
      });
    }

    case 'extendStation': {
      const station = liveStation(state, command.station);
      const roofs = mapForCity(state.config.city).roofs;
      const roof = Number.isInteger(command.roof) ? roofs[command.roof] : undefined;
      if (station === null || roof === undefined || isLandingPad(state, station.id)) return fail('unknownTarget', 'buy');
      const info = campaign.stations[station.id] as CampaignStation;
      const price = roofExtensionPrice(roof);
      if (campaign.ending === null) return fail('postEndingLocked', 'buy', price);
      if (info.extension !== undefined) return fail('alreadyOwned', 'buy', price);
      const primary = roofs[info.roof];
      if (primary === undefined || !nearbyRoof(primary, roof)) return fail('roofNotNearby', 'buy', price);
      if (campaign.roofStation[command.roof] !== -1) return fail('roofTaken', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        const trait = EXTENSION_TRAITS[roof.size];
        info.extension = { roof: command.roof, purchase: { day: today, paid: price } };
        campaign.roofStation[command.roof] = station.id;
        station.bays += trait.installedBays;
        station.gateInterval = gateSteps(info.gateLevel) - trait.gateReduction;
        spend(campaign, price);
        return station.id;
      });
    }

    case 'buyBay': {
      const s = liveStation(state, command.station);
      if (s === null) return fail('unknownTarget', 'buy');
      const price = bayPrice(s.bays + 1, state.config.city);
      if (!isUnlocked(state, 'priceTags')) return fail('priceTagsLocked', 'buy', price);
      if (s.bays >= stationBayCap(state, s.id)) return fail('bayLimit', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        s.bays += 1;
        (campaign.stations[s.id] as { bays: { day: number; paid: number }[] }).bays.push({ day: today, paid: price });
        spend(campaign, price);
        return s.id;
      });
    }

    case 'upgradeGate': {
      const s = liveStation(state, command.station);
      if (s === null) return fail('unknownTarget', 'buy');
      const info = campaign.stations[s.id] as CampaignStation;
      const maxed = info.gateLevel >= ECONOMY_V1.gateSeconds.length;
      const price = maxed ? 0 : upgradePrice(campaign, gatePrice(info.gateLevel + 1, state.config.city));
      if (!isUnlocked(state, 'priceTags')) return fail('priceTagsLocked', 'buy', price);
      if (maxed) return fail('gateMax', 'buy');
      const next = info.gateLevel + 1;
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        if (price !== gatePrice(next, state.config.city) || info.gatePaid !== undefined) info.gatePaid = (info.gatePaid ?? gateUpgradesTotal(info.gateLevel, state.config.city)) + price;
        info.gateLevel = next;
        const roof = extensionRoof(state, s.id);
        s.gateInterval = gateSteps(next) - (roof === undefined ? 0 : EXTENSION_TRAITS[roof.size].gateReduction);
        spendUpgrade(campaign, price);
        watchPurchase(state, 'gate', s.id, next);
        return s.id;
      });
    }

    case 'buyDoubleBox': {
      const price = upgradePrice(campaign, doubleBoxPrice(state.config.city));
      if (state.capacity >= ECONOMY_V1.doubleBoxCapacity) return fail('alreadyOwned', 'buy', price);
      if (!isUnlocked(state, 'priceTags')) return fail('priceTagsLocked', 'buy', price);
      if (!isUnlocked(state, 'doubleBox')) return fail('doubleBoxLocked', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        state.capacity = ECONOMY_V1.doubleBoxCapacity;
        spendUpgrade(campaign, price);
        // 买下的同时「合单策略」一栏开放（refreshUnlocks），这一栏自动从「单独配送」换成「顺路合并」，
        // 否则买了货箱也不会一起送。这次自动换卡不算玩家换卡，不记进 stats.ruleChanges
        autoPoolAfterDoubleBox(state);
        watchPurchase(state, 'doubleBox');
        return -1;
      });
    }

    case 'buyTripleBox': {
      const price = upgradePrice(campaign, TRIPLE_BOX_PRICE);
      if (state.capacity >= TRIPLE_BOX_CAPACITY) return fail('alreadyOwned', 'buy', price);
      if (campaign.ending === null) return fail('postEndingLocked', 'buy', price);
      if (state.capacity < ECONOMY_V1.doubleBoxCapacity) return fail('needDoubleBox', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        state.capacity = TRIPLE_BOX_CAPACITY;
        spendUpgrade(campaign, price);
        watchPurchase(state, 'tripleBox');
        return -1;
      });
    }

    case 'buyAirPickup': {
      const price = upgradePrice(campaign, AIR_PICKUP_PRICE);
      // 买过就是买过：关掉之后（equipment.airPickup 为 false）再买仍是 alreadyOwned，不重复收费
      if (state.equipment.airPickup !== undefined) return fail('alreadyOwned', 'buy', price);
      if (campaign.ending === null) return fail('postEndingLocked', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        state.equipment.airPickup = true; // 买下时开着
        spendUpgrade(campaign, price);
        return -1;
      });
    }

    case 'setAirPickup': {
      // 免费，只改开关。已经在飞的无人机照原来的任务飞完，之后按新的开关决定回站路上的无人机能不能接单
      if (typeof command.on !== 'boolean') return fail('unknownTarget');
      if (state.equipment.airPickup === undefined) return fail('ruleLocked');
      return plan('free', 0, () => {
        state.equipment.airPickup = command.on;
        return -1;
      });
    }

    case 'buyNearestLanding': {
      const price = upgradePrice(campaign, nearestLandingPrice(state.config.city));
      // 买过就是买过：关掉之后（state.returnRule 回到 home）再买仍是 alreadyOwned，不重复收费
      if (campaign.nearestOwned) return fail('alreadyOwned', 'buy', price);
      if (!isUnlocked(state, 'priceTags')) return fail('priceTagsLocked', 'buy', price);
      if (stationCount(state) < ECONOMY_V1.nearestLandingMinStations) return fail('needTwoStations', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        campaign.nearestOwned = true;
        state.returnRule = 'nearest'; // 买下时开着
        reserveInFlightLandings(state);
        spendUpgrade(campaign, price);
        watchPurchase(state, 'nearest'); // 只记买下这一次，之后的开关不记
        return -1;
      });
    }

    case 'setNearestLanding': {
      // 免费，只改飞完回哪的规则。已经在飞的飞机下一次选降落的站时按新的规则，不去改它们已经选好的站
      if (typeof command.on !== 'boolean') return fail('unknownTarget');
      if (!campaign.nearestOwned) return fail('ruleLocked');
      return plan('free', 0, () => {
        state.returnRule = command.on ? 'nearest' : 'home';
        if (command.on) reserveInFlightLandings(state);
        return -1;
      });
    }

    case 'buildGroundStation': {
      const ground = state.ground;
      const rules = ground?.rules;
      if (ground === undefined || rules === undefined) return fail('unknownTarget', 'buy');
      const price = rules.stationPrice;
      if (!Number.isInteger(command.node) || !rules.stationNodes.includes(command.node)) return fail('unknownTarget', 'buy', price);
      if (!isUnlocked(state, 'priceTags')) return fail('priceTagsLocked', 'buy', price);
      if (campaign.districts[rules.district]?.open !== true) return fail('districtClosed', 'buy', price);
      if (groundStationAt(ground, command.node) >= 0) return fail('groundNodeTaken', 'buy', price);
      if (groundStationCount(ground) >= rules.maxStations) return fail('groundStationLimit', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        const id = ground.stations.length;
        ground.stations.push({ node: command.node, built: { day: today, paid: price } });
        spend(campaign, price);
        return id;
      });
    }

    case 'buyVehicle': {
      const ground = state.ground;
      const rules = ground?.rules;
      const station = ground === undefined || !Number.isInteger(command.station) ? undefined : ground.stations[command.station];
      if (ground === undefined || rules === undefined || station === undefined || station.removed === true) return fail('unknownTarget', 'buy');
      const price = rules.vehiclePrice;
      if (!isUnlocked(state, 'priceTags')) return fail('priceTagsLocked', 'buy', price);
      if (vehiclesOf(ground, command.station) >= rules.vehicleSlots) return fail('vehicleSlotsFull', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        const id = ground.vehicles.length;
        ground.vehicles.push({
          id,
          home: command.station,
          capacity: rules.vehicleCapacity,
          state: VehicleState.Idle,
          at: station.node,
          offset: 0,
          path: [],
          route: [],
          onboard: [],
          load: 0,
          tEnd: 0,
          bought: { day: today, paid: price },
        });
        spend(campaign, price);
        return id;
      });
    }

    case 'buildTransferStation': {
      const transfer = state.transfer;
      const rules = transfer?.rules;
      if (transfer === undefined || rules === undefined) return fail('unknownTarget', 'buy');
      const price = rules.price;
      const spot = Number.isInteger(command.spot) ? rules.spots[command.spot] : undefined;
      if (spot === undefined) return fail('unknownTarget', 'buy', price);
      if (!isUnlocked(state, 'priceTags')) return fail('priceTagsLocked', 'buy', price);
      if (campaign.districts[rules.district]?.open !== true) return fail('districtClosed', 'buy', price);
      if (transferStationAt(transfer, command.spot) >= 0) return fail('transferSpotTaken', 'buy', price);
      if (transferStationCount(transfer) >= rules.maxStations) return fail('transferStationLimit', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        const id = transfer.stations.length;
        transfer.stations.push({ id, x: spot.x, y: spot.y, slots: rules.slots, queue: [], spot: command.spot, built: { day: today, paid: price } });
        spend(campaign, price);
        return id;
      });
    }

    case 'setGroundDispatchMode': {
      // 免费，只改派单方式。路上的车照原来的任务走完，之后的订单按新的方式在车和无人机之间选
      const ground = state.ground;
      if (ground?.rules === undefined || !isGroundDispatchMode(command.mode)) return fail('unknownTarget');
      return plan('free', 0, () => {
        ground.mode = command.mode;
        return -1;
      });
    }

    case 'openDistrict': {
      const k = command.district;
      const district = Number.isInteger(k) ? campaign.districts[k] : undefined;
      if (district === undefined) return fail('unknownTarget', 'buy');
      // 南岸街市和东站街区只在原城，山城的片区 3 是山顶景区，按山城自己的价格和显示条件
      const original = isOriginalCity(state.config.city);
      const southMarket = original && k === DISTRICT_SOUTH_MARKET;
      const east = original && k === DISTRICT_EAST_STATION;
      const price = districtOpenPrice(state.config.city, k);
      if (district.open || k === 0) return fail('alreadyOpen', 'buy', price);
      if (southMarket && !southMarketShown(state)) return fail('postEndingLocked', 'buy', price);
      if (east && !eastStationShown(state)) return fail('postEndingLocked', 'buy', price);
      const shown = showKeyOf(k);
      if (shown !== null && !isUnlocked(state, shown)) return fail('districtHidden', 'buy', price);
      if (shown === null && !southMarket && !east && !districtShown(state, k)) return fail('districtHidden', 'buy', price);
      const previous = campaign.districts[k - 1] as { open: boolean; star: number };
      if (!southMarket && !east && (!previous.open || previous.star < ECONOMY_V1.districtOpenStars)) return fail('needStars', 'buy', price);
      if (k === DISTRICT_OFFICE && officePreparationUntilDay(state) !== null) return fail('officePreparing', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        district.open = true; // 星级不变，开通的这一步只是让片区开始用
        if (k === DISTRICT_OFFICE) campaign.business.officeOpenedDay = today;
        if (k === DISTRICT_CAMPUS) {
          if (original) campaign.campusOpenedAt = state.step;
          delete state.procurement.reserveCampus;
        }
        spend(campaign, price);
        refreshShops(state);
        return k;
      });
    }

    case 'setRules': {
      const patch = command.rules as Record<string, unknown> | null;
      if (patch === null || typeof patch !== 'object') return fail('unknownRule');
      for (const [column, id] of Object.entries(patch)) {
        if (!COLUMNS.includes(column as RuleColumn)) return fail('unknownRule');
        if (id !== undefined && (typeof id !== 'string' || !hasRule(column as RuleColumn, id))) return fail('unknownRule');
      }
      if (command.peak !== undefined) {
        if (command.peak !== 'noon' && command.peak !== 'evening') return fail('unknownTarget');
        if (campaign.ruleSets === null) return fail('noRuleSets');
      }
      for (const [column, id] of Object.entries(patch)) {
        if (id !== undefined && !ruleOpen(state, column as RuleColumn, id as string)) return fail('ruleLocked');
      }
      return plan('free', 0, () => {
        setRules(state, command.rules, command.peak);
        if (campaign.dispatcher !== undefined && (command.peak === undefined || command.peak === ruleSetInForce(state))) {
          campaign.dispatcher.manual = true;
        }
        return -1;
      });
    }

    case 'hireDispatcher': {
      if (campaign.dispatcher !== undefined) return fail('alreadyOwned', 'buy', DISPATCHER_PRICE);
      if (!dispatcherAvailable(state)) return fail('dispatcherUnavailable', 'buy', DISPATCHER_PRICE);
      if (campaign.money < DISPATCHER_PRICE) return fail('notEnoughMoney', 'buy', DISPATCHER_PRICE);
      return plan('buy', DISPATCHER_PRICE, () => {
        campaign.dispatcher = createDispatcher(state);
        applyDispatcher(state);
        spend(campaign, DISPATCHER_PRICE);
        return -1;
      });
    }

    case 'setDispatchPlan': {
      const dispatcher = campaign.dispatcher;
      if (dispatcher === undefined) return fail('dispatcherUnavailable');
      const current = Number.isInteger(command.period) ? dispatcher.periods[command.period] : undefined;
      const proposed = command.plan;
      if (current === undefined || proposed?.rules == null || COLUMNS.some((col) =>
        !(col === 'pool' && proposed.rules[col] === 'single' && state.capacity === 1) && !ruleOpen(state, col, proposed.rules[col])
      )) return fail('dispatchPlanInvalid');
      const fallback = proposed.fallback;
      if (fallback !== null && (fallback === undefined || !Number.isInteger(fallback.backlog) ||
          fallback.backlog < 1 || fallback.backlog > DISPATCH_BACKLOG_MAX || !ruleOpen(state, 'select', fallback.select))) {
        return fail('dispatchPlanInvalid');
      }
      return plan('free', 0, () => {
        dispatcher.periods[command.period] = { rules: { ...proposed.rules }, fallback: fallback === null ? null : { ...fallback } };
        if (dispatchPeriodAt(state.step) === command.period && !dispatcher.manual) {
          dispatcher.triggeredAt = null;
          applyDispatcher(state, true);
        }
        return command.period;
      });
    }

    case 'resumeDispatchPlan': {
      const dispatcher = campaign.dispatcher;
      if (dispatcher === undefined) return fail('dispatcherUnavailable');
      return plan('free', 0, () => {
        dispatcher.manual = false;
        dispatcher.triggeredAt = null;
        applyDispatcher(state, true);
        return -1;
      });
    }

    case 'startOperatingWeek': {
      if (!operatingWeekAvailable(state)) return fail('operatingWeekUnavailable');
      const current = campaign.operatingWeek;
      if (current !== undefined && current.days.length < OPERATING_WEEK_DAYS) return fail('operatingWeekActive');
      if (command.autoSplit !== undefined && (command.commission !== 'meals' || typeof command.autoSplit !== 'boolean')) return fail('weekMealInvalid');
      if (command.commission !== undefined && !weekCommissions(state).includes(command.commission)) return fail('operatingWeekUnavailable');
      return plan('free', 0, () => {
        campaign.operatingWeek = nextOperatingWeek(state, command.commission, command.autoSplit);
        return -1;
      });
    }

    case 'setWeekSupport': {
      const week = campaign.operatingWeek;
      const day = operatingWeekSupportEditDay(state);
      if (week === undefined || day === null) return fail('weekSupportLocked');
      const focus = operatingWeekFocus(state, day)!;
      if (command.district !== focus.district || command.peak !== focus.peak || (command.count !== 1 && command.count !== 2)) {
        return fail('weekSupportInvalid');
      }
      const station = command.station;
      const drones = station === null ? [] : operatingWeekDonorDrones(state, station, focus.district).slice(0, command.count);
      if (station !== null && drones.length < command.count) return fail('weekSupportInvalid');
      return plan('free', 0, () => {
        week.support = week.support.filter((assignment) => assignment.day !== day);
        if (station !== null) week.support.push({ ...focus, station, drones });
        return station ?? -1;
      });
    }

    case 'skipWeekActivity': {
      const week = campaign.operatingWeek;
      if (!week || week.activitySkipped || !operatingWeekFocus(state, today + 1)) return fail('operatingWeekUnavailable');
      return plan('free', 0, () => {
        week.activitySkipped = true;
        return -1;
      });
    }

    case 'setWeekMealPlan': {
      const week = campaign.operatingWeek;
      const day = operatingWeekMealEditDay(state);
      if (week === undefined || day === null) return fail('weekMealLocked');
      const { mode } = command;
      if (mode !== 'concentrated' && mode !== 'split') return fail('weekMealInvalid');
      return plan('free', 0, () => {
        // 手动改回集中出餐，即使明天才生效，也立即取消下次沿用。
        if (mode === 'concentrated') delete week.autoSplit;
        if (day <= today || today < week.startDay) {
          week.mealPlan = mode;
          week.mealNext = null;
        } else {
          week.mealPlan = operatingWeekMealPlan(state, today) ?? week.mealPlan;
          week.mealNext = { day, mode };
        }
        return day;
      });
    }

    case 'enableRegulars': {
      if (!neighborhoodAvailable(state)) return fail('neighborhoodLocked');
      return plan('free', 0, () => {
        campaign.neighborhood ??= [];
        return -1;
      });
    }

    case 'decorateStation': {
      const info = liveStation(state, command.station) === null ? undefined : campaign.stations[command.station];
      if (info === undefined) return fail('unknownTarget');
      if (!decorationsAvailable(state)) return fail('neighborhoodLocked');
      if (command.decoration !== 'none' && command.decoration !== 'flag' && !isAnniversaryDecoration(command.decoration) && !isHandbookDecoration(command.decoration) && !DECORATIONS.includes(command.decoration)) return fail('unknownTarget');
      if (!canDecorate(state, command.station, command.decoration)) return fail('decorationLocked');
      return plan('free', 0, () => {
        if (command.decoration === 'none') delete info.decoration;
        else info.decoration = command.decoration;
        return command.station;
      });
    }

    case 'prioritizeOrder': {
      const order = Number.isInteger(command.order) ? orderById(state, command.order) : undefined;
      if (order === undefined) return fail('unknownTarget');
      if (order.status !== OrderStatus.Pending || order.manualAt >= 0) return fail('orderNotWaiting');
      return plan('free', 0, () => {
        prioritizeOrder(state, order.id);
        return order.id;
      });
    }

    case 'readTip': {
      // 已经读过的再标一次也算成功，什么也不变
      const matches = campaign.tips.filter((t) => t.id === command.tip && (command.step === undefined || t.step === command.step));
      const tip = matches.find((t) => !t.read) ?? matches[0];
      if (tip === undefined) return fail('unknownTarget');
      return plan('free', 0, () => {
        tip.read = true;
        return -1;
      });
    }

    case 'hireBusinessSpecialist': {
      const expansion = campaign.business.expansion;
      const price = BUSINESS_EXPANSION_V1.specialistPrice;
      if (expansion === undefined) return fail('businessSpecialistLocked', 'buy', price);
      if (expansion.specialistHired) return fail('alreadyOwned', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        spend(campaign, price);
        expansion.specialistHired = true;
        delete state.procurement.reserveSpecialist;
        openLargeOrderOffer(state, today);
        return -1;
      });
    }

    case 'acceptLargeOrder': {
      const offer = campaign.business.expansion?.offer;
      if (offer == null || offer.accepted || today >= largeOrderExpiresDay(offer) ||
          (command.offerDay !== undefined && command.offerDay !== offer.day)) return fail('largeOrderUnavailable');
      return plan('free', 0, () => {
        offer.accepted = true;
        offer.dispatchDay = today + 1;
        return -1;
      });
    }

    case 'bookSouthMarketFair': {
      const { day, slot, weekend } = command;
      if (weekend !== undefined && (!weekend || !['split', 'concentrated', 'festival'].includes(weekend.mode) ||
          (weekend.mode === 'festival' && weekend.helper) ||
          typeof weekend.helper !== 'boolean')) return fail('southMarketFairUnavailable');
      const offer = weekend?.mode === 'festival' ? festivalMarketOffer(state)
        : weekend ? weekendMarketOffer(state) : southMarketFairOffer(state);
      if (offer === null || offer.day !== day || (slot !== 'early' && slot !== 'late')) return fail('southMarketFairUnavailable');
      const fee = weekend?.helper ? WEEKEND_MARKET.fee : 0;
      if (fee > 0 && campaign.money < fee) return fail('notEnoughMoney', 'buy', fee);
      return plan(fee ? 'buy' : 'free', fee, () => {
        if (fee) spend(campaign, fee);
        campaign.southMarketFair = { ...offer, slot, orderIds: [], result: null };
        if (weekend) campaign.southMarketFair.weekend = {
          mode: weekend.mode, helper: weekend.helper, fee, ...(weekend.helper ? { assisted: 0 } : {}),
          ...(weekend.mode === 'festival' ? { pickups: 0 } : {}),
        };
        return day;
      });
    }

    case 'bookDistrictActivity': {
      const { district, day, mode, donor } = command;
      const offer = districtActivityOffer(state, district);
      if (offer === null || offer.day !== day) return fail('districtActivityUnavailable');
      const modes: readonly DistrictActivityMode[] = DISTRICT_ACTIVITIES[district].modes;
      if (!modes.includes(mode)) return fail('districtActivityUnavailable');
      if (isGraduation(mode)) {
        const graduation = graduationOffer(state);
        if (!graduation || (graduationSplit(mode) && !graduation.split)) return fail('districtActivityUnavailable');
      }
      let crew: DistrictActivityCrew | null = null;
      if (reservesDistrictActivityCrew(mode)) {
        if (donor == null || (donor.count !== 1 && donor.count !== 2)) return fail('districtActivityUnavailable');
        const station = districtActivityDonors(state, district).find((option) => option.station === donor.station);
        if (station === undefined || station.drones.length < donor.count) return fail('districtActivityUnavailable');
        const { train } = donor;
        if (train !== undefined && (mode !== 'trainStaged' || (train !== 'first' && train !== 'second'))) {
          return fail('districtActivityUnavailable');
        }
        crew = { station: station.station, drones: station.drones.slice(0, donor.count), ...(train ? { train } : {}) };
      } else if (donor !== undefined) {
        return fail('districtActivityUnavailable');
      }
      const shops = mode === 'singleShop' ? offer.shops.slice(0, 1) : offer.shops;
      return plan('free', 0, () => {
        campaign.districtActivity = { district, day, shops, mode, crew, orderIds: [], result: null };
        return day;
      });
    }

    case 'retryBusinessTrial':
    case 'signBusiness':
    case 'setBusinessShop':
    case 'setBusinessTier':
    case 'setBusinessPaused':
    case 'endBusiness': {
      const { line } = command;
      const info = Number.isInteger(line) ? campaign.business.lines[line] : undefined;
      if (info === undefined) return fail('unknownTarget');
      if (info.phase === 'locked' || BUSINESS_LINES[line]?.enabled !== true) return fail('businessUnavailable');
      const day = today + 1;
      if (command.type === 'retryBusinessTrial') {
        if (command.signAfterTrial === true && !allowsTrialAutoSign(line)) return fail('unknownTarget');
        if (info.phase !== 'trial' || info.trialDay !== null ||
          (info.trialResult === null && (line === GROUP_MEAL_LINE || info.batch !== null))) return fail('businessTrialPending');
        if (!businessHasShops(state, line)) return fail('businessShopsClosed');
        return plan('free', 0, () => {
          info.trialDay = day;
          if (command.signAfterTrial === true) info.trialSign = 'requested';
          else delete info.trialSign;
          return line;
        });
      }
      if (command.type === 'signBusiness') {
        if (info.phase !== 'ready') return fail('businessTrialPending');
        const shop = command.shop ?? null;
        if (line === GROUP_MEAL_LINE ? shop === null || !info.candidates.includes(shop) : shop !== null) return fail('unknownTarget');
        if (businessReservedSlots(state) >= businessSlotLimit(state)) return fail('businessSlotsFull');
        return plan('free', 0, () => {
          activateBusinessContract(info, shop, day);
          return line;
        });
      }
      const shop = info.shop;
      if ((info.phase !== 'active' && info.phase !== 'paused') || info.pending?.end === true) return fail('businessNotSigned');
      if (info.pending !== null && info.pending.day <= today) return fail('businessChangePending');
      const change = { ...(info.pending ?? { shop, tier: info.tier, paused: info.phase === 'paused' }), day };
      if (command.type === 'setBusinessShop') {
        if (line !== GROUP_MEAL_LINE || !info.candidates.includes(command.shop)) return fail('unknownTarget');
        change.shop = command.shop;
      } else if (command.type === 'setBusinessTier') {
        if (!Number.isInteger(command.tier) || command.tier < 1 || command.tier > businessMaxTier(state, line)) return fail('businessTierLocked');
        change.tier = command.tier;
      } else if (command.type === 'endBusiness') {
        return plan('free', 0, () => {
          info.pending = { ...change, end: true };
          return line;
        });
      } else {
        if (typeof command.paused !== 'boolean') return fail('unknownTarget');
        change.paused = command.paused;
      }
      return plan('free', 0, () => {
        info.pending = change;
        return line;
      });
    }

    case 'hireMechanic': {
      const price = mechanicPrice(state.config.city);
      if (state.equipment.mechanicHired) return fail('alreadyOwned', 'buy', price);
      if (!mechanicAvailable(state)) return fail('mechanicUnavailable', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        state.equipment.mechanicHired = true;
        spend(campaign, price);
        return -1;
      });
    }

    case 'upgradeFlightSpeed':
    case 'upgradeHandling': {
      const kind = command.type === 'upgradeFlightSpeed' ? 'speed' : 'handling';
      const { level } = command;
      const line = FLEET_UPGRADES_V1[kind];
      const fullPrice = fleetUpgradePrice(kind, level, state.config.city);
      const factor = line.factors[level];
      if (fullPrice === undefined || factor === undefined) return fail('upgradeLevelLocked', 'buy');
      const price = upgradePrice(campaign, fullPrice);
      if (kind === 'speed' && level === 1) {
        if (!isUnlocked(state, 'priceTags')) return fail('priceTagsLocked', 'buy', price);
      } else if (!state.equipment.mechanicHired) return fail('mechanicRequired', 'buy', price);
      const owned = fleetUpgradeLevel(state, kind);
      if (level <= owned) return fail('alreadyOwned', 'buy', price);
      if (level !== owned + 1) return fail('upgradeLevelLocked', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        if (kind === 'speed') state.equipment.speedFactor = factor;
        else setHandlingFactor(state, factor);
        spendUpgrade(campaign, price);
        watchPurchase(state, kind === 'speed' ? 'flightSpeed' : 'handling', null, level);
        return -1;
      });
    }

    case 'upgradeBattery': {
      const { factor } = FLEET_UPGRADES_V1.battery;
      const price = upgradePrice(campaign, batteryPrice(state.config.city));
      if (state.equipment.batteryFactor === factor) return fail('alreadyOwned', 'buy', price);
      if (!state.equipment.mechanicHired) return fail('mechanicRequired', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        state.equipment.batteryFactor = factor;
        spendUpgrade(campaign, price);
        return -1;
      });
    }

    case 'hireProcurement': {
      const price = PROCUREMENT_V1.hirePrice;
      if (state.procurement.hired) return fail('alreadyOwned', 'buy', price);
      if (!procurementAvailable(state)) return fail('procurementUnavailable', 'buy', price);
      if (campaign.money < price) return fail('notEnoughMoney', 'buy', price);
      return plan('buy', price, () => {
        state.procurement.hired = true;
        spend(campaign, price);
        return -1;
      });
    }

    case 'setProcurementTarget': {
      if (!state.procurement.hired) return fail('procurementRequired');
      const station = liveStation(state, command.station);
      if (station === null) return fail('unknownTarget');
      const { bays, drones } = command;
      if (!Number.isInteger(bays) || !Number.isInteger(drones) || drones < 0 || drones > bays || bays > stationBayCap(state, station.id)) {
        return fail('procurementTargetInvalid');
      }
      return plan('free', 0, () => {
        const targets = state.procurement.targets.filter((target) => target.station !== station.id);
        if (bays > 0) targets.push({ station: station.id, bays, drones });
        state.procurement.targets = targets.sort((a, b) => a.station - b.station);
        return station.id;
      });
    }

    case 'setProcurementReserve': {
      if (!state.procurement.hired) return fail('procurementRequired');
      const { reserve } = command;
      if (!Number.isSafeInteger(reserve) || reserve < 0) return fail('procurementReserveInvalid');
      return plan('free', 0, () => {
        state.procurement.reserve = reserve;
        return -1;
      });
    }

    case 'setProcurementCampusReserve': {
      if (!state.procurement.hired) return fail('procurementRequired');
      if (typeof command.enabled !== 'boolean') return fail('unknownTarget');
      if (command.enabled && campusOpeningBudget(state) === null) return fail('alreadyOpen');
      return plan('free', 0, () => {
        if (command.enabled) state.procurement.reserveCampus = true;
        else delete state.procurement.reserveCampus;
        return -1;
      });
    }

    case 'setProcurementSpecialistReserve': {
      if (!state.procurement.hired) return fail('procurementRequired');
      if (typeof command.enabled !== 'boolean') return fail('unknownTarget');
      if (command.enabled && specialistHiringBudget(state) === null) {
        return fail(campaign.business.expansion === undefined ? 'businessSpecialistLocked' : 'alreadyOwned');
      }
      return plan('free', 0, () => {
        if (command.enabled) state.procurement.reserveSpecialist = true;
        else delete state.procurement.reserveSpecialist;
        return -1;
      });
    }

    case 'claimMilestoneReward': {
      const milestone = campaign.progress.milestones.find((item) => item.id === command.milestone);
      if (milestone === undefined || !milestoneOptions(campaign.progress, command.milestone, regularStationCount(state)).includes(command.reward)) {
        return fail('milestoneRewardUnavailable');
      }
      return plan('free', 0, () => {
        applyServiceReward(campaign.progress, milestone, command.reward);
        return -1;
      });
    }

    case 'useForecast': {
      // 免费，只扣一次推演次数。数据员没到岗时用原因 ruleLocked，次数用完时用 noForecastCharge
      if (!isUnlocked(state, 'dataClerk')) return fail('ruleLocked');
      if (campaign.forecast.charges < 1) return fail('noForecastCharge');
      return plan('free', 0, () => {
        campaign.forecast.charges -= 1;
        return -1;
      });
    }

    case 'chooseDailyReward': {
      // 免费。卡出在日结时，午高峰开始（天内第 600 步）之前可以反复改，开始之后选择生效，不能再改
      if (!canChooseReward(state)) return fail('dailyRewardUnavailable');
      const cards = (campaign.dailyReward as DailyReward).cards.length;
      if (!Number.isInteger(command.card) || command.card < 0 || command.card >= cards) return fail('unknownTarget');
      return plan('free', 0, () => {
        chooseRewardCard(state, command.card);
        return command.card;
      });
    }

    case 'refundDrone': {
      if (isRefunded(state.drones, command.drone)) return fail('alreadyRefunded', 'refund');
      const d: Drone | undefined = Number.isInteger(command.drone) ? state.drones[command.drone] : undefined;
      if (d === undefined) return fail('unknownTarget', 'refund');
      const bought = campaign.drones[d.id] as { day: number; paid: number };
      if (bought.day !== today) return fail('notBoughtToday', 'refund');
      if (d.state !== DroneState.Dock || d.route.length > 0 || d.station < 0) return fail('droneBusy', 'refund', bought.paid);
      return plan('refund', bought.paid, () => {
        (state.stations[d.station] as Station).occupied -= bayUnits(d);
        d.removed = true;
        d.station = -1;
        refund(campaign, bought.paid);
        return d.id;
      });
    }

    case 'refundBay': {
      if (isRefunded(state.stations, command.station)) return fail('alreadyRefunded', 'refund');
      const s = liveStation(state, command.station);
      if (s === null) return fail('unknownTarget', 'refund');
      const bought = (campaign.stations[s.id] as { bays: { day: number; paid: number }[] }).bays;
      const last = bought[bought.length - 1];
      if (last === undefined || last.day !== today) return fail('notBoughtToday', 'refund');
      if (s.bays - 1 < baysNeeded(state, s)) return fail('baysInUse', 'refund', last.paid);
      // 别的站归属超员时，这座站自己够用也不行：退掉之后停机位总数不能少于飞机总数
      if (bayCount(state) - 1 < droneBayUnits(state)) return fail('baysInUse', 'refund', last.paid);
      return plan('refund', last.paid, () => {
        s.bays -= 1;
        bought.pop();
        refund(campaign, last.paid);
        return s.id;
      });
    }

    case 'refundStation': {
      if (isRefunded(state.stations, command.station)) return fail('alreadyRefunded', 'refund');
      const s = liveStation(state, command.station);
      if (s === null) return fail('unknownTarget', 'refund');
      const info = campaign.stations[s.id] as CampaignStation;
      if (info.built.day !== today) return fail('notBoughtToday', 'refund');
      // 按实际支出退回；旧站没有记录实付值时按未折扣的起降口价格计算。
      const total = info.bays.reduce((sum, b) => sum + b.paid, info.built.paid) +
        (info.gatePaid ?? gateUpgradesTotal(info.gateLevel, state.config.city)) + (info.extension?.purchase.paid ?? 0);
      if (fleetOf(state, s.id) > 0 || s.occupied > 0 || inboundTo(state, s.id) > 0) return fail('stationNotEmpty', 'refund', total);
      // 站里没有飞机也不行：别的站归属超员时，退掉这座站，它的停机位一起没了，停机位总数不能少于飞机总数
      if (bayCount(state) - s.bays < droneBayUnits(state)) return fail('baysInUse', 'refund', total);
      return plan('refund', total, () => {
        s.removed = true;
        s.bays = 0;
        s.occupied = 0;
        s.queue = [];
        info.bays = [];
        info.gateLevel = 1; // 退回的站不留任何购买的痕迹：起降口回到 1 级，间隔也跟着回去
        delete info.gatePaid;
        delete info.decoration;
        s.gateInterval = gateSteps(1);
        campaign.roofStation[info.roof] = -1;
        if (info.extension !== undefined) {
          campaign.roofStation[info.extension.roof] = -1;
          delete info.extension;
        }
        if (isLandingPad(state, s.id)) campaign.effectWatches = campaign.effectWatches.filter((watch) => watch.kind !== 'landingPad' || watch.station !== s.id);
        state.procurement.targets = state.procurement.targets.filter((target) => target.station !== s.id);
        refund(campaign, total);
        reassignPendingHomes(state);
        return s.id;
      });
    }

    case 'refundVehicle': {
      const ground = state.ground;
      const vehicle = ground?.rules === undefined || !Number.isInteger(command.vehicle) ? undefined : ground.vehicles[command.vehicle];
      if (ground === undefined || vehicle === undefined) return fail('unknownTarget', 'refund');
      if (vehicle.removed === true) return fail('alreadyRefunded', 'refund');
      const bought = vehicle.bought;
      if (bought === undefined || bought.day !== today) return fail('notBoughtToday', 'refund');
      if (vehicle.state !== VehicleState.Idle || vehicle.route.length > 0 || vehicle.onboard.length > 0) return fail('vehicleBusy', 'refund', bought.paid);
      return plan('refund', bought.paid, () => {
        vehicle.removed = true;
        refund(campaign, bought.paid);
        return vehicle.id;
      });
    }

    case 'refundGroundStation': {
      const ground = state.ground;
      const station = ground?.rules === undefined || !Number.isInteger(command.station) ? undefined : ground.stations[command.station];
      if (ground === undefined || station === undefined) return fail('unknownTarget', 'refund');
      if (station.removed === true) return fail('alreadyRefunded', 'refund');
      const built = station.built;
      if (built === undefined || built.day !== today) return fail('notBoughtToday', 'refund');
      if (vehiclesOf(ground, command.station) > 0) return fail('groundStationHasVehicles', 'refund', built.paid);
      return plan('refund', built.paid, () => {
        station.removed = true;
        refund(campaign, built.paid);
        return command.station;
      });
    }

    case 'refundTransferStation': {
      const transfer = state.transfer;
      const station = transfer?.rules === undefined || !Number.isInteger(command.station) ? undefined : transfer.stations[command.station];
      if (transfer === undefined || station === undefined) return fail('unknownTarget', 'refund');
      if (station.removed === true) return fail('alreadyRefunded', 'refund');
      const built = station.built;
      if (built === undefined || built.day !== today) return fail('notBoughtToday', 'refund');
      // 有飞机正飞来、在旁边排队或正在充电时退不了：飞机的路线和回站的预约都指着这座站
      if (transferUsers(state, station.id) > 0) return fail('transferBusy', 'refund', built.paid);
      // 还在送远途订单的飞机送完要来这座站充电：退掉以后它送完单找不到充电的地方，电量不够回站
      if (transferNeeded(state, station.id)) return fail('transferNeeded', 'refund', built.paid);
      return plan('refund', built.paid, () => {
        station.removed = true;
        station.queue = [];
        refund(campaign, built.paid);
        return station.id;
      });
    }

    default:
      return fail('unknownCommand');
  }
}

/** 执行一个命令。条件不满足时不执行，状态一点不变，返回原因代码。 */
export function applyCommand(state: SimState, command: Command): CommandResult {
  const evaluation = evaluate(state, command);
  if (!evaluation.ok) return { ok: false, reason: evaluation.reason };
  const id = evaluation.plan.run();
  refreshUnlocks(state); // 命令的效果马上看得到：第二座站建成，「协同策略」一栏当场开放
  return { ok: true, id };
}

/** 只读：某个命令现在的价格和能不能执行，不修改状态。 */
export function quoteCommand(state: SimState, command: Command): CommandQuote {
  const evaluation = evaluate(state, command);
  if (evaluation.ok) return { ok: true, reason: null, kind: evaluation.plan.kind, price: evaluation.plan.price };
  return { ok: false, reason: evaluation.reason, kind: evaluation.kind, price: evaluation.price };
}
