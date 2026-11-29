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

export function decorationView(state: SimState, station: number) {
  if (!neighborhoodAvailable(state)) return null;
  const selected = state.campaign?.stations[station]?.decoration ?? 'none';
  const choices: readonly Decoration[] = ['none', ...DECORATIONS];
  return {
    selected, choices: choices.map((decoration, index) => ({
      id: decoration,
      label: TEXT.decorations[decoration],
      locked: canDecorate(state, station, decoration) ? null : fmt(TEXT.decorationGate, { star: starNumeral(index + 2) }),
    })),
  };
}
export type DecorationView = ReturnType<typeof decorationView>;
