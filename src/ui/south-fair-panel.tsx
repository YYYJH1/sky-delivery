import { STR } from '../content/strings.zh.ts';
import { PanelClose, Sheet } from './sheets.tsx';
import type { SouthFairView } from './south-fair.ts';
import { actions } from './state.ts';

const TEXT = STR.southFair;

export function SouthFairPanel({ view }: { view: SouthFairView }) {
  const { ready } = view;
  return (
    <Sheet kind="strip" seed={56} class="block paper business south-fair" part="south-fair" attrs={{ role: 'region', 'aria-label': TEXT.title }}>
      <div class="business-head">
        <strong class="business-title">{TEXT.title}</strong>
        <PanelClose inline part="south-fair-close" onClose={actions.clickSouthFair} />
      </div>
      {view.scheduled === null ? null : <p data-part="south-fair-status">{view.scheduled}</p>}
      {view.active === null ? null : <p>{view.active}</p>}
      {view.result === null ? null : <p data-part="south-fair-result">{view.result}</p>}
      {view.again === null ? null : <p>{view.again}</p>}
      {ready === null ? null : <>
        <p>{ready.label}</p>
        <p>{view.brief}</p>
        <p>{TEXT.timing}</p>
        <div class="business-actions">
          {(['early', 'late'] as const).map((slot) => <button type="button" class="business-action" data-part={`south-fair-${slot}`} key={slot}
            onClick={() => actions.bookSouthFair({ type: 'bookSouthMarketFair', day: ready.day, slot })}>{ready[slot]}</button>)}
        </div>
      </>}
    </Sheet>
  );
}
