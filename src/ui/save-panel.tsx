import type { Ref } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { CITY_IDS as CITIES } from '../content/cities_v1.ts';
import type { CityId } from '../content/cities_v1.ts';
import { DEMO } from '../content/edition.ts';
import { STR, fmt } from '../content/strings.ts';
import { formatSavedAt } from './boot.ts';
import { storageHint } from './desktop.ts';
import { CHECKPOINT_NAME_LIMIT, nameToStore } from './save-panel-model.ts';
import type { CareerCard, CareerSlot, ManualSaveSlot, SavePanelDetails, SavePanelSlot, SavePanelView } from './save-panel-model.ts';
import { clockText, dayNumber } from './schedule.ts';
import { Sheet } from './sheets.tsx';
import { actions, desktopShell } from './state.ts';

const COPY = STR.savePanel;
const NEW = COPY.newGame;
/** 存档页列哪几座城市。试玩版只有原城。 */
export const SAVE_CITIES: readonly CityId[] = DEMO ? ['original'] : CITIES;
/** 有没有「导入存档码」。试玩版只导出存档码，带进正式版用，这里不导入。 */
export const IMPORT_OFFERED = !DEMO;

function progress(step: number): string {
  return fmt(COPY.progress, { day: dayNumber(step), clock: clockText(step) });
}

function slotName(slot: ManualSaveSlot): string {
  return fmt(COPY.slot, { slot });
}

function slotTitle(slot: SavePanelSlot): string {
  if (slot.details !== null) return slot.details.name || slotName(slot.slot);
  return slot.newer === true ? COPY.newer : slot.damaged === true ? COPY.damaged : COPY.empty;
}

function careerName(slot: CareerSlot, name = ''): string {
  return name || fmt(COPY.career.slot, { slot });
}

function activeCareer(view: SavePanelView): boolean {
  return view.current === view.selected && view.currentCareer === view.selectedCareer;
}

function namedCity(city: CityId, name: string): string {
  return fmt(COPY.career.namedCity, { city: STR.city[city], name });
}

type Draft =
  | { type: 'write' | 'rename' | 'restore' | 'import'; slot: SavePanelSlot }
  | { type: 'undo'; details: SavePanelDetails }
  | { type: 'careerRename'; career: CareerCard; token: string | null };

interface ConfirmationCopy {
  title: string;
  lines: readonly string[];
  button: string;
  name: boolean;
}

function confirmation(draft: Draft, view: SavePanelView): ConfirmationCopy {
  if (draft.type === 'careerRename') return { title: COPY.career.rename, lines: [], button: COPY.renameAction, name: true };
  const selected = view.careers.find(({ slot }) => slot === view.selectedCareer);
  const city = namedCity(view.selected, careerName(view.selectedCareer, selected?.name));
  const step = activeCareer(view) ? view.liveStep : view.auto?.step;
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
    const preview = view.preview;
    const target = preview === null ? city : namedCity(preview.city, careerName(preview.career, preview.careerName));
    return {
      title: COPY.overwrite,
      lines: [fmt(COPY.importOverwrite, { city: target, slot: slotName(slot.slot) }), ...overwrite],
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

function AutoSave({ view, rename }: { view: SavePanelView; rename: (career: CareerCard) => void }) {
  const active = activeCareer(view);
  const selected = view.careers.find(({ slot }) => slot === view.selectedCareer);
  const auto = view.auto;
  const step = active ? view.liveStep : auto?.step;
  const newer = selected?.newer === true;
  const savedAt = auto === null ? null : fmt(COPY.savedAt, { time: formatSavedAt(auto.savedAt) });
  const status = view.loading ? COPY.reading : view.status === 'saving' ? COPY.saving : view.status === 'failed' ? COPY.failed
    : savedAt ?? (active ? COPY.notSaved : newer ? COPY.newer : COPY.noAuto);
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
      <div class="save-actions">
        {selected?.occupied === true && !newer ? <button type="button" class="save-button save-quiet" data-part="save-career-rename"
          disabled={view.busy || view.loading} onClick={() => rename(selected)}>{COPY.career.rename}</button> : null}
        {active ? (
          <button type="button" class="save-button save-primary" data-part="save-now" disabled={view.busy || view.loading || view.status === 'saving'}
            onClick={() => actions.runSavePanel({ type: 'saveNow' })}>{COPY.saveNow}</button>
        ) : auto === null ? null : (
          <button type="button" class="save-button save-primary" data-part="save-continue-city" disabled={view.busy || view.loading}
            onClick={() => actions.runSavePanel({ type: 'continueCity', city: view.selected, career: view.selectedCareer })}>{STR.mapPicker.resume}</button>
        )}
      </div>
    </div>
  );
}

function SlotRow({ slot, active, disabled, loadable, expanded, toggleMore, begin }: {
  slot: SavePanelSlot;
  active: boolean;
  disabled: boolean;
  /** 读档会写这一档的主存档。主存档由更新的版本写成时不能读档。 */
  loadable: boolean;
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
              disabled={disabled || !loadable}>{COPY.restore}</button>
            <button type="button" class="save-button save-quiet" data-part={`save-slot-more-${number}`} aria-expanded={expanded}
              aria-label={fmt(COPY.slotMore, { slot: label })} onClick={toggleMore} disabled={disabled}>{COPY.more}</button>
          </> : active && slot.newer !== true ? (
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
  setTarget: (target: number | null) => void;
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
  const destination = preview?.slots.find((slot) => slot.slot === (target ?? preview.defaultSlot) && slot.newer !== true);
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
            <strong>{namedCity(preview.city, careerName(preview.career, preview.careerName))}</strong>
            <p class="save-progress">{progress(preview.step)}</p>
            <p class="save-info">{fmt(COPY.importDate, { time: formatSavedAt(preview.savedAt) })}</p>
          </div>
          <label class="save-field">
            <span>{COPY.career.importTarget}</span>
            <select data-part="save-import-career" value={preview.career} disabled={view.busy} onChange={(event) => {
              const slot = Number(event.currentTarget.value);
              if (slot === 1 || slot === 2) {
                setTarget(null);
                actions.runSavePanel({ type: 'importCareer', slot });
              }
            }}>
              {preview.careers.map((career) => <option key={career.slot} value={career.slot}>
                {careerName(career.slot, career.name)}
              </option>)}
            </select>
          </label>
          <label class="save-field">
            <span>{COPY.importTarget}</span>
            <select ref={targetSelect} data-part="save-import-target" value={destination?.slot ?? ''} disabled={view.busy}
              onChange={(event) => setTarget(Number(event.currentTarget.value))}>
              <option value="" disabled>{COPY.chooseSlot}</option>
              {preview.slots.map((slot) => <option key={slot.slot} value={slot.slot} disabled={slot.newer === true}>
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

function SaveCities({ view, selectedRef, select }: {
  view: SavePanelView;
  selectedRef: Ref<HTMLButtonElement>;
  select: (city: CityId) => void;
}) {
  return (
    <div class="save-city-tabs" role="group" aria-label={view.mode === 'new' ? NEW.cities : COPY.cities}>
      {SAVE_CITIES.map((city) => {
        const locked = view.mode === 'new' && (city === 'waterTown' ? !view.waterTownUnlocked : city === 'mountain' ? view.mountainUnlocked !== true : city === 'harbor' && !view.harborUnlocked);
        return <button key={city} type="button" class="save-button" data-part={`save-city-${city}`}
          ref={city === view.selected ? selectedRef : undefined} aria-pressed={city === view.selected} disabled={view.busy || locked}
          onClick={() => select(city)}>{locked ? fmt(NEW.lockedCity, { city: STR.city[city] }) : STR.city[city]}</button>;
      })}
    </div>
  );
}

/** empty 选空位开新局。existing 选已有的经营档查看。replace 选要替换的经营档。存档由更新的版本写成的那一档不能选。 */
function CareerChoices({ view, chosen, mode, select }: {
  view: SavePanelView;
  chosen: CareerSlot | null;
  mode: 'empty' | 'existing' | 'replace';
  select: (slot: CareerSlot) => void;
}) {
  return (
    <div class="save-career-choices" role="group" aria-label={COPY.career.title}>
      {view.careers.map((card) => {
        const current = view.current === view.selected && view.currentCareer === card.slot;
        const name = careerName(card.slot, card.name);
        const step = current ? view.liveStep : card.step;
        const details = card.newer === true ? COPY.newer : step !== null ? progress(step) : card.damaged ? COPY.damaged : card.occupied ? COPY.noAuto : COPY.career.empty;
        const unavailable = mode === 'empty' ? card.occupied : !card.occupied || (mode === 'replace' && card.newer === true);
        return <button key={card.slot} type="button" class="save-button save-career-choice" data-part={`save-career-${card.slot}`}
          disabled={view.loading || view.busy || unavailable} aria-pressed={chosen === card.slot} onClick={() => select(card.slot)}>
          <strong data-part={`save-career-name-${card.slot}`} title={name}>{name}</strong>
          <span data-part={`save-career-progress-${card.slot}`}>{details}</span>
          {current ? <span class="save-career-current">{COPY.career.current}</span> : null}
        </button>;
      })}
    </div>
  );
}

function AffectedSaves({ view, disabled }: { view: SavePanelView; disabled: boolean }) {
  const step = activeCareer(view) ? view.liveStep : view.auto?.step;
  const damaged = view.careers.find(({ slot }) => slot === view.selectedCareer)?.damaged === true;
  const summary = step === undefined ? (damaged ? COPY.damaged : COPY.noAuto) : fmt(NEW.archived, { progress: progress(step) });
  return (
    <section class="save-affected" data-part="new-game-affected" aria-label={NEW.manage}>
      <p>{NEW.affected}</p>
      <ul class="save-affected-list">
        <li>
          <span>{summary}</span>
          {step === undefined ? null : <button type="button" class="save-button save-quiet" data-part="new-game-export-auto"
            disabled={disabled} onClick={() => actions.runSavePanel({ type: 'export' })}>{NEW.exportAuto}</button>}
        </li>
        {view.slots.filter(({ details, damaged, newer }) => details !== null || damaged === true || newer === true).map((slot) => (
          <li key={slot.slot}>
            <div><strong>{slotTitle(slot)}</strong>
              <p class="save-info">{slotName(slot.slot)}{slot.details === null ? null : <> · {progress(slot.details.step)}</>}</p>
            </div>
            {slot.details === null ? null : <button type="button" class="save-button save-quiet" data-part={`new-game-export-${slot.slot}`}
              disabled={disabled} onClick={() => actions.runSavePanel({ type: 'export', slot: slot.slot, token: slot.token })}>{COPY.exportSlot}</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function NewGame({ view, cityButton }: { view: SavePanelView; cityButton: Ref<HTMLButtonElement> }) {
  const [managing, setManaging] = useState(false);
  const [replacement, setReplacement] = useState<CareerSlot | null>(null);
  const [review, setReview] = useState<{ slot: CareerSlot; token: string | null } | null>(null);
  const disabled = view.loading || view.busy;
  const picked = view.careers.find(({ slot }) => slot === view.selectedCareer);
  const full = view.careers.length > 0 && view.careers.every(({ occupied }) => occupied);
  const reviewing = review !== null && review.slot === picked?.slot;
  const replacing = full && managing && picked?.slot === replacement && picked?.occupied === true && picked.newer !== true;
  const preservesCurrent = !replacing || !activeCareer(view);
  const replacementHeading = useRef<HTMLHeadingElement>(null);
  const replacementPrompt = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (reviewing) replacementHeading.current?.focus();
    else if (managing) replacementPrompt.current?.focus();
  }, [managing, reviewing]);
  const start = (slot: CareerSlot, replace: boolean, token: string | null): void => {
    actions.runSavePanel({ type: 'createCareer', slot, replace, token });
  };

  return (
    <div class="save-form" data-part="new-game" onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.isComposing || view.busy || view.code !== null) return;
      if (review !== null) setReview(null);
      else if (managing) { setManaging(false); setReplacement(null); }
      else return;
      event.stopPropagation();
    }}>
      {view.code !== null ? <ExportCode code={view.code} /> : <>
        {reviewing ? null : <SaveCities view={view} selectedRef={cityButton} select={(city) => {
          if (city === view.selected) return;
          setManaging(false);
          setReplacement(null);
          setReview(null);
          actions.runSavePanel({ type: 'city', city });
        }} />}
        {reviewing && picked !== undefined ? <h3 ref={replacementHeading} tabIndex={-1}>
          {fmt(NEW.replace, { city: STR.city[view.selected], name: careerName(picked.slot, picked.name) })}
        </h3> : null}
        <p>{fmt(NEW.opening, { city: STR.city[view.selected] })}</p>
        {preservesCurrent ? <p data-part="new-game-preserves">{fmt(NEW.preserve, {
          city: STR.city[view.current], name: careerName(view.currentCareer, view.currentName), progress: progress(view.liveStep),
        })}</p> : null}
        {view.message === null ? null : <p class="save-message" role="status" data-part="save-message">{view.message}</p>}
        {view.loading ? <p class="save-info" role="status">{COPY.reading}</p> : null}
        {full && managing ? <>
          {reviewing ? null : <>
            <p ref={replacementPrompt} tabIndex={-1}>{NEW.choose}</p>
            <CareerChoices view={view} chosen={replacement} mode="replace" select={(slot) => {
              setReplacement(slot);
              actions.runSavePanel({ type: 'career', slot });
            }} />
          </>}
          {replacing ? <AffectedSaves view={view} disabled={disabled} /> : null}
          <div class="save-actions">
            <button type="button" class="save-button" data-part="new-game-back" disabled={view.busy} onClick={() => {
              if (reviewing) setReview(null);
              else { setManaging(false); setReplacement(null); }
            }}>{NEW.back}</button>
            {reviewing ? <button type="button" class="save-button save-primary" data-part="new-game-replace" disabled={disabled || !replacing}
              onClick={() => start(review.slot, true, review.token)}>{NEW.confirm}</button>
              : <button type="button" class="save-button save-primary" data-part="new-game-review" disabled={disabled || !replacing}
                onClick={() => { if (picked !== undefined) setReview({ slot: picked.slot, token: view.careerToken }); }}>{NEW.review}</button>}
          </div>
        </> : null}
        {full && !managing ? <>
          <p>{NEW.full}</p>
          <div class="save-actions">
            <button type="button" class="save-button" data-part="new-game-cancel" onClick={actions.closeSavePanel} disabled={view.busy}>{COPY.cancel}</button>
            <button type="button" class="save-button save-primary" data-part="new-game-manage" disabled={disabled}
              onClick={() => setManaging(true)}>{NEW.manage}</button>
          </div>
        </> : null}
        {!full ? <>
          {view.careers.length === 0 ? null : <CareerChoices view={view} chosen={view.selectedCareer} mode="empty"
            select={(slot) => actions.runSavePanel({ type: 'career', slot })} />}
          {picked?.occupied === false ? <p>{fmt(NEW.room, { slot: careerName(picked.slot, picked.name) })}</p> : null}
          <div class="save-actions">
            <button type="button" class="save-button" data-part="new-game-cancel" onClick={actions.closeSavePanel} disabled={view.busy}>{COPY.cancel}</button>
            <button type="button" class="save-button save-primary" data-part="new-game-start" disabled={disabled || picked?.occupied !== false}
              onClick={() => { if (picked?.occupied === false) start(picked.slot, false, view.careerToken); }}>{NEW.start}</button>
          </div>
        </> : null}
      </>}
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
  const mode = view.mode === 'new' ? 'new' : draft !== null ? 'confirm' : importing ? 'import' : view.code !== null ? 'export' : 'list';
  useLayoutEffect(() => {
    if (body.current !== null) body.current.scrollTop = 0;
    if (mode === 'list' || mode === 'new') cityButton.current?.focus();
  }, [mode]);
  const disabled = view.loading || view.busy;
  const active = activeCareer(view);
  const loadable = view.careers.find(({ slot }) => slot === view.selectedCareer)?.newer !== true;
  const begin = (next: Draft): void => {
    if (next.type === 'rename' || next.type === 'write') setName(next.slot.details?.name || slotName(next.slot.slot));
    else if (next.type === 'careerRename') setName(careerName(next.career.slot, next.career.name));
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
    if (draft.type === 'careerRename') actions.runSavePanel({ type: 'renameCareer', slot: draft.career.slot, name: nameToStore(name, careerName(draft.career.slot)), token: draft.token });
    else if (draft.type === 'undo') actions.runSavePanel({ type: 'undo' });
    else if (draft.type === 'import') finishImport(draft.slot);
    else if (draft.type === 'restore') actions.runSavePanel({ type: 'restore', slot: draft.slot.slot, token: draft.slot.token });
    else actions.runSavePanel({ type: draft.type, slot: draft.slot.slot, name: nameToStore(name, slotName(draft.slot.slot)), token: draft.slot.token });
  };

  return (
    <div class="menu-corner save-panel-corner" onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.isComposing || mode === 'list' || mode === 'new') return;
      event.stopPropagation();
      if (view.busy) return;
      if (mode === 'confirm') setDraft(null);
      else if (mode === 'import') cancelImport();
      else actions.runSavePanel({ type: 'closeExport' });
    }}>
      <Sheet kind="strip" seed={87} class="block paper save-manager" part="save-panel" attrs={{ role: 'region', 'aria-label': mode === 'new' ? NEW.title : COPY.title }}>
        <div class="panel-heading menu-heading">
          <strong>{mode === 'new' ? NEW.title : COPY.title}</strong>
          <button type="button" class="panel-close inline" data-part="save-panel-close" onClick={actions.closeSavePanel} disabled={view.busy}>
            <span aria-hidden="true">×</span> {STR.hud.closePanel}
          </button>
        </div>
        <div class="save-panel-scroll" ref={body}>
          {mode === 'new' ? <NewGame view={view} cityButton={cityButton} /> : draft !== null ? <ConfirmForm copy={confirmation(draft, view)} name={name} setName={setName} disabled={disabled}
            cancel={() => setDraft(null)} apply={apply} /> : importing ? (
            <ImportForm view={view} cancel={cancelImport} target={importTarget} setTarget={setImportTarget}
              selectSlot={(slot) => slot.details === null && slot.damaged !== true ? finishImport(slot) : begin({ type: 'import', slot })} />
          ) : view.code !== null ? <ExportCode code={view.code} /> : (
            <>
              <SaveCities view={view} selectedRef={cityButton} select={(city) => { setMoreSlot(null); actions.runSavePanel({ type: 'city', city }); }} />
              <CareerChoices view={view} chosen={view.selectedCareer} mode="existing" select={(slot) => {
                setMoreSlot(null);
                actions.runSavePanel({ type: 'career', slot });
              }} />
              <AutoSave view={view} rename={(career) => begin({ type: 'careerRename', career, token: view.careerToken })} />
              {view.message === null ? null : <p class="save-message" role="status" data-part="save-message">{view.message}</p>}
              <h3 class="save-manual-title">{COPY.manual}</h3>
              {view.loading ? <p class="save-info" role="status">{COPY.reading}</p> : (
                <ol class="save-slot-list">
                  {view.slots.map((slot) => <SlotRow key={slot.slot} slot={slot} active={active} disabled={disabled} loadable={loadable}
                    expanded={moreSlot === slot.slot} toggleMore={() => setMoreSlot(moreSlot === slot.slot ? null : slot.slot)} begin={begin} />)}
                </ol>
              )}
              <div class="save-options">
                <button type="button" class="save-button save-quiet" data-part="save-more" aria-expanded={more}
                  onClick={() => setMore(!more)} disabled={disabled}>{COPY.more}</button>
                {!more ? null : (
                  <>
                    {/* 没有「导入存档码」时，空的经营档上这一排可能一个按钮也没有。空的一排会多占一份间距 */}
                    {!IMPORT_OFFERED && !active && view.auto === null && view.undo === null ? null : <div class="save-actions">
                      {!IMPORT_OFFERED ? null : <button type="button" class="save-button" data-part="save-import" disabled={disabled}
                        onClick={() => { actions.runSavePanel({ type: 'cancelImport' }); setImportTarget(null); setImporting(true); }}>{COPY.import}</button>}
                      {active || view.auto !== null ? <button type="button" class="save-button" data-part="save-export" disabled={disabled}
                        onClick={() => actions.runSavePanel({ type: 'export' })}>{active ? COPY.exportCurrent : COPY.exportAuto}</button> : null}
                      {view.undo === null ? null : <button type="button" class="save-button" data-part="save-undo" disabled={disabled || !loadable}
                        onClick={() => begin({ type: 'undo', details: view.undo! })}>{COPY.undo}</button>}
                    </div>}
                    <p class="save-info" data-part="save-storage-hint">{storageHint(desktopShell.value)}</p>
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
