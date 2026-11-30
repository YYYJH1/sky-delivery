import type { CityId } from '../content/cities_v1.ts';
import { STR } from '../content/strings.zh.ts';
import type { SimState } from '../core/index.ts';
import { CheckpointError, citySlotOptions, encodeSaveCode, listCheckpoints, readCheckpoint, renameCheckpoint, rollbackCheckpoint, saveGame, writeCheckpoint } from '../save/index.ts';
import type { CheckpointSummary, KeyValueStore } from '../save/index.ts';
import { readCityProgress, readImport, rememberOriginalEnding } from './boot.ts';
import type { SavePanelCommand, SavePanelSlot, SavePanelView } from './save-panel-model.ts';
import { savePanel } from './state.ts';

interface SavePanelHost {
  readonly city: CityId;
  readonly game: SimState;
  readonly store: KeyValueStore;
  readonly namespace: string | undefined;
  now(): number;
  currentAuto(): Pick<SavePanelView, 'auto' | 'status'>;
  saveNow(): Promise<void>;
  prepareReplacement(saveCurrent: boolean): Promise<boolean>;
  resumeAfterFailure(): void;
  enterCity(city: CityId): void;
  continueCity(city: CityId): void;
  copyCode(code: string): Promise<boolean>;
}

const COPY = STR.savePanel;

function manualSlots(entries: readonly CheckpointSummary[]): SavePanelSlot[] {
  return entries.flatMap((entry) => entry.key === 'undo' ? [] : [{
    slot: entry.key,
    token: entry.token,
    details: entry.status === 'ready' ? { name: entry.name, step: entry.step, savedAt: entry.savedAt } : null,
    damaged: entry.status === 'corrupt',
  }]);
}

export function createSavePanelFlow(host: SavePanelHost) {
  const { city, game, store, namespace } = host;
  const slotsFor = (selected: CityId) => citySlotOptions(selected, namespace);
  let request = 0;
  let importState: SimState | null = null;

  function update(patch: Partial<SavePanelView>): void {
    const view = savePanel.peek();
    if (view !== null) savePanel.value = { ...view, ...patch };
  }

  async function showCity(selected: CityId, message: string | null = null): Promise<void> {
    const id = ++request;
    importState = null;
    update({ selected, loading: true, preview: null, code: null, message, slots: [], undo: null, auto: null, status: 'none', liveStep: game.step });
    try {
      const [entries, archive] = await Promise.all([
        listCheckpoints(store, slotsFor(selected)),
        selected === city ? null : readCityProgress(store, selected, namespace),
      ]);
      if (id !== request) return;
      const undo = entries.find((entry) => entry.key === 'undo');
      const current = selected === city ? host.currentAuto() : {
        auto: archive === null ? null : { step: archive.state.step, savedAt: archive.savedAt, recovered: archive.recovered },
        status: archive === null ? 'none' as const : 'saved' as const,
      };
      update({ ...current, slots: manualSlots(entries), undo: undo?.status === 'ready' ? undo : null, loading: false });
    } catch {
      if (id === request) update({ loading: false, message: COPY.readFailed, ...(selected === city ? host.currentAuto() : {}) });
    }
  }

  async function restore(selected: CityId, key: 1 | 2 | 3 | 'undo', expectedToken?: string | null): Promise<void> {
    const options = slotsFor(selected);
    const checkpoint = await readCheckpoint(store, key, options);
    if (expectedToken !== undefined && checkpoint.token !== expectedToken) throw new CheckpointError('conflict', 'checkpoint changed');
    if (checkpoint.status !== 'ready') throw new CheckpointError('corrupt', 'checkpoint unavailable');
    if (!await host.prepareReplacement(selected !== city || key === 'undo')) throw new Error('working save unavailable');

    let undoWritten: { readonly token: string; readonly previous: string | null } | null = null;
    try {
      const working = selected === city ? game : (await readCityProgress(store, selected, namespace))?.state ?? null;
      if (selected === 'original' && working?.campaign?.ending != null && checkpoint.state.campaign?.ending == null) {
        await rememberOriginalEnding(store, namespace);
      }
      if (key !== 'undo' && working !== null) {
        const previous = await readCheckpoint(store, 'undo', options);
        const undo = await writeCheckpoint(store, 'undo', working, { savedAt: host.now(), expectedToken: previous.token }, options);
        undoWritten = { token: undo.token, previous: previous.token };
      }
      const now = host.now();
      const saved = await saveGame(store, checkpoint.state, now, { ...options, writtenAt: now, rotateBackups: false });
      if (!saved.ok) throw new Error(saved.message);
    } catch (error) {
      if (undoWritten !== null) {
        // 写主档失败时取回之前的恢复点。若存储同时拒绝回写，新恢复点仍保留这次的工作进度。
        await rollbackCheckpoint(store, 'undo', undoWritten.token, undoWritten.previous, options).catch(() => undefined);
      }
      host.resumeAfterFailure();
      throw error;
    }

    if (key === 'undo') await rollbackCheckpoint(store, 'undo', checkpoint.token, null, options).catch(() => undefined);
    host.enterCity(selected);
  }

  async function run(view: SavePanelView, command: SavePanelCommand): Promise<void> {
    const { selected } = view;
    const options = slotsFor(selected);
    switch (command.type) {
      case 'city':
        if (command.city !== selected) await showCity(command.city);
        return;
      case 'continueCity':
        host.continueCity(command.city);
        return;
      case 'saveNow':
        if (selected !== city) return;
        update({ status: 'saving' });
        await host.saveNow();
        update(host.currentAuto());
        return;
      case 'write':
        if (selected !== city) return;
        await writeCheckpoint(store, command.slot, game, { name: command.name, savedAt: host.now(), expectedToken: command.token }, options);
        await showCity(selected, COPY.checkpointSaved);
        return;
      case 'rename':
        if (command.token === null) return;
        await renameCheckpoint(store, command.slot, command.name, command.token, options);
        await showCity(selected, COPY.renamed);
        return;
      case 'restore':
        await restore(selected, command.slot, command.token);
        return;
      case 'undo':
        if (view.undo !== null) await restore(selected, 'undo', view.undo.token);
        return;
      case 'preview': {
        importState = null;
        update({ preview: null });
        const parsed = await readImport(command.code);
        if (!parsed.ok) {
          update({ message: COPY.importBad });
          return;
        }
        const target = parsed.state.config.city ?? 'original';
        const slots = manualSlots(await listCheckpoints(store, slotsFor(target)));
        importState = parsed.state;
        update({ preview: { name: '', city: target, step: parsed.state.step, savedAt: parsed.savedAt, slots,
          defaultSlot: slots.find((slot) => slot.token === null)?.slot ?? null } });
        return;
      }
      case 'cancelImport':
        importState = null;
        update({ preview: null });
        return;
      case 'import': {
        if (importState === null || view.preview === null) return;
        const target = view.preview.city;
        await writeCheckpoint(store, command.slot, importState, { savedAt: host.now(), expectedToken: command.token }, slotsFor(target));
        await showCity(target, COPY.imported);
        return;
      }
      case 'export': {
        let state = game;
        let savedAt = host.now();
        if (command.slot !== undefined) {
          const checkpoint = await readCheckpoint(store, command.slot, options);
          if (checkpoint.status !== 'ready' || checkpoint.token !== command.token) throw new CheckpointError('conflict', 'checkpoint changed');
          state = checkpoint.state;
          savedAt = checkpoint.savedAt;
        } else if (selected !== city) {
          const archive = await readCityProgress(store, selected, namespace);
          if (archive === null) throw new Error('no save to export');
          state = archive.state;
          savedAt = archive.savedAt;
        }
        const encoded = await encodeSaveCode(state, savedAt);
        if (!encoded.ok) throw new Error(encoded.reason.message);
        if (await host.copyCode(encoded.code)) update({ code: null, message: COPY.copied });
        else update({ code: encoded.code });
        return;
      }
      case 'closeExport':
        update({ code: null });
    }
  }

  return {
    open(): void {
      if (savePanel.peek() !== null) return;
      savePanel.value = { current: city, selected: city, liveStep: game.step, ...host.currentAuto(),
        slots: [], undo: null, preview: null, code: null, message: null, loading: true, busy: false };
      void showCity(city);
    },
    close(): void {
      if (savePanel.peek()?.busy) return;
      request++;
      importState = null;
      savePanel.value = null;
    },
    command(command: SavePanelCommand): void {
      const view = savePanel.peek();
      if (view === null || view.busy) return;
      if (view.loading) {
        if (command.type === 'city' && command.city !== view.selected) void showCity(command.city);
        return;
      }
      update({ busy: true, message: null });
      void run(view, command).catch(async (error: unknown) => {
        if (error instanceof CheckpointError && error.kind === 'conflict') {
          await showCity(view.selected, COPY.conflict);
        } else {
          const damaged = error instanceof CheckpointError && error.kind === 'corrupt';
          update({ message: command.type === 'export' ? COPY.exportFailed : command.type === 'preview' ? COPY.readFailed : damaged ? COPY.damaged : COPY.writeFailed });
        }
      }).finally(() => {
        update({ busy: false });
      });
    },
    onSaved(): void {
      if (savePanel.peek()?.selected === city) update(host.currentAuto());
    },
  };
}
