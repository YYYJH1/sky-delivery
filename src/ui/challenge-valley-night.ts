// 谷地夜市在界面上的几件事：开班纸条上的选择（车库的路口、派单方式、准备预算买什么），值班纸条和结算纸条上写出的所选做法，
// 地图册预览要画的环路。纯函数，只读关卡给出的计划和价格，选择交给关卡靠 actions.setValleyNightPlan。
import { VALLEY_NIGHT_CHALLENGE, VALLEY_NIGHT_NODES } from '../app/index.ts';
import type { ValleyNightPlan, ValleyNightReach, ValleyNightStation, ValleyNightView } from '../app/index.ts';
import { MOUNTAIN_VALLEY_ROADS } from '../content/mountain_v1.ts';
import { STR, fmt } from '../content/strings.zh.ts';
import type { SimState } from '../core/index.ts';
import type { ChallengeMapGround } from './challenge-plaza-ground.ts';

export type { ValleyNightPlan, ValleyNightView };

const TEXT = STR.challenge.valleyNight;

/** 开班前的地图视角对准的片区：西坡、谷地和东坡。 */
export const VALLEY_NIGHT_FOCUS: readonly number[] = VALLEY_NIGHT_CHALLENGE.focusDistricts;

/** 开班纸条上的一个按钮：写什么，现在是不是按下的，钱不够时是不是变淡，点它时交给关卡的改动。 */
export interface ValleyNightChoice {
  readonly key: string;
  readonly text: string;
  readonly pressed: boolean;
  readonly dim: boolean;
  readonly change: Partial<ValleyNightPlan>;
}

export interface ValleyNightChoices {
  /** 车库建在哪个路口，二选一。 */
  readonly stations: readonly ValleyNightChoice[];
  /** 派单方式，二选一。 */
  readonly modes: readonly ValleyNightChoice[];
  /** 准备预算买的东西：再买一辆车，建充电站，买货运无人机。再点一下取消。充电站和货运无人机只能选一样。 */
  readonly purchases: readonly ValleyNightChoice[];
}

const STATIONS = Object.keys(VALLEY_NIGHT_NODES) as readonly ValleyNightStation[];
const MODES = ['eta', 'reserveDuringRestriction'] as const satisfies readonly ValleyNightPlan['mode'][];

/** 这套选择要花多少钱，同关卡里的算法：再买一辆车的钱，加上充电站或货运无人机的钱。 */
export function valleyNightCost(plan: ValleyNightPlan, prices: ValleyNightView['prices']): number {
  return (plan.extraVehicle ? prices.vehicle : 0) + (plan.reach === 'transfer' ? prices.transfer : plan.reach === 'cargo' ? prices.cargo : 0);
}

/**
 * 开班纸条上的选择，按计划现在的样子排出来。budget 是准备预算。买东西的按钮上写价格，点了以后合计花费超过预算的变淡，
 * 买了就再点一下取消。选中货运无人机时再点充电站，是换成充电站，不是两样都买。
 */
export function valleyNightChoices(view: ValleyNightView, budget: number): ValleyNightChoices {
  const { plan, prices } = view;
  const affordable = (change: Partial<ValleyNightPlan>): boolean => valleyNightCost({ ...plan, ...change }, prices) <= budget;
  const reach = (kind: Exclude<ValleyNightReach, 'none'>, text: typeof TEXT.transfer | typeof TEXT.cargo): ValleyNightChoice => {
    const change: Partial<ValleyNightPlan> = { reach: plan.reach === kind ? 'none' : kind };
    return { key: `purchase-${kind}`, text: fmt(text, { price: prices[kind] }), pressed: plan.reach === kind, dim: !affordable(change), change };
  };
  const vehicleChange: Partial<ValleyNightPlan> = { extraVehicle: !plan.extraVehicle };
  return {
    stations: STATIONS.map((station) => ({ key: `station-${station}`, text: TEXT.stations[station], pressed: plan.station === station, dim: false, change: { station } })),
    modes: MODES.map((mode) => ({ key: `mode-${mode}`, text: TEXT.modes[mode], pressed: plan.mode === mode, dim: false, change: { mode } })),
    purchases: [
      { key: 'purchase-vehicle', text: fmt(TEXT.vehicle, { price: prices.vehicle }), pressed: plan.extraVehicle, dim: !affordable(vehicleChange), change: vehicleChange },
      reach('transfer', TEXT.transfer),
      reach('cargo', TEXT.cargo),
    ],
  };
}

/** 值班纸条和结算纸条上写出的一行做法。 */
export interface ValleyNightPlanLine {
  readonly key: 'station' | 'mode' | 'vehicle' | 'transfer' | 'cargo';
  readonly text: string;
}

/** 所选的做法：车库的路口，派单方式，再加买了什么，每样一行。没买的不写。 */
export function valleyNightPlanLines(plan: ValleyNightPlan): ValleyNightPlanLine[] {
  const lines: ValleyNightPlanLine[] = [
    { key: 'station', text: fmt(TEXT.stationLine, { station: TEXT.stations[plan.station] }) },
    { key: 'mode', text: fmt(TEXT.modeLine, { mode: TEXT.modes[plan.mode] }) },
  ];
  if (plan.extraVehicle) lines.push({ key: 'vehicle', text: TEXT.vehicleChosen });
  if (plan.reach === 'transfer') lines.push({ key: 'transfer', text: TEXT.transferChosen });
  if (plan.reach === 'cargo') lines.push({ key: 'cargo', text: TEXT.cargoChosen });
  return lines;
}

/** 地图册预览里的环路：谷地的全部路段，两端的世界坐标。夜市里没有题面挪过位置的收货点，不画。 */
export function valleyNightMapGround(): ChallengeMapGround {
  const { nodes, edges } = MOUNTAIN_VALLEY_ROADS;
  return { roads: edges.map(({ a, b }) => [nodes[a]!.x, nodes[a]!.y, nodes[b]!.x, nodes[b]!.y] as const) };
}

/** 开班前地图上标出的车库候选路口：哪一个，名称，路口在世界里的位置，是不是现在选的。 */
export interface ValleyNightNodeMark {
  readonly station: ValleyNightStation;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly selected: boolean;
}

/**
 * 开班前在地图上标出的两个路口，选中的一个高亮。位置取状态里的路网节点，路网里没有这个节点（不会出现）时不标。
 * 先标南口，后标北口，同开班纸条上两个按钮的先后。
 */
export function valleyNightNodeMarks(state: SimState, plan: ValleyNightPlan): ValleyNightNodeMark[] {
  const nodes = state.ground?.network.nodes;
  if (nodes === undefined) return [];
  return STATIONS.flatMap((station) => {
    const at = nodes[VALLEY_NIGHT_NODES[station]];
    return at === undefined ? [] : [{ station, text: TEXT.stations[station], x: at.x, y: at.y, selected: plan.station === station }];
  });
}
