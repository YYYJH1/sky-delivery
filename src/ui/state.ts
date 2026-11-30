// 界面自己的状态：选中了哪座站，是不是在选屋顶，改装、菜单、调度台开着没有，高峰小结和日结小票处在哪一步，提示，窗口的缩放。
// 这些都不是游戏状态，不进存档。用 signals 放着，部件读到值就会在值变化时刷新。
// 游戏状态算出来的界面数据（uiData）也放在这里，由 game.ts 每秒最多更新十次。
// 部件的点击通过 actions 交给 game.ts 去做，部件自己不碰游戏状态，也不引用核心。
import { signal } from '@preact/signals';
import type { ChallengeId, ChallengeView, RoofForecastResult } from '../app/index.ts';
import type { CityId } from '../content/cities_v1.ts';
import type { RuleId } from '../content/strings.zh.ts';
import type { CareerSlot } from '../save/index.ts';
import type { BoardCard } from './board.ts';
import type { ChallengeRecords } from './challenge-mode.ts';
import type { SavePanelCommand, SavePanelView } from './save-panel-model.ts';
import type { BusinessCommand } from './business.ts';
import type { ProcurementCommand } from './procurement.ts';
import type { ForecastPlan, ForecastSheetState } from './forecast.ts';
import { CARD_HEIGHT } from './map-layout.ts';
import type { PlacedRoofLabel } from './map-layout.ts';
import type { BuildKind } from './roofs.ts';
import type { PeakKey } from './schedule.ts';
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
  /** 窗口的 CSS 大小，不小于最小的 1280×720。 */
  readonly width: number;
  readonly height: number;
  /** 界面物件的缩放。 */
  readonly scale: number;
}

/** 窗口大小对应的界面缩放：宽高两个方向各算一个比例，取小的，不小于 1280×720 对应的比例。 */
export function windowViewFor(innerWidth: number, innerHeight: number): WindowView {
  const width = Math.max(MIN_WIDTH, innerWidth);
  const height = Math.max(MIN_HEIGHT, innerHeight);
  return { width, height, scale: Math.min(width / DESIGN_WIDTH, height / DESIGN_HEIGHT) };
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
export const run = signal<{ readonly paused: boolean; readonly speed: Speed }>({ paused: false, speed: 1 });
export const selected = signal<number | null>(null);
export const anchor = signal<StationAnchor | null>(null);
export const buildMode = signal(false);
export const buildKind = signal<BuildKind>('buildStation');
export const buildDistrict = signal<number | null>(null);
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
export const challengePanel = signal<(ChallengeView & {
  readonly stations: number;
  readonly drones: number;
  readonly mealOrdinaryPending: number | null;
}) | null>(null);
export const airspaceMap = signal<{
  readonly phase: 'upcoming' | 'active';
  readonly outline: readonly { readonly x: number; readonly y: number }[];
} | null>(null);
export const challengeAvailable = signal(false);
export const challengeRecords = signal<ChallengeRecords>({});
export const cityTravel = signal<{
  readonly current: CityId;
  readonly waterTownReached: boolean;
  readonly progress?: Readonly<Partial<Record<CityId, { readonly day: number; readonly clock: string; readonly name: string }>>>;
}>({ current: 'original', waterTownReached: false });
export const toast = signal<ToastInfo | null>(null);
export const windowView = signal<WindowView>(windowViewFor(DESIGN_WIDTH, DESIGN_HEIGHT));
/** 同一个浏览器里已经有别的页面在运行，这个页面停止。 */
export const blocked = signal(false);
/** 地图画不出来（浏览器没有 WebGL）：页面上写一句话，界面其余部分照常显示。 */
export const mapFailed = signal(false);
/** 声音开着没有，菜单里的开关按它写字。 */
export const soundOn = signal(true);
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
/** 日结小票开着。游戏照常运行，点「继续」收起小票。 */
export const dayEndOpen = signal(false);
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
  cancelBuild(): void;
  clickRoofForecast(): void;
  clickAddBay(): void;
  clickAddDrone(): void;
  clickUpgrades(): void;
  hireMechanic(): void;
  clickBusiness(): void;
  clickProcurement(): void;
  clickService(): void;
  toggleForecastOptions(): void;
  clickDispatcher(): void;
  openDispatchSettings(tab: 'manual' | 'plan'): void;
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
  openChallenge(id: ChallengeId): void;
  startChallenge(): void;
  planChallenge(peak: PeakKey): void;
  focusAirspace(): void;
  focusChallengeDistrict(district: number | null): void;
  prioritizeChallengeMeal(batchNumber: 1 | 2): void;
  retryChallenge(): void;
  nextChallenge(): void;
  returnFromChallenge(): void;
  /** 点菜单里的声音开关。 */
  toggleSound(): void;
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
  focusMapDistrict(district: number | null): void;
  clickCampusStation(): void;
  clickOfficeStation(): void;
  clickOfficeDrone(): void;
  clickOpenDistrict(district: number): void;
  toggleOfficeRoofPreview(): void;
  closeOfficeRoofPreview(): void;
  /** 点便签：标成已读，下一张才贴出来。 */
  clickTip(): void;
  /** 点高峰小结的小票或小标签：展开，游戏暂停。 */
  clickSummary(): void;
  clickSummaryContinue(): void;
  clickSummaryBoard(): void;
  openDayEnd(): void;
  clickDayEndContinue(): void;
  clickDayEndInspectOffice(): void;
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
  cancelBuild: none,
  clickRoofForecast: none,
  clickAddBay: none,
  clickAddDrone: none,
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
  openChallenge: none,
  startChallenge: none,
  planChallenge: none,
  focusAirspace: none,
  focusChallengeDistrict: none,
  prioritizeChallengeMeal: none,
  retryChallenge: none,
  nextChallenge: none,
  returnFromChallenge: none,
  toggleSound: none,
  switchCity: none,
  quit: none,
  clickBoard: none,
  clickCard: none,
  clickPickDistrict: none,
  clickBoardTab: none,
  clickNoteName: none,
  focusMapDistrict: none,
  clickCampusStation: none,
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
  clickDayEndContinue: none,
  clickDayEndInspectOffice: none,
  clickEnding: none,
  openEnding: none,
  clickEndingBreakfast: none,
  clickForecast: none,
  applyForecast: none,
  closeForecast: none,
  reopenForecast: none,
};
