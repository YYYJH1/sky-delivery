import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { CityId } from '../content/cities_v1.ts';
import { STR, fmt } from '../content/strings.zh.ts';
import { formatSavedAt } from './boot.ts';
import { CHECKPOINT_NAME_LIMIT } from './save-panel-model.ts';
import type { ManualSaveSlot, SavePanelDetails, SavePanelSlot, SavePanelView } from './save-panel-model.ts';
import { clockText, dayNumber } from './schedule.ts';
import { Sheet } from './sheets.tsx';
import { actions } from './state.ts';

const COPY = STR.savePanel;
const CITIES = ['original', 'waterTown'] as const;

function progress(step: number): string {
  return fmt(COPY.progress, { day: dayNumber(step), clock: clockText(step) });
}

function slotName(slot: ManualSaveSlot): string {
  return fmt(COPY.slot, { slot });
}

function slotTitle(slot: SavePanelSlot): string {
  if (slot.details !== null) return slot.details.name || slotName(slot.slot);
  return slot.damaged === true ? COPY.damaged : COPY.empty;
}

type Draft =
  | { type: 'write' | 'rename' | 'restore' | 'import'; slot: SavePanelSlot }
  | { type: 'undo'; details: SavePanelDetails };

interface ConfirmationCopy {
  title: string;
  lines: readonly string[];
  button: string;
  name: boolean;
}

function confirmation(draft: Draft, view: SavePanelView): ConfirmationCopy {
  const city = STR.city[view.selected];
  const step = view.current === view.selected ? view.liveStep : view.auto?.step;
  const current = step === undefined ? [] : [fmt(COPY.here, { progress: progress(step) })];
  if (draft.type === 'undo') {
    return {
      title: COPY.undo,
      lines: [...current, fmt(COPY.undoPrompt, { city, progress: progress(draft.details.step) }), COPY.undoCurrent],
      button: COPY.undoAction,
      name: false,
    };
  }
  const slot = draft.slot;
  if (draft.type === 'restore' && slot.details !== null) {
    return {
      title: COPY.restore,
      lines: [fmt(COPY.destination, { city, name: slotTitle(slot), progress: progress(slot.details.step) }),
        ...current, ...(step === undefined ? [] : [COPY.keepCurrent])],
      button: COPY.restoreAction,
      name: false,
    };
  }
  const overwrite = slot.details !== null
    ? [fmt(COPY.overwritePrompt, { name: slotTitle(slot), progress: progress(slot.details.step) })]
    : slot.damaged === true ? [COPY.damagedPrompt] : [];
  if (draft.type === 'import') {
    const target = view.preview?.city ?? view.selected;
    return {
      title: COPY.overwrite,
      lines: [fmt(COPY.importOverwrite, { city: STR.city[target], slot: slotName(slot.slot) }), ...overwrite],
      button: COPY.overwriteAction,
      name: false,
    };
  }
  if (draft.type === 'rename') return { title: COPY.rename, lines: [], button: COPY.renameAction, name: true };
  return {
    title: overwrite.length === 0 ? COPY.write : COPY.overwrite,
    lines: [fmt(COPY.here, { progress: progress(view.liveStep) }), ...overwrite],
    button: overwrite.length === 0 ? COPY.writeAction : COPY.overwriteAction,
    name: true,
  };
}

function ConfirmForm({ copy, name, setName, disabled, cancel, apply }: {
  copy: ConfirmationCopy;
  name: string;
  setName: (value: string) => void;
  disabled: boolean;
  cancel: () => void;
  apply: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (input.current === null) heading.current?.focus();
    else { input.current.focus(); input.current.select(); }
  }, []);
  return (
    <form class="save-form" data-part="save-confirm" onSubmit={(event) => {
      event.preventDefault();
      if (!disabled) apply();
    }}>
      <h3 ref={heading} tabIndex={-1}>{copy.title}</h3>
      {copy.lines.map((line) => <p key={line}>{line}</p>)}
      {copy.name ? <label class="save-field">
        <span>{COPY.name}</span>
        <input ref={input} value={name} data-part="save-name" maxLength={CHECKPOINT_NAME_LIMIT} required
          onInput={(event) => setName(event.currentTarget.value)} disabled={disabled} />
      </label> : null}
      <div class="save-actions">
        <button type="button" class="save-button" data-part="save-confirm-cancel" onClick={cancel} disabled={disabled}>{COPY.cancel}</button>
        <button type="submit" class="save-button save-primary" data-part="save-confirm-apply" disabled={disabled || (copy.name && name.trim() === '')}>{copy.button}</button>
      </div>
    </form>
  );
}

function AutoSave({ view }: { view: SavePanelView }) {
  const active = view.current === view.selected;
  const auto = view.auto;
  const step = active ? view.liveStep : auto?.step;
  const savedAt = auto === null ? null : fmt(COPY.savedAt, { time: formatSavedAt(auto.savedAt) });
  const status = view.loading ? COPY.reading : view.status === 'saving' ? COPY.saving : view.status === 'failed' ? COPY.failed
    : savedAt ?? (active ? COPY.notSaved : COPY.noAuto);
  return (
    <div class="save-auto" data-part="save-auto">
      <div>
        <h3>{active ? COPY.current : COPY.auto}</h3>
        {step === undefined ? null : <p class="save-progress">{progress(step)}</p>}
        <p class={view.status === 'failed' ? 'save-info save-failure' : 'save-info'} role="status" data-part="save-auto-status">{status}</p>
        {savedAt === null || savedAt === status ? null : <p class="save-info">{savedAt}</p>}
        {active ? <p class="save-info save-stored-progress">
          {auto !== null && progress(view.liveStep) !== progress(auto.step)
            ? fmt(COPY.writtenProgress, { progress: progress(auto.step) }) : null}
        </p> : null}
        {auto?.recovered === true ? <p class="save-info">{COPY.recovered}</p> : null}
      </div>
      {active ? (
        <button type="button" class="save-button save-primary" data-part="save-now" disabled={view.busy || view.loading || view.status === 'saving'}
          onClick={() => actions.runSavePanel({ type: 'saveNow' })}>{COPY.saveNow}</button>
      ) : auto === null ? null : (
        <button type="button" class="save-button save-primary" data-part="save-continue-city" disabled={view.busy || view.loading}
          onClick={() => actions.runSavePanel({ type: 'continueCity', city: view.selected })}>{STR.mapPicker.resume}</button>
      )}
    </div>
  );
}

function SlotRow({ slot, active, disabled, expanded, toggleMore, begin }: {
  slot: SavePanelSlot;
  active: boolean;
  disabled: boolean;
  expanded: boolean;
  toggleMore: () => void;
  begin: (draft: Draft) => void;
}) {
  const number = slot.slot;
  const details = slot.details;
  const label = slotName(number);
  const title = slotTitle(slot);
  return (
    <li class="save-slot" data-part={`save-slot-${number}`}>
      <div class="save-slot-main">
        <div class="save-slot-copy">
          {title === label ? null : <p class="save-info">{label}</p>}
          <strong class="save-slot-title" data-part={`save-slot-name-${number}`}>{title}</strong>
          {details === null ? null : <>
            <p class="save-progress" data-part={`save-slot-progress-${number}`}>{progress(details.step)}</p>
            <p class="save-info">{fmt(COPY.savedAt, { time: formatSavedAt(details.savedAt) })}</p>
          </>}
        </div>
        <div class="save-actions">
          {details !== null ? <>
            <button type="button" class="save-button" data-part={`save-slot-load-${number}`} onClick={() => begin({ type: 'restore', slot })}
              disabled={disabled}>{COPY.restore}</button>
            <button type="button" class="save-button save-quiet" data-part={`save-slot-more-${number}`} aria-expanded={expanded}
              aria-label={fmt(COPY.slotMore, { slot: label })} onClick={toggleMore} disabled={disabled}>{COPY.more}</button>
          </> : active ? (
            <button type="button" class="save-button" data-part={`save-slot-write-${number}`} onClick={() => begin({ type: 'write', slot })}
              disabled={disabled}>{slot.damaged === true ? COPY.overwrite : COPY.write}</button>
          ) : null}
        </div>
      </div>
      {details === null || !expanded ? null : (
        <div class="save-actions save-slot-more">
          <button type="button" class="save-button save-quiet" data-part={`save-slot-rename-${number}`} onClick={() => begin({ type: 'rename', slot })}
            disabled={disabled}>{COPY.rename}</button>
          {active ? (
            <button type="button" class="save-button save-quiet" data-part={`save-slot-write-${number}`} onClick={() => begin({ type: 'write', slot })}
              disabled={disabled}>{COPY.overwrite}</button>
          ) : null}
          <button type="button" class="save-button save-quiet" data-part={`save-slot-export-${number}`} disabled={disabled}
            onClick={() => actions.runSavePanel({ type: 'export', slot: number, token: slot.token })}>{COPY.exportSlot}</button>
        </div>
      )}
    </li>
  );
}

function ImportForm({ view, cancel, target, setTarget, selectSlot }: {
  view: SavePanelView;
  cancel: () => void;
  target: number | null;
  setTarget: (target: number) => void;
  selectSlot: (slot: SavePanelSlot) => void;
}) {
  const [code, setCode] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const targetSelect = useRef<HTMLSelectElement>(null);
  const preview = view.preview;
  useLayoutEffect(() => {
    if (preview === null) area.current?.focus();
    else targetSelect.current?.focus();
  }, [preview === null]);
  const destination = preview?.slots.find((slot) => slot.slot === (target ?? preview.defaultSlot));
  const text = view.message;
  return (
    <form class="save-form" data-part="save-import-form" onSubmit={(event) => {
      event.preventDefault();
      if (view.busy) return;
      if (preview === null && code.trim() !== '') actions.runSavePanel({ type: 'preview', code });
      else if (destination !== undefined) selectSlot(destination);
    }}>
      <h3>{preview === null ? COPY.import : COPY.importDetails}</h3>
      {preview === null ? (
        <label class="save-field">
          <span>{COPY.importCode}</span>
          <textarea ref={area} class="save-code" data-part="save-import-code" value={code} required disabled={view.busy}
            spellcheck={false} onInput={(event) => setCode(event.currentTarget.value)} />
        </label>
      ) : (
        <>
          <div class="save-import-summary" data-part="save-import-summary">
            <strong>{STR.city[preview.city]}</strong>
            <p class="save-progress">{progress(preview.step)}</p>
            <p class="save-info">{fmt(COPY.importDate, { time: formatSavedAt(preview.savedAt) })}</p>
          </div>
          <label class="save-field">
            <span>{COPY.importTarget}</span>
            <select ref={targetSelect} data-part="save-import-target" value={destination?.slot ?? ''} disabled={view.busy}
              onChange={(event) => setTarget(Number(event.currentTarget.value))}>
              <option value="" disabled>{COPY.chooseSlot}</option>
              {preview.slots.map((slot) => <option key={slot.slot} value={slot.slot}>
                {fmt(COPY.importOption, { slot: slotName(slot.slot), name: slotTitle(slot) })}
              </option>)}
            </select>
          </label>
        </>
      )}
      {text === null ? null : <p class="save-message" role="status">{text}</p>}
      <div class="save-actions">
        <button type="button" class="save-button" data-part="save-import-cancel" onClick={cancel} disabled={view.busy}>{COPY.cancel}</button>
        {preview === null ? (
          <button type="submit" class="save-button save-primary" data-part="save-import-preview" disabled={view.busy || code.trim() === ''}>{COPY.importPreview}</button>
        ) : (
          <button type="submit" class="save-button save-primary" data-part="save-import-apply" disabled={view.busy || destination === undefined}>{COPY.importAction}</button>
        )}
      </div>
    </form>
  );
}

function ExportCode({ code }: { code: string }) {
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { area.current?.focus(); area.current?.select(); }, []);
  return (
    <div class="save-form">
      <h3>{COPY.exportTitle}</h3>
      <p>{COPY.exportHint}</p>
      <textarea ref={area} class="save-code" data-part="save-export-code" aria-label={COPY.exportTitle} readOnly value={code}
        onFocus={(event) => event.currentTarget.select()} />
      <div class="save-actions">
        <button type="button" class="save-button" data-part="save-export-close" onClick={() => actions.runSavePanel({ type: 'closeExport' })}>{STR.hud.closePanel}</button>
      </div>
    </div>
  );
}

export function SavePanel({ view }: { view: SavePanelView }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [name, setName] = useState('');
  const [importing, setImporting] = useState(false);
  const [importTarget, setImportTarget] = useState<number | null>(null);
  const [moreSlot, setMoreSlot] = useState<ManualSaveSlot | null>(null);
  const [more, setMore] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const cityButton = useRef<HTMLButtonElement>(null);
  const mode = draft !== null ? 'confirm' : importing ? 'import' : view.code !== null ? 'export' : 'list';
  useLayoutEffect(() => {
    if (body.current !== null) body.current.scrollTop = 0;
    if (mode === 'list') cityButton.current?.focus();
  }, [mode]);
  const disabled = view.loading || view.busy;
  const active = view.current === view.selected;
  const begin = (next: Draft): void => {
    if (next.type === 'rename' || next.type === 'write') setName(next.slot.details?.name || slotName(next.slot.slot));
    setDraft(next);
  };
  const cancelImport = (): void => {
    setImporting(false);
    actions.runSavePanel({ type: 'cancelImport' });
  };
  const finishImport = (slot: SavePanelSlot): void => {
    setImporting(false);
    actions.runSavePanel({ type: 'import', slot: slot.slot, token: slot.token });
  };
  const apply = (): void => {
    if (draft === null) return;
    setDraft(null);
    if (draft.type === 'undo') actions.runSavePanel({ type: 'undo' });
    else if (draft.type === 'import') finishImport(draft.slot);
    else if (draft.type === 'restore') actions.runSavePanel({ type: 'restore', slot: draft.slot.slot, token: draft.slot.token });
    else actions.runSavePanel({ type: draft.type, slot: draft.slot.slot, name: name.trim(), token: draft.slot.token });
  };

  return (
    <div class="menu-corner save-panel-corner" onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.isComposing || mode === 'list') return;
      event.stopPropagation();
      if (view.busy) return;
      if (mode === 'confirm') setDraft(null);
      else if (mode === 'import') cancelImport();
      else actions.runSavePanel({ type: 'closeExport' });
    }}>
      <Sheet kind="strip" seed={87} class="block paper save-manager" part="save-panel" attrs={{ role: 'region', 'aria-label': COPY.title }}>
        <div class="panel-heading menu-heading">
          <strong>{COPY.title}</strong>
          <button type="button" class="panel-close inline" data-part="save-panel-close" onClick={actions.closeSavePanel} disabled={view.busy}>
            <span aria-hidden="true">×</span> {STR.hud.closePanel}
          </button>
        </div>
        <div class="save-panel-scroll" ref={body}>
          {draft !== null ? <ConfirmForm copy={confirmation(draft, view)} name={name} setName={setName} disabled={disabled}
            cancel={() => setDraft(null)} apply={apply} /> : importing ? (
            <ImportForm view={view} cancel={cancelImport} target={importTarget} setTarget={setImportTarget}
              selectSlot={(slot) => slot.details === null && slot.damaged !== true ? finishImport(slot) : begin({ type: 'import', slot })} />
          ) : view.code !== null ? <ExportCode code={view.code} /> : (
            <>
              <div class="save-city-tabs" role="group" aria-label={COPY.cities}>
                {CITIES.map((city: CityId) => <button key={city} type="button" class="save-button" data-part={`save-city-${city}`}
                  ref={city === view.selected ? cityButton : undefined} aria-pressed={city === view.selected} disabled={view.busy}
                  onClick={() => { setMoreSlot(null); actions.runSavePanel({ type: 'city', city }); }}>{STR.city[city]}</button>)}
              </div>
              <AutoSave view={view} />
              {view.message === null ? null : <p class="save-message" role="status" data-part="save-message">{view.message}</p>}
              <h3 class="save-manual-title">{COPY.manual}</h3>
              {view.loading ? <p class="save-info" role="status">{COPY.reading}</p> : (
                <ol class="save-slot-list">
                  {view.slots.map((slot) => <SlotRow key={slot.slot} slot={slot} active={active} disabled={disabled}
                    expanded={moreSlot === slot.slot} toggleMore={() => setMoreSlot(moreSlot === slot.slot ? null : slot.slot)} begin={begin} />)}
                </ol>
              )}
              <div class="save-options">
                <button type="button" class="save-button save-quiet" data-part="save-more" aria-expanded={more}
                  onClick={() => setMore(!more)} disabled={disabled}>{COPY.more}</button>
                {!more ? null : (
                  <>
                    <div class="save-actions">
                      <button type="button" class="save-button" data-part="save-import" disabled={disabled}
                        onClick={() => { actions.runSavePanel({ type: 'cancelImport' }); setImportTarget(null); setImporting(true); }}>{COPY.import}</button>
                      {active || view.auto !== null ? <button type="button" class="save-button" data-part="save-export" disabled={disabled}
                        onClick={() => actions.runSavePanel({ type: 'export' })}>{active ? COPY.exportCurrent : COPY.exportAuto}</button> : null}
                      {view.undo === null ? null : <button type="button" class="save-button" data-part="save-undo" disabled={disabled}
                        onClick={() => begin({ type: 'undo', details: view.undo! })}>{COPY.undo}</button>}
                    </div>
                    <p class="save-info">{COPY.storageHint}</p>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </Sheet>
    </div>
  );
}
