import type { CityId } from '../content/cities_v1.ts';
import { STR, fmt } from '../content/strings.ts';
import type { SimState } from '../core/index.ts';
import { CareerError, CheckpointError, careerSlotOptions, encodeSaveCode, inspectCareer, listCheckpoints, readCareerCatalog, readCareerProgress, readCheckpoint, renameCareer, renameCheckpoint, rollbackCheckpoint, saveGame, startCareer, writeCheckpoint } from '../save/index.ts';
import type { CareerSlot, CheckpointSummary, KeyValueStore } from '../save/index.ts';
import { readImport, rememberCityEnding } from './boot.ts';
import type { ManualSaveSlot, SavePanelCommand, SavePanelSlot, SavePanelView } from './save-panel-model.ts';
import { savePanel } from './state.ts';

interface SavePanelHost {
  readonly city: CityId;
  readonly career: CareerSlot;
  readonly game: SimState;
  readonly store: KeyValueStore;
  readonly namespace: string | undefined;
  now(): number;
  waterTownUnlocked(): boolean;
  mountainUnlocked?(): boolean;
  harborUnlocked?(): boolean;
  freshState(city: CityId): SimState;
  currentAuto(): Pick<SavePanelView, 'auto' | 'status'>;
  saveNow(): Promise<void>;
  prepareReplacement(saveCurrent: boolean): Promise<boolean>;
  resumeAfterFailure(): void;
  enterCity(city: CityId, slot: CareerSlot): void;
  continueCity(city: CityId, slot: CareerSlot): void;
  copyCode(code: string): Promise<boolean>;
}

const COPY = STR.savePanel;

function manualSlots(entries: readonly CheckpointSummary[]): SavePanelSlot[] {
  return entries.flatMap((entry) => entry.key === 'undo' ? [] : [{
    slot: entry.key,
    token: entry.token,
    details: entry.status === 'ready' ? { name: entry.name, step: entry.step, savedAt: entry.savedAt } : null,
    damaged: entry.status === 'corrupt',
    newer: entry.status === 'newer',
  }]);
}

export function createSavePanelFlow(host: SavePanelHost) {
  const { city, career, game, store, namespace } = host;
  /** 新开一局时这座城能不能选：水乡要原城有过结局，山城要水乡有过结局。 */
  const cityUnlocked = (target: CityId): boolean =>
    target === 'waterTown' ? host.waterTownUnlocked() : target === 'mountain' ? host.mountainUnlocked?.() ?? false
      : target === 'harbor' ? host.harborUnlocked?.() ?? false : true;
  const slotsFor = (selected: CityId, slot: CareerSlot) => careerSlotOptions(store, selected, slot, namespace);
  const isCurrent = (selected: CityId, slot: CareerSlot) => selected === city && slot === career;
  /**
   * 存档由更新的版本写成的经营档，读档会得到 newer-version。这个版本不能读也不能往里写。
   * 要读或写这一档的操作先过这一关。
   */
  async function refuseNewerCareer(selected: CityId, slot: CareerSlot): Promise<void> {
    if ((await inspectCareer(store, selected, slot, namespace)).newer) throw new CareerError('newer', 'the career was written by a newer version');
  }
  /** 手动档里放的是更新的版本写成的存档时也一样。空档和校验不通过的存档不受这条限制。 */
  async function refuseNewerCheckpoint(selected: CityId, slot: CareerSlot, key: ManualSaveSlot): Promise<void> {
    const entries = await listCheckpoints(store, await slotsFor(selected, slot));
    if (entries.some((entry) => entry.key === key && entry.status === 'newer')) throw new CheckpointError('newer', 'the checkpoint was written by a newer version');
  }
  let request = 0;
  let importState: SimState | null = null;

  function update(patch: Partial<SavePanelView>): void {
    const view = savePanel.peek();
    if (view !== null) savePanel.value = { ...view, ...patch };
  }

  async function showCity(selected: CityId, requested?: CareerSlot, message: string | null = null): Promise<void> {
    const id = ++request;
    importState = null;
    update({ selected, loading: true, preview: null, code: null, message, careers: [], slots: [], undo: null, auto: null, status: 'none', liveStep: game.step });
    try {
      const catalog = await readCareerCatalog(store, selected, namespace);
      if (id !== request) return;
      const careers = catalog.slots.map((entry) => isCurrent(selected, entry.slot)
        ? { ...entry, occupied: true, step: game.step } : entry);
      const empty = savePanel.peek()?.mode === 'new' ? careers.find((entry) => !entry.occupied)?.slot : undefined;
      const selectedCareer = requested ?? empty ?? (selected === city ? career : catalog.last);
      const active = isCurrent(selected, selectedCareer);
      const options = await slotsFor(selected, selectedCareer);
      const [entries, archive] = await Promise.all([
        listCheckpoints(store, options),
        active ? null : readCareerProgress(store, selected, selectedCareer, namespace),
      ]);
      if (id !== request) return;
      const undo = entries.find((entry) => entry.key === 'undo');
      const current = active ? host.currentAuto() : {
        auto: archive === null ? null : { step: archive.state.step, savedAt: archive.savedAt, recovered: archive.recovered },
        status: archive === null ? 'none' as const : 'saved' as const,
      };
      const currentName = selected === city ? (careers.find((entry) => entry.slot === career)?.name || fmt(COPY.career.slot, { slot: career })) : undefined;
      update({ ...current, ...(currentName === undefined ? {} : { currentName }), careers, careerToken: catalog.token,
        selectedCareer, slots: manualSlots(entries), undo: undo?.status === 'ready' ? undo : null, loading: false });
    } catch {
      if (id === request) update({ loading: false, message: COPY.readFailed,
        ...(isCurrent(selected, requested ?? career) ? host.currentAuto() : {}) });
    }
  }

  async function restore(selected: CityId, slot: CareerSlot, key: 1 | 2 | 3 | 'undo', expectedToken: string | null): Promise<void> {
    const options = await slotsFor(selected, slot);
    const checkpoint = await readCheckpoint(store, key, options);
    if (checkpoint.token !== expectedToken) throw new CheckpointError('conflict', 'checkpoint changed');
    if (checkpoint.status === 'newer') throw new CheckpointError('newer', 'the checkpoint was written by a newer version');
    if (checkpoint.status !== 'ready') throw new CheckpointError('corrupt', 'checkpoint unavailable');
    // 读档会写这一档的主存档。主存档由更新的版本写成时不能顶掉它
    await refuseNewerCareer(selected, slot);
    if (!await host.prepareReplacement(!isCurrent(selected, slot) || key === 'undo')) throw new Error('working save unavailable');

    let undoWritten: { readonly token: string; readonly previous: string | null } | null = null;
    try {
      const working = isCurrent(selected, slot) ? game : (await readCareerProgress(store, selected, slot, namespace))?.state ?? null;
      if (selected !== 'harbor' && working?.campaign?.ending != null && checkpoint.state.campaign?.ending == null) {
        await rememberCityEnding(store, selected, namespace);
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
    host.enterCity(selected, slot);
  }

  async function create(view: SavePanelView, command: Extract<SavePanelCommand, { type: 'createCareer' }>): Promise<void> {
    const { selected } = view;
    if (view.mode !== 'new' || !cityUnlocked(selected)) return;
    const target = view.careers.find((entry) => entry.slot === command.slot);
    if (target === undefined || target.occupied !== command.replace || (command.replace && view.selectedCareer !== command.slot)) {
      throw new CareerError('conflict', 'career selection changed');
    }
    if (command.replace) await refuseNewerCareer(selected, command.slot);
    if (!await host.prepareReplacement(true)) throw new Error('working save unavailable');
    try {
      if (selected !== 'harbor' && command.replace) {
        const previous = isCurrent(selected, command.slot) ? game : (await readCareerProgress(store, selected, command.slot, namespace))?.state;
        if (previous?.campaign?.ending != null) await rememberCityEnding(store, selected, namespace);
      }
      await startCareer(store, selected, command.slot, host.freshState(selected), {
        savedAt: host.now(), expectedToken: command.token, replace: command.replace,
      }, namespace);
    } catch (error) {
      host.resumeAfterFailure();
      throw error;
    }
    host.enterCity(selected, command.slot);
  }

  async function showImport(state: SimState, savedAt: number, view: SavePanelView, requested?: CareerSlot): Promise<void> {
    const target = state.config.city ?? 'original';
    const catalog = await readCareerCatalog(store, target, namespace);
    const targetCareer = requested ?? (view.selected === target ? view.selectedCareer : catalog.last);
    const slots = manualSlots(await listCheckpoints(store, await slotsFor(target, targetCareer)));
    const careerName = catalog.slots.find((entry) => entry.slot === targetCareer)?.name || fmt(COPY.career.slot, { slot: targetCareer });
    importState = state;
    update({ preview: { name: '', city: target, career: targetCareer, careerName, careers: catalog.slots, step: state.step, savedAt, slots,
      defaultSlot: slots.find((slot) => slot.token === null)?.slot ?? null } });
  }

  async function run(view: SavePanelView, command: SavePanelCommand): Promise<void> {
    const { selected, selectedCareer } = view;
    const active = isCurrent(selected, selectedCareer);
    switch (command.type) {
      case 'city':
        if (view.mode === 'new' && !cityUnlocked(command.city)) return;
        if (command.city !== selected) await showCity(command.city);
        return;
      case 'career':
        if (command.slot !== selectedCareer) await showCity(selected, command.slot);
        return;
      case 'createCareer':
        await create(view, command);
        return;
      case 'renameCareer':
        await refuseNewerCareer(selected, command.slot);
        if (isCurrent(selected, command.slot) && host.currentAuto().auto === null) {
          await host.saveNow();
          if (host.currentAuto().auto === null) throw new Error('working save unavailable');
        }
        await renameCareer(store, selected, command.slot, command.name, command.token, namespace);
        await showCity(selected, command.slot, COPY.careerRenamed);
        return;
      case 'continueCity': {
        const target = command.career ?? selectedCareer;
        await refuseNewerCareer(command.city, target);
        host.continueCity(command.city, target);
        return;
      }
      case 'saveNow':
        if (!active) return;
        update({ status: 'saving' });
        await host.saveNow();
        update(host.currentAuto());
        return;
      case 'write':
        if (!active) return;
        if (command.token !== null) await refuseNewerCheckpoint(selected, selectedCareer, command.slot);
        await writeCheckpoint(store, command.slot, game, { name: command.name, savedAt: host.now(), expectedToken: command.token }, await slotsFor(selected, selectedCareer));
        await showCity(selected, selectedCareer, COPY.checkpointSaved);
        return;
      case 'rename':
        if (command.token === null) return;
        await refuseNewerCheckpoint(selected, selectedCareer, command.slot);
        await renameCheckpoint(store, command.slot, command.name, command.token, await slotsFor(selected, selectedCareer));
        await showCity(selected, selectedCareer, COPY.renamed);
        return;
      case 'restore':
        await restore(selected, selectedCareer, command.slot, command.token);
        return;
      case 'undo':
        if (view.undo !== null) await restore(selected, selectedCareer, 'undo', view.undo.token);
        return;
      case 'preview': {
        importState = null;
        update({ preview: null });
        const parsed = await readImport(command.code);
        if (!parsed.ok) {
          update({ message: parsed.reason === 'newer' ? COPY.importNewer : COPY.importBad });
          return;
        }
        await showImport(parsed.state, parsed.savedAt, view);
        return;
      }
      case 'importCareer':
        if (importState !== null && view.preview !== null) await showImport(importState, view.preview.savedAt, view, command.slot);
        return;
      case 'cancelImport':
        importState = null;
        update({ preview: null });
        return;
      case 'import': {
        if (importState === null || view.preview === null) return;
        const { city: target, career: targetCareer } = view.preview;
        if (command.token !== null) await refuseNewerCheckpoint(target, targetCareer, command.slot);
        await writeCheckpoint(store, command.slot, importState, { savedAt: host.now(), expectedToken: command.token }, await slotsFor(target, targetCareer));
        await showCity(target, targetCareer, COPY.imported);
        return;
      }
      case 'export': {
        let state = game;
        let savedAt = host.now();
        if (command.slot !== undefined) {
          const checkpoint = await readCheckpoint(store, command.slot, await slotsFor(selected, selectedCareer));
          if (checkpoint.status !== 'ready' || checkpoint.token !== command.token) throw new CheckpointError('conflict', 'checkpoint changed');
          state = checkpoint.state;
          savedAt = checkpoint.savedAt;
        } else if (!active) {
          const inspected = await inspectCareer(store, selected, selectedCareer, namespace);
          if (inspected.newer) throw new CareerError('newer', 'the career was written by a newer version');
          if (inspected.progress === null) throw new Error('no save to export');
          state = inspected.progress.state;
          savedAt = inspected.progress.savedAt;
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

  /** 打开面板，开始读这座城的内容。返回这次载入，面板本来就开着时什么也不做，返回 null。 */
  function openPanel(mode: SavePanelView['mode'], target: CityId): Promise<void> | null {
    if (savePanel.peek() !== null) return null;
    savePanel.value = { mode, current: city, selected: city, currentCareer: career, selectedCareer: career,
      currentName: fmt(COPY.career.slot, { slot: career }), waterTownUnlocked: host.waterTownUnlocked(), mountainUnlocked: cityUnlocked('mountain'), harborUnlocked: cityUnlocked('harbor'), careers: [], careerToken: null,
      liveStep: game.step, ...host.currentAuto(),
      slots: [], undo: null, preview: null, code: null, message: null, loading: true, busy: false };
    return showCity(target);
  }

  const flow = {
    open(mode: SavePanelView['mode'] = 'saves', target = city): void {
      void openPanel(mode, target);
    },
    /** 打开存档面板，载入完就导出当前进度。载入期间面板关掉了，或者换了城市、经营档，就不导出。 */
    openExport(): void {
      const loading = openPanel('saves', city);
      if (loading === null) return;
      // 载入期间的命令会被丢掉，所以等载入完。关掉面板、换城市和经营档都会让 request 往前走
      const opened = request;
      void loading.then(() => {
        if (request === opened) flow.command({ type: 'export' });
      });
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
        if (command.type === 'city' && command.city !== view.selected &&
          (view.mode !== 'new' || cityUnlocked(command.city))) void showCity(command.city);
        return;
      }
      update({ busy: true, message: null });
      void run(view, command).catch(async (error: unknown) => {
        if ((error instanceof CareerError || error instanceof CheckpointError) && (error.kind === 'conflict' || error.kind === 'newer')) {
          await showCity(view.selected, view.selectedCareer, error.kind === 'newer' ? COPY.newer : COPY.conflict);
        } else {
          const damaged = error instanceof CheckpointError && error.kind === 'corrupt';
          const occupied = error instanceof CareerError && error.kind === 'occupied';
          const message = command.type === 'export' ? COPY.exportFailed : command.type === 'preview' || command.type === 'importCareer' ? COPY.readFailed
            : command.type === 'createCareer' ? occupied ? COPY.careerOccupied : COPY.createFailed : damaged ? COPY.damaged : COPY.writeFailed;
          update({ message });
        }
      }).finally(() => {
        update({ busy: false });
      });
    },
    onSaved(): void {
      const view = savePanel.peek();
      if (view !== null && isCurrent(view.selected, view.selectedCareer)) update(host.currentAuto());
    },
  };
  return flow;
}
