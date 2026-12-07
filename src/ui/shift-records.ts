// 配送数据页里的「班次记录」：有成绩的关，各写关名、最佳成绩和第一次通过的日期。
// 成绩的写法由 bestScoreText 定，地图册里题面卡上的最佳成绩用的是同一个函数。纯函数，只由成绩记录决定，不读系统时钟。
import { STR, fmt } from '../content/strings.zh.ts';
import { orderSetScoreText, parsePassedOn, recordedShiftIds } from './challenge-mode.ts';
import type { ChallengeRecord, ChallengeRecords, OrderSetRecords, ShiftId } from './challenge-mode.ts';

/** 每一关的班次记录里最多写几套换过的订单，取最近玩的。 */
export const SHIFT_ORDER_ROWS = 3;

/** 一关的班次记录。 */
export interface ShiftRecordRow {
  readonly id: ShiftId;
  /** 关名。 */
  readonly title: string;
  /** 最佳成绩，由 bestScoreText 写出。 */
  readonly best: string;
  /** 进阶达标时的一句，没有进阶为 null。旧版本的成绩不带这一句。 */
  readonly advanced: string | null;
  /** 第一次通过的日期。成绩里没有日期（旧成绩）时写日期未记录。 */
  readonly passedOn: string;
  /** 换过订单的成绩，写成「订单 4821　准时 18/24」，最近玩的在前。它们单独记，与这一关的最佳成绩分开。没换过时没有这一项。 */
  readonly orders?: readonly string[];
}

/**
 * 最佳成绩的写法：旧版本的成绩写旧版通关，午晚双高峰分写午高峰和晚高峰，其余写两项目标各自的准时率。
 * 配送数据页的班次记录和地图册里的题面卡都用这一个函数。
 */
export function bestScoreText(id: ShiftId, record: ChallengeRecord): string {
  const [first, second] = record.rates;
  if (record.previousVersion === true) return fmt(STR.challenge.previousBest, { first, second });
  if (id === 'double-peak') return fmt(STR.challenge.best, { noon: first, evening: second });
  return fmt(STR.challenge.bestRates, { first, second });
}

/** 第一次通过的日期写成「2026 年 12 月 5 日首次通过」，没有日期时写「首次通过的日期未记录」。 */
export function passedOnText(passedOn: string | undefined): string {
  const day = parsePassedOn(passedOn);
  return day === null ? STR.service.shiftPassedUnknown : fmt(STR.service.shiftPassedOn, day);
}

/** 有成绩的关，按地图册里的顺序。一关都没有时为空。orderRecords 是各关换过订单的成绩。 */
export function shiftRecordRows(records: ChallengeRecords, orderRecords: OrderSetRecords = {}): readonly ShiftRecordRow[] {
  const rows: ShiftRecordRow[] = [];
  for (const id of recordedShiftIds()) {
    const record = records[id];
    if (record === undefined) continue;
    const orders = (orderRecords[id] ?? []).slice(0, SHIFT_ORDER_ROWS).map(orderSetScoreText);
    rows.push({
      id,
      title: STR.challenge.stages[id].title,
      best: bestScoreText(id, record),
      advanced: record.stretch && record.previousVersion !== true ? STR.challenge.advanced : null,
      passedOn: passedOnText(record.passedOn),
      ...(orders.length === 0 ? {} : { orders }),
    });
  }
  return rows;
}
