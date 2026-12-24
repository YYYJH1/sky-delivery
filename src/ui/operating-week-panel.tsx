import { useState } from 'preact/hooks';
import { districtName, fmt, peakName, stationNumeral, STR } from '../content/strings.ts';
import type { DistrictIndex } from '../content/strings.ts';
import { weekMealTime } from './operating-week.ts';
import type { OperatingWeekView } from './operating-week.ts';
import { PanelClose, Sheet } from './sheets.tsx';
import { actions } from './state.ts';

const TEXT = STR.operatingWeek;
type Week = NonNullable<OperatingWeekView['week']>;
type Shift = NonNullable<Week['support']['editable']>;

function shiftText(shift: Shift): string {
  return fmt(TEXT.shift, { day: shift.day + 1, district: districtName(shift.district as DistrictIndex), peak: peakName(shift.peak) });
}

function SupportPlan({ shift, support }: { shift: Shift; support: Week['support'] }) {
  const { stationOptions, stationPlan, advice } = support;
  const [picked, setStation] = useState<number | null>(null);
  const station = picked ?? stationPlan?.station ?? advice?.station ?? -1;
  const [count, setCount] = useState<1 | 2>(stationPlan?.drones.length === 2 ? 2 : 1);
  const selected = stationOptions.find(({ id }) => id === station);
  const available = selected?.fleet ?? 0;
  const flightCount = count === 2 && available >= 2 ? 2 : 1;
  const load = selected?.loads?.[flightCount - 1];
  return (
    <>
      <strong data-part="week-shift">{shiftText(shift)}</strong>
      {stationPlan === null ? null : <span data-part="week-support-saved">{fmt(TEXT.savedSupport, {
        station: stationNumeral(stationPlan.station + 1), count: stationPlan.drones.length,
      })}</span>}
      {advice && (!selected || (station === advice.station && flightCount === 1)) && <p data-part="week-support-advice">{advice.text}</p>}
      {load && <p data-part="week-support-load" aria-live="polite">
        {fmt(TEXT.supportHistory, { count: flightCount, peak: peakName(shift.peak) })}<br /><strong>{load}</strong>
      </p>}
      {stationOptions.length === 0 ? <p>{TEXT.noStations}</p> : (
        <form class="week-settings" onSubmit={(event) => {
          event.preventDefault();
          if (available > 0) actions.runOperatingWeek({ type: 'setWeekSupport', station, district: shift.district, count: flightCount, peak: shift.peak });
        }}>
          <label>{TEXT.supportStation}
            <select data-part="week-support-station" value={String(station)} onChange={(event) => setStation(Number(event.currentTarget.value))}>
              <option value="-1" disabled>{TEXT.chooseStation}</option>
              {stationOptions.map((item) => <option value={String(item.id)} key={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label>{TEXT.supportCount}
            <select data-part="week-support-count" value={String(flightCount)} onChange={(event) => {
              setStation(station);
              setCount(event.currentTarget.value === '2' ? 2 : 1);
            }}>
              <option value="1">{fmt(TEXT.count, { count: 1 })}</option>
              <option value="2" disabled={available < 2}>{fmt(TEXT.count, { count: 2 })}</option>
            </select>
          </label>
          <button class="business-action" type="submit" data-part="week-support-save" disabled={available === 0}>
            {station === advice?.station && flightCount === 1 ? TEXT.borrowOne : TEXT.saveSupport}
          </button>
        </form>
      )}
      {stationPlan === null ? null : (
        <button class="business-action" type="button" data-part="week-support-clear" onClick={() => actions.runOperatingWeek({
          type: 'setWeekSupport', station: null, district: shift.district, count: 1, peak: shift.peak,
        })}>{TEXT.clearSupport}</button>
      )}
    </>
  );
}

function Crew({ week }: { week: Week }) {
  const { support, meal } = week;
  const { editable, active, stationPlan } = support;
  return (
    <>
      <section class="week-section" aria-labelledby="week-support-heading">
        <h3 id="week-support-heading">{STR.staff.stationAttendantName} · {TEXT.support}</h3>
        {active === null ? null : <p data-part="week-support-active">{fmt(TEXT.activeSupport, {
          station: stationNumeral(active.station + 1), district: districtName(active.district as DistrictIndex), count: active.drones.length,
        })}</p>}
        {editable === null ? <p>{TEXT.noSupportShifts}</p> : (
          <>
            <p>{support.last ?? TEXT.supportDescription}</p>
            <SupportPlan key={`${editable.day}:${stationPlan?.station ?? ''}:${stationPlan?.drones.length ?? ''}`} shift={editable} support={support} />
          </>
        )}
      </section>
      <section class="week-section" aria-labelledby="week-meal-heading">
        <h3 id="week-meal-heading">{STR.staff.mealPackerName} · {TEXT.meals}</h3>
        {!meal.signed ? (
          <><p>{TEXT.needsMeal}</p><button type="button" class="business-action" data-part="week-meal-setup" onClick={actions.openWeekMealBusiness}>{TEXT.setUpMeal}</button></>
        ) : meal.plan === null ? <p>{TEXT.noMealDay}</p> : (
          <>
            <p data-part="week-meal-day"><strong>{fmt(TEXT.mealLine, { day: meal.plan.day + 1, shop: meal.plan.shop })}</strong></p>
            <p data-part="week-meal-hint">{meal.hint}</p>
            <div class="business-tabs week-meal-controls">
              {(['concentrated', 'split'] as const).map((mode) => (
                <button type="button" class="business-action" key={mode} data-part={`week-meal-${mode}`} aria-pressed={meal.plan?.mode === mode}
                  onClick={() => actions.runOperatingWeek({ type: 'setWeekMealPlan', mode })}>{mode === 'split'
                    ? fmt(TEXT.split, weekMealTime)
                    : fmt(TEXT.concentrated, { first: weekMealTime.first })}</button>
              ))}
            </div>
          </>
        )}
      </section>
    </>
  );
}

function WeekActivities({ activities }: { activities: Week['activities'] }) {
  const { offer, suggestion } = activities;
  return (
    <section class="week-section" data-part="week-activities" aria-labelledby="week-activities-heading">
      <h3 id="week-activities-heading">{activities.title}</h3>
      {suggestion && <p data-part="week-activity-suggestion"><strong>{suggestion.when}</strong><br />{suggestion.detail}</p>}
      {activities.rows.length === 0 ? (!suggestion && <p data-part="week-activities-empty">{activities.empty}</p>) : (
        <ul class="week-activity-list">
          {activities.rows.map((row) => <li key={row.day} data-part={`week-activity-${row.day}`} data-settled={String(row.settled)}>{row.text}</li>)}
        </ul>
      )}
      {(suggestion || offer) && <div class="week-settings">
        {suggestion && suggestion.district !== offer?.district && <button type="button" class="business-action"
          data-part={suggestion.weekend ? 'weekend-invite' : 'week-activity-see'}
          onClick={() => actions.openDistrictActivities(suggestion.district)}>{suggestion.label}</button>}
        {offer && <button type="button" class="business-action" data-part="week-activity-book"
          onClick={() => actions.openDistrictActivities(offer.district)}>{offer.label}</button>}
        {suggestion && <button type="button" class="week-skip" data-part="week-activity-skip"
          onClick={() => actions.runOperatingWeek({ type: 'skipWeekActivity' })}>{TEXT.skipActivity}</button>}
      </div>}
    </section>
  );
}

function score(onTime: number, total: number): string {
  return total === 0 ? TEXT.empty : fmt(TEXT.score, { onTime, total });
}

function WeekRoster({ week }: { week: Week }) {
  const [expanded, expand] = useState<number | null>(null);
  return (
    <table class="week-roster">
      <caption>{TEXT.history}</caption>
      <thead><tr><th scope="col">{TEXT.focusColumn}</th><th scope="col">{TEXT.focusRate}</th><th scope="col">{TEXT.otherRate}</th>
        <th scope="col">{TEXT.supportRate}</th><th scope="col">{TEXT.mealRate}</th></tr></thead>
      {week.roster.map(({ index, focus, result, details }) => focus === null ? null : (
        <tbody key={index}>
          <tr data-part={`week-day-${index}`} data-settled={String(result !== undefined)}>
            <th scope="row">{shiftText(focus)}
              {details.length ? <button class="link week-detail-toggle" type="button" data-part={`week-detail-${index}`}
                aria-expanded={expanded === index} onClick={() => expand(expanded === index ? null : index)}>
                {expanded === index ? TEXT.hide : TEXT.details}
              </button> : null}
            </th>
            {result === undefined ? <td colSpan={4}>{TEXT.upcoming}</td> : (
              <>
                <td>{score(result.onTime, result.total)} <strong>{result.met ? TEXT.met : TEXT.short}</strong></td>
                <td>{score(result.otherOnTime, result.otherTotal)}</td>
                <td>{score(result.supportOnTime, result.supportTotal)}</td>
                <td>{score(result.mealOnTime, result.mealTotal)}</td>
              </>
            )}
          </tr>
          {expanded === index && details.length > 0 ? (
            <tr data-part={`week-breakdown-${index}`}><td colSpan={5}>
              {details.map(line => <div key={line}>{line}</div>)}
            </td></tr>
          ) : null}
        </tbody>
      ))}
    </table>
  );
}

function WeekStart({ view }: { view: OperatingWeekView }) {
  const [picked, setPicked] = useState('');
  const [autoSplit, setAutoSplit] = useState(view.autoSplit);
  const choice = view.choices.find(item => item.id === picked);
  const text = TEXT.commission;
  return <>
    <div class="week-settings">
      {view.choices.length > 0 && (
        <label>{view.week ? text.next : text.title}
          <select data-part="week-commission-select" value={choice?.id ?? ''} onChange={event => setPicked(event.currentTarget.value)}>
            <option value="">{text.skip}</option>
            {view.choices.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
      )}
      <button type="button" class="business-action" data-part="operating-week-start"
        onClick={() => actions.runOperatingWeek({
          type: 'startOperatingWeek', ...(choice && { commission: choice.id }), ...(choice?.id === 'meals' && { autoSplit }),
        })}>
        {view.startToday ? (view.week === null ? TEXT.startFirst : TEXT.start) : TEXT.queue}
      </button>
    </div>
    {view.choices.length > 0 && <p data-part="week-commission-help">{choice?.rule ?? text.optional}</p>}
    {choice?.id === 'meals' && <>
      <label class="week-repeat">
        <input type="checkbox" data-part="week-auto-split" checked={autoSplit} onChange={event => setAutoSplit(event.currentTarget.checked)} />
        {text.rememberSplit}
      </label>
      <p data-part="week-meal-advice">{view.lastMeals}{STR.common.sentenceGap}{!autoSplit && text.manualSplit}</p>
    </>}
  </>;
}

export function OperatingWeekPanel({ view }: { view: OperatingWeekView }) {
  const { week } = view;
  return (
    <Sheet kind="strip" seed={54} class="block paper business operating-week" part="operating-week" attrs={{ role: 'region', 'aria-label': TEXT.title }}>
      <div class="business-head">
        <strong class="business-title">{TEXT.title}</strong>
        <PanelClose inline part="operating-week-close" onClose={actions.clickOperatingWeek} />
      </div>
      <div class="week-scroll">
        {week === null ? <p>{TEXT.intro}</p> : (
          <p class="week-progress"><strong>{fmt(TEXT.range, { week: week.number, first: week.start + 1, last: week.start + view.days })}</strong>
            <span>{week.waiting ? TEXT.waiting : fmt(TEXT.progress, { done: week.done, days: view.days, met: week.met })}</span>
            <span data-part="week-milestone">{week.review.milestone}</span></p>
        )}
        <p>{view.goals} {view.samples}</p>
        {week?.complete ? <p class="week-result" data-part="week-result">{week.left === 0
          ? fmt(TEXT.passed, { met: week.met })
          : fmt(TEXT.missed, { met: week.met, left: week.left })}</p> : null}
        {week?.commission && <p data-part="week-commission"><strong>{week.commission.status}</strong>{STR.common.sentenceGap}{week.commission.rule}</p>}
        {week?.review.record && <p data-part="week-stamps">{week.review.record}</p>}
        {week === null || week.complete ? <WeekStart key={week?.number ?? 0} view={view} /> : null}
        {week === null ? null : <>
          {((week.activities.weekend && !week.activities.suggestion?.weekend) || week.activities.planned) && <button type="button" class="business-action week-activity-book"
            data-part={week.activities.weekend ? 'weekend-invite' : 'weekend-planned'}
            onClick={() => actions.openDistrictActivities(week.activities.marketDistrict)}>{week.activities.planned ?? (week.activities.festival ? STR.southFair.festival.entry : STR.southFair.weekend.entry)}</button>}
          {week.activities.suggestion && <WeekActivities activities={week.activities} />}
          {week.complete ? null : <Crew week={week} />}
          {week.done > 0 && <section class="week-section" data-part="week-review">
            <h3>{TEXT.review}</h3>
            {week.review.duty && <p data-part="week-duty">{week.review.duty}</p>}
            <p data-part="week-current">{week.review.current ?? TEXT.noHistory}</p>
            <p data-part="week-prior">{week.review.prior ?? TEXT.noPrior}</p>
          </section>}
          {!week.activities.suggestion && <WeekActivities activities={week.activities} />}
          <WeekRoster key={week.number} week={week} />
        </>}
      </div>
    </Sheet>
  );
}
