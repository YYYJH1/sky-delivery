import type { CityId } from '../content/cities_v1.ts';
import type { CareerSlot } from '../save/index.ts';

export { CHECKPOINT_NAME_LIMIT } from '../save/index.ts';
export type { CareerSlot };

export type ManualSaveSlot = 1 | 2 | 3;

/** 名称框里先填好默认名称。没有改过的存成空的，显示时按当前语言写，换了语言也跟着换。 */
export function nameToStore(typed: string, standard: string): string {
  const name = typed.trim();
  return name === standard ? '' : name;
}

export interface SavePanelDetails {
  readonly name: string;
  readonly step: number;
  readonly savedAt: number;
}

export interface SavePanelSlot {
  readonly slot: ManualSaveSlot;
  readonly details: SavePanelDetails | null;
  readonly damaged?: boolean;
  /** 存档由更新的版本写成。这个版本不能读也不能往里写，所以不能读档、改名或覆盖。 */
  readonly newer?: boolean;
  /** 选中时的版本。确认操作时检查它，防止覆盖后来写入的内容。 */
  readonly token: string | null;
}

export interface CareerCard {
  readonly slot: CareerSlot;
  readonly name: string;
  readonly occupied: boolean;
  readonly step: number | null;
  readonly damaged?: boolean;
  /** 这一档的存档由更新的版本写成。没有进度可看，也不能继续、替换或改名。 */
  readonly newer?: boolean;
}

export interface SavePanelView {
  readonly mode: 'saves' | 'new';
  readonly current: CityId;
  readonly currentCareer: CareerSlot;
  readonly currentName: string;
  readonly selected: CityId;
  readonly selectedCareer: CareerSlot;
  readonly careers: readonly CareerCard[];
  readonly careerToken: string | null;
  readonly waterTownUnlocked: boolean;
  /** 山城可以新开了：水乡有过结局，或者山城已有存档。没有这一项的旧视图按没开放算。 */
  readonly mountainUnlocked?: boolean;
  readonly harborUnlocked?: boolean;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly liveStep: number;
  readonly auto: { readonly step: number; readonly savedAt: number; readonly recovered?: boolean } | null;
  readonly status: 'none' | 'saving' | 'saved' | 'failed';
  readonly slots: readonly SavePanelSlot[];
  readonly undo: (SavePanelDetails & { readonly token: string }) | null;
  readonly preview: (SavePanelDetails & {
    readonly city: CityId;
    readonly career: CareerSlot;
    readonly careerName?: string;
    readonly careers: readonly CareerCard[];
    readonly slots: readonly SavePanelSlot[];
    readonly defaultSlot: ManualSaveSlot | null;
  }) | null;
  readonly code: string | null;
  readonly message: string | null;
}

export type SavePanelCommand =
  | { type: 'city'; city: CityId }
  | { type: 'career'; slot: CareerSlot }
  | { type: 'renameCareer'; slot: CareerSlot; name: string; token: string | null }
  | { type: 'createCareer'; slot: CareerSlot; replace: boolean; token: string | null }
  | { type: 'saveNow' }
  | { type: 'write' | 'rename'; slot: ManualSaveSlot; name: string; token: string | null }
  | { type: 'restore'; slot: ManualSaveSlot; token: string | null }
  | { type: 'undo' }
  | { type: 'preview'; code: string }
  | { type: 'importCareer'; slot: CareerSlot }
  | { type: 'cancelImport' }
  | { type: 'import'; slot: ManualSaveSlot; token: string | null }
  | { type: 'export'; slot?: ManualSaveSlot; token?: string | null }
  | { type: 'closeExport' }
  | { type: 'continueCity'; city: CityId; career?: CareerSlot };
