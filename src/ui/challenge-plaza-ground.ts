// 广场地面配送在界面上的几件事：开班纸条上的派单方式和补机，值班纸条和结算纸条上写出的所选做法，订单详情里的原因，
// 值班纸条上数订单原因的一行，地图册预览要画的环路和收货点。纯函数，只读关卡给出的计划和路网，数订单原因时只读游戏状态，
// 选择交给核心靠 actions.setPlazaGroundPlan。
import { PLAZA_GROUND_CHALLENGE, PLAZA_GROUND_DROP, PLAZA_GROUND_NETWORK, PLAZA_GROUND_NODES } from '../app/index.ts';
import type { PlazaGroundPlan, PlazaGroundView } from '../app/index.ts';
import { STR, fmt } from '../content/strings.zh.ts';
import { OrderStatus, orderReason } from '../core/index.ts';
import type { OrderReason, SimState } from '../core/index.ts';

export type { PlazaGroundPlan, PlazaGroundView };

const TEXT = STR.challenge.plazaGround;
/** 值班纸条上数订单原因的几项之间隔一个全角空格。 */
const GAP = String.fromCodePoint(0x3000);
/** 值班纸条上数订单原因的先后，同订单详情里的三种原因。 */
const REASON_ORDER = ['ground', 'waitingForLift', 'detour'] as const satisfies readonly OrderReason[];

/** 开班前的地图视角对准的片区：写字楼区。 */
export const PLAZA_GROUND_FOCUS: readonly number[] = PLAZA_GROUND_CHALLENGE.focusDistricts;

/** 开班纸条上的一个按钮：写什么，现在是不是按下的，点它时交给核心的改动。 */
export interface PlazaGroundChoice {
  readonly key: string;
  readonly text: string;
  readonly pressed: boolean;
  readonly change: Partial<PlazaGroundPlan>;
}

export interface PlazaGroundChoices {
  /** 派单方式二选一，按下的那个是现在选的。 */
  readonly modes: readonly PlazaGroundChoice[];
  /** 给写字楼站补一架无人机，点一下选上，再点一下取消。按钮上写价格。 */
  readonly extraDrone: PlazaGroundChoice;
}

const MODES = ['eta', 'reserveDuringRestriction'] as const satisfies readonly PlazaGroundPlan['mode'][];

/** 开班纸条上的选择，按计划现在的样子排出来。价格取自关卡给的补机价。 */
export function plazaGroundChoices(view: PlazaGroundView): PlazaGroundChoices {
  const { plan, extraDronePrice } = view;
  return {
    modes: MODES.map((mode) => ({ key: `mode-${mode}`, text: TEXT.modes[mode], pressed: plan.mode === mode, change: { mode } })),
    extraDrone: {
      key: 'extra-drone', text: fmt(TEXT.extraDrone, { price: extraDronePrice }), pressed: plan.extraDrone, change: { extraDrone: !plan.extraDrone },
    },
  };
}

/** 值班纸条和结算纸条上写出的一行做法。 */
export interface PlazaGroundPlanLine {
  readonly key: 'mode' | 'extraDrone';
  readonly text: string;
}

/** 所选的做法：「派单方式」一行写派单方式，选了补机再写一句。没选补机时没有第二行。 */
export function plazaGroundPlanLines(plan: PlazaGroundPlan): PlazaGroundPlanLine[] {
  const lines: PlazaGroundPlanLine[] = [{ key: 'mode', text: fmt(TEXT.modeLine, { mode: TEXT.modes[plan.mode] }) }];
  if (plan.extraDrone) lines.push({ key: 'extraDrone', text: TEXT.extraDroneChosen });
  return lines;
}

/** 订单详情里写的原因，取自核心的 orderReason。没有原因时为 null，详情里不写。 */
export function orderReasonText(reason: OrderReason | null): string | null {
  return reason === null ? null : STR.challenge.orderReason[reason];
}

/** 现在各原因各有几单。 */
export type PlazaGroundReasons = Readonly<Record<OrderReason, number>>;

/**
 * 还没送达也没取消的订单里，各原因各有几单。原因取自核心的 orderReason，没有原因的订单不数。
 * 由车承运的订单送达之后原因仍是 ground，所以已送达的订单先排除。
 */
export function plazaGroundReasonCounts(state: SimState): PlazaGroundReasons {
  const counts: Record<OrderReason, number> = { ground: 0, waitingForLift: 0, detour: 0 };
  for (const order of state.orders) {
    if (order.status === OrderStatus.Delivered || order.status === OrderStatus.Cancelled) continue;
    const reason = orderReason(state, order.id);
    if (reason !== null) counts[reason] += 1;
  }
  return counts;
}

/**
 * 值班纸条上数订单原因的一行：每项写原因和单数，按订单详情里的先后排，单数为 0 的项不写，几项之间隔一个全角空格。
 * 三项都是 0 时为 null，纸条上不写这一行。原因的词取自词表里订单详情用的那三个。
 */
export function plazaGroundReasonLine(counts: PlazaGroundReasons): string | null {
  const items = REASON_ORDER.filter((reason) => counts[reason] > 0)
    .map((reason) => fmt(TEXT.reasonCount, { reason: STR.challenge.orderReason[reason], count: counts[reason] }));
  return items.length === 0 ? null : items.join(GAP);
}

/**
 * 预览上画的主要收货楼：环路上挨着节点、车在那里送货的楼，不含广场内收货点的楼 24。
 * 楼 24 在这一关的世界里挪进了广场，位置不在地图表里，由预览的收货点单独画在挪后的位置。
 */
export function plazaGroundHotspots(): number[] {
  return PLAZA_GROUND_NODES.flatMap((node) => node.buildings ?? []).filter((building) => building !== PLAZA_GROUND_DROP.building);
}

/** 地图册预览里的地面配送：车能走的路段，两端的世界坐标，和广场内收货点的位置。只有题面把收货点挪过位置的关卡有收货点。 */
export interface ChallengeMapGround {
  readonly roads: readonly (readonly [x0: number, y0: number, x1: number, y1: number])[];
  readonly drop?: { readonly x: number; readonly y: number };
}

/** 广场地面配送的预览：一定有广场内收货点。 */
export type PlazaGroundMapGround = ChallengeMapGround & { readonly drop: { readonly x: number; readonly y: number } };

/** 广场地面配送的预览：环路取自这一关的路网，收货点取自关卡挪过的位置，不读地图表。 */
export function plazaGroundMapGround(): PlazaGroundMapGround {
  const { nodes, edges } = PLAZA_GROUND_NETWORK;
  return {
    roads: edges.filter((edge) => edge.modes.includes('vehicle')).map(({ a, b }) => [nodes[a]!.x, nodes[a]!.y, nodes[b]!.x, nodes[b]!.y] as const),
    drop: { x: PLAZA_GROUND_DROP.x, y: PLAZA_GROUND_DROP.y },
  };
}
