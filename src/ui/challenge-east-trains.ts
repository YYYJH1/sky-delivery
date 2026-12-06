// 东站两班车在界面上的几件事：开班纸条上的三组选择，值班纸条和结算纸条上写出的所选做法，另列的一行，
// 小卡和价签里能补机的站。纯函数，只读关卡给出的计划和成绩，选择交给核心靠 actions.setEastTrainsPlan。
import { EAST_TRAINS_CHALLENGE, EAST_TRAINS_STATIONS } from '../app/index.ts';
import type { EastTrainsLoanTrains, EastTrainsPlan } from '../app/index.ts';
import { STR, fmt } from '../content/strings.zh.ts';

export type { EastTrainsLoanTrains, EastTrainsPlan };

const TEXT = STR.challenge.eastTrains;
/** 一行里几段文字之间的全角空格。 */
const GAP = String.fromCodePoint(0x3000);

/** 开班前补机只能补东站和南岸站，大学城站在这一关里不动。 */
export const EAST_TRAINS_BUY_STATIONS: readonly number[] = [EAST_TRAINS_STATIONS.east, EAST_TRAINS_STATIONS.south];

export function eastTrainsBuyable(station: number): boolean {
  return EAST_TRAINS_BUY_STATIONS.includes(station);
}

/**
 * 两张价签（新增停机位、购买无人机）对着哪座站：选中的站，没选中时用参照的站（编号最小的站，开局自带的站点已经退回，所以是东站）。
 * 选中了不能补机的站时没有价签。
 */
export function eastTrainsTagStation(selected: number | null, fallback: number | null): number | null {
  const station = selected ?? fallback;
  return station !== null && eastTrainsBuyable(station) ? station : null;
}

/** 小卡「本站可购买」里列哪几项：东站和南岸站列停机位和无人机，大学城站什么都不列，起降口升级这一关不开放。 */
export function eastTrainsBuyLines<Line extends { readonly key: string }>(station: number, lines: readonly Line[]): Line[] {
  return eastTrainsBuyable(station) ? lines.filter((line) => line.key !== 'gate') : [];
}

/** 开班前的地图视角对准的两个片区：东站街区和南岸街市。 */
export const EAST_TRAINS_FOCUS: readonly number[] = EAST_TRAINS_CHALLENGE.focusDistricts;

/** 开班纸条上的一个按钮：写什么，现在是不是按下的，点它时交给核心的改动。 */
export interface EastTrainsChoice {
  readonly key: string;
  readonly text: string;
  readonly pressed: boolean;
  readonly change: Partial<EastTrainsPlan>;
}

export interface EastTrainsChoices {
  /** 东站留机，点一下开，再点一下关。 */
  readonly staging: EastTrainsChoice;
  /** 向南岸借 0、1、2 架。 */
  readonly loan: readonly EastTrainsChoice[];
  /** 借了才选接哪一班，不借时没有这一组。 */
  readonly trains: readonly EastTrainsChoice[] | null;
}

const LOAN_COUNTS = [0, 1, 2] as const;
const LOAN_TRAINS = ['first', 'second', 'both'] as const satisfies readonly EastTrainsLoanTrains[];

/** 开班纸条上的选择，按计划现在的样子排出来。补机用价签，不在这里。 */
export function eastTrainsChoices(plan: EastTrainsPlan): EastTrainsChoices {
  return {
    staging: { key: 'staging', text: TEXT.staging, pressed: plan.staging, change: { staging: !plan.staging } },
    loan: LOAN_COUNTS.map((count) => ({
      key: `loan-${count}`, text: fmt(TEXT.loanCount, { count }), pressed: plan.loanCount === count, change: { loanCount: count },
    })),
    trains: plan.loanCount === 0 ? null : LOAN_TRAINS.map((trains) => ({
      key: `trains-${trains}`, text: TEXT.trains[trains], pressed: plan.loanTrains === trains, change: { loanTrains: trains },
    })),
  };
}

/** 值班纸条和结算纸条上写出的一行做法。 */
export interface EastTrainsPlanLine {
  readonly key: 'staging' | 'loan';
  readonly text: string;
}

/** 所选的做法，一项一行：东站留机，向南岸借了几架、接哪一班。没选的项不写，什么都没选时没有这几行。 */
export function eastTrainsPlanLines(plan: EastTrainsPlan): EastTrainsPlanLine[] {
  const lines: EastTrainsPlanLine[] = [];
  if (plan.staging) lines.push({ key: 'staging', text: TEXT.staging });
  if (plan.loanCount > 0) {
    lines.push({ key: 'loan', text: [TEXT.loan, fmt(TEXT.loanCount, { count: plan.loanCount }), TEXT.trains[plan.loanTrains]].join(GAP) });
  }
  return lines;
}

/** 结算纸条上另列的一行，大学城晚高峰的准时率，不计入通关。判定之前或这一时段没有订单时没有这一行。 */
export function listedLine(listed: { readonly rate: number | null } | null): string | null {
  return listed === null || listed.rate === null ? null : fmt(STR.challenge.listed, { rate: listed.rate });
}
