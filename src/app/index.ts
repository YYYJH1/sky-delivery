// 运行循环的公开接口。界面层只从这里引用。
export { COAST, COAST_MAPS } from './coast-map.ts';
export type { CoastLayout, CoastPlan, CoastPoint, CoastRoof, CoastShop, CoastTide } from './coast-map.ts';
export { createCoastPractice } from './coast.ts';
export type { CoastPractice, CoastScore } from './coast.ts';
export { AUTOSAVE_INTERVAL_STEPS, CHANGE_SAVE_DELAY_MS, autosaveReason, milestonesBetween } from './autosave.ts';
export type { AutosaveInput, AutosaveReason, Milestones } from './autosave.ts';
export { BACKGROUND_MAX_STEPS, BACKGROUND_TICK_MS, IDLE_POLL_MS, attachBrowser, browserEnv } from './browser.ts';
export type { Attached, AttachOptions, BrowserEnv, DriverHooks } from './browser.ts';
export { shiftPractices } from './shift-practice.ts';
export type { ShiftPractice } from './shift-practice.ts';
export { CHALLENGES, DOUBLE_PEAK_CHALLENGE, EAST_TRAINS_CHALLENGE, FIRST_SHIFT_CHALLENGE, MEAL_RUSH_CHALLENGE, MEAL_RUSH_SHOP_IDS, PLAZA_GROUND_CHALLENGE, PLAZA_RELAY_CHALLENGE, RAIN_SHIFT_CHALLENGE, TWIN_FERRIES_CHALLENGE, VALLEY_NIGHT_CHALLENGE, WATER_MARKET_CHALLENGE, challengeDeliveryHotspots, challengeStationRoofs, createChallenge, createDoublePeakChallenge, createEastTrainsChallenge, createFirstShiftChallenge, createPlazaGroundChallenge, createTwinFerriesChallenge, createValleyNightChallenge } from './challenge.ts';
export type { Challenge, ChallengeAirspaceView, ChallengeDefinition, ChallengeOptions, ChallengeGoalKey, ChallengeGoalView, ChallengeId, ChallengeListedView, ChallengePhase, ChallengeSession, ChallengeView, DoublePeakView, EastTrainsChallenge, EastTrainsControls, EastTrainsDefinition, EastTrainsView, FirstShiftChallenge, FirstShiftDefinition, MealBatchNumber, MealBatchView, PlazaGroundChallenge, PlazaGroundControls, PlazaGroundDefinition, PlazaGroundView, TwinFerriesChallenge, TwinFerriesDefinition, ValleyNightChallenge, ValleyNightControls, ValleyNightDefinition, ValleyNightView } from './challenge.ts';
export { CLOSING, closingMap, runClosing } from './south-closing.ts';
export type { ClosingGroup, ClosingRoof, ClosingSlot, ClosingResult } from './south-closing.ts';
export { decodeChallengeCode, encodeChallengeCode } from './challenge-code.ts';
export type { ChallengeCodeFailure, ChallengeCodeResult, ChallengeCodeStage } from './challenge-code.ts';
export { CANDIDATE_LIMIT, MAX_ORDER_NUMBER, ORIGINAL_ORDERS, availableOrders, candidateOrders, challengeTraffic, isOrderNumber, nextOrderNumber, orderSeed, skipReason } from './challenge-orders.ts';
export type { OrderLevel, SkipReason } from './challenge-orders.ts';
export { EAST_TRAINS_DEFAULT_PLAN, EAST_TRAINS_LAYOUT, EAST_TRAINS_SHOP, EAST_TRAINS_STATIONS, EAST_TRAINS_WINDOWS, loanSpan } from './east-trains.ts';
export type { EastTrainsLayout, EastTrainsPlan, EastTrainsLoanTrains, EastTrainsStationLayout } from './east-trains.ts';
export { TWIN_FERRIES_BASE_STATION, TWIN_FERRIES_BIG_BAYS, TWIN_FERRIES_LAYOUT, TWIN_FERRIES_MIXED_CAP, TWIN_FERRIES_ROOFS, TWIN_FERRIES_SHOPS, TWIN_FERRIES_SITE_CAP, twinFerriesAllows, twinFerriesDroneCap, twinFerriesDroneCount, twinFerriesKind, twinFerriesKindCap, twinFerriesRole, twinFerriesSites, twinFerriesView } from './twin-ferries.ts';
export type { TwinFerriesKind, TwinFerriesLayout, TwinFerriesRole, TwinFerriesSite, TwinFerriesView } from './twin-ferries.ts';
export {
  PLAZA_GROUND_DEFAULT_PLAN, PLAZA_GROUND_DROP, PLAZA_GROUND_DROP_NODE, PLAZA_GROUND_LAYOUT, PLAZA_GROUND_NETWORK, PLAZA_GROUND_NODES, PLAZA_GROUND_OFFICE_STATION,
  PLAZA_GROUND_SHOPS, PLAZA_GROUND_STATION_NODE,
} from './plaza-ground.ts';
export type { PlazaGroundPlan } from './plaza-ground.ts';
export {
  VALLEY_NIGHT_AIRSPACE, VALLEY_NIGHT_BUDGET, VALLEY_NIGHT_DEFAULT_PLAN, VALLEY_NIGHT_LAYOUT, VALLEY_NIGHT_NODES, VALLEY_NIGHT_TRANSFER_SPOT, VALLEY_NIGHT_WEST_STATION,
  valleyNightGroup,
} from './valley-night.ts';
export type { ValleyNightGroup, ValleyNightPlan, ValleyNightReach, ValleyNightStation } from './valley-night.ts';
export { AWAY_AFTER_MS, CATCH_UP_STEPS_PER_FRAME, MAX_STEPS_PER_FRAME, SPEEDS, awaySecondsSince, createLoop } from './loop.ts';
export type { FrameResult, Loop, LoopOptions, ResumeOutcome, Speed } from './loop.ts';
export { FRAME_TOLERANCE_MS, FRONT_FPS, IDLE_REFRESH_MS, IDLE_UI_MS, INPUT_GRACE_MS, MINI_FPS, UI_INTERVAL_MS, UNFOCUSED_FPS, audienceOf, createPacer } from './pacer.ts';
export type { Audience, FrameFacts, FramePlan, Pacer, PacerOptions, WindowView } from './pacer.ts';
export { createPlay } from './play.ts';
export type { Play, PlayOptions } from './play.ts';
export { MAX_TWINS, createTwins, twinCommand } from './twins.ts';
export type { TwinCopy, TwinSet } from './twins.ts';
export {
  DEFAULT_SEQUENCES,
  HORIZON_PEAKS,
  advanceTo,
  applyOption,
  copyFull,
  copyShared,
  emptyTiming,
  forecast,
  forecastBatch,
  forecastEndStep,
  forecastPartRuns,
  forecastRuns,
  mergeForecast,
  openCopy,
  quoteFleetExpansion,
  sequenceSeed,
  signTestThreshold,
  summarizeForecast,
  verdictOf,
} from './forecast.ts';
export type { ForecastAction, ForecastDone, ForecastParams, ForecastPart, ForecastResult, ForecastTiming, ForecastUnavailable, ForecastVerdict, StateCopier } from './forecast.ts';
export { ForecastCancelled, MAX_FORECAST_WORKERS, createForecastClient, defaultWorkerCount, disposeForecast, requestForecast, splitRange, workerCountFor } from './forecast-client.ts';
export type { ForecastClient, ForecastClientOptions, ForecastHandle, WorkerLike } from './forecast-client.ts';
// 后台线程的文件（forecast-worker.ts）不从这里导出：它在线程里才有入口，界面和测试需要它的类型时直接引用那个文件
export { createSession } from './session.ts';
export type { SaveReport, Session, SessionHost, SessionOptions } from './session.ts';
export { requestRoofForecast } from './roof-forecast-client.ts';
export type { RoofForecastHandle } from './roof-forecast-client.ts';
export type { RoofForecastResult, RoofQuality } from './roof-forecast.ts';
