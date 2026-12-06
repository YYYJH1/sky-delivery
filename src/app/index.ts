// 运行循环的公开接口。界面层只从这里引用。
export { AUTOSAVE_INTERVAL_STEPS, CHANGE_SAVE_DELAY_MS, autosaveReason, milestonesBetween } from './autosave.ts';
export type { AutosaveInput, AutosaveReason, Milestones } from './autosave.ts';
export { attachBrowser, browserEnv } from './browser.ts';
export type { Attached, BrowserEnv } from './browser.ts';
export { CHALLENGES, DOUBLE_PEAK_CHALLENGE, EAST_TRAINS_CHALLENGE, FIRST_SHIFT_CHALLENGE, MEAL_RUSH_CHALLENGE, MEAL_RUSH_SHOP_IDS, PLAZA_GROUND_CHALLENGE, PLAZA_RELAY_CHALLENGE, RAIN_SHIFT_CHALLENGE, TWIN_FERRIES_CHALLENGE, WATER_MARKET_CHALLENGE, challengeDeliveryHotspots, challengeStationRoofs, createChallenge, createDoublePeakChallenge, createEastTrainsChallenge, createFirstShiftChallenge, createPlazaGroundChallenge, createTwinFerriesChallenge } from './challenge.ts';
export type { Challenge, ChallengeAirspaceView, ChallengeDefinition, ChallengeGoalKey, ChallengeGoalView, ChallengeId, ChallengeListedView, ChallengePhase, ChallengeSession, ChallengeView, DoublePeakView, EastTrainsChallenge, EastTrainsControls, EastTrainsDefinition, EastTrainsView, FirstShiftChallenge, FirstShiftDefinition, MealBatchNumber, MealBatchView, PlazaGroundChallenge, PlazaGroundControls, PlazaGroundDefinition, PlazaGroundView, TwinFerriesChallenge, TwinFerriesDefinition } from './challenge.ts';
export { EAST_TRAINS_DEFAULT_PLAN, EAST_TRAINS_LAYOUT, EAST_TRAINS_SHOP, EAST_TRAINS_STATIONS, EAST_TRAINS_WINDOWS, loanSpan } from './east-trains.ts';
export type { EastTrainsLayout, EastTrainsPlan, EastTrainsLoanTrains, EastTrainsStationLayout } from './east-trains.ts';
export { TWIN_FERRIES_BASE_STATION, TWIN_FERRIES_BIG_BAYS, TWIN_FERRIES_LAYOUT, TWIN_FERRIES_MIXED_CAP, TWIN_FERRIES_ROOFS, TWIN_FERRIES_SHOPS, TWIN_FERRIES_SITE_CAP, twinFerriesAllows, twinFerriesDroneCap, twinFerriesDroneCount, twinFerriesKind, twinFerriesKindCap, twinFerriesRole, twinFerriesSites, twinFerriesView } from './twin-ferries.ts';
export type { TwinFerriesKind, TwinFerriesLayout, TwinFerriesRole, TwinFerriesSite, TwinFerriesView } from './twin-ferries.ts';
export {
  PLAZA_GROUND_DEFAULT_PLAN, PLAZA_GROUND_DROP, PLAZA_GROUND_DROP_NODE, PLAZA_GROUND_LAYOUT, PLAZA_GROUND_NETWORK, PLAZA_GROUND_NODES, PLAZA_GROUND_OFFICE_STATION,
  PLAZA_GROUND_SHOPS, PLAZA_GROUND_STATION_NODE,
} from './plaza-ground.ts';
export type { PlazaGroundPlan } from './plaza-ground.ts';
export { AWAY_AFTER_MS, CATCH_UP_STEPS_PER_FRAME, MAX_STEPS_PER_FRAME, SPEEDS, awaySecondsSince, createLoop } from './loop.ts';
export type { FrameResult, Loop, LoopOptions, ResumeOutcome, Speed } from './loop.ts';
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
