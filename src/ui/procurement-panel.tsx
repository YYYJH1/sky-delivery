import { STR, fmt } from '../content/strings.zh.ts';
import type { ProcurementView } from './procurement.ts';
import { PanelClose, Sheet } from './sheets.tsx';
import { actions, procurementOpen } from './state.ts';

const TEXT = STR.procurement;

export function ProcurementPanel({ view }: { view: ProcurementView | null }) {
  if (view === null || !procurementOpen.value) return null;
  const campusReserve = view.campusReserve;
  return (
    <Sheet kind="strip" seed={25} class="block paper upgrades procurement" part="procurement">
      <div class="business-head">
        <div class="business-title">{fmt(STR.staff.nameBadge, { role: TEXT.role, name: TEXT.name })}</div>
        {view.hired ? <div>{STR.staff.hired}</div> : (
          <button
            type="button"
            class={view.canHire ? 'business-action' : 'business-action dim'}
            data-part="hire-procurement"
            onClick={() => actions.runProcurement({ type: 'hireProcurement' })}
          >
            {fmt(TEXT.hire, { price: view.price })}
          </button>
        )}
        <PanelClose inline part="procurement-close" onClose={actions.clickProcurement} />
      </div>
      <div class="procurement-help" data-part="procurement-work">{view.work ?? TEXT.desc}</div>
      {view.hired ? (
        <>
          <form
            class="procurement-reserve"
            onSubmit={(event) => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              actions.runProcurement({ type: 'setProcurementReserve', reserve: Number(fields.get('reserve')) });
            }}
          >
            <label>
              {TEXT.reserve}
              <input type="number" name="reserve" min="0" step="1" required key={view.reserve} defaultValue={view.reserve} />
            </label>
            <button type="submit" class="business-action">{TEXT.save}</button>
          </form>
          {campusReserve === null ? null : (
            <div>
              <button type="button" class="business-action" data-part="procurement-campus-reserve"
                aria-pressed={campusReserve.enabled}
                onClick={() => actions.runProcurement({ type: 'setProcurementCampusReserve', enabled: !campusReserve.enabled })}>
                {campusReserve.enabled ? campusReserve.cancel : campusReserve.label}
              </button>
              <div class="procurement-help" data-part="procurement-campus-help">{campusReserve.text}</div>
            </div>
          )}
          {view.specialistReserve === null ? null : (
            <div class="procurement-help" data-part="procurement-specialist-help">{view.specialistReserve}</div>
          )}
          {view.campusFirst ? <div class="procurement-help" data-part="procurement-campus-first">{TEXT.campusFirst}</div> : null}
          <div class="procurement-help">{TEXT.zero}</div>
          <div class="procurement-rows">
            {view.rows.map((row) => (
              <form
                class="procurement-row"
                key={`${row.station}/${row.bays}/${row.drones}`}
                data-part={`procurement-target-${row.station}`}
                onSubmit={(event) => {
                  event.preventDefault();
                  const fields = new FormData(event.currentTarget);
                  actions.runProcurement({
                    type: 'setProcurementTarget', station: row.station,
                    bays: Number(fields.get('bays')), drones: Number(fields.get('drones')),
                  });
                }}
              >
                <div><strong>{row.label}</strong><div class="upgrade-when">{row.current}</div></div>
                <label>
                  {TEXT.bays}
                  <input type="number" name="bays" min="0" max={row.cap} step="1" required defaultValue={row.bays} />
                </label>
                <label>
                  {TEXT.drones}
                  <input type="number" name="drones" min="0" max={row.cap} step="1" required defaultValue={row.drones} />
                </label>
                <button type="submit" class="business-action">{TEXT.save}</button>
              </form>
            ))}
          </div>
        </>
      ) : null}
    </Sheet>
  );
}
