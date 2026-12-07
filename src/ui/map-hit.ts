// 地图上的点击和悬停：鼠标在哪个东西上。纯函数，只看窗口坐标、镜头、世界里的屋顶矩形，画板上的小票和人物位置。
// 选屋顶的状态下只认候选屋顶，其余时候先认人物（林晓、何晴、孟川站在屋顶或店门口，点人物不等于点屋顶），再认地面站和中转站，再认站点，最后认票杆上的小票。
// 选中转站的位置时认候选位置上的虚影，选地面站的路口时认路口。
// 屋顶在世界里是正的矩形，窗口里转了 7°，所以先把鼠标位置换成世界坐标再判断，边缘和转了角的屋顶一致。
import { boardToScreen, markerUnits, screenPointInWorldRect, screenToWorld, worldToScreen } from '../render/camera.ts';
import type { Camera } from '../render/camera.ts';
import type { Board, Rect } from '../render/geometry.ts';
import { contains } from '../render/geometry.ts';
import type { StaffId, StaffPoint, TicketPoint } from '../render/scene.ts';
import type { DistrictBox, RoofBox, StationBox } from './map-state.ts';

export type Hit =
  | { readonly kind: 'roof'; readonly roof: number }
  | { readonly kind: 'groundNode'; readonly node: number }
  | { readonly kind: 'ground'; readonly station: number }
  | { readonly kind: 'transfer'; readonly station: number }
  | { readonly kind: 'transferSpot'; readonly spot: number }
  | { readonly kind: 'staff'; readonly id: StaffId }
  | { readonly kind: 'station'; readonly id: number }
  | { readonly kind: 'ticket'; readonly orderId: number };

/** 窗口和画板：换算用。 */
export interface Surface {
  readonly board: Board;
  readonly camera: Camera;
}

/** 站的屋顶外面多算几个窗口像素，好点。 */
export const STATION_PAD = 4;

/** 点中小票的距离：离小票中心不超过这么多窗口像素。小票在窗口里大约 12 乘 15。 */
export const TICKET_REACH = 11;

/** 点中小票的距离：不小于 TICKET_REACH，窗口很大、小票画得更大时跟着放大。 */
export function ticketReach(camera: Camera): number {
  return Math.max(TICKET_REACH, 12.5 * camera.scale * markerUnits(camera.scale).ticket);
}

/** 点中人物的最小范围：离人物中心横竖各不超过这么多窗口像素。镜头缩得很小、人物画得很小时也点得中。 */
export const STAFF_REACH = 8;

/** 人物画出来的框外面多算几个窗口像素，好点。 */
export const STAFF_PAD = 3;

/** 鼠标所在位置的人物，几个人物挨在一起时取离中心最近的。 */
export function pickStaff(surface: Surface, staff: readonly StaffPoint[], sx: number, sy: number): StaffId | null {
  let best: StaffId | null = null;
  let bestD = Infinity;
  for (const person of staff) {
    const c = boardToScreen(surface.camera, person.x, person.y);
    const dx = Math.abs(sx - c.x);
    const dy = Math.abs(sy - c.y);
    const halfW = Math.max(STAFF_REACH, (person.w * surface.camera.scale) / 2 + STAFF_PAD);
    const halfH = Math.max(STAFF_REACH, (person.h * surface.camera.scale) / 2 + STAFF_PAD);
    if (dx > halfW || dy > halfH) continue;
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = person.id;
    }
  }
  return best;
}

/** 鼠标所在位置的站，重叠时取后画的（在上面的）。 */
export function pickStation(surface: Surface, stations: readonly StationBox[], sx: number, sy: number, pad = STATION_PAD): number | null {
  for (let i = stations.length - 1; i >= 0; i--) {
    const s = stations[i] as StationBox;
    if (screenPointInWorldRect(surface.board, surface.camera, s.rect, sx, sy, pad)) return s.id;
  }
  return null;
}

/** 鼠标所在位置的候选屋顶。 */
export function pickRoof(surface: Surface, roofs: readonly RoofBox[], sx: number, sy: number): number | null {
  for (let i = roofs.length - 1; i >= 0; i--) {
    const r = roofs[i] as RoofBox;
    if (screenPointInWorldRect(surface.board, surface.camera, r.rect, sx, sy)) return r.roof;
  }
  return null;
}

/** 鼠标附近最近的一张小票，离中心不超过 reach 个窗口像素。小票挨得近时取最近的。 */
export function pickTicket(surface: Surface, tickets: readonly TicketPoint[], sx: number, sy: number, reach = TICKET_REACH): number | null {
  let best: number | null = null;
  let bestD = reach * reach;
  for (const t of tickets) {
    const p = boardToScreen(surface.camera, t.x, t.y);
    const d = (p.x - sx) * (p.x - sx) + (p.y - sy) * (p.y - sy);
    if (d <= bestD) {
      bestD = d;
      best = t.order;
    }
  }
  return best;
}

/** 地图上一个点：地面站的小标记，或者选址时环路上的一个路口。世界坐标。key 是地面站的编号或路口的编号。 */
export interface GroundPoint {
  readonly key: number;
  readonly x: number;
  readonly y: number;
}

/** 点中地面站的小标记或路口的距离：离它的中心不超过这么多窗口像素。小标记在窗口里大约 14 像素见方。 */
export const GROUND_REACH = 11;

/** 点中地面站的距离：不小于 GROUND_REACH，镜头缩小、小标记放大画出来时跟着放大。 */
export function groundReach(camera: Camera): number {
  return Math.max(GROUND_REACH, 9 * camera.scale * markerUnits(camera.scale).mark + 4);
}

/** 鼠标附近最近的一个点，离中心不超过 reach 个窗口像素。几个点挨得近时取最近的。 */
export function pickGround(surface: Surface, points: readonly GroundPoint[], sx: number, sy: number, reach = GROUND_REACH): number | null {
  let best: number | null = null;
  let bestD = reach * reach;
  for (const p of points) {
    const at = worldToScreen(surface.board, surface.camera, p.x, p.y);
    const d = (at.x - sx) * (at.x - sx) + (at.y - sy) * (at.y - sy);
    if (d <= bestD) {
      bestD = d;
      best = p.key;
    }
  }
  return best;
}

/** 点中中转站的平台，或者选址时候选位置上的虚影：在世界里的矩形，外面多算 TRANSFER_PAD 个窗口像素。 */
export const TRANSFER_PAD = 4;

/** 地图上一块中转站的平台或者候选位置的虚影：key 是中转站的编号或候选位置的下标，矩形是世界坐标。 */
export interface TransferBox {
  readonly key: number;
  readonly rect: Rect;
}

/** 鼠标所在位置的平台，重叠时取后画的。 */
export function pickTransfer(surface: Surface, boxes: readonly TransferBox[], sx: number, sy: number, pad = TRANSFER_PAD): number | null {
  for (let i = boxes.length - 1; i >= 0; i--) {
    const box = boxes[i] as TransferBox;
    if (screenPointInWorldRect(surface.board, surface.camera, box.rect, sx, sy, pad)) return box.key;
  }
  return null;
}

/** 点击和悬停要看的东西。 */
export interface MapTargets {
  readonly stations: readonly StationBox[];
  /** 选屋顶时的候选屋顶，不在这个状态时为空。 */
  readonly roofs: readonly RoofBox[];
  readonly tickets: readonly TicketPoint[];
  /** 画出来的可点选人物，不给就没有。 */
  readonly staff?: readonly StaffPoint[];
  /** 地面站的小标记，key 是地面站的编号，不给就没有。 */
  readonly ground?: readonly GroundPoint[];
  /** 选地面站的路口时，每个空路口，key 是路口的编号，不在这个状态时不给。 */
  readonly groundNodes?: readonly GroundPoint[];
  /** 中转站的平台，key 是中转站的编号，不给就没有。 */
  readonly transfers?: readonly TransferBox[];
  /** 选中转站的位置时，每个空着的候选位置，key 是候选位置的下标，不在这个状态时不给。 */
  readonly transferSpots?: readonly TransferBox[];
}

/** 鼠标所在位置的东西。groundHitReach 是点中地面站的小标记或路口的距离，缺省 GROUND_REACH。 */
export function hitTest(surface: Surface, targets: MapTargets, sx: number, sy: number, buildMode: boolean, reach = TICKET_REACH, groundHitReach = GROUND_REACH): Hit | null {
  if (buildMode) {
    const node = pickGround(surface, targets.groundNodes ?? [], sx, sy, groundHitReach);
    if (node !== null) return { kind: 'groundNode', node };
    const spot = pickTransfer(surface, targets.transferSpots ?? [], sx, sy);
    if (spot !== null) return { kind: 'transferSpot', spot };
    const roof = pickRoof(surface, targets.roofs, sx, sy);
    return roof === null ? null : { kind: 'roof', roof };
  }
  const person = pickStaff(surface, targets.staff ?? [], sx, sy);
  if (person !== null) return { kind: 'staff', id: person };
  const ground = pickGround(surface, targets.ground ?? [], sx, sy, groundHitReach);
  if (ground !== null) return { kind: 'ground', station: ground };
  const transfer = pickTransfer(surface, targets.transfers ?? [], sx, sy);
  if (transfer !== null) return { kind: 'transfer', station: transfer };
  const station = pickStation(surface, targets.stations, sx, sy);
  if (station !== null) return { kind: 'station', id: station };
  const order = pickTicket(surface, targets.tickets, sx, sy, reach);
  return order === null ? null : { kind: 'ticket', orderId: order };
}

/** 鼠标所在位置的片区，只认已经开通的。点片区在片区纸条上切换要看的片区。 */
export function pickDistrict(surface: Surface, districts: readonly DistrictBox[], sx: number, sy: number): number | null {
  const p = screenToWorld(surface.board, surface.camera, sx, sy);
  for (const d of districts) {
    if (d.open && contains(d.rect as Rect, p.x, p.y)) return d.index;
  }
  return null;
}
