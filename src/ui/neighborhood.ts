import { DEMO } from '../content/edition.ts';
import { STR, fmt, starNumeral } from '../content/strings.ts';
import { ANNIVERSARIES, DECORATIONS, HANDBOOK_DECORATION_IDS, HANDBOOK_V1, REGULAR_TARGET, canDecorate, decorationsAvailable, handbookAvailable, isHandbookDecoration, neighborhoodAvailable } from '../core/index.ts';
import type { Command, Decoration, SimState } from '../core/index.ts';
import { wholeMoney } from './money.ts';
import { placeOfBuilding } from './names.ts';

const TEXT = STR.cityLife;
export type NeighborhoodCommand = Extract<Command, { type: 'enableRegulars' | 'decorateStation' }>;

export function neighborhoodView(state: SimState) {
  if (!neighborhoodAvailable(state)) return null;
  const customers = state.campaign?.neighborhood;
  return {
    enabled: customers !== undefined,
    intro: fmt(TEXT.intro, { count: REGULAR_TARGET }),
    entries: (customers ?? []).filter((item) => item.onTime >= REGULAR_TARGET)
      .sort((a, b) => b.repeats - a.repeats || b.onTime - a.onTime || a.building - b.building)
      .map((item) => fmt(TEXT.record, {
        building: placeOfBuilding(item.building, state.config.city),
        onTime: item.onTime, repeats: item.repeats,
      })),
  };
}

export type NeighborhoodView = ReturnType<typeof neighborhoodView>;

/** 选项锁着时写的解锁条件，没锁为 null。index 是这个选项在选项表里的位置，「撤下装饰」是 0。 */
function decorationLock(state: SimState, station: number, decoration: Decoration, index: number, flagUnlocked: boolean): string | null {
  if (decoration === 'flag') return flagUnlocked && canDecorate(state, station, decoration) ? null : TEXT.decorationFlagGate;
  if (isHandbookDecoration(decoration)) {
    const count = HANDBOOK_V1.goalsPerDecoration * (HANDBOOK_DECORATION_IDS.indexOf(decoration) + 1);
    return canDecorate(state, station, decoration) ? null : fmt(TEXT.decorationHandbookGate, { count });
  }
  return canDecorate(state, station, decoration) ? null : fmt(TEXT.decorationGate, { star: starNumeral(index + 2) });
}

/**
 * 一座站的屋顶装饰选项。盆栽、灯串和条纹遮阳棚按片区星级解锁，锁着时写要几星。
 * 信号旗不看星级，flagUnlocked 说明挑战成绩里是否已经有通过的关，没有时选项锁着，写解锁的条件。
 * 风向袋、鸽笼和晾衣绳由成就换来，只有有成就的城市（原城）列出，达成的项数不够时锁着，写要达成几项。水乡和山城没有成就，不列这三种。
 * 试玩版里能装上的只有营业满三十天起的纪念品，别的几种要等结局或成就，都不列。没有纪念品时整栏不显示。
 */
export function decorationView(state: SimState, station: number, flagUnlocked: boolean) {
  if (!decorationsAvailable(state)) return null;
  const souvenirs = ANNIVERSARIES.filter(item => canDecorate(state, station, item.id)).reverse();
  if (DEMO && souvenirs.length === 0) return null;
  const selected = state.campaign?.stations[station]?.decoration ?? 'none';
  const choices: readonly Decoration[] = DEMO ? ['none'] : ['none', ...DECORATIONS, 'flag', ...(handbookAvailable(state) ? HANDBOOK_DECORATION_IDS : [])];
  return {
    balance: wholeMoney(state.campaign?.money ?? 0),
    souvenirs,
    selected, choices: choices.map((decoration, index) => ({
      id: decoration,
      label: TEXT.decorations[decoration],
      locked: decorationLock(state, station, decoration, index, flagUnlocked),
    })),
  };
}
export type DecorationView = ReturnType<typeof decorationView>;
