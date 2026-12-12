import { useState } from 'preact/hooks';
import { ClosingPractice } from './closing-practice.tsx';
import { STR } from '../content/strings.zh.ts';
import { weekendTime } from './south-fair.ts';
import type { SouthFairCommand, SouthFairView } from './south-fair.ts';
import { actions } from './state.ts';

const TEXT = STR.southFair;

type Ready = NonNullable<SouthFairView['ready']>;
const WEEKEND = TEXT.weekend;

function Booking({ ready, brief }: { ready: Ready; brief: string }) {
  const offer = ready.weekend;
  const [special, selectSpecial] = useState(true);
  const [mode, selectMode] = useState<NonNullable<SouthFairCommand['weekend']>['mode']>('concentrated');
  const [slot, selectSlot] = useState<SouthFairCommand['slot']>('early');
  const [helper, selectHelper] = useState(false);
  return (
    <div class="weekend-market">
      <p>{ready.label}</p>
      {offer && <div class="business-actions">
        <button type="button" class="business-action" data-part="weekend-open" aria-pressed={special} onClick={() => selectSpecial(true)}>{WEEKEND.title}</button>
        <button type="button" class="business-action" data-part="weekend-regular" aria-pressed={!special} onClick={() => selectSpecial(false)}>{WEEKEND.ordinary}</button>
      </div>}
      {offer && special ? <>
        <p>{offer.brief}</p>
        <div class="business-actions">
          {(['concentrated', 'split'] as const).map(value => <button type="button" class="business-action" key={value}
            data-part={`weekend-${value}`} aria-pressed={mode === value} onClick={() => selectMode(value)}>
            {value === 'split' ? offer.split : offer.single}</button>)}
        </div>
        <p data-part="weekend-timing">{offer.timing}</p>
        <div class="business-actions">
          {(['early', 'late'] as const).map(value => <button type="button" class="business-action" key={value}
            data-part={`weekend-${value}`} aria-pressed={slot === value} onClick={() => selectSlot(value)}>{weekendTime(value, mode)}</button>)}
        </div>
        <div class="business-actions">
          <button type="button" class="business-action" data-part="weekend-free" aria-pressed={!helper} onClick={() => selectHelper(false)}>{WEEKEND.free}</button>
          <button type="button" class="business-action" data-part="weekend-helper" aria-pressed={helper} onClick={() => selectHelper(true)}>{offer.help}</button>
        </div>
        <p data-part="weekend-balance">{helper ? offer.charge : offer.balance}</p>
        <button type="button" class="business-action weekend-confirm" data-part="weekend-confirm" disabled={helper && !offer.affordable}
          onClick={() => actions.bookSouthFair({ type: 'bookSouthMarketFair', day: ready.day, slot, weekend: { mode, helper } })}>
          {helper ? offer.pay : WEEKEND.confirm}</button>
        <p>{WEEKEND.skip}</p>
      </> : <>
        <p>{brief}</p>
        <p>{TEXT.timing}</p>
        <div class="business-actions">
          {(['early', 'late'] as const).map((slot) => <button type="button" class="business-action" data-part={`south-fair-${slot}`} key={slot}
            onClick={() => actions.bookSouthFair({ type: 'bookSouthMarketFair', day: ready.day, slot })}>{ready[slot]}</button>)}
        </div>
      </>}
    </div>
  );
}

export function SouthFairContent({ view, waiting }: { view: SouthFairView; waiting: string | null }) {
  const [practice, show] = useState(false);
  if (practice) return <ClosingPractice onBack={() => show(false)} />;
  const { ready } = view;
  return (
    <>
      {view.scheduled === null ? null : <p data-part="south-fair-status">{view.scheduled}</p>}
      {view.paid && <p>{view.paid}</p>}
      {view.assisted && <p>{view.assisted}</p>}
      {view.active === null ? null : <p>{view.active}</p>}
      {view.result === null ? null : <p data-part="south-fair-result">{view.result}</p>}
      {view.again === null ? null : <p>{view.again}</p>}
      {ready === null && view.scheduled === null && waiting !== null ? <p>{waiting}</p> : null}
      {ready && <Booking key={ready.day} ready={ready} brief={view.brief} />}
      <button class="link" data-part="closing-open" type="button" onClick={() => show(true)}>{TEXT.practice.title}</button>
    </>
  );
}
