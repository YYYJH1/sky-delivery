import { useState } from 'preact/hooks';
import { STR, fmt } from '../content/strings.zh.ts';
import type { DispatcherView } from './dispatcher.ts';
import { PanelClose, Sheet } from './sheets.tsx';
import { actions } from './state.ts';

const TEXT = STR.dispatchPlan;
const COLUMNS = ['select', 'zone', 'pool'] as const;

export function DispatcherPanel({ view, initialPeriod = 0, onShowManual }: { view: DispatcherView; initialPeriod?: number; onShowManual?: () => void }) {
  const [period, setPeriod] = useState(initialPeriod);
  const periods = view.periods;
  const plan = periods?.[period];
  return (
    <Sheet kind="strip" seed={35} class="block paper business dispatcher" part="dispatcher">
      <div class="business-head">
        <strong class="business-title">{onShowManual === undefined ? TEXT.title : TEXT.planTab}</strong>
        {periods === null ? <button type="button" class={view.dim ? 'business-action dim' : 'business-action'} data-part="hire-dispatcher"
          onClick={() => actions.runDispatcher({ type: 'hireDispatcher' })}>{fmt(TEXT.hire, { price: view.price })}</button> : null}
        {onShowManual === undefined ? null : <button type="button" class="business-action" data-part="dispatcher-manual"
          onClick={onShowManual}>{TEXT.manualTab}</button>}
        <PanelClose inline part="dispatcher-close" onClose={actions.clickDispatcher} />
      </div>
      {plan === undefined ? <div>{TEXT.intro}</div> : (
        <>
          <div data-part="dispatcher-status">{view.active} {view.status}</div>
          {view.manual ? <button type="button" class="business-action" data-part="dispatcher-resume"
            onClick={() => actions.runDispatcher({ type: 'resumeDispatchPlan' })}>{TEXT.resume}</button> : null}
          <div class="business-tabs">
            {periods?.map((item, i) => <button key={item.name} type="button" class="business-action" data-part={`dispatch-period-${i}`}
              aria-pressed={period === i} onClick={() => setPeriod(i)}>{item.name} {item.clock}</button>)}
          </div>
          <form key={JSON.stringify([period, plan.rules, plan.fallback])} class="dispatch-settings" onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const select = String(fields.get('fallback') ?? '');
            actions.runDispatcher({ type: 'setDispatchPlan', period, plan: {
              rules: { select: String(fields.get('select')), zone: String(fields.get('zone')), pool: String(fields.get('pool')) },
              fallback: select === '' ? null : { backlog: Number(fields.get('backlog')), select },
            } });
          }}>
            {COLUMNS.map((column) => <label key={column}>{STR.board.columns[column]}
              <select name={column}>
                {view.choices[column].map((choice) => <option key={choice.id} value={choice.id} selected={choice.id === plan.rules[column]}>{choice.label}</option>)}
              </select>
            </label>)}
            <label>{TEXT.fallback}
              <select name="fallback">
                <option value="" selected={plan.fallback === null}>{TEXT.off}</option>
                {view.choices.select.map((choice) => <option key={choice.id} value={choice.id} selected={choice.id === plan.fallback?.select}>{choice.label}</option>)}
              </select>
            </label>
            <label>{TEXT.pending}<input type="number" name="backlog" min="1" max={view.maxBacklog} required defaultValue={plan.fallback?.backlog ?? 8} /></label>
            <button type="submit" class="business-action" data-part="dispatch-save">{TEXT.save}</button>
          </form>
        </>
      )}
    </Sheet>
  );
}
