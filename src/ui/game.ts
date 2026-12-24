// 游戏页面的运行：同一个浏览器只让一个页面运行，读档（优先用 IndexedDB，用不了退回 localStorage），
// 接上运行循环和自动保存，离开期间的进账，画地图（PixiJS，见 map-view.ts），从状态算出界面数据，处理鼠标和键盘，
// 把部件的点击变成核心的命令。画不画、算不算由 app/pacer.ts 定：游戏在走时每帧画地图、每秒最多十次算界面数据，
// 停着又没有动静时都不做，窗口失去焦点降到 30 帧，窗口在后台（桌面版）只推进游戏。
// 高峰小结和日结小票的出现、暂停和收起也在这里：核心生成记录，这里发现多了一条，就让界面送出小票。
// 每次打开游戏先显示标题画面（title.ts），它和菜单、展开的小结一样是暂停的一个来源，点第一个按钮之后时钟才开始走。
// 试玩版在最后一次日结停住这一局（demo-end.ts），日结小票收起后显示结束页，这也是暂停的一个来源，一直不放开。
// 游戏状态只在这里被读写。部件通过 state.ts 里的 signals 和 actions 与这里通信。
import {
  CHALLENGES, attachBrowser, audienceOf, browserEnv, createChallenge, createFirstShiftChallenge, createPacer, createPlay, createPlazaGroundChallenge, createSession, createTwinFerriesChallenge,
  createValleyNightChallenge, shiftPractices, encodeChallengeCode, isOrderNumber, nextOrderNumber, requestForecast, requestRoofForecast,
} from '../app/index.ts';
import type { CityProgress } from './cities.ts';
import { LUNCH_PRACTICE, canPracticeLunch, createLunchPractice } from './lunch-practice.ts';
import { createBrowserAudio } from '../audio/index.ts';
import type { Attached, BrowserEnv, DriverHooks, FrameFacts, FrameResult, RoofForecastHandle, SaveReport } from '../app/index.ts';
import { DEMO } from '../content/edition.ts';
import { LANGUAGE, storeLanguage } from '../content/language.ts';
import { STR, districtName, fmt, reasonText } from '../content/strings.ts';
import type { DistrictIndex } from '../content/strings.ts';
import { BREAKFAST_LINE, DAY_STEPS, DISTRICT_CAMPUS, DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET, GROUP_MEAL_LINE, UNLOCK_KEYS, dronePrice, mapForCity, orderById, orderReason, previewDispatch, quoteCommand, ruleSetAt, settleAway, unlock } from '../core/index.ts';
import type { Command, SimState, UnlockKey } from '../core/index.ts';
import { boardToScreen, worldRectToScreen, worldToScreen } from '../render/camera.ts';
import type { Rect, Vec } from '../render/geometry.ts';
import { groundStationSpots, vehiclePositions } from '../render/ground.ts';
import { PLATFORM_HEIGHT, candidateSites, transferRect, transferSites } from '../render/transfer.ts';
import { districtModes } from '../render/scene.ts';
import type { StaffId } from '../render/scene.ts';
import { DEFAULT_NAMESPACE, encodeSaveText, lastCareerSlot, openGameStore, readCareerCatalog, readCareerProgress, rememberCareer, unpackSaveText } from '../save/index.ts';
import type { CareerSlot, DesktopSaveBridge, IdbFactoryLike, KeyValueStore, StorageLike } from '../save/index.ts';
import { computeBoard, ruleCommand } from './board.ts';
import { bootCity, bootNotes, formatSavedAt, mountainCareerReached, newCampaign, randomSeed } from './boot.ts';
import { endingBreakfastTrial, mealProgress } from './business.ts';
import {
  FIRST_SHIFT_BOARD, FIRST_SHIFT_ID, PLAZA_GROUND_ID, TWIN_FERRIES_ID, VALLEY_NIGHT_ID, atDayEnd, canEnterChallenge, challengeUnlocked, challengeUrl, firstShiftCardLine, flagUnlocked,
  hasDayEnd, isFirstClear, ordersFromSearch, plazaGroundUnlocked, readChallengeRecords, readOrderSetRecords, resolveFirstShiftAccess, saveChallengeRecord, saveOrderSetRecord,
  shiftUnlocked, twinFerriesUnlocked, valleyNightUnlocked, writeFirstShiftAccess,
} from './challenge-mode.ts';
import { orderReasonText, plazaGroundReasonCounts } from './challenge-plaza-ground.ts';
import { valleyNightNodeMarks } from './challenge-valley-night.ts';
import { twinFerriesBuild, twinFerriesCard, twinFerriesRefusal, twinFerriesTagStation } from './challenge-twin-ferries.ts';
import { CITY_IDS } from '../content/cities_v1.ts';
import { isHarborOpen, mapCareer, careerFromSearch, careerUrl, cityFromSearch, cityUrl, isMountainOpen } from './cities.ts';
import { airspaceOnMap, dailyAirspace } from './daily-airspace.ts';
import { DEBUG_NAMESPACE, applyDebug, forceHolding, padDrones, parseGameParams } from './debug-params.ts';
import { demoEndView, demoFinished } from './demo-end.ts';
import { quitDesktop, takeResume } from './desktop.ts';
import type { DesktopView, Resume } from './desktop.ts';
import { forecastInfo } from './forecast.ts';
import { createForecastFlow } from './forecast-flow.ts';
import { browserFullscreenDocument, fullscreenSupported, isFullscreen, onFullscreenChange, toggleFullscreen } from './fullscreen.ts';
import { createHandbookNotices } from './handbook.ts';
import { acquireRunLock } from './lock.ts';
import type { LockManagerLike } from './lock.ts';
import { CARD_WIDTH, cardHoldKey, cardPlacement, estimateWidth, layoutRoofLabels, roofLabelFontPx, separateTags, tooltipPlacement, tooltipYields } from './map-layout.ts';
import type { PlacedRoofLabel, PressedOrder } from './map-layout.ts';
import { groundReach, hitTest, pickDistrict, ticketReach } from './map-hit.ts';
import type { Hit, MapTargets } from './map-hit.ts';
import { districtAnchor, districtBoxes, districtLabelRects, mapLayoutFor, roofBoxes, stationAnchor, stationBoxes, stationsCenter } from './map-state.ts';
import type { WindowGeometry } from './map-state.ts';
import { createMapView } from './map-view.ts';
import { miniStatus } from './mini-status.ts';
import { openMiniWindow, supportsMiniWindow } from './mini-window.ts';
import type { MiniWindow } from './mini-window.ts';
import type { MapView } from './map-view.ts';
import { wholeMoney } from './money.ts';
import { orderHoverText } from './names.ts';
import { nextNoteDistrict, noteDistrictFor } from './note.ts';
import { freshSince, seenOf } from './notices.ts';
import { assignPage, reloadPage, replacePage, takeTitleSkip } from './page-leave.ts';
import type { LeaveEnv, TabStorage } from './page-leave.ts';
import { failureContext, failureText, hintText } from './reasons.ts';
import { affordablePadFleet, roofLabelLines } from './roofs.ts';
import { createSavePanelFlow } from './save-panel-flow.ts';
import type { SavePanelView } from './save-panel-model.ts';
import { replayMoment, replayOverlay, replaySpan, routeReplay, routeReplayView } from './route-replay.ts';
import type { ReplayOverlay, ReplaySpan } from './route-replay.ts';
import { activePeak, clockText, dayFraction, dayNumber } from './schedule.ts';
import { staffFrame, staffOverview, staffPaper, staffPaperOpen } from './staff.ts';
import type { StaffPaper } from './staff.ts';
import { panFocus, stripPane } from './strip.ts';
import { OFFICE_STARTER_FLEET_PRICE, buildPadWithFleet, buildTag, expandFleetAt, padBundleAffordable, padBundlePrice } from './tags.ts';
import { orderSpot, sameSpot, tipSpot, tipTarget } from './tip-anchor.ts';
import type { TipSpot } from './tip-anchor.ts';
import { careerLabel, showsTitle, titleReceipt } from './title.ts';
import { TUTORIAL_BASICS, completeTutorialTopic, createTutorialView, parseTutorialProgress, reorderTipOn, seedTutorialProgress } from './tutorial.ts';
import type { TutorialTopicId } from './tutorial.ts';
import {
  actions,
  airspaceMap,
  anchor,
  blocked,
  boardOpen,
  boardTab,
  buildDistrict,
  buildKind,
  buildMode,
  businessOpen,
  businessTab,
  cardHeight,
  cardHold,
  challengeAvailable,
  challengePanel,
  challengeRecords,
  cityTravel,
  creditsOpen,
  dayEndOpen,
  demoEnd,
  desktopShell,
  dispatcherOpen,
  districtAnchors,
  dockAvailable,
  docked,
  endingOpen,
  lunchOpen, lunchOffer,
  firstShiftOffer,
  firstShiftOpen,
  fullscreenAvailable,
  fullscreenOn,
  forecastReviewAvailable,
  forecastOptionsVisible,
  forecastSheet,
  groundAnchor,
  groundNodeTags,
  guideOpen,
  handbookOpen,
  mapFailed,
  mapFocus,
  mapPickerOpen,
  menuOpen,
  miniWindowAvailable,
  noteBox,
  noteDistrict,
  officeRoofPreview,
  operatingWeekOpen,
  orderSetRecords,
  padBundle,
  padFleetSize,
  pickingDistrict,
  procurementOpen,
  roofForecast,
  serviceOpen,
  roofLabels,
  routeClock,
  routeStrip,
  run,
  savePanel,
  selected,
  selectedGround,
  selectedTransfer,
  settingsOpen,
  soundSettings,
  activityDistrict,
  summaryPhase,
  titleOpen,
  titleView,
  toast,
  tooltip,
  transferAnchor,
  transferSpotTags,
  valleyNightNodes,
  tutorialView,
  uiData,
  upgradesOpen,
  windowView,
  windowViewFor,
} from './state.ts';
import type { DistrictAnchor, GroundNodeTag, Speed, StationAnchor, TooltipInfo, TransferSpotTag, ValleyNightNodeTag } from './state.ts';
import { computeUiData } from './view-model.ts';
import type { UiData, UiView } from './view-model.ts';

/** 系统提示显示多久，毫秒。 */
export const TOAST_MS = 3500;
/** 高峰小结的小票送出之后露出多久，毫秒，不点就收起。 */
export const PEEK_MS = 15_000;
/** 小票边上的派单名次只标前几位。 */
export const RANK_LIMIT = 5;

/** 选车库路口时，价签的宽和高，设计像素：「建车库 ¥300」一张价签的大小，错开相邻价签时用。 */
const GROUND_TAG_WIDTH = 168;
const GROUND_TAG_HEIGHT = 44;

/** 窄条里拖动地图：按住左键挪过这么多像素才算拖动，不到的照常是点击。 */
const DRAG_SLOP_PX = 5;
/** 滚轮按行给的时候，一行算多少像素。 */
const WHEEL_LINE_PX = 40;

/** 给调试用的只读入口，只在带调试参数时挂到 window.__sky 上。 */
export interface SkyDebug {
  summary(): { step: number; day: number; money: number; stations: number; drones: number; orders: number; paused: boolean; speed: number };
  /** 站在窗口里的矩形，中心加宽高。 */
  station(id: number): { x: number; y: number; w: number; h: number } | null;
  /** 选屋顶时，候选屋顶在窗口里的矩形。 */
  roofs(): { roof: number; x: number; y: number; w: number; h: number }[];
  /** 等待中的订单的小票在窗口里的中心。 */
  dots(): { orderId: number; x: number; y: number }[];
  /** 世界里的一个点在窗口里的位置。 */
  toScreen(x: number, y: number): { x: number; y: number };
  /** 画出来的店名在窗口里的框，左上角加宽高，带店的序号。 */
  names(): { shop: number; x: number; y: number; w: number; h: number }[];
  /** 数据员在窗口里的框，中心加宽高，上一帧画出来的。没到岗时为 null。 */
  clerk(): { x: number; y: number; w: number; h: number } | null;
  /** 林晓、何晴、孟川在窗口里的框，中心加宽高，上一帧画出来的，附带画成了什么样（bare 只有人，dot 人加小圆点，tag 人加名牌）和状态一行。没出现的人物不在里面。 */
  staff(): { id: string; x: number; y: number; w: number; h: number; mark: string; line: string | null }[];
  /** 地图渲染器的统计：飞机、小票、站、航线的段数，上一帧更新花的毫秒，静态层烘焙了几次和花的毫秒，窗口大小和设备像素比，镜头的缩放，镜头是否在挪动（moving），地图是否画出来了（drawn）。 */
  stats(): Record<string, number>;
  /** 把飞机补到 total 架，平分给各站，只给性能测试用。会改游戏状态。 */
  pad(total: number): number;
  /** 把游戏状态序列化成 JSON，给测试比对用。 */
  json(): string;
  /** 让游戏往前走 seconds 秒，不经过帧循环，走法与帧循环相同（小结和日结照常出现），返回走到的步数。会改游戏状态。 */
  advance(seconds: number): number;
  /** 让第一座站上停着的 n 架飞机回到站点上空排队等降落，看等降落的画法用。会改游戏状态。 */
  hold(n: number): number;
  /** 存档用的是哪种存储：indexeddb、localstorage 或 none。 */
  storeKind(): string;
  /** 存储里键以 prefix 开头的全部键。读不了时返回空数组。 */
  storeKeys(prefix: string): Promise<string[]>;
  /** 读存储里一个键的原文，不存在为 null。压缩的存档是压缩之后的写法。 */
  storeGet(key: string): Promise<string | null>;
  /** 把原文写进存储里的一个键，用来造坏档。 */
  storeSet(key: string, text: string): Promise<void>;
  /** 存档原文还原成 JSON 文本，没有压缩的原样返回，读不了为 null。 */
  unpack(text: string): Promise<string | null>;
  /** JSON 文本压缩成存档里的压缩写法。 */
  pack(json: string): Promise<string>;
  /** 按页面现在的状态，假装已经离开了 seconds 秒，结算离开期间的进账，返回进账的金额，没有为 0。 */
  away(seconds: number): number;
  /** 打开一个开放项，例如 showOffice 让写字楼区显示出来，镜头随之拉远。名字不对或者早已打开时返回 false。会改游戏状态。 */
  unlock(key: string): boolean;
  /** 桌面版：换成贴在屏幕底边的窄条，或者换回窗口，和点菜单里的那一项一样。冒烟测试用。 */
  setDocked(next: boolean): void;
}

/** 桌面外壳经预加载脚本放在 window 上的接口，只有桌面版有。存档读写交给外壳写成文件，退出由外壳关闭程序。 */
export interface SkyDesktop extends DesktopSaveBridge {
  /** 外壳的版本号。 */
  readonly version: string;
  /** 退出程序，在途的存档写完之后再退出。 */
  quit(): Promise<void>;
  /**
   * 窗口状态的通知：窗口最小化或隐藏时 hidden 为真，回到前台时为假，登记时先给一次现在的状态。返回取消订阅的函数。
   * 外壳不让浏览器降低后台页面的优先级，所以页面自己的可见性不会变，要靠这个知道窗口看不见了。旧版外壳没有这个方法。
   */
  onWindowState?(listener: (state: { readonly hidden: boolean }) => void): () => void;
  /** 这个窗口贴不贴在屏幕底边，是不是从另一种窗口换过来的（desktop.ts）。旧版外壳没有这一项。 */
  readonly view?: DesktopView;
  /**
   * 换成贴在屏幕底边的窄条，或者换回窗口。外壳收到就返回，随后关掉这个页面，新窗口从存档接着玩，所以调用之前存档要已经写完。
   * resume 交给新窗口，为 null 时新窗口先显示标题画面。旧版外壳没有这个方法。
   */
  setDocked?(docked: boolean, resume: Resume | null): Promise<void>;
}

declare global {
  interface Window {
    __sky?: SkyDebug;
    skyDesktop?: SkyDesktop;
  }
}

export interface GameElements {
  readonly canvas: HTMLCanvasElement;
  readonly hud: HTMLElement;
}

/**
 * 系统设置了减少动态效果：航线回放一打开就画完，不逐条画，地图上的短动作直接画成静止的样子。读不了设置的环境按没有设置处理。
 * 地图每帧都要问一次，所以查询只建一次，它的 matches 会跟着系统设置变。
 */
let motionQuery: MediaQueryList | null | undefined;
function prefersReducedMotion(): boolean {
  if (motionQuery === undefined) {
    try {
      motionQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    } catch {
      motionQuery = null;
    }
  }
  return motionQuery?.matches === true;
}

/** 取浏览器的 IndexedDB。浏览器禁用了存储时，读 window.indexedDB 就会抛错，按没有处理。 */
function pickIndexedDb(): IdbFactoryLike | undefined {
  try {
    return window.indexedDB ?? undefined;
  } catch {
    return undefined;
  }
}

/** 取浏览器的 localStorage，读不到时按没有处理。 */
function pickStorage(): StorageLike | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** 取桌面外壳的接口，网页里没有，按没有处理。 */
function pickDesktop(): SkyDesktop | undefined {
  try {
    return window.skyDesktop ?? undefined;
  } catch {
    return undefined;
  }
}

/** 取这个标签页的 sessionStorage，浏览器禁用了存储时读它会抛错，按没有处理。一次性的跳过标题画面标记放在这里（page-leave.ts）。 */
function pickTabStorage(): TabStorage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

/** 游戏自己让页面跳转或重新载入时用的标签页存储和页面位置。跳转一律经过 page-leave.ts，它先写一次性标记。 */
function leaveEnv(): LeaveEnv {
  return { tab: pickTabStorage(), location: window.location };
}

let toastSerial = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

/** 在屏幕下方显示一条系统提示，几秒后消失。新的提示顶掉旧的。 */
export function showToast(text: string): void {
  toastSerial += 1;
  const id = toastSerial;
  toast.value = { id, text };
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (toast.peek()?.id === id) toast.value = null;
  }, TOAST_MS);
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 没有权限，或者页面不是安全环境。试旧办法，再不行就交给玩家自己复制
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const done = document.execCommand('copy');
    area.remove();
    return done;
  } catch {
    return false;
  }
}

export async function startGame(els: GameElements, search: string): Promise<void> {
  const { canvas, hud } = els;
  // 上一个页面是游戏自己让页面跳转或重新载入的，就写了一次性标记，这次载入读到它就不显示标题画面。
  // 每次载入都读并删掉它，不管这次页面本来显不显示标题画面，免得它留到下一次载入
  const skipTitle = takeTitleSkip(pickTabStorage());
  const query = new URLSearchParams(search);
  const fromCheckpoint = query.get('fromCheckpoint') === '1';
  const requestedCareer = careerFromSearch(search);
  // 挑战的订单编号单独读，进入挑战时才用，不交给调试参数的解析
  const requestedOrders = ordersFromSearch(search);
  query.delete('fromCheckpoint');
  query.delete('career');
  query.delete('orders');
  const params = parseGameParams(query.toString());
  // 桌面版有外壳的接口：存档改写成用户数据目录里的文件，窗口可以贴在屏幕底边
  const desktop = pickDesktop();
  desktopShell.value = desktop !== undefined;
  docked.value = desktop?.view?.docked === true;
  document.documentElement.classList.toggle('docked', docked.peek());
  // 从另一种窗口换过来的：不停在标题画面，暂停和倍速照原来的
  const resume = takeResume(desktop?.view, pickTabStorage());

  // ---- 窗口和镜头 ----
  // 镜头框住已经显示的片区，没有平移和缩放的操作。片区第一次显示时镜头拉远，每帧挪一点，贴着地图的界面物件跟着挪。
  // 窗口大小变了，镜头立刻换，静态层等大小定下来再重新烘焙一次（map-view.ts）
  // 窗口又宽又矮时整套界面换成窄条，地图只看得见一段，用滚轮和拖动挪（strip.ts）
  let width = 0;
  let height = 0;
  let dpr = 1;
  /** 窄条里镜头对着哪里，画板坐标。读档之后对着站点，之后跟着玩家挪。 */
  let stripFocus: Vec = { x: 0, y: 0 };
  /** 挑战不用窄条，它的面板都不在窄条里。 */
  let stripAllowed = true;
  let map: MapView | null = null;
  // 每个驱动周期画不画、算不算界面数据（app/pacer.ts）。窗口最小化时桌面外壳会通知，页面自己的可见性看不出来
  const pacer = createPacer();
  let windowHidden = false;
  /** 游戏状态变了：节奏记一笔，驱动在用定时器的话马上改回帧回调，变化不用等下一次定时器才画出来。 */
  function markChanged(): void {
    pacer.changed();
    attached?.wake();
  }
  // 航线回放：画在地图上的叠加层，时间线，开始的时刻（下一帧定），打开之前镜头看着哪个片区。没有回看时为 null
  let replay: { readonly overlay: ReplayOverlay; readonly span: ReplaySpan; startMs: number | null; reduced: boolean; readonly focusBefore: number | null } | null = null;

  function geometry(): WindowGeometry {
    const { scale, strip } = windowView.peek();
    return { width, height, dpr, uiScale: scale, ...(strip ? { strip: stripPane(scale, stripFocus) } : {}) };
  }

  function fit(): void {
    const view = windowViewFor(window.innerWidth, window.innerHeight, docked.peek() ? true : stripAllowed ? undefined : false);
    windowView.value = view;
    document.documentElement.classList.toggle('strip', view.strip);
    hud.style.setProperty('--s', String(view.scale));
    width = view.width;
    height = view.height;
    dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    map?.resize(geometry());
  }
  window.addEventListener('resize', () => {
    pacer.input(performance.now());
    fit();
    if (state !== null && map !== null) {
      // 镜头变了，贴着地图上东西的界面物件跟着挪
      syncAnchors();
      renderFrame();
    }
  });

  // ---- 同一个浏览器里只有一个页面运行 ----
  let state: SimState | null = null;
  // 桌面版只有一个窗口，锁还被拿着说明换窗口之前的那个页面没有收拾完，等它放出来
  const lockAskedMs = performance.now();
  const pause = desktop === undefined ? undefined : (ms: number): Promise<void> => new Promise((resume) => void setTimeout(resume, ms));
  const lock = await acquireRunLock((navigator as { locks?: LockManagerLike }).locks, pause);
  const lockMs = performance.now() - lockAskedMs;
  if (lock === 'taken') {
    blocked.value = true;
    fit();
    return;
  }

  // ---- 读档 ----
  // 存档放在 IndexedDB 里，打不开时退回 localStorage。第一次用 IndexedDB 时，localStorage 里已有的存档会被复制过去。
  // 桌面版在窗口看不见时照常推进游戏，只是不画（见 app/browser.ts 的 simulateInBackground）
  const runsInBackground = desktop !== undefined;
  const opened = await openGameStore({ desktop, indexedDb: pickIndexedDb(), storage: pickStorage(), nowMs: Date.now() });
  const store: KeyValueStore = opened.store;
  const namespace = params.debug ? DEBUG_NAMESPACE : undefined;
  const requested = cityFromSearch(query.toString());
  const challengeId = query.get('challenge');
  const requestedStage = CHALLENGES.find((stage) => stage.id === challengeId);
  const records = await readChallengeRecords(store, namespace);
  // 换过订单的成绩单独记，不进关卡的成绩记录
  const orderRecords = await readOrderSetRecords(store, namespace);
  // 老街首班的开放状态存在经营档之外，原城任一经营档日结过就开放，换经营档和重新载入页面之后仍然开放
  let shiftAccess = await resolveFirstShiftAccess(store, namespace);
  // 谷地夜市只看山城能不能经营：水乡有过结局，或者山城已有存档。只有要进这一关时才去读
  const mountainOpen = challengeId === VALLEY_NIGHT_ID && await mountainCareerReached(store, namespace);
  const practiceOrigin = challengeId === LUNCH_PRACTICE && requested === 'original' && requestedCareer !== undefined
    ? await readCareerProgress(store, requested, requestedCareer, namespace).catch(() => null) : null;
  const lunch = practiceOrigin && canPracticeLunch(practiceOrigin.state) ? createLunchPractice(history.state?.lunch) : null;
  const challenge = lunch ?? (requestedStage !== undefined && challengeUnlocked(records, requestedStage.id) && await canEnterChallenge(store, namespace)
    ? createChallenge(requestedStage.id, { orders: requestedOrders })
    : challengeId === FIRST_SHIFT_ID && shiftAccess.open ? createFirstShiftChallenge({ orders: requestedOrders })
      // 双渡口只看「渡口下午场」有没有成绩，广场地面配送只看「广场接驳」有没有成绩
      : challengeId === TWIN_FERRIES_ID && twinFerriesUnlocked(records) ? createTwinFerriesChallenge({ orders: requestedOrders })
        : challengeId === PLAZA_GROUND_ID && plazaGroundUnlocked(records) ? createPlazaGroundChallenge({ orders: requestedOrders })
          : challengeId === VALLEY_NIGHT_ID && valleyNightUnlocked(mountainOpen) ? createValleyNightChallenge({ orders: requestedOrders }) : null);
  const stage = challenge?.definition;
  const orderNumber = challenge?.orders ?? 0;
  const orderCode = stage === undefined ? '' : encodeChallengeCode(stage.id, orderNumber);
  // 仅在当前标签页保留练习选择。重试和刷新仍练同一班，不写入经营档或挑战码。
  if (challenge && 'setPractice' in challenge && orderNumber === 0) {
    const previous = shiftPractices(challenge.definition.id).find(key => key === history.state?.shiftPractice);
    if (previous) challenge.setPractice(previous);
  }
  // 每次打开游戏先显示标题画面。网址带调试参数、一次性标记说这是游戏自己的跳转、进入挑战、以及从另一种窗口换过来时不显示（title.ts）
  const titleWanted = challenge === null && resume === null && showsTitle(search, skipTitle);
  // 老街首班、双渡口、广场地面配送和谷地夜市不在六关的顺序里，没有下一关。换过订单的一班不计入通关，也没有下一关
  const nextStage = stage === undefined || orderNumber !== 0 || stage.id === FIRST_SHIFT_ID || stage.id === TWIN_FERRIES_ID || stage.id === PLAZA_GROUND_ID || stage.id === VALLEY_NIGHT_ID
    ? undefined : CHALLENGES[CHALLENGES.findIndex((item) => item.id === stage.id) + 1];
  const career = challenge === null
    ? await bootCity(store, Date.now(), params.seed ?? randomSeed(Math.random), requested, namespace, fromCheckpoint, requestedCareer) : null;
  const city = stage?.city ?? career?.city ?? 'original';
  const activeCareer = career?.slot ?? requestedCareer ?? await lastCareerSlot(store, requested, namespace).catch(() => 1 as const);
  const booted = career?.booted;
  const waterTownReached = career?.waterTownReached ?? false;
  const mountainReached = career?.mountainReached ?? false;
  const harborReached = career?.harborReached ?? false;
  const originalCompleted = career?.originalCompleted ?? false;
  cityTravel.value = { current: city, waterTownReached, mountainReached, harborReached };
  if (booted?.savedStep != null) await rememberCareer(store, city, activeCareer, namespace).catch(() => undefined);
  if (challengeId !== null) {
    const url = challengeUrl(window.location.href, lunch ? LUNCH_PRACTICE : stage?.id ?? null, challenge === null ? city : requested, activeCareer, lunch ? 0 : orderNumber);
    url.searchParams.delete('fromCheckpoint');
    history.replaceState(history.state, '', url);
  } else if (requested !== city || requestedCareer !== activeCareer || fromCheckpoint) {
    const url = careerUrl(window.location.href, city, activeCareer);
    url.searchParams.delete('fromCheckpoint');
    history.replaceState(history.state, '', url);
  }
  const initial = challenge?.state ?? booted?.state;
  if (initial === undefined) return;
  const game: SimState = initial;
  state = game;
  if (booted?.savedStep === null) applyDebug(game, params);
  const preferences = pickStorage();
  const prefPrefix = `${namespace ?? DEFAULT_NAMESPACE}ui.`;
  const guideKey = `${prefPrefix}guide.${city}.${game.config.seed}`;
  const basicsKey = `${prefPrefix}guide.basics`;
  const automaticKey = `${prefPrefix}guide.automatic`;
  const forecastKey = `${prefPrefix}forecast-options`;
  function readPreference(key: string): unknown {
    try {
      return JSON.parse(preferences?.getItem(key) ?? 'null') as unknown;
    } catch {
      return null;
    }
  }
  function writePreference(key: string, value: unknown): void {
    try {
      preferences?.setItem(key, JSON.stringify(value));
    } catch {
      // 没有本地偏好可用时，仍可以在当前页面设置。
    }
  }
  const previousGuide = parseTutorialProgress(readPreference(guideKey));
  const sharedGuide = readPreference(basicsKey);
  let sharedBasics: readonly TutorialTopicId[] = TUTORIAL_BASICS.filter((id) => (city !== 'original' && originalCompleted) || (Array.isArray(sharedGuide) && sharedGuide.includes(id)));
  let guideProgress = seedTutorialProgress(game, previousGuide, sharedBasics, booted?.savedStep != null || game.step >= DAY_STEPS);
  const automatic = readPreference(automaticKey);
  if (typeof automatic === 'boolean') guideProgress = { ...guideProgress, enabled: automatic };
  let focusedTopic: TutorialTopicId | null = null;
  forecastOptionsVisible.value = challenge === null && readPreference(forecastKey) === true;
  actions.toggleForecastOptions = () => {
    if (challenge !== null || uiData.peek()?.forecast == null) return;
    const on = !forecastOptionsVisible.peek();
    forecastOptionsVisible.value = on;
    writePreference(forecastKey, on);
    // 按钮出现在别的面板里，这里先说清楚去哪里找，能用几次
    if (on) showToast(fmt(STR.hud.forecast.shown, { count: forecastInfo(game)?.charges ?? 0 }));
    finishTutorial('dataClerk');
  };
  if (stage !== undefined) boardTab.value = ruleSetAt(stage.previewStep % DAY_STEPS);
  challengeRecords.value = records;
  orderSetRecords.value = orderRecords;
  // 这一局的经营档已经日结过，而存储里还没有记下（调试参数快进过的局面）时，老街首班在这里开放
  if (challenge === null && !shiftAccess.open && hasDayEnd(game)) {
    shiftAccess = { ...shiftAccess, open: true };
    void writeFirstShiftAccess(store, shiftAccess, namespace).catch(() => undefined);
  }
  firstShiftOpen.value = shiftAccess.open;
  lunchOpen.value = !challenge && canPracticeLunch(game);
  let lunchSeen = lunchOpen.peek();
  stripAllowed = challenge === null;
  stripFocus = stationsCenter(game, mapLayoutFor(mapForCity(city)).board);
  fit();
  // 地图：等字体载入完，生成城市，起 PixiJS，烘焙静态层。这一段要一两秒，界面在地图准备好之后才出现
  const mapView: MapView = await createMapView({ canvas, city, look: params.look ?? 'day', step: stage?.previewStep ?? game.step, view: geometry(), modes: districtModes(game) });
  map = mapView;
  if (!mapView.drawn) mapFailed.value = true;
  // 载入期间窗口大小可能变过
  fit();
  // 读到备份的提示、离开期间的进账和删掉效果跟踪的提示，各是一句话，同时有时接在一起显示。有标题画面时，等玩家进入经营之后再显示
  const notes = booted === undefined ? [] : bootNotes(booted);
  // 存档是更新的版本写的时，开局的提示已经说明这一局不保存，所以不接「保存失败」这一句
  const newerSave = booted?.notice?.kind === 'newerVersion';
  if (career?.save === null && !newerSave) notes.push(STR.system.saveFailed);
  /** 这一局不能存档时，玩家点保存、切换城市、换存档这些要写存档的操作被拒绝，提示写这一句：存档是更新的版本写的，把原因再说一遍，其余情况是保存失败。 */
  const saveBlockedText = newerSave ? STR.system.saveNewerVersion : STR.system.saveFailed;
  let pendingNotes = titleWanted ? notes.join(STR.common.sentenceGap) : '';
  if (!titleWanted && notes.length > 0) showToast(notes.join(STR.common.sentenceGap));
  // 标题画面小票上的经营档名：打开页面时读到了存档才有。改过名的写改的名字
  const openingName = titleWanted && booted?.savedStep != null
    ? careerLabel((await readCareerCatalog(store, city, namespace).catch(() => null))?.slots.find((entry) => entry.slot === activeCareer)?.name ?? '', activeCareer)
    : '';

  // ---- 运行循环和自动保存 ----
  let prevX: number[] = game.drones.map((d) => d.x);
  let prevY: number[] = game.drones.map((d) => d.y);
  // 地面配送车上一步结束时的位置，画面在两步之间插值用，和飞机一样
  let prevVehicles: Vec[] = vehiclePositions(game);
  // 小票边上的派单名次：核心按现在的策略算出等待中的订单的派单先后。状态变了（走了一步，玩家点了订单、换了策略）才重新算
  let ranks: ReadonlyMap<number, number> = new Map();
  function refreshRanks(): void {
    ranks = new Map(previewDispatch(game).ids.map((id, i) => [id, i + 1]));
  }
  refreshRanks();
  mapView.recordStep(game);
  let lastSaveOk: boolean | null = career?.save === null ? false : null;
  let lastAutoSave: SavePanelView['auto'] = booted?.savedStep == null || booted.savedAt === undefined ? null : {
    step: booted.savedStep, savedAt: booted.savedAt, recovered: booted.status === 'restored',
  };
  let saveFailureShown = false;

  function onSaved(report: SaveReport): void {
    lastSaveOk = report.outcome.ok;
    if (report.outcome.ok) {
      saveFailureShown = false;
      lastAutoSave = { step: report.step, savedAt: report.writtenAt };
    } else if (!saveFailureShown) {
      saveFailureShown = true;
      showToast(STR.system.saveFailed);
    }
    saveFlow.onSaved();
  }

  // 推进状态和执行命令都经过 play：高峰里它另外持有一份按开局的卡运行的副本，小结里写与开局策略的对照
  const play = challenge ?? createPlay(game, { onProcurement: () => session.noteChange() });
  let pendingScore: Promise<boolean> | null = null;
  /** 这一班是第一次通过：通过之前没有任何一关的成绩。结算纸条多一行，说解锁了信号旗。 */
  let firstClear = false;

  async function recordChallenge(): Promise<boolean> {
    if (challenge === null || lunch) return false;
    const view = challenge.view();
    if (view.practice) return false;
    // 换过订单的一班单独记成绩，不计入通关、进阶和首通奖励，也不动关卡的成绩记录
    if (orderNumber !== 0) {
      try {
        orderSetRecords.value = { ...orderSetRecords.peek(), [view.id]: await saveOrderSetRecord(store, view, orderNumber, namespace) };
        return true;
      } catch {
        showToast(STR.system.saveFailed);
        return false;
      }
    }
    // 先判是不是第一次通过，再保存成绩：成绩一存，成绩记录里就有这一关了
    firstClear = isFirstClear(challengeRecords.peek(), view.passed);
    try {
      await saveChallengeRecord(store, view, namespace, formatSavedAt(Date.now()).slice(0, 10));
      return true;
    } catch {
      showToast(STR.system.saveFailed);
      return false;
    }
  }
  /**
   * 推进几步：每一步都经过 play，最后一步的前后两个位置记下来给画面插值。帧循环和调试入口都用它。
   * 试玩版走到最后一次日结就停住这一局，之后不再推进。
   */
  function advanceSteps(steps: number): void {
    if (demoEnd.peek() !== null) return;
    if (challenge !== null && challenge.phase() !== 'running') return;
    let lastDay = false;
    for (let i = 0; i < steps; i++) {
      // 只有最后一步的前后两个位置用来插值，前面的步不用记
      if (i === steps - 1) {
        prevX = game.drones.map((d) => d.x);
        prevY = game.drones.map((d) => d.y);
        prevVehicles = vehiclePositions(game);
      }
      play.step();
      mapView.recordStep(game);
      // 挑战结算和试玩版的最后一次日结都停在这一步，剩下的步不走
      lastDay = DEMO && challenge === null && demoFinished(game);
      const complete = challenge?.phase() === 'complete';
      if (lastDay || complete) {
        if (lastDay) hold('demoEnd');
        else loop.setPaused(true);
        prevX = game.drones.map((d) => d.x);
        prevY = game.drones.map((d) => d.y);
        prevVehicles = vehiclePositions(game);
        if (complete) {
          pendingScore = recordChallenge();
          refreshUi();
        }
        break;
      }
    }
    refreshRanks();
    if (challenge === null && DEMO) {
      // 成就的入口在试玩版是隐藏的，达成时也不提示
      checkNotices();
    } else if (challenge === null) {
      checkNotices();
      handbookNotices.check();
    }
    if (lastDay) {
      // 最后一次日结的小票已经弹出，收起之后就是结束页。马上存一次，让存档停在这次日结
      demoEnd.value = demoEndView(game);
      void session.saveNow(Date.now());
    }
    markChanged();
  }
  const session = createSession({
    store,
    savedStep: booted?.savedStep,
    save: career?.save ?? undefined,
    autosave: career?.save != null,
    loop: { paused: challenge !== null || params.pause || resume?.paused === true, catchUpWhenVisible: challenge === null },
    host: {
      state: () => game,
      advance: advanceSteps,
      // 网页不可见超过一分钟，回来时结算离开期间的进账。核心只管算，界面这里提示
      away(seconds) {
        // 停在标题画面的时间不算离开期间的进账。试玩版里已经结束的一局也不再进账
        if (titleOpen.peek() || demoEnd.peek() !== null) return;
        const record = settleAway(game, seconds);
        if (record !== null) showToast(fmt(STR.system.awayIncome, { amount: record.amount }));
        markChanged();
      },
      saved: onSaved,
    },
  });
  const loop = session.loop;
  if (resume !== null) loop.setSpeed(resume.speed);

  // ---- 声音：第一次点击或按键之后才出声，每帧按状态的变化放音效，窗口失去焦点时调低 ----
  const audio = createBrowserAudio();
  audio.attach();
  // 换窗口之前玩家已经点过，外壳也不拦页面自己出声，换过来就接着响
  if (resume !== null) audio.unlock();
  soundSettings.value = audio.settings();
  actions.setSound = (patch) => {
    soundSettings.value = audio.setSettings(patch);
  };
  actions.previewSound = () => audio.preview('rule');
  // 设置页里的全屏按钮。浏览器不支持全屏时设置页不显示这一项
  const fullscreenPage = browserFullscreenDocument();
  fullscreenAvailable.value = fullscreenSupported(fullscreenPage);
  fullscreenOn.value = isFullscreen(fullscreenPage);
  onFullscreenChange(fullscreenPage, () => {
    fullscreenOn.value = isFullscreen(fullscreenPage);
  });
  actions.toggleFullscreen = () => {
    void toggleFullscreen(fullscreenPage);
  };
  // 读档时结算过离开期间的进账、删掉过效果跟踪，状态和存档里的不一样了，让会话记一次改变，过一小会儿就存
  if (booted !== undefined && (booted.away !== null || booted.effectsDropped > 0)) session.noteChange();

  // 换城或读档前摘掉浏览器事件，防止退出时把旧进度写回。
  let attached: Attached | null = null;
  let changingCityOrSave = false;
  let mini: MiniWindow | null = null;
  let openingMini = false;

  // ---- 暂停的几个来源：菜单、展开的高峰小结、航线回放、标题画面、试玩版的结束 ----
  // 玩家自己按的暂停不算在里面。第一个来源出现时记下游戏是不是本来就停着的，最后一个来源放开时按它恢复。
  // demoEnd 是试玩版的这一局停在最后一次日结，一直不放开，时钟、空格和数字键都不再起作用。
  type HoldReason = 'menu' | 'summary' | 'routes' | 'title' | 'demoEnd';
  const holds = new Set<HoldReason>();
  let pausedBeforeHolds = false;

  function hold(reason: HoldReason): void {
    if (holds.size === 0) pausedBeforeHolds = loop.paused();
    holds.add(reason);
    loop.setPaused(true);
    syncRun();
  }

  /** stayPaused 为真时，来源都放开之后游戏仍然停着，由玩家自己继续。 */
  function release(reason: HoldReason, stayPaused = false): void {
    holds.delete(reason);
    if (holds.size === 0 && !pausedBeforeHolds && !stayPaused && (challenge === null || challenge.phase() === 'running')) loop.setPaused(false);
    syncRun();
  }

  // 从高峰小结打开调度设置时游戏先停着，好让玩家慢慢换卡。关上调度设置就接着走，
  // 打开小结以前就停着的，和玩家中途自己动过暂停或倍速的，不替他恢复
  let boardPause = false;
  boardOpen.subscribe((open) => {
    if (open || !boardPause) return;
    boardPause = false;
    if (holds.size > 0) pausedBeforeHolds = false;
    else loop.setPaused(false);
    syncRun();
  });

  // ---- 新出现的小结、日结和结局 ----
  // 读档时已有的当作见过，不再弹出。小结从右边送出来，不打断游戏。日结一出现就展开，游戏照常走，点「继续」收起。
  let seen = seenOf(game);
  // 成就新达成的目标用系统提示说一次。读档时已经达成的当作见过，只看这一局的主状态，推演和对照用的副本不经过这里
  const handbookNotices = createHandbookNotices(game, showToast);
  let peekTimer: ReturnType<typeof setTimeout> | null = null;

  function clearPeekTimer(): void {
    if (peekTimer !== null) clearTimeout(peekTimer);
    peekTimer = null;
  }

  function startPeek(): void {
    clearPeekTimer();
    summaryPhase.value = 'peek';
    peekTimer = setTimeout(() => {
      peekTimer = null;
      if (summaryPhase.peek() === 'peek') summaryPhase.value = 'closed';
    }, PEEK_MS);
  }

  /**
   * 原城的经营档有了日结，老街首班开放并记在存储里。这个经营档的第一个日结小票上给出「试试老街首班」，全局只给一次。
   */
  function reachDayEnd(): void {
    const next = atDayEnd(shiftAccess, game);
    if (next.access.open !== shiftAccess.open || next.access.offered !== shiftAccess.offered) {
      shiftAccess = next.access;
      firstShiftOpen.value = shiftAccess.open;
      void writeFirstShiftAccess(store, shiftAccess, namespace).catch(() => undefined);
    }
    // 入口只跟着第一个日结的小票，小票开着时又来了第二个日结，就不再给
    firstShiftOffer.value = next.offer;
    const ready = canPracticeLunch(game);
    lunchOffer.value = ready && !lunchSeen && !next.offer && !tutorialView.peek()?.coach
      && !tutorialView.peek()?.notice && !game.campaign?.business.lines.some(line => line.phase === 'ready');
    lunchSeen ||= ready;
  }

  function checkNotices(): void {
    const fresh = freshSince(seen, game);
    if (fresh.peaks === 0 && fresh.days === 0 && !fresh.ending) return;
    seen = seenOf(game);
    if (fresh.ending) endingOpen.value = true;
    if (fresh.days > 0) {
      // 日结出现之后，前面的小结并入日结，不再从小票的位置打开
      clearPeekTimer();
      clearRoofForecast();
      summaryPhase.value = 'closed';
      dayEndOpen.value = true;
      // 窄条的右栏一次只放一样，开着的站点让给日结
      if (windowView.peek().strip) selectStation(null);
      // 没有开着的小卡：上一张小卡记下的位置只管这一天，明天再开按当时的内容摆
      if (selected.peek() === null && selectedGround.peek() === null && selectedTransfer.peek() === null) cardHold.value = null;
      reachDayEnd();
    } else if (fresh.peaks > 0 && summaryPhase.peek() !== 'open') {
      startPeek();
    }
  }

  // ---- 命令 ----
  function execute(command: Command): { ok: true; id: number } | { ok: false } {
    if (changingCityOrSave) return { ok: false };
    if (challenge !== null && !challenge.commandAllowed(command)) {
      const purchase = challenge.phase() !== 'setup' && (command.type === 'buyBay' || command.type === 'buyDrone'
        || command.type === 'upgradeGate' || command.type === 'hireDispatcher' || command.type === 'buildLandingPad'
        || command.type === 'buyNearestLanding');
      // 双渡口开班前点了买不了的项：停机位或合计上限用满时写它的原因
      const twin = stage?.id === TWIN_FERRIES_ID && challenge.phase() === 'setup' ? challenge.view().twinFerries : null;
      const refusal = twin === null ? null : twinFerriesRefusal(command, twin);
      showToast(refusal ?? (purchase ? STR.challenge.purchaseClosed : STR.challenge.actionUnavailable));
      return { ok: false };
    }
    const result = play.command(command);
    if (!result.ok) {
      showToast(failureText(result.reason, failureContext(game, command, result.reason)));
      return { ok: false };
    }
    if (buildMode.peek() && buildKind.peek() === 'buildLandingPad' && command.type !== 'readTip') clearRoofForecast();
    session.noteChange();
    markChanged();
    refreshRanks();
    switch (command.type) {
      case 'prioritizeOrder': finishTutorial(game.campaign?.opening.done === false ? 'firstOrder' : 'firstRedOrder'); break;
      case 'buildLandingPad': finishTutorial('buildPad'); break;
      case 'buildGroundStation': finishTutorial('valleyGround'); break;
      case 'buildTransferStation': finishTutorial('transferStation'); break;
      case 'buyCargoDrone': finishTutorial('cargoDrone'); break;
      case 'openDistrict':
        finishTutorial('openOffice');
        if ((city === 'waterTown' || city === 'harbor') && command.district === 1) finishTutorial(city);
        break;
      case 'hireProcurement':
      case 'setProcurementTarget': finishTutorial('procurement'); break;
      case 'setDispatchPlan': finishTutorial('dispatchPlan'); break;
      case 'startOperatingWeek': finishTutorial('operatingWeek'); break;
      case 'signBusiness': finishTutorial('business'); break;
      case 'bookDistrictActivity':
      case 'bookSouthMarketFair': finishTutorial('activities'); break;
    }
    return result;
  }

  let reorderTip = false;

  function refreshTutorial(data: UiData | null): void {
    if (challenge !== null || data === null) return;
    reorderTip = reorderTipOn(game, reorderTip);
    const available: TutorialTopicId[] = [];
    if (data.padBuild !== null) available.push('buildPad');
    if (data.procurement !== null) available.push('procurement');
    if (data.dispatcher !== null) available.push('dispatchPlan');
    if (data.operatingWeek !== null) available.push('operatingWeek');
    if (data.businessPanel !== null) available.push('business');
    if (data.districtActivities !== null) available.push('activities');
    // 山城：谷地开通之后有车库和夜市限飞，站点小卡里有货运无人机的购买项之后有货运无人机
    if (data.ground !== null) available.push('valleyGround', 'nightMarket');
    if (data.transfer !== null) available.push('transferStation');
    if (data.tagsShown && data.stations.some((station) => station.buy.some((line) => line.key === 'cargo'))) available.push('cargoDrone');
    switch (focusedTopic) {
      case 'valleyGround': if (!buildMode.peek() || buildKind.peek() !== 'buildGroundStation') focusedTopic = null; break;
      case 'transferStation': if (!buildMode.peek() || buildKind.peek() !== 'buildTransferStation') focusedTopic = null; break;
      case 'cargoDrone': if (selected.peek() === null) focusedTopic = null; break;
      case 'buildPad': if (!buildMode.peek() || buildKind.peek() !== 'buildLandingPad') focusedTopic = null; break;
      case 'procurement': if (!procurementOpen.peek()) focusedTopic = null; break;
      case 'dispatchPlan': if (!dispatcherOpen.peek()) focusedTopic = null; break;
      case 'operatingWeek': if (!operatingWeekOpen.peek()) focusedTopic = null; break;
      case 'business': if (!businessOpen.peek()) focusedTopic = null; break;
      case 'activities': if (activityDistrict.peek() === null) focusedTopic = null; break;
    }
    tutorialView.value = createTutorialView(game, guideProgress, focusedTopic, available, reorderTip);
  }

  function focusTutorial(topic: TutorialTopicId | null): void {
    if (challenge !== null || focusedTopic === topic) return;
    focusedTopic = topic;
    refreshTutorial(uiData.peek());
  }

  function finishTutorial(id: TutorialTopicId): void {
    if (challenge !== null || !tutorialView.peek()?.topics.some((topic) => topic.id === id && topic.status === 'ready')) return;
    guideProgress = completeTutorialTopic(guideProgress, id);
    writePreference(guideKey, guideProgress);
    if (TUTORIAL_BASICS.some((topic) => topic === id) && !sharedBasics.includes(id)) {
      sharedBasics = [...sharedBasics, id];
      writePreference(basicsKey, sharedBasics);
    }
    if (focusedTopic === id) focusedTopic = null;
    refreshTutorial(uiData.peek());
  }

  actions.toggleTutorial = () => {
    if (challenge !== null) return;
    guideProgress = { ...guideProgress, enabled: !guideProgress.enabled };
    writePreference(automaticKey, guideProgress.enabled);
    refreshTutorial(uiData.peek());
  };
  actions.skipTutorial = () => {
    const coach = tutorialView.peek()?.coach;
    if (coach != null) finishTutorial(coach.id);
  };

  let roofRequest: RoofForecastHandle | null = null;

  function clearRoofForecast(): void {
    const pending = roofRequest;
    roofRequest = null;
    pending?.cancel();
    roofForecast.value = null;
  }

  function cancelBuild(): void {
    buildMode.value = false;
    buildDistrict.value = null;
    padBundle.value = false;
    if (focusedTopic === 'buildPad') focusTutorial(null);
    clearRoofForecast();
    updateRoofLabels();
    updateGroundNodeTags();
    updateTransferSpotTags();
  }
  actions.cancelBuild = cancelBuild;
  actions.choosePadFleet = (count) => {
    if (city !== 'harbor' || !padBundle.peek() || !Number.isInteger(count) || count < 0 || count > 4) return;
    padFleetSize.value = count;
    updateRoofLabels();
  };

  actions.clickBuild = (kind = 'buildStation', district = null) => {
    if (buildMode.peek() && buildKind.peek() === kind && buildDistrict.peek() === district) {
      cancelBuild();
      return;
    }
    const d = uiData.peek();
    if (d === null) return;
    let withFleet = false;
    if (district !== null) {
      const office = kind === 'buildStation' && district === 1 && d.officeSetup?.kind === 'roof';
      const market = kind === 'buildStation' && district === DISTRICT_SOUTH_MARKET && d.southMarketSetup !== null;
      const east = kind === 'buildStation' && district === DISTRICT_EAST_STATION && d.eastStationSetup !== null;
      const site = d.note.campusFleet?.action;
      const campus = d.note.district === district && site?.kind === 'roof' && site.build === kind;
      withFleet = campus && site.bundle === true;
      if (d.note.district !== district || (!office && !market && !east && !campus)) return;
    }
    if (kind === 'buildGroundStation') {
      const ground = d.ground;
      if (ground === null || !ground.build.canEnter) {
        const code = ground?.build.tag.reason ?? 'districtClosed';
        showToast(failureText(code, failureContext(game, { type: 'buildGroundStation', node: ground?.build.nodes[0]?.node ?? 0 }, code)));
        return;
      }
    } else if (kind === 'buildTransferStation') {
      const transfer = d.transfer;
      if (transfer === null || !transfer.build.canEnter) {
        const code = transfer?.build.tag.reason ?? 'districtClosed';
        showToast(failureText(code, failureContext(game, { type: 'buildTransferStation', spot: transfer?.build.spots[0]?.spot ?? 0 }, code)));
        return;
      }
    } else if (kind === 'extendStation') {
      if (!d.stations.find((station) => station.id === selected.peek())?.extensionCandidates?.length) return;
    } else {
      const build = kind === 'buildLandingPad' ? d.padBuild : d.build;
      if (build === null || !build.canEnter) {
        const code = build?.tag.reason ?? (kind === 'buildLandingPad' ? 'landingPadLimit' : 'roofTaken');
        showToast(failureText(code, failureContext(game, { type: kind, roof: 0 }, code)));
        return;
      }
    }
    clearRoofForecast();
    actions.closeForecast();
    officeRoofPreview.value = false;
    buildKind.value = kind;
    buildDistrict.value = district;
    padFleetSize.value = 4;
    padBundle.value = withFleet;
    buildMode.value = true;
    serviceOpen.value = false;
    upgradesOpen.value = false;
    businessOpen.value = false;
    procurementOpen.value = false;
    dispatcherOpen.value = false;
    operatingWeekOpen.value = false;
    activityDistrict.value = null;
    if (kind === 'buildLandingPad' && !withFleet) focusTutorial('buildPad');
    if (kind === 'buildGroundStation') {
      selectedGround.value = null;
      focusTutorial('valleyGround');
    }
    if (kind === 'buildTransferStation') {
      selectedTransfer.value = null;
      focusTutorial('transferStation');
    }
    if (d.southMarketShown && kind === 'buildStation') actions.focusMapDistrict(district);
    updateRoofLabels();
    updateGroundNodeTags();
    updateTransferSpotTags();
  };

  const stationCommand = (type: 'buyBay' | 'buyDrone' | 'buyCargoDrone'): void => {
    // 老街首班只有一座站，没选中站点时价签写的就是这座站，点价签直接买。东站两班车没选中站点时价签写的是东站
    const single = stage?.id === FIRST_SHIFT_ID || stage?.id === 'east-trains';
    // 双渡口只建了一座站时，没选中站点也买这一座，参照的站由界面数据按这一关的规则算好。窄条的右栏没选站点时写着同一座
    const shown = single || stage?.id === TWIN_FERRIES_ID || windowView.peek().strip;
    const station = selected.peek() ?? (shown ? uiData.peek()?.fallbackStation ?? null : null);
    if (station === null) {
      showToast(hintText('noStationSelected'));
      return;
    }
    execute({ type, station });
  };
  actions.clickAddBay = () => stationCommand('buyBay');
  actions.clickAddDrone = () => stationCommand('buyDrone');
  actions.clickAddCargo = () => stationCommand('buyCargoDrone');
  actions.clickExpandFleet = (station) => {
    // 调度挑战里的小卡没有这一项
    if (challenge !== null) return;
    const message = expandFleetAt(game, station, execute);
    if (message !== null) showToast(message);
  };

  actions.clickUpgrades = () => {
    upgradesOpen.value = !upgradesOpen.peek();
    if (upgradesOpen.peek()) {
      serviceOpen.value = false;
      businessOpen.value = false;
      procurementOpen.value = false;
      dispatcherOpen.value = false;
      operatingWeekOpen.value = false;
      activityDistrict.value = null;
      cancelBuild();
    }
  };

  function openBusinessPanel(tab: number | null): void {
    businessTab.value = tab;
    businessOpen.value = true;
    serviceOpen.value = false;
    upgradesOpen.value = false;
    procurementOpen.value = false;
    dispatcherOpen.value = false;
    operatingWeekOpen.value = false;
    activityDistrict.value = null;
    cancelBuild();
    focusTutorial('business');
  }

  actions.clickBusiness = () => {
    if (businessOpen.peek()) businessOpen.value = false;
    else openBusinessPanel(uiData.peek()?.businessPanel?.initialTab ?? null);
  };

  actions.clickProcurement = () => {
    procurementOpen.value = !procurementOpen.peek();
    if (procurementOpen.peek()) {
      serviceOpen.value = false;
      upgradesOpen.value = false;
      businessOpen.value = false;
      dispatcherOpen.value = false;
      operatingWeekOpen.value = false;
      activityDistrict.value = null;
      cancelBuild();
      focusTutorial('procurement');
    }
  };

  actions.runProcurement = (command) => {
    if (!execute(command).ok) return;
    showToast(command.type === 'hireProcurement' ? STR.system.procurementHired : STR.system.procurementSaved);
    refreshUi();
  };

  actions.runBusiness = (command) => {
    if (execute(command).ok) refreshUi();
  };

  actions.clickService = () => {
    serviceOpen.value = !serviceOpen.peek();
    if (serviceOpen.peek()) {
      upgradesOpen.value = false;
      businessOpen.value = false;
      procurementOpen.value = false;
      dispatcherOpen.value = false;
      operatingWeekOpen.value = false;
      activityDistrict.value = null;
      cancelBuild();
    }
    refreshUi();
  };

  actions.clickDispatcher = () => {
    dispatcherOpen.value = !dispatcherOpen.peek();
    if (dispatcherOpen.peek()) {
      boardOpen.value = false;
      pickingDistrict.value = false;
      serviceOpen.value = false;
      upgradesOpen.value = false;
      businessOpen.value = false;
      procurementOpen.value = false;
      operatingWeekOpen.value = false;
      activityDistrict.value = null;
      cancelBuild();
      focusTutorial('dispatchPlan');
    }
  };

  actions.openDispatchSettings = (tab, peak) => {
    const data = uiData.peek();
    if (challenge !== null || data?.board == null || (tab === 'plan' && data.dispatcher === null)) return;
    if (menuOpen.peek()) actions.closeMenu();
    if (tab === 'plan') {
      if (!dispatcherOpen.peek()) actions.clickDispatcher();
    } else {
      if (peak && data.board.tabs) boardTab.value = peak;
      else if (!dispatcherOpen.peek()) boardTab.value = null;
      dispatcherOpen.value = false;
      boardOpen.value = true;
      pickingDistrict.value = false;
      serviceOpen.value = false;
      upgradesOpen.value = false;
      businessOpen.value = false;
      procurementOpen.value = false;
      operatingWeekOpen.value = false;
      activityDistrict.value = null;
      cancelBuild();
      finishTutorial('boardReady');
      refreshUi();
    }
  };

  actions.runDispatcher = (command) => {
    if (execute(command).ok) refreshUi();
  };

  actions.clickOperatingWeek = () => {
    if (challenge !== null || uiData.peek()?.operatingWeek == null) return;
    operatingWeekOpen.value = !operatingWeekOpen.peek();
    if (!operatingWeekOpen.peek()) return;
    endingOpen.value = false;
    serviceOpen.value = false;
    upgradesOpen.value = false;
    businessOpen.value = false;
    procurementOpen.value = false;
    dispatcherOpen.value = false;
    activityDistrict.value = null;
    cancelBuild();
    focusTutorial('operatingWeek');
  };

  actions.openWeekMealBusiness = () => {
    if (operatingWeekOpen.peek()) openBusinessPanel(GROUP_MEAL_LINE);
  };

  actions.runOperatingWeek = (command) => {
    if (operatingWeekOpen.peek() && execute(command).ok) refreshUi();
  };

  actions.openDistrictActivities = (district) => {
    if (challenge !== null || !uiData.peek()?.districtActivities?.tabs.some((tab) => tab.district === district)) return;
    const wasOpen = activityDistrict.peek() !== null;
    activityDistrict.value = district;
    if (wasOpen) return;
    serviceOpen.value = false;
    upgradesOpen.value = false;
    businessOpen.value = false;
    procurementOpen.value = false;
    dispatcherOpen.value = false;
    operatingWeekOpen.value = false;
    cancelBuild();
    focusTutorial('activities');
  };

  actions.closeDistrictActivities = () => {
    activityDistrict.value = null;
  };

  actions.bookDistrictActivity = (command) => {
    if (activityDistrict.peek() === command.district && execute(command).ok) refreshUi();
  };

  actions.bookSouthFair = (command) => {
    if (activityDistrict.peek() === DISTRICT_SOUTH_MARKET && execute(command).ok) refreshUi();
  };

  actions.runNeighborhood = (command) => {
    if (execute(command).ok) refreshUi();
  };

  /** 点开的人物和它打开的那张纸条。纸条收起，或者换成别的纸条，人物就不再算被点开。 */
  let staffOpened: { readonly id: StaffId; readonly paper: StaffPaper } | null = null;

  /** 点人物：打开他当前事情对应的纸条，并让他的名牌和状态在总览里也显示。 */
  function openStaff(id: StaffId): void {
    const paper = staffPaper(id, game);
    if (paper === null || challenge !== null) return;
    switch (paper.kind) {
      case 'upgrades':
        if (!upgradesOpen.peek()) actions.clickUpgrades();
        break;
      case 'procurement':
        if (!procurementOpen.peek()) actions.clickProcurement();
        break;
      case 'stats':
        if (!serviceOpen.peek()) actions.clickService();
        break;
      case 'activity':
        actions.openDistrictActivities(paper.district);
        break;
      case 'week':
        if (!operatingWeekOpen.peek()) actions.clickOperatingWeek();
        break;
      case 'business':
        if (uiData.peek()?.businessPanel != null) openBusinessPanel(paper.line);
        break;
      case 'garage':
        if (selectedGround.peek() !== paper.station) selectGround(paper.station);
        break;
      case 'station':
        if (selected.peek() !== paper.station) selectStation(paper.station);
        break;
    }
    staffOpened = { id, paper };
  }

  /** 界面上现在开着哪些纸条，人物点开之后用它判断纸条是不是还开着。 */
  function openPapers() {
    return {
      activityDistrict: activityDistrict.peek(),
      upgrades: upgradesOpen.peek(),
      procurement: procurementOpen.peek(),
      stats: serviceOpen.peek(),
      garage: selectedGround.peek(),
      operatingWeek: operatingWeekOpen.peek(),
      business: businessOpen.peek(),
      station: selected.peek(),
    };
  }

  actions.openMiniWindow = () => {
    if (openingMini || !miniWindowAvailable.peek()) return;
    if (mini !== null) {
      mini.window.focus();
      actions.closeMenu();
      return;
    }
    openingMini = true;
    void openMiniWindow(document.title, () => {
      mini = null;
      if (attached === null) return;
      attached.detach();
      // 桌面版在后台照常推进，不走「不可见」的记账（驱动按页面和外壳的状态自己切换）
      if (document.visibilityState === 'hidden' && !runsInBackground) session.hide(Date.now());
      attached = attach();
    }).then((view) => {
      mini = view;
      actions.closeMenu();
      if (attached === null) return;
      attached.detach();
      session.show(Date.now());
      attached = attach();
    }).catch(() => showToast(STR.cityLife.miniUnavailable)).finally(() => { openingMini = false; });
  };

  actions.claimService = (command) => {
    if (execute(command).ok) refreshUi();
  };

  actions.hireMechanic = () => {
    if (execute({ type: 'hireMechanic' }).ok) {
      showToast(STR.system.mechanicHired);
      refreshUi();
    }
  };

  actions.clickUpgrade = (item) => {
    const click = item.click;
    if (click.kind === 'none') return; // 起降口 3 级在这座站还没到 2 级时，这一行不能点
    if (click.kind === 'hint') {
      showToast(hintText(click.hint));
      return;
    }
    // 命令带着成功之后的提示时（切换就近降落的开关）才显示，买东西不另外提示
    const result = execute(click.command);
    if (result.ok && click.done !== undefined) showToast(click.done);
    if (result.ok && (click.command.type === 'upgradeFlightSpeed' || click.command.type === 'upgradeHandling' || click.command.type === 'upgradeBattery')) refreshUi();
  };

  actions.clickRefund = () => {
    const id = selected.peek();
    const card = id === null ? undefined : uiData.peek()?.stations.find((s) => s.id === id);
    if (card === undefined || card.refund === null) return;
    const command = card.refund.command;
    const quote = quoteCommand(game, command);
    const result = execute(command);
    if (!result.ok) return;
    showToast(fmt(STR.system.refunded, { refund: quote.price }));
    if (card.refund.what === 'station' || card.refund.what === 'pad') selected.value = null;
  };

  // ---- 数据员的推演 ----
  // 点「推演」时用应用层的 requestForecast 在后台线程里算，出了结果才执行 useForecast 命令扣一次次数（forecast-flow.ts）。
  // 命令经过 play，和别的命令一样记一次改变。不用 execute：扣次数失败的原因写在推演单上，不另外弹提示
  const useForecast: Command = { type: 'useForecast' };
  function refuseForecast(): string | null {
    const quote = quoteCommand(game, useForecast);
    if (quote.ok) return null;
    const reason = quote.reason ?? 'unknownCommand';
    return failureText(reason, failureContext(game, useForecast, reason));
  }

  function chargeForecast(): string | null {
    if (challenge !== null) return STR.challenge.actionUnavailable;
    const result = play.command(useForecast);
    if (!result.ok) return failureText(result.reason, failureContext(game, useForecast, result.reason));
    session.noteChange();
    markChanged();
    return null;
  }

  const forecast = createForecastFlow({
    state: () => game,
    request: requestForecast,
    refuse: refuseForecast,
    charge: chargeForecast,
    apply: (command) => execute(command).ok,
    show: (sheet) => {
      forecastSheet.value = sheet;
    },
    remember: () => { forecastReviewAvailable.value = true; },
    toast: showToast,
  });
  actions.clickForecast = (option, host) => {
    if (challenge !== null) return;
    if (roofRequest === null) forecast.click(option, host);
  };
  actions.applyForecast = (id) => {
    if (challenge !== null) return;
    if (forecast.apply(id)) pickingDistrict.value = false;
  };
  actions.closeForecast = () => forecast.close();
  actions.reopenForecast = () => {
    if (challenge !== null || !forecast.reopen()) return;
    serviceOpen.value = false;
  };

  actions.clickRoofForecast = () => {
    if (!buildMode.peek() || buildKind.peek() !== 'buildLandingPad' || roofRequest !== null || forecast.busy()) return;
    const refused = refuseForecast();
    if (refused !== null) {
      showToast(refused);
      return;
    }
    const roofs = activeBuildCandidates().flatMap((candidate) => candidate.reason === null || candidate.reason === 'notEnoughMoney' ? [candidate.roof] : []);
    if (roofs.length === 0) return;
    let request: RoofForecastHandle;
    try {
      request = requestRoofForecast({ state: game, roofs });
    } catch {
      showToast(reasonText('generic'));
      return;
    }
    roofRequest = request;
    roofForecast.value = 'running';
    void request.promise.then((result) => {
      if (roofRequest !== request) return;
      roofRequest = null;
      const problem = result.length === 0 ? reasonText('generic') : chargeForecast();
      roofForecast.value = problem === null ? result : null;
      if (problem !== null) showToast(problem);
      refreshUi();
    }, () => {
      if (roofRequest !== request) return;
      roofRequest = null;
      roofForecast.value = null;
      showToast(reasonText('generic'));
    });
  };

  // ---- 运行状态：暂停、速度、菜单 ----
  function syncRun(): void {
    const next = { paused: loop.paused(), speed: loop.speed() };
    const now = run.peek();
    if (now.paused !== next.paused || now.speed !== next.speed) run.value = next;
  }

  /** 只因为航线回放才停着。这时按暂停键或倍速，等于收起回放接着走。 */
  const onlyRoutes = (): boolean => holds.size === 1 && holds.has('routes');
  // 菜单和展开的小结开着的时候游戏是停着的，点「继续」才能接着走，所以暂停和速度不响应
  actions.togglePause = () => {
    if (onlyRoutes()) {
      actions.closeRoutes();
      return;
    }
    if (holds.size > 0 || (challenge !== null && challenge.phase() !== 'running')) return;
    boardPause = false;
    loop.togglePause();
    syncRun();
    finishTutorial('clock');
  };
  actions.setSpeed = (speed: Speed) => {
    if (onlyRoutes()) actions.closeRoutes();
    if (holds.size > 0 || (challenge !== null && challenge.phase() !== 'running')) return;
    boardPause = false;
    loop.setSpeed(speed);
    loop.setPaused(false);
    syncRun();
    finishTutorial('clock');
  };

  actions.openMenu = () => {
    hold('menu');
    menuOpen.value = true;
  };
  let menuSaveRequest = 0;
  // 说明是连着菜单一起打开的（便签的「查看说明」），关掉说明时菜单也一起关，游戏回到打开之前的运行或暂停
  let guideOpenedMenu = false;
  function closeMenu(stayPaused = false): void {
    if (changingCityOrSave || savePanel.peek()?.busy) return;
    menuSaveRequest++;
    guideOpenedMenu = false;
    mapPickerOpen.value = false;
    guideOpen.value = false;
    settingsOpen.value = false;
    creditsOpen.value = false;
    handbookOpen.value = false;
    saveFlow.close();
    menuOpen.value = false;
    release('menu', stayPaused);
  }
  actions.closeMenu = () => closeMenu();
  actions.openMapPicker = () => {
    if (challenge !== null || !menuOpen.peek() || mapPickerOpen.peek() || guideOpen.peek() || savePanel.peek() !== null) return;
    const request = ++menuSaveRequest;
    mapPickerOpen.value = true;
    finishTutorial('maps');
    const others = CITY_IDS.filter((target) => target !== city);
    const catalog = (target: typeof city) => readCareerCatalog(store, target, namespace).catch(() => null);
    void Promise.all([catalog(city), ...others.map(catalog)]).then(([here, ...there]) => {
      if (request !== menuSaveRequest || !mapPickerOpen.peek()) return;
      const label = (slot: CareerSlot, name?: string) => name || fmt(STR.savePanel.career.slot, { slot });
      const progress: Partial<Record<typeof city, CityProgress>> = { [city]: { day: dayNumber(game.step), clock: clockText(game.step),
        name: label(activeCareer, here?.slots.find((entry) => entry.slot === activeCareer)?.name) } };
      others.forEach((other, index) => {
        const catalogue = there[index];
        const archive = catalogue && mapCareer(catalogue);
        if (archive?.newer) progress[other] = { newer: true, name: label(archive.slot, archive.name) };
        else if (archive?.step != null) progress[other] = { day: dayNumber(archive.step), clock: clockText(archive.step), name: label(archive.slot, archive.name) };
      });
      cityTravel.value = { current: city, waterTownReached, mountainReached, harborReached, progress };
    });
  };
  actions.closeMapPicker = () => {
    menuSaveRequest++;
    mapPickerOpen.value = false;
    // 从标题画面打开的面板，关上之后回到标题画面，不留下菜单
    if (titleOpen.peek()) closeMenu();
  };
  actions.openGuide = () => {
    if (challenge !== null || mapPickerOpen.peek() || savePanel.peek() !== null) return;
    if (!menuOpen.peek()) {
      actions.openMenu();
      guideOpenedMenu = true;
    }
    menuSaveRequest++;
    guideOpen.value = true;
  };
  actions.closeGuide = () => {
    if (guideOpenedMenu) closeMenu();
    else guideOpen.value = false;
  };
  async function prepareSaveChange(saveCurrent: boolean): Promise<boolean> {
    if (career?.save == null) {
      showToast(saveBlockedText);
      return false;
    }
    attached?.detach();
    attached = null;
    if (saveCurrent) session.close(Date.now());
    await session.flush();
    if (!saveCurrent || lastSaveOk !== false) return true;
    attached = attach();
    // 这是玩家点的切换：自动存档的失败提示只说一次，可能早就消失了，这里总要说明为什么没有切过去
    showToast(STR.system.saveFailed);
    return false;
  }
  const canVisitWaterTown = () => city === 'waterTown' || city === 'mountain' || waterTownReached || (city === 'original' && game.campaign?.ending != null);
  const canVisitHarbor = () => isHarborOpen(city, harborReached, game.campaign?.ending != null);
  const canVisitMountain = () => city === 'mountain' || isMountainOpen(city, mountainReached, game.campaign?.ending != null);
  const saveFlow = createSavePanelFlow({
    city, career: activeCareer, game, store, namespace,
    now: Date.now,
    waterTownUnlocked: canVisitWaterTown,
    mountainUnlocked: canVisitMountain,
    harborUnlocked: canVisitHarbor,
    freshState: (target) => newCampaign(randomSeed(Math.random), target),
    // 存档是更新的版本写的时，这一局本来就不存档，不是保存失败：写「尚未保存」，不写「保存失败，可以重试」
    currentAuto: () => ({ auto: lastAutoSave, status: lastSaveOk === false && !newerSave ? 'failed' : lastAutoSave === null ? 'none' : 'saved' }),
    saveNow: () => session.saveNow(Date.now()),
    async prepareReplacement(saveCurrent) {
      if (changingCityOrSave) return false;
      changingCityOrSave = true;
      if (await prepareSaveChange(saveCurrent)) return true;
      changingCityOrSave = false;
      return false;
    },
    resumeAfterFailure() {
      attached = attach();
      changingCityOrSave = false;
    },
    enterCity(target, slot) {
      const url = careerUrl(window.location.href, target, slot);
      url.searchParams.set('fromCheckpoint', '1');
      replacePage(leaveEnv(), url);
    },
    continueCity: (target, slot) => actions.switchCity(target, slot),
    copyCode: copyText,
  });
  function openCareerPanel(mode: SavePanelView['mode']): void {
    if (challenge === null && menuOpen.peek() && !guideOpen.peek() && !mapPickerOpen.peek() && !changingCityOrSave) saveFlow.open(mode);
  }
  actions.openSavePanel = () => openCareerPanel('saves');
  actions.manageCity = target => {
    if (!mapPickerOpen.peek() || changingCityOrSave || !cityTravel.peek().progress?.[target]?.newer) return;
    menuSaveRequest++;
    mapPickerOpen.value = false;
    saveFlow.open('saves', target);
  };
  actions.openNewGame = () => openCareerPanel('new');
  actions.closeSavePanel = () => {
    saveFlow.close();
    // 标题画面和结束页上打开的面板，关上之后回到原来的画面，不留下菜单
    if ((titleOpen.peek() || demoEndShown()) && savePanel.peek() === null) closeMenu();
  };
  actions.runSavePanel = (command) => {
    if (changingCityOrSave) return;
    if ((command.type === 'write' || command.type === 'saveNow') && career?.save == null) {
      showToast(saveBlockedText);
      return;
    }
    saveFlow.command(command);
  };
  actions.openLunch = () => actions.openChallenge(LUNCH_PRACTICE);
  actions.openChallenge = (id, orders = 0) => {
    // 六关要先完成原城再按顺序解锁，老街首班只看它自己开放了没有，双渡口只看「渡口下午场」有没有成绩，广场地面配送只看「广场接驳」有没有成绩，
    // 谷地夜市只看山城能不能经营
    const reachable = id === FIRST_SHIFT_ID || id === TWIN_FERRIES_ID || id === PLAZA_GROUND_ID || id === VALLEY_NIGHT_ID || challengeAvailable.peek();
    // 挑战码带来的订单编号也一样，关卡没开放时不能进
    if (changingCityOrSave || !isOrderNumber(orders)) return;
    if (id === LUNCH_PRACTICE) {
      if (challenge || orders !== 0 || !canPracticeLunch(game)) return;
    } else if (!reachable || !shiftUnlocked(records, firstShiftOpen.peek(), id, canVisitMountain())) return;
    changingCityOrSave = true;
    void (async () => {
      if (await prepareSaveChange(true)) {
        assignPage(leaveEnv(), challengeUrl(window.location.href, id, city, activeCareer, orders));
      } else {
        changingCityOrSave = false;
      }
    })();
  };
  actions.startChallenge = () => {
    if (challenge?.phase() !== 'setup' || holds.size > 0) return;
    cancelBuild();
    if (stage?.id !== 'plaza-relay') actions.focusChallengeDistrict(null);
    // 老街首班开班后不能再换策略，调度台随开班收起
    if (stage?.id === FIRST_SHIFT_ID) {
      boardOpen.value = false;
      pickingDistrict.value = false;
    }
    challenge.start();
    // 开班时关卡自己添的无人机、车和改装不是玩家刚买的，下一次观察只记下新的数目
    audio.reset();
    prevX = game.drones.map((d) => d.x);
    prevY = game.drones.map((d) => d.y);
    prevVehicles = vehiclePositions(game);
    mapView.recordStep(game);
    refreshRanks();
    upgradesOpen.value = false;
    dispatcherOpen.value = false;
    loop.setPaused(false);
    refreshUi();
  };
  actions.planChallenge = (peak) => {
    if (challenge?.phase() === 'complete' || (stage?.id !== 'double-peak' && stage?.id !== 'plaza-relay' && stage?.id !== FIRST_SHIFT_ID)) return;
    if (stage.id === 'double-peak') actions.clickBoardTab(peak);
    boardOpen.value = true;
    refreshUi();
  };
  actions.focusAirspace = () => {
    const airspace = challengePanel.peek()?.airspace;
    if (airspace == null || !mapView.drawn) return;
    // 限飞区在哪个片区就看哪个片区：广场接驳在写字楼区，谷地夜市在谷地广场
    const { x0, y0, x1, y1 } = airspace.area;
    const office = game.world.districts.findIndex((district) => (x0 + x1) / 2 >= district.x0 && (x0 + x1) / 2 <= district.x1 && (y0 + y1) / 2 >= district.y0 && (y0 + y1) / 2 <= district.y1);
    const focused = mapView.focusedDistrict() === office;
    if (office < 0 || (!focused && airspace.phase === 'cleared')) return;
    mapView.focusDistrict(focused ? null : office);
    mapFocus.value = mapView.focusedDistrict();
  };
  actions.focusChallengeDistrict = (district) => {
    if (challenge?.phase() !== 'setup' || stage?.id === 'plaza-relay' || !mapView.drawn) return;
    mapView.focusDistrict(district);
    mapFocus.value = mapView.focusedDistrict();
  };
  actions.prioritizeChallengeMeal = (batchNumber) => {
    if (lunch) {
      lunch.select(batchNumber);
      refreshUi();
      return;
    }
    if (challenge === null || !challenge.prioritizeMealBatch(batchNumber)) {
      showToast(STR.challenge.mealPriorityUnavailable);
      return;
    }
    refreshRanks();
    refreshUi();
  };
  // 东站两班车开班前的选择交给核心，核心只在开班前接受。选择不改变游戏里的东西，开班时才按它安排留机和借机
  actions.setEastTrainsPlan = (change) => {
    const controls = challenge !== null && 'eastTrains' in challenge ? challenge.eastTrains : null;
    if (controls === null || changingCityOrSave || !controls.setPlan(change)) return;
    refreshUi();
  };
  // 广场地面配送开班前的选择交给关卡，关卡只在开班前接受。选择不改变游戏里的东西，开班时才按它设派单方式、买补的那一架
  actions.setPlazaGroundPlan = (change) => {
    const controls = challenge !== null && 'plazaGround' in challenge ? challenge.plazaGround : null;
    if (controls === null || changingCityOrSave || !controls.setPlan(change)) return;
    refreshUi();
  };
  // 谷地夜市开班前的选择交给关卡，关卡只在开班前接受，合计花费超过准备预算时也不接受。选择不改变游戏里的东西，开班时才建车库、买车、建充电站、买货运无人机
  actions.setValleyNightPlan = (change) => {
    const controls = challenge !== null && 'valleyNight' in challenge ? challenge.valleyNight : null;
    if (controls === null || changingCityOrSave || !controls.setPlan(change)) return;
    refreshUi();
  };
  function leaveChallenge(action: 'retry' | 'next' | 'return'): void {
    if (challenge === null || changingCityOrSave) return;
    if (action === 'next' && (nextStage === undefined || !challenge.view().passed)) return;
    changingCityOrSave = true;
    loop.setPaused(true);
    void (async () => {
      const saved = await pendingScore;
      const previous = action === 'retry' ? lunch?.score() : null;
      if (previous) history.replaceState({ lunch: previous }, '');
      if (action === 'retry') reloadPage(leaveEnv());
      else if (action === 'next' && nextStage !== undefined) {
        if (saved === true || await recordChallenge()) {
          replacePage(leaveEnv(), challengeUrl(window.location.href, nextStage.id));
        } else {
          changingCityOrSave = false;
        }
      } else replacePage(leaveEnv(), challengeUrl(window.location.href, null));
    })();
  }
  actions.retryChallenge = () => leaveChallenge('retry');
  actions.nextChallenge = () => leaveChallenge('next');
  actions.returnFromChallenge = () => leaveChallenge('return');
  /** 开班前换订单：新的订单编号先写进网址，再按同题重试的办法重新载入页面。开班前没有进度要保存。 */
  function reloadWithOrders(orders: number | null): void {
    if (challenge?.phase() !== 'setup' || changingCityOrSave || stage === undefined || orders === null) return;
    history.replaceState(history.state, '', challengeUrl(window.location.href, stage.id, undefined, undefined, orders));
    leaveChallenge('retry');
  }
  // 只有通关过的关卡能更换订单组
  actions.selectShiftPractice = key => {
    if (!challenge || !('setPractice' in challenge) || changingCityOrSave || !challenge.setPractice(key)) return;
    history.replaceState({ ...history.state, shiftPractice: key }, '');
    refreshUi();
  };
  actions.switchChallengeOrders = () => {
    if (stage === undefined || challengeRecords.peek()[stage.id] === undefined) return;
    reloadWithOrders(nextOrderNumber(stage.id, orderNumber));
  };
  actions.restoreChallengeOrders = () => reloadWithOrders(orderNumber === 0 ? null : 0);
  /** 复制不了时选中挑战码，让玩家自己复制。 */
  function selectChallengeCode(): void {
    const node = hud.querySelector('[data-part="challenge-code"]');
    const selection = window.getSelection();
    if (node !== null && selection !== null) selection.selectAllChildren(node);
  }
  actions.copyChallengeCode = () => {
    if (orderCode === '') return;
    void copyText(orderCode).then((done) => {
      if (done) {
        showToast(STR.challenge.code.copied);
      } else {
        selectChallengeCode();
        showToast(STR.challenge.code.selected);
      }
    });
  };
  actions.switchCity = (target, slot) => {
    if (challenge !== null || changingCityOrSave || (target === city && (slot === undefined || slot === activeCareer))) return;
    if (target === 'waterTown' && !canVisitWaterTown()) return;
    if (target === 'mountain' && !canVisitMountain()) return;
    if (target === 'harbor' && !canVisitHarbor()) return;
    changingCityOrSave = true;
    void (async () => {
      if (!await prepareSaveChange(true)) {
        changingCityOrSave = false;
        return;
      }
      try {
        if (slot !== undefined) {
          if (await readCareerProgress(store, target, slot, namespace) === null) throw new Error('career is unavailable');
          await rememberCareer(store, target, slot, namespace);
        }
      } catch {
        showToast(STR.savePanel.readFailed);
        attached = attach();
        changingCityOrSave = false;
        return;
      }
      // 没指定档位时用那座城最近玩的一档，网址带上它的 career，新页面读的就是这一档
      const entry = slot ?? await lastCareerSlot(store, target, namespace).catch(() => undefined);
      assignPage(leaveEnv(), entry === undefined ? cityUrl(window.location.href, target) : careerUrl(window.location.href, target, entry));
    })();
  };
  actions.quit = () => {
    if (challenge !== null || changingCityOrSave) return;
    void (async () => {
      session.close(Date.now());
      await session.flush();
      // 保存失败时 onSaved 已经提示过，这里不再说「已存档」。这一局本来就不能存档时没有保存可做，onSaved 不会来，这里说明原因。退出之后游戏停着
      closeMenu(true);
      if (lastSaveOk !== false) showToast(STR.system.saved);
      else if (career?.save == null) showToast(saveBlockedText);
    })();
  };

  // ---- 标题画面和设置页 ----
  // 标题画面是暂停的一个来源，开着时游戏停着。小票上写这时的经营档。没有经营档时只写一行，第一个按钮是「开始经营」
  function openTitle(hasCareer: boolean, name: string): void {
    actions.closeRoutes();
    titleView.value = {
      hasCareer,
      lines: titleReceipt(hasCareer ? { city, name, step: game.step, money: game.campaign?.money ?? 0 } : null),
    };
    hold('title');
    titleOpen.value = true;
  }
  const titlePanelFree = (): boolean => titleOpen.peek() && !menuOpen.peek() && !settingsOpen.peek() && !creditsOpen.peek() && !changingCityOrSave;
  // 第一个按钮：继续经营或开始经营。标题画面收起，时钟开始走，打开页面时攒着的提示这时才显示
  actions.titleEnter = () => {
    if (!titlePanelFree()) return;
    titleOpen.value = false;
    release('title');
    if (pendingNotes !== '') {
      showToast(pendingNotes);
      pendingNotes = '';
    }
  };
  // 新开一局和地图与挑战用现有的面板：菜单开着，面板盖在标题画面上，关上之后回到标题画面。面板没能打开时把菜单关上，标题画面不留下半开的菜单
  actions.titleNewGame = () => {
    if (!titlePanelFree()) return;
    actions.openMenu();
    actions.openNewGame();
    if (savePanel.peek() === null) closeMenu();
  };
  actions.titleMaps = () => {
    if (!titlePanelFree()) return;
    actions.openMenu();
    actions.openMapPicker();
    if (!mapPickerOpen.peek()) closeMenu();
  };
  // 桌面版的「退出」：先收尾存档，存好了才请外壳关闭程序。存档没写成时留在标题画面，提示保存失败，玩家可以先导出存档再退出
  actions.titleQuit = () => {
    if (!titlePanelFree()) return;
    void quitDesktop(desktop, async () => {
      session.close(Date.now());
      await session.flush();
      return lastSaveOk !== false;
    }).then((outcome) => {
      if (outcome === 'unsaved') showToast(STR.system.saveFailed);
    }).catch(() => undefined);
  };
  // 制作人员页：标题画面和结局纸条都从这里打开。借用菜单的暂停和互斥，菜单开着，制作人员页代替菜单，关上时一起收起
  actions.openCredits = () => {
    if (challenge !== null || changingCityOrSave || creditsOpen.peek()) return;
    if (titleOpen.peek() ? !titlePanelFree() : menuOpen.peek()) return;
    actions.openMenu();
    creditsOpen.value = true;
  };
  actions.closeCredits = () => {
    if (!creditsOpen.peek()) return;
    creditsOpen.value = false;
    closeMenu();
  };
  // 菜单里的「返回标题画面」：先保存，再显示标题画面。保存没成功时 onSaved 已经提示过，仍然回到标题画面
  let returningToTitle = false;
  actions.backToTitle = () => {
    if (challenge !== null || changingCityOrSave || titleOpen.peek() || returningToTitle) return;
    returningToTitle = true;
    void (async () => {
      try {
        await session.saveNow(Date.now());
        const catalog = await readCareerCatalog(store, city, namespace).catch(() => null);
        openTitle(true, careerLabel(catalog?.slots.find((entry) => entry.slot === activeCareer)?.name ?? '', activeCareer));
        closeMenu();
      } finally {
        returningToTitle = false;
      }
    })();
  };
  // ---- 试玩版的结束页 ----
  /** 结束页显示着：这一局已经停在最后一次日结，日结小票收起了，也不在标题画面上。 */
  function demoEndShown(): boolean {
    return demoEnd.peek() !== null && !dayEndOpen.peek() && !titleOpen.peek();
  }
  const demoPanelFree = (): boolean => demoEndShown() && !menuOpen.peek() && !settingsOpen.peek() && !creditsOpen.peek() && !changingCityOrSave;
  // 新开一局和导出存档码，做法同标题画面的新开一局：菜单开着，面板盖在结束页上，关上之后回到结束页
  actions.demoNewGame = () => {
    if (!demoPanelFree()) return;
    actions.openMenu();
    actions.openNewGame();
    if (savePanel.peek() === null) closeMenu();
  };
  actions.demoExport = () => {
    if (!demoPanelFree()) return;
    actions.openMenu();
    saveFlow.openExport();
    if (savePanel.peek() === null) closeMenu();
  };
  actions.openSettings = () => {
    settingsOpen.value = true;
  };
  actions.closeSettings = () => {
    settingsOpen.value = false;
  };
  // 换界面语言：和换城一样先停下来存盘，记下选的语言，再重新载入。词表在页面载入时定下，重新载入后整个界面才换过来。
  // 从标题画面的设置页换的，重新载入后仍然先显示标题画面
  actions.setLanguage = (language) => {
    if (challenge !== null || changingCityOrSave || language === LANGUAGE) return;
    changingCityOrSave = true;
    void (async () => {
      if (!await prepareSaveChange(true)) {
        changingCityOrSave = false;
        return;
      }
      if (!storeLanguage(language)) {
        showToast(STR.system.saveFailed);
        attached = attach();
        changingCityOrSave = false;
        return;
      }
      reloadPage(leaveEnv(), titleOpen.peek());
    })();
  };
  // 桌面版贴在屏幕底边的窄条，和换回窗口：和换城一样先停下来存盘，再请外壳换一个窗口。游戏是停着还是走着按玩家自己的来，菜单这类来源的暂停不带过去。
  // 停在标题画面时没有可带的，新窗口照常先显示标题画面
  dockAvailable.value = challenge === null && desktop?.setDocked !== undefined;
  actions.setDocked = (next) => {
    if (!dockAvailable.peek() || changingCityOrSave || next === docked.peek()) return;
    changingCityOrSave = true;
    const carried = titleOpen.peek() ? null : { paused: holds.size > 0 ? pausedBeforeHolds : loop.paused(), speed: loop.speed() };
    void (async () => {
      if (!await prepareSaveChange(true)) {
        changingCityOrSave = false;
        return;
      }
      try {
        await desktop?.setDocked?.(next, carried);
      } catch {
        showToast(STR.strip.failed);
        attached = attach();
        changingCityOrSave = false;
      }
    })();
  };
  // 成就：菜单里的一页，菜单开着，成就代替菜单，关上之后回到菜单。游戏停着是菜单的暂停
  actions.openHandbook = () => {
    if (challenge !== null || changingCityOrSave || !menuOpen.peek() || handbookOpen.peek() || uiData.peek()?.handbookShown !== true) return;
    handbookOpen.value = true;
    refreshUi();
  };
  actions.closeHandbook = () => {
    if (!handbookOpen.peek()) return;
    handbookOpen.value = false;
    refreshUi();
  };

  // ---- 调度台、片区纸条、开通片区、便签 ----
  /** 现在命令该带哪一套：分成两套之后是页签选的那一套，没分成两套时为 null。 */
  const shownPeak = () => uiData.peek()?.board?.shownPeak ?? null;

  actions.clickBoard = () => {
    boardOpen.value = !boardOpen.peek();
    if (!boardOpen.peek()) pickingDistrict.value = false;
  };

  actions.clickCard = (card) => {
    if (card.locked) {
      showToast(failureText('ruleLocked'));
      return;
    }
    if (card.pick) {
      pickingDistrict.value = !pickingDistrict.peek();
      return;
    }
    if (card.rule === null) return;
    pickingDistrict.value = false;
    execute(ruleCommand(card.column, card.rule, shownPeak()));
  };

  actions.clickPickDistrict = (rule, peak) => {
    if (!boardOpen.peek() || !pickingDistrict.peek()) return;
    const current = computeBoard(game, boardTab.peek());
    if (current === null || current.shownPeak !== peak) return;
    const choice = current.picker.find((candidate) => candidate.rule === rule);
    if (choice === undefined) return;
    pickingDistrict.value = false;
    if (!choice.selected) execute(ruleCommand('select', rule, peak));
  };

  actions.clickBoardTab = (peak) => {
    boardTab.value = peak;
    pickingDistrict.value = false;
  };

  actions.clickNoteName = () => {
    noteDistrict.value = nextNoteDistrict(game, noteDistrictFor(game, noteDistrict.peek()));
  };
  actions.pickNoteDistrict = (district) => {
    noteDistrict.value = district;
  };

  /** 选中一座车库，小卡摆在它的小标记旁边。车库、充电站和普通站点一次只选中一个。 */
  function selectGround(id: number | null): void {
    selectedGround.value = id;
    if (id !== null) {
      selected.value = null;
      selectedTransfer.value = null;
    }
    updateAnchor();
    updateGroundAnchor();
    updateTransferAnchor();
  }
  actions.closeGround = () => selectGround(null);

  /** 选中一座充电站，小卡摆在它的平台旁边。 */
  function selectTransfer(id: number | null): void {
    selectedTransfer.value = id;
    if (id !== null) {
      selected.value = null;
      selectedGround.value = null;
    }
    updateAnchor();
    updateGroundAnchor();
    updateTransferAnchor();
  }
  actions.closeTransfer = () => selectTransfer(null);

  actions.clickTransferSpot = (spot) => {
    const result = execute({ type: 'buildTransferStation', spot });
    if (!result.ok) return;
    cancelBuild();
    selectTransfer(result.id);
    refreshUi();
  };
  actions.clickTransferRefund = (station) => {
    const refund = uiData.peek()?.transfer?.stations.find((card) => card.id === station)?.refund;
    if (refund === undefined || refund === null) return;
    // 现在退不了的，命令会返回原因，execute 弹出提示
    if (!execute(refund.command).ok) return;
    showToast(fmt(STR.system.refunded, { refund: refund.amount }));
    selectTransfer(null);
    refreshUi();
  };

  actions.clickGroundNode = (node) => {
    const result = execute({ type: 'buildGroundStation', node });
    if (!result.ok) return;
    cancelBuild();
    selectGround(result.id);
    refreshUi();
  };
  actions.clickGroundVehicle = (station) => {
    if (execute({ type: 'buyVehicle', station }).ok) refreshUi();
  };
  actions.clickGroundRefund = (station, what) => {
    const refund = uiData.peek()?.ground?.stations.find((card) => card.id === station)?.refunds.find((item) => item.what === what);
    if (refund === undefined) return;
    if (!execute(refund.command).ok) return;
    showToast(fmt(STR.system.refunded, { refund: refund.amount }));
    if (what === 'station') selectGround(null);
    refreshUi();
  };
  actions.setGroundMode = (mode) => {
    if (execute({ type: 'setGroundDispatchMode', mode }).ok) refreshUi();
  };

  function selectStation(id: number | null): void {
    selected.value = id;
    if (id !== null) {
      selectedGround.value = null;
      selectedTransfer.value = null;
    }
    updateAnchor();
    updateGroundAnchor();
    updateTransferAnchor();
    if (id !== null) {
      if (city === 'mountain') focusTutorial('cargoDrone');
      finishTutorial('canAddBay');
      const busy = game.campaign?.tips.find((tip) => tip.id === 'gateBusy');
      if (busy?.station === id) finishTutorial('gateBusy');
    }
  }
  actions.closeStation = () => {
    if (buildMode.peek() && buildKind.peek() === 'extendStation') cancelBuild();
    selectStation(null);
  };

  actions.clickCampusPurchase = (station, type) => {
    const target = uiData.peek()?.note.campusFleet?.action;
    if (target?.kind !== 'station' || target.station !== station || target.next?.type !== type) return;
    if (execute({ type, station }).ok) refreshUi();
  };

  actions.clickCampusStation = () => {
    const target = uiData.peek()?.note.campusFleet?.action;
    if (target?.kind !== 'station') return;
    if (buildMode.peek()) cancelBuild();
    selectStation(target.station);
  };

  actions.clickOfficeStation = () => {
    if (stage?.id === 'plaza-relay' && challenge?.phase() === 'setup') {
      const roofs = mapForCity(game.config.city).roofs;
      const station = game.campaign?.stations.findIndex((site) => roofs[site.roof]?.district === 1) ?? -1;
      if (station >= 0) selectStation(station);
      return;
    }
    const setup = uiData.peek()?.officeSetup;
    if (setup?.kind !== 'fleet') return;
    if (buildMode.peek()) cancelBuild();
    selectStation(setup.station);
  };

  actions.clickOfficeDrone = () => {
    const setup = uiData.peek()?.officeSetup;
    if (setup?.kind === 'fleet' && execute({ type: 'buyDrone', station: setup.station }).ok) refreshUi();
  };

  actions.clickOpenDistrict = (district, bundle = false) => {
    const result = execute({ type: 'openDistrict', district });
    if (result.ok) {
      if (city === 'original' || city === 'harbor') noteDistrict.value = district;
      refreshUi();
      showToast(fmt(STR.system.districtOpened, { district: districtName(district as DistrictIndex, city) }));
      if (bundle) enterPadBundle(district);
    }
  };

  /** 「开通并配齐」开通之后，直接进入这个片区的起降点选址。选中屋顶时连无人机一起买，取消选址时片区保持已开通。 */
  function enterPadBundle(district: number): void {
    actions.clickBuild('buildLandingPad', district);
    if (!buildMode.peek() || buildKind.peek() !== 'buildLandingPad' || buildDistrict.peek() !== district) return;
    padFleetSize.value = 4;
    padBundle.value = true;
    updateRoofLabels();
  }

  /** 这块候选屋顶现在能不能选：「开通并配齐」的选址里，余额要够起降点加上所选架数。 */
  function roofSelectable(roof: { readonly price: number; readonly ok: boolean }): boolean {
    if (!padBundle.peek() || buildKind.peek() !== 'buildLandingPad') return roof.ok;
    return roof.ok && padBundleAffordable(roof.price, game.campaign?.money ?? 0, padFleetSize.peek());
  }

  /** 在选中的屋顶上建起降点并按选定架数配机。余额不够时不买，提示还差多少。 */
  function buyPadBundle(roof: number): void {
    const price = quoteCommand(game, { type: 'buildLandingPad', roof }).price;
    const money = game.campaign?.money ?? 0;
    const count = padFleetSize.peek();
    if (!padBundleAffordable(price, money, count)) {
      showToast(failureText('notEnoughMoney', { shortfall: Math.max(1, padBundlePrice(price, count) - wholeMoney(money)) }));
      return;
    }
    const bought = buildPadWithFleet(execute, roof, count);
    // 起降点没建成时，execute 已经提示了原因。建成了但没配满，也留在选址之外，让玩家看到已经买下的
    if (bought.station === null) return;
    cancelBuild();
    selected.value = bought.station;
    refreshUi();
  }

  actions.focusMapDistrict = (district) => {
    if (challenge !== null || uiData.peek()?.canFocusDistricts !== true) return;
    mapView.focusDistrict(district);
    mapFocus.value = mapView.focusedDistrict();
  };

  function officeRoofs(data: UiData | null) {
    return data?.openTags.find((tag) => tag.office !== undefined)?.office?.roofs ?? [];
  }

  actions.toggleOfficeRoofPreview = () => {
    if (challenge !== null || officeRoofs(uiData.peek()).length === 0) return;
    cancelBuild();
    officeRoofPreview.value = true;
    finishTutorial('openOffice');
    updateRoofLabels();
  };
  actions.closeOfficeRoofPreview = () => {
    officeRoofPreview.value = false;
    updateRoofLabels();
  };

  actions.clickTip = () => {
    const view = tutorialView.peek();
    const notice = view?.notice;
    if (notice != null) {
      if (execute({ type: 'readTip', tip: notice.id, ...(notice.step === undefined ? {} : { step: notice.step }) }).ok) refreshUi();
    } else if (view?.coach != null) finishTutorial(view.coach.id);
  };

  // ---- 高峰小结和日结小票 ----
  actions.clickSummary = () => {
    if (summaryPhase.peek() === 'open') return;
    clearPeekTimer();
    summaryPhase.value = 'open';
    hold('summary');
  };
  actions.clickSummaryContinue = () => {
    if (summaryPhase.peek() !== 'open') return;
    summaryPhase.value = 'closed';
    release('summary');
  };
  // 「调度设置」：小票收起，设置展开。游戏先停着，关上设置再接着走
  actions.clickSummaryBoard = () => {
    if (summaryPhase.peek() !== 'open') return;
    summaryPhase.value = 'closed';
    actions.openDispatchSettings('manual');
    boardPause = boardOpen.peek() && (boardPause || !pausedBeforeHolds);
    release('summary', boardOpen.peek());
  };
  // ---- 航线回放 ----
  // 从高峰小结和配送数据里打开：取出这场高峰的航线交给地图画，地图上方出一条回放条。回放开着时游戏停着，收起才接着走，不改变任何经营结果。
  // 航线在全城的画面里才看得全，所以打开时镜头回到全城，收起时回到原来看着的片区。系统设置了减少动态效果时一打开就画完。
  actions.openRoutes = (index) => {
    const record = game.campaign?.peaks[index];
    if (challenge !== null || record === undefined || !mapView.drawn) return;
    const data = routeReplay(game, record);
    if (data === null) return;
    // 先停住再收小结，中间不会漏走几步
    hold('routes');
    if (summaryPhase.peek() === 'open') actions.clickSummaryContinue();
    serviceOpen.value = false;
    const focusBefore = replay === null ? mapView.focusedDistrict() : replay.focusBefore;
    mapView.focusDistrict(null);
    mapFocus.value = mapView.focusedDistrict();
    const span = replaySpan(data);
    const reduced = prefersReducedMotion();
    replay = { overlay: replayOverlay(data, span), span, startMs: null, reduced, focusBefore };
    routeStrip.value = routeReplayView(data);
    routeClock.value = replayMoment(span, 0, reduced).clock;
  };
  actions.replayRoutes = () => {
    if (replay === null) return;
    replay.startMs = null;
    replay.reduced = prefersReducedMotion();
  };
  actions.closeRoutes = () => {
    if (replay === null) return;
    const before = replay.focusBefore;
    replay = null;
    routeStrip.value = null;
    routeClock.value = '';
    release('routes');
    // 收起之前玩家自己换过镜头就不动
    if (before !== null && mapView.focusedDistrict() === null) {
      mapView.focusDistrict(before);
      mapFocus.value = mapView.focusedDistrict();
    }
  };
  actions.openDayEnd = () => {
    if (uiData.peek()?.hasDayEnd !== true) return;
    serviceOpen.value = false;
    endingOpen.value = false;
    dayEndOpen.value = true;
    refreshUi();
  };
  actions.clickDayEndContinue = () => {
    if (!dayEndOpen.peek()) return;
    dayEndOpen.value = false;
    firstShiftOffer.value = false;
    lunchOffer.value = false;
  };
  // 首个日结小票上的「试试老街首班」：和地图册里的入口走同一条路，先保存经营档，再进入老街首班
  actions.clickDayEndFirstShift = () => {
    if (!dayEndOpen.peek() || !firstShiftOffer.peek()) return;
    actions.openChallenge(FIRST_SHIFT_ID);
  };
  actions.clickDayEndInspectOffice = () => {
    const office = uiData.peek()?.dayEnd?.officeReview;
    if (!dayEndOpen.peek() || office === null || office === undefined) return;
    noteDistrict.value = office.district;
    actions.clickDayEndContinue();
    refreshUi();
  };
  // 日结小票上的奖励卡：挑一张，午高峰开始之前可以反复改选，之后命令不再接受
  actions.clickRewardCard = (card) => {
    if (!dayEndOpen.peek()) return;
    if (execute({ type: 'chooseDailyReward', card }).ok) refreshUi();
  };
  actions.clickEnding = () => {
    endingOpen.value = false;
  };
  actions.openEnding = () => {
    if (uiData.peek()?.ending == null) return;
    serviceOpen.value = false;
    dayEndOpen.value = false;
    firstShiftOffer.value = false;
    lunchOffer.value = false;
    endingOpen.value = true;
  };
  actions.clickEndingBreakfast = () => {
    if (!endingOpen.peek() || endingBreakfastTrial(game) === null) return;
    endingOpen.value = false;
    openBusinessPanel(BREAKFAST_LINE);
  };

  // ---- 界面数据：游戏在走时每秒最多算十次，停着又没有动静时不算 ----
  function sameAnchor(a: StationAnchor | null, b: StationAnchor | null): boolean {
    if (a === null || b === null) return a === b;
    return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
  }

  /** 选中的站在窗口里的位置，小卡摆在它旁边。 */
  function updateAnchor(): void {
    const id = selected.peek();
    const box = id === null ? undefined : stationBoxes(game, mapView.roofs).find((x) => x.id === id);
    const next: StationAnchor | null = box === undefined ? null : stationAnchor(mapView.board, mapView.camera(), box);
    if (!sameAnchor(anchor.peek(), next)) anchor.value = next;
  }

  /** 选中的车库在窗口里的位置：小标记的中心和大小，小卡摆在它旁边。 */
  function updateGroundAnchor(): void {
    const id = selectedGround.peek();
    const spot = id === null ? undefined : groundStationSpots(game).find((item) => item.station === id);
    let next: StationAnchor | null = null;
    if (spot !== undefined) {
      const camera = mapView.camera();
      const at = worldToScreen(mapView.board, camera, spot.x, spot.y);
      const size = 2 * groundReach(camera);
      next = { x: at.x, y: at.y, w: size, h: size };
    }
    if (!sameAnchor(groundAnchor.peek(), next)) groundAnchor.value = next;
  }

  function sameGroundNodeTags(a: readonly GroundNodeTag[], b: readonly GroundNodeTag[]): boolean {
    return a.length === b.length && a.every((tag, i) => {
      const o = b[i];
      return o !== undefined && tag.node === o.node && tag.x === o.x && tag.y === o.y && tag.price === o.price && tag.dim === o.dim;
    });
  }

  /**
   * 选车库的路口时，每个空路口上的价签。价签从环路的中心朝外错开一点：环路的路口隔得近，错开之后相邻的价签不压在一起，
   * 也不盖住路口上的小标记。位置随镜头移动，价格随余额变，所以镜头动了和界面数据更新时都重排。
   */
  function updateGroundNodeTags(): void {
    const ground = uiData.peek()?.ground ?? null;
    let next: GroundNodeTag[] = [];
    if (buildMode.peek() && buildKind.peek() === 'buildGroundStation' && ground !== null && mapView.drawn) {
      const camera = mapView.camera();
      const scale = windowView.peek().scale;
      const all = game.ground?.rules?.stationNodes.flatMap((node) => game.ground?.network.nodes[node] ?? []) ?? [];
      const cx = all.reduce((sum, p) => sum + p.x, 0) / Math.max(1, all.length);
      const cy = all.reduce((sum, p) => sum + p.y, 0) / Math.max(1, all.length);
      next = ground.build.nodes.map((option) => {
        const at = worldToScreen(mapView.board, camera, option.x, option.y);
        const around = worldToScreen(mapView.board, camera, cx, cy);
        const length = Math.hypot(at.x - around.x, at.y - around.y) || 1;
        const dx = (at.x - around.x) / length;
        const dy = (at.y - around.y) / length;
        return { node: option.node, x: at.x + dx * 58 * scale, y: at.y + dy * 30 * scale, price: ground.build.tag.price, dim: ground.build.tag.dim };
      });
      // 环路上相邻的路口隔得近，价签比路口的间距宽：重叠的价签沿竖直方向推开
      next = separateTags(next, GROUND_TAG_WIDTH * scale, GROUND_TAG_HEIGHT * scale);
    }
    if (!sameGroundNodeTags(groundNodeTags.peek(), next)) groundNodeTags.value = next;
  }

  function sameValleyNightNodes(a: readonly ValleyNightNodeTag[], b: readonly ValleyNightNodeTag[]): boolean {
    return a.length === b.length && a.every((tag, i) => {
      const o = b[i];
      return o !== undefined && tag.station === o.station && tag.x === o.x && tag.y === o.y && tag.selected === o.selected;
    });
  }

  /**
   * 谷地夜市开班前，地图上标出车库可选的两个路口，选中的一个高亮。位置随镜头移动，选中的随开班纸条上的选择变，
   * 所以镜头动了和界面数据更新时都重排。开班之后车库建好了，标记收起。
   */
  function updateValleyNightNodes(): void {
    const panel = challengePanel.peek();
    let next: ValleyNightNodeTag[] = [];
    if (challenge !== null && panel?.phase === 'setup' && panel.valleyNight !== null && mapView.drawn) {
      const camera = mapView.camera();
      next = valleyNightNodeMarks(game, panel.valleyNight.plan).map((mark) => ({ ...mark, ...worldToScreen(mapView.board, camera, mark.x, mark.y) }));
    }
    if (!sameValleyNightNodes(valleyNightNodes.peek(), next)) valleyNightNodes.value = next;
  }

  /** 选中的充电站在窗口里的位置：平台转了角之后的外接框，中心加宽高，小卡摆在它旁边。 */
  function updateTransferAnchor(): void {
    const id = selectedTransfer.peek();
    const site = id === null ? undefined : transferSites(game).find((item) => item.station === id);
    const next: StationAnchor | null = site === undefined ? null : stationAnchor(mapView.board, mapView.camera(), { id: site.station, rect: transferRect(site) });
    if (!sameAnchor(transferAnchor.peek(), next)) transferAnchor.value = next;
  }

  function sameTransferSpotTags(a: readonly TransferSpotTag[], b: readonly TransferSpotTag[]): boolean {
    return a.length === b.length && a.every((tag, i) => {
      const o = b[i];
      return o !== undefined && tag.spot === o.spot && tag.x === o.x && tag.y === o.y && tag.price === o.price && tag.dim === o.dim;
    });
  }

  /**
   * 选充电站的位置时，每个空着的候选位置上的价签：摆在平台的上方，不盖住平台上的虚影。
   * 位置随镜头移动，价格随余额变，所以镜头动了和界面数据更新时都重排。
   */
  function updateTransferSpotTags(): void {
    const transfer = uiData.peek()?.transfer ?? null;
    let next: TransferSpotTag[] = [];
    if (buildMode.peek() && buildKind.peek() === 'buildTransferStation' && transfer !== null && mapView.drawn) {
      const camera = mapView.camera();
      const scale = windowView.peek().scale;
      next = transfer.build.spots.map((option) => {
        const at = worldToScreen(mapView.board, camera, option.x, option.y);
        const rise = (PLATFORM_HEIGHT / 2) * camera.scale + 22 * scale;
        return { spot: option.spot, x: at.x, y: at.y - rise, price: transfer.build.tag.price, dim: transfer.build.tag.dim };
      });
    }
    if (!sameTransferSpotTags(transferSpotTags.peek(), next)) transferSpotTags.value = next;
  }

  function sameAnchors(a: readonly DistrictAnchor[], b: readonly DistrictAnchor[]): boolean {
    return a.length === b.length && a.every((x, i) => x.district === b[i]?.district && x.x === b[i]?.x && x.y === b[i]?.y && x.w === b[i]?.w && x.h === b[i]?.h);
  }

  /** 开通价签摆在还没开通的片区中间，位置是片区转了角之后的外接框。 */
  function updateDistrictAnchors(data: UiData | null): void {
    const next: DistrictAnchor[] = [];
    if (data !== null) {
      const boxes = districtBoxes(game);
      for (const tag of data.openTags) {
        const box = boxes.find((x) => x.index === tag.district);
        if (box !== undefined) next.push(districtAnchor(mapView.board, mapView.camera(), box));
      }
    }
    if (!sameAnchors(districtAnchors.peek(), next)) districtAnchors.value = next;
  }

  /** 候选屋顶的文字只放在这个范围里，不钻到界面物件下面去。 */
  function labelBounds(): Rect {
    const s = windowView.peek().scale;
    return { x: 8, y: 104 * s, w: width - 16, h: height - 104 * s - 96 * s };
  }

  /** 地图上的字：开着的店的店名，已经显示的片区的名字，窗口坐标。候选屋顶的文字尽量不盖在它们上面。 */
  function mapTextObstacles(): Rect[] {
    const board = mapView.board;
    const camera = mapView.camera();
    const out: Rect[] = [];
    for (const b of mapView.nameBoxes()) {
      const a = boardToScreen(camera, b.x, b.y);
      const z = boardToScreen(camera, b.x + b.w, b.y + b.h);
      out.push({ x: a.x, y: a.y, w: z.x - a.x, h: z.y - a.y });
    }
    for (const r of districtLabelRects(mapView.city.labels, districtModes(game), city)) out.push(worldRectToScreen(board, camera, r));
    return out;
  }

  /** 按这一帧的镜头定位订单和站点的教学便签。 */
  function syncTipSpot(): void {
    // 窄条里不画便签
    if (windowView.peek().strip) {
      if (tipSpot.peek() !== null) tipSpot.value = null;
      return;
    }
    const guide = tutorialView.peek();
    const id = guide?.notice?.id ?? guide?.coach?.id;
    const target = id === undefined ? null : tipTarget(id);
    let next: TipSpot | null = null;
    if (target !== null && target.kind === 'order') {
      const board = mapView.board;
      const camera = mapView.camera();
      const stations = targets.stations.map((b) => worldRectToScreen(board, camera, b.rect));
      next = orderSpot(mapView.ticketPoints(), camera, target.urgent, stations, mapTextObstacles(), (order) => ranks.get(order));
    } else if (target?.kind === 'station') {
      const station = id === 'gateBusy' ? game.campaign?.tips.find((tip) => tip.id === id)?.station : selected.peek();
      const box = targets.stations.find(({ id }) => id === station) ?? (id === 'canAddBay' ? targets.stations[0] : undefined);
      if (box !== undefined) {
        const camera = mapView.camera();
        const screen = ({ rect }: typeof box) => worldRectToScreen(mapView.board, camera, rect);
        next = { anchor: screen(box), avoid: targets.stations.filter((item) => item !== box).map(screen), soft: mapTextObstacles() };
      }
    }
    if (!sameSpot(tipSpot.peek(), next)) tipSpot.value = next;
  }

  /** 候选屋顶的标注避开选屋顶时屏幕上的纸：左上角几张，日程纸条，左下角的选址提示，还有调度台、片区纸条和选址说明。 */
  const LABEL_OBSTACLES = ['ticket', 'service-score', 'demo-last-day', 'live', 'schedule', 'build-mode', 'last-station-slot', 'board', 'district-note', 'pad-forecast', 'office-preparation', 'open-tag-1', 'challenge-prep']
    .map((part) => `[data-part="${part}"]`).join(', ');
  function boardObstacles(): Rect[] {
    return [...hud.querySelectorAll(LABEL_OBSTACLES)].flatMap((element) => {
      const r = element.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? [{ x: r.x, y: r.y, w: r.width, h: r.height }] : [];
    });
  }

  function sameLeader(a: PlacedRoofLabel['leader'], b: PlacedRoofLabel['leader']): boolean {
    if (a === null || b === null) return a === b;
    return a.x1 === b.x1 && a.y1 === b.y1 && a.x2 === b.x2 && a.y2 === b.y2;
  }

  function sameRoofLabels(a: typeof roofLabels.value, b: typeof roofLabels.value): boolean {
    return (
      a.length === b.length &&
      a.every((l, i) => {
        const o = b[i];
        return o !== undefined && l.roof === o.roof && l.x === o.x && l.y === o.y && l.ok === o.ok && l.px === o.px && l.lines.join('\n') === o.lines.join('\n') && sameLeader(l.leader, o.leader);
      })
    );
  }

  /** 选屋顶时，每块候选屋顶旁边的几行字：摆在不压住别的屋顶和站的地方，离开屋顶的用细线连回去。屋顶的价格随余额变，所以每次界面数据更新时重排。 */
  function activeBuildCandidates() {
    if (!buildMode.peek()) return [];
    const d = uiData.peek();
    const kind = buildKind.peek();
    // 选车库的路口和选充电站的位置时，地图上没有候选屋顶
    if (kind === 'buildGroundStation' || kind === 'buildTransferStation') return [];
    if (kind === 'extendStation') return d?.stations.find((station) => station.id === selected.peek())?.extensionCandidates ?? [];
    const candidates = (kind === 'buildLandingPad' ? d?.padBuild?.candidates : d?.build.candidates) ?? [];
    const district = buildDistrict.peek();
    return district === null ? candidates : candidates.filter((roof) => roof.district === district);
  }

  function updateRoofLabels(): void {
    const preview = officeRoofPreview.peek();
    const data = uiData.peek();
    const candidates = preview ? officeRoofs(data) : activeBuildCandidates();
    const officeTag = preview ? data?.openTags.find((tag) => tag.office !== undefined) : undefined;
    const officeBuild = city !== 'harbor' && !preview && buildKind.peek() === 'buildStation' && buildDistrict.peek() === 1;
    const localBuild = !preview && buildKind.peek() === 'buildStation' && (buildDistrict.peek() === DISTRICT_SOUTH_MARKET || buildDistrict.peek() === DISTRICT_EAST_STATION);
    const bundleBuild = !preview && padBundle.peek() && buildKind.peek() === 'buildLandingPad';
    const assessment = roofForecast.peek();
    let next: typeof roofLabels.value = [];
    if (candidates.length > 0) {
      const board = mapView.board;
      const camera = mapView.camera();
      const boxes = roofBoxes(candidates, mapView.roofs);
      const inputs = boxes.flatMap((b) => {
        const c = candidates.find((x) => x.roof === b.roof);
        if (c === undefined) return [];
        const lines = roofLabelLines(c);
        if (officeTag?.office?.budget) {
          lines.splice(1, 0, fmt(STR.hud.office.previewTotal, { price: officeTag.price + c.price + OFFICE_STARTER_FLEET_PRICE }));
        } else if (officeBuild) {
          lines.splice(1, 0, fmt(STR.hud.office.buildTotal, { price: c.price + OFFICE_STARTER_FLEET_PRICE }));
        } else if (localBuild) {
          lines.splice(1, 0, fmt(STR.southMarket.roofBudget, { price: c.price + OFFICE_STARTER_FLEET_PRICE }));
        } else if (bundleBuild && city === 'harbor') {
          const count = padFleetSize.peek();
          const price = padBundlePrice(c.price, count);
          const rest = wholeMoney(game.campaign?.money ?? 0) - price;
          const words = STR.hud.districtNote;
          lines.splice(0, 1, count === 0 ? fmt(words.padAlone, { price }) : fmt(words.padTotal, { count, price }),
            fmt(rest < 0 ? words.padShort : words.padLeft, { amount: Math.abs(rest) }));
        } else if (bundleBuild) {
          lines.splice(1, 0, fmt(STR.hud.campus.buildTotal, { price: padBundlePrice(c.price) }));
        } else if (!preview && (buildDistrict.peek() === DISTRICT_CAMPUS || (city === 'harbor' && buildDistrict.peek() === 1))) {
          lines.splice(1, 0, fmt(STR.hud.campus.roofTotal, { price: c.price + dronePrice(1, city) }));
        }
        if (stage?.id === 'water-market') {
          lines.splice(1, 0, fmt(STR.challenge.padFleet, { count: affordablePadFleet(c, game.campaign?.money ?? 0) }));
        }
        const quality = assessment !== null && assessment !== 'running' ? assessment.find((item) => item.roof === c.roof)?.quality : undefined;
        if (quality === 'better' || quality === 'middle' || quality === 'worse') lines.push(STR.hud.pad.quality[quality]);
        return [{ roof: b.roof, box: worldRectToScreen(board, camera, b.rect), lines, ok: preview || roofSelectable(c) }];
      });
      const stations = stationBoxes(game, mapView.roofs).map((b) => worldRectToScreen(board, camera, b.rect));
      next = layoutRoofLabels(inputs, [...stations, ...boardObstacles()], labelBounds(), roofLabelFontPx(windowView.peek().scale), mapTextObstacles());
    }
    if (!sameRoofLabels(roofLabels.peek(), next)) roofLabels.value = next;
  }

  /** 镜头动了：贴着地图上东西的界面物件（选中站的小卡、开通价签、候选屋顶的文字）按现在的镜头重新定位。 */
  function syncAnchors(): void {
    updateAnchor();
    updateGroundAnchor();
    updateTransferAnchor();
    updateDistrictAnchors(uiData.peek());
    updateRoofLabels();
    updateGroundNodeTags();
    updateTransferSpotTags();
    updateValleyNightNodes();
  }

  function currentView(): UiView {
    return {
      noteDistrict: noteDistrict.peek(),
      boardPeak: boardTab.peek(),
      boardActivePeak: stage !== undefined && game.step === stage.startStep ? ruleSetAt(stage.previewStep % DAY_STEPS) : undefined,
      ...(stage?.id === FIRST_SHIFT_ID ? { boardOffer: FIRST_SHIFT_BOARD } : {}),
      dayEndOpen: dayEndOpen.peek(),
      reportOpen: serviceOpen.peek(),
      operatingWeekOpen: operatingWeekOpen.peek(),
      handbookOpen: handbookOpen.peek(),
      flagUnlocked: flagUnlocked(challengeRecords.peek()),
    };
  }

  function refreshUi(): void {
    const data = computeUiData(game, currentView());
    if (data === null || challenge === null) uiData.value = data;
    else {
      const view = challenge.view();
      const step = challenge.phase() === 'setup' ? challenge.definition.previewStep : game.step;
      const dayEnd = challenge.phase() === 'complete' && step % DAY_STEPS === 0;
      const pad = data.padBuild;
      const roofs = pad?.candidates.filter(({ roof }) => challenge.commandAllowed({ type: 'buildLandingPad', roof })) ?? [];
      // 双渡口：选屋顶只列这一关现在允许的屋顶，小卡和价签只列这一关能买的项，没选站点时参照的站也按这一关算
      const twin = view.twinFerries;
      const twinBuildInfo = twin === null ? null : twinFerriesBuild(game, data.build.candidates, (command) => challenge.commandAllowed(command));
      uiData.value = {
        ...data,
        day: 1,
        clock: clockText(step, dayEnd),
        dayFraction: dayEnd ? 1 : dayFraction(step),
        peak: dayEnd ? null : activePeak(step),
        earned: wholeMoney(view.earned),
        forecast: null,
        buildPrompt: STR.hud.newStationPrompt,
        padBuild: pad !== null && roofs.length > 0
          ? { ...pad, candidates: roofs, tag: buildTag(game, roofs, 'buildLandingPad') }
          : null,
        ...(twin === null || twinBuildInfo === null ? {} : {
          build: twinBuildInfo,
          lastStationSlot: false,
          stations: data.stations.map((card) => twinFerriesCard(card, twin)),
          fallbackStation: twinFerriesTagStation(null, twin),
        }),
      };
      challengePanel.value = {
        ...view, lunch: lunch && practiceOrigin ? { ...lunch.plan(), progress: mealProgress(practiceOrigin.state) } : undefined,
        // 退回的站点和它的飞机不算，东站两班车里开局自带的站点是退回的。广场地面配送选了补机，开班时才买，开班之前就把这一架算进去
        stations: game.stations.filter((station) => !station.removed).length,
        drones: game.drones.filter((drone) => !drone.removed).length + (view.phase === 'setup' && (view.plazaGround?.plan.extraDrone === true || view.valleyNight?.plan.reach === 'cargo') ? 1 : 0),
        mealOrdinaryPending: view.id === 'meal-rush'
          ? game.pending.filter((id) => orderById(game, id)?.line === -1).length
          : null,
        dispatchLine: view.id === FIRST_SHIFT_ID ? firstShiftCardLine(game) : null,
        firstClear,
        twinBuild: twinBuildInfo === null || twinBuildInfo.candidates.length === 0 ? null : { price: twinBuildInfo.tag.price, dim: twinBuildInfo.tag.dim },
        // 广场地面配送和谷地夜市开班后、结算前，值班纸条上数各原因的单数
        plazaReasons: (view.id === PLAZA_GROUND_ID || view.id === VALLEY_NIGHT_ID) && view.phase === 'running' ? plazaGroundReasonCounts(game) : null,
        // 通关过的关卡，开班纸条上才有「更换订单组」，而且要有可换的编号
        orders: view.practice ? null : { number: orderNumber, code: orderCode, canSwitch: challengeRecords.peek()[view.id] !== undefined && nextOrderNumber(view.id, orderNumber) !== null },
      };
    }
    lunchOpen.value = challenge === null && canPracticeLunch(game);
    challengeAvailable.value = challenge === null && (originalCompleted || (city === 'original' && game.campaign?.ending != null));
    refreshTutorial(data);
    if (officeRoofPreview.peek() && officeRoofs(data).length === 0) officeRoofPreview.value = false;
    const id = selected.peek();
    if (id !== null && data !== null && !data.stations.some((s) => s.id === id)) selected.value = null; // 选中的站退回了
    const groundId = selectedGround.peek();
    if (groundId !== null && data !== null && data.ground?.stations.some((card) => card.id === groundId) !== true) selectedGround.value = null; // 选中的车库退回了
    const transferId = selectedTransfer.peek();
    if (transferId !== null && data !== null && data.transfer?.stations.some((card) => card.id === transferId) !== true) selectedTransfer.value = null; // 选中的充电站退回了
    syncRun();
    updateAnchor();
    updateGroundAnchor();
    updateTransferAnchor();
    updateDistrictAnchors(data);
    updateRoofLabels();
    updateGroundNodeTags();
    updateTransferSpotTags();
    updateValleyNightNodes();
  }

  // ---- 地图 ----
  let pointer: { x: number; y: number } | null = null;
  /** 窄条里正按着左键：哪一个指针，上一次的位置，是不是已经挪开、算作拖动。 */
  let drag: { readonly id: number; at: { x: number; y: number }; moved: boolean } | null = null;
  /** 刚拖完，接着来的那一次点击不算。 */
  let dragged = false;
  let pressed: PressedOrder | null = null;
  let cursor = 'default';
  /** 点击和悬停要看的东西，每帧换新：站、选屋顶时的候选屋顶、票杆上的小票、林晓何晴孟川三个人物。 */
  let targets: MapTargets = { stations: [], roofs: [], tickets: [], staff: [] };
  let airspaceCamera: ReturnType<MapView['camera']> | null = null;

  function updateAirspaceMap(): void {
    // 挑战里取开班纸条给的限飞区，经营模式里取每天定时的限飞：正在限飞，或者 30 秒后就开始
    let view: { readonly phase: 'upcoming' | 'active'; readonly area: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } } | null = null;
    if (challenge !== null) {
      const airspace = challengePanel.peek()?.airspace;
      if (airspace != null && airspace.phase !== 'cleared') view = { phase: airspace.phase, area: airspace.area };
    } else {
      const daily = dailyAirspace(game);
      const phase = airspaceOnMap(daily, game.step);
      if (daily !== null && phase !== null) view = { phase, area: daily.area };
    }
    const previous = airspaceMap.peek();
    if (view === null || !mapView.drawn) {
      if (previous !== null) airspaceMap.value = null;
      return;
    }
    const camera = mapView.camera();
    if (previous?.phase === view.phase && camera === airspaceCamera) return;
    airspaceCamera = camera;
    const { x0, y0, x1, y1 } = view.area;
    const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as const;
    airspaceMap.value = {
      phase: view.phase,
      outline: corners.map(([x, y]) => worldToScreen(mapView.board, camera, x, y)),
    };
  }

  function sameTooltip(a: TooltipInfo | null, b: TooltipInfo | null): boolean {
    if (a === null || b === null) return a === b;
    return a.left === b.left && a.top === b.top && a.text === b.text && a.px === b.px;
  }

  function renderFrame(nowMs: number = performance.now()): void {
    const modes = districtModes(game);
    // 镜头先挪到这一帧的位置：点选、悬停和界面物件的位置都按这一帧的镜头算，挪动期间也不停在旧位置
    if (mapView.moveCamera(modes)) syncAnchors();
    const focused = mapView.focusedDistrict();
    if (mapFocus.peek() !== focused) mapFocus.value = focused;
    updateAirspaceMap();
    const alpha = loop.alpha();
    const nowSteps = challenge?.phase() === 'setup' ? challenge.definition.previewStep : Math.max(0, game.step - 1) + alpha;
    const building = buildMode.peek();
    const candidates = activeBuildCandidates();
    // 点开人物的那张纸条收起之后，人物回到远近的显示规则。挑战里没有可点的人物
    if (staffOpened !== null && !staffPaperOpen(staffOpened.paper, openPapers())) staffOpened = null;
    const data = uiData.peek();
    const staff = staffFrame(game, {
      overview: staffOverview(focused, data?.canFocusDistricts === true), opened: staffOpened?.id ?? null,
      mechanic: data?.mechanicWork, procurement: data?.procurement?.work,
    });
    const groundNodes = building && buildKind.peek() === 'buildGroundStation' ? uiData.peek()?.ground?.build.nodes ?? [] : [];
    // 选充电站的位置时，空着的候选位置：画虚影，也是点选的目标
    const transferGhosts = building && buildKind.peek() === 'buildTransferStation' && uiData.peek()?.transfer?.build.canEnter === true ? candidateSites(game) : [];
    targets = {
      stations: stationBoxes(game, mapView.roofs),
      roofs: roofBoxes(candidates, mapView.roofs),
      tickets: mapView.ticketPoints(),
      staff: challenge === null ? mapView.staffPoints() : [],
      ground: challenge === null ? groundStationSpots(game).map(({ station, x, y }) => ({ key: station, x, y })) : [],
      groundNodes: groundNodes.map(({ node, x, y }) => ({ key: node, x, y })),
      transfers: challenge === null ? transferSites(game).map((site) => ({ key: site.station, rect: transferRect(site) })) : [],
      transferSpots: transferGhosts.map((site) => ({ key: site.spot, rect: transferRect(site) })),
    };
    const surface = mapView.surface();
    // 选中站的小卡盖着的地方：等降落的字不摆在那里。窄条里小卡在右栏，不盖着地图
    const reserved: Rect[] = [];
    const at = anchor.peek();
    const view = windowView.peek();
    if (selected.peek() !== null && at !== null && !building && !view.strip) {
      // 小卡摆在哪里按记下的高度和纸条算（note-panels.tsx 的 useCardHold），让开的框按实际高度
      const height = cardHeight.peek();
      const hold = cardHold.peek();
      const held = hold?.key === cardHoldKey(`station:${selected.peek()}`, view) ? hold : null;
      const place = cardPlacement(at, view.width, view.height, view.scale, held?.height ?? height, upgradesOpen.peek(), held?.note ?? noteBox.peek());
      const w = CARD_WIDTH * view.scale;
      reserved.push({ x: place.flip ? place.left - w : place.left, y: place.top, w, h: height * view.scale });
    }
    // 小票的位置是上一帧画出来的，鼠标和它差一帧，看不出来
    const hover: Hit | null = pointer === null ? null : hitTest(surface, targets, pointer.x, pointer.y, building, ticketReach(surface.camera), groundReach(surface.camera));
    // 回放开着时游戏停着，所以航线按墙上的时间画。画到的时刻变了才更新回放条上的字
    let routes: { readonly overlay: ReplayOverlay; readonly step: number } | undefined;
    if (replay !== null) {
      if (replay.startMs === null) replay.startMs = nowMs;
      const moment = replayMoment(replay.span, nowMs - replay.startMs, replay.reduced);
      routes = { overlay: replay.overlay, step: moment.step };
      if (routeClock.peek() !== moment.clock) routeClock.value = moment.clock;
    }
    mapView.draw({
      state: game,
      alpha,
      prevX,
      prevY,
      prevVehicles,
      nowSteps,
      rate: loop.paused() || loop.hidden() ? 0 : loop.speed(),
      calm: prefersReducedMotion(),
      ranks,
      rankLimit: RANK_LIMIT,
      districts: modes,
      selected: selected.peek(),
      selectedGround: selectedGround.peek(),
      selectedTransfer: selectedTransfer.peek(),
      transferSpots: transferGhosts.map((site) => ({
        spot: site.spot,
        hovered: hover !== null && hover.kind === 'transferSpot' && hover.spot === site.spot,
        ok: uiData.peek()?.transfer?.build.tag.dim !== true,
      })),
      roofs: candidates.map((c) => ({ roof: c.roof, hovered: hover !== null && hover.kind === 'roof' && hover.roof === c.roof, ok: roofSelectable(c) })),
      reserved,
      staff,
      routes,
    });
    mini?.draw(canvas);
    if (challenge === null) syncTipSpot();
    // 鼠标停在小票上：旁边显示「楼名，菜名，等了几秒」
    let tip: TooltipInfo | null = null;
    if (hover !== null && hover.kind === 'ticket' && pointer !== null && !tooltipYields(pressed, hover.orderId, performance.now())) {
      const order = orderById(game, hover.orderId);
      if (order !== undefined) {
        // 地面配送、等待解禁、绕飞中：有原因才写
        const text = orderHoverText(order, nowSteps, city, orderReasonText(orderReason(game, order.id)));
        const px = Math.max(12, Math.min(16, 16 * windowView.peek().scale));
        const at = tooltipPlacement(pointer, width, height, estimateWidth(text, px) + 16, px * 1.4 + 10);
        tip = { left: at.left, top: at.top, text, px };
      }
    }
    if (!sameTooltip(tooltip.peek(), tip)) tooltip.value = tip;
    const idle = hover === null || (challenge !== null && hover.kind === 'ticket');
    const wanted = drag !== null && drag.moved ? 'grabbing' : !idle ? 'pointer' : view.strip ? 'grab' : 'default';
    if (wanted !== cursor) {
      cursor = wanted;
      canvas.style.cursor = wanted;
    }
  }

  // ---- 每个驱动周期画什么（节奏见 app/pacer.ts）----
  function frameFacts(nowMs: number): FrameFacts {
    return {
      nowMs,
      audience: audienceOf({ hidden: windowHidden || document.visibilityState === 'hidden', mini: mini !== null, focused: document.hasFocus() }),
      running: !loop.paused() && !loop.hidden(),
      animating: replay !== null || mapView.animating(),
    };
  }

  function onFrame(nowMs: number, result: FrameResult, background: boolean): void {
    // 窗口在后台：只推进游戏，不画，不算界面数据，渲染器内部的定时器也停下。回到前台时驱动会叫 foreground
    if (background) {
      mapView.setActive(false);
      return;
    }
    const facts = frameFacts(nowMs);
    const plan = pacer.plan(facts);
    if (plan.ui) refreshUi();
    if (plan.render) {
      mapView.setActive(true);
      renderFrame(nowMs);
    }
    mini?.status(() => miniStatus(game), nowMs);
    if (plan.render || result.steps > 0) audio.observe(game);
    // 游戏停着又没有动静时，地图渲染器内部一直转的定时器也停下
    if (pacer.idle(facts)) mapView.setActive(false);
  }

  // ---- 鼠标 ----
  function canvasPoint(event: MouseEvent): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  /** 窄条里地图跟着手挪了 (dx, dy) 像素。贴着地图的界面物件跟着挪，静态层早已铺够，不用重新烘焙。 */
  function panStrip(dx: number, dy: number): void {
    const { scale, strip } = windowView.peek();
    if (!strip) return;
    stripFocus = panFocus(mapView.content(), { width, height, dpr }, stripPane(scale, stripFocus), dx, dy);
    mapView.pan(geometry());
    syncAnchors();
    wake();
  }
  canvas.addEventListener('wheel', (event) => {
    if (!windowView.peek().strip) return;
    event.preventDefault();
    // 滚一格在有的系统里按行给，有的按整页给，换成像素
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE_PX : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? height : 1;
    panStrip(-event.deltaX * unit, -event.deltaY * unit);
  }, { passive: false });
  // 按住左键拖动。挪过 DRAG_SLOP_PX 才算拖动，没挪过的照常是点击
  canvas.addEventListener('pointerdown', (event) => {
    dragged = false;
    drag = event.button === 0 && windowView.peek().strip ? { id: event.pointerId, at: canvasPoint(event), moved: false } : null;
  });
  const endDrag = (event: PointerEvent): void => {
    if (drag === null || drag.id !== event.pointerId) return;
    dragged = drag.moved;
    drag = null;
    wake();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointermove', (event) => {
    pointer = canvasPoint(event);
    if (drag !== null && drag.id === event.pointerId) {
      const dx = pointer.x - drag.at.x;
      const dy = pointer.y - drag.at.y;
      if (!drag.moved && Math.hypot(dx, dy) >= DRAG_SLOP_PX) {
        drag.moved = true;
        // 拖到两栏上面也继续跟着
        canvas.setPointerCapture(event.pointerId);
      }
      if (drag.moved) {
        drag.at = pointer;
        panStrip(dx, dy);
      }
    }
    wake();
  });
  canvas.addEventListener('pointerleave', () => {
    pointer = null;
    wake();
  });
  canvas.addEventListener('click', (event) => {
    // 拖完松手也会来一次点击，那一下不算
    if (dragged) {
      dragged = false;
      return;
    }
    if (savePanel.peek() !== null || changingCityOrSave) return;
    // 点白板外面：先把展开的调度台收起，这一下点击不再做别的
    if (boardOpen.peek()) {
      boardOpen.value = false;
      pickingDistrict.value = false;
      return;
    }
    const at = canvasPoint(event);
    const surface = mapView.surface();
    const hit = hitTest(surface, targets, at.x, at.y, buildMode.peek(), ticketReach(surface.camera), groundReach(surface.camera));
    if (hit === null) {
      // 点在已开通的片区里：片区纸条换成这个片区
      const district = buildMode.peek() ? null : pickDistrict(surface, districtBoxes(game), at.x, at.y);
      if (district !== null) noteDistrict.value = district;
      return;
    }
    if (hit.kind === 'roof') {
      const type = buildKind.peek();
      if (type === 'buildGroundStation' || type === 'buildTransferStation') return; // 选路口和选充电站的位置时地图上没有候选屋顶
      if (type === 'buildLandingPad' && padBundle.peek()) {
        buyPadBundle(hit.roof);
        return;
      }
      const station = selected.peek();
      const command: Command | null = type === 'extendStation'
        ? station === null ? null : { type, station, roof: hit.roof }
        : { type, roof: hit.roof };
      if (command === null) return;
      const result = execute(command);
      if (result.ok) {
        const scoped = buildDistrict.peek() !== null;
        cancelBuild();
        selected.value = result.id; // 小卡在下一次算界面数据时出现，不为这一次点击多算一次
        if (scoped) refreshUi();
      }
    } else if (hit.kind === 'groundNode') {
      actions.clickGroundNode(hit.node);
    } else if (hit.kind === 'transferSpot') {
      actions.clickTransferSpot(hit.spot);
    } else if (hit.kind === 'ground') {
      selectGround(selectedGround.peek() === hit.station ? null : hit.station);
    } else if (hit.kind === 'transfer') {
      selectTransfer(selectedTransfer.peek() === hit.station ? null : hit.station);
    } else if (hit.kind === 'staff') {
      openStaff(hit.id);
    } else if (hit.kind === 'station') {
      selectStation(selected.peek() === hit.id ? null : hit.id);
    } else {
      if (challenge !== null) return;
      const result = execute({ type: 'prioritizeOrder', order: hit.orderId });
      if (result.ok) pressed = { order: hit.orderId, atMs: performance.now() };
      // 玩家照着便签点了订单，便签说的事已经做了：标成已读，免得它一直挡在后面几张便签前面
      const tip = uiData.peek()?.tip;
      if (result.ok && tip !== undefined && tip !== null && (tip.id === 'firstOrder' || tip.id === 'firstRedOrder')) {
        execute({ type: 'readTip', tip: tip.id });
      }
    }
  });

  /** 右键和 Esc：一层一层取消，成就，制作人员页，设置页，菜单，日结和小结（等于点「继续」），航线回放，推演单，选片区，选屋顶，改装面板，调度台，选中的站。标题画面开着和试玩版的结束页显示着时，只取消从它打开的面板。 */
  function cancelOne(): void {
    const panel = savePanel.peek();
    if (panel?.preview != null) actions.runSavePanel({ type: 'cancelImport' });
    else if (panel?.code != null) actions.runSavePanel({ type: 'closeExport' });
    else if (panel !== null) actions.closeSavePanel();
    else if (mapPickerOpen.peek()) actions.closeMapPicker();
    else if (guideOpen.peek()) actions.closeGuide();
    else if (handbookOpen.peek()) actions.closeHandbook();
    else if (creditsOpen.peek()) actions.closeCredits();
    else if (settingsOpen.peek()) actions.closeSettings();
    else if (titleOpen.peek() || demoEndShown()) return;
    else if (menuOpen.peek()) actions.closeMenu();
    else if (endingOpen.peek()) actions.clickEnding();
    else if (dayEndOpen.peek()) actions.clickDayEndContinue();
    else if (summaryPhase.peek() === 'open') actions.clickSummaryContinue();
    else if (routeStrip.peek() !== null) actions.closeRoutes();
    else if (forecastSheet.peek() !== null) actions.closeForecast();
    else if (pickingDistrict.peek()) pickingDistrict.value = false;
    else if (officeRoofPreview.peek()) actions.closeOfficeRoofPreview();
    else if (buildMode.peek()) cancelBuild();
    else if (upgradesOpen.peek()) actions.clickUpgrades();
    else if (businessOpen.peek()) actions.clickBusiness();
    else if (procurementOpen.peek()) actions.clickProcurement();
    else if (serviceOpen.peek()) actions.clickService();
    else if (dispatcherOpen.peek()) actions.clickDispatcher();
    else if (operatingWeekOpen.peek()) actions.clickOperatingWeek();
    else if (activityDistrict.peek() !== null) actions.closeDistrictActivities();
    else if (boardOpen.peek()) actions.clickBoard();
    else if (selected.peek() !== null) actions.closeStation();
    else if (selectedGround.peek() !== null) actions.closeGround();
    else if (selectedTransfer.peek() !== null) actions.closeTransfer();
  }
  actions.stepBack = cancelOne;
  canvas.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    cancelOne();
  });

  // ---- 键盘：空格暂停，数字键 1、2、3 换速度，Esc 取消 ----
  window.addEventListener('keydown', (event) => {
    // 原生模态框独自处理快捷键。点击空白处时，按键目标也可能是 body。
    if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape' && !event.isComposing) {
      cancelOne();
      return;
    }
    const target = event.target;
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement || target instanceof HTMLSelectElement) return;
    if (event.key === ' ') {
      if (target instanceof HTMLButtonElement) return;
      event.preventDefault();
      if (!event.repeat) actions.togglePause();
    } else if (event.key === '1' || event.key === '2' || event.key === '3') {
      actions.setSpeed(Number(event.key) as Speed);
    }
  });

  // ---- 接上浏览器的帧循环：每个周期先推进，再按节奏画 ----
  const env = browserEnv();
  /** 桌面外壳通知窗口最小化或隐藏了。页面自己的可见性不会变（外壳不降低后台页面的优先级），要靠这个知道。 */
  const watchWindow = desktop?.onWindowState === undefined ? undefined : (listener: (hidden: boolean) => void): (() => void) => desktop.onWindowState?.((state) => listener(state.hidden)) ?? (() => undefined);
  /** 开着置顶小窗时，帧回调由小窗的时钟给，小窗一直算可见。 */
  function frameEnv(): BrowserEnv {
    const popup = mini?.window;
    if (popup === undefined) return { ...env, ...(watchWindow === undefined ? {} : { windowHidden: watchWindow }) };
    return {
      ...env,
      document: {
        get visibilityState() { return 'visible'; },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      requestAnimationFrame: (callback) => popup.requestAnimationFrame(() => callback(performance.now())),
      cancelAnimationFrame: (handle) => popup.cancelAnimationFrame(handle),
    };
  }
  const hooks: DriverHooks = {
    frame: onFrame,
    // 开着小窗时不改用定时器：主页面不可见时浏览器会把它的定时器降到每秒一次甚至更慢，小窗的画面和主页面的操作都等不起
    idle: (nowMs) => mini === null && pacer.idle(frameFacts(nowMs)),
    foreground: () => {
      pacer.invalidate();
      audio.reset();
    },
  };
  function attach(): Attached {
    pacer.invalidate();
    return attachBrowser(frameEnv(), session, { hooks, simulateInBackground: runsInBackground });
  }

  // 玩家的输入唤醒游戏：马上画，空闲时改回帧回调。输入之后一小段时间里照常画，悬停的提示、点开的纸条和动画都在这段时间里收尾
  const wake = (): void => {
    pacer.input(performance.now());
    attached?.wake();
  };
  for (const type of ['pointerdown', 'pointerup', 'click', 'keydown', 'keyup', 'wheel', 'contextmenu', 'touchstart'] as const) {
    window.addEventListener(type, wake, { capture: true, passive: true });
  }
  window.addEventListener('focus', () => {
    pacer.invalidate();
    wake();
  });
  window.addEventListener('blur', () => {
    pacer.input(performance.now());
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      pacer.invalidate();
      wake();
    }
  });
  desktop?.onWindowState?.((state) => {
    windowHidden = state.hidden;
    audio.setVisible(!state.hidden && document.visibilityState !== 'hidden');
    if (!state.hidden) {
      pacer.invalidate();
      wake();
    }
  });
  // 试玩版里这一局已经停在最后一次日结：时钟不走，关掉标题画面之后直接是结束页
  if (DEMO && challenge === null && demoFinished(game)) {
    hold('demoEnd');
    demoEnd.value = demoEndView(game);
  }
  if (titleWanted) openTitle(booted?.savedStep != null, openingName);
  syncRun();
  refreshUi();
  renderFrame();
  miniWindowAvailable.value = challenge === null && supportsMiniWindow() && mapView.drawn;
  attached = attach();

  if (params.debug) {
    /** 世界里的矩形在窗口里的外接框，中心加宽高。 */
    const centerBox = (rect: Rect): { x: number; y: number; w: number; h: number } => {
      const r = worldRectToScreen(mapView.board, mapView.camera(), rect);
      return { x: r.x + r.w / 2, y: r.y + r.h / 2, w: r.w, h: r.h };
    };
    window.__sky = {
      summary: () => ({
        step: game.step,
        day: Math.floor(game.step / 3600) + 1,
        money: game.campaign?.money ?? 0,
        stations: game.stations.filter((s) => !s.removed).length,
        drones: game.drones.filter((d) => !d.removed).length,
        orders: game.orderBase + game.orders.length,
        paused: loop.paused(),
        speed: loop.speed(),
      }),
      station: (id) => {
        const s = stationBoxes(game, mapView.roofs).find((x) => x.id === id);
        return s === undefined ? null : centerBox(s.rect);
      },
      roofs: () => targets.roofs.map((r) => ({ roof: r.roof, ...centerBox(r.rect) })),
      dots: () =>
        mapView.ticketPoints().map((t) => {
          const p = boardToScreen(mapView.camera(), t.x, t.y);
          return { orderId: t.order, x: p.x, y: p.y };
        }),
      toScreen: (x, y) => worldToScreen(mapView.board, mapView.camera(), x, y),
      names: () =>
        mapView.nameBoxes().map((b) => {
          const a = boardToScreen(mapView.camera(), b.x, b.y);
          const z = boardToScreen(mapView.camera(), b.x + b.w, b.y + b.h);
          return { shop: b.shop, x: a.x, y: a.y, w: z.x - a.x, h: z.y - a.y };
        }),
      clerk: () => {
        const b = mapView.clerkBoxes()[0];
        if (b === undefined) return null;
        const a = boardToScreen(mapView.camera(), b.x, b.y);
        const z = boardToScreen(mapView.camera(), b.x + b.w, b.y + b.h);
        return { x: (a.x + z.x) / 2, y: (a.y + z.y) / 2, w: z.x - a.x, h: z.y - a.y };
      },
      staff: () =>
        mapView.staffPoints().map((p) => {
          const c = boardToScreen(mapView.camera(), p.x, p.y);
          return { id: p.id, x: c.x, y: c.y, w: p.w * mapView.camera().scale, h: p.h * mapView.camera().scale, mark: p.mark, line: p.line };
        }),
      stats: () => ({ ...mapView.stats(), width, height, dpr, scale: mapView.camera().scale, moving: mapView.moving() ? 1 : 0, drawn: mapView.drawn ? 1 : 0, cityMs: mapView.boot.cityMs, createMs: mapView.boot.createMs, lockMs }),
      pad: (total) => {
        if (!('drop' in play)) return 0;
        play.drop(); // 副本里没有这些飞机，这一场不再对照
        const added = padDrones(game, total);
        session.noteChange();
        markChanged();
        return added;
      },
      json: () => JSON.stringify(game),
      advance: (seconds) => {
        advanceSteps(Math.max(0, Math.round(seconds * 10)));
        session.noteChange();
        markChanged();
        return game.step;
      },
      hold: (n) => {
        if (!('drop' in play)) return 0;
        play.drop();
        const done = forceHolding(game, n);
        session.noteChange();
        markChanged();
        return done;
      },
      storeKind: () => opened.kind,
      storeKeys: (prefix) => store.keys(prefix).catch(() => []),
      storeGet: (key) => store.get(key),
      storeSet: (key, text) => store.set(key, text),
      unpack: async (text) => {
        const result = await unpackSaveText(text);
        return result.ok ? result.text : null;
      },
      pack: (json) => encodeSaveText(json),
      away: (seconds) => {
        if (challenge !== null) return 0;
        const record = settleAway(game, seconds);
        if (record === null) return 0;
        showToast(fmt(STR.system.awayIncome, { amount: record.amount }));
        session.noteChange();
        markChanged();
        return record.amount;
      },
      unlock: (key) => {
        if (challenge !== null) return false;
        if (!(UNLOCK_KEYS as readonly string[]).includes(key)) return false;
        const opened = unlock(game, key as UnlockKey);
        if (opened) {
          session.noteChange();
          markChanged();
        }
        return opened;
      },
      setDocked: (next) => actions.setDocked(next),
    };
  }
}
