// 双渡口在界面上的几件事：开班纸条上的取餐点、站位和还能配几架，建站时只列这一关允许的屋顶，
// 站点小卡和价签里能买什么，买不了时给的提示。纯函数，只读关卡给出的站位。
// 建站、加停机位、配飞机的规则在关卡会话的命令过滤里，这里只把它在界面上摆出来，不另算一遍。
import { TWIN_FERRIES_BIG_BAYS, TWIN_FERRIES_CHALLENGE, TWIN_FERRIES_SHOPS, TWIN_FERRIES_SITE_CAP, twinFerriesRole } from '../app/index.ts';
import type { TwinFerriesKind, TwinFerriesRole, TwinFerriesSite, TwinFerriesView } from '../app/index.ts';
import { SHOPS, STR, fmt } from '../content/strings.zh.ts';
import { regularStationSlots } from '../core/index.ts';
import type { Command, SimState } from '../core/index.ts';
import type { BuyLine } from './card.ts';
import { failureText } from './reasons.ts';
import type { CandidateRoof } from './roofs.ts';
import { buildTag } from './tags.ts';
import type { BuildInfo, StationCard } from './view-model.ts';

export type { TwinFerriesView };

const TEXT = STR.challenge.twinFerries;

/** 开班前的地图视角对准的两个片区：老街和渡口集市。 */
export const TWIN_FERRIES_FOCUS: readonly number[] = TWIN_FERRIES_CHALLENGE.focusDistricts;

/** 开班纸条上的两行取餐点，店名取自词表里这两家店。 */
export function twinFerriesPickupLines(): readonly { readonly key: 'west' | 'east'; readonly text: string }[] {
  return [
    { key: 'west', text: fmt(TEXT.westPickup, { shop: SHOPS[TWIN_FERRIES_SHOPS.west]!.name }) },
    { key: 'east', text: fmt(TEXT.eastPickup, { shop: SHOPS[TWIN_FERRIES_SHOPS.east]!.name }) },
  ];
}

/** 站位那一行：开班纸条、值班纸条和结算纸条上都写。 */
export function twinFerriesLayoutLine(kind: TwinFerriesKind): string {
  return fmt(TEXT.layout, { kind: TEXT.kinds[kind] });
}

/** 还能配几架：这套站位的合计上限减去已经配的，不会小于 0。 */
export function twinFerriesRemaining(view: Pick<TwinFerriesView, 'drones' | 'droneCap'>): number {
  return Math.max(0, view.droneCap - view.drones);
}

export interface TwinFerriesPrepLine {
  readonly key: 'layout' | 'remaining' | 'mixedCap';
  readonly text: string;
}

/** 开班纸条上的几行：现在的站位，还能配几架，大屋顶加一岸时另写一行两座站合计的上限。 */
export function twinFerriesPrepLines(view: TwinFerriesView): TwinFerriesPrepLine[] {
  const lines: TwinFerriesPrepLine[] = [
    { key: 'layout', text: twinFerriesLayoutLine(view.kind) },
    { key: 'remaining', text: fmt(TEXT.remaining, { count: twinFerriesRemaining(view) }) },
  ];
  if (view.kind === 'mixed') lines.push({ key: 'mixedCap', text: TEXT.mixedCap });
  return lines;
}

/** 一座站的停机位上限：小屋顶的站只有开站自带的两个，大屋顶的站最多四个。 */
export function twinFerriesBayLimit(role: TwinFerriesRole): number {
  return role === 'big' ? TWIN_FERRIES_BIG_BAYS : TWIN_FERRIES_SITE_CAP[role];
}

/**
 * 选屋顶时的候选：只留这一关现在允许建站的屋顶，价格和能不能建取自核心的报价，
 * 停机位上限改成这一关的数（小屋顶两个，大屋顶四个），屋顶本身的容量大于它。
 */
export function twinFerriesBuild(state: SimState, candidates: readonly CandidateRoof[], allows: (command: Command) => boolean): BuildInfo {
  const roofs = candidates.filter(({ roof }) => allows({ type: 'buildStation', roof })).map((candidate) => {
    const role = twinFerriesRole(candidate.roof);
    return role === null ? candidate : { ...candidate, bayLimit: twinFerriesBayLimit(role) };
  });
  return { tag: buildTag(state, roofs), canEnter: roofs.length > 0 && regularStationSlots(state) > 0, candidates: roofs };
}

/** 加停机位买不了的原因，能买时为 null。只有大屋顶的站能加，加到四个为止。 */
function bayReason(site: TwinFerriesSite): string | null {
  const limit = twinFerriesBayLimit(site.role);
  return site.bays >= limit ? failureText('bayLimit', { limit }) : null;
}

/**
 * 配飞机买不了的原因，不算钱，能买时为 null。先看合计上限，再看这一座站的停机位：
 * 停机位用满且已到这一关的上限时写上限，大屋顶还能加停机位时不写，核心自己会说没有空闲停机位。
 */
function droneReason(site: TwinFerriesSite, view: TwinFerriesView): string | null {
  if (twinFerriesRemaining(view) === 0) return TEXT.capReached;
  const limit = twinFerriesBayLimit(site.role);
  return site.drones >= site.bays && site.bays >= limit ? failureText('bayLimit', { limit }) : null;
}

function withReason(line: BuyLine, reason: string | null): BuyLine {
  return reason === null ? line : { ...line, reason, forecast: null };
}

/**
 * 站点小卡按这一关的规则改写：开局的站什么都不能买，所以没有购买项。新建的站只列配飞机，大屋顶的站再列加停机位，
 * 起降口升级这一关不开放。停机位上限写这一关的数。买不了的项在名称下面写原因。
 */
export function twinFerriesCard(card: StationCard, view: TwinFerriesView): StationCard {
  const site = view.sites.find(({ station }) => station === card.id);
  if (site === undefined) return { ...card, buy: [] };
  const buy: BuyLine[] = [];
  const bay = card.buy.find((line) => line.key === 'bay');
  const drone = card.buy.find((line) => line.key === 'drone');
  if (site.role === 'big' && bay !== undefined) buy.push(withReason(bay, bayReason(site)));
  if (drone !== undefined) buy.push(withReason(drone, droneReason(site, view)));
  return { ...card, bayLimit: twinFerriesBayLimit(site.role), buy };
}

/**
 * 两张价签（新增停机位、购买无人机）对着哪座站：选中的站，没选中时，只建了一座站就是它。
 * 选中了开局的站，或者没站可选时没有价签。
 */
export function twinFerriesTagStation(selected: number | null, view: TwinFerriesView): number | null {
  if (selected !== null) return view.sites.some(({ station }) => station === selected) ? selected : null;
  return view.sites.length === 1 ? view.sites[0]!.station : null;
}

/** 价签上的一项：在不在，钱不够或者别的原因买不了时文字变淡。 */
export interface TwinFerriesTag {
  readonly dim: boolean;
}

/** 这座站的两张价签：只有小卡里列出的项才有价签，钱不够或者小卡里写了原因时变淡。 */
export function twinFerriesTags(card: StationCard): { readonly bay: TwinFerriesTag | null; readonly drone: TwinFerriesTag | null } {
  const pick = (key: BuyLine['key'], moneyDim: boolean): TwinFerriesTag | null => {
    const line = card.buy.find((candidate) => candidate.key === key);
    return line === undefined ? null : { dim: moneyDim || line.reason !== null };
  };
  return { bay: pick('bay', card.tags.addBay.dim), drone: pick('drone', card.tags.addDrone.dim) };
}

/**
 * 开班前点了这一关不让买的项，给一句话。停机位或合计上限用满时写它的原因，别的情况（比如点的不是新建的站）
 * 没有对应的原因，返回 null，由通用的提示代替。
 */
export function twinFerriesRefusal(command: Command, view: TwinFerriesView): string | null {
  if (command.type !== 'buyBay' && command.type !== 'buyDrone') return null;
  const site = view.sites.find(({ station }) => station === command.station);
  if (site === undefined) return null;
  return command.type === 'buyBay' ? bayReason(site) : droneReason(site, view);
}
