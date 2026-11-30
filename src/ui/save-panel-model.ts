import type { CityId } from '../content/cities_v1.ts';

export { CHECKPOINT_NAME_LIMIT } from '../save/index.ts';

export type ManualSaveSlot = 1 | 2 | 3;

export interface SavePanelDetails {
  readonly name: string;
  readonly step: number;
  readonly savedAt: number;
}

export interface SavePanelSlot {
  readonly slot: ManualSaveSlot;
  readonly details: SavePanelDetails | null;
  readonly damaged?: boolean;
  /** 选中时的版本。确认操作时检查它，防止覆盖后来写入的内容。 */
  readonly token: string | null;
}

export interface SavePanelView {
  readonly current: CityId;
  readonly selected: CityId;
  readonly loading: boolean;
  readonly busy: boolean;
  readonly liveStep: number;
  readonly auto: { readonly step: number; readonly savedAt: number; readonly recovered?: boolean } | null;
  readonly status: 'none' | 'saving' | 'saved' | 'failed';
  readonly slots: readonly SavePanelSlot[];
  readonly undo: (SavePanelDetails & { readonly token: string }) | null;
  readonly preview: (SavePanelDetails & {
    readonly city: CityId;
    readonly slots: readonly SavePanelSlot[];
    readonly defaultSlot: ManualSaveSlot | null;
  }) | null;
  readonly code: string | null;
  readonly message: string | null;
}

export type SavePanelCommand =
  | { type: 'city'; city: CityId }
  | { type: 'saveNow' }
  | { type: 'write' | 'rename'; slot: ManualSaveSlot; name: string; token: string | null }
  | { type: 'restore'; slot: ManualSaveSlot; token: string | null }
  | { type: 'undo' }
  | { type: 'preview'; code: string }
  | { type: 'cancelImport' }
  | { type: 'import'; slot: ManualSaveSlot; token: string | null }
  | { type: 'export'; slot?: ManualSaveSlot; token?: string | null }
  | { type: 'closeExport' }
  | { type: 'continueCity'; city: CityId };
