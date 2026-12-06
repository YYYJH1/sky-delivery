import { STR, fmt, starNumeral } from '../content/strings.zh.ts';
import { DECORATIONS, REGULAR_TARGET, canDecorate, neighborhoodAvailable } from '../core/index.ts';
import type { Command, Decoration, SimState } from '../core/index.ts';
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

/**
 * 一座站的屋顶装饰选项。盆栽、灯串和条纹遮阳棚按片区星级解锁，锁着时写要几星。
 * 信号旗不看星级，flagUnlocked 说明挑战成绩里是否已经有通过的关，没有时选项锁着，写解锁的条件。
 */
export function decorationView(state: SimState, station: number, flagUnlocked: boolean) {
  if (!neighborhoodAvailable(state)) return null;
  const selected = state.campaign?.stations[station]?.decoration ?? 'none';
  const choices: readonly Decoration[] = ['none', ...DECORATIONS, 'flag'];
  return {
    selected, choices: choices.map((decoration, index) => ({
      id: decoration,
      label: TEXT.decorations[decoration],
      locked: decoration === 'flag'
        ? flagUnlocked && canDecorate(state, station, decoration) ? null : TEXT.decorationFlagGate
        : canDecorate(state, station, decoration) ? null : fmt(TEXT.decorationGate, { star: starNumeral(index + 2) }),
    })),
  };
}
export type DecorationView = ReturnType<typeof decorationView>;
