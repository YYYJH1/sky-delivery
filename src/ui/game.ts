// 游戏页面的运行：同一个浏览器只让一个页面运行，读档（优先用 IndexedDB，用不了退回 localStorage），
// 接上运行循环和自动保存，离开期间的进账，每帧画地图（PixiJS，见 map-view.ts），每秒最多十次从状态算出界面数据，处理鼠标和键盘，
// 把部件的点击变成核心的命令。
// 高峰小结和日结小票的出现、暂停和收起也在这里：核心生成记录，这里发现多了一条，就让界面送出小票。
// 游戏状态只在这里被读写。部件通过 state.ts 里的 signals 和 actions 与这里通信。
import { CHALLENGES, attachBrowser, browserEnv, createChallenge, createPlay, createSession, requestForecast, requestRoofForecast } from '../app/index.ts';
import { createBrowserAudio } from '../audio/index.ts';
import type { Attached, BrowserEnv, RoofForecastHandle, SaveReport } from '../app/index.ts';
import { STR, districtName, fmt, reasonText } from '../content/strings.zh.ts';
import type { DistrictIndex } from '../content/strings.zh.ts';
import { BREAKFAST_LINE, DAY_STEPS, DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET, GROUP_MEAL_LINE, UNLOCK_KEYS, mapForCity, orderById, orderPromiseSteps, previewDispatch, quoteCommand, ruleSetAt, settleAway, unlock } from '../core/index.ts';
import type { Command, SimState, UnlockKey } from '../core/index.ts';
import { boardToScreen, worldRectToScreen, worldToScreen } from '../render/camera.ts';
import type { Rect } from '../render/geometry.ts';
import { districtModes, ticketState } from '../render/scene.ts';
import { encodeSaveText, lastCareerSlot, openGameStore, readCareerCatalog, readCareerProgress, rememberCareer, unpackSaveText } from '../save/index.ts';
import type { CareerSlot, IdbFactoryLike, KeyValueStore, StorageLike } from '../save/index.ts';
import { computeBoard, ruleCommand } from './board.ts';
import { bootCity, bootNotes, newCampaign, randomSeed } from './boot.ts';
import { endingBreakfastTrial } from './business.ts';
import { canEnterChallenge, challengeUnlocked, challengeUrl, readChallengeRecords, saveChallengeRecord } from './challenge-mode.ts';
import { careerFromSearch, careerUrl, cityFromSearch, cityUrl } from './cities.ts';
import { DEBUG_NAMESPACE, applyDebug, forceHolding, padDrones, parseGameParams } from './debug-params.ts';
import { createForecastFlow } from './forecast-flow.ts';
import { acquireRunLock } from './lock.ts';
import type { LockManagerLike } from './lock.ts';
import { CARD_WIDTH, cardPlacement, estimateWidth, layoutRoofLabels, roofLabelFontPx, tooltipPlacement } from './map-layout.ts';
import type { PlacedRoofLabel } from './map-layout.ts';
import { hitTest, pickDistrict, ticketReach } from './map-hit.ts';
import type { Hit, MapTargets } from './map-hit.ts';
import { districtAnchor, districtBoxes, districtLabelRects, roofBoxes, stationAnchor, stationBoxes } from './map-state.ts';
import { createMapView } from './map-view.ts';
import { openMiniWindow, supportsMiniWindow } from './mini-window.ts';
import type { MiniWindow } from './mini-window.ts';
import type { MapView } from './map-view.ts';
import { wholeMoney } from './money.ts';
import { orderHoverText } from './names.ts';
import { nextNoteDistrict, noteDistrictFor } from './note.ts';
import { freshSince, seenOf } from './notices.ts';
import { failureContext, failureText, hintText } from './reasons.ts';
import { affordablePadFleet, roofLabelLines } from './roofs.ts';
import { createSavePanelFlow } from './save-panel-flow.ts';
import type { SavePanelView } from './save-panel-model.ts';
import { activePeak, clockText, dayFraction, dayNumber } from './schedule.ts';
import { OFFICE_STARTER_FLEET_PRICE, buildTag } from './tags.ts';
import { orderSpot, sameSpot, tipSpot, tipTarget } from './tip-anchor.ts';
import type { TipSpot } from './tip-anchor.ts';
import { TUTORIAL_BASICS, completeTutorialTopic, createTutorialView, parseTutorialProgress, seedTutorialProgress } from './tutorial.ts';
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
  challengeAvailable,
  challengePanel,
  challengeRecords,
  cityTravel,
  dayEndOpen,
  dispatcherOpen,
  districtAnchors,
  endingOpen,
  forecastReviewAvailable,
  forecastOptionsVisible,
  forecastSheet,
  guideOpen,
  mapFailed,
  mapFocus,
  mapPickerOpen,
  menuOpen,
  miniWindowAvailable,
  noteDistrict,
  officeRoofPreview,
  operatingWeekOpen,
  pickingDistrict,
  procurementOpen,
  roofForecast,
  serviceOpen,
  roofLabels,
  run,
  savePanel,
  selected,
  soundOn,
  activityDistrict,
  summaryPhase,
  toast,
  tooltip,
  tutorialView,
  uiData,
  upgradesOpen,
  windowView,
  windowViewFor,
} from './state.ts';
import type { DistrictAnchor, Speed, StationAnchor, TooltipInfo } from './state.ts';
import { computeUiData } from './view-model.ts';
import type { UiData, UiView } from './view-model.ts';

/** 界面数据最多这么久算一次，毫秒。每秒不超过十次。 */
export const UI_INTERVAL_MS = 100;
/** 系统提示显示多久，毫秒。 */
export const TOAST_MS = 3500;
/** 高峰小结的小票送出之后露出多久，毫秒，不点就收起。 */
export const PEEK_MS = 15_000;
/** 小票边上的派单名次只标前几位。 */
export const RANK_LIMIT = 5;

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
}

declare global {
  interface Window {
    __sky?: SkyDebug;
  }
}

export interface GameElements {
  readonly canvas: HTMLCanvasElement;
  readonly hud: HTMLElement;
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
  const query = new URLSearchParams(search);
  const fromCheckpoint = query.get('fromCheckpoint') === '1';
  const requestedCareer = careerFromSearch(search);
  query.delete('fromCheckpoint');
  query.delete('career');
  const params = parseGameParams(query.toString());

  // ---- 窗口和镜头 ----
  // 镜头框住已经显示的片区，没有平移和缩放的操作。片区第一次显示时镜头拉远，每帧挪一点，贴着地图的界面物件跟着挪。
  // 窗口大小变了，镜头立刻换，静态层等大小定下来再重新烘焙一次（map-view.ts）
  let width = 0;
  let height = 0;
  let dpr = 1;
  let map: MapView | null = null;

  function fit(): void {
    const view = windowViewFor(window.innerWidth, window.innerHeight);
    windowView.value = view;
    hud.style.setProperty('--s', String(view.scale));
    width = view.width;
    height = view.height;
    dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    map?.resize({ width, height, dpr, uiScale: view.scale });
  }
  window.addEventListener('resize', () => {
    fit();
    if (state !== null && map !== null) {
      // 镜头变了，贴着地图上东西的界面物件跟着挪
      syncAnchors();
      renderFrame();
    }
  });

  // ---- 同一个浏览器里只有一个页面运行 ----
  let state: SimState | null = null;
  const lock = await acquireRunLock((navigator as { locks?: LockManagerLike }).locks);
  if (lock === 'taken') {
    blocked.value = true;
    fit();
    return;
  }

  // ---- 读档 ----
  // 存档放在 IndexedDB 里，打不开时退回 localStorage。第一次用 IndexedDB 时，localStorage 里已有的存档会被复制过去
  const opened = await openGameStore({ indexedDb: pickIndexedDb(), storage: pickStorage(), nowMs: Date.now() });
  const store: KeyValueStore = opened.store;
  const namespace = params.debug ? DEBUG_NAMESPACE : undefined;
  const requested = cityFromSearch(query.toString());
  const challengeId = query.get('challenge');
  const requestedStage = CHALLENGES.find((stage) => stage.id === challengeId);
  const records = await readChallengeRecords(store, namespace);
  const challenge = requestedStage !== undefined && challengeUnlocked(records, requestedStage.id) && await canEnterChallenge(store, namespace)
    ? createChallenge(requestedStage.id)
    : null;
  const stage = challenge?.definition;
  const nextStage = stage === undefined ? undefined : CHALLENGES[CHALLENGES.findIndex((item) => item.id === stage.id) + 1];
  const career = challenge === null
    ? await bootCity(store, Date.now(), params.seed ?? randomSeed(Math.random), requested, namespace, fromCheckpoint, requestedCareer) : null;
  const city = stage?.city ?? career?.city ?? 'original';
  const activeCareer = career?.slot ?? requestedCareer ?? await lastCareerSlot(store, requested, namespace).catch(() => 1 as const);
  const booted = career?.booted;
  const waterTownReached = career?.waterTownReached ?? false;
  const originalCompleted = career?.originalCompleted ?? false;
  cityTravel.value = { current: city, waterTownReached };
  if (booted?.savedStep != null) await rememberCareer(store, city, activeCareer, namespace).catch(() => undefined);
  if (challengeId !== null) {
    const url = challengeUrl(window.location.href, stage?.id ?? null, challenge === null ? city : requested, activeCareer);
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
  const prefPrefix = `${namespace ?? 'sky-delivery.'}ui.`;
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
  let sharedBasics: readonly TutorialTopicId[] = TUTORIAL_BASICS.filter((id) => (city === 'waterTown' && originalCompleted) || (Array.isArray(sharedGuide) && sharedGuide.includes(id)));
  let guideProgress = seedTutorialProgress(game, previousGuide, sharedBasics, booted?.savedStep != null || game.step >= DAY_STEPS);
  const automatic = readPreference(automaticKey);
  if (typeof automatic === 'boolean') guideProgress = { ...guideProgress, enabled: automatic };
  let focusedTopic: TutorialTopicId | null = null;
  forecastOptionsVisible.value = challenge === null && readPreference(forecastKey) === true;
  actions.toggleForecastOptions = () => {
    if (challenge !== null || uiData.peek()?.forecast == null) return;
    forecastOptionsVisible.value = !forecastOptionsVisible.peek();
    writePreference(forecastKey, forecastOptionsVisible.peek());
    finishTutorial('dataClerk');
  };
  if (stage !== undefined) boardTab.value = ruleSetAt(stage.previewStep % DAY_STEPS);
  challengeRecords.value = records;
  fit();
  // 地图：等字体载入完，生成城市，起 PixiJS，烘焙静态层。这一段要一两秒，界面在地图准备好之后才出现
  const mapView: MapView = await createMapView({ canvas, city, look: params.look ?? 'day', step: stage?.previewStep ?? game.step, view: { width, height, dpr, uiScale: windowView.peek().scale }, modes: districtModes(game) });
  map = mapView;
  if (!mapView.drawn) mapFailed.value = true;
  // 载入期间窗口大小可能变过
  fit();
  // 读到备份的提示、离开期间的进账和删掉效果跟踪的提示，各是一句话，同时有时接在一起显示
  const notes = booted === undefined ? [] : bootNotes(booted);
  if (career?.save === null) notes.push(STR.system.saveFailed);
  if (notes.length > 0) showToast(notes.join(''));

  // ---- 运行循环和自动保存 ----
  let prevX: number[] = game.drones.map((d) => d.x);
  let prevY: number[] = game.drones.map((d) => d.y);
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

  async function recordChallenge(): Promise<boolean> {
    if (challenge === null) return false;
    try {
      await saveChallengeRecord(store, challenge.view(), namespace);
      return true;
    } catch {
      showToast(STR.system.saveFailed);
      return false;
    }
  }
  /** 推进几步：每一步都经过 play，最后一步的前后两个位置记下来给画面插值。帧循环和调试入口都用它。 */
  function advanceSteps(steps: number): void {
    if (challenge !== null && challenge.phase() !== 'running') return;
    for (let i = 0; i < steps; i++) {
      // 只有最后一步的前后两个位置用来插值，前面的步不用记
      if (i === steps - 1) {
        prevX = game.drones.map((d) => d.x);
        prevY = game.drones.map((d) => d.y);
      }
      play.step();
      mapView.recordStep(game);
      if (challenge?.phase() === 'complete') {
        loop.setPaused(true);
        prevX = game.drones.map((d) => d.x);
        prevY = game.drones.map((d) => d.y);
        pendingScore = recordChallenge();
        refreshUi();
        break;
      }
    }
    refreshRanks();
    if (challenge === null) checkNotices();
  }
  const session = createSession({
    store,
    savedStep: booted?.savedStep,
    save: career?.save ?? undefined,
    autosave: career?.save != null,
    loop: { paused: challenge !== null || params.pause, catchUpWhenVisible: challenge === null },
    host: {
      state: () => game,
      advance: advanceSteps,
      // 网页不可见超过一分钟，回来时结算离开期间的进账。核心只管算，界面这里提示
      away(seconds) {
        const record = settleAway(game, seconds);
        if (record !== null) showToast(fmt(STR.system.awayIncome, { amount: record.amount }));
      },
      saved: onSaved,
    },
  });
  const loop = session.loop;

  // ---- 声音：第一次点击或按键之后才出声，每帧按状态的变化放音效，窗口失去焦点时调低 ----
  const audio = createBrowserAudio();
  audio.attach();
  soundOn.value = audio.settings().enabled;
  actions.toggleSound = () => {
    soundOn.value = audio.setSettings({ enabled: !audio.settings().enabled }).enabled;
  };
  // 读档时结算过离开期间的进账、删掉过效果跟踪，状态和存档里的不一样了，让会话记一次改变，过一小会儿就存
  if (booted !== undefined && (booted.away !== null || booted.effectsDropped > 0)) session.noteChange();

  // 换城或读档前摘掉浏览器事件，防止退出时把旧进度写回。
  let attached: Attached | null = null;
  let changingCityOrSave = false;
  let mini: MiniWindow | null = null;
  let openingMini = false;

  // ---- 暂停的几个来源：菜单、展开的高峰小结 ----
  // 玩家自己按的暂停不算在里面。第一个来源出现时记下游戏是不是本来就停着的，最后一个来源放开时按它恢复。
  type HoldReason = 'menu' | 'summary';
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

  // ---- 新出现的小结、日结和结局 ----
  // 读档时已有的当作见过，不再弹出。小结从右边送出来，不打断游戏。日结一出现就展开，游戏照常走，点「继续」收起。
  let seen = seenOf(game);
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
      showToast(purchase ? STR.challenge.purchaseClosed : STR.challenge.actionUnavailable);
      return { ok: false };
    }
    const result = play.command(command);
    if (!result.ok) {
      showToast(failureText(result.reason, failureContext(game, command, result.reason)));
      return { ok: false };
    }
    if (buildMode.peek() && buildKind.peek() === 'buildLandingPad' && command.type !== 'readTip') clearRoofForecast();
    session.noteChange();
    refreshRanks();
    switch (command.type) {
      case 'prioritizeOrder': finishTutorial(game.campaign?.opening.done === false ? 'firstOrder' : 'firstRedOrder'); break;
      case 'buildLandingPad': finishTutorial('buildPad'); break;
      case 'openDistrict':
        finishTutorial('openOffice');
        if (city === 'waterTown' && command.district === 1) finishTutorial('waterTown');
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

  function refreshTutorial(data: UiData | null): void {
    if (challenge !== null || data === null) return;
    const available: TutorialTopicId[] = [];
    if (data.padBuild !== null) available.push('buildPad');
    if (data.procurement !== null) available.push('procurement');
    if (data.dispatcher !== null) available.push('dispatchPlan');
    if (data.operatingWeek !== null) available.push('operatingWeek');
    if (data.businessPanel !== null) available.push('business');
    if (data.districtActivities !== null) available.push('activities');
    switch (focusedTopic) {
      case 'buildPad': if (!buildMode.peek() || buildKind.peek() !== 'buildLandingPad') focusedTopic = null; break;
      case 'procurement': if (!procurementOpen.peek()) focusedTopic = null; break;
      case 'dispatchPlan': if (!dispatcherOpen.peek()) focusedTopic = null; break;
      case 'operatingWeek': if (!operatingWeekOpen.peek()) focusedTopic = null; break;
      case 'business': if (!businessOpen.peek()) focusedTopic = null; break;
      case 'activities': if (activityDistrict.peek() === null) focusedTopic = null; break;
    }
    tutorialView.value = createTutorialView(game, guideProgress, focusedTopic, available);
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
    if (focusedTopic === 'buildPad') focusTutorial(null);
    clearRoofForecast();
    updateRoofLabels();
  }
  actions.cancelBuild = cancelBuild;

  actions.clickBuild = (kind = 'buildStation', district = null) => {
    if (buildMode.peek() && buildKind.peek() === kind && buildDistrict.peek() === district) {
      cancelBuild();
      return;
    }
    const d = uiData.peek();
    if (d === null) return;
    if (district !== null) {
      const office = kind === 'buildStation' && district === 1 && d.officeSetup?.kind === 'roof';
      const market = kind === 'buildStation' && district === DISTRICT_SOUTH_MARKET && d.southMarketSetup !== null;
      const east = kind === 'buildStation' && district === DISTRICT_EAST_STATION && d.eastStationSetup !== null;
      const campus = kind === 'buildLandingPad' && d.note.campusFleet?.action?.kind === 'roof';
      if (d.note.district !== district || (!office && !market && !east && !campus)) return;
    }
    if (kind === 'extendStation') {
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
    buildMode.value = true;
    serviceOpen.value = false;
    upgradesOpen.value = false;
    businessOpen.value = false;
    procurementOpen.value = false;
    dispatcherOpen.value = false;
    operatingWeekOpen.value = false;
    activityDistrict.value = null;
    if (kind === 'buildLandingPad') focusTutorial('buildPad');
    if (d.southMarketShown && kind === 'buildStation') actions.focusMapDistrict(district);
    updateRoofLabels();
  };

  const stationCommand = (type: 'buyBay' | 'buyDrone'): void => {
    const station = selected.peek();
    if (station === null) {
      showToast(hintText('noStationSelected'));
      return;
    }
    execute({ type, station });
  };
  actions.clickAddBay = () => stationCommand('buyBay');
  actions.clickAddDrone = () => stationCommand('buyDrone');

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

  actions.openDispatchSettings = (tab) => {
    const data = uiData.peek();
    if (challenge !== null || data?.board == null || (tab === 'plan' && data.dispatcher === null)) return;
    if (menuOpen.peek()) actions.closeMenu();
    if (tab === 'plan') {
      if (!dispatcherOpen.peek()) actions.clickDispatcher();
    } else {
      if (!dispatcherOpen.peek()) boardTab.value = null;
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
      if (document.visibilityState === 'hidden') session.hide(Date.now());
      attached = attachBrowser(frameEnv(), session);
    }).then((view) => {
      mini = view;
      actions.closeMenu();
      if (attached === null) return;
      attached.detach();
      session.show(Date.now());
      attached = attachBrowser(frameEnv(), session);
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
    if (card.refund.what === 'station') selected.value = null;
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

  // 菜单和展开的小结开着的时候游戏是停着的，点「继续」才能接着走，所以暂停和速度不响应
  actions.togglePause = () => {
    if (holds.size > 0 || (challenge !== null && challenge.phase() !== 'running')) return;
    loop.togglePause();
    syncRun();
    finishTutorial('clock');
  };
  actions.setSpeed = (speed: Speed) => {
    if (holds.size > 0 || (challenge !== null && challenge.phase() !== 'running')) return;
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
  function closeMenu(stayPaused = false): void {
    if (changingCityOrSave || savePanel.peek()?.busy) return;
    menuSaveRequest++;
    mapPickerOpen.value = false;
    guideOpen.value = false;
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
    const other = city === 'original' ? 'waterTown' : 'original';
    const catalog = (target: typeof city) => readCareerCatalog(store, target, namespace).catch(() => null);
    void Promise.all([catalog(city), catalog(other)]).then(([here, there]) => {
      if (request !== menuSaveRequest || !mapPickerOpen.peek()) return;
      const label = (slot: CareerSlot, name?: string) => name || fmt(STR.savePanel.career.slot, { slot });
      const progress = { [city]: { day: dayNumber(game.step), clock: clockText(game.step),
        name: label(activeCareer, here?.slots.find((entry) => entry.slot === activeCareer)?.name) } };
      const archive = there?.slots.find((entry) => entry.slot === there.last && entry.step !== null)
        ?? there?.slots.find((entry) => entry.step !== null);
      if (archive?.step != null) progress[other] = { day: dayNumber(archive.step), clock: clockText(archive.step), name: label(archive.slot, archive.name) };
      cityTravel.value = { current: city, waterTownReached, progress };
    });
  };
  actions.closeMapPicker = () => {
    menuSaveRequest++;
    mapPickerOpen.value = false;
  };
  actions.openGuide = () => {
    if (challenge !== null || mapPickerOpen.peek() || savePanel.peek() !== null) return;
    if (!menuOpen.peek()) actions.openMenu();
    menuSaveRequest++;
    guideOpen.value = true;
  };
  actions.closeGuide = () => { guideOpen.value = false; };
  async function prepareSaveChange(saveCurrent: boolean): Promise<boolean> {
    if (career?.save == null) {
      showToast(STR.system.saveFailed);
      return false;
    }
    attached?.detach();
    attached = null;
    if (saveCurrent) session.close(Date.now());
    await session.flush();
    if (!saveCurrent || lastSaveOk !== false) return true;
    attached = attachBrowser(frameEnv(), session);
    return false;
  }
  const canVisitWaterTown = () => city === 'waterTown' || waterTownReached || game.campaign?.ending != null;
  const saveFlow = createSavePanelFlow({
    city, career: activeCareer, game, store, namespace,
    now: Date.now,
    waterTownUnlocked: canVisitWaterTown,
    freshState: (target) => newCampaign(randomSeed(Math.random), target),
    currentAuto: () => ({ auto: lastAutoSave, status: lastSaveOk === false ? 'failed' : lastAutoSave === null ? 'none' : 'saved' }),
    saveNow: () => session.saveNow(Date.now()),
    async prepareReplacement(saveCurrent) {
      if (changingCityOrSave) return false;
      changingCityOrSave = true;
      if (await prepareSaveChange(saveCurrent)) return true;
      changingCityOrSave = false;
      return false;
    },
    resumeAfterFailure() {
      attached = attachBrowser(frameEnv(), session);
      changingCityOrSave = false;
    },
    enterCity(target, slot) {
      const url = careerUrl(window.location.href, target, slot);
      url.searchParams.set('fromCheckpoint', '1');
      window.location.replace(url);
    },
    continueCity: (target, slot) => actions.switchCity(target, slot),
    copyCode: copyText,
  });
  function openCareerPanel(mode: SavePanelView['mode']): void {
    if (challenge === null && menuOpen.peek() && !guideOpen.peek() && !mapPickerOpen.peek() && !changingCityOrSave) saveFlow.open(mode);
  }
  actions.openSavePanel = () => openCareerPanel('saves');
  actions.openNewGame = () => openCareerPanel('new');
  actions.closeSavePanel = saveFlow.close;
  actions.runSavePanel = (command) => {
    if (changingCityOrSave) return;
    if (command.type === 'write' && career?.save == null) {
      showToast(STR.system.saveFailed);
      return;
    }
    saveFlow.command(command);
  };
  actions.openChallenge = (id) => {
    if (changingCityOrSave || !challengeAvailable.peek() || !challengeUnlocked(records, id)) return;
    changingCityOrSave = true;
    void (async () => {
      if (await prepareSaveChange(true)) {
        window.location.assign(challengeUrl(window.location.href, id, city, activeCareer));
      } else {
        changingCityOrSave = false;
      }
    })();
  };
  actions.startChallenge = () => {
    if (challenge?.phase() !== 'setup' || holds.size > 0) return;
    cancelBuild();
    if (stage?.id !== 'plaza-relay') actions.focusChallengeDistrict(null);
    challenge.start();
    prevX = game.drones.map((d) => d.x);
    prevY = game.drones.map((d) => d.y);
    mapView.recordStep(game);
    refreshRanks();
    upgradesOpen.value = false;
    dispatcherOpen.value = false;
    loop.setPaused(false);
    refreshUi();
  };
  actions.planChallenge = (peak) => {
    if (challenge?.phase() === 'complete' || (stage?.id !== 'double-peak' && stage?.id !== 'plaza-relay')) return;
    if (stage.id === 'double-peak') actions.clickBoardTab(peak);
    boardOpen.value = true;
    refreshUi();
  };
  actions.focusAirspace = () => {
    const airspace = challengePanel.peek()?.airspace;
    if (airspace == null || !mapView.drawn) return;
    const office = game.world.districts.findIndex((district) => district.id === 'office');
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
    if (challenge === null || !challenge.prioritizeMealBatch(batchNumber)) {
      showToast(STR.challenge.mealPriorityUnavailable);
      return;
    }
    refreshRanks();
    refreshUi();
  };
  function leaveChallenge(action: 'retry' | 'next' | 'return'): void {
    if (challenge === null || changingCityOrSave) return;
    if (action === 'next' && (nextStage === undefined || !challenge.view().passed)) return;
    changingCityOrSave = true;
    loop.setPaused(true);
    void (async () => {
      const saved = await pendingScore;
      if (action === 'retry') window.location.reload();
      else if (action === 'next' && nextStage !== undefined) {
        if (saved === true || await recordChallenge()) {
          window.location.replace(challengeUrl(window.location.href, nextStage.id));
        } else {
          changingCityOrSave = false;
        }
      } else window.location.replace(challengeUrl(window.location.href, null));
    })();
  }
  actions.retryChallenge = () => leaveChallenge('retry');
  actions.nextChallenge = () => leaveChallenge('next');
  actions.returnFromChallenge = () => leaveChallenge('return');
  actions.switchCity = (target, slot) => {
    if (challenge !== null || changingCityOrSave || (target === city && (slot === undefined || slot === activeCareer))) return;
    if (target === 'waterTown' && !canVisitWaterTown()) return;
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
        attached = attachBrowser(frameEnv(), session);
        changingCityOrSave = false;
        return;
      }
      window.location.assign(slot === undefined ? cityUrl(window.location.href, target) : careerUrl(window.location.href, target, slot));
    })();
  };
  actions.quit = () => {
    if (challenge !== null || changingCityOrSave) return;
    void (async () => {
      session.close(Date.now());
      await session.flush();
      // 保存失败时 onSaved 已经提示过，这里不再说「已存档」。退出之后游戏停着
      closeMenu(true);
      if (lastSaveOk !== false) showToast(STR.system.saved);
    })();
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

  function selectStation(id: number | null): void {
    selected.value = id;
    updateAnchor();
    if (id !== null) {
      finishTutorial('canAddBay');
      const busy = game.campaign?.tips.find((tip) => tip.id === 'gateBusy');
      if (busy?.station === id) finishTutorial('gateBusy');
    }
  }
  actions.closeStation = () => {
    if (buildMode.peek() && buildKind.peek() === 'extendStation') cancelBuild();
    selectStation(null);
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

  actions.clickOpenDistrict = (district) => {
    const result = execute({ type: 'openDistrict', district });
    if (result.ok) {
      if (city === 'original' && (district === 1 || district === DISTRICT_SOUTH_MARKET || district === DISTRICT_EAST_STATION)) noteDistrict.value = district;
      refreshUi();
      showToast(fmt(STR.system.districtOpened, { district: districtName(district as DistrictIndex, city) }));
    }
  };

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
  // 「打开调度台」：小票收起，白板展开。游戏仍然停着，玩家换完卡再自己继续
  actions.clickSummaryBoard = () => {
    if (summaryPhase.peek() !== 'open') return;
    summaryPhase.value = 'closed';
    actions.openDispatchSettings('manual');
    release('summary', true);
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
  };
  actions.clickDayEndInspectOffice = () => {
    const office = uiData.peek()?.dayEnd?.officeReview;
    if (!dayEndOpen.peek() || office === null || office === undefined) return;
    noteDistrict.value = office.district;
    actions.clickDayEndContinue();
    refreshUi();
  };
  actions.clickEnding = () => {
    endingOpen.value = false;
  };
  actions.openEnding = () => {
    if (uiData.peek()?.ending == null) return;
    serviceOpen.value = false;
    dayEndOpen.value = false;
    endingOpen.value = true;
  };
  actions.clickEndingBreakfast = () => {
    if (!endingOpen.peek() || endingBreakfastTrial(game) === null) return;
    endingOpen.value = false;
    openBusinessPanel(BREAKFAST_LINE);
  };

  // ---- 界面数据：每秒最多算十次 ----
  let lastUiAt = Number.NEGATIVE_INFINITY;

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
  function syncTipSpot(nowSteps: number): void {
    const guide = tutorialView.peek();
    const id = guide?.notice?.id ?? guide?.coach?.id;
    const target = id === undefined ? null : tipTarget(id);
    let next: TipSpot | null = null;
    if (target !== null && target.kind === 'order') {
      const board = mapView.board;
      const camera = mapView.camera();
      const stations = targets.stations.map((b) => worldRectToScreen(board, camera, b.rect));
      const isUrgent = (order: number): boolean => {
        const o = orderById(game, order);
        return o !== undefined && ticketState(Math.max(0, nowSteps - o.tOrder), orderPromiseSteps(o)) !== 'ok';
      };
      next = orderSpot(mapView.ticketPoints(), camera, target.urgent, isUrgent, stations, mapTextObstacles());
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

  /** 候选屋顶的标注避开调度台和选址说明。 */
  function boardObstacles(): Rect[] {
    return [...hud.querySelectorAll('[data-part="board"], [data-part="pad-forecast"], [data-part="office-preparation"], [data-part="open-tag-1"]')].flatMap((element) => {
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
    const officeBuild = !preview && buildKind.peek() === 'buildStation' && buildDistrict.peek() === 1;
    const localBuild = !preview && buildKind.peek() === 'buildStation' && (buildDistrict.peek() === DISTRICT_SOUTH_MARKET || buildDistrict.peek() === DISTRICT_EAST_STATION);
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
        }
        if (stage?.id === 'water-market') {
          lines.splice(1, 0, fmt(STR.challenge.padFleet, { count: affordablePadFleet(c, game.campaign?.money ?? 0) }));
        }
        const quality = assessment !== null && assessment !== 'running' ? assessment.find((item) => item.roof === c.roof)?.quality : undefined;
        if (quality === 'better' || quality === 'middle' || quality === 'worse') lines.push(STR.hud.pad.quality[quality]);
        return [{ roof: b.roof, box: worldRectToScreen(board, camera, b.rect), lines, ok: preview || c.ok }];
      });
      const stations = stationBoxes(game, mapView.roofs).map((b) => worldRectToScreen(board, camera, b.rect));
      next = layoutRoofLabels(inputs, [...stations, ...boardObstacles()], labelBounds(), roofLabelFontPx(windowView.peek().scale), mapTextObstacles());
    }
    if (!sameRoofLabels(roofLabels.peek(), next)) roofLabels.value = next;
  }

  /** 镜头动了：贴着地图上东西的界面物件（选中站的小卡、开通价签、候选屋顶的文字）按现在的镜头重新定位。 */
  function syncAnchors(): void {
    updateAnchor();
    updateDistrictAnchors(uiData.peek());
    updateRoofLabels();
  }

  function currentView(): UiView {
    return {
      noteDistrict: noteDistrict.peek(),
      boardPeak: boardTab.peek(),
      boardActivePeak: stage !== undefined && game.step === stage.startStep ? ruleSetAt(stage.previewStep % DAY_STEPS) : undefined,
      dayEndOpen: dayEndOpen.peek(),
      reportOpen: serviceOpen.peek(),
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
      uiData.value = {
        ...data,
        day: 1,
        clock: clockText(step, dayEnd),
        dayFraction: dayEnd ? 1 : dayFraction(step),
        peak: dayEnd ? null : activePeak(step),
        earned: wholeMoney(view.earned),
        forecast: null,
        padBuild: pad !== null && roofs.length > 0
          ? { ...pad, candidates: roofs, tag: buildTag(game, roofs, 'buildLandingPad') }
          : null,
      };
      challengePanel.value = {
        ...view,
        stations: game.stations.length,
        drones: game.drones.length,
        mealOrdinaryPending: view.id === 'meal-rush'
          ? game.pending.filter((id) => orderById(game, id)?.line === -1).length
          : null,
      };
    }
    challengeAvailable.value = challenge === null && (originalCompleted || (city === 'original' && game.campaign?.ending != null));
    refreshTutorial(data);
    if (officeRoofPreview.peek() && officeRoofs(data).length === 0) officeRoofPreview.value = false;
    const id = selected.peek();
    if (id !== null && data !== null && !data.stations.some((s) => s.id === id)) selected.value = null; // 选中的站退回了
    syncRun();
    updateAnchor();
    updateDistrictAnchors(data);
    updateRoofLabels();
  }

  // ---- 地图 ----
  let pointer: { x: number; y: number } | null = null;
  let cursor = 'default';
  /** 点击和悬停要看的东西，每帧换新：站、选屋顶时的候选屋顶、票杆上的小票。 */
  let targets: MapTargets = { stations: [], roofs: [], tickets: [] };
  let airspaceCamera: ReturnType<MapView['camera']> | null = null;

  function updateAirspaceMap(): void {
    const airspace = challengePanel.peek()?.airspace;
    const previous = airspaceMap.peek();
    if (airspace == null || airspace.phase === 'cleared' || !mapView.drawn) {
      if (previous !== null) airspaceMap.value = null;
      return;
    }
    const camera = mapView.camera();
    if (previous?.phase === airspace.phase && camera === airspaceCamera) return;
    airspaceCamera = camera;
    const { x0, y0, x1, y1 } = airspace.area;
    const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as const;
    airspaceMap.value = {
      phase: airspace.phase,
      outline: corners.map(([x, y]) => worldToScreen(mapView.board, camera, x, y)),
    };
  }

  function sameTooltip(a: TooltipInfo | null, b: TooltipInfo | null): boolean {
    if (a === null || b === null) return a === b;
    return a.left === b.left && a.top === b.top && a.text === b.text && a.px === b.px;
  }

  function renderFrame(): void {
    const modes = districtModes(game);
    // 镜头先挪到这一帧的位置：点选、悬停和界面物件的位置都按这一帧的镜头算，挪动期间也不停在旧位置
    if (mapView.moveCamera(modes)) syncAnchors();
    const focused = mapView.focusedDistrict();
    if (mapFocus.peek() !== focused) mapFocus.value = focused;
    if (challenge !== null) updateAirspaceMap();
    const alpha = loop.alpha();
    const nowSteps = challenge?.phase() === 'setup' ? challenge.definition.previewStep : Math.max(0, game.step - 1) + alpha;
    const building = buildMode.peek();
    const candidates = activeBuildCandidates();
    targets = { stations: stationBoxes(game, mapView.roofs), roofs: roofBoxes(candidates, mapView.roofs), tickets: mapView.ticketPoints() };
    const surface = mapView.surface();
    // 选中站的小卡盖着的地方：等降落的字不摆在那里
    const reserved: Rect[] = [];
    const at = anchor.peek();
    if (selected.peek() !== null && at !== null && !building) {
      const view = windowView.peek();
      const height = cardHeight.peek();
      const place = cardPlacement(at, view.width, view.height, view.scale, height, upgradesOpen.peek());
      const w = CARD_WIDTH * view.scale;
      reserved.push({ x: place.flip ? place.left - w : place.left, y: place.top, w, h: height * view.scale });
    }
    // 小票的位置是上一帧画出来的，鼠标和它差一帧，看不出来
    const hover: Hit | null = pointer === null ? null : hitTest(surface, targets, pointer.x, pointer.y, building, ticketReach(surface.camera));
    mapView.draw({
      state: game,
      alpha,
      prevX,
      prevY,
      nowSteps,
      ranks,
      rankLimit: RANK_LIMIT,
      districts: modes,
      selected: selected.peek(),
      roofs: candidates.map((c) => ({ roof: c.roof, hovered: hover !== null && hover.kind === 'roof' && hover.roof === c.roof, ok: c.ok })),
      reserved,
    });
    mini?.draw(canvas);
    if (challenge === null) syncTipSpot(nowSteps);
    // 鼠标停在小票上：旁边显示「楼名，菜名，等了几秒」
    let tip: TooltipInfo | null = null;
    if (hover !== null && hover.kind === 'ticket' && pointer !== null) {
      const order = orderById(game, hover.orderId);
      if (order !== undefined) {
        const text = orderHoverText(order, nowSteps, city);
        const px = Math.max(12, Math.min(16, 16 * windowView.peek().scale));
        const at = tooltipPlacement(pointer, width, height, estimateWidth(text, px) + 16, px * 1.4 + 10);
        tip = { left: at.left, top: at.top, text, px };
      }
    }
    if (!sameTooltip(tooltip.peek(), tip)) tooltip.value = tip;
    const wanted = hover === null || (challenge !== null && hover.kind === 'ticket') ? 'default' : 'pointer';
    if (wanted !== cursor) {
      cursor = wanted;
      canvas.style.cursor = wanted;
    }
  }

  function onFrame(nowMs: number): void {
    if (nowMs - lastUiAt >= UI_INTERVAL_MS) {
      lastUiAt = nowMs;
      refreshUi();
    }
    renderFrame();
    audio.observe(game);
  }

  // ---- 鼠标 ----
  function canvasPoint(event: MouseEvent): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  canvas.addEventListener('pointermove', (event) => {
    pointer = canvasPoint(event);
  });
  canvas.addEventListener('pointerleave', () => {
    pointer = null;
  });
  canvas.addEventListener('click', (event) => {
    if (savePanel.peek() !== null || changingCityOrSave) return;
    // 点白板外面：先把展开的调度台收起，这一下点击不再做别的
    if (boardOpen.peek()) {
      boardOpen.value = false;
      pickingDistrict.value = false;
      return;
    }
    const at = canvasPoint(event);
    const surface = mapView.surface();
    const hit = hitTest(surface, targets, at.x, at.y, buildMode.peek(), ticketReach(surface.camera));
    if (hit === null) {
      // 点在已开通的片区里：片区纸条换成这个片区
      const district = buildMode.peek() ? null : pickDistrict(surface, districtBoxes(game), at.x, at.y);
      if (district !== null) noteDistrict.value = district;
      return;
    }
    if (hit.kind === 'roof') {
      const type = buildKind.peek();
      const station = selected.peek();
      const command: Command | null = type === 'extendStation'
        ? station === null ? null : { type, station, roof: hit.roof }
        : { type, roof: hit.roof };
      if (command === null) return;
      const result = execute(command);
      if (result.ok) {
        const scoped = type === 'buildStation' && buildDistrict.peek() !== null;
        cancelBuild();
        selected.value = result.id; // 小卡在下一次算界面数据时出现，不为这一次点击多算一次
        if (scoped) refreshUi();
      }
    } else if (hit.kind === 'station') {
      selectStation(selected.peek() === hit.id ? null : hit.id);
    } else {
      if (challenge !== null) return;
      const result = execute({ type: 'prioritizeOrder', order: hit.orderId });
      // 玩家照着便签点了订单，便签说的事已经做了：标成已读，免得它一直挡在后面几张便签前面
      const tip = uiData.peek()?.tip;
      if (result.ok && tip !== undefined && tip !== null && (tip.id === 'firstOrder' || tip.id === 'firstRedOrder')) {
        execute({ type: 'readTip', tip: tip.id });
      }
    }
  });

  /** 右键和 Esc：一层一层取消，菜单，日结和小结（等于点「继续」），推演单，选片区，选屋顶，改装面板，调度台，选中的站。 */
  function cancelOne(): void {
    const panel = savePanel.peek();
    if (panel?.preview != null) actions.runSavePanel({ type: 'cancelImport' });
    else if (panel?.code != null) actions.runSavePanel({ type: 'closeExport' });
    else if (panel !== null) actions.closeSavePanel();
    else if (mapPickerOpen.peek()) actions.closeMapPicker();
    else if (guideOpen.peek()) actions.closeGuide();
    else if (menuOpen.peek()) actions.closeMenu();
    else if (endingOpen.peek()) actions.clickEnding();
    else if (dayEndOpen.peek()) actions.clickDayEndContinue();
    else if (summaryPhase.peek() === 'open') actions.clickSummaryContinue();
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
  }
  canvas.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    cancelOne();
  });

  // ---- 键盘：空格暂停，数字键 1、2、3 换速度，Esc 取消 ----
  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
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

  // ---- 接上浏览器的帧循环：每帧先推进，再画 ----
  const env = browserEnv();
  function frameEnv(): BrowserEnv {
    const popup = mini?.window;
    const clock = popup === undefined ? env.requestAnimationFrame
      : (callback: (timestampMs: number) => void) => popup.requestAnimationFrame(() => callback(performance.now()));
    return {
      ...env,
      document: popup === undefined ? env.document : {
        get visibilityState() { return 'visible'; },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      cancelAnimationFrame: popup === undefined ? env.cancelAnimationFrame : (handle) => popup.cancelAnimationFrame(handle),
      requestAnimationFrame: (callback) => clock((timestampMs) => {
        try {
          callback(timestampMs);
        } finally {
          onFrame(timestampMs);
        }
      }),
    };
  }
  syncRun();
  refreshUi();
  renderFrame();
  miniWindowAvailable.value = challenge === null && supportsMiniWindow() && mapView.drawn;
  attached = attachBrowser(frameEnv(), session);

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
      stats: () => ({ ...mapView.stats(), width, height, dpr, scale: mapView.camera().scale, moving: mapView.moving() ? 1 : 0, drawn: mapView.drawn ? 1 : 0, cityMs: mapView.boot.cityMs, createMs: mapView.boot.createMs }),
      pad: (total) => {
        if (!('drop' in play)) return 0;
        play.drop(); // 副本里没有这些飞机，这一场不再对照
        const added = padDrones(game, total);
        session.noteChange();
        return added;
      },
      json: () => JSON.stringify(game),
      advance: (seconds) => {
        advanceSteps(Math.max(0, Math.round(seconds * 10)));
        session.noteChange();
        return game.step;
      },
      hold: (n) => {
        if (!('drop' in play)) return 0;
        play.drop();
        const done = forceHolding(game, n);
        session.noteChange();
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
        return record.amount;
      },
      unlock: (key) => {
        if (challenge !== null) return false;
        if (!(UNLOCK_KEYS as readonly string[]).includes(key)) return false;
        const opened = unlock(game, key as UnlockKey);
        if (opened) session.noteChange();
        return opened;
      },
    };
  }
}
