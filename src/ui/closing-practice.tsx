import { useMemo, useState } from 'preact/hooks';
import { closingPlan as CLOSING, practiceMap, practiceResult } from './south-fair.ts';
import type { ClosingGroup, ClosingRoof, ClosingSlot } from './south-fair.ts';
import { fmt, STR } from '../content/strings.zh.ts';
import { clockText } from './schedule.ts';

const T = STR.southFair.practice;
const ROOFS = ['north', 'south'] as const;
const FAIR = CLOSING.fair;

function PlanMap({ map, roof }: { map: ReturnType<typeof practiceMap>; roof: ClosingRoof }) {
  return (
    <svg role="img" aria-label={T.map} viewBox="95 1140 745 870" stroke="currentColor" stroke-width={7}>
      {map.homes.map(home => (
        <g key={home.id}>
          {home.market && <circle cx={home.x} cy={home.y} r={61} fill="none" />}
          <circle cx={home.x} cy={home.y} r={44} fill="none" />
          <text x={home.x} y={home.y + 24} text-anchor="middle" font-size={70} fill="currentColor" stroke="none">{home.label}</text>
        </g>
      ))}
      {map.stalls.map((s, i) => (
        <path key={i} d={`M${s.x} ${s.y - 39} l38 69 h-76 Z`} fill="currentColor" />
      ))}
      {ROOFS.map(r => {
        const site = CLOSING.roofs[r];
        return <g key={r}>
          <rect x={site.x - 48} y={site.y - 48} width={96} height={96} fill={roof === r ? 'var(--ink)' : 'var(--paper)'} />
          <text x={site.x} y={site.y + 23} text-anchor="middle" font-size={65} stroke="none"
            fill={roof === r ? 'var(--paper)' : 'var(--ink)'}>{r === 'north' ? T.northMark : T.southMark}</text>
        </g>;
      })}
    </svg>
  );
}

export function ClosingPractice({ onBack }: { onBack(): void }) {
  const [group, chooseGroup] = useState<ClosingGroup>('near');
  const [roof, chooseRoof] = useState<ClosingRoof>('north');
  const [slot, chooseSlot] = useState<ClosingSlot>('early');
  const [results, setResults] = useState<ReturnType<typeof practiceResult>[]>([]);
  const map = useMemo(() => practiceMap(group), [group]);
  const { start, gap } = CLOSING.ordinary[group];
  function run() {
    const next = practiceResult(group, roof, slot);
    setResults([next, ...results.filter(r => r.group === group && (r.roof !== roof || r.slot !== slot)).slice(0, 1)]);
  }
  return <div data-part="closing-practice">
    <div class="business-head">
      <strong>{T.title}</strong>
      <button type="button" class="link" data-part="closing-back" onClick={onBack}>{T.back}</button>
    </div>
    <div class="closing-practice">
      <p>{fmt(T.intro, { count: CLOSING.fleet })}</p>
      <div class="closing-choices">
        <PlanMap map={map} roof={roof} />
        <div>
          <div class="business-actions">{(['near', 'far', 'east'] as const).map(g =>
            <button key={g} type="button" class="business-action" aria-pressed={group === g} data-part={'closing-' + g}
              onClick={() => { if (group !== g) { chooseGroup(g); setResults([]); } }}>{T[g]}</button>)}</div>
          <p>{fmt(T.period, { start: clockText(start), end: clockText(start + gap * (CLOSING.ordinaryTotal - 1)), tea: clockText(CLOSING.tea) })}</p>
          <div class="business-actions">{T.roof}{ROOFS.map(r =>
            <button key={r} type="button" class="business-action" aria-pressed={roof === r}
              data-part={'closing-' + r} onClick={() => chooseRoof(r)}>{T[r]}</button>)}</div>
          <div class="business-actions">{T.time}{(['early', 'late'] as const).map(t =>
            <button key={t} type="button" class="business-action" aria-pressed={slot === t}
              data-part={'closing-' + t} onClick={() => chooseSlot(t)}>{clockText(FAIR.ticks[t])}</button>)}</div>
        </div>
      </div>
      <p>{T.key}</p>
      <p>{fmt(T.aim, { market: FAIR.required, all: FAIR.count, ordinary: CLOSING.ordinaryTarget, total: CLOSING.ordinaryTotal })}</p>
      <button class="business-action" type="button" data-part="closing-run" onClick={run}>{T.run}</button>
      <div aria-live="polite">
        {results.map((r, i) => {
          const home = map.homes.find(h => h.id === r.cluster?.building);
          return <div key={i} class="closing-result" data-part={i ? 'closing-previous' : 'closing-current'}>
            <strong>{fmt(T.results, { which: i ? T.previous : T.current, roof: T[r.roof], time: clockText(FAIR.ticks[r.slot]),
              met: r.met ? STR.metrics.summary.met : STR.metrics.summary.missed })}</strong>
            <div>{fmt(T.counts, { market: r.market, total: FAIR.count, ordinary: r.ordinary, all: CLOSING.ordinaryTotal, tea: r.tea, teaTotal: CLOSING.teaTotal })}</div>
            {!i && home && r.cluster ? <div>{fmt(T.missed, { building: home.label, start: clockText(r.cluster.start),
              end: clockText(r.cluster.start + CLOSING.clusterSteps), count: r.cluster.count })}</div> : null}
          </div>;
        })}
        {results.length === 1 ? <p>{T.hint}</p> : null}
      </div>
    </div>
  </div>;
}
