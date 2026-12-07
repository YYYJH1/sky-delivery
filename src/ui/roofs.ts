// 候选屋顶：选择建站时地图上标出来的屋顶，以及每块屋顶显示的数。
// 屋顶的位置、大小和价格系数在内容表 map_v1 里，价格由核心的 quoteCommand 给出，屋顶在地图上画多大由城市生成决定（src/render/city.ts）。
// 每块屋顶显示两行：大小、停机位上限、价格，以及飞到本片区的店和楼平均要几秒。
// 纯函数，不碰 DOM。
import type { RoofSize } from '../content/table_types.ts';
import { STR, fmt } from '../content/strings.zh.ts';
import { LANDING_PADS_V1, SPEED, bayCap, bayPrice, dronePrice, fleetFlightSpeed, nearbyRoof, quoteCommand, mapForCity } from '../core/index.ts';
import type { CommandFailure, SimState } from '../core/index.ts';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Placed extends Point {
  readonly district: number;
}

/** 从一个点飞到一组点的平均秒数：直线距离除以飞行速度，再取平均。没有目标点时为 null。 */
export function averageFlightSeconds(from: Point, targets: readonly Point[], speed: number = SPEED): number | null {
  if (targets.length === 0) return null;
  let total = 0;
  for (const t of targets) total += Math.hypot(t.x - from.x, t.y - from.y) / speed;
  return total / targets.length;
}

export interface RoofFlight {
  /** 飞到本片区已开张的店，平均几秒。片区里还没有开张的店时为 null。 */
  readonly shops: number | null;
  /** 飞到本片区全部的楼，平均几秒。 */
  readonly buildings: number | null;
}

/**
 * 在一块屋顶上建站，飞到本片区的店和楼平均要几秒。
 * 只算这个片区已开张的店和全部的楼：没开张的店还不会有订单，楼在片区开通时就都在用。
 * shopOpen 与 shops 一一对应。
 */
export function roofFlight(
  roof: Placed,
  shops: readonly Placed[],
  shopOpen: readonly boolean[],
  buildings: readonly Placed[],
  speed: number = SPEED,
): RoofFlight {
  const nearShops = shops.filter((s, i) => s.district === roof.district && shopOpen[i] === true);
  const nearBuildings = buildings.filter((b) => b.district === roof.district);
  return { shops: averageFlightSeconds(roof, nearShops, speed), buildings: averageFlightSeconds(roof, nearBuildings, speed) };
}

/** 一块可以建站的候选屋顶。 */
export interface CandidateRoof {
  readonly kind?: 'buildLandingPad' | 'extendStation';
  /** 屋顶在地图 v1 里的下标，建站命令用它。 */
  readonly roof: number;
  readonly district: number;
  readonly size: RoofSize;
  /** 这块屋顶最多放几个停机位。 */
  readonly bayLimit: number;
  readonly x: number;
  readonly y: number;
  /** 在这块屋顶上建站的价格，取自核心。 */
  readonly price: number;
  /** 现在能建：余额够，站数没到上限。 */
  readonly ok: boolean;
  readonly reason: CommandFailure | null;
  readonly flight: RoofFlight;
}

/** 选址的种类：建站、起降点、扩建屋顶，山城谷地环路上的地面站（选的是路口），以及山城谷地四角的中转站（选的是候选位置）。 */
export type BuildKind = 'buildStation' | 'buildLandingPad' | 'extendStation' | 'buildGroundStation' | 'buildTransferStation';

/** 选址只列已开通的片区。查看报价时可限定一个尚未开通的片区。 */
export function candidateRoofs(state: SimState, kind: 'buildStation' | 'buildLandingPad' = 'buildStation', previewDistrict?: number): CandidateRoof[] {
  const campaign = state.campaign;
  if (campaign === null) return [];
  const { merchants, buildings } = state.world;
  const speed = fleetFlightSpeed(state);
  const out: CandidateRoof[] = [];
  mapForCity(state.config.city).roofs.forEach((roof, index) => {
    const district = campaign.districts[roof.district];
    if (district === undefined || (previewDistrict === undefined ? !district.open : roof.district !== previewDistrict)) return;
    if (campaign.roofStation[index] !== -1) return;
    const quote = quoteCommand(state, { type: kind, roof: index });
    out.push({
      roof: index,
      ...(kind === 'buildLandingPad' ? { kind } : {}),
      district: roof.district,
      size: roof.size,
      bayLimit: kind === 'buildLandingPad' ? LANDING_PADS_V1.bayLimit : bayCap(roof.size, state.config.city),
      x: roof.x,
      y: roof.y,
      price: quote.price,
      ok: quote.ok,
      reason: quote.reason,
      flight: roofFlight(roof, merchants, campaign.shopOpen, buildings, speed),
    });
  });
  return out;
}

export function extensionCandidates(state: SimState, station: number): CandidateRoof[] {
  const campaign = state.campaign;
  const info = campaign?.stations[station];
  if (campaign === null || campaign.ending === null || info === undefined || info.kind === 'landingPad' || info.extension !== undefined) return [];
  const roofs = mapForCity(state.config.city).roofs;
  const primary = roofs[info.roof];
  if (primary === undefined) return [];
  return roofs.flatMap((roof, index) => {
    if (campaign.roofStation[index] !== -1 || !nearbyRoof(primary, roof)) return [];
    const quote = quoteCommand(state, { type: 'extendStation', station, roof: index });
    return [{
      kind: 'extendStation', roof: index, district: roof.district, size: roof.size,
      x: roof.x, y: roof.y, bayLimit: bayCap(roof.size, state.config.city),
      ok: quote.ok, price: quote.price, reason: quote.reason, flight: { shops: null, buildings: null },
    }];
  });
}

/** 平均秒数写成一位小数。 */
export function secondsText(seconds: number): string {
  return seconds.toFixed(1);
}

/**
 * 一块候选屋顶旁边写的字，每行一条，文字取自词表：第一行是大小、停机位上限和价格，
 * 第二行是飞到本片区的店和楼平均几秒。片区里还没有开张的店时算不出平均秒数，只有第一行。
 */
export function roofLines(c: CandidateRoof): string[] {
  const lines = [roofHeading(c)];
  if (c.kind === 'extendStation') return [...lines, STR.hud.extension.traits[c.size]];
  if (c.flight.shops !== null && c.flight.buildings !== null) {
    lines.push(fmt(STR.hud.roof.distance, { shops: secondsText(c.flight.shops), buildings: secondsText(c.flight.buildings) }));
  }
  return lines;
}

/**
 * 地图上候选屋顶旁边的文字块要摆的几行：和 roofLines 是同样的内容，写着飞行秒数的那一句拆成店和楼两行，
 * 文字块窄一些，盖住的地图少一些。文字取自词表。
 */
export function roofLabelLines(c: CandidateRoof): string[] {
  const lines = [roofHeading(c)];
  if (c.kind === 'extendStation') return [...lines, STR.hud.extension.traits[c.size]];
  if (c.flight.shops !== null && c.flight.buildings !== null) {
    lines.push(fmt(STR.hud.roof.distanceShops, { seconds: secondsText(c.flight.shops) }), fmt(STR.hud.roof.distanceBuildings, { seconds: secondsText(c.flight.buildings) }));
  }
  return lines;
}

/** 扣除这个屋顶的建造费用后，还能添几架飞机。超过自带机位时一并扣除扩位费用。 */
export function affordablePadFleet(roof: CandidateRoof, budget: number): number {
  let remaining = budget - roof.price;
  let fleet = 0;
  while (fleet < roof.bayLimit) {
    const next = fleet + 1;
    const price = dronePrice(next) + (next > LANDING_PADS_V1.baysAtBuild ? bayPrice(next) : 0);
    if (remaining < price) break;
    remaining -= price;
    fleet = next;
  }
  return fleet;
}

function roofHeading(c: CandidateRoof): string {
  if (c.kind === 'extendStation') {
    return fmt(STR.hud.extension.candidate, { size: STR.hud.roof.size[c.size], limit: c.bayLimit, price: c.price });
  }
  return c.kind === 'buildLandingPad'
    ? fmt(STR.hud.pad.roof, { limit: c.bayLimit, price: c.price })
    : fmt(STR.hud.roof.line, { size: STR.hud.roof.size[c.size], limit: c.bayLimit, price: c.price });
}
