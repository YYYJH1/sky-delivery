// 便签和结局的文字。
// 核心把便签放进 campaign.tips（编号、出现的步、参数），界面读出还没读的，同一时刻只贴最早的一张，其余排队。
// 点击便签发 readTip 命令，核心标成已读，下一张才出现。
// 纯函数，不碰 DOM 和状态。
import type { CityId } from '../content/cities_v1.ts';
import { STR, fmt, stationNumeral } from '../content/strings.zh.ts';
import { BUSINESS_V1, DAY_STEPS, GROUP_MEAL_LINE, gainTotal, unreadTips } from '../core/index.ts';
import type { SimState, TipId, TipRecord } from '../core/index.ts';
import { businessLineName, businessTierName } from './business.ts';
import { gainTotalLine } from './tickets.ts';

export interface TipView {
  readonly id: TipId;
  readonly text: string;
  readonly step?: number;
  /** 排在它后面、还没读的便签有几张。 */
  readonly queued: number;
}

/** 一条便签的文字。「起降口忙不过来」带站号，站号是核心里的编号加一，写成汉字。 */
export function tipText(tip: TipRecord, city?: CityId): string {
  const other = tip.business === undefined || tip.business.line === GROUP_MEAL_LINE ? null : businessLineName(tip.business.line);
  switch (tip.id) {
    case 'firstOrder':
      return STR.tips.firstOrder;
    case 'autoDispatchOn':
      return STR.tips.autoDispatchOn;
    case 'firstRedOrder':
      return STR.tips.firstRedOrder;
    case 'boardReady':
      return STR.tips.boardReady;
    case 'canAddBay':
      return STR.tips.canAddBay;
    case 'dataClerk':
      return STR.tips.dataClerk;
    case 'gateBusy':
      return fmt(STR.tips.gateBusy, { station: stationNumeral((tip.station ?? 0) + 1) });
    case 'openOffice':
      return city === 'harbor' ? STR.city.harborTip : city === 'waterTown' ? STR.city.marketTip : city === 'mountain' ? STR.city.valleyTip : STR.tips.openOffice;
    case 'businessOpened':
      return other === null ? fmt(STR.tips.businessOpened, { count: tip.business?.count ?? BUSINESS_V1.trialCount })
        : fmt(STR.business.otherOpened, { line: other });
    case 'businessTrialPassed':
      if (other !== null && tip.business?.trialSign === 'signed') return fmt(STR.business.otherTrialSigned, { line: other });
      if (other !== null && tip.business?.trialSign === 'slotsFull') return fmt(STR.business.otherTrialSlotsFull, { line: other });
      return other === null ? STR.tips.businessTrialPassed : fmt(STR.business.otherTrialPassed, { line: other });
    case 'businessTrialFailed':
      return other === null ? fmt(STR.tips.businessTrialFailed, { onTime: tip.business?.onTime ?? 0 })
        : fmt(STR.business.otherTrialFailed, { line: other, onTime: tip.business?.onTime ?? 0 });
    case 'businessTierUnlocked':
      return other === null ? fmt(STR.tips.businessTierUnlocked, { tier: businessTierName(tip.business?.tier ?? 1) })
        : fmt(STR.business.otherTierUnlocked, { line: other, tier: businessTierName(tip.business?.tier ?? 1) });
    case 'businessDowngraded':
      return other === null ? fmt(STR.tips.businessDowngraded, { tier: businessTierName(tip.business?.tier ?? 1) })
        : fmt(STR.business.otherDowngraded, { line: other, tier: businessTierName(tip.business?.tier ?? 1) });
    case 'businessPaused':
      return other === null ? STR.tips.businessPaused : fmt(STR.business.otherPaused, { line: other });
  }
}

/** 读旧档时只显示仍然有效的业务提醒。保留存档里的记录和已读状态。 */
export function visibleTips(state: SimState): TipRecord[] {
  return unreadTips(state).filter(tip => {
    const info = tip.business;
    if (!info) return true;
    const line = state.campaign?.business.lines[info.line];
    if (!line) return true;
    const day = Math.floor(tip.step / DAY_STEPS);
    const today = day === Math.floor(state.step / DAY_STEPS);
    switch (tip.id) {
      case 'businessOpened':
        return line.phase === 'trial' && !line.trialResult && (info.line !== GROUP_MEAL_LINE || today);
      case 'businessTrialPassed':
        if (info.trialSign === 'signed') return today;
        return line.phase !== 'active' && line.phase !== 'paused';
      case 'businessTrialFailed':
        // 夜宵可能跨日才结算。预约重试后，不再提醒玩家重试上一批。
        return line.phase === 'trial' && line.trialDay === null && line.trialResult !== null
          && day >= line.trialResult.day;
      case 'businessTierUnlocked':
        return info.tier === undefined || (info.tier > line.tier && info.tier === line.maxTier);
      default:
        return true;
    }
  });
}

/** 现在贴出来的那一张便签：还没读的里面出现得最早的。没有时为 null。 */
export function currentTip(state: SimState): TipView | null {
  const unread = visibleTips(state);
  const first = unread[0];
  return first === undefined ? null : {
    id: first.id,
    text: tipText(first, state.config.city),
    queued: unread.length - 1,
    ...(first.business === undefined ? {} : { step: first.step }),
  };
}

/** 结局的文字按句分行：每个句号收一行，免得一句话在中间折成两行。句号写成转义，代码里不出现中文标点。 */
export function endingLines(text: string): string[] {
  return text.split(/(?<=\u3002)/u).filter((line) => line !== '');
}

/** 结局的文字，还没到结局时为 null。对照过的话，后面接一句累计比开局策略多准时或少准时几单。 */
export function endingText(state: SimState): string | null {
  const campaign = state.campaign;
  const ending = campaign?.ending ?? null;
  if (campaign === null || ending === null) return null;
  const gain = gainTotal(campaign.peaks);
  const line = gainTotalLine(gain.total, gain.peaks);
  const template = state.config.city === 'mountain' ? STR.system.endingMountain : STR.system.ending;
  return fmt(template, { orders: ending.orders, days: ending.days }) + (line ?? '');
}
