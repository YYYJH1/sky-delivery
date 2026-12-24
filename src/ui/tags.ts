// 价签和改装列表的状态：价格、能不能买、为什么不能买。价格和条件都由核心的 quoteCommand 给出，这里不另算。
// 纯函数，不碰 DOM。
import type { CityId } from '../content/cities_v1.ts';
import { AIR_PICKUP_PRICE, DAY_STEPS, DISTRICT_EAST_STATION, DISTRICT_OFFICE, DISTRICT_SOUTH_MARKET, FLEET_UPGRADES_V1, LANDING_PADS_V1, cargoAvailable, dronePrice, districtShown, gatePrice, isOriginalCity, isUnlocked, landingPadBasePrice, landingPadCount, landingPadFleetPrice, landingPadLimit, landingPadPrice, longestTripSteps, mapForCity, maxStationsOf, mechanicAvailable, nearestLandingPrice, officePreparationUntilDay, officeStationReserved, quoteCommand, regularStationCount, regularStationSlots, showKeyOf, stationBasePrice, stationPrice, upgradePrice } from '../core/index.ts';
import type { Command, CommandFailure, CommandQuote, SimState } from '../core/index.ts';
import { quoteFleetExpansion } from '../app/index.ts';
import { ECONOMY_V1 } from '../content/economy_v1.ts';
import { STR, districtName, fmt } from '../content/strings.ts';
import type { DistrictIndex } from '../content/strings.ts';
import { wholeMoney } from './money.ts';
import { failureContext, failureText } from './reasons.ts';
import type { UiHint } from './reasons.ts';
import type { BuildKind, CandidateRoof } from './roofs.ts';
import { candidateRoofs } from './roofs.ts';
import { clockText } from './schedule.ts';

/**
 * 点击之后做什么：执行一个命令，只显示一条提示，或者什么也不做。
 * 执行命令成功之后，done 有值就再显示这一条系统提示，例如切换就近降落的开关。
 */
export type ClickAction =
  | { readonly kind: 'run'; readonly command: Command; readonly done?: string }
  | { readonly kind: 'hint'; readonly hint: CommandFailure | UiHint }
  | { readonly kind: 'none' };

export interface TagState {
  /** 价签上写的价格。 */
  readonly price: number;
  /** 现在能买。 */
  readonly ok: boolean;
  /** 余额不够，价签的文字变淡。只看余额：钱够而别的原因不能买时文字不变淡，点击时给出提示。 */
  readonly dim: boolean;
  /** 不能买的原因，能买时为 null。 */
  readonly reason: CommandFailure | null;
}

/**
 * 由核心给出的报价做成价签的状态。文字变淡只看余额够不够，不看别的原因：
 * 没有空停机位的站，钱不够时添飞机的价签也是淡的，钱够时不淡，点击时再说没有空停机位。
 */
export function tagFromQuote(quote: CommandQuote, money: number): TagState {
  return { price: quote.price, ok: quote.ok, dim: quote.kind === 'buy' && money < quote.price, reason: quote.reason };
}

/** 一座站上「加停机位」和「添飞机」两张价签，开放了货运无人机的城市（山城）再加一张「购买货运无人机」。 */
export interface StationTags {
  readonly addBay: TagState;
  readonly addDrone: TagState;
  readonly addCargo?: TagState;
}

export function stationTags(state: SimState, station: number): StationTags {
  const money = state.campaign?.money ?? 0;
  return {
    addBay: tagFromQuote(quoteCommand(state, { type: 'buyBay', station }), money),
    addDrone: tagFromQuote(quoteCommand(state, { type: 'buyDrone', station }), money),
    ...(cargoAvailable(state) ? { addCargo: tagFromQuote(quoteCommand(state, { type: 'buyCargoDrone', station }), money) } : {}),
  };
}

/**
 * 「建新站」价签：价格取候选屋顶里最便宜的一块，各块屋顶自己的价格在地图上标出。
 * 站数到了上限，或者没有空着的候选屋顶时不能建，价格按下一座站的基准价写。
 */
export function buildTag(state: SimState, candidates: readonly CandidateRoof[], kind: BuildKind = 'buildStation'): TagState {
  const money = state.campaign?.money ?? 0;
  const pad = kind === 'buildLandingPad';
  const count = pad ? landingPadCount(state) : regularStationCount(state);
  const price = pad ? landingPadBasePrice(count) : stationBasePrice(count, state.config.city);
  const eligible = pad ? candidates : candidates.filter((roof) => roof.reason !== 'stationLimit');
  if (pad ? count >= landingPadLimit(state) : regularStationSlots(state) <= 0 || (candidates.length > 0 && eligible.length === 0)) {
    return { price, ok: false, dim: money < price, reason: pad ? 'landingPadLimit' : 'stationLimit' };
  }
  const cheapest = eligible.reduce<CandidateRoof | null>((best, c) => (best === null || c.price < best.price ? c : best), null);
  if (cheapest === null) {
    return { price, ok: false, dim: money < price, reason: 'roofTaken' };
  }
  return { price: cheapest.price, ok: cheapest.ok, dim: money < cheapest.price, reason: cheapest.reason };
}

/**
 * 选建站屋顶时的提示。下一座是第二座站时多写一句第三座的最低价，它比第二座贵好几倍。
 * 第二座站的价留给写字楼区的局（officeStationReserved），那里已经露面时写明那里的第一座和其余的各从多少钱起。
 */
export function buildStationPrompt(state: SimState, candidates: readonly CandidateRoof[]): string {
  const city = state.config.city;
  const lowest = (prices: readonly number[]): number => Math.min(...prices);
  if (officeStationReserved(state)) {
    const office = districtShown(state, DISTRICT_OFFICE) ? candidateRoofs(state, 'buildStation', DISTRICT_OFFICE) : [];
    const others = candidates.filter((roof) => roof.district !== DISTRICT_OFFICE);
    if (office.length === 0 || others.length === 0) return STR.hud.newStationPrompt;
    return fmt(STR.hud.officeStationPrompt, { first: lowest(office.map((roof) => roof.price)), other: lowest(others.map((roof) => roof.price)) });
  }
  const second = regularStationSlots(state, 0) === maxStationsOf(city) - 1;
  if (!second || candidates.length === 0) return STR.hud.newStationPrompt;
  return fmt(STR.hud.secondStationPrompt, { price: lowest(candidates.map((roof) => stationPrice(2, roof.roof, city))) });
}

// ---- 改装 ----

/** 改装单的节点，键与词表一致。 */
export type UpgradeKey = keyof typeof STR.upgrades;

/**
 * 第二行写什么：
 * desc 能买，写说明。owned 已经买过。locked 没开放，写开放的条件（就近降落要有第二座站，起降口 3 级要先到 2 级）。
 * needStation 没选中站点，起降口两行都要先选一座站。
 * toggle 就近降落和返程接单买下之后变成开关，写现在开着还是关着，旁边是切换的按钮。
 */
export type UpgradeNote = 'desc' | 'owned' | 'locked' | 'needStation' | 'toggle';

export interface UpgradeItem {
  readonly key: UpgradeKey;
  readonly price: number;
  readonly note: UpgradeNote;
  /** 余额不够，文字变淡。 */
  readonly dim: boolean;
  readonly click: ClickAction;
  readonly lockText?: string;
  /** 说明下面多写的一行，写法同适用条件。只有有每天定时限飞的城市（山城）的返程接单有：暂停的时段。 */
  readonly pause?: string;
  /** 只有 note 是 toggle 时有：就近降落或返程接单现在开着。 */
  readonly on?: boolean;
}

export interface MechanicOffer {
  readonly hired: boolean;
  readonly price: number;
  readonly dim: boolean;
}

export function mechanicOffer(state: SimState): MechanicOffer | null {
  const hired = state.equipment.mechanicHired;
  if (!hired && !mechanicAvailable(state)) return null;
  const quote = quoteCommand(state, { type: 'hireMechanic' });
  return { hired, price: quote.price, dim: !hired && (state.campaign?.money ?? 0) < quote.price };
}

export function fleetUpgradeRows(state: SimState): readonly UpgradeItem[] {
  const money = state.campaign?.money ?? 0;
  const row = (key: UpgradeKey, command: Extract<Command, { type: 'upgradeFlightSpeed' | 'upgradeHandling' | 'upgradeBattery' }>): UpgradeItem => {
    const quote = quoteCommand(state, command);
    const status = quote.reason;
    const lockText = status === 'mechanicRequired'
      ? mechanicAvailable(state) ? STR.reasons.mechanicRequired : STR.reasons.mechanicUnavailable
      : status === 'upgradeLevelLocked' && 'level' in command
        ? fmt(command.type === 'upgradeFlightSpeed' ? STR.reasons.needPreviousFlightSpeed : STR.reasons.needPreviousQuickHandover, { level: command.level - 1 })
        : undefined;
    if (lockText !== undefined) {
      return {
        key,
        price: quote.price,
        note: 'locked',
        dim: false,
        click: { kind: 'none' },
        lockText,
      };
    }
    return quoted(key, quote, command, money);
  };
  return [
    ...FLEET_UPGRADES_V1.speed.prices.map((_, i) => {
      const level = i + 1;
      return row(`flightSpeed${level}` as UpgradeKey, { type: 'upgradeFlightSpeed', level });
    }),
    ...FLEET_UPGRADES_V1.handling.prices.map((_, i) => {
      const level = i + 1;
      return row(`quickHandover${level}` as UpgradeKey, { type: 'upgradeHandling', level });
    }),
    row('battery', { type: 'upgradeBattery' }),
  ];
}

// 改装当场生效。只从当前可装的项目中取报价最低的一项，沿用城市价格和折扣。
export function mechanicWork(rows: readonly UpgradeItem[], money: number): string {
  const next = rows.filter(row => row.note === 'desc').sort((a, b) => a.price - b.price)[0];
  const text = STR.staff.status;
  if (!next) return text.mechanicDone;
  const item = fmt(STR.upgrades[next.key].name, { price: next.price });
  return money < next.price ? fmt(text.mechanicSave, { item, gap: Math.ceil(next.price - money) }) : fmt(text.mechanicNext, { item });
}

function quoted(key: UpgradeKey, quote: CommandQuote, command: Command, money: number): UpgradeItem {
  if (quote.reason === 'alreadyOwned') return { key, price: quote.price, note: 'owned', dim: false, click: { kind: 'hint', hint: 'alreadyOwned' } };
  if (quote.reason === 'needTwoStations') return { key, price: quote.price, note: 'locked', dim: false, click: { kind: 'hint', hint: 'needTwoStations' } };
  // 新开的原城经营里，价签比双层货箱早开放几个小时：没开放时照没开放画，不能只看钱够不够
  if (quote.reason === 'doubleBoxLocked') return { key, price: quote.price, note: 'locked', lockText: STR.reasons.doubleBoxLocked, dim: false, click: { kind: 'none' } };
  return { key, price: quote.price, note: 'desc', dim: money < quote.price, click: { kind: 'run', command } };
}

export function doubleBoxItem(state: SimState): UpgradeItem {
  const command: Command = { type: 'buyDoubleBox' };
  return quoted('doubleBox', quoteCommand(state, command), command, state.campaign?.money ?? 0);
}

export function tripleBoxItem(state: SimState): UpgradeItem | null {
  const campaign = state.campaign;
  if (campaign === null || campaign.ending === null) return null;
  const command = { type: 'buyTripleBox' } as const;
  const quote = quoteCommand(state, command);
  if (quote.reason === 'needDoubleBox') {
    return { key: 'tripleBox', price: quote.price, note: 'locked', lockText: STR.reasons.needDoubleBox, dim: false, click: { kind: 'none' } };
  }
  return quoted('tripleBox', quote, command, campaign.money);
}

/**
 * 返程接单暂停的时段，写成每天的时刻。有每天定时的限飞时（山城的夜市限飞），返程接单在限飞时段里和快要开始时暂停（核心的 airPickupOn）：
 * 起点是限飞开始前一趟飞行的最长用时处，这个用时随电池、提速和货运无人机变（longestTripSteps），所以按现在的状态算。
 * 终点是限飞结束的时刻。没有每天定时的限飞时为 null。
 */
export function airPickupPauseText(state: SimState): string | null {
  const daily = state.config.dailyRestriction;
  if (daily === undefined) return null;
  const from = (((daily.start - longestTripSteps(state)) % DAY_STEPS) + DAY_STEPS) % DAY_STEPS;
  return fmt(STR.upgrades.airPickup.pause, { start: clockText(from), end: clockText(daily.end) });
}

/**
 * 返程接单。结局之后才列出。买下之后变成开关：点击发出 setAirPickup，免费，开着时点一下关，关着时点一下开，成功之后给一条系统提示。
 */
export function airPickupItem(state: SimState): UpgradeItem | null {
  const campaign = state.campaign;
  if (campaign === null || campaign.ending === null) return null;
  // 有每天定时的限飞时，说明下面多写一行暂停的时段
  const pauseText = airPickupPauseText(state);
  const pause = pauseText === null ? {} : { pause: pauseText };
  const owned = state.equipment.airPickup;
  if (owned !== undefined) {
    return {
      key: 'airPickup',
      price: AIR_PICKUP_PRICE,
      note: 'toggle',
      dim: false,
      click: { kind: 'run', command: { type: 'setAirPickup', on: !owned }, done: owned ? STR.system.airPickupOff : STR.system.airPickupOn },
      on: owned,
      ...pause,
    };
  }
  const command = { type: 'buyAirPickup' } as const;
  return { ...quoted('airPickup', quoteCommand(state, command), command, campaign.money), ...pause };
}

/**
 * 就近降落。只有一座站时没开放，有两座以上能买。买下之后变成开关：点击发出 setNearestLanding，免费，
 * 开着（state.returnRule 是 nearest）时点一下关，关着时点一下开，成功之后给一条系统提示。
 */
export function nearbyLandingItem(state: SimState): UpgradeItem {
  const campaign = state.campaign;
  if (campaign !== null && campaign.nearestOwned) {
    const on = state.returnRule === 'nearest';
    return {
      key: 'nearbyLanding',
      price: nearestLandingPrice(state.config.city),
      note: 'toggle',
      dim: false,
      click: { kind: 'run', command: { type: 'setNearestLanding', on: !on }, done: on ? STR.system.nearestOff : STR.system.nearestOn },
      on,
    };
  }
  const command: Command = { type: 'buyNearestLanding' };
  return quoted('nearbyLanding', quoteCommand(state, command), command, campaign?.money ?? 0);
}

/**
 * 没选站点时起降口一行写的价格：有半价机会就按半价写，和选中站点之后看到的一样。
 * 升 3 级要先有一座 2 级的站，没有时唯一的半价会先用在 2 级上，写原价。
 */
function gatePriceNow(state: SimState, level: 2 | 3): number {
  const full = gatePrice(level, state.config.city);
  const campaign = state.campaign;
  if (campaign === null) return full;
  const next = level === 2 || campaign.stations.some((info, id) => info.gateLevel === 2 && state.stations[id]?.removed !== true);
  return next ? upgradePrice(campaign, full) : full;
}

/**
 * 起降口升级，只列下一级，给站点小卡用。没有选中站点时列出 2 级，点击提示先选一座站。
 * 选中的站已经是 3 级时列出 3 级，标为已经买过。
 */
export function gateItem(state: SimState, station: number | null): UpgradeItem {
  const campaign = state.campaign;
  const money = campaign?.money ?? 0;
  if (station === null) {
    const price = gatePriceNow(state, 2);
    return { key: 'gate2', price, note: 'needStation', dim: money < price, click: { kind: 'hint', hint: 'noStationSelected' } };
  }
  const info = campaign?.stations[station];
  const level = info === undefined ? 1 : info.gateLevel;
  if (level >= ECONOMY_V1.gateSeconds.length) {
    return { key: 'gate3', price: gatePrice(3, state.config.city), note: 'owned', dim: false, click: { kind: 'hint', hint: 'alreadyOwned' } };
  }
  const command: Command = { type: 'upgradeGate', station };
  const quote = quoteCommand(state, command);
  const next = level + 1;
  return quoted(next === 2 ? 'gate2' : 'gate3', quote, command, money);
}

/**
 * 改装单里起降口的两行，2 级在前，3 级在后。
 * 没有选中站点：两行都写请先选择站点。选中一座站：已经买过的写已购买，下一级照常能买，
 * 这座站还没到 2 级时 3 级一行写需要先升级至起降口 2 级，不能点。
 */
export function gateRows(state: SimState, station: number | null): readonly [UpgradeItem, UpgradeItem] {
  const campaign = state.campaign;
  const money = campaign?.money ?? 0;
  const owned = (key: 'gate2' | 'gate3', price: number): UpgradeItem => ({ key, price, note: 'owned', dim: false, click: { kind: 'hint', hint: 'alreadyOwned' } });
  if (station === null) {
    const price = gatePriceNow(state, 3);
    return [gateItem(state, null), { key: 'gate3', price, note: 'needStation', dim: money < price, click: { kind: 'hint', hint: 'noStationSelected' } }];
  }
  const level = campaign?.stations[station]?.gateLevel ?? 1;
  const next = gateItem(state, station);
  const second: UpgradeItem = level >= 2 ? owned('gate2', gatePrice(2, state.config.city)) : next;
  let third: UpgradeItem;
  if (level >= 3) third = owned('gate3', gatePrice(3, state.config.city));
  else if (level === 2) third = next;
  else third = { key: 'gate3', price: gatePrice(3, state.config.city), note: 'locked', dim: false, click: { kind: 'none' } };
  return [second, third];
}

// ---- 开通片区 ----

/** 地图上已经显示出来、还没有开通的片区，带一张价签。 */
export interface OpenDistrictTag {
  readonly district: number;
  /** 开通的价格，取自核心。 */
  readonly price: number;
  /** 现在能开通：上一个片区到了三星，余额够。 */
  readonly ok: boolean;
  /** 余额不够，文字变淡。只看余额，别的原因不能开通时点击再给提示。 */
  readonly dim: boolean;
  readonly reason: CommandFailure | null;
  readonly command: Command;
  readonly startupBudget?: number;
  /** 大学城可以「开通并配齐」时才有：合计价和余额离它还差多少。没有时价签只有「开通」一个按钮。 */
  readonly bundle?: CampusBundle;
  readonly southMarketBudget?: number;
  readonly eastStationBudget?: number;
  readonly islandBudget?: number;
  readonly office?: OfficePreview;
}

/** 大学城「开通并配齐」：开通、最便宜的屋顶上的起降点、配满无人机的合计，与 startupBudget 相同。 */
export interface CampusBundle {
  readonly total: number;
  /** 余额不够配齐时还差的钱，够时为 0。余额按显示的整数算。 */
  readonly shortfall: number;
}

export interface OfficePreview {
  /** 可开通的游戏日，从 1 开始。准备期过去后不再显示。 */
  readonly readyDay: number | null;
  readonly roofs: readonly CandidateRoof[];
  readonly budget: { readonly total: number; readonly station: number; readonly fleet: number; readonly shortfall: number } | null;
}

export const OFFICE_STARTER_FLEET = 2;
export const OFFICE_STARTER_FLEET_PRICE = dronePrice(1) + dronePrice(2);

function officePreview(state: SimState, district: number, openingPrice: number): OfficePreview {
  const day = officePreparationUntilDay(state);
  const roofs = candidateRoofs(state, 'buildStation', district);
  const station = Math.min(...roofs.map((roof) => roof.price));
  const fleet = OFFICE_STARTER_FLEET_PRICE;
  const total = openingPrice + station + fleet;
  return {
    readyDay: day === null ? null : day + 1,
    roofs,
    budget: Number.isFinite(station) && regularStationCount(state) < maxStationsOf(state.config.city)
      ? { total, station, fleet, shortfall: Math.max(0, total - wholeMoney(state.campaign?.money ?? 0)) }
      : null,
  };
}

function campusStartupBudget(state: SimState, district: number, openingPrice: number): number | undefined {
  const campaign = state.campaign;
  if (campaign === null || !isOriginalCity(state.config.city) || !isUnlocked(state, 'priceTags')) return undefined;
  const pads = landingPadCount(state);
  if (pads >= landingPadLimit(state)) return undefined;
  let cheapest = Infinity;
  for (const [index, roof] of mapForCity(state.config.city).roofs.entries()) {
    if (roof.district !== district || campaign.roofStation[index] !== -1) continue;
    cheapest = Math.min(cheapest, landingPadPrice(pads, index, state.config.city));
  }
  return Number.isFinite(cheapest) ? openingPrice + cheapest + landingPadFleetPrice() : undefined;
}

/**
 * 要在地图上标出开通价签的片区：上一个片区到过三星、因此已经显示出来（showOffice、showCampus），并且还没有开通。
 * 显示之前不画片区，也没有价签。
 */
export function openDistrictTags(state: SimState): OpenDistrictTag[] {
  const campaign = state.campaign;
  if (campaign === null) return [];
  const money = campaign.money;
  const out: OpenDistrictTag[] = [];
  campaign.districts.forEach((d, district) => {
    const key = showKeyOf(district);
    // 南岸街市和东站街区只在原城，山城的片区 3 是山顶景区，不在这两类里
    const original = isOriginalCity(state.config.city);
    const southMarket = original && district === DISTRICT_SOUTH_MARKET;
    const eastStation = original && district === DISTRICT_EAST_STATION;
    if (d.open || !districtShown(state, district)) return;
    const command: Command = { type: 'openDistrict', district };
    const quote = quoteCommand(state, command);
    const startupBudget = key === 'showCampus' ? campusStartupBudget(state, district, quote.price) : undefined;
    const bundle: CampusBundle | undefined = startupBudget === undefined ? undefined
      : { total: startupBudget, shortfall: Math.max(0, startupBudget - wholeMoney(money)) };
    const office = key === 'showOffice' && original ? officePreview(state, district, quote.price) : undefined;
    const island = state.config.city === 'harbor' && regularStationCount(state) < maxStationsOf('harbor');
    const localRoof = southMarket || eastStation || island ? Math.min(...candidateRoofs(state, 'buildStation', district).map((roof) => roof.price)) : Infinity;
    const localBudget = quote.price + localRoof + (island ? dronePrice(1, state.config.city) : OFFICE_STARTER_FLEET_PRICE);
    out.push({ district, price: quote.price, ok: quote.ok, dim: money < quote.price, reason: quote.reason, command,
      ...(startupBudget === undefined ? {} : { startupBudget }), ...(bundle === undefined ? {} : { bundle }), ...(office === undefined ? {} : { office }),
      ...(!Number.isFinite(localBudget) ? {} : island ? { islandBudget: localBudget }
        : eastStation ? { eastStationBudget: localBudget } : { southMarketBudget: localBudget }) });
  });
  return out;
}

/** 开通价签上的字，词表 hud.price.openDistrict 的「开通{片区} ¥{价格}」。 */
export function openDistrictLabel(district: number, price: number, city?: CityId): string {
  return fmt(STR.hud.price.openDistrict, { district: districtName(district as DistrictIndex, city), price });
}

/** 大学城开通价签组上的文字。 */
export interface CampusGroupText {
  /** 主按钮「开通并配齐 ¥{合计}」。 */
  readonly open: string;
  /** 次要按钮「只开通 ¥{开通费}」。 */
  readonly openOnly: string;
  /** 余额不够配齐时，主按钮旁边写还差多少，够时为 null。 */
  readonly shortfall: string | null;
  /** 最下面一行只说「配齐」指什么，不再重复价格，价格已经写在主按钮上。 */
  readonly note: string;
}

/** 大学城开通价签组上的文字：bundle 是「开通并配齐」的合计和还差多少，openingPrice 是只开通的价。 */
export function campusGroupText(bundle: CampusBundle, openingPrice: number): CampusGroupText {
  const text = STR.hud.campus;
  return {
    open: fmt(text.open, { total: bundle.total }),
    openOnly: fmt(text.openOnly, { price: openingPrice }),
    shortfall: bundle.shortfall > 0 ? fmt(text.shortfall, { amount: bundle.shortfall }) : null,
    note: text.bundleNote,
  };
}

// ---- 起降点连同无人机一起买 ----

/** 在一块屋顶上建起降点并按选定架数配机的合计价：起降点的价加上按选定架数配机和停机位的价。 */
export function padBundlePrice(roofPrice: number, count?: number): number {
  return roofPrice + landingPadFleetPrice(count);
}

/** 余额够不够在这块屋顶上建起降点并按选定架数配机。余额按显示的整数算。 */
export function padBundleAffordable(roofPrice: number, money: number, count?: number): boolean {
  return wholeMoney(money) >= padBundlePrice(roofPrice, count);
}

/**
 * 新起降点按选定架数配机要依次发的命令。建点时自带 baysAtBuild 个停机位，
 * 第几架无人机超出自带的停机位，就在买它之前先加一个停机位。价格合计与核心的 landingPadFleetPrice 相同。
 */
export function padFleetCommands(station: number, count: number = LANDING_PADS_V1.bayLimit): Command[] {
  const commands: Command[] = [];
  for (let n = 1; n <= count; n++) {
    if (n > LANDING_PADS_V1.baysAtBuild) commands.push({ type: 'buyBay', station });
    commands.push({ type: 'buyDrone', station });
  }
  return commands;
}

/** 执行一条命令，成功时给出新建的站或飞机的编号。 */
export type RunCommand = (command: Command) => { readonly ok: true; readonly id: number } | { readonly ok: false };

export interface PadBundleResult {
  /** 起降点建成并且配满了无人机。 */
  readonly done: boolean;
  /** 建成的起降点，没建成时为 null。 */
  readonly station: number | null;
}

/** 建起降点，再按选定架数配机。中途有一条命令不成功就停下，已经买下的留着。 */
export function buildPadWithFleet(run: RunCommand, roof: number, count: number = LANDING_PADS_V1.bayLimit): PadBundleResult {
  if (!Number.isInteger(count) || count < 0 || count > LANDING_PADS_V1.bayLimit) return { done: false, station: null };
  const built = run({ type: 'buildLandingPad', roof });
  if (!built.ok) return { done: false, station: null };
  for (const command of padFleetCommands(built.id, count)) {
    if (!run(command).ok) return { done: false, station: built.id };
  }
  return { done: true, station: built.id };
}

/**
 * 一次买一个停机位和一架无人机。两样合起来能买才发命令，否则一条也不发，返回要提示的话。
 * 钱不够时，还差多少按两样的合计算。命令已经发出时返回 null。
 */
export function expandFleetAt(state: SimState, station: number, run: RunCommand): string | null {
  const quote = quoteFleetExpansion(state, station);
  if (!quote.ok) {
    const reason = quote.reason ?? 'unknownCommand';
    const context = reason === 'notEnoughMoney'
      ? { shortfall: Math.max(1, Math.ceil(quote.price - (state.campaign?.money ?? 0))) }
      : failureContext(state, { type: 'buyBay', station }, reason);
    return failureText(reason, context);
  }
  if (run({ type: 'buyBay', station }).ok) run({ type: 'buyDrone', station });
  return null;
}
