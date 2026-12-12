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
  const [tab, selectTab] = useState<'weekend' | 'festival' | 'ordinary'>('weekend');
  const night = tab === 'festival' ? ready.festival : null;
  const [mode, selectMode] = useState<'concentrated' | 'split'>('concentrated');
  const [slot, selectSlot] = useState<SouthFairCommand['slot']>('early');
  const [helper, selectHelper] = useState(false);
  const paid = tab === 'weekend' && helper;
  const plan = night ? 'festival' : mode;
  const part = night ? 'festival' : 'weekend';
  return (
    <div class="weekend-market">
      <p>{night?.label ?? ready.label}</p>
      {offer && <div class="business-actions">
        <button type="button" class="business-action" data-part="weekend-open" aria-pressed={tab === 'weekend'} onClick={() => selectTab('weekend')}>{WEEKEND.title}</button>
        {ready.festival && <button type="button" class="business-action" data-part="festival-open" aria-pressed={tab === 'festival'}
          onClick={() => { selectHelper(false); selectTab('festival'); }}>{TEXT.festival.title}</button>}
        <button type="button" class="business-action" data-part="weekend-regular" aria-pressed={tab === 'ordinary'} onClick={() => { selectHelper(false); selectTab('ordinary'); }}>{WEEKEND.ordinary}</button>
      </div>}
      {offer && tab !== 'ordinary' ? <>
        {night ? <>
          <p>{night.route}</p>
          <p>{night.target}</p>
        </> : <>
          <p>{offer.brief}</p>
          <div class="business-actions">
            {(['concentrated', 'split'] as const).map(value => <button type="button" class="business-action" key={value}
              data-part={`weekend-${value}`} aria-pressed={mode === value} onClick={() => selectMode(value)}>
              {value === 'split' ? offer.split : offer.single}</button>)}
          </div>
          <p data-part="weekend-timing">{offer.timing}</p>
        </>}
        <div class="business-actions">
          {(['early', 'late'] as const).map(value => <button type="button" class="business-action" key={value}
            data-part={`${part}-${value}`} aria-pressed={slot === value} onClick={() => selectSlot(value)}>{weekendTime(value, plan)}</button>)}
        </div>
        {night ? <p data-part="festival-relay">{night.relay}</p> : <>
          <div class="business-actions">
            <button type="button" class="business-action" data-part="weekend-free" aria-pressed={!helper} onClick={() => selectHelper(false)}>{WEEKEND.free}</button>
            <button type="button" class="business-action" data-part="weekend-helper" aria-pressed={helper} onClick={() => selectHelper(true)}>{offer.help}</button>
          </div>
          <p data-part="weekend-balance">{paid ? offer.charge : offer.balance}</p>
        </>}
        <button type="button" class="business-action weekend-confirm" data-part={`${part}-confirm`} disabled={paid && !offer.affordable}
          onClick={() => actions.bookSouthFair({ type: 'bookSouthMarketFair', day: ready.day, slot, weekend: { mode: plan, helper: paid } })}>
          {night ? TEXT.festival.confirm : paid ? offer.pay : WEEKEND.confirm}</button>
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
      {view.next && <p data-part="festival-next">{view.next}</p>}
      {view.pickups && <p data-part="festival-pickups">{view.pickups}</p>}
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
