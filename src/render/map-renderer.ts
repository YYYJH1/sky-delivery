// 地图的 PixiJS 渲染：输入是核心的状态（只读）和视图设置，输出是画面。不依赖界面层（src/ui），游戏页面（index.html）用它。
//
// 分两层：
// - 静态层：片区底色、街道和街区、屋顶和屋顶物件、树、河、桥、片区名。载入时用 Canvas 2D 画一次，烘焙成纹理（bake.ts、static-layers.ts），
//   每种状态一套。整张地图放进窗口时分片区烘焙，片区的显示状态只换透明度。窗口大小变了、烘焙倍率跟着变时才重新烘焙，平时每帧不烘焙。
//   昼夜渐变时两种状态的静态层叠在一起按比例混合，下一种状态在要用之前就一层一层提前烘焙好，烘焙好的纹理留着复用（setBlend、warmAhead）。
// - 动态层：每帧更新的精灵和对象池：站点和停机位，起降口的环（围着屋顶上的起降圈），数据员（站在编号最小的站的屋顶上），选中的站，候选屋顶，店的门面和票杆上的小票，飞机和影子，航线（一个网格一次绘制），
//   等起飞的飞机和它的短线，送餐目的地，送达和退单的记号，等降落的圈，等起飞和等降落的架数，地面配送（车能走的路段，车库和收货点的小标记，车），充电站（小平台，充电和排队的飞机，充电的标记），雨。动态层的画法（色板）不渐变：渐变过半时从一种状态换到另一种，
//   两种色板混合出来的墨色和纸色会撞在一起，字和飞机的轮廓就看不清了。
// 航线回放：动态层之上、雨之下还有一层，把地图压暗，再把一场高峰的各趟航线和取消订单的小叉叠上去（route-overlay.ts），跟着镜头一起移动和缩放。
// 没有给回看的数据时整层不显示，不占绘制。
// 画板是屏幕朝向的：世界坐标先转一个固定的角度再摆放（geometry.ts），所以排线永远是 45°。镜头（camera.ts）把画板缩放平移到窗口里，
// 缩放只作用在整个画板上，不影响烘焙。镜头缩放比 1 小时，会动的东西和字按 camera.ts 的 markerUnits 放大一些，才看得清。镜头在片区第一次显示时拉远，
// 拉远的过程中静态层的纹理按旧倍率随镜头缩放，挪完才按新倍率重新烘焙（setCamera、prepareMove、refreshStatic）。
import { Application, Container, Sprite, Text, Texture, Ticker, TilingSprite } from 'pixi.js';
import type { BLEND_MODES } from 'pixi.js';
import { BASE_COLORS, MAP_STATION_COLOR_NAMES } from '../content/palette.ts';
import { STR, fmt, stationNumeral } from '../content/strings.ts';
import { DROP_STEPS, DroneState, LAND_STEPS, PICK_STEPS, STEPS_PER_SECOND, TAKEOFF_STEPS, droneLowBatteryLine, fleetActionSteps, groundDutyStation, isLandingPad, orderById } from '../core/index.ts';
import type { Drone, SimState } from '../core/index.ts';
import { grainTile } from './bake.ts';
import { bakeScaleFor, boardToScreen, markerUnits, screenToBoard, visibleBoardRect } from './camera.ts';
import type { Camera, MarkerUnits } from './camera.ts';
import type { City, ShopFront, StationRoof } from './city-types.ts';
import type { StaffRole } from './draw/objects.ts';
import { assignDistricts } from './districts.ts';
import type { DistrictMode } from './districts.ts';
import { dominantLook } from './daynight.ts';
import type { LookBlend } from './daynight.ts';
import { clipOutside, fromCenter, headingOf, inflate, lerp, moveClear, unionRect } from './geometry.ts';
import type { Board, Rect, Vec } from './geometry.ts';
import { groundDropMarks, groundRoads, groundStationSpots, vehicleFrames } from './ground.ts';
import { CLERK_HEIGHT, CLERK_WIDTH, clerkScale, clerkSpot, gateOuter, landingCircle, slotSize, stationAttendantSpot } from './layout.ts';
import {
  Births,
  DRONE_MS,
  InstallTracker,
  LATE_SCALE,
  QUEUED_MS,
  WARN_SCALE,
  awningPull,
  awningReached,
  coin,
  dropIn,
  fleetPulse,
  gateScale,
  noteAlpha,
  pressScale,
  queuedAlpha,
  ripple,
  roofScale,
  rushRing,
  rushStart,
  rushStation,
  slotScale,
  stampScale,
  stepsToMs,
  warnScale,
  warnSway,
} from './moments.ts';
import type { InstallKind } from './moments.ts';
import { LOOK_NAMES, hexToInt, mapStationColor, mixColor, palFor, themeFor } from './look.ts';
import type { Look, Theme } from './look.ts';
import { districtFootprints, nameWorld, placeNames } from './names.ts';
import type { NameSite, NameWorld } from './names.ts';
import { QuadBatch } from './quads.ts';
import { createRand, mixSeed } from './rng.ts';
import { crossStrokes, revealFraction, revealRuns } from './route-overlay.ts';
import type { RouteFrame, RouteOverlay } from './route-overlay.ts';
import {
  HOLD_OMEGA,
  SlotTracker,
  TrailTracker,
  activeMarks,
  clerkStation,
  destinations,
  eastContactSpot,
  eastTrainActivity,
  firstOrderSince,
  frontDepth,
  frontPoint,
  frontZone,
  gateLevelOf,
  gateTurn,
  holdEase,
  holdingSlots,
  labelSpots,
  mealPackerShop,
  mealPackerSpots,
  mechanicStation,
  nearestStationOf,
  orbitOffset,
  pickLabelSpot,
  placeTickets,
  procurementStation,
  railEnds,
  roofsByIndex,
  specialistStation,
  showsTakeoffWait,
  simplify,
  slideClear,
  slotWorldPositions,
  stackLines,
  staffMark,
  stationAttendantStation,
  stationPaletteIndex,
  stationRoofRect,
  stationRoofSections,
  takeoffCounts,
  waitingTickets,
} from './scene.ts';
import type { LabelAnchor, StaffFrame, StaffId, StaffPoint, TicketPoint } from './scene.ts';
import { MIN_MIX, StaticLayers } from './static-layers.ts';
import type { StaticLayout } from './static-layers.ts';
import { AWNING_REST_SHARE, Atlas, DynamicTextures, RIPPLE_RADIUS, SPIN_FRAMES, TEXTURE_RESOLUTION } from './textures.ts';
import type { FontNames } from './textures.ts';
import { SEAT_SCALE, SEAT_SCALE_CARGO, TransferSeats, candidateSites, chargeMarkSpot, landingProgress, seatPosition, transferRect, transferSites } from './transfer.ts';
import type { TransferSeat } from './transfer.ts';
import { Walkers } from './walk.ts';

// ---- 对象池 ----
class Pool<T extends Container> {
  private readonly items: T[] = [];
  private used = 0;
  private readonly make: () => T;
  private readonly parent: Container;

  constructor(parent: Container, make: () => T) {
    this.parent = parent;
    this.make = make;
  }

  begin(): void {
    this.used = 0;
  }

  next(): T {
    if (this.used === this.items.length) {
      const item = this.make();
      this.parent.addChild(item);
      this.items.push(item);
    }
    const item = this.items[this.used++] as T;
    item.visible = true;
    return item;
  }

  end(): void {
    for (let i = this.used; i < this.items.length; i++) (this.items[i] as T).visible = false;
  }

  get active(): number {
    return this.used;
  }

  destroy(): void {
    for (const item of this.items) item.destroy();
    this.items.length = 0;
  }
}

export interface MapRendererOptions {
  readonly canvas: HTMLCanvasElement;
  /** 画面的逻辑大小，像素。 */
  readonly width: number;
  readonly height: number;
  /** 设备像素比。 */
  readonly resolution: number;
  readonly city: City;
  readonly board: Board;
  /** 镜头：画板怎样放进窗口，窗口大小变了用 setView 换。 */
  readonly camera: Camera;
  /** 画板上字和标签要待在里面的范围，缺省是窗口盖住的那一块画板。 */
  readonly content?: Rect;
  /** 静态层的分法，缺省整块烘焙成一层。 */
  readonly layout?: StaticLayout;
  readonly look: Look;
  readonly fonts: FontNames;
  /** 小字（店名）的字体。 */
  readonly sansFont: string;
  readonly districtName: (district: number) => string;
  /** 店名。没有名字时不写。 */
  readonly shopName: (shop: number) => string | null;
  /** 站点建在哪块候选屋顶上（地图里 roofs 的下标）。没有时用站点的坐标另画一块默认大小的屋顶。 */
  readonly roofOfStation: (state: SimState, station: number) => number | null;
  /** 店有没有开张。 */
  readonly shopOpen: (state: SimState, shop: number) => boolean;
  /** 站所在的屋顶最多放几个停机位。停机位按它排好位置，买新的停机位时已停的飞机不动。没有时（沙盒模式）按现有的个数排。 */
  readonly bayLimit?: (state: SimState, station: number) => number | null;
  /** 整块烘焙时静态层的烘焙倍率，缺省取设备像素比。分片区烘焙时倍率由镜头缩放乘设备像素比定，不用这一项。 */
  readonly bakeScale?: number;
  /** 烘焙的种子。 */
  readonly seed: number;
}

/** 窗口和镜头，窗口大小变了换一次。 */
export interface ViewSettings {
  readonly width: number;
  readonly height: number;
  readonly resolution: number;
  readonly camera: Camera;
  /** 画板上字和标签要待在里面的范围，不给就不变。 */
  readonly content?: Rect;
}

/** 选屋顶时要画的一块候选屋顶。 */
export interface RoofFrame {
  /** 候选屋顶的序号：地图里 roofs 的下标。 */
  readonly roof: number;
  /** 鼠标在它上面。 */
  readonly hovered: boolean;
  /** 现在买得起，买不起的画淡一点。 */
  readonly ok: boolean;
}

/** 选充电站的位置时，一个候选位置的虚影。 */
export interface TransferSpotFrame {
  /** 候选位置的下标：规则 spots 里的序号。 */
  readonly spot: number;
  readonly hovered: boolean;
  /** 现在买得起，买不起的画淡一点。 */
  readonly ok: boolean;
}

/** 每一帧的输入。 */
export interface RenderFrame {
  readonly state: SimState;
  /** 画面时刻在上一步和当前步之间的位置，0 到 1。 */
  readonly alpha: number;
  /** 上一步结束时各飞机的位置，按飞机编号。 */
  readonly prevX: ArrayLike<number>;
  readonly prevY: ArrayLike<number>;
  /** 上一步结束时各地面配送车的位置，世界坐标，按车的编号。不给时车画在现在的位置。 */
  readonly prevVehicles?: ArrayLike<Vec>;
  /** 画面时刻，步，可以带小数。 */
  readonly nowSteps: number;
  /** 游戏现在走几倍速，停着时为 0。送达、快超时和开高峰的短动作（moments.ts）跟着它停住。不给就当 1 倍速。 */
  readonly rate?: number;
  /** 系统设置了减少动态效果：短动作直接画成静止的样子。 */
  readonly calm?: boolean;
  /** 派单名次：订单编号到名次（从 1 起）。只标 rankLimit 以内的。 */
  readonly ranks: ReadonlyMap<number, number>;
  readonly rankLimit: number;
  /** 各片区现在的样子，下标是片区序号。不给就都当作开通。整块烘焙时不用。 */
  readonly districts?: readonly DistrictMode[];
  /** 选中的站，画一圈粗框。 */
  readonly selected?: number | null;
  /** 选中的车库（车库的编号），小标记外面画一圈。 */
  readonly selectedGround?: number | null;
  /** 选中的充电站（核心里充电站的编号），平台外面画一圈。 */
  readonly selectedTransfer?: number | null;
  /** 选充电站的位置时，要画虚影的候选位置：候选位置的下标，鼠标是否在上面，买不买得起。不给就没有。 */
  readonly transferSpots?: readonly TransferSpotFrame[];
  /** 选屋顶时要画的候选屋顶。 */
  readonly roofs?: readonly RoofFrame[];
  /** 界面物件盖着的地方，窗口坐标：等降落的字躲开它们，免得被小卡之类挡住。 */
  readonly reserved?: readonly Rect[];
  /** 地图人物的状态：总览还是本区，被点开的人物，各人物的状态一行。不给就每个人物都画名牌，不画状态。 */
  readonly staff?: StaffFrame;
  /** 航线回放：给了就把地图压暗一层，再叠上这些航线，step 是回看进行到的游戏步。航线里的点是世界坐标。不给就没有这一层。 */
  readonly routes?: RouteFrame;
}

export interface RenderStats {
  drones: number;
  tickets: number;
  businessBadges?: number;
  milestonePlaques?: number;
  stations: number;
  routeQuads: number;
  /** 上一帧更新精灵和航线花的毫秒。 */
  updateMs: number;
  /** 上一帧提交绘制花的毫秒，只是 CPU 这边的时间，不含 GPU 画完的时间。 */
  renderMs: number;
  /** 静态层烘焙了几次，最近一次花的毫秒。 */
  bakes: number;
  bakeMs: number;
  /** 静态层现在显示的两种状态，值是它们在 LOOK_NAMES 里的下标：下面一种和上面一种。不在渐变时两个相同。 */
  lookFrom: number;
  lookTo: number;
  /** 上面一种状态叠在下面一种上的比例，0 到 1。不在渐变时是 0。 */
  mix: number;
  /** 烘焙好的静态层纹理一共占多少字节（RGBA），所有状态加起来，以及有几种状态的纹理在内存里。 */
  staticBytes: number;
  looksResident: number;
  /** 动态层最近一次换画法（图集、动态纹理、字、纸纹重画）花的毫秒。 */
  switchMs: number;
  /** 上一帧画了几个起降口的环，几架等起飞的飞机（过了宽限的，TAKEOFF_GRACE_STEPS），其中几架画了通向起降口的短线。界面层没有渲染器时的空统计不带这三项。 */
  gates?: number;
  waiting?: number;
  links?: number;
  /** 上一帧画了几个数据员，没到岗时为 0，到岗之后为 1。 */
  clerks?: number;
  mechanics?: number;
  procurementClerks?: number;
  /** 当前帧人物所在的站点或店铺编号，未画出时为 -1。 */
  stationAttendantAt?: number;
  mealPackerAt?: number;
  /** 当前帧东站联系人是否画出来（0 或 1）。 */
  eastContacts?: number;
  /** 当前帧画了几个名牌，几个名牌下面的状态一行，几个总览里的小圆点，几个人物正在走路。 */
  staffTags?: number;
  staffStatuses?: number;
  staffDots?: number;
  staffWalking?: number;
  handoverRings?: number;
  /** 当前帧画了几辆地面配送车，几段车能走的路，几个车库的标记，几个广场内收货点的标记。 */
  vehicles?: number;
  roads?: number;
  groundStations?: number;
  groundDrops?: number;
  /** 当前帧画了几座充电站的平台，几个候选位置的虚影，几个充电的标记，几架在旁边排队的飞机。 */
  transfers?: number;
  transferGhosts?: number;
  chargeMarks?: number;
  transferQueued?: number;
  /** 当前帧航线回放画了几个四边形（航线和小叉），没有回看时为 0。 */
  replayQuads?: number;
  /** 当前帧画了几圈向外走的细线，几个手写短字（收入，排到第几），几家店的雨棚正在拉出来。 */
  ripples?: number;
  notes?: number;
  awnings?: number;
}

const PARKED_SCALE = 0.44;
/** 停在停机位上的货运无人机放在它占的两个停机位中间，比普通无人机停着时大一圈。 */
const CARGO_PARKED_SCALE = 0.5;
/** 等起飞的飞机，停机位到起降口的环的短线：线宽，不透明度，短于这个长度就不画。 */
const LINK_WIDTH = 1.7;
const LINK_ALPHA = 0.95;
const LINK_MIN = 3;
/** 站点旁的字，等起飞和等降落两行叠在一起时，行与行之间的空隙，乘字的放大倍数。 */
const LABEL_LINE_GAP = 0;
/** 送达时收入的数字：字号，离记号中心多高，和往上走的一段。前一个乘字的放大倍数，后两个乘记号的放大倍数。 */
const COIN_SIZE = 24;
const COIN_LIFT = 21;
const COIN_RISE = 9;
/** 点过的小票下面写排到第几：字号，和离名次的圈多远。 */
const QUEUED_SIZE = 21;
const QUEUED_DROP = 17;
/** 开高峰的圈：线宽，画成多少段，最外面比最远的店再多走几成。 */
const RING_WIDTH = 3.4;
const RING_SEGMENTS = 96;
const RING_REACH = 1.12;
/** 新买的无人机从多大落到停机位，乘飞机平时的大小。 */
const DROP_FROM = 1.5;
/** 航线的粗细：载货 4，空飞 2.6，指向目的地的点线 1.6。 */
const LOADED_WIDTH = 4;
const EMPTY_WIDTH = 2.6;
const LEAD_WIDTH = 1.6;
const TAIL_ALPHA: readonly number[] = [0.34, 0.64, 1];
const LEAD_ALPHA = 0.8;
const NO_MODES: readonly DistrictMode[] = [];
/** 车能走的路段沿街画一条浅色的虚线：线宽，虚线的长度和间隔，不透明度。线用蓝黑，白天和夜间都看得清，和街道、飞机的航线分得开。 */
const ROAD_WIDTH = 3;
const ROAD_DASH = 11;
const ROAD_GAP = 7;
const ROAD_ALPHA = 0.46;
const ROAD_CAPACITY = 2048;
/** 地面配送车比纹理里的原大放大一点，放在街上才和旋翼撑开的飞机一样醒目。 */
const VEHICLE_SCALE = 1.2;
/** 航线回放：线宽，虚线的长度和间隔，线的不透明度（线叠得多的地方颜色自然变深），小叉的半臂长和线宽，压暗那一层的不透明度（夜间纸面已经很深，压得轻一点）。 */
const REPLAY_WIDTH = 4;
const REPLAY_DASH = 12;
const REPLAY_GAP = 7;
const REPLAY_ALPHA = 0.5;
const REPLAY_CROSS_ARM = 6.5;
const REPLAY_CROSS_WIDTH = 3;
const REPLAY_VEIL_ALPHA = 0.3;
const REPLAY_VEIL_ALPHA_DARK = 0.22;
/** 回看里每种站点颜色一个网格，能放多少个四边形。放满了多出来的不画。 */
const REPLAY_CAPACITY = 12288;

/** 一座站这一帧的几何：屋顶，站点中心，停机位，等降落的圈的半径，和起降口的环（画板坐标）。 */
interface StationGeo {
  readonly rect: Rect;
  readonly center: Vec;
  readonly slots: Vec[];
  readonly radius: number;
  /** 起降口的环：圆心在起降圈的圆心，rim 是最外一道环的半径。 */
  readonly gate: { readonly x: number; readonly y: number; readonly rim: number };
}

interface StaffLabel {
  readonly role: StaffRole;
  readonly avoid?: readonly Rect[];
  readonly at: Vec;
  readonly scale: number;
}

/** 只给有对应工作面板的人物记录点击位置。 */
function staffIdOf(role: StaffRole): StaffId | null {
  return role === 'stationAttendant' || role === 'mealPacker' || role === 'eastContact' || role === 'coordinator' ||
    role === 'mechanic' || role === 'procurement' || role === 'clerk' ? role : null;
}

/** 站点旁要写的字：围着哪个圈，刚装好了什么，等降落和等起飞各几架。 */
interface HoldTag extends LabelAnchor {
  readonly notes: readonly { readonly text: string; readonly alpha: number }[];
  readonly hold: number;
  readonly takeoff: number;
}

/** 正在进行的开高峰：过了多久，圈从哪里走出去，最远走多远（世界坐标）。 */
interface Rush {
  readonly ageMs: number;
  readonly from: Vec;
  readonly reach: number;
}

function installText(kind: InstallKind, station: number, count: number, index: number, pad = false): string {
  const text = STR.hud.installed;
  if (kind === 'station') return fmt(pad ? text.pad : text.station, { station: stationNumeral(station + 1) });
  if (kind === 'gate') return fmt(text.gate, { level: index });
  return kind === 'fleet' ? text.fleet : fmt(text[kind], { count });
}

function ease(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export class MapRenderer {
  readonly app: Application;
  readonly stats: RenderStats = { drones: 0, tickets: 0, stations: 0, routeQuads: 0, updateMs: 0, renderMs: 0, bakes: 0, bakeMs: 0, lookFrom: 0, lookTo: 0, mix: 0, staticBytes: 0, looksResident: 0, switchMs: 0, gates: 0, waiting: 0, links: 0, clerks: 0 };
  /** 上一次 update 里挂在票杆上的小票，画板坐标。 */
  readonly ticketPoints: TicketPoint[] = [];
  /** 上一次 update 里画出来的店名的框，画板坐标。选屋顶的文字用它躲开店名，也给调试用。 */
  readonly nameBoxes: { shop: number; x: number; y: number; w: number; h: number }[] = [];
  /** 上一次 update 里画出来的数据员的外接框，画板坐标，没到岗时为空。给调试和截图检查用，看人物在不在屋顶里、有多大。 */
  readonly clerkBoxes: Rect[] = [];
  /** 上一次 update 里画出来的可以点选的人物：画板坐标里的中心和大小，点人物和调试用。 */
  readonly staffPoints: StaffPoint[] = [];
  private readonly walkers = new Walkers();
  /** 几个短动作的起点（moments.ts）：送达，小票变红，点过的小票，开高峰，装好的东西。 */
  private readonly stamps = new Births();
  private readonly warnings = new Births();
  private readonly presses = new Births();
  private readonly rushes = new Births();
  private readonly installs = new InstallTracker();
  /** 跟着游戏走的毫秒：游戏停着时不走，倍速不影响快慢。 */
  private playMs = 0;
  /** 开高峰时向外走的圈，一个网格一次绘制。 */
  private rushCircle!: QuadBatch;
  /** 东站联系人站的地方（世界坐标），城市里没有站台时为 null。地图是固定的，算一次。 */
  private readonly contactSpot: Vec | null;
  private readonly opts: MapRendererOptions;
  private readonly layout: StaticLayout;
  private readonly staticRoot = new Container();
  private readonly grainHolder = new Container();
  private readonly camera = new Container();
  private readonly layers = {
    roads: new Container(),
    frames: new Container(),
    shops: new Container(),
    stations: new Container(),
    transfers: new Container(),
    selection: new Container(),
    gates: new Container(),
    clerks: new Container(),
    links: new Container(),
    parked: new Container(),
    ground: new Container(),
    dest: new Container(),
    routes: new Container(),
    vehicles: new Container(),
    marks: new Container(),
    tickets: new Container(),
    shadows: new Container(),
    drones: new Container(),
    labels: new Container(),
  };
  private statics!: StaticLayers;
  private theme: Theme;
  private atlas: Atlas;
  private dyn: DynamicTextures;
  /** 动态层现在用的画法：渐变过半之前是下面一种状态，过半之后是上面一种。 */
  private look: Look;
  /** 静态层现在显示的：下面一种满不透明度，上面一种按比例叠上去。 */
  private blend: LookBlend;
  private width: number;
  private height: number;
  private resolution: number;
  private cam: Camera;
  private content: Rect | null;
  private reach: Rect | null = null;
  private units: MarkerUnits;
  private grain: TilingSprite | null = null;
  private readonly slotTracker = new SlotTracker();
  /** 充电和排队的飞机在充电站里的位置，和落下来的过程。 */
  private readonly transferSeats = new TransferSeats();
  private readonly trails = new TrailTracker();
  private readonly headings = new Map<number, number>();
  /** 地面配送车上一次的朝向：车停着没有前进方向时沿用它。 */
  private readonly vehicleHeadings = new Map<number, number>();
  /** 车能走的路段，一个网格一次绘制。 */
  private roads!: QuadBatch;
  /** 航线回放：压暗的一层铺满窗口，不随镜头动，航线在随镜头移动的那一层里，两层都盖在动态层上面。 */
  private readonly replayRoot = new Container();
  private readonly replayWorld = new Container();
  private replayVeil: Sprite | null = null;
  /** 每种站点颜色一个网格，加一个画小叉的网格，第一次回看时才建。 */
  private replayLines: QuadBatch[] = [];
  private replayCross: QuadBatch | null = null;
  /** 上一次画的回看。数据、进度和线宽的倍数都没变时不重画。 */
  private replayDrawn: { readonly overlay: RouteOverlay; readonly step: number; readonly line: number; readonly quads: number } | null = null;
  /** 回看数据里的点换成画板坐标，数据换了才重新算。 */
  private replayBoard: { readonly overlay: RouteOverlay; readonly points: readonly (readonly Vec[])[] } | null = null;
  private readonly stationRoofs: Map<number, StationRoof>;
  private tail: QuadBatch[][] = [];
  private lead: QuadBatch[] = [];
  private pools!: {
    shopFronts: Pool<Sprite>;
    awnings: Pool<Sprite>;
    shopNames: Pool<Sprite>;
    stationRoofs: Pool<Sprite>;
    milestonePlaques: Pool<Sprite>;
    selection: Pool<Sprite>;
    roofFrames: Pool<Sprite>;
    slots: Pool<Sprite>;
    gates: Pool<Sprite>;
    staff: Pool<Sprite>;
    staffLabels: Pool<Sprite>;
    staffStatuses: Pool<Sprite>;
    staffDots: Pool<Sprite>;
    links: Pool<Sprite>;
    parked: Pool<Sprite>;
    groundMarks: Pool<Sprite>;
    transferPlatforms: Pool<Sprite>;
    transferMarks: Pool<Sprite>;
    dest: Pool<Sprite>;
    handoverRings: Pool<Sprite>;
    loanTags: Pool<Sprite>;
    rings: Pool<Sprite>;
    marks: Pool<Sprite>;
    ripples: Pool<Sprite>;
    notes: Pool<Sprite>;
    tickets: Pool<Sprite>;
    businessBadges: Pool<Sprite>;
    digits: Pool<Sprite>;
    shadows: Pool<Sprite>;
    drones: Pool<Sprite>;
    vehicles: Pool<Sprite>;
    holdTexts: Pool<Text>;
    overflowTexts: Pool<Text>;
  };
  private textResolution = 2;
  private rainFar: TilingSprite | null = null;
  private rainNear: TilingSprite | null = null;
  private lastSeconds = 0;
  /** 上一次 warmAhead 烘焙了一层：后面可能还有，空闲时也要继续画，让它做完。 */
  private warming = false;
  /** 上一次 update 的墙上时间，毫秒。片区的淡入淡出按它走，游戏暂停时也在走。第一次 update 时没有，片区直接到位。 */
  private lastWallMs: number | null = null;
  private readonly frontByShop = new Map<number, ShopFront>();
  /** 分片区烘焙时店名按现在的字号重新挑位置用的：城市里的屋顶，每个片区的街区范围，每座屋顶在哪个片区。整块烘焙时没有。 */
  private readonly nameWorld: NameWorld | null;
  private readonly footprints: readonly (readonly Rect[])[];
  private readonly districtOfBuilding: Int8Array | null;
  /** 店名摆好的位置，同样的字号和同样的开张的店不重新挑。 */
  private nameCache: { key: string; origins: ReadonlyMap<number, Vec> } | null = null;
  /** 镜头正在挪向的那个镜头的放大倍数：挪动期间店名按挪完之后的字号挑位置，不随每帧的缩放跳来跳去。 */
  private moveUnits: MarkerUnits | null = null;

  private constructor(app: Application, opts: MapRendererOptions) {
    this.app = app;
    this.opts = opts;
    this.layout = opts.layout ?? { kind: 'whole' };
    this.look = opts.look;
    this.blend = { from: opts.look, to: opts.look, mix: 0 };
    this.width = opts.width;
    this.height = opts.height;
    this.resolution = opts.resolution;
    this.cam = opts.camera;
    this.content = opts.content ?? null;
    this.units = markerUnits(opts.camera.scale);
    this.theme = themeFor(opts.look);
    this.atlas = new Atlas(this.theme, opts.fonts, this.mipmaps);
    this.dyn = new DynamicTextures(this.theme, opts.fonts, this.mipmaps);
    for (const f of opts.city.shops) this.frontByShop.set(f.shop, f);
    this.contactSpot = eastContactSpot(opts.city);
    this.stationRoofs = roofsByIndex(opts.city);
    if (this.layout.kind === 'districts') {
      this.nameWorld = nameWorld(opts.city, opts.districtName);
      this.footprints = districtFootprints(opts.city, this.layout.districts);
      this.districtOfBuilding = assignDistricts(opts.city, this.layout.districts).buildings;
    } else {
      this.nameWorld = null;
      this.footprints = [];
      this.districtOfBuilding = null;
    }
  }

  /** 镜头缩放比 1 小时，动态纹理缩小的倍数不是整数，开 mipmap 才不会闪。整块烘焙是 1 比 1 的，不开。 */
  private get mipmaps(): boolean {
    return this.layout.kind === 'districts';
  }

  /** 建渲染器：起 Pixi，烘焙当前状态的静态层，摆好各层。字体要在这之前加载好。 */
  static async create(opts: MapRendererOptions): Promise<MapRenderer> {
    const app = new Application();
    await app.init({
      canvas: opts.canvas,
      width: opts.width,
      height: opts.height,
      resolution: opts.resolution,
      autoDensity: false,
      antialias: false,
      backgroundAlpha: 1,
      background: themeFor(opts.look).pal.paper,
      preference: 'webgl',
      autoStart: false,
      sharedTicker: false,
      powerPreference: 'high-performance',
      // 点选和悬停由页面自己处理，Pixi 的事件系统不需要
      eventFeatures: { move: false, globalMove: false, click: false, wheel: false },
    });
    const r = new MapRenderer(app, opts);
    r.build();
    return r;
  }

  private build(): void {
    const { camera, layers } = this;
    this.applyCamera();
    for (const layer of Object.values(layers)) camera.addChild(layer);
    this.app.stage.addChild(this.staticRoot);
    this.app.stage.addChild(this.grainHolder);
    this.app.stage.addChild(camera);
    this.buildReplay();
    this.statics = new StaticLayers(this.staticRoot, {
      city: this.opts.city,
      board: this.opts.board,
      layout: this.layout,
      seed: this.opts.seed,
      districtName: this.opts.districtName,
      labelFont: this.opts.fonts.serif,
    });
    this.refreshStatic();
    this.buildGrain();

    const mk = (layer: Container, texture: Texture): Pool<Sprite> => new Pool<Sprite>(layer, () => new Sprite(texture));
    this.textResolution = this.pickTextResolution();
    this.pools = {
      shopFronts: mk(layers.shops, Texture.WHITE),
      awnings: mk(layers.shops, Texture.WHITE),
      shopNames: mk(layers.shops, Texture.WHITE),
      stationRoofs: mk(layers.stations, Texture.WHITE),
      milestonePlaques: mk(layers.gates, Texture.WHITE),
      selection: mk(layers.selection, Texture.WHITE),
      roofFrames: mk(layers.frames, Texture.WHITE),
      slots: mk(layers.stations, this.atlas.get('slot')),
      gates: mk(layers.gates, Texture.WHITE),
      staff: mk(layers.clerks, Texture.WHITE),
      staffLabels: mk(layers.labels, Texture.WHITE),
      staffStatuses: mk(layers.labels, Texture.WHITE),
      staffDots: mk(layers.labels, Texture.WHITE),
      links: mk(layers.links, Texture.WHITE),
      parked: mk(layers.parked, this.atlas.drone(0, 0, 0, false, false)),
      groundMarks: mk(layers.ground, this.atlas.get('groundStation')),
      transferPlatforms: mk(layers.transfers, Texture.WHITE),
      transferMarks: mk(layers.marks, this.atlas.get('chargeMark')),
      dest: mk(layers.dest, this.atlas.get('dest:0')),
      handoverRings: mk(layers.dest, this.atlas.get('handover')),
      loanTags: mk(layers.labels, this.atlas.get('loanTag')),
      rings: mk(layers.routes, Texture.WHITE),
      marks: mk(layers.marks, this.atlas.get('cancel')),
      ripples: mk(layers.marks, this.atlas.get('ripple')),
      notes: mk(layers.labels, Texture.WHITE),
      tickets: mk(layers.tickets, this.atlas.ticket('ok', 0, 10)),
      businessBadges: mk(layers.labels, this.atlas.get('ticket:business:0')),
      digits: mk(layers.labels, this.atlas.get('digit:1')),
      shadows: mk(layers.shadows, this.atlas.shadow(0)),
      drones: mk(layers.drones, this.atlas.drone(0, 0, 0, true, false)),
      vehicles: mk(layers.vehicles, this.atlas.vehicle(0, 0)),
      holdTexts: new Pool<Text>(layers.labels, () => this.makeText(22, this.theme.pal.ink)),
      overflowTexts: new Pool<Text>(layers.labels, () => this.makeText(21, this.theme.pal.red)),
    };
    // 航线：每种站点颜色三档尾迹加一档点线，各一个网格
    const blend = this.routeBlend();
    this.tail = MAP_STATION_COLOR_NAMES.map((_, c) =>
      TAIL_ALPHA.map((a) => {
        const batch = new QuadBatch(4096, hexToInt(mapStationColor(this.theme.pal, c)), a, blend);
        layers.routes.addChild(batch.mesh);
        return batch;
      }),
    );
    this.lead = MAP_STATION_COLOR_NAMES.map((_, c) => {
      const batch = new QuadBatch(4096, hexToInt(mapStationColor(this.theme.pal, c)), LEAD_ALPHA, blend);
      layers.routes.addChild(batch.mesh);
      return batch;
    });
    this.roads = new QuadBatch(ROAD_CAPACITY, hexToInt(this.theme.pal.ink), ROAD_ALPHA, blend);
    layers.roads.addChild(this.roads.mesh);
    this.rushCircle = new QuadBatch(RING_SEGMENTS, hexToInt(this.theme.pal.ink), 1, 'normal');
    layers.selection.addChild(this.rushCircle.mesh);
    this.buildRain();
  }

  private routeBlend(): BLEND_MODES {
    return this.theme.dark ? 'normal' : 'multiply';
  }

  // ---- 镜头和窗口 ----
  private applyCamera(): void {
    for (const c of [this.staticRoot, this.camera, this.replayWorld]) {
      c.position.set(this.cam.x, this.cam.y);
      c.scale.set(this.cam.scale);
    }
  }

  /** 画板上窗口盖住的那一块。 */
  private visible(): Rect {
    return visibleBoardRect(this.cam, this.width, this.height);
  }

  /** 静态层要铺到的那一块：窗口盖住的，加上镜头以后能挪到的地方（窄条里地图可以拖动）。 */
  private ground(): Rect {
    return this.reach === null ? this.visible() : unionRect(this.visible(), this.reach);
  }

  /** 镜头以后能挪到的地方，画板坐标。先铺好，拖动的时候不用再画。镜头不能拖动时为 null。 */
  setReach(reach: Rect | null): void {
    this.reach = reach;
  }

  /** 静态层烘焙的倍率：整块烘焙时取设备像素比（取整），分片区烘焙时是 镜头缩放 × 设备像素比。 */
  private bakeScale(): number {
    if (this.layout.kind === 'whole') return this.opts.bakeScale ?? Math.min(2, Math.max(1, Math.round(this.resolution)));
    return bakeScaleFor(this.cam, this.resolution);
  }

  /** Pixi 的字的分辨率：够用就行，字在窗口里画出来多大，纹理就按多大的设备像素烘焙。 */
  private pickTextResolution(): number {
    if (this.layout.kind === 'whole') return Math.max(2, this.resolution);
    return Math.max(1, Math.ceil(this.resolution * this.cam.scale * this.units.text));
  }

  /**
   * 换窗口大小和镜头。立刻生效：画板按新的镜头摆放，静态层的纹理按新的比例拉伸，一时有点糊。
   * 静态层的重新烘焙要另外调 refreshStatic：窗口大小变化的过程中不用每次都烘焙，定下来再烘焙一次。
   */
  setView(view: ViewSettings): void {
    const resChanged = view.resolution !== this.resolution;
    this.width = view.width;
    this.height = view.height;
    this.resolution = view.resolution;
    this.app.renderer.resize(view.width, view.height, view.resolution);
    for (const rain of [this.rainFar, this.rainNear]) {
      if (rain !== null) {
        rain.width = view.width;
        rain.height = view.height;
      }
    }
    this.layoutVeil();
    if (resChanged) this.buildGrain();
    else this.layoutGrain();
    this.setCamera(view.camera, view.content);
  }

  /**
   * 只换镜头，窗口大小不变，立刻生效：画板按新的镜头摆放，静态层的纹理按新的比例拉伸，会动的东西和字的放大倍数按新的缩放重算。
   * 镜头在几十帧里逐帧挪动时每帧调用它，很便宜，moveTo 是它要挪到的镜头，挪动期间店名按挪完之后的字号挑位置。
   * 静态层的重新烘焙要另外调 refreshStatic，挪完之后烘焙一次。
   */
  setCamera(camera: Camera, content?: Rect, moveTo?: Camera): void {
    this.cam = camera;
    if (content !== undefined) this.content = content;
    this.moveUnits = moveTo === undefined ? null : markerUnits(moveTo.scale);
    this.units = markerUnits(camera.scale);
    this.applyCamera();
    const textRes = this.pickTextResolution();
    if (textRes !== this.textResolution) {
      this.textResolution = textRes;
      this.rebuildTexts();
    }
  }

  /** 现在显示着的状态：没有渐变时一种，渐变中两种。 */
  private displayed(): Look[] {
    return this.blend.mix > 0 ? [this.blend.from, this.blend.to] : [this.blend.from];
  }

  /** 把现在的画面摆到静态层上。要显示的状态都要先烘焙好。纹理没有换过时只改不透明度。 */
  private showStatics(): void {
    this.statics.show(this.blend.from, this.blend.to, this.blend.mix);
    this.stats.lookFrom = LOOK_NAMES.indexOf(this.blend.from);
    this.stats.lookTo = LOOK_NAMES.indexOf(this.blend.to);
    this.stats.mix = this.blend.mix;
  }

  private syncBakeStats(): void {
    this.stats.bakes = this.statics.bakes;
    this.stats.bakeMs = this.statics.lastBakeMs;
    this.stats.staticBytes = this.statics.textureBytes();
    this.stats.looksResident = this.statics.bakedLooks().length;
  }

  /**
   * 镜头马上要挪向 target：先让底层（河）盖住挪动过程中窗口会看到的全部地方。
   * 底层只烘焙窗口盖住的一块，镜头拉远之后窗口盖住的更大，所以这里把现在和 target 两处窗口盖住的并集都烘焙进去，倍率还是现在的。
   * 其余各层是整个片区一块，已经烘焙好了，不用动。挪完之后调 refreshStatic，按新的倍率把所有层重新烘焙一次。
   * 渐变期间显示着两种状态，两种都要铺大。
   */
  prepareMove(target: Camera): void {
    const cover = unionRect(this.ground(), visibleBoardRect(target, this.width, this.height));
    for (const look of this.displayed()) this.statics.ensure(look, this.bakeScale(), cover);
    this.showStatics();
    this.syncBakeStats();
  }

  /** 静态层要不要重新烘焙：倍率变了，或者窗口比烘焙的范围大了。 */
  get staticStale(): boolean {
    return this.displayed().some((look) => this.statics.needsBake(look, this.bakeScale(), this.ground()));
  }

  /** 重新烘焙静态层，没有要烘焙的就什么也不做。返回这次烘焙花的毫秒。显示着的状态都要烘焙，倍率变了的话别的状态的纹理作废。 */
  refreshStatic(): number {
    let ms = 0;
    for (const look of this.displayed()) ms += this.statics.ensure(look, this.bakeScale(), this.ground());
    this.showStatics();
    this.syncBakeStats();
    return ms;
  }

  /** 把另一种状态的静态层也烘焙好，一次一种，每烘焙一种返回。切换时就不用等。 */
  warm(look: Look): void {
    this.statics.ensure(look, this.bakeScale(), this.ground());
    this.syncBakeStats();
  }

  /**
   * 把接下来要用的状态提前烘焙好：空闲时每帧调用一次，一次只烘焙一层，把耗时摊到几帧里。
   * looks 是接下来一段时间里要用到的状态。烘焙好的纹理留着复用，一天里每种状态只烘焙一次，窗口大小变了才重新烘焙。
   * 窗口刚变过、静态层还没按新的倍率烘焙时什么也不做。返回这次花的毫秒，没有要烘焙的为 0。
   */
  warmAhead(looks: readonly Look[]): number {
    const scale = this.bakeScale();
    const resident = this.statics.scale();
    if (resident !== null && Math.abs(resident - scale) > 1e-9) return 0;
    let ms = 0;
    for (const look of looks) {
      ms = this.statics.bakeOne(look, scale, this.ground());
      if (ms > 0) break;
    }
    this.warming = ms > 0;
    if (ms > 0) {
      // 显示着的状态的某一层重新烘焙过（窗口比烘焙的范围大了）时，换上新的纹理
      this.showStatics();
      this.syncBakeStats();
    }
    return ms;
  }

  /**
   * 画面里有靠墙上时间在变的东西，游戏暂停了也要继续画：人物在走，片区在淡入淡出，提前烘焙还没做完，买的东西正在装上去，点过的小票正在动。
   * 镜头在挪和航线回放由界面层自己知道，不在这里。
   */
  get animating(): boolean {
    return this.warming || this.statics.fading || this.walkers.walking().length > 0 || this.installs.active || this.presses.active(performance.now(), QUEUED_MS);
  }

  /**
   * 渲染器内部有一个一直转的系统定时器（PixiJS 的 Ticker.system，每个屏幕刷新一次），只用来定时标记纹理回收。
   * 不画地图的时候让它停下，免得白白唤醒页面。要画的时候再开，回收的标记在下一次画之后照常处理。
   */
  setActive(active: boolean): void {
    if (active) Ticker.system.start();
    else Ticker.system.stop();
  }

  /**
   * 换这一刻的画面：静态层下面一种状态满不透明度，上面一种按比例叠上去，底色按同样的比例混合。
   * 动态层的画法渐变过半时换一次，不渐变（见文件开头）。
   * 要显示的状态没烘焙好就现在补上，平时已经由 warmAhead 提前烘焙好了。每帧调用都行，没有变化时只比较几个值。
   */
  setBlend(blend: LookBlend): void {
    const mix = blend.to !== blend.from && blend.mix > MIN_MIX ? Math.min(1, blend.mix) : 0;
    const next: LookBlend = { from: blend.from, to: mix > 0 ? blend.to : blend.from, mix };
    const prev = this.blend;
    if (next.from !== prev.from || next.to !== prev.to || next.mix !== prev.mix) {
      this.blend = next;
      let baked = false;
      for (const look of this.displayed()) {
        if (this.statics.hasAll(look)) continue;
        // 倍率和已有的纹理一致：窗口大小变化的过程中，正在显示的纹理不会被换掉
        this.statics.ensure(look, this.statics.scale() ?? this.bakeScale(), this.ground());
        baked = true;
      }
      this.showStatics();
      this.app.renderer.background.color = mixColor(palFor(next.from).paper, palFor(next.to).paper, next.mix);
      if (baked) this.syncBakeStats();
    }
    const look = dominantLook(this.blend);
    if (look !== this.look) this.applyDynamicLook(look);
  }

  /** 固定用一种状态，不渐变。 */
  setLook(look: Look): void {
    this.setBlend({ from: look, to: look, mix: 0 });
  }

  /** 动态层换一种画法：图集和动态纹理按新色板重画，航线的混合模式、字的描边和纸纹跟着换。 */
  private applyDynamicLook(look: Look): void {
    const t0 = performance.now();
    this.look = look;
    this.theme = themeFor(look);
    this.atlas.destroy();
    this.dyn.destroy();
    this.atlas = new Atlas(this.theme, this.opts.fonts, this.mipmaps);
    this.dyn = new DynamicTextures(this.theme, this.opts.fonts, this.mipmaps);
    const mode = this.routeBlend();
    for (const batch of [...this.tail.flat(), ...this.lead, this.roads]) batch.setBlendMode(mode);
    this.roads.mesh.tint = hexToInt(this.theme.pal.ink);
    this.rushCircle.mesh.tint = hexToInt(this.theme.pal.ink);
    if (this.replayVeil !== null) this.replayVeil.alpha = this.veilAlpha();
    this.rebuildTexts();
    this.buildGrain();
    this.updateRainVisibility();
    this.stats.switchMs = performance.now() - t0;
  }

  /** 手写体的字，纸白描边。描边的颜色跟着状态的纸面走，所以换状态时要重建。 */
  private makeText(size: number, fill: string): Text {
    return new Text({
      text: '',
      style: { fontFamily: this.opts.fonts.hand, fontSize: size, fill, stroke: { color: this.theme.pal.paper, width: 4, join: 'round' } },
      resolution: this.textResolution,
    });
  }

  private rebuildTexts(): void {
    this.pools.holdTexts.destroy();
    this.pools.overflowTexts.destroy();
    this.pools.holdTexts = new Pool<Text>(this.layers.labels, () => this.makeText(22, this.theme.pal.ink));
    this.pools.overflowTexts = new Pool<Text>(this.layers.labels, () => this.makeText(21, this.theme.pal.red));
  }

  /** 动态层现在用的画法对应的状态。 */
  get currentLook(): Look {
    return this.look;
  }

  /** 静态层现在显示的画面。 */
  get currentBlend(): LookBlend {
    return this.blend;
  }

  /** 静态层现在有多少块纹理，调试用。 */
  get staticTiles(): number {
    return this.statics.tileCount();
  }

  // ---- 纸纹 ----
  /**
   * 分片区烘焙时纸纹不在静态层里，而是盖在整个窗口上的一层平铺图，设备像素一比一，在静态层和会动的东西之间。
   * 整块烘焙时纸纹已经画在静态层里了。
   */
  private buildGrain(): void {
    if (this.layout.kind !== 'districts') return;
    if (this.grain !== null) {
      this.grain.texture.destroy(true);
      this.grain.destroy();
      this.grain = null;
    }
    const tex = Texture.from(grainTile(this.theme, mixSeed(this.opts.seed, 21)), true);
    tex.source.addressMode = 'repeat';
    tex.source.resolution = this.resolution;
    tex.source.scaleMode = 'nearest';
    const sprite = new TilingSprite({ texture: tex, width: this.width, height: this.height });
    this.grainHolder.addChild(sprite);
    this.grain = sprite;
  }

  private layoutGrain(): void {
    if (this.grain === null) return;
    this.grain.width = this.width;
    this.grain.height = this.height;
  }

  // ---- 雨 ----
  private buildRain(): void {
    const make = (seed: number, count: number, length: number, alpha: number): TilingSprite => {
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
      const rand = createRand(seed);
      ctx.lineCap = 'round';
      ctx.lineWidth = 1.1;
      // 斜向的细线：向右下倾约 14 度，雨线首尾相接地平铺，所以画两次让穿过边缘的线不断
      for (let i = 0; i < count; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const len = length * (0.7 + 0.6 * rand());
        for (const [ox, oy] of [[0, 0], [size, 0], [0, size], [-size, 0], [0, -size]] as const) {
          ctx.beginPath();
          ctx.moveTo(x + ox, y + oy);
          ctx.lineTo(x + ox + len * 0.25, y + oy + len * 0.97);
          ctx.strokeStyle = `rgba(${this.inkRgb()},${alpha})`;
          ctx.stroke();
        }
      }
      const tex = Texture.from(canvas, true);
      tex.source.addressMode = 'repeat';
      const sprite = new TilingSprite({ texture: tex, width: this.width, height: this.height });
      sprite.visible = false;
      this.app.stage.addChild(sprite);
      return sprite;
    };
    this.rainFar = make(5, 38, 16, 0.3);
    this.rainNear = make(9, 22, 26, 0.38);
    this.updateRainVisibility();
  }

  private inkRgb(): string {
    const n = hexToInt(this.theme.pal.ink);
    return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
  }

  private updateRainVisibility(): void {
    const rain = this.look === 'rain';
    if (this.rainFar !== null) this.rainFar.visible = rain;
    if (this.rainNear !== null) this.rainNear.visible = rain;
  }

  // ---- 飞机的历史 ----
  /** 每个模拟步之后调用一次：记下各飞机的位置，画尾迹用。 */
  recordStep(state: SimState): void {
    this.trails.record(state);
  }

  /** 状态跳了（读档、快进之后）：清掉尾迹和停机位的记忆。 */
  resetHistory(): void {
    this.trails.reset();
    this.slotTracker.reset();
    this.transferSeats.reset();
    this.headings.clear();
    this.vehicleHeadings.clear();
    this.walkers.reset();
    for (const births of [this.stamps, this.warnings, this.presses, this.rushes]) births.reset();
    this.installs.reset();
  }

  // ---- 每帧 ----
  update(frame: RenderFrame): void {
    const t0 = performance.now();
    const { state, nowSteps } = frame;
    const board = this.opts.board;
    const U = this.units;
    const seconds = nowSteps / STEPS_PER_SECOND;
    const dt = Math.max(0, Math.min(0.1, seconds - this.lastSeconds));
    this.lastSeconds = seconds;
    const P = this.pools;
    for (const pool of Object.values(P)) pool.begin();
    this.ticketPoints.length = 0;
    this.nameBoxes.length = 0;
    this.clerkBoxes.length = 0;
    this.staffPoints.length = 0;
    this.stats.waiting = 0;
    this.stats.links = 0;
    this.stats.staffTags = 0;
    this.stats.staffStatuses = 0;
    this.stats.staffDots = 0;
    this.walkers.begin();
    const wallDt = this.lastWallMs === null ? Number.POSITIVE_INFINITY : Math.max(0, (t0 - this.lastWallMs) / 1000);
    this.lastWallMs = t0;
    this.statics.setModes(frame.districts ?? NO_MODES, wallDt);
    const rate = frame.rate ?? 1;
    const calm = frame.calm === true;
    if (rate > 0 && Number.isFinite(wallDt)) this.playMs += wallDt * 1000;
    const births = [this.stamps, this.warnings, this.presses, this.rushes];
    for (const one of births) one.begin();
    this.installs.update(state, t0);

    // 选屋顶时的候选屋顶
    for (const r of frame.roofs ?? []) {
      const roof = this.stationRoofs.get(r.roof);
      if (roof === undefined) continue;
      const spr = P.roofFrames.next();
      const tex = this.dyn.roofFrame(roof.rect.w, roof.rect.h, r.hovered);
      spr.texture = tex;
      spr.anchor.set(tex.defaultAnchor?.x ?? 0, tex.defaultAnchor?.y ?? 0);
      const p = board.toBoard(roof.rect.x, roof.rect.y);
      spr.position.set(p.x, p.y);
      spr.rotation = board.angle;
      spr.scale.set(1);
      spr.alpha = r.ok ? 1 : 0.62;
    }

    // 站点
    // 货运无人机占两个停机位，要知道每座站的屋顶分几段、每段几个停机位，才排得出整整一行。没有货运无人机时不用这一步
    const hasCargo = state.drones.some((d) => !d.removed && d.kind === 'cargo');
    const slotOf = this.slotTracker.update(state, hasCargo ? (st) => {
      const { rect } = stationRoofRect(this.stationRoofs, state, st.id, this.opts.roofOfStation(state, st.id));
      return stationRoofSections(this.stationRoofs, state, st, rect, this.opts.bayLimit?.(state, st.id) ?? st.bays).map((section) => section.bays);
    } : undefined);
    const { slots: holdSlot, counts: holdCount } = holdingSlots(state, nowSteps);
    const takeoffWaiting = takeoffCounts(state, nowSteps);
    const clerkAt = clerkStation(state);
    const mechanicAt = mechanicStation(state);
    const procurementAt = procurementStation(state);
    const specialistAt = specialistStation(state);
    const dispatcherAt = state.campaign?.dispatcher === undefined ? undefined
      : state.stations.findLast((station) => !station.removed && state.campaign?.stations[station.id]?.kind !== 'landingPad')?.id;
    const attendantAt = stationAttendantStation(state);
    const roofStaff = [
      ['clerk', clerkAt],
      ['mechanic', mechanicAt],
      ['procurement', procurementAt],
      ['specialist', specialistAt],
      ['dispatcher', dispatcherAt],
      ['stationAttendant', attendantAt],
    ] as const;
    const staffLabels: StaffLabel[] = [];
    this.stats.stationAttendantAt = -1;
    this.stats.mealPackerAt = -1;
    const stationGeo = new Map<number, StationGeo>();
    const roofRects: Rect[] = [];
    const pendingHold: HoldTag[] = [];
    /** 画板上已经被占着的地方：站点屋顶、店的门面和票杆、店名、界面物件盖着的地方，等降落的字要躲开。 */
    const occupied: Rect[] = [];
    /** 界面物件盖着的地方，occupied 里也有。字压着屋顶还能读，压到这下面就读不到了，站点旁的字挑位置时加重算。 */
    const covered = (frame.reserved ?? []).map((r) => ({
      x: (r.x - this.cam.x) / this.cam.scale, y: (r.y - this.cam.y) / this.cam.scale, w: r.w / this.cam.scale, h: r.h / this.cam.scale,
    }));
    occupied.push(...covered);
    for (const st of state.stations) {
      if (st.removed) continue;
      const { rect, center } = stationRoofRect(this.stationRoofs, state, st.id, this.opts.roofOfStation(state, st.id));
      const limit = this.opts.bayLimit?.(state, st.id) ?? st.bays;
      const sections = stationRoofSections(this.stationRoofs, state, st, rect, limit);
      const slots = sections.flatMap(({ rect, bays, limit }) => slotWorldPositions(rect.x, rect.y, rect.w, rect.h, bays, limit));
      const radius = Math.max(60, Math.sqrt(rect.w * rect.w + rect.h * rect.h) / 2 + 16);
      // 起降口的环围着屋顶左侧带站号的起降圈，圆心在起降圈的圆心。站点中心在屋顶正中，压在起降圈的右缘和停机位之间，
      // 环画在那里会盖住站号和停机位的角标，所以不放在站点中心
      const pad = landingCircle(Math.round(rect.w), Math.round(rect.h));
      const gatePoint = board.toBoard(rect.x + pad.cx, rect.y + pad.cy);
      const level = gateLevelOf(state, st.id);
      const unit = Math.round(U.mark * 20) / 20;
      stationGeo.set(st.id, { rect, center, slots, radius, gate: { x: gatePoint.x, y: gatePoint.y, rim: gateOuter(pad.r, level, unit) } });
      const color = stationPaletteIndex(state, st.id);
      let firstSlot = 0;
      const built = calm ? null : this.installs.age('station', st.id, t0);
      for (const section of sections) {
        const roof = section.rect;
        roofRects.push(inflate(roof, 3));
        occupied.push(board.boundsOf(roof));
        const base = P.stationRoofs.next();
        const decoration = section.annex ? undefined : state.campaign?.stations[st.id]?.decoration;
        const tex = this.dyn.station({ w: Math.round(roof.w), h: Math.round(roof.h), color, number: String(st.id + 1), annex: section.annex, decoration, bays: section.bays });
        base.texture = tex;
        base.anchor.set(tex.defaultAnchor?.x ?? 0, tex.defaultAnchor?.y ?? 0);
        const p = board.toBoard(roof.x, roof.y);
        base.position.set(p.x, p.y);
        base.rotation = board.angle;
        base.scale.set(1);
        if (built !== null) {
          // 新站的屋顶绕着自己的中心落到位
          const mid = board.toBoard(roof.x + roof.w / 2, roof.y + roof.h / 2);
          const k = roofScale(built);
          base.position.set(mid.x + (p.x - mid.x) * k, mid.y + (p.y - mid.y) * k);
          base.scale.set(k);
        }
        if (frame.selected === st.id) {
          const sel = P.selection.next();
          const st2 = this.dyn.selection(roof.w, roof.h);
          sel.texture = st2;
          sel.anchor.set(st2.defaultAnchor?.x ?? 0, st2.defaultAnchor?.y ?? 0);
          sel.position.set(p.x, p.y);
          sel.rotation = board.angle;
          sel.scale.set(1);
        }
        const size = slotSize(roof.h, section.bays, section.limit);
        const end = firstSlot + section.bays;
        for (; firstSlot < end; firstSlot++) {
          const sp = slots[firstSlot] as Vec;
          const slot = P.slots.next();
          const q = board.toBoard(sp.x, sp.y);
          slot.texture = this.atlas.get('slot');
          slot.anchor.set(0.5, 0.5);
          slot.position.set(q.x, q.y);
          slot.rotation = board.angle;
          const fitted = calm ? null : this.installs.age('bay', st.id, t0, firstSlot);
          slot.scale.set((size / 17) * (fitted === null ? 1 : slotScale(fitted)));
        }
      }
      // 起降口的环：一级只有起降圈，每升一级外面多一道环。每放行一架飞机（起飞和降落都算）转一整圈，
      // 转一圈的时长是这座站现在的起降间隔，没有放行时停在起点。环比等降落的圈小得多，是实线，和它分得开
      const gate = P.gates.next();
      const gt = this.dyn.gate(level, pad.r, unit);
      gate.texture = gt;
      gate.anchor.set(gt.defaultAnchor?.x ?? 0.5, gt.defaultAnchor?.y ?? 0.5);
      gate.position.set(gatePoint.x, gatePoint.y);
      gate.rotation = board.angle + gateTurn(st, nowSteps) * Math.PI * 2;
      const raised = calm ? null : this.installs.age('gate', st.id, t0);
      gate.scale.set(raised === null ? 1 : gateScale(raised));
      // 屋顶人物与屋顶一起转，多人值班时各占一个位置。
      const w = Math.round(rect.w);
      const h = Math.round(rect.h);
      const k = clerkScale(w, h, U.mark);
      const spot = clerkSpot(h, k);
      for (const [role, stationedAt] of roofStaff) {
        if (stationedAt !== st.id) continue;
        let local = spot;
        if (role === 'dispatcher') local = { x: rect.w * 0.48, y: rect.h - spot.y };
        else if (role === 'stationAttendant') local = stationAttendantSpot(w, h, k);
        else if (role !== 'clerk') {
          const sharesRoof = clerkAt === st.id || (role !== 'mechanic' && mechanicAt === st.id) || (role === 'specialist' && procurementAt === st.id);
          if (sharesRoof) local = {
            x: role === 'mechanic' ? spot.x : rect.w - spot.x,
            y: role === 'procurement' ? spot.y : rect.h - spot.y,
          };
        }
        const target = board.toBoard(rect.x + local.x, rect.y + local.y);
        // 换了站就从原来的位置走过去，站不变时位置跟着屋顶走
        const at = this.walkers.place(role, `station:${st.id}`, target, t0);
        this.placeStaffMember(role, at, k);
        staffLabels.push({ role, at, scale: k });
        const box = this.personBox(at, k);
        occupied.push(box);
        if (role === 'clerk') this.clerkBoxes.push(box);
        if (role === 'stationAttendant') this.stats.stationAttendantAt = st.id;
      }
      // 等降落的圈和架数：圈心在站点中心
      const c = board.toBoard(center.x, center.y);
      const count = holdCount.get(st.id) ?? 0;
      if (count > 0) {
        const ring = P.rings.next();
        const rt = this.dyn.holdRing(color, radius, U.line);
        ring.texture = rt;
        ring.anchor.set(rt.defaultAnchor?.x ?? 0.5, rt.defaultAnchor?.y ?? 0.5);
        ring.position.set(c.x, c.y);
        ring.rotation = seconds * 0.35;
        ring.scale.set(1);
        ring.blendMode = this.routeBlend();
        ring.alpha = 0.9;
      }
      // 站点旁的字：等起飞的架数和等降落的架数并列
      const queued = takeoffWaiting.get(st.id) ?? 0;
      // 刚装好的东西：从站点中心走出去一圈细线，站点旁写一行，几秒后消失
      const fitted = this.installs.notes(st.id, t0);
      for (const one of fitted) this.placeRipple(c, one.ageMs, calm, (radius * 1.1) / RIPPLE_RADIUS, P);
      const notes = fitted.map((one) => ({ text: installText(one.kind, st.id, one.count, one.index, isLandingPad(state, st.id)), alpha: noteAlpha(one.ageMs) }));
      if (notes.length > 0 || count > 0 || queued > 0) pendingHold.push({ cx: c.x, cy: c.y, radius, notes, hold: count, takeoff: queued });
    }
    // 全机队的改装写在编号最小的站旁边，无人机挨个胀大一下
    const refit = this.installs.age('fleet', -1, t0);
    const firstStation = rushStation(state);
    const home = firstStation === null ? undefined : stationGeo.get(firstStation);
    if (refit !== null && home !== undefined) {
      const c = board.toBoard(home.center.x, home.center.y);
      pendingHold.unshift({ cx: c.x, cy: c.y, radius: home.radius, notes: [{ text: installText('fleet', -1, 1, 0), alpha: noteAlpha(refit) }], hold: 0, takeoff: 0 });
    }
    const plaquesByRoof = new Map<number, number>();
    for (const milestone of state.campaign?.progress.milestones ?? []) {
      const roof = this.stationRoofs.get(milestone.roof);
      if (roof === undefined) continue;
      const i = plaquesByRoof.get(milestone.roof) ?? 0;
      plaquesByRoof.set(milestone.roof, i + 1);
      const p = board.toBoard(roof.rect.x + 6 + 13 * (i % 6), roof.rect.y + roof.rect.h - 7 - 9 * Math.floor(i / 6));
      const plaque = P.milestonePlaques.next();
      plaque.texture = this.dyn.milestonePlaque();
      plaque.position.set(p.x, p.y);
      plaque.rotation = board.angle;
    }
    this.stats.stations = stationGeo.size;
    this.placeTransfers(frame, roofRects, occupied, P);
    this.stats.milestonePlaques = P.milestonePlaques.active;
    this.stats.gates = P.gates.active;
    this.stats.clerks = clerkAt === null ? 0 : 1;
    this.stats.mechanics = mechanicAt === null ? 0 : 1;
    this.stats.procurementClerks = procurementAt === null ? 0 : 1;

    // 店的门面和票杆上的小票
    const first = firstOrderSince(state, Math.floor(nowSteps) - 2400);
    const shops = waitingTickets(state, nowSteps, first);
    const open = new Set<number>();
    const depth = frontDepth(U.ticket);
    const placedNames = this.shopNameOrigins(state);
    const rush = this.rushNow(state, nowSteps, rate, home?.center);
    this.drawRushRing(rush, calm);
    for (const front of this.opts.city.shops) {
      if (!this.opts.shopOpen(state, front.shop)) continue;
      open.add(front.shop);
      const [r0, r1] = railEnds(front, U.ticket);
      // 高峰的下单时段里雨棚伸得更长、条纹更深，开高峰时圈走到哪家店，哪家店的雨棚就拉出来
      const away = rush === null ? 0 : Math.hypot(front.origin.x - rush.from.x, front.origin.y - rush.from.y) / rush.reach;
      const pull = rush === null ? null : awningPull(rush.ageMs, away, AWNING_REST_SHARE, calm);
      const busy = rush !== null && pull === null && awningReached(rush.ageMs, away, calm);
      const tex = this.dyn.shopFront(front.awningStart, front.awningWidth, r0, r1, busy);
      const spr = P.shopFronts.next();
      spr.texture = tex;
      spr.anchor.set(tex.defaultAnchor?.x ?? 0, tex.defaultAnchor?.y ?? 0);
      const p = board.toBoard(front.origin.x, front.origin.y);
      spr.position.set(p.x, p.y);
      spr.rotation = board.angle + (front.angle * Math.PI) / 180;
      spr.scale.set(1);
      if (pull !== null) {
        const awning = P.awnings.next();
        const at = frontPoint(front, front.awningStart, 0);
        const q = board.toBoard(at.x, at.y);
        awning.texture = this.dyn.busyAwning(front.awningWidth);
        awning.anchor.set(awning.texture.defaultAnchor?.x ?? 0, awning.texture.defaultAnchor?.y ?? 0);
        awning.position.set(q.x, q.y);
        awning.rotation = spr.rotation;
        awning.scale.set(1, pull);
      }
      const corners = [frontPoint(front, r0 - 6, 0), frontPoint(front, r1 + 6, 0), frontPoint(front, r0 - 6, depth), frontPoint(front, r1 + 6, depth)].map((w) => board.toBoard(w.x, w.y));
      const zx0 = Math.min(...corners.map((q) => q.x));
      const zy0 = Math.min(...corners.map((q) => q.y));
      const zone: Rect = { x: zx0, y: zy0, w: Math.max(...corners.map((q) => q.x)) - zx0, h: Math.max(...corners.map((q) => q.y)) - zy0 };
      occupied.push(zone);
      const name = this.opts.shopName(front.shop);
      if (name !== null) {
        const nt = this.dyn.label(name, this.opts.sansFont, 13);
        const ns = P.shopNames.next();
        ns.texture = nt;
        ns.anchor.set(nt.defaultAnchor?.x ?? 0, nt.defaultAnchor?.y ?? 0);
        // 分片区烘焙时店名的位置是按现在的字号重新挑的，整块烘焙时用城市生成时挑的
        const origin = placedNames?.get(front.shop) ?? front.name;
        const q = board.toBoard(origin.x, origin.y);
        ns.position.set(q.x, q.y);
        ns.rotation = board.angle;
        ns.scale.set(U.text);
        // 店名也算占着的地方，等降落的字不压在它上面
        const lw = nt.width * U.text;
        const lh = nt.height * U.text;
        const ax = (nt.defaultAnchor?.x ?? 0) * lw;
        const ay = (nt.defaultAnchor?.y ?? 0) * lh;
        const cos = Math.cos(board.angle);
        const sin = Math.sin(board.angle);
        const nameCorners = (
          [
            [-ax, -ay],
            [lw - ax, -ay],
            [-ax, lh - ay],
            [lw - ax, lh - ay],
          ] as const
        ).map(([lx, ly]) => ({ x: q.x + lx * cos - ly * sin, y: q.y + lx * sin + ly * cos }));
        const nx0 = Math.min(...nameCorners.map((c) => c.x));
        const ny0 = Math.min(...nameCorners.map((c) => c.y));
        const nameRect: Rect = { x: nx0, y: ny0, w: Math.max(...nameCorners.map((c) => c.x)) - nx0, h: Math.max(...nameCorners.map((c) => c.y)) - ny0 };
        // 小票放大之后票杆和小票伸得更远，可能压住店名：把店名挪到小票和票杆外面。不放大时城市生成已经让开了。
        // 重新挑过位置的店名已经躲开了自己的门面，不用再挪
        const clear = placedNames === null && U.ticket > 1 ? moveClear(nameRect, zone, occupied.slice(0, -1)) : { x: 0, y: 0 };
        let shown = nameRect;
        if (clear.x !== 0 || clear.y !== 0) {
          ns.position.set(q.x + clear.x, q.y + clear.y);
          shown = { x: nameRect.x + clear.x, y: nameRect.y + clear.y, w: nameRect.w, h: nameRect.h };
        }
        occupied.push(shown);
        this.nameBoxes.push({ shop: front.shop, ...shown });
      }
    }
    const packerAt = mealPackerShop(state);
    const packerFront = packerAt === null ? undefined : this.frontByShop.get(packerAt);
    if (packerFront !== undefined && open.has(packerFront.shop)) {
      const candidates = mealPackerSpots(packerFront, U.ticket, U.mark).map(({ x, y }) => board.toBoard(x, y));
      const w = (CLERK_WIDTH + 3) * U.mark;
      const h = (CLERK_HEIGHT + 3) * U.mark;
      const target = pickLabelSpot(candidates, w, h, occupied, [], this.content ?? this.visible());
      // 换了出餐的店就走过去
      const at = this.walkers.place('mealPacker', `shop:${packerFront.shop}`, target, t0);
      this.placeStaffMember('mealPacker', at, U.mark);
      staffLabels.push({ role: 'mealPacker', at, scale: U.mark });
      occupied.push(fromCenter(at.x, at.y, w, h));
      this.stats.mealPackerAt = packerFront.shop;
    }
    // 东站联系人：有列车接驳的日子，从早上起站在站台南侧的站前交接点
    this.stats.eastContacts = 0;
    if (this.contactSpot !== null && eastTrainActivity(state) !== null) {
      const target = board.toBoard(this.contactSpot.x, this.contactSpot.y);
      const at = this.walkers.place('eastContact', 'east', target, t0);
      this.placeStaffMember('eastContact', at, U.mark);
      staffLabels.push({ role: 'eastContact', at, scale: U.mark });
      occupied.push(this.personBox(at, U.mark));
      this.stats.eastContacts = 1;
    }
    const garage = groundDutyStation(state);
    if (garage !== null) {
      const spot = groundStationSpots(state).find(s => s.station === garage);
      if (spot) {
        const center = board.toBoard(spot.x, spot.y);
        // 限飞框是独立的界面层。把四角投到画板上，让名牌避开红线与车库图标。
        const zone = state.config.dailyRestriction!;
        const corners = [zone.x0, zone.x1].flatMap(x => [zone.y0, zone.y1].map(y => board.toBoard(x, y)));
        const xs = corners.map(v => v.x);
        const ys = corners.map(v => v.y);
        const avoid = [{ x: Math.min(...xs), y: Math.min(...ys),
          w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) },
          fromCenter(center.x, center.y, 24 * U.mark, 24 * U.mark)];
        const choices = ([[-24, 0], [24, 0], [0, -24], [0, 24]] as const).map(([dx, dy]) =>
          ({ x: center.x + dx * U.mark, y: center.y + dy * U.mark }));
        const target = pickLabelSpot(choices, (CLERK_WIDTH + 4) * U.mark, (CLERK_HEIGHT + 4) * U.mark,
          occupied, avoid, this.content ?? this.visible());
        const at = this.walkers.place('coordinator', 'garage-' + String(garage), target, t0);
        this.placeStaffMember('coordinator', at, U.mark);
        staffLabels.push({ role: 'coordinator', at, scale: U.mark, avoid });
        occupied.push(this.personBox(at, U.mark));
      }
    }
    this.walkers.end();
    this.stats.staffWalking = this.walkers.walking().length;
    this.placeStaffLabels(staffLabels, occupied, frame.staff);
    let ticketCount = 0;
    let businessBadgeCount = 0;
    for (const group of shops) {
      const front = this.frontByShop.get(group.shop);
      if (front === undefined || !open.has(group.shop)) continue;
      const color = stationPaletteIndex(state, group.nearestStation);
      // 变红的小票放大，画在同一家店别的小票上面
      const placements = placeTickets(front, group.shown, U.ticket);
      for (const placed of [...placements.filter((one) => one.ticket.redFor < 0), ...placements.filter((one) => one.ticket.redFor >= 0)]) {
        const t = placed.ticket;
        const sprite = P.tickets.next();
        const red = t.redFor < 0 ? null : this.warnings.age(t.order, stepsToMs(t.redFor, rate), this.playMs);
        const pressed = this.pressAge(state, t.order, nowSteps, rate, t0);
        const swell = (red === null ? 1 : t.state === 'late' ? LATE_SCALE : calm ? WARN_SCALE : warnScale(red)) * (pressed === null || calm ? 1 : pressScale(pressed));
        const sway = red === null || calm || t.state === 'late' ? 0 : warnSway(this.playMs, t.order);
        sprite.texture = this.atlas.ticket(t.state, color, t.bar);
        sprite.anchor.set(sprite.texture.defaultAnchor?.x ?? 0.5, sprite.texture.defaultAnchor?.y ?? 0);
        const p = board.toBoard(placed.clip.x, placed.clip.y);
        sprite.position.set(p.x, p.y);
        sprite.rotation = board.angle + ((front.angle + placed.tilt + sway) * Math.PI) / 180;
        sprite.scale.set(U.ticket * swell);
        ticketCount += 1;
        if (t.businessLine !== undefined) {
          const badge = P.businessBadges.next();
          badge.texture = this.atlas.get(`ticket:business:${t.businessLine}`);
          badge.anchor.copyFrom(sprite.anchor);
          badge.position.copyFrom(sprite.position);
          badge.rotation = sprite.rotation;
          badge.scale.copyFrom(sprite.scale);
          businessBadgeCount += 1;
        }
        const cp = board.toBoard(placed.center.x, placed.center.y);
        this.ticketPoints.push({ order: t.order, x: cp.x, y: cp.y });
        const rank = frame.ranks.get(t.order);
        // 小票放大时名次的圈跟着往下让
        const rp = board.toBoard(placed.rank.x, placed.rank.y);
        const dp = { x: p.x + (rp.x - p.x) * (1 + (swell - 1) * 0.8), y: p.y + (rp.y - p.y) * (1 + (swell - 1) * 0.8) };
        if (rank !== undefined && rank <= frame.rankLimit) {
          const dt2 = this.atlas.digit(rank);
          if (dt2 !== null) {
            const d = P.digits.next();
            d.texture = dt2;
            d.anchor.set(0.5, 0.5);
            d.position.set(dp.x, dp.y);
            d.rotation = 0;
            d.scale.set(U.ticket);
          }
        }
        // 点过的小票：一圈细线，下面写它现在排到第几
        if (pressed !== null) {
          this.placeRipple(cp, pressed, calm, U.ticket * 0.9, P);
          const alpha = queuedAlpha(pressed);
          if (rank !== undefined && alpha > 0) this.placeNote(fmt(STR.hud.queued, { rank }), QUEUED_SIZE, dp.x, dp.y + QUEUED_DROP * U.ticket, alpha, P);
        }
      }
      if (group.overflow > 0) {
        const [, r1] = railEnds(front, U.ticket);
        const text = P.overflowTexts.next();
        const label = fmt(STR.hud.overflow, { count: group.overflow });
        if (text.text !== label) text.text = label;
        text.anchor.set(0, 0.5);
        const w = frontPoint(front, r1 + 8 * U.ticket, 14.2 + 5.8 * U.ticket);
        const p = board.toBoard(w.x, w.y);
        text.position.set(p.x, p.y);
        text.rotation = 0;
        text.scale.set(U.text);
      }
    }
    this.stats.tickets = ticketCount;
    this.stats.businessBadges = businessBadgeCount;
    this.placeHoldLabels(pendingHold, occupied, covered, P.holdTexts);

    // 送餐目的地
    for (const dest of destinations(state)) {
      const spr = P.dest.next();
      spr.texture = this.atlas.get(dest.active ? 'dest:1' : 'dest:0');
      spr.anchor.set(0.5, 0.5);
      const p = board.toBoard(dest.x, dest.y);
      spr.position.set(p.x, p.y);
      spr.rotation = board.angle;
      spr.scale.set(U.mark);
    }

    // 送达和退单的记号
    for (const mark of activeMarks(state, nowSteps, first)) {
      const spr = P.marks.next();
      spr.texture = this.atlas.get(mark.kind);
      spr.anchor.set(0.5, 0.5);
      // 退单的叉留在票杆的左端，原来挂小票的地方旁边
      const front = mark.shop >= 0 ? this.frontByShop.get(mark.shop) : undefined;
      const at = front === undefined ? mark : frontPoint(front, railEnds(front, U.ticket)[0] - 11 * U.mark, 14);
      const p = board.toBoard(at.x, at.y);
      spr.position.set(p.x, p.y);
      spr.rotation = board.angle;
      spr.scale.set(U.mark);
      spr.alpha = mark.alpha;
      if (mark.kind === 'cancel') continue;
      // 送达：对勾盖下来，准时的向外走一圈细线，上面写这一单的收入
      const age = this.stamps.age(mark.order, stepsToMs(mark.age, rate), this.playMs);
      if (!calm) spr.scale.set(U.mark * stampScale(age));
      if (mark.kind === 'ontime') this.placeRipple(p, age, calm, U.mark, P);
      const paid = coin(age, calm);
      const amount = Math.floor(mark.income + 1e-6);
      if (paid !== null && amount > 0) this.placeNote(fmt(STR.hud.earned, { amount }), COIN_SIZE, p.x, p.y - (COIN_LIFT + COIN_RISE * paid.rise) * U.mark, paid.alpha, P);
    }

    // 飞机、影子、航线
    for (const batch of [...this.tail.flat(), ...this.lead]) batch.begin();
    let droneCount = 0;
    const seats = this.transferSeats.update(state, nowSteps);
    for (const d of state.drones) {
      if (d.removed) continue;
      droneCount += 1;
      const swell = refit === null || calm ? 1 : fleetPulse(refit, droneCount - 1);
      this.placeDrone(frame, d, stationGeo, slotOf, holdSlot, seconds, roofRects, seats, swell, t0, P);
    }
    this.stats.chargeMarks = P.transferMarks.active;
    this.stats.transferQueued = [...seats.values()].filter((seat) => seat.kind === 'queue').length;
    this.placeGround(frame, roofRects, P);
    this.stats.drones = droneCount;
    this.stats.handoverRings = P.handoverRings.active;
    let quads = 0;
    for (const batch of [...this.tail.flat(), ...this.lead]) {
      batch.end();
      quads += batch.quads;
    }
    this.stats.routeQuads = quads;
    this.stats.ripples = P.ripples.active;
    this.stats.notes = P.notes.active;
    this.stats.awnings = P.awnings.active;
    for (const one of births) one.end();
    for (const pool of Object.values(P)) pool.end();

    // 雨
    if (this.look === 'rain' && this.rainFar !== null && this.rainNear !== null) {
      this.rainFar.tilePosition.x += 18 * dt;
      this.rainFar.tilePosition.y += 210 * dt;
      this.rainNear.tilePosition.x += 34 * dt;
      this.rainNear.tilePosition.y += 330 * dt;
    }
    this.updateRoutes(frame.routes);
    this.stats.updateMs = performance.now() - t0;
  }

  // ---- 短动作 ----
  /** 向外走的一圈细线，size 是走到头时放大几倍。过了时间，或者减少动态效果时不画。 */
  private placeRipple(at: Vec, ageMs: number, calm: boolean, size: number, P: MapRenderer['pools']): void {
    const ring = ripple(ageMs, calm);
    if (ring === null) return;
    const spr = P.ripples.next();
    spr.texture = this.atlas.get('ripple');
    spr.anchor.set(0.5, 0.5);
    spr.position.set(at.x, at.y);
    spr.scale.set(size * ring.scale);
    spr.alpha = ring.alpha;
  }

  /** 地图上的一个手写短字，正着写，(x, y) 是字的正中。 */
  private placeNote(text: string, size: number, x: number, y: number, alpha: number, P: MapRenderer['pools']): void {
    const spr = P.notes.next();
    spr.texture = this.dyn.note(text, size);
    spr.anchor.set(0.5, 0.5);
    spr.position.set(x, y);
    spr.rotation = 0;
    spr.scale.set(this.units.text);
    spr.alpha = alpha;
  }

  /** 玩家点过这张小票多久了，没有点过，或者早就点过时为 null。 */
  private pressAge(state: SimState, order: number, nowSteps: number, rate: number, nowMs: number): number | null {
    const at = orderById(state, order)?.manualAt ?? -1;
    if (at < 0) return null;
    const age = this.presses.age(order, stepsToMs(nowSteps - at, rate), nowMs);
    return age < QUEUED_MS ? age : null;
  }

  /** 在高峰的下单时段里时，开高峰过了多久，圈从哪座站走出去，要走多远才到最远的一家店。不在时段里为 null。 */
  private rushNow(state: SimState, nowSteps: number, rate: number, from: Vec | undefined): Rush | null {
    const start = rushStart(nowSteps);
    if (start === null || from === undefined) return null;
    const ageMs = this.rushes.age(start, stepsToMs(nowSteps - start, rate), this.playMs);
    let reach = 1;
    for (const front of this.opts.city.shops) {
      if (this.opts.shopOpen(state, front.shop)) reach = Math.max(reach, Math.hypot(front.origin.x - from.x, front.origin.y - from.y));
    }
    return { ageMs, from, reach: reach * RING_REACH };
  }

  /** 开高峰的圈：一圈细线从站点走出去，走到最远的店外面就没有了。线宽不随圈变大。 */
  private drawRushRing(rush: Rush | null, calm: boolean): void {
    const ring = this.rushCircle;
    ring.begin();
    const now = rush === null ? null : rushRing(rush.ageMs, calm);
    if (rush !== null && now !== null) {
      const c = this.opts.board.toBoard(rush.from.x, rush.from.y);
      const r = rush.reach * now.radius;
      const width = RING_WIDTH * this.units.line;
      for (let i = 0; i < RING_SEGMENTS; i++) {
        const a = (i / RING_SEGMENTS) * Math.PI * 2;
        const b = ((i + 1) / RING_SEGMENTS) * Math.PI * 2;
        ring.segment(c.x + r * Math.cos(a), c.y + r * Math.sin(a), c.x + r * Math.cos(b), c.y + r * Math.sin(b), width);
      }
      ring.mesh.alpha = now.alpha;
    }
    ring.end();
  }

  // ---- 航线回放 ----
  /** 压暗的一层用白天的蓝黑，四种状态下都比纸面深。夜间纸面本来就深，压得轻一点。 */
  private veilAlpha(): number {
    return this.theme.dark ? REPLAY_VEIL_ALPHA_DARK : REPLAY_VEIL_ALPHA;
  }

  private buildReplay(): void {
    const veil = new Sprite(Texture.WHITE);
    veil.tint = hexToInt(BASE_COLORS.ink);
    veil.alpha = this.veilAlpha();
    this.replayVeil = veil;
    this.layoutVeil();
    this.replayRoot.addChild(veil);
    this.replayRoot.addChild(this.replayWorld);
    this.replayRoot.visible = false;
    this.app.stage.addChild(this.replayRoot);
  }

  private layoutVeil(): void {
    if (this.replayVeil === null) return;
    this.replayVeil.width = this.width;
    this.replayVeil.height = this.height;
  }

  private replayBatches(): { readonly lines: readonly QuadBatch[]; readonly cross: QuadBatch } {
    if (this.replayCross === null) {
      this.replayLines = MAP_STATION_COLOR_NAMES.map((_, c) => {
        const batch = new QuadBatch(REPLAY_CAPACITY, hexToInt(mapStationColor(this.theme.pal, c)), REPLAY_ALPHA, 'normal');
        this.replayWorld.addChild(batch.mesh);
        return batch;
      });
      this.replayCross = new QuadBatch(REPLAY_CAPACITY / 8, hexToInt(this.theme.pal.red), 0.92, 'normal');
      this.replayWorld.addChild(this.replayCross.mesh);
    }
    return { lines: this.replayLines, cross: this.replayCross };
  }

  private replayPoints(overlay: RouteOverlay): readonly (readonly Vec[])[] {
    if (this.replayBoard !== null && this.replayBoard.overlay === overlay) return this.replayBoard.points;
    const board = this.opts.board;
    const points = overlay.lines.map((one) => one.points.map((p) => board.toBoard(p.x, p.y)));
    this.replayBoard = { overlay, points };
    return points;
  }

  /**
   * 航线回放：把地图压暗一层，叠上各趟航线和取消订单的小叉。线是起飞站的颜色，半透明，叠得多的地方颜色自然变深，超时的一段画虚线。
   * 每趟航线到它的时刻才开始画，用 overlay.reveal 步画完。没有回看时整层不显示，数据、进度和线宽的倍数都没变时不重画。
   */
  private updateRoutes(frame: RouteFrame | undefined): void {
    if (frame === undefined) {
      this.replayRoot.visible = false;
      this.replayDrawn = null;
      this.stats.replayQuads = 0;
      return;
    }
    this.replayRoot.visible = true;
    const { overlay, step } = frame;
    const unit = this.units.line;
    const last = this.replayDrawn;
    if (last !== null && last.overlay === overlay && last.step === step && last.line === unit) {
      this.stats.replayQuads = last.quads;
      return;
    }
    const board = this.opts.board;
    const batches = this.replayBatches();
    const all = [...batches.lines, batches.cross];
    for (const batch of all) batch.begin();
    const points = this.replayPoints(overlay);
    const width = REPLAY_WIDTH * unit;
    const dash = REPLAY_DASH * unit;
    const gap = REPLAY_GAP * unit;
    overlay.lines.forEach((one, i) => {
      const fraction = revealFraction(one.at, overlay.reveal, step);
      if (fraction <= 0) return;
      const batch = batches.lines[one.color] ?? (batches.lines[0] as QuadBatch);
      for (const run of revealRuns(points[i] as readonly Vec[], one.late, fraction)) {
        if (run.late) batch.dashed([run.x0, run.y0, run.x1, run.y1], width, dash, gap, 0);
        else batch.segment(run.x0, run.y0, run.x1, run.y1, width);
      }
    });
    for (const cross of overlay.crosses) {
      if (step < cross.at) continue;
      const at = board.toBoard(cross.x, cross.y);
      for (const [x0, y0, x1, y1] of crossStrokes(at.x, at.y, REPLAY_CROSS_ARM * unit)) batches.cross.segment(x0, y0, x1, y1, REPLAY_CROSS_WIDTH * unit);
    }
    let quads = 0;
    for (const batch of all) {
      batch.end();
      quads += batch.quads;
    }
    this.stats.replayQuads = quads;
    this.replayDrawn = { overlay, step, line: unit, quads };
  }

  /**
   * 地面配送：车能走的路段沿街画成蓝黑的浅色虚线（被站点屋顶盖住的部分去掉），车库和广场内收货点各一个小标记，
   * 车按两步之间的插值位置画，朝着前进方向，载货时车顶有小箱，取餐和送达时外面转一圈。没有地面配送的状态什么也不画。
   */
  private placeGround(frame: RenderFrame, roofRects: readonly Rect[], P: MapRenderer['pools']): void {
    const { state } = frame;
    const board = this.opts.board;
    const U = this.units;
    this.roads.begin();
    const roads = groundRoads(state);
    for (const road of roads) {
      for (const piece of this.clipRun([road.a, road.b], roofRects)) {
        const flat = piece.flatMap((p) => {
          const q = board.toBoard(p.x, p.y);
          return [q.x, q.y];
        });
        this.roads.dashed(flat, ROAD_WIDTH * U.line, ROAD_DASH * U.line, ROAD_GAP * U.line, 0);
      }
    }
    this.roads.end();
    this.stats.roads = roads.length;
    const stations = groundStationSpots(state);
    const drops = groundDropMarks(state);
    // 选中的车库：先放外面的一圈，小标记画在圈上面
    const chosen = frame.selectedGround === undefined || frame.selectedGround === null ? undefined : stations.find((spot) => spot.station === frame.selectedGround);
    if (chosen !== undefined) {
      const ring = P.groundMarks.next();
      ring.texture = this.atlas.get('groundSelect');
      ring.anchor.set(0.5, 0.5);
      const p = board.toBoard(chosen.x, chosen.y);
      ring.position.set(p.x, p.y);
      ring.rotation = board.angle;
      ring.scale.set(U.mark);
    }
    for (const [name, marks] of [['groundStation', stations], ['groundDrop', drops]] as const) {
      for (const at of marks) {
        const spr = P.groundMarks.next();
        spr.texture = this.atlas.get(name);
        spr.anchor.set(0.5, 0.5);
        const p = board.toBoard(at.x, at.y);
        spr.position.set(p.x, p.y);
        spr.rotation = board.angle;
        spr.scale.set(U.mark);
      }
    }
    this.stats.groundStations = stations.length;
    this.stats.groundDrops = drops.length;
    const vehicles = vehicleFrames(state, frame.prevVehicles, frame.alpha, frame.nowSteps, this.vehicleHeadings);
    for (const v of vehicles) {
      this.vehicleHeadings.set(v.id, v.heading);
      const p = board.toBoard(v.x, v.y);
      if (v.handover !== null) {
        const ring = P.handoverRings.next();
        ring.texture = this.atlas.get('handover');
        ring.anchor.set(0.5, 0.5);
        ring.position.set(p.x, p.y);
        ring.rotation = board.angle + v.handover * Math.PI * 2;
        ring.scale.set(U.mark);
      }
      const spr = P.vehicles.next();
      spr.texture = this.atlas.vehicle(v.color, v.cargo);
      spr.anchor.set(0.5, 0.5);
      spr.position.set(p.x, p.y);
      spr.rotation = v.heading + board.angle;
      spr.scale.set(U.drone * VEHICLE_SCALE);
    }
    this.stats.vehicles = vehicles.length;
  }

  private placeStaffMember(role: StaffRole, at: Vec, scale: number): void {
    const person = this.pools.staff.next();
    person.texture = this.atlas.get(role);
    person.anchor.set(0.5, 0.5);
    person.position.set(at.x, at.y);
    person.rotation = this.opts.board.angle;
    person.scale.set(scale);
  }

  /** 人物在画板上占的外接框：人物跟着画板转了角，所以比原来的 11 乘 16 稍大。 */
  private personBox(at: Vec, scale: number): Rect {
    const a = this.opts.board.angle;
    const w = CLERK_WIDTH * scale;
    const h = CLERK_HEIGHT * scale;
    return fromCenter(at.x, at.y, Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)), Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a)));
  }

  /**
   * 人物的名牌、状态一行和总览里的小圆点。每个人物这一帧画成什么样由 staffMark 定：
   * 全城总览时只画人，有事的人头上加一个小圆点，查看本区或者人物被点开时画名牌，有状态的再在名牌旁边加一行。
   * 名牌和状态叠成一块，名牌靠着人物，躲开已经占着的地方。可以点选的人物同时记下位置，点选用。
   */
  private placeStaffLabels(labels: readonly StaffLabel[], occupied: Rect[], staff: StaffFrame | undefined): void {
    const view = this.content ?? this.visible();
    const scale = this.units.mark;
    const board = this.opts.board;
    const overview = staff?.overview === true;
    const placed: Rect[] = [];
    for (const { role, at, scale: personScale, avoid } of labels) {
      const id = staffIdOf(role);
      const line = id === null ? null : staff?.lines[id] ?? null;
      const mark = staffMark(overview, id !== null && staff?.opened === id, line !== null);
      if (id !== null) this.staffPoints.push({ id, x: at.x, y: at.y, w: CLERK_WIDTH * personScale, h: CLERK_HEIGHT * personScale, mark, line });
      if (mark === 'bare') continue;
      if (mark === 'dot') {
        // 小圆点在头顶，沿着人物自己的朝上方向（人物跟着画板转了角）
        const rise = (CLERK_HEIGHT / 2 + 5) * personScale;
        const dot = this.pools.staffDots.next();
        dot.texture = this.atlas.get('staffDot');
        dot.anchor.set(0.5, 0.5);
        dot.position.set(at.x + rise * Math.sin(board.angle), at.y - rise * Math.cos(board.angle));
        dot.rotation = 0;
        dot.scale.set(personScale);
        this.stats.staffDots = (this.stats.staffDots ?? 0) + 1;
        continue;
      }
      const label = this.pools.staffLabels.next();
      label.texture = this.atlas.get(`${role}:name`);
      label.anchor.set(0.5, 0.5);
      label.scale.set(scale);
      const tag = { w: label.texture.width * scale, h: label.texture.height * scale };
      let status: Sprite | null = null;
      let statusSize = { w: 0, h: 0 };
      if (line !== null) {
        status = this.pools.staffStatuses.next();
        status.texture = this.dyn.staffStatus(line, this.opts.sansFont);
        status.anchor.set(0.5, 0.5);
        status.scale.set(scale);
        statusSize = { w: status.texture.width * scale, h: status.texture.height * scale };
      }
      const block = stackLines(status === null ? [tag] : [tag, statusSize], LABEL_LINE_GAP);
      const dx = block.w / 2 + (CLERK_WIDTH / 2 + 4) * personScale;
      const dy = block.h / 2 + (CLERK_HEIGHT / 2 + 4) * personScale;
      const { x, y } = at;
      const spots = [
        { x, y: y - dy }, { x, y: y + dy },
        { x: x - dx, y }, { x: x + dx, y },
        { x: x - dx, y: y - dy * 0.6 }, { x: x + dx, y: y - dy * 0.6 },
        { x: x - dx, y: y + dy * 0.6 }, { x: x + dx, y: y + dy * 0.6 },
      ];
      const spot = pickLabelSpot(spots, block.w, block.h, occupied, avoid ? [...placed, ...avoid] : placed, view);
      // 名牌靠着人物：这一块在人物上方时状态一行叠在名牌上面，其余时候叠在下面
      const above = status !== null && spot.y < at.y;
      const stacked = status === null ? block : stackLines(above ? [statusSize, tag] : [tag, statusSize], LABEL_LINE_GAP);
      const tagAt = status === null ? stacked.centers[0] as Vec : stacked.centers[above ? 1 : 0] as Vec;
      label.position.set(spot.x + tagAt.x, spot.y + tagAt.y);
      this.stats.staffTags = (this.stats.staffTags ?? 0) + 1;
      if (status !== null) {
        const statusAt = stacked.centers[above ? 0 : 1] as Vec;
        status.position.set(spot.x + statusAt.x, spot.y + statusAt.y);
        this.stats.staffStatuses = (this.stats.staffStatuses ?? 0) + 1;
      }
      placed.push(fromCenter(spot.x, spot.y, block.w, block.h));
    }
    occupied.push(...placed);
  }

  private placeDrone(
    frame: RenderFrame,
    d: Drone,
    geo: Map<number, StationGeo>,
    slotOf: Map<number, number>,
    holdSlot: ReturnType<typeof holdingSlots>['slots'],
    seconds: number,
    roofRects: readonly Rect[],
    seats: ReadonlyMap<number, TransferSeat>,
    swell: number,
    nowMs: number,
    P: MapRenderer['pools'],
  ): void {
    const { state, alpha, nowSteps } = frame;
    const board = this.opts.board;
    const U = this.units;
    const color = stationPaletteIndex(state, d.home);
    const low = d.battery < droneLowBatteryLine(state, d);
    const cargoDrone = d.kind === 'cargo';
    const station = d.station >= 0 ? geo.get(d.station) : undefined;
    const firstSlot = station !== undefined && slotOf.has(d.id) ? station.slots[slotOf.get(d.id) as number] : undefined;
    // 货运无人机占一行的两个停机位，画在两个位置的中间
    const secondSlot = cargoDrone && station !== undefined && firstSlot !== undefined ? station.slots[(slotOf.get(d.id) as number) + 1] : undefined;
    const slotPos = firstSlot !== undefined && secondSlot !== undefined ? { x: (firstSlot.x + secondSlot.x) / 2, y: (firstSlot.y + secondSlot.y) / 2 } : firstSlot;
    let x = lerp(frame.prevX[d.id] ?? d.x, d.x, alpha);
    let y = lerp(frame.prevY[d.id] ?? d.y, d.y, alpha);
    let scale = 1;
    let altitude = 0.85;
    let casing = true;
    let parked = false;
    let heading: number | null = null;
    const seat = d.state === DroneState.Charge || d.state === DroneState.TransferQueue ? seats.get(d.id) : undefined;
    const bought = frame.calm === true ? null : this.installs.age(cargoDrone ? 'cargo' : 'drone', d.home, nowMs, d.id);
    let spinSeconds = seconds;
    switch (d.state) {
      case DroneState.Dock:
      case DroneState.TakeoffQueue:
        if (station !== undefined && slotPos !== undefined) {
          x = slotPos.x;
          y = slotPos.y;
        } else if (station !== undefined) {
          x = station.center.x;
          y = station.center.y;
        }
        parked = true;
        scale = cargoDrone ? CARGO_PARKED_SCALE : PARKED_SCALE;
        altitude = 0;
        casing = false;
        // 新买的无人机从高处落到停机位，和降落的样子一样，旋翼按墙上的时间转，暂停着买也看得到
        if (bought !== null && bought < DRONE_MS) {
          const p = dropIn(bought);
          parked = false;
          scale = lerp(DROP_FROM, scale, p);
          altitude = 1 - p;
          casing = p < 0.8;
          spinSeconds = nowMs / 1000;
        }
        break;
      case DroneState.Takeoff: {
        const p = ease(1 - (d.tEnd - nowSteps) / fleetActionSteps(state, TAKEOFF_STEPS));
        if (station !== undefined && slotPos !== undefined) {
          x = lerp(slotPos.x, station.center.x, p);
          y = lerp(slotPos.y, station.center.y, p);
        }
        scale = lerp(cargoDrone ? CARGO_PARKED_SCALE : PARKED_SCALE, 1, p);
        altitude = p;
        casing = p > 0.35;
        const stop = d.route[0];
        if (stop !== undefined) {
          const order = orderById(state, stop.order);
          const m = order === undefined ? undefined : state.world.merchants[order.merchant];
          if (m !== undefined) heading = headingOf(x, y, m.x, m.y);
        }
        break;
      }
      case DroneState.Land: {
        const p = ease(1 - (d.tEnd - nowSteps) / fleetActionSteps(state, LAND_STEPS));
        if (station !== undefined && slotPos !== undefined) {
          x = lerp(station.center.x, slotPos.x, p);
          y = lerp(station.center.y, slotPos.y, p);
        }
        scale = lerp(1, cargoDrone ? CARGO_PARKED_SCALE : PARKED_SCALE, p);
        altitude = 1 - p;
        casing = p < 0.65;
        break;
      }
      case DroneState.LandQueue: {
        const slot = holdSlot.get(d.id);
        if (station !== undefined) {
          const e = holdEase(nowSteps - d.queuedAt);
          if (slot !== undefined) {
            const o = orbitOffset(station.radius, slot.index, slot.count, seconds);
            x = lerp(station.center.x, station.center.x + o.x, e);
            y = lerp(station.center.y, station.center.y + o.y, e);
            // 顺时针转，机头朝切线方向
            heading = headingOf(0, 0, -o.y, o.x);
          } else {
            x = station.center.x;
            y = station.center.y;
          }
        }
        altitude = 0.8;
        break;
      }
      // 在充电站充电或排队：从平台中心落到充电位或排队的位置，落定之后和停着的飞机一样画。落下来的过程里是飞着的样子，越落越小
      case DroneState.Charge:
      case DroneState.TransferQueue: {
        if (seat === undefined) break;
        const p = landingProgress(seat);
        const at = seatPosition(seat);
        x = at.x;
        y = at.y;
        const rest = cargoDrone ? SEAT_SCALE_CARGO : SEAT_SCALE;
        if (p >= 1) {
          parked = true;
          scale = rest;
          altitude = 0;
          casing = false;
        } else {
          scale = lerp(1, rest, p);
          altitude = 1 - p;
          casing = p < 0.65;
        }
        break;
      }
      default:
        break;
    }
    if (d.state === DroneState.Fly) {
      heading = headingOf(x, y, d.tx, d.ty);
      this.drawRoute(d, x, y, color, roofRects, board);
    }
    const bp = board.toBoard(x, y);
    if (d.state === DroneState.Pick || d.state === DroneState.Drop) {
      const duration = fleetActionSteps(state, d.state === DroneState.Pick ? PICK_STEPS : DROP_STEPS);
      const progress = Math.max(0, Math.min(1, 1 - (d.tEnd - nowSteps) / duration));
      const ring = P.handoverRings.next();
      ring.texture = this.atlas.get('handover');
      ring.anchor.set(0.5, 0.5);
      ring.position.set(bp.x, bp.y);
      ring.rotation = board.angle + progress * Math.PI * 2;
      ring.scale.set(U.mark);
    }
    // 朝向：世界里的朝向加上画板的转角
    let h = heading === null ? this.headings.get(d.id) : heading + board.angle;
    if (h === undefined) h = board.angle;
    if (d.state === DroneState.Fly && Math.hypot(d.tx - x, d.ty - y) < 0.5) h = this.headings.get(d.id) ?? h;
    this.headings.set(d.id, h);
    const cargo = d.onboard.length === 0 ? 0 : Math.min(3, Math.max(d.load, d.onboard.length));
    const frameIndex = Math.floor(spinSeconds * 16 + d.id * 3) % SPIN_FRAMES;
    if (parked) {
      const spr = P.parked.next();
      // 已接单、等起降口放行的飞机还在停机位上，图和停着不动的一样，停机位和起降口之间画一条短线，站点旁写架数。
      // 最小的镜头缩放下旋翼盘只有一个像素，转动看不出来，所以不为它另画旋翼的帧。等得不满 TAKEOFF_GRACE_STEPS 步的不算
      const waiting = showsTakeoffWait(d, nowSteps);
      spr.texture = cargoDrone ? this.dyn.cargoDrone(color, 0, 0, false, low) : this.atlas.drone(color, 0, 0, false, low);
      spr.anchor.set(0.5, 0.5);
      spr.position.set(bp.x, bp.y);
      spr.rotation = board.angle;
      spr.scale.set(scale * swell);
      if (waiting) this.stats.waiting = (this.stats.waiting ?? 0) + 1;
      if (waiting && station !== undefined && slotPos !== undefined) this.placeLink(slotPos, station.gate, board, P);
      if (d.loan !== undefined) this.placeLoanTag(bp, board, P);
      if (seat?.kind === 'charge') this.placeChargeMark(seat, P);
      return;
    }
    // 飞起来之后才放大：停在停机位上的飞机跟着屋顶的大小走，升空时越高放得越大
    const drawScale = scale * (1 + (U.drone - 1) * Math.min(1, altitude)) * swell;
    const spr = P.drones.next();
    spr.texture = cargoDrone ? this.dyn.cargoDrone(color, cargo, frameIndex, casing, low) : this.atlas.drone(color, cargo, frameIndex, casing, low);
    spr.anchor.set(0.5, 0.5);
    spr.position.set(bp.x, bp.y);
    spr.rotation = h;
    spr.scale.set(drawScale);
    if (altitude > 0.02) {
      const sh = P.shadows.next();
      sh.texture = cargoDrone ? this.dyn.cargoShadow() : this.atlas.shadow(cargo);
      sh.anchor.set(0.5, 0.5);
      sh.position.set(bp.x + 7 * altitude * drawScale, bp.y + 9 * altitude * drawScale);
      sh.rotation = h;
      sh.scale.set(drawScale);
      sh.alpha = this.theme.shadowAlpha;
    }
    if (d.loan !== undefined) this.placeLoanTag(bp, board, P);
  }

  /**
   * 充电站：每座一块小平台，选中的外面再画一圈，选址时候选位置上画虚影。平台和站点屋顶一样占着地方：航线在它上面断开，等降落的字躲开它。
   * 平台是地图上的东西，跟着镜头缩放，不像记号那样放大。
   */
  private placeTransfers(frame: RenderFrame, roofRects: Rect[], occupied: Rect[], P: MapRenderer['pools']): void {
    const { state } = frame;
    const board = this.opts.board;
    const sites = transferSites(state);
    for (const site of sites) {
      const rect = transferRect(site);
      roofRects.push(inflate(rect, 3));
      occupied.push(board.boundsOf(rect));
      const p = board.toBoard(site.x, site.y);
      const base = P.transferPlatforms.next();
      const tex = this.dyn.transferPlatform(site.slots);
      base.texture = tex;
      base.anchor.set(tex.defaultAnchor?.x ?? 0.5, tex.defaultAnchor?.y ?? 0.5);
      base.position.set(p.x, p.y);
      base.rotation = board.angle;
      base.scale.set(1);
      base.alpha = 1;
      if (frame.selectedTransfer === site.station) {
        const ring = P.transferPlatforms.next();
        const rt = this.dyn.transferSelection(site.slots);
        ring.texture = rt;
        ring.anchor.set(rt.defaultAnchor?.x ?? 0.5, rt.defaultAnchor?.y ?? 0.5);
        ring.position.set(p.x, p.y);
        ring.rotation = board.angle;
        ring.scale.set(1);
        ring.alpha = 1;
      }
    }
    this.stats.transfers = sites.length;
    let ghosts = 0;
    if (frame.transferSpots !== undefined && frame.transferSpots.length > 0) {
      const candidates = candidateSites(state);
      for (const ghost of frame.transferSpots) {
        const site = candidates.find((c) => c.spot === ghost.spot);
        if (site === undefined) continue;
        const p = board.toBoard(site.x, site.y);
        const spr = P.transferPlatforms.next();
        const tex = this.dyn.transferGhost(site.slots, ghost.hovered);
        spr.texture = tex;
        spr.anchor.set(tex.defaultAnchor?.x ?? 0.5, tex.defaultAnchor?.y ?? 0.5);
        spr.position.set(p.x, p.y);
        spr.rotation = board.angle;
        spr.scale.set(1);
        spr.alpha = ghost.ok ? 1 : 0.62;
        ghosts += 1;
      }
    }
    this.stats.transferGhosts = ghosts;
  }

  /** 正在充电的飞机旁边的闪电：在平台上沿的外面，正对着飞机停的充电位，随地图转角，大小和别的记号一样。 */
  private placeChargeMark(seat: TransferSeat, P: MapRenderer['pools']): void {
    const board = this.opts.board;
    const at = chargeMarkSpot(seat);
    const p = board.toBoard(at.x, at.y);
    const mark = P.transferMarks.next();
    mark.texture = this.atlas.get('chargeMark');
    mark.anchor.set(0.5, 0.5);
    mark.position.set(p.x, p.y);
    mark.rotation = board.angle;
    mark.scale.set(this.units.mark);
  }

  /** 借来的无人机旁边挂一块小牌，在机身的右上方，随地图转角，大小和别的记号一样。 */
  private placeLoanTag(bp: Vec, board: Board, P: MapRenderer['pools']): void {
    const U = this.units;
    const tag = P.loanTags.next();
    tag.texture = this.atlas.get('loanTag');
    tag.anchor.set(0.5, 0.5);
    tag.position.set(bp.x + 12 * U.mark, bp.y - 11 * U.mark);
    tag.rotation = board.angle;
    tag.scale.set(U.mark);
  }

  /**
   * 等起飞的飞机：从它的停机位朝起降口的环画一条短线，到最外一道环为止，纸白，窄窄的一条。线宽随镜头缩放放大，和航线一样。
   * 停机位本来就在环里面时不画。
   */
  private placeLink(from: Vec, gate: StationGeo['gate'], board: Board, P: MapRenderer['pools']): void {
    const a = board.toBoard(from.x, from.y);
    const dx = gate.x - a.x;
    const dy = gate.y - a.y;
    const length = Math.hypot(dx, dy) - gate.rim;
    if (length < LINK_MIN) return;
    const link = P.links.next();
    link.texture = Texture.WHITE;
    link.tint = hexToInt(this.theme.pal.paper);
    link.anchor.set(0, 0.5);
    link.position.set(a.x, a.y);
    link.rotation = Math.atan2(dy, dx);
    link.width = length;
    link.height = LINK_WIDTH * this.units.line;
    link.alpha = LINK_ALPHA;
    this.stats.links = (this.stats.links ?? 0) + 1;
  }

  /**
   * 分片区烘焙时给开着的店重新挑店名的位置（names.ts），按字号和开张的店缓存，字号和开张的店没变就不重新挑。
   * 整块烘焙时返回 null，店名用城市生成时挑的位置。返回的是字的原点（左端基线），世界坐标。
   */
  private shopNameOrigins(state: SimState): ReadonlyMap<number, Vec> | null {
    const world = this.nameWorld;
    const buildingDistrict = this.districtOfBuilding;
    if (world === null || buildingDistrict === null) return null;
    const units = this.moveUnits ?? this.units;
    const fronts = this.opts.city.shops.filter((f) => this.opts.shopOpen(state, f.shop) && this.opts.shopName(f.shop) !== null);
    const key = `${units.text}|${units.ticket}|${fronts.map((f) => f.shop).join(',')}`;
    if (this.nameCache !== null && this.nameCache.key === key) return this.nameCache.origins;
    const sites: NameSite[] = fronts.map((front) => {
      const nt = this.dyn.label(this.opts.shopName(front.shop) as string, this.opts.sansFont, 13);
      const w = nt.width * units.text;
      const h = nt.height * units.text;
      const district = buildingDistrict[front.building] as number;
      return {
        shop: front.shop,
        front,
        zone: frontZone(front, units.ticket),
        rail: railEnds(front, units.ticket),
        depth: frontDepth(units.ticket),
        size: { w, h, ax: (nt.defaultAnchor?.x ?? 0) * w, ay: (nt.defaultAnchor?.y ?? 0) * h },
        footprint: this.footprints[district] ?? [],
      };
    });
    const origins = placeNames(sites, world);
    this.nameCache = { key, origins };
    return origins;
  }

  /**
   * 站点旁的字：刚装好的东西、「{n} 架等待起飞」和「{n} 架等待降落」，有哪条写哪条，几条都有时按这个次序上下叠成一块，居中对齐，
   * 所以不会互相压住。整块先试圈的正上方，再试右上、左上、下面、两侧，取压住别的东西最少的位置，
   * 躲开站点屋顶（站号在屋顶上）、店的门面和票杆、店名、已经放好的字，也尽量不出画面。
   * covered 是界面物件盖着的地方，和已经放好的字一样加重算。有一头藏到小卡底下时，先试着往旁边挪开一点。
   */
  private placeHoldLabels(list: readonly HoldTag[], occupied: readonly Rect[], covered: readonly Rect[], pool: Pool<Text>): void {
    const placed: Rect[] = [...covered];
    const view: Rect = this.content ?? this.visible();
    const k = this.units.text;
    for (const tag of list) {
      const texts: Text[] = [];
      const lines = [...tag.notes];
      if (tag.takeoff > 0) lines.push({ text: fmt(STR.hud.takeoffQueue, { count: tag.takeoff }), alpha: 1 });
      if (tag.hold > 0) lines.push({ text: fmt(STR.hud.holding, { count: tag.hold }), alpha: 1 });
      for (const line of lines) {
        const text = pool.next();
        if (text.text !== line.text) text.text = line.text;
        text.anchor.set(0.5, 0.5);
        text.rotation = 0;
        text.scale.set(k);
        text.alpha = line.alpha;
        texts.push(text);
      }
      if (texts.length === 0) continue;
      const block = stackLines(
        texts.map((t) => ({ w: t.width, h: t.height })),
        LABEL_LINE_GAP * k,
      );
      const oneLine = (texts[0] as Text).height;
      const spots = slideClear(labelSpots(tag, block.w, k, block.h - oneLine), block.w, block.h, covered, 4 * k);
      const spot = pickLabelSpot(spots, block.w, block.h, occupied, placed, view);
      texts.forEach((t, i) => t.position.set(spot.x + (block.centers[i] as Vec).x, spot.y + (block.centers[i] as Vec).y));
      placed.push({ x: spot.x - block.w / 2, y: spot.y - block.h / 2, w: block.w, h: block.h });
    }
  }

  /** 航线：尾迹（三段逐段变淡，载货实线，空飞虚线）和指向目的地的点线，都在站点屋顶之外。 */
  private drawRoute(d: Drone, x: number, y: number, color: number, roofRects: readonly Rect[], board: Board): void {
    const k = this.units.line;
    const hist = this.trails.history(d.id);
    const pts: { x: number; y: number; loaded: boolean }[] = [...hist, { x, y, loaded: d.onboard.length > 0 }];
    const n = pts.length;
    if (n >= 2) {
      const buckets = 3;
      for (let b = 0; b < buckets; b++) {
        const lo = Math.floor(((n - 1) * b) / buckets);
        const hi = Math.floor(((n - 1) * (b + 1)) / buckets);
        if (hi <= lo) continue;
        // 这一档里按载货与否分成连续的几段
        let j = lo;
        while (j < hi) {
          const loaded = (pts[j + 1] as { loaded: boolean }).loaded;
          let m = j + 1;
          while (m < hi && (pts[m + 1] as { loaded: boolean }).loaded === loaded) m++;
          const run = simplify(pts.slice(j, m + 1));
          const batch = (this.tail[color] as QuadBatch[])[b] as QuadBatch;
          for (const piece of this.clipRun(run, roofRects)) {
            const flat = piece.flatMap((p) => {
              const q = board.toBoard(p.x, p.y);
              return [q.x, q.y];
            });
            if (loaded) batch.solid(flat, LOADED_WIDTH * k);
            else batch.dashed(flat, EMPTY_WIDTH * k, 7 * k, 6 * k, 0);
          }
          j = m;
        }
      }
    }
    // 指向目的地的点线
    const lead = this.lead[color] as QuadBatch;
    for (const piece of this.clipRun([{ x, y }, { x: d.tx, y: d.ty }], roofRects)) {
      const flat = piece.flatMap((p) => {
        const q = board.toBoard(p.x, p.y);
        return [q.x, q.y];
      });
      lead.dashed(flat, LEAD_WIDTH * k, 1.5 * k, 6 * k, 0);
    }
  }

  /** 折线被站点屋顶盖住的部分去掉，返回屋顶之外的几段折线。 */
  private clipRun(run: readonly Vec[], rects: readonly Rect[]): Vec[][] {
    let pieces: Vec[][] = [run.slice()];
    for (const r of rects) {
      const next: Vec[][] = [];
      for (const piece of pieces) {
        let current: Vec[] = [];
        for (let i = 0; i + 1 < piece.length; i++) {
          const a = piece[i] as Vec;
          const b = piece[i + 1] as Vec;
          const outside = clipOutside(a.x, a.y, b.x, b.y, r);
          if (outside.length === 0) {
            if (current.length > 1) next.push(current);
            current = [];
            continue;
          }
          for (const seg of outside) {
            const start = { x: seg[0], y: seg[1] };
            const end = { x: seg[2], y: seg[3] };
            const last = current[current.length - 1];
            if (last === undefined || Math.abs(last.x - start.x) > 1e-6 || Math.abs(last.y - start.y) > 1e-6) {
              if (current.length > 1) next.push(current);
              current = [start];
            }
            current.push(end);
          }
        }
        if (current.length > 1) next.push(current);
      }
      pieces = next;
    }
    return pieces;
  }

  /** 画出这一帧。 */
  render(): void {
    const t0 = performance.now();
    this.app.render();
    this.stats.renderMs = performance.now() - t0;
  }

  /** 屏幕坐标（画面逻辑像素）对应的世界坐标。 */
  screenToWorld(sx: number, sy: number): Vec {
    const b = screenToBoard(this.cam, sx, sy);
    return this.opts.board.toWorld(b.x, b.y);
  }

  worldToScreen(x: number, y: number): Vec {
    const b = this.opts.board.toBoard(x, y);
    return boardToScreen(this.cam, b.x, b.y);
  }

  /** 现在的镜头。 */
  get currentCamera(): Camera {
    return this.cam;
  }

  destroy(): void {
    this.statics.destroy();
    this.app.destroy(false, { children: true, texture: true });
  }

  /** 供调试：图集分辨率。 */
  static readonly textureResolution = TEXTURE_RESOLUTION;

  /** 供调试：站点圈的转速。 */
  static readonly holdOmega = HOLD_OMEGA;

  /** 供测试和页面用：离某个点最近的站。 */
  nearestStation(state: SimState, x: number, y: number): number {
    return nearestStationOf(state, x, y);
  }
}
