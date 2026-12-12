import { useState } from 'preact/hooks';
import { ClosingPractice } from './closing-practice.tsx';
import { STR } from '../content/strings.zh.ts';
import type { SouthFairView } from './south-fair.ts';
import { actions } from './state.ts';

const TEXT = STR.southFair;

export function SouthFairContent({ view, waiting }: { view: SouthFairView; waiting: string | null }) {
  const [practice, show] = useState(false);
  if (practice) return <ClosingPractice onBack={() => show(false)} />;
  const { ready } = view;
  return (
    <>
      {view.scheduled === null ? null : <p data-part="south-fair-status">{view.scheduled}</p>}
      {view.active === null ? null : <p>{view.active}</p>}
      {view.result === null ? null : <p data-part="south-fair-result">{view.result}</p>}
      {view.again === null ? null : <p>{view.again}</p>}
      {ready === null && view.scheduled === null && waiting !== null ? <p>{waiting}</p> : null}
      {ready === null ? null : <>
        <p>{ready.label}</p>
        <p>{view.brief}</p>
        <p>{TEXT.timing}</p>
        <div class="business-actions">
          {(['early', 'late'] as const).map((slot) => <button type="button" class="business-action" data-part={`south-fair-${slot}`} key={slot}
            onClick={() => actions.bookSouthFair({ type: 'bookSouthMarketFair', day: ready.day, slot })}>{ready[slot]}</button>)}
        </div>
      </>}
      <button class="link" data-part="closing-open" type="button" onClick={() => show(true)}>{TEXT.practice.title}</button>
    </>
  );
}
