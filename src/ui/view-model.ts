// 从状态算出界面数据：小票、日程纸条、价签、改装列表、每座站的小卡、候选屋顶，
// 以及片区纸条、调度台、高峰小结和日结的长小票、便签、结局。
// 界面里读游戏状态的地方都集中在这几个纯函数模块里（本文件、board.ts、note.ts、live.ts、tickets.ts、tips.ts、tags.ts、card.ts）。
// 界面的部件只拿到这里算好的数据，不直接读状态。
// 纯函数，不改状态，不碰 DOM，不读系统时钟。界面每秒最多算十次，所以要保持便宜。
import { STR, districtName, fmt } from '../content/strings.ts';
import type { DistrictIndex } from '../content/strings.ts';
import { DEMO } from '../content/edition.ts';
import type { RoofSize } from '../content/table_types.ts';
import { DAY_STEPS, RANGE, SPEED, DISTRICT_CAMPUS, DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET, DroneState, LANDING_PADS_V1, dronePrice, earlyTagsPending, extensionRoof, fleetBatteryCapacity, fleetCruiseSpeed, endingDistrictCount, fleetOf, isLandingPad, isOriginalCity, isUnlocked, judgeable, landingPadCount, landingPadLimit, mapForCity, quoteCommand, regularStationCount, regularStationSlots, southMarketShown, stationBayCap } from '../core/index.ts';
import type { Command, SimState } from '../core/index.ts';
import { quoteFleetExpansion } from '../app/index.ts';
import { computeBoard } from './board.ts';
import { districtActivitiesView } from './district-activities.ts';
import type { DistrictActivitiesView } from './district-activities.ts';
import type { BoardOffer, BoardView } from './board.ts';
import { businessPanelView, earlyEventView, endingBreakfastTrial, mealProgress } from './business.ts';
import type { BusinessPanelView, BusinessView, EventView } from './business.ts';
import { buyLines, freeBaysOf, stationRecent } from './card.ts';
import { dailyAirspace } from './daily-airspace.ts';
import { demoLastDay } from './demo-end.ts';
import type { DailyAirspaceView } from './daily-airspace.ts';
import { dispatcherView } from './dispatcher.ts';
import { groundView } from './ground.ts';
import type { GroundView } from './ground.ts';
import { transferView } from './transfer.ts';
import type { TransferView } from './transfer.ts';
import type { DispatcherView } from './dispatcher.ts';
import type { BuyLine, StationRecent } from './card.ts';
import { forecastInfo } from './forecast.ts';
import type { ForecastInfo } from './forecast.ts';
import { liveView } from './live.ts';
import type { LiveView } from './live.ts';
import { wholeMoney } from './money.ts';
import { noteDistrictFor, noteView, openDistricts } from './note.ts';
import type { CampusFleetView, NoteView } from './note.ts';
import { candidateRoofs, extensionCandidates } from './roofs.ts';
import { procurementView } from './procurement.ts';
import type { ProcurementView } from './procurement.ts';
import type { CandidateRoof } from './roofs.ts';
import { WATER_MARKET_BAND, activePeak, busyCells, clockText, dayFraction, dayNumber } from './schedule.ts';
import { cityWeek, shiftReview } from './shift-review.ts';
import { serviceView } from './service.ts';
import { reportView } from './report.ts';
import { recentRoutePeaks } from './route-replay.ts';
import type { RoutePeakEntry } from './route-replay.ts';
import type { ReportView } from './report.ts';
import { handbookShown, handbookView } from './handbook.ts';
import type { HandbookView } from './handbook.ts';
import { decorationView, neighborhoodView } from './neighborhood.ts';
import type { DecorationView, NeighborhoodView } from './neighborhood.ts';
import { operatingWeekView } from './operating-week.ts';
import type { OperatingWeekView } from './operating-week.ts';
import { southFairView } from './south-fair.ts';
import type { SouthFairView } from './south-fair.ts';
import type { ServiceView } from './service.ts';
import type { BusyCell, MarketBand, PeakKey } from './schedule.ts';
import { OFFICE_STARTER_FLEET, OFFICE_STARTER_FLEET_PRICE, airPickupItem, buildStationPrompt, buildTag, doubleBoxItem, fleetUpgradeRows, gateItem, gateRows, mechanicOffer, mechanicWork, nearbyLandingItem, openDistrictTags, padBundlePrice, stationTags, tripleBoxItem } from './tags.ts';
import type { MechanicOffer, OpenDistrictTag, StationTags, TagState, UpgradeItem } from './tags.ts';
import { latestDayEnd, latestSummary } from './tickets.ts';
import type { DayEndView, SummaryView } from './tickets.ts';
import { currentTip, endingText } from './tips.ts';
import type { TipView } from './tips.ts';

export { wholeMoney };

/**
 * 选中一座站时，小卡里「退回」按钮要做的事。what 是退的东西，小卡里那一行字按它分别写：
 * 无人机、货运无人机、停机位，退整座站时是站点或起降点。
 */
export interface RefundOption {
  readonly what: 'drone' | 'cargo' | 'bay' | 'station' | 'pad';
  readonly command: Command;
  /** 退回的钱，取自核心。 */
  readonly amount: number;
}

/** 一座站的小卡，以及对它操作的价签。 */
export interface StationCard {
  readonly decorations: DecorationView;
  readonly id: number;
  readonly landingPad: boolean;
  /** 站的编号，从 1 起，画在屋顶上。站可以退回再建，编号不回收，所以会超过站的个数。 */
  readonly number: number;
  readonly bays: number;
  /** 空着的停机位：停机位减去归属本站的无人机占的数目，货运无人机一架占两个。 */
  readonly freeBays: number;
  readonly bayLimit: number;
  readonly drones: number;
  /** 其中货运无人机的架数。 */
  readonly cargo: number;
  readonly gateLevel: number;
  readonly extensionSize?: RoofSize;
  readonly extensionCandidates?: readonly CandidateRoof[];
  /** 在站点上空等降落的飞机数。 */
  readonly holding: number;
  /** 已接单、在起降口排队等放行起飞的无人机数。口径与地图上这座站旁边的「等待起飞」相同：在起降口的队列里，或者停在停机位上已经有了路线。 */
  readonly takeoffWaiting: number;
  readonly tags: StationTags;
  /** 起降口的下一级，站点小卡的购买列表用。 */
  readonly gate: UpgradeItem;
  /** 改装单里起降口的两行，2 级和 3 级。 */
  readonly gates: readonly [UpgradeItem, UpgradeItem];
  /** 最近一场高峰里这座站的一行，没有记录时只有一句话。 */
  readonly recent: StationRecent;
  /** 价签还没开放、站里空着停机位时，写什么时候能买无人机和价格。只有原城新开的局有，其余为 null。 */
  readonly buySoon: string | null;
  /** 本站可购买的几项：新增停机位、购买无人机、购买货运无人机（山城才有）、起降口的下一级。 */
  readonly buy: readonly BuyLine[];
  readonly fleetExpansion?: { readonly price: number; readonly shortfall: number };
  readonly refund: RefundOption | null;
}

export interface BuildInfo {
  readonly tag: TagState;
  /** 能不能进入选屋顶的状态：站数没到上限，并且有空着的候选屋顶。 */
  readonly canEnter: boolean;
  readonly candidates: readonly CandidateRoof[];
}

export type OfficeSetupView =
  | { readonly kind: 'roof'; readonly total: number; readonly shortfall: number }
  | { readonly kind: 'fleet'; readonly station: number; readonly count: number; readonly total: number; readonly shortfall: number; readonly buy: TagState };

export interface UiData {
  readonly step: number;
  /** 第几天，从 1 起。 */
  readonly day: number;
  /** 游戏内的时刻，如 12:05。 */
  readonly clock: string;
  /** 当前时刻在一天里的位置，0 到 1。 */
  readonly dayFraction: number;
  readonly peak: PeakKey | null;
  readonly marketBand: MarketBand | null;
  /** 每天定时的限飞（山城的夜市限飞）今天的样子，日程纸条上标出时段，地图上提前画出限飞区。没有时为 null。 */
  readonly dailyAirspace: DailyAirspaceView | null;
  /** 山城谷地环路上的车库：新建的价签和选址、每座车库的小卡、派单方式。没有或者谷地还没开通时为 null。 */
  readonly ground: GroundView | null;
  /** 山城谷地四角的充电站：新建的价签和选址、每座充电站的小卡。没有或者谷地还没开通时为 null。 */
  readonly transfer: TransferView | null;
  /** 高峰进行中各片区已有的结果和这一场的目标，不在高峰里为 null。 */
  readonly live: LiveView | null;
  /** 余额，向下取整：显示的数够买什么，就真的能买。 */
  readonly balance: number;
  readonly service: ServiceView;
  /** 试玩版的最后一天：两项目标已经达成，结束的那次日结还没有到。完整版里一直是 false。 */
  readonly demoLastDay: boolean;
  readonly cityWeek: ReturnType<typeof cityWeek>;
  readonly shifts: ReturnType<typeof shiftReview>;
  readonly report: ReportView | null;
  readonly neighborhood: NeighborhoodView;
  readonly dispatcher: DispatcherView | null;
  /** 今天的进账，按送达的那一天算。 */
  readonly earned: number;
  readonly build: BuildInfo;
  readonly officeSetup: OfficeSetupView | null;
  readonly canFocusDistricts: boolean;
  readonly districtGuide: string | null;
  readonly southMarketShown: boolean;
  readonly southMarketSetup: { readonly total: number } | null;
  readonly eastStationSetup: { readonly total: number } | null;
  readonly southFair: SouthFairView | null;
  readonly districtActivities: DistrictActivitiesView | null;
  readonly operatingWeek: OperatingWeekView | null;
  readonly lastStationSlot: boolean;
  /** 选建站屋顶时的提示，见 buildStationPrompt。 */
  readonly buildPrompt: string;
  readonly padBuild: (BuildInfo & { readonly count: number; readonly limit: number; readonly drones: number; readonly sequences: number }) | null;
  /** 还在用的站，按编号从小到大。 */
  readonly stations: readonly StationCard[];
  /** 没有选中站点时，「加停机位」和「添飞机」价签参照哪座站：编号最小的站，没有站时为 null。 */
  readonly fallbackStation: number | null;
  /** 没有选中站点时，改装单里起降口的两行：都写请先选择站点。 */
  readonly gatesWithoutStation: readonly [UpgradeItem, UpgradeItem];
  readonly doubleBox: UpgradeItem;
  readonly tripleBox?: UpgradeItem;
  /** 返程接单：结局之后才有，能买，或者买下之后的开关。 */
  readonly airPickup?: UpgradeItem;
  /** 就近降落：没开放，能买，或者买下之后的开关。 */
  readonly nearbyLanding: UpgradeItem;
  readonly fleetUpgrades: readonly UpgradeItem[];
  /** 巡航速度和满电航程是与基础机型比的百分数，每趟最多几份是份数。 */
  readonly equipment: { readonly speedPct: number; readonly rangePct: number; readonly capacity: number };
  readonly mechanic: MechanicOffer | null;
  readonly mechanicWork: string | null;
  readonly procurement: ProcurementView | null;
  /**
   * 价签和改装面板要不要显示，开放之前整排价签都不出现。
   * 原城新开的局在第一场高峰小结之后开放，别的局在第一次日结之后、余额达到内容表里的数时开放。
   */
  readonly tagsShown: boolean;
  /** 开局的几张订单还没有都有结果，自动派单没有打开，要玩家自己点订单派无人机。 */
  readonly manualDispatch: boolean;
  readonly business: BusinessView | null;
  readonly businessPanel: BusinessPanelView | null;
  readonly mealProgress: string | null;
  /** 结局之前的事件（下雨、店庆、业务突增）：日程纸条上的预报和时段标记。结局之后的事件在 businessPanel 里，这里为 null。 */
  readonly events: EventView | null;
  readonly businessActionCount: number;
  /**
   * 核心里双层货箱的开放项是否已经打开。它随价签一起开放，价签出现之后改装单总是列出双层货箱，不再看这一项，
   * 留在这里只反映开放项的状态。
   */
  readonly doubleBoxShown: boolean;
  /** 日程纸条上的运力占用带：最近一次日结记录里的 24 格。没有日结记录，或者是存档格式 3 以前的记录时为 null，不画这条带。 */
  readonly busy: readonly BusyCell[] | null;
  /** 数据员的推演次数。数据员没到岗时为 null，改装单、站点小卡和调度台上都没有「推演」按钮，推演次数也不写。 */
  readonly forecast: ForecastInfo | null;
  /** 已经显示、还没开通的片区，各带一张开通价签。 */
  readonly openTags: readonly OpenDistrictTag[];
  /** 片区纸条：当前显示的片区。 */
  readonly note: NoteView;
  /** 已经开通的片区，点纸条上的片区名在它们之间轮换。 */
  readonly noteChoices: readonly number[];
  /** 已经开通的片区和各自的星级，窄条左栏一个片区一行。 */
  readonly districtStars: readonly { readonly district: number; readonly name: string; readonly star: number }[];
  /** 调度台，「调度策略」一栏开放之前为 null。 */
  readonly board: BoardView | null;
  /** 最近的高峰小结，今天还没有小结时为 null。 */
  readonly summary: SummaryView | null;
  /** 最近一次日结，只在日结小票开着时才算。 */
  readonly dayEnd: DayEndView | null;
  readonly hasDayEnd: boolean;
  /** 配送数据里列出的最近几场高峰：订单还在状态里、能回看航线的，新的在前。 */
  readonly routePeaks: readonly RoutePeakEntry[];
  /** 菜单里有「成就」：原城的经营档，第一次日结之后。 */
  readonly handbookShown: boolean;
  /** 成就的内容，只在成就开着时才算，别的时候为 null。 */
  readonly handbook: HandbookView | null;
  /** 现在贴出来的便签。 */
  readonly tip: TipView | null;
  /** 到了结局时的文字。 */
  readonly ending: string | null;
  readonly endingBreakfastTrial: number | null;
}

/** 界面自己的选择，不是游戏状态：片区纸条看哪个片区，调度台展开后看哪一套，日结小票开着没有。 */
export interface UiView {
  readonly noteDistrict: number;
  /** 页签选的那一套，null 是跟着现在生效的那一套。 */
  readonly boardPeak: PeakKey | null;
  /** 开班前预览即将生效的那套策略。 */
  readonly boardActivePeak?: PeakKey;
  /** 调度台只列出的栏和卡，挑战里有的关卡才写。 */
  readonly boardOffer?: BoardOffer;
  readonly dayEndOpen: boolean;
  readonly reportOpen?: boolean;
  readonly operatingWeekOpen?: boolean;
  /** 成就开着：要算它的内容。 */
  readonly handbookOpen?: boolean;
  /** 挑战成绩里已经有通过的关：站点小卡上的信号旗选项放开。成绩不在经营档里，由页面启动时读到之后给。 */
  readonly flagUnlocked?: boolean;
}

export const DEFAULT_VIEW: UiView = { noteDistrict: 0, boardPeak: null, dayEndOpen: false };

/** 小卡里退回一行的文字：当日{购买或新增或新建}的{退的东西}可退还 ¥{退回的钱}。 */
export function refundLine(option: RefundOption): string {
  return fmt(STR.system.refundAvailable[option.what], { refund: option.amount });
}

/**
 * 今天买的东西可以退回时，给小卡的退回按钮。先退飞机，再退停机位，最后退站，也就是买的顺序倒过来。
 * 退的是货运无人机时 what 写 cargo，退整座站时起降点写 pad，普通站点写 station。
 */
export function refundOption(state: SimState, station: number): RefundOption | null {
  for (let i = state.drones.length - 1; i >= 0; i--) {
    const drone = state.drones[i];
    if (drone === undefined || drone.removed || drone.home !== station) continue;
    const command: Command = { type: 'refundDrone', drone: drone.id };
    const quote = quoteCommand(state, command);
    if (quote.ok) return { what: drone.kind === 'cargo' ? 'cargo' : 'drone', command, amount: quote.price };
  }
  const bay: Command = { type: 'refundBay', station };
  const bayQuote = quoteCommand(state, bay);
  if (bayQuote.ok) return { what: 'bay', command: bay, amount: bayQuote.price };
  const whole: Command = { type: 'refundStation', station };
  const wholeQuote = quoteCommand(state, whole);
  if (wholeQuote.ok) return { what: isLandingPad(state, station) ? 'pad' : 'station', command: whole, amount: wholeQuote.price };
  return null;
}

function holdingAt(state: SimState, station: number): number {
  let n = 0;
  for (const d of state.drones) if (!d.removed && d.state === DroneState.LandQueue && d.station === station) n++;
  return n;
}

/** 在这座站里等待起飞的无人机数：在起降口的队列里，或者停在停机位上已经接了单、路线不空。与地图上的画法同一个口径，这里不引用渲染模块，自己数。 */
function takeoffAt(state: SimState, station: number): number {
  let n = 0;
  for (const d of state.drones) {
    if (d.removed || d.station !== station) continue;
    if (d.state === DroneState.TakeoffQueue || (d.state === DroneState.Dock && d.route.length > 0)) n++;
  }
  return n;
}

/** 归属这座站、没有退回的货运无人机架数，借来的不算。 */
function cargoAt(state: SimState, station: number): number {
  let n = 0;
  for (const d of state.drones) if (!d.removed && d.home === station && d.loan === undefined && d.kind === 'cargo') n++;
  return n;
}

function stationCard(state: SimState, id: number, flagUnlocked: boolean): StationCard | null {
  const campaign = state.campaign;
  if (campaign === null) return null;
  const station = state.stations[id];
  const info = campaign.stations[id];
  if (station === undefined || info === undefined || station.removed) return null;
  const tags = stationTags(state, id);
  const gate = gateItem(state, id);
  const extension = extensionRoof(state, id);
  const candidates = extensionCandidates(state, id);
  const drones = fleetOf(state, id);
  const bayLimit = stationBayCap(state, id);
  const expansion = drones === station.bays && station.bays < bayLimit ? quoteFleetExpansion(state, id) : null;
  const freeBays = freeBaysOf(state, id);
  return {
    id,
    decorations: decorationView(state, id, flagUnlocked),
    landingPad: isLandingPad(state, id),
    number: id + 1,
    bays: station.bays,
    freeBays,
    bayLimit,
    drones,
    cargo: cargoAt(state, id),
    gateLevel: info.gateLevel,
    ...(extension === undefined ? {} : { extensionSize: extension.size }),
    ...(candidates.length === 0 ? {} : { extensionCandidates: candidates }),
    holding: holdingAt(state, id),
    takeoffWaiting: takeoffAt(state, id),
    tags,
    gate,
    gates: gateRows(state, id),
    recent: stationRecent(state, id),
    buySoon: freeBays > 0 && earlyTagsPending(state) ? fmt(STR.hud.card.buySoon, { price: tags.addDrone.price }) : null,
    buy: buyLines(state, id, tags, gate),
    ...(expansion !== null && (expansion.ok || expansion.reason === 'notEnoughMoney') ? {
      fleetExpansion: { price: expansion.price, shortfall: Math.max(0, Math.ceil(expansion.price - campaign.money)) },
    } : {}),
    refund: refundOption(state, id),
  };
}

/**
 * 改装单先列双层货箱、两级起降口、就近降落，再列机队改装和结局后的货箱、返程接单。
 * 价签出现之后双层货箱总是列出，它随价签开放。起降口看选中的站（selected 是站的编号）：
 * 没选站，或者选中的站已经退回时，两行都写请先选择站点。
 */
export function upgradeRows(d: UiData, selected: number | null): readonly UpgradeItem[] {
  const card = selected === null ? undefined : d.stations.find((s) => s.id === selected);
  const gates = card === undefined ? d.gatesWithoutStation : card.gates;
  return [d.doubleBox, gates[0], gates[1], d.nearbyLanding, ...d.fleetUpgrades, ...(d.tripleBox === undefined ? [] : [d.tripleBox]), ...(d.airPickup === undefined ? [] : [d.airPickup])];
}

function fleetPurchaseRank(station: StationCard): number {
  const { addDrone, addBay } = station.tags;
  if (addDrone.ok || addDrone.reason === 'notEnoughMoney') return 2;
  return addBay.ok || addBay.reason === 'notEnoughMoney' ? 1 : 0;
}

function districtStations(state: SimState, stations: readonly StationCard[], district: number): StationCard[] {
  const roofs = mapForCity(state.config.city).roofs;
  return stations.filter((station) => {
    const site = state.campaign?.stations[station.id];
    return site !== undefined && roofs[site.roof]?.district === district;
  });
}

function officeSetupView(state: SimState, stations: readonly StationCard[], roofs: readonly CandidateRoof[], stationSlots: number): OfficeSetupView | null {
  const { campaign, config } = state;
  const office = campaign?.districts[1];
  if (campaign === null || !isOriginalCity(config.city) || office?.open !== true || office.star >= 3 || !isUnlocked(state, 'priceTags')) return null;
  const balance = wholeMoney(campaign.money);
  const local = districtStations(state, stations, 1);
  const count = local.reduce((sum, station) => sum + station.drones, 0);
  if (count >= OFFICE_STARTER_FLEET) return null;
  local.sort((a, b) => fleetPurchaseRank(b) - fleetPurchaseRank(a) || a.id - b.id);
  const target = local[0];
  if (target !== undefined) {
    let total = 0;
    for (let i = 1; i <= OFFICE_STARTER_FLEET - count; i++) total += dronePrice(target.drones + i);
    return { kind: 'fleet', station: target.id, count, total, shortfall: Math.max(0, total - balance), buy: target.tags.addDrone };
  }
  if (stationSlots <= 0) return null;
  const candidates = roofs.filter((roof) => roof.district === 1 && (roof.ok || roof.reason === 'notEnoughMoney'));
  if (candidates.length === 0) return null;
  const total = Math.min(...candidates.map((roof) => roof.price)) + OFFICE_STARTER_FLEET_PRICE;
  return { kind: 'roof', total, shortfall: Math.max(0, total - balance) };
}

/** 东岛第一座站配好后，根据上一场晚高峰给出增设起降点的总价。纸条只提供一次扩建选择。 */
function bayPadOffer(state: SimState, pads: readonly CandidateRoof[]): CampusFleetView | null {
  const campaign = state.campaign;
  if (!campaign || campaign.ending || campaign.districts[2]!.star >= 4) return null;
  const row = campaign.peaks.findLast(peak => peak.peak === 'evening')?.districts.find(r => r.district === 2);
  if (!row || !judgeable(row.n) || row.onTime === row.n) return null;
  const sites = pads.filter(p => p.district === 2 && (p.ok || p.reason === 'notEnoughMoney'));
  if (!sites.length) return null;
  const total = padBundlePrice(Math.min(...sites.map(p => p.price)));
  return {
    text: fmt(STR.hud.districtNote.bayEvening, { done: row.onTime, total: row.n }),
    action: { kind: 'roof', build: 'buildLandingPad', bundle: true, total, shortfall: Math.max(0, total - wholeMoney(campaign.money)) },
  };
}

/** 按当前报价给出大学城或滨海两岛的下一笔开销。 */
function campusFleetView(state: SimState, stations: readonly StationCard[], district: number,
  pads: readonly CandidateRoof[], roofs: readonly CandidateRoof[]): CampusFleetView | null {
  const { campaign, config } = state;
  const island = config.city === 'harbor' && (district === 1 || district === 2);
  if (campaign === null || !(island || (district === DISTRICT_CAMPUS && isOriginalCity(config.city)))) return null;
  if (island && !campaign.districts[district]?.open) return null;
  const local = districtStations(state, stations, district);
  const count = local.reduce((sum, station) => sum + station.drones, 0);
  const target = LANDING_PADS_V1.bayLimit;
  const east = island && district === 2;
  const pad = east ? local.find(s => s.landingPad && s.drones < target) : undefined;
  if (count >= target && !pad) {
    return east && count < 2 * target && !local.some(s => s.landingPad) ? bayPadOffer(state, pads) : null;
  }
  const text = pad && count >= target
    ? fmt(STR.hud.districtNote.bayPadFleet, { station: pad.number, count: pad.drones, target })
    : fmt(STR.hud.districtNote.campusFleet, { count, target });
  const gap = (price: number) => Math.max(0, price - wholeMoney(campaign.money));
  local.sort((a, b) => fleetPurchaseRank(b) - fleetPurchaseRank(a) || (b.bayLimit - b.drones) - (a.bayLimit - a.drones) || a.id - b.id);
  const station = pad ?? local[0];
  if (station) {
    const { addDrone, addBay } = station.tags;
    const step = (type: 'buyDrone' | 'buyBay', tag: TagState) => ({ type, price: tag.price, shortfall: gap(tag.price) });
    // 暂时有外站飞机占位时，不引导玩家花钱扩建。
    const next = addDrone.ok || addDrone.reason === 'notEnoughMoney' ? step('buyDrone', addDrone)
      : station.drones >= station.bays && (addBay.ok || addBay.reason === 'notEnoughMoney') ? step('buyBay', addBay) : null;
    return { text, action: { kind: 'station', station: station.id, next } };
  }
  const order = island ? ['buildStation', 'buildLandingPad'] as const : ['buildLandingPad', 'buildStation'] as const;
  for (const build of order) {
    const available = (build === 'buildLandingPad' ? pads : roofs).filter(roof =>
      roof.district === district && (roof.ok || roof.reason === 'notEnoughMoney'));
    if (available.length === 0) continue;
    const total = Math.min(...available.map(roof => roof.price)) + dronePrice(1, config.city);
    return { text, action: { kind: 'roof', build, total, shortfall: gap(total) } };
  }
  return { text, action: null };
}

/** 一个游戏状态在界面上要显示的全部内容。经营模式以外的状态没有余额和站点，返回 null。 */
export function computeUiData(state: SimState, view: UiView = DEFAULT_VIEW): UiData | null {
  const campaign = state.campaign;
  if (campaign === null) return null;
  const stations: StationCard[] = [];
  for (const s of state.stations) {
    const card = stationCard(state, s.id, view.flagUnlocked === true);
    if (card !== null) stations.push(card);
  }
  const candidates = candidateRoofs(state);
  const build = buildTag(state, candidates);
  const padLimit = landingPadLimit(state);
  const padCount = landingPadCount(state);
  const stationSlots = regularStationSlots(state, 0);
  const pads = padLimit > 0 ? candidateRoofs(state, 'buildLandingPad') : [];
  const padCanEnter = pads.length > 0 && padCount < padLimit;
  const district = noteDistrictFor(state, view.noteDistrict);
  const noteChoices = openDistricts(state);
  const originalCity = (state.config.city ?? 'original') === 'original';
  const marketShown = southMarketShown(state);
  const localRoof = district === DISTRICT_EAST_STATION || (district === DISTRICT_SOUTH_MARKET && marketShown)
    ? Math.min(...candidates.filter((roof) => roof.district === district && (roof.ok || roof.reason === 'notEnoughMoney')).map((roof) => roof.price)) : Infinity;
  const setup = Number.isFinite(localRoof) ? { total: localRoof + OFFICE_STARTER_FLEET_PRICE } : null;
  const canPlotDistrictPad = padCanEnter && pads.some((roof) =>
    roof.district === district && (roof.ok || roof.reason === 'notEnoughMoney'),
  );
  const board = computeBoard(state, view.boardPeak, view.boardActivePeak, view.boardOffer);
  const businessPanel = businessPanelView(state);
  const fleetUpgrades = fleetUpgradeRows(state);
  const businessActionCount = businessPanel?.actionTabs.length ?? 0;
  const tripleBox = tripleBoxItem(state);
  const airPickup = airPickupItem(state);
  return {
    step: state.step,
    day: dayNumber(state.step),
    clock: clockText(state.step),
    dayFraction: dayFraction(state.step),
    peak: activePeak(state.step),
    marketBand: state.config.city === 'waterTown' && campaign.districts[1]?.open === true ? WATER_MARKET_BAND : null,
    dailyAirspace: dailyAirspace(state),
    ground: groundView(state),
    transfer: transferView(state),
    officeSetup: officeSetupView(state, stations, candidates, stationSlots),
    canFocusDistricts: (originalCity && (noteChoices.length > 1 || marketShown)) || (state.config.city === 'harbor' && noteChoices.length > 1),
    districtGuide: state.config.city === 'harbor' ? STR.districtMap.harbor[district] ?? null
      : originalCity ? STR.districtMap.guides[district] ?? null : null,
    southMarketShown: marketShown,
    southMarketSetup: district === DISTRICT_SOUTH_MARKET ? setup : null,
    eastStationSetup: district === DISTRICT_EAST_STATION ? setup : null,
    southFair: southFairView(state),
    districtActivities: districtActivitiesView(state),
    operatingWeek: operatingWeekView(state, view.operatingWeekOpen),
    live: liveView(state),
    balance: wholeMoney(campaign.money),
    service: serviceView(campaign, state.config.city, regularStationCount(state)),
    demoLastDay: DEMO && demoLastDay(state),
    cityWeek: view.reportOpen ? cityWeek(state) : null,
    shifts: view.reportOpen ? shiftReview(state) : [],
    report: view.reportOpen === true && campaign.ending !== null ? reportView(campaign, state.config.city) : null,
    neighborhood: view.reportOpen === true ? neighborhoodView(state) : null,
    dispatcher: dispatcherView(state),
    earned: wholeMoney(campaign.income[Math.floor(state.step / DAY_STEPS)] ?? 0),
    build: { tag: build, canEnter: regularStationSlots(state) > 0 && candidates.some((roof) => roof.reason !== 'stationLimit'), candidates },
    lastStationSlot: stationSlots === 1 && campaign.districts.slice(0, endingDistrictCount(state)).some((district) => !district.open),
    buildPrompt: buildStationPrompt(state, candidates),
    padBuild: padLimit === 0 ? null : {
      tag: buildTag(state, pads, 'buildLandingPad'),
      canEnter: padCanEnter,
      candidates: pads,
      count: padCount,
      limit: padLimit,
      drones: LANDING_PADS_V1.forecastDrones,
      sequences: LANDING_PADS_V1.forecastSequences,
    },
    stations,
    fallbackStation: stations[0]?.id ?? null,
    gatesWithoutStation: gateRows(state, null),
    doubleBox: doubleBoxItem(state),
    ...(tripleBox === null ? {} : { tripleBox }),
    ...(airPickup === null ? {} : { airPickup }),
    nearbyLanding: nearbyLandingItem(state),
    fleetUpgrades,
    mechanicWork: state.equipment.mechanicHired ? mechanicWork(fleetUpgrades, campaign.money) : null,
    equipment: { speedPct: Math.round(100 * fleetCruiseSpeed(state) / SPEED), rangePct: Math.round(100 * fleetBatteryCapacity(state) / RANGE), capacity: state.capacity },
    mechanic: mechanicOffer(state),
    procurement: procurementView(state),
    tagsShown: isUnlocked(state, 'priceTags'),
    manualDispatch: !campaign.opening.done,
    business: businessPanel?.lines[0] ?? null,
    businessPanel,
    mealProgress: mealProgress(state),
    events: earlyEventView(state),
    businessActionCount,
    doubleBoxShown: isUnlocked(state, 'doubleBox'),
    busy: busyCells(campaign.days[campaign.days.length - 1]?.busy ?? null),
    forecast: forecastInfo(state),
    openTags: openDistrictTags(state),
    note: noteView(state, district, canPlotDistrictPad, campusFleetView(state, stations, district, pads, candidates)),
    noteChoices,
    districtStars: noteChoices.map((open) => ({ district: open, name: districtName(open as DistrictIndex, state.config.city), star: campaign.districts[open]?.star ?? 1 })),
    board,
    summary: latestSummary(state, board !== null),
    dayEnd: view.dayEndOpen ? latestDayEnd(state) : null,
    hasDayEnd: campaign.days.length > 0,
    routePeaks: recentRoutePeaks(state),
    handbookShown: handbookShown(state),
    handbook: view.handbookOpen === true ? handbookView(state) : null,
    tip: currentTip(state),
    ending: endingText(state),
    endingBreakfastTrial: endingBreakfastTrial(state),
  };
}
