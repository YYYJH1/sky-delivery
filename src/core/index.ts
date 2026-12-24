// 模拟核心的公开接口。画面、界面和脚本只从这里引用核心。
export * from './constants.ts';
export { DEFAULT_CONFIG, LAYOUTS, MODES, RETURN_RULES, SCENARIOS, makeConfig } from './config.ts';
export type { ConfigOverrides } from './config.ts';
export { createState, prioritizeOrder, setRules } from './state.ts';
export { airPickupOn, longestTripSteps, createFleetEquipment, fleetActionSteps, fleetBatteryCapacity, fleetCruiseSpeed, fleetFlightSpeed, fleetStepDistance, fleetUpgradeLevel, mechanicAvailable } from './equipment.ts';
export type { FleetUpgradeKind } from './equipment.ts';
export { CARGO_V1 } from '../content/cargo_v1.ts';
export {
  bayUnits, cargoAvailable, droneBatteryCapacity, droneBayUnits, droneBaseRange, droneCapacity, droneChargePerStep, droneFlightSpeed, droneLowBatteryLine, droneReserve,
  droneStepDistance, fleetBayUnits, makeDrone, maxDroneCapacity,
} from './fleet-kinds.ts';
export { PROCUREMENT_V1 } from '../content/procurement_v1.ts';
export { campusOpeningBudget, campusPriorityPurchase, emptyProcurement, procurementAvailable, procurementCommand, procurementPlan, specialistHiringBudget } from './campaign/procurement.ts';
export type { ProcurementPurchase } from './campaign/procurement.ts';
export { LIGHT_STEP_PHASES, STEP_PHASES, advance, step, stepLight } from './step.ts';
export type { StepObserver, StepPhase } from './step.ts';
export { hashState } from './hash.ts';
export { planFlightLeg } from './flight-path.ts';
export { currentRestriction, dailyWindow, hasFlightRestriction, restrictionAt, restrictionNear } from './airspace.ts';
export type { FlightLeg, FlightPoint } from './flight-path.ts';
export type { FlightRestriction } from './types.ts';
export { isAirFree } from './systems/drones.ts';
export { deliveredOnTime } from './campaign/delivery-review.ts';
export { addOrder, orderById } from './systems/orders.ts';
export { creditOrder, deliverOrder, settlement } from './systems/settlement.ts';
export { createBusinessRng, createEastStationRng, createRng, nextFloat, nextInt, nextRange, poisson } from './rng.ts';
export type { RngState } from './rng.ts';
export { DISTRICT_CAMPUS, DISTRICT_EAST_STATION, DISTRICT_OFFICE, DISTRICT_SOUTH_MARKET, buildWorld, planStations } from './world.ts';
export { buildRound, canPool, dispatchRound, dispatchable, planRound, previewDispatch, recordEarlyDispatches, roundSequence, ruleIds } from './dispatch/index.ts';
export type {
  Assignment,
  DispatchContext,
  DispatchPreview,
  DispatchResult,
  GroundAssignment,
  Insertion,
  PlanItem,
  PoolRule,
  Round,
  SelectRule,
  ZoneRule,
} from './dispatch/index.ts';
// ---- 地面配送：路网、车库和车，以及订单原因 ----
export {
  GROUND_CAPACITY, GROUND_SPEED_RATIO, GROUND_STEP_DIST, ROAD_MODES, VehicleState,
  attachGround, createRoadNetwork, edgeLength, isGroundDispatchMode, legSteps, nodeOfBuilding, nodeOfShop, orderReason, pathLength, predictVehicleRoute,
  roadDistance, setGroundDispatchMode, shortestPath, touchesRestrictedArea, vehiclePoint,
} from './ground/index.ts';
export type {
  GroundDispatchMode, GroundRules, GroundSpec, GroundState, GroundStation, GroundVehicle, OrderReason, RoadEdge, RoadEdgeSpec, RoadMode, RoadNetwork,
  RoadNetworkSpec, RoadNode, RoadNodeSpec, RoadPath, VehicleForecast,
} from './ground/index.ts';
export { attachCampaignGround, groundDuty, groundDutyStation, groundRulesOf, groundStationAt, groundStationCount, liveGroundStations, vehiclesOf } from './campaign/ground.ts';
// ---- 充电站：回站电量不够的飞机先到这里充电 ----
export { attachCampaignTransfer, transferRulesOf } from './campaign/transfer.ts';
export { backReach, chargeTarget, expectedStation, hasTransfers, liveTransfers, orderNeedsTransfer, returnOption, routeNeedsTransfer, transferNeeded, transferReach, tripNeedsTransfer } from './transfer/plan.ts';
export type { ReturnOption } from './transfer/plan.ts';
export {
  DEFAULT_TRANSFER_SLOTS, arriveAtTransfer, attachTransfers, chargingAt, checkedTransferRules, grantTransferSlots, transferStationAt, transferStationCount, transferUsers, transferVisitsToday,
} from './transfer/stations.ts';
export type { TransferSpec } from './transfer/stations.ts';
export type { TransferRules, TransferSpot, TransferState, TransferStation } from './transfer/types.ts';
export { dayOf, peakAt, peakInProgress, peakStartingAt, peakWindow, summaryStep } from './systems/schedule.ts';
export type { PeakName } from './systems/schedule.ts';
export { averageMetrics, dayMetrics, meanFromDay2, peakSummary, stationStats, windowStats } from './metrics.ts';
export type {
  DayMetrics,
  DistrictStats,
  MeanMetrics,
  PeakSummary,
  ScopeMetrics,
  ScopeName,
  Segments,
  StationStats,
  WindowStats,
} from './metrics.ts';
export { runDays, runMetrics } from './run.ts';
export type { RunMetrics } from './run.ts';
// ---- 经营模式 ----
export { CONTENT_VERSION } from '../content/version.ts';
// 应用层只能经这个入口读到内容表里的数：推演的订单序列数、推演次数的上限
export { FORECAST_V1 } from '../content/forecast_v1.ts';
export { FLEET_UPGRADES_V1 } from '../content/fleet_upgrades_v1.ts';
export { LANDING_PADS_V1 } from '../content/landing_pads_v1.ts';
export { isLandingPad, landingPadBasePrice, landingPadCount, landingPadFleetPrice, landingPadLimit, landingPadPrice, officeStationReserved, regularStationCount, regularStationSlots, stationBayCap } from './campaign/landing-pads.ts';
export { AIR_PICKUP_PRICE, EXTENSION_TRAITS, TRIPLE_BOX_CAPACITY, TRIPLE_BOX_PRICE } from '../content/postgame_upgrades_v1.ts';
export { extensionRoof, nearbyRoof, roofExtensionPrice } from './campaign/roof-extensions.ts';
export { AFTERNOON_TEA_LINE, BREAKFAST_LINE, BUSINESS_EVENTS_V1, BUSINESS_EXPANSION_V1, BUSINESS_LINES, BUSINESS_V1, CROSS_DISTRICT_LINE, EXPRESS_LINE, GROUP_MEAL_LINE, LARGE_ORDER_LINE, LATE_NIGHT_LINE } from '../content/business_v1.ts';
export { activeBusinessEvent, eventSchedule, orderPromiseSteps } from './business-conditions.ts';
export { MAP_V1 } from '../content/map_v1.ts';
export { CITY_IDS, type CityId } from '../content/cities_v1.ts';
export { cityConfigDefaults, groundForCity, isCityId, isOriginalCity, mapForCity, transferForCity } from './cities.ts';
export type { CityGroundV1 } from '../content/table_types.ts';
export { districtOpenPrice, endingDistrictCount, endingStar, shopDishKind, showRules, weekendMultiplier } from './campaign/city-rules.ts';
export { allowsTrialAutoSign, businessMaxTier, businessReservedSlots, businessSchedule, businessShopSeconds, businessSlotLimit, createBusinessState, groupMealTrialDay, largeOrderDispatchDay, largeOrderExpiresDay } from './campaign/business.ts';
export type { BusinessSchedule } from './campaign/business.ts';
export { SOUTH_MARKET_FAIR, WEEKEND_MARKET, FESTIVAL_MARKET, festivalMarketOffer, southMarketFairNextDay, southMarketFairOffer, weekendMarketOffer, weekendWaves, southFairRules } from './campaign/south-market-fair.ts';
export type { SouthMarketFair, SouthMarketFairSlot, WeekendMarketPlan } from './types.ts';
export { DISTRICT_ACTIVITIES, GRADUATION, graduationOffer, graduationSplit, isGraduation, DISTRICT_ACTIVITY_LOG_LIMIT, activeDistrictActivity, activeDistrictActivityCrew, districtActivityDonors, districtActivityOffer, districtActivityPeakDistrict, districtActivityRecords, districtActivityWaves, eastTrainWindows, isDistrictActivityDistrict, reservesDistrictActivityCrew, scoreActivityBatches } from './campaign/district-activities.ts';
export { EAST_STATION_OPEN_PRICE, EAST_STATION_REVEAL_STAR, EAST_STATION_STATION_BASE } from './campaign/east-station.ts';
export type { DistrictActivity, DistrictActivityCrew, DistrictActivityDistrict, DistrictActivityMode } from './types.ts';
export { buildCampaignWorld, eastStationCanReveal, eastStationShown, expandEastStation, expandSouthMarket, refreshShops, southMarketShown } from './campaign/map.ts';
export { campaignArrivals, districtLambda, openingOrdersOf } from './campaign/arrivals.ts';
export { currentOpeningMultiplier, districtOpenDay, officePreparationUntilDay, openingMultiplier, openingPhase } from './campaign/opening.ts';
export type { OpeningPhase } from './campaign/opening.ts';
export { districtPatienceSeconds, orderPatienceSteps, patienceSteps, shortestPatienceSteps } from './campaign/patience.ts';
export { applyCommand, quoteCommand, upgradePrice } from './campaign/commands.ts';
export type { Command, CommandFailure, CommandQuote, CommandResult, CommandType, PriceKind } from './campaign/commands.ts';
export { bayCap, bayPrice, cargoPrice, doubleBoxPrice, dronePrice, gatePrice, maxStationsOf, nearestLandingPrice, pricesOf, stationBasePrice, stationPrice } from './campaign/prices.ts';
export { bayCount, droneCount, fleetOf, inboundTo, nearestFreeStation, stationCount } from './systems/stations.ts';
export { DISTRICT_NAMES, RULE_NAMES } from './strings.ts';
// ---- 经营模式：日结、口碑、解锁、两套策略、高峰小结、便签 ----
export { settleDay } from './campaign/settle.ts';
export { DISPATCHER_PRICE, DISPATCH_BACKLOG_MAX, DISPATCH_PERIODS, applyDispatcher, dispatcherAvailable, dispatchPeriodAt } from './campaign/dispatcher.ts';
export { ANNIVERSARIES } from '../content/anniversaries.ts';
export { DECORATIONS, REGULAR_TARGET, isAnniversaryDecoration, canDecorate, decorationsAvailable, neighborhoodAvailable } from './campaign/neighborhood.ts';
export { HANDBOOK_DECORATION_IDS, HANDBOOK_GOAL_IDS, HANDBOOK_V1 } from '../content/handbook_v1.ts';
export type { HandbookDecoration, HandbookGoalId } from '../content/handbook_v1.ts';
export { busiestDroneOnDay, handbookAvailable, handbookBest, handbookDecorationUnlocked, handbookDecorationsUnlocked, handbookDistrictTotal, handbookDoneCount, handbookDoneDay, isHandbookDecoration, judgeHandbookDay, judgeHandbookPeak } from './campaign/handbook.ts';
export { dailyPhase } from './campaign/daily.ts';
export { DAILY_REWARD_KINDS, DAILY_REWARD_V1 } from '../content/daily_reward_v1.ts';
export type { DailyRewardKind } from '../content/daily_reward_v1.ts';
export { activeRewardKind, rewardAmountFactor, rewardHandlingFactor, rewardSpeedFactor } from './campaign/daily-reward-effects.ts';
export { canChooseReward, chooseRewardCard, enableDailyRewards, lockDailyReward, mirrorDailyReward, offerDailyReward, retireLoans, rewardAvailable, selectedRewardIndex } from './campaign/daily-reward.ts';
export { earlyTagsPending, openEarlyDays } from './campaign/early-days.ts';
export { decideStar, districtNote, keepRule, meetsRule, pct, pickNoteKind, protectedRanges, resultStep, starRule, tallyResults, windowOfDay } from './campaign/rating.ts';
export type { DistrictNote, NoteKind, ResultCounts, StarDecision, StepRange } from './campaign/rating.ts';
export { UNLOCK_KEYS, businessStarted, districtShown, isUnlocked, lockedUnlocks, refreshUnlocks, ruleLock, ruleOffered, ruleOpen, showKeyOf, unlock } from './campaign/unlocks.ts';
export type { RuleLock } from './campaign/unlocks.ts';
export { autoPoolAfterDoubleBox, ruleSetAt, ruleSetInForce, splitRuleSets, switchRuleSet } from './campaign/rulesets.ts';
export { lastPeakTicket, peakRecord, pickExtra, pickMain, pickSentences, recordPeakSummary, sharesOf100 } from './campaign/summary.ts';
export { districtGoal, goalOf, goalRule, judgeable, liveRows, peakGoals, reachesLine, recordPeakGoals } from './campaign/goals.ts';
export type { LiveRow, LiveView } from './campaign/goals.ts';
export { attachBaseline, finishShadow, forwardToShadow, isForwarded, openShadow, replayOnCopy } from './campaign/shadow.ts';
export type { BaselineDraft, Shadow } from './campaign/shadow.ts';
export { FLEET_CLASSES, FleetClass, busySegmentOf, emptyTally, fleetClassOf, isBackFlight, recordFleet, recordSortie, resetPeakTally, takeDayBusy } from './campaign/fleet.ts';
export { gainTotal, incomeStanding, peakGain, peakStanding } from './campaign/records.ts';
export { canTrackEffect, dropEffectWatches, effectValue, recordTwin, settleEffects, watchPurchase } from './campaign/effects.ts';
export { ordersPerTrip, tripsOf } from './campaign/trips.ts';
export type { PeakStanding, Standing } from './campaign/records.ts';
export type { PeakTicket, SentenceInput, Sentences } from './campaign/summary.ts';
export { TIP_IDS, hasTip, markTipRead, pushTip, tipsPhase, unreadTips } from './campaign/tips.ts';
export { newShopAt, placeDirection } from './campaign/places.ts';
export type { PlaceRect } from './campaign/places.ts';
// ---- 经营模式：离开期间的进账 ----
export { AWAY_CAP_SECONDS, AWAY_DAY_SECONDS, AWAY_LOG_LIMIT, AWAY_MAX_DAYS, AWAY_PERCENT, quoteAway, settleAway } from './campaign/away.ts';
export type { AwayQuote } from './campaign/away.ts';
export type * from './types.ts';
export { weekSupportAdvice, weekSupportHistory } from './campaign/week-support.ts';
export { MILESTONE_IDS, MILESTONE_REWARDS, REWARD_LIMITS, SERVICE_TARGETS, addOnTime, emptyServiceProgress, forecastChargeLimit, milestoneOptions, recordBusinessTier, recordServiceDay } from './campaign/progress.ts';
export {
  OPERATING_WEEK_DAYS, OPERATING_WEEK_REQUIRED_DAYS, OPERATING_WEEK_TARGET_RATE, OPERATING_WEEK_OTHER_RATE,
  OPERATING_WEEK_TARGET_MIN_ORDERS, OPERATING_WEEK_OTHER_MIN_ORDERS, OPERATING_WEEK_PEAK_BOOST,
  OPERATING_WEEK_MEAL_FIRST_TICK, OPERATING_WEEK_MEAL_SECOND_TICK,
  operatingWeekAvailable, operatingWeekStartDay, operatingWeekFocus, operatingWeekPeakResult, operatingWeekSupportEditDay, operatingWeekSupportPlan, operatingWeekTargetMinOrders,
  WEEK_COMMISSION_DAYS, commissionDayMet, commissionProgress, weekCommissions, weekStamps,
  activeWeekSupport, operatingWeekDonorDrones, operatingWeekMealPlan, operatingWeekMealEditDay,
} from './campaign/operating-week.ts';
