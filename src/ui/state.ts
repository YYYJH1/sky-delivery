// 界面自己的状态：选中了哪座站，是不是在选屋顶，改装、菜单、调度台开着没有，高峰小结和日结小票处在哪一步，标题画面和设置页开着没有，提示，窗口的缩放。
// 这些都不是游戏状态，不进存档。用 signals 放着，部件读到值就会在值变化时刷新。
// 游戏状态算出来的界面数据（uiData）也放在这里，由 game.ts 每秒最多更新十次。
// 部件的点击通过 actions 交给 game.ts 去做，部件自己不碰游戏状态，也不引用核心。
import type { CityProgress } from './cities.ts';
import { signal } from '@preact/signals';
import type {
  ChallengeView, EastTrainsPlan, FirstShiftDefinition, PlazaGroundDefinition, PlazaGroundPlan, RoofForecastResult, TwinFerriesDefinition, ValleyNightDefinition,
  ValleyNightPlan,
} from '../app/index.ts';
import { DEFAULT_SETTINGS } from '../audio/index.ts';
import type { AudioSettings } from '../audio/index.ts';
import type { CityId } from '../content/cities_v1.ts';
import type { Language } from '../content/language.ts';
import type { RuleId } from '../content/strings.ts';
import type { CareerSlot } from '../save/index.ts';
import type { BoardCard } from './board.ts';
import type { GroundModeOption } from './ground.ts';
import type { ChallengeOrdersView, ChallengeRecords, OrderSetRecords, ShiftId } from './challenge-mode.ts';
import type { PlazaGroundReasons } from './challenge-plaza-ground.ts';
import type { SavePanelCommand, SavePanelView } from './save-panel-model.ts';
import type { BusinessCommand } from './business.ts';
import type { DemoEndView } from './demo-end.ts';
import type { ProcurementCommand } from './procurement.ts';
import type { ForecastPlan, ForecastSheetState } from './forecast.ts';
import { CARD_HEIGHT } from './map-layout.ts';
import type { CardHold, PlacedRoofLabel, Rect } from './map-layout.ts';
import type { BuildKind } from './roofs.ts';
import type { RouteReplayView } from './route-replay.ts';
import type { PeakKey } from './schedule.ts';
import { isStrip, stripScale } from './strip.ts';
import type { TutorialView } from './tutorial.ts';
import type { ServiceCommand } from './service.ts';
import type { DispatchUiCommand } from './dispatcher.ts';
import type { NeighborhoodCommand } from './neighborhood.ts';
import type { OperatingWeekCommand } from './operating-week.ts';
import type { DistrictActivityCommand } from './district-activities.ts';
import type { SouthFairCommand } from './south-fair.ts';
import type { UpgradeItem } from './tags.ts';
import type { UiData } from './view-model.ts';

export type Speed = 1 | 2 | 3;

/** 窗口的大小和界面的缩放：以 1920×1080 为基准，按窗口等比缩放，最小 1280×720。 */
export const DESIGN_WIDTH = 1920;
export const DESIGN_HEIGHT = 1080;
export const MIN_WIDTH = 1280;
export const MIN_HEIGHT = 720;

export interface WindowView {
  /** 窗口的 CSS 大小，不小于最小的 1280×720。窄条里就是窗口真正的大小。 */
  readonly width: number;
  readonly height: number;
  /** 界面物件的缩放。 */
  readonly scale: number;
  /** 窗口又宽又矮，整套界面换成一条（strip.ts）。 */
  readonly strip: boolean;
}

/**
 * 窗口大小对应的界面缩放：宽高两个方向各算一个比例，取小的，不小于 1280×720 对应的比例。
 * 窄条只按高度算，见 strip.ts。用不用窄条默认看窗口的形状。桌面版贴在屏幕底边的窗口传 true，一定用。挑战传 false，一定不用。
 */
export function windowViewFor(innerWidth: number, innerHeight: number, strip: boolean = isStrip(innerWidth, innerHeight)): WindowView {
  if (strip) {
    const height = Math.max(1, innerHeight);
    return { width: Math.max(1, innerWidth), height, scale: stripScale(height), strip: true };
  }
  const width = Math.max(MIN_WIDTH, innerWidth);
  const height = Math.max(MIN_HEIGHT, innerHeight);
  return { width, height, scale: Math.min(width / DESIGN_WIDTH, height / DESIGN_HEIGHT), strip: false };
}

export interface ToastInfo {
  readonly id: number;
  readonly text: string;
}

/** 选中的站在窗口里的位置，小卡摆在它旁边。 */
export interface StationAnchor {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 还没开通的片区在窗口里的矩形，左上角加宽高。开通价签摆在它的中间。 */
export interface DistrictAnchor {
  readonly district: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * 高峰小结的长小票处在哪一步：
 * closed 没有露出来（今天有小结时，右边缘留一个小标签，可以再点开），
 * peek 刚送出来，露出标题和时段，十几秒后收起，
 * open 展开，游戏暂停。
 */
export type SummaryPhase = 'closed' | 'peek' | 'open';

export const uiData = signal<UiData | null>(null);
/**
 * 站点小卡现在排出来的高度，按 1920×1080 的尺寸算，不含窗口缩放。小卡里的块有的有、有的没有，高度每次不同，
 * 摆放时按它算才不会离站点太远，也不会超出窗口。小卡量过大小之后写进来，还没量过时是 CARD_HEIGHT。
 */
export const cardHeight = signal(CARD_HEIGHT);
/** 最近一张小卡摆放用的高度和让开的纸条（note-panels.tsx 的 useCardHold 写），小卡关掉以后留着，再开时接着用。 */
export const cardHold = signal<CardHold | null>(null);
/** 片区纸条的框，相对 #hud，收起时为 null。小卡打开时才量（note-panels.tsx 的 useNoteBox），小卡和地图上躲开小卡的字都按它摆。 */
export const noteBox = signal<Rect | null>(null);
export const run = signal<{ readonly paused: boolean; readonly speed: Speed }>({ paused: false, speed: 1 });
export const selected = signal<number | null>(null);
export const anchor = signal<StationAnchor | null>(null);
/** 选中的车库（核心里车库的编号），没有为 null。车库和普通站点一次只选中一个。 */
export const selectedGround = signal<number | null>(null);
/** 选中的车库的小标记在窗口里的位置，小卡摆在它旁边。 */
export const groundAnchor = signal<StationAnchor | null>(null);

/** 选车库的路口时，一个空路口上的价签：路口的编号，价签在窗口里的位置，价格，钱不够时变淡。 */
export interface GroundNodeTag {
  readonly node: number;
  readonly x: number;
  readonly y: number;
  readonly price: number;
  readonly dim: boolean;
}
export const groundNodeTags = signal<readonly GroundNodeTag[]>([]);

/** 谷地夜市开班前，地图上标出的一个候选路口：哪一个，名称，在窗口里的位置，是不是现在选的。 */
export interface ValleyNightNodeTag {
  readonly station: 'near' | 'far';
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly selected: boolean;
}
export const valleyNightNodes = signal<readonly ValleyNightNodeTag[]>([]);
/** 选中的充电站（核心里充电站的编号），没有为 null。充电站、车库和普通站点一次只选中一个。 */
export const selectedTransfer = signal<number | null>(null);
/** 选中的充电站的平台在窗口里的位置，小卡摆在它旁边。 */
export const transferAnchor = signal<StationAnchor | null>(null);

/** 选充电站的位置时，一个空着的候选位置上的价签：候选位置的下标，价签在窗口里的位置，价格，钱不够时变淡。 */
export interface TransferSpotTag {
  readonly spot: number;
  readonly x: number;
  readonly y: number;
  readonly price: number;
  readonly dim: boolean;
}
export const transferSpotTags = signal<readonly TransferSpotTag[]>([]);
export const buildMode = signal(false);
export const buildKind = signal<BuildKind>('buildStation');
export const buildDistrict = signal<number | null>(null);
/** 选起降点的屋顶时，选中之后连无人机一起买：大学城「开通并配齐」之后进入的选址。 */
export const padBundle = signal(false);
export const padFleetSize = signal(4);
export const officeRoofPreview = signal(false);
export const roofForecast = signal<'running' | readonly RoofForecastResult[] | null>(null);
export const upgradesOpen = signal(false);
export const businessOpen = signal(false);
export const businessTab = signal<number | null>(null);
export const procurementOpen = signal(false);
export const serviceOpen = signal(false);
export const dispatcherOpen = signal(false);
export const operatingWeekOpen = signal(false);
export const activityDistrict = signal<number | null>(null);
export const miniWindowAvailable = signal(false);
export const menuOpen = signal(false);
export const savePanel = signal<SavePanelView | null>(null);
export const mapPickerOpen = signal(false);
export const guideOpen = signal(false);
export const forecastOptionsVisible = signal(false);
export const tutorialView = signal<TutorialView | null>(null);
export type ChallengeAirspace = NonNullable<ChallengeView['airspace']>;
export const challengePanel = signal<((ChallengeView | ChallengeView<FirstShiftDefinition> | ChallengeView<TwinFerriesDefinition> | ChallengeView<PlazaGroundDefinition>
  | ChallengeView<ValleyNightDefinition>) & {
  readonly stations: number;
  readonly drones: number;
  readonly mealOrdinaryPending: number | null;
  readonly lunch?: import('./lunch-practice.ts').LunchPlan;
  /** 老街首班值班纸条和结算纸条上只读的一行「调度策略　{卡名}」，开班后调度台收起，玩家靠它看自己选了哪张卡。别的挑战为 null。 */
  readonly dispatchLine: string | null;
  /** 这一班是第一次通过：通过之前没有任何一关的成绩。结算纸条多一行，说解锁了信号旗。 */
  readonly firstClear: boolean;
  /** 双渡口开班前建站的入口：现在允许的屋顶里最低的价格，以及余额够不够。没有能建的屋顶，或者不是双渡口时为 null。 */
  readonly twinBuild: { readonly price: number; readonly dim: boolean } | null;
  /** 广场地面配送和谷地夜市开班后、结算前，还没送达也没取消的订单里各原因各有几单，值班纸条上数成一行。别的挑战和别的时候为 null。 */
  readonly plazaReasons: PlazaGroundReasons | null;
  /** 这一班用的订单：编号、挑战码，以及开班纸条上能不能换一套。 */
  readonly orders: ChallengeOrdersView | null;
}) | null>(null);
export const airspaceMap = signal<{
  readonly phase: 'upcoming' | 'active';
  readonly outline: readonly { readonly x: number; readonly y: number }[];
} | null>(null);
export const challengeAvailable = signal(false);
export const challengeRecords = signal<ChallengeRecords>({});
/** 各关换过订单的成绩，单独记，不计入通关。 */
export const orderSetRecords = signal<OrderSetRecords>({});
/** 老街首班已经开放：原城任一经营档第一次日结之后。它和六关的顺序解锁无关。 */
export const firstShiftOpen = signal(false);
/** 日结小票上给出「试试老街首班」。只在首个日结的小票开着时有，小票收起就取消。 */
export const firstShiftOffer = signal(false);
export const lunchOpen = signal(false);
export const lunchOffer = signal(false);
export const cityTravel = signal<{
  readonly current: CityId;
  readonly waterTownReached: boolean;
  /** 山城可以进了：水乡有过结局，或者山城已有存档。 */
  readonly mountainReached: boolean;
  readonly harborReached?: boolean;
  readonly progress?: Readonly<Partial<Record<CityId, CityProgress>>>;
}>({ current: 'original', waterTownReached: false, mountainReached: false });
export const toast = signal<ToastInfo | null>(null);
export const windowView = signal<WindowView>(windowViewFor(DESIGN_WIDTH, DESIGN_HEIGHT));
/** 同一个浏览器里已经有别的页面在运行，这个页面停止。 */
export const blocked = signal(false);
/** 地图画不出来（浏览器没有 WebGL）：页面上写一句话，界面其余部分照常显示。 */
export const mapFailed = signal(false);
/** 设置页开着。从游戏菜单和从标题画面都能打开。 */
export const settingsOpen = signal(false);
/** 制作人员页开着。从标题画面和结局纸条打开，开着时游戏停着（借用菜单的暂停）。 */
export const creditsOpen = signal(false);
/** 成就开着。从游戏菜单打开，菜单开着，成就代替菜单，开着时游戏停着（借用菜单的暂停）。 */
export const handbookOpen = signal(false);
/** 桌面版：外壳在页面里放了 window.skyDesktop。标题画面据此显示「退出」，存档页据此换提示。网页版为 false。 */
export const desktopShell = signal(false);
/** 这个窗口是桌面版贴在屏幕底边的窄条。网页和桌面版的普通窗口为 false。 */
export const docked = signal(false);
/** 菜单里有「贴到屏幕底边」：桌面外壳能换窗口，并且正在经营一局。 */
export const dockAvailable = signal(false);
/** 声音设置现在的值，设置页按它画滑杆和勾选框。改设置由 game.ts 经过 actions.setSound 做，这里只放一份给界面读。 */
export const soundSettings = signal<AudioSettings>({ ...DEFAULT_SETTINGS });
/** 浏览器允许全屏。不允许时设置页不显示全屏一项。 */
export const fullscreenAvailable = signal(false);
/** 现在是不是全屏，全屏按钮按它写「进入全屏」还是「退出全屏」。 */
export const fullscreenOn = signal(false);
/** 标题画面开着。开着时界面只有标题画面和从它打开的面板，游戏停着。 */
export const titleOpen = signal(false);

/** 标题画面要写的内容：小票上的几行字，和有没有经营档（决定按钮是哪几个）。 */
export interface TitleView {
  readonly lines: readonly string[];
  readonly hasCareer: boolean;
}

export const titleView = signal<TitleView>({ lines: [], hasCareer: false });
/** 调度台是展开的白板，不是收起的一小块。 */
export const boardOpen = signal(false);
/** 调度台展开后看哪一套，null 是跟着现在生效的那一套。只有分成午晚两套之后才有页签。 */
export const boardTab = signal<PeakKey | null>(null);
/** 点了「{片区}优先」，正在选片区。 */
export const pickingDistrict = signal(false);
/** 片区纸条显示哪个片区，不是已开通的片区时由 view-model 换成编号最小的已开通片区。 */
export const noteDistrict = signal(0);
export const mapFocus = signal<number | null>(null);
export const summaryPhase = signal<SummaryPhase>('closed');
/** 航线回放开着：地图上叠着一场高峰的航线，地图上方有一条回放条。游戏照常运行，点「收起」或按 Esc 收起。 */
export const routeStrip = signal<RouteReplayView | null>(null);
/** 回看画到的游戏时刻，写成 12:05 这样。只在文字变了才更新，回放条不用每帧重画。 */
export const routeClock = signal('');
/** 日结小票开着。游戏照常运行，点「继续」收起小票。 */
export const dayEndOpen = signal(false);
/**
 * 试玩版结束页小票的内容。不为空表示这一局已经在最后一次日结停住，游戏不再走，日结小票收起后界面换成结束页。
 * 完整版里一直是 null。
 */
export const demoEnd = signal<DemoEndView | null>(null);
/** 结局的提示开着，点一下收起，游戏照常运行。 */
export const endingOpen = signal(false);
/** 本局已有可回看的推演结果。 */
export const forecastReviewAvailable = signal(false);
export const districtAnchors = signal<readonly DistrictAnchor[]>([]);
/** 开着的推演单，没有时为 null。推演进行中它写「推演中」，所有「推演」按钮也跟着写「推演中」。 */
export const forecastSheet = signal<ForecastSheetState | null>(null);
/** 选屋顶时每块候选屋顶旁边的文字，位置在窗口里。 */
export const roofLabels = signal<readonly PlacedRoofLabel[]>([]);

/** 鼠标停在票杆上的小票时，旁边显示的一行字。left 和 top 是左上角在窗口里的位置，px 是字号。 */
export interface TooltipInfo {
  readonly left: number;
  readonly top: number;
  readonly text: string;
  readonly px: number;
}

export const tooltip = signal<TooltipInfo | null>(null);

/** 部件的点击要做的事，由 game.ts 在启动时填上。 */
export interface Actions {
  clickBuild(kind?: BuildKind, district?: number | null): void;
  choosePadFleet(count: number): void;
  cancelBuild(): void;
  clickRoofForecast(): void;
  clickAddBay(): void;
  clickAddDrone(): void;
  /** 购买货运无人机，买在选中的站上。 */
  clickAddCargo(): void;
  /** 一次给这座站加一个停机位和一架无人机，两样合起来能买才买。 */
  clickExpandFleet(station: number): void;
  /** 选址时点环路上的一个路口：在这里建车库。 */
  clickGroundNode(node: number): void;
  /** 在一座车库买一辆配送车。 */
  clickGroundVehicle(station: number): void;
  /** 退回当日买的配送车或者当日建的车库。 */
  clickGroundRefund(station: number, what: 'vehicle' | 'station'): void;
  /** 切换车和无人机的派单方式，免费。 */
  setGroundMode(mode: GroundModeOption['mode']): void;
  /** 收起车库的小卡。 */
  closeGround(): void;
  /** 选址时点一个候选位置：在这里建充电站。 */
  clickTransferSpot(spot: number): void;
  /** 退回当日建的充电站。现在退不了时核心给原因，界面弹出提示。 */
  clickTransferRefund(station: number): void;
  /** 收起充电站的小卡。 */
  closeTransfer(): void;
  clickUpgrades(): void;
  hireMechanic(): void;
  clickBusiness(): void;
  clickProcurement(): void;
  clickService(): void;
  toggleForecastOptions(): void;
  clickDispatcher(): void;
  openDispatchSettings(tab: 'manual' | 'plan', peak?: PeakKey): void;
  runDispatcher(command: DispatchUiCommand): void;
  clickOperatingWeek(): void;
  openWeekMealBusiness(): void;
  runOperatingWeek(command: OperatingWeekCommand): void;
  openDistrictActivities(district: number): void;
  closeDistrictActivities(): void;
  bookDistrictActivity(command: DistrictActivityCommand): void;
  bookSouthFair(command: SouthFairCommand): void;
  runNeighborhood(command: NeighborhoodCommand): void;
  openMiniWindow(): void;
  /** 桌面版：换成贴在屏幕底边的窄条，或者换回窗口。先存进度，外壳换一个新窗口接着玩。 */
  setDocked(next: boolean): void;
  /** 右键和 Esc 做的事，写成按钮给窄条用：把最上面开着的一层收起来。 */
  stepBack(): void;
  claimService(command: ServiceCommand): void;
  runProcurement(command: ProcurementCommand): void;
  runBusiness(command: BusinessCommand): void;
  clickUpgrade(item: UpgradeItem): void;
  clickRefund(): void;
  togglePause(): void;
  setSpeed(speed: Speed): void;
  openMenu(): void;
  closeMenu(): void;
  openSavePanel(): void;
  manageCity(city: CityId): void;
  openNewGame(): void;
  closeSavePanel(): void;
  runSavePanel(command: SavePanelCommand): void;
  openMapPicker(): void;
  closeMapPicker(): void;
  openGuide(): void;
  closeGuide(): void;
  toggleTutorial(): void;
  skipTutorial(): void;
  closeStation(): void;
  /** 打开一个题面。orders 是订单编号，缺省是 0，也就是关卡原来的订单。 */
  openLunch(): void;
  openChallenge(id: ShiftId | typeof import('./lunch-practice.ts').LUNCH_PRACTICE, orders?: number): void;
  /** 开班纸条上换到编号表里的下一套订单，页面重新载入。 */
  selectShiftPractice(key: import('./challenge-mode.ts').ShiftPractice | null): void;
  switchChallengeOrders(): void;
  /** 开班纸条上换回关卡原来的订单，页面重新载入。 */
  restoreChallengeOrders(): void;
  /** 复制挑战码。浏览器不让复制时选中码，让玩家自己复制。 */
  copyChallengeCode(): void;
  startChallenge(): void;
  planChallenge(peak: PeakKey): void;
  focusAirspace(): void;
  focusChallengeDistrict(district: number | null): void;
  prioritizeChallengeMeal(batchNumber: 1 | 2): void;
  /** 东站两班车开班前改选择，只在开班前有效。 */
  setEastTrainsPlan(change: Partial<EastTrainsPlan>): void;
  /** 广场地面配送开班前改选择：派单方式，是否给写字楼站补一架无人机。只在开班前有效。 */
  setPlazaGroundPlan(change: Partial<PlazaGroundPlan>): void;
  /** 谷地夜市开班前改选择：车库的路口，派单方式，准备预算买什么。只在开班前有效。 */
  setValleyNightPlan(change: Partial<ValleyNightPlan>): void;
  retryChallenge(): void;
  nextChallenge(): void;
  returnFromChallenge(): void;
  /** 标题画面的第一个按钮：继续经营或开始经营。标题画面收起，游戏的时钟开始走。 */
  titleEnter(): void;
  /** 标题画面的「新开一局」：打开新开一局面板。 */
  titleNewGame(): void;
  /** 标题画面的「地图与挑战」：打开地图面板。 */
  titleMaps(): void;
  /** 标题画面的「退出」，只有桌面版有：先把存档写完，写成功了才请外壳关闭程序。 */
  titleQuit(): void;
  /** 游戏菜单里的「返回标题画面」：先保存，再显示标题画面，游戏停着。 */
  backToTitle(): void;
  /** 试玩版结束页的「新开一局」：打开新开一局面板。 */
  demoNewGame(): void;
  /** 试玩版结束页的「导出存档码」：打开存档面板，导出这一局。 */
  demoExport(): void;
  /** 打开制作人员页。标题画面和结局纸条的按钮都调它。 */
  openCredits(): void;
  closeCredits(): void;
  openSettings(): void;
  closeSettings(): void;
  /** 菜单里的「成就」：打开成就，成就代替菜单。 */
  openHandbook(): void;
  /** 成就的「关闭」和 Esc：收起成就，回到菜单。 */
  closeHandbook(): void;
  /** 改声音设置的几项，立刻生效并保存，不合格的值被丢掉。 */
  setSound(patch: Partial<AudioSettings>): void;
  /** 放一声音效试听，拖完音量滑杆之后用。 */
  previewSound(): void;
  /** 进入或退出全屏。 */
  toggleFullscreen(): void;
  /** 换界面语言：存盘、记下选择、重新载入页面。选的是现在的语言时什么也不做。 */
  setLanguage(language: Language): void;
  switchCity(city: CityId, slot?: CareerSlot): void;
  quit(): void;
  /** 点调度台的标题：收起和展开。 */
  clickBoard(): void;
  /** 点调度台上的一张卡：换卡，或者要先选片区时打开选片区。 */
  clickCard(card: BoardCard): void;
  /** 把当前页签的调度策略改为所选片区优先。 */
  clickPickDistrict(rule: RuleId, peak: PeakKey | null): void;
  clickBoardTab(peak: PeakKey): void;
  /** 点片区纸条上的片区名：换看下一个已开通的片区。 */
  clickNoteName(): void;
  /** 窄条左栏列着各片区，点哪个看哪个。 */
  pickNoteDistrict(district: number): void;
  focusMapDistrict(district: number | null): void;
  clickCampusStation(): void;
  clickCampusPurchase(station: number, type: 'buyDrone' | 'buyBay'): void;
  clickOfficeStation(): void;
  clickOfficeDrone(): void;
  /** 点开通价签。bundle 为真时是大学城的「开通并配齐」：开通之后直接进入起降点选址，选中屋顶时连无人机一起买。 */
  clickOpenDistrict(district: number, bundle?: boolean): void;
  toggleOfficeRoofPreview(): void;
  closeOfficeRoofPreview(): void;
  /** 点便签：标成已读，下一张才贴出来。 */
  clickTip(): void;
  /** 点高峰小结的小票或小标签：展开，游戏暂停。 */
  clickSummary(): void;
  clickSummaryContinue(): void;
  clickSummaryBoard(): void;
  openDayEnd(): void;
  /** 看一场高峰的航线，index 是它在 campaign.peaks 里的位置。高峰小结开着时先收起，游戏照常运行。 */
  openRoutes(index: number): void;
  /** 回看从头再画一遍。 */
  replayRoutes(): void;
  closeRoutes(): void;
  /** 日结小票上的「试试老街首班」：保存经营档，进入老街首班。 */
  clickDayEndFirstShift(): void;
  clickDayEndContinue(): void;
  clickDayEndInspectOffice(): void;
  /** 日结小票上的奖励卡：挑第 card 张，午高峰开始之前可以改选。 */
  clickRewardCard(card: number): void;
  clickEnding(): void;
  openEnding(): void;
  clickEndingBreakfast(): void;
  /** 点「推演」：推演这个选项。host 是按钮所在的物件（改装单、站点小卡、调度台的 data-part），推演单贴在它旁边。推演进行中不响应，次数用完时提示。 */
  clickForecast(option: ForecastPlan, host: string | null): void;
  /** 采用推演单上的策略。 */
  applyForecast(id: number): void;
  /** 关掉推演单。推演还在算时取消它，不扣次数。 */
  closeForecast(): void;
  reopenForecast(): void;
}

const none = (): void => undefined;

export const actions: Actions = {
  clickBuild: none,
  choosePadFleet: none,
  cancelBuild: none,
  clickRoofForecast: none,
  clickAddBay: none,
  clickAddDrone: none,
  clickAddCargo: none,
  clickExpandFleet: none,
  clickGroundNode: none,
  clickGroundVehicle: none,
  clickGroundRefund: none,
  setGroundMode: none,
  closeGround: none,
  clickTransferSpot: none,
  clickTransferRefund: none,
  closeTransfer: none,
  clickUpgrades: none,
  hireMechanic: none,
  clickBusiness: none,
  clickProcurement: none,
  clickService: none,
  toggleForecastOptions: none,
  clickDispatcher: none,
  openDispatchSettings: none,
  runDispatcher: none,
  clickOperatingWeek: none,
  openWeekMealBusiness: none,
  runOperatingWeek: none,
  openDistrictActivities: none,
  closeDistrictActivities: none,
  bookDistrictActivity: none,
  bookSouthFair: none,
  runNeighborhood: none,
  openMiniWindow: none,
  setDocked: none,
  stepBack: none,
  claimService: none,
  runProcurement: none,
  runBusiness: none,
  clickUpgrade: none,
  clickRefund: none,
  togglePause: none,
  setSpeed: none,
  openMenu: none,
  closeMenu: none,
  openSavePanel: none,
  manageCity: none,
  openNewGame: none,
  closeSavePanel: none,
  runSavePanel: none,
  openMapPicker: none,
  closeMapPicker: none,
  openGuide: none,
  closeGuide: none,
  toggleTutorial: none,
  skipTutorial: none,
  closeStation: none,
  openLunch: none,
  openChallenge: none,
  selectShiftPractice: none,
  switchChallengeOrders: none,
  restoreChallengeOrders: none,
  copyChallengeCode: none,
  startChallenge: none,
  planChallenge: none,
  focusAirspace: none,
  focusChallengeDistrict: none,
  prioritizeChallengeMeal: none,
  setEastTrainsPlan: none,
  setPlazaGroundPlan: none,
  setValleyNightPlan: none,
  retryChallenge: none,
  nextChallenge: none,
  returnFromChallenge: none,
  titleEnter: none,
  titleNewGame: none,
  titleMaps: none,
  titleQuit: none,
  backToTitle: none,
  demoNewGame: none,
  demoExport: none,
  openCredits: none,
  closeCredits: none,
  openSettings: none,
  closeSettings: none,
  openHandbook: none,
  closeHandbook: none,
  setSound: none,
  previewSound: none,
  toggleFullscreen: none,
  setLanguage: none,
  switchCity: none,
  quit: none,
  clickBoard: none,
  clickCard: none,
  clickPickDistrict: none,
  clickBoardTab: none,
  clickNoteName: none,
  pickNoteDistrict: none,
  focusMapDistrict: none,
  clickCampusStation: none,
  clickCampusPurchase: none,
  clickOfficeStation: none,
  clickOfficeDrone: none,
  clickOpenDistrict: none,
  toggleOfficeRoofPreview: none,
  closeOfficeRoofPreview: none,
  clickTip: none,
  clickSummary: none,
  clickSummaryContinue: none,
  clickSummaryBoard: none,
  openDayEnd: none,
  openRoutes: none,
  replayRoutes: none,
  closeRoutes: none,
  clickDayEndFirstShift: none,
  clickDayEndContinue: none,
  clickDayEndInspectOffice: none,
  clickRewardCard: none,
  clickEnding: none,
  openEnding: none,
  clickEndingBreakfast: none,
  clickForecast: none,
  applyForecast: none,
  closeForecast: none,
  reopenForecast: none,
};
