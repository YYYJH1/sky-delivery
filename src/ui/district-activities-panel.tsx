import { useState } from 'preact/hooks';
import { STR, fmt } from '../content/strings.zh.ts';
import type { DistrictActivitiesView, DistrictActivityCard, EastTrain } from './district-activities.ts';
import { PanelClose, Sheet } from './sheets.tsx';
import { SouthFairContent } from './south-fair-panel.tsx';
import type { SouthFairView } from './south-fair.ts';
import { actions, activityDistrict } from './state.ts';

const TEXT = STR.districtActivities;
type Ready = NonNullable<DistrictActivityCard['ready']>;

function GraduationBooking({ ready, district }: { ready: Ready; district: DistrictActivityCard['district'] }) {
  const [choice, setChoice] = useState('');
  const graduation = ready.graduation;
  if (!graduation) return null;
  const selected = graduation.options.find(option => option.mode === choice) ?? graduation.options[0]!;
  return (
    <section class="activity-recent" data-part="graduation">
      <h3>{TEXT.graduation.title}</h3>
      <p>{graduation.brief}</p>
      <p>{graduation.hint}</p>
      <p>{graduation.load}</p>
      {graduation.warning && <p>{graduation.warning}</p>}
      <div class="week-settings">
        {graduation.options.length === 1 ? <span>{selected.label}</span> : <label>{TEXT.graduation.order}
          <select data-part="graduation-order" value={selected.mode} onChange={event => setChoice(event.currentTarget.value)}>
            {graduation.options.map(item => <option key={item.mode} value={item.mode}>{item.label}</option>)}
          </select>
        </label>}
        <button type="button" class="business-action" data-part="graduation-book"
          onClick={() => actions.bookDistrictActivity({ type: 'bookDistrictActivity', district, day: ready.day, mode: selected.mode })}>
          {TEXT.graduation.book}
        </button>
      </div>
    </section>
  );
}

function DedicatedCrew({ ready, district, mode }: { ready: Ready; district: DistrictActivityCard['district']; mode: NonNullable<DistrictActivityCard['crewMode']> }) {
  const advice = ready.trainAdvice;
  const [station, setStation] = useState(advice ? advice.station ?? ready.stations[0]!.station : -1);
  const [train, setTrain] = useState<EastTrain | 'both'>(advice?.train ?? 'both');
  const [count, setCount] = useState<1 | 2>(1);
  const fleet = ready.stations.find((candidate) => candidate.station === station)?.count ?? 0;
  const reserved = fleet >= 2 ? count : 1;
  return (
    <form class="week-settings" onSubmit={(event) => {
      event.preventDefault();
      if (fleet === 0) return;
      actions.bookDistrictActivity({ type: 'bookDistrictActivity', district, day: ready.day, mode, donor: { station, count: reserved, ...(train !== 'both' ? { train } : {}) } });
    }}>
      <label>{TEXT.modes[mode]}
        <select data-part="district-activity-station" value={String(station)} onChange={(event) => setStation(Number(event.currentTarget.value))}>
          <option value="-1" disabled>{TEXT.chooseStation}</option>
          {ready.stations.map((candidate) => <option value={String(candidate.station)} key={candidate.station}>{candidate.label}</option>)}
        </select>
      </label>
      {advice && <label>{STR.eastStation.shift}
        <select data-part="east-station-shift" value={train} onChange={(event) => setTrain(event.currentTarget.value as typeof train)}>
          {(['both', 'first', 'second'] as const).map(id => <option value={id} key={id}>{STR.eastStation.windows[id]}</option>)}
        </select>
      </label>}
      <label>{advice ? STR.eastStation.fleet : STR.operatingWeek.supportCount}
        <select data-part="district-activity-count" value={String(reserved)} onChange={(event) => setCount(event.currentTarget.value === '2' ? 2 : 1)}>
          <option value="1">{fmt(TEXT.count, { count: 1 })}</option>
          <option value="2" disabled={fleet < 2}>{fmt(TEXT.count, { count: 2 })}</option>
        </select>
      </label>
      {advice && fleet > 0 && <small role="status" class="train-left" data-part="east-station-left">
        {reserved === fleet ? <strong>{STR.eastStation.noneLeft}</strong> : fmt(STR.eastStation.left, { count: fleet - reserved })}
      </small>}
      <button class="business-action" type="submit" data-part="district-activity-book" disabled={fleet === 0}>{mode === 'trainStaged' ? STR.eastStation.reserve : TEXT.reserve}</button>
    </form>
  );
}

function RecentActivities({ recent }: { recent: DistrictActivityCard['recent'] }) {
  return (
    <section class="activity-recent" data-part="district-activity-recent" aria-labelledby="district-activity-recent-heading">
      <h3 id="district-activity-recent-heading">{recent.title}</h3>
      {recent.rows.length === 0 ? <p data-part="district-activity-recent-empty">{recent.empty}</p> : (
        <ul>
          {recent.rows.map((row) => (
            <li key={row.day} data-part="district-activity-recent-row">
              <span data-part="district-activity-recent-first">{row.first}</span>
              <span data-part="district-activity-recent-second">{row.second}</span>
              {row.batches === null ? null : <span data-part="district-activity-recent-batches">{row.batches}</span>}
              {row.ordinary && <span data-part="east-station-ordinary">{row.ordinary}</span>}
              {row.south && <span data-part="district-activity-recent-south">{row.south}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ActivityContent({ card, waiting }: { card: DistrictActivityCard; waiting: string | null }) {
  const { ready } = card;
  return (
    <>
      {card.feedback === null ? null : <p data-part="east-station-feedback">{card.feedback}</p>}
      {card.plan === null ? null : <p data-part="district-activity-status">{card.plan}</p>}
      {card.nextTrain === null ? null : <p data-part="east-station-next-train">{card.nextTrain}</p>}
      {card.nextDorm && <p data-part="graduation-next">{card.nextDorm}</p>}
      {card.crewPlan === null ? null : <p>{card.crewPlan}</p>}
      {card.progress === null ? null : <p>{card.progress}</p>}
      {card.result === null ? null : <p data-part="district-activity-result">{card.result}</p>}
      {card.crewResult === null ? null : <p data-part="district-activity-crew-result">{card.crewResult}</p>}
      {ready === null ? card.plan === null ? <p>{waiting ?? TEXT.closed}</p> : null : <>
        <p>{fmt(TEXT.date, { day: ready.day + 1 })}</p>
        <p>{card.goal}</p>
        {ready.graduation && <>
          <GraduationBooking ready={ready} district={card.district} key={ready.day} />
          <div class="activity-recent"><h3>{TEXT.campusRelay.title}</h3></div>
        </>}
        <p>{card.help}</p>
        {card.timetable === null ? null : <p data-part="east-station-timetable">{card.timetable}</p>}
        {ready.trainAdvice && <p data-part="east-station-advice"><strong>{ready.trainAdvice.text}</strong></p>}
        <div class="activity-options">
          {ready.options.filter(({ mode }) => mode !== card.crewMode).map(({ mode, label, detail }) => (
            <div class="activity-option" key={mode}>
              <button type="button" class="business-action" data-part={`district-activity-option-${mode}`}
                onClick={() => actions.bookDistrictActivity({ type: 'bookDistrictActivity', district: card.district, day: ready.day, mode })}>{label}</button>
              {detail === null ? null : <small>{detail}</small>}
            </div>
          ))}
        </div>
        {card.crewMode !== null && ready.stations.length > 0 ? (
          <DedicatedCrew key={`${card.district}-${ready.day}`} ready={ready} district={card.district} mode={card.crewMode} />
        ) : card.crewMode === 'trainStaged' ? <p>{STR.eastStation.trainCrewNeeded}</p> : null}
      </>}
      <RecentActivities recent={card.recent} />
    </>
  );
}

export function DistrictActivitiesPanel({ view, south }: { view: DistrictActivitiesView; south: SouthFairView | null }) {
  const district = activityDistrict.value;
  if (district === null) return null;
  const card = view.cards.find((item) => item.district === district);
  const market = district === 3 && south !== null;
  const title = market ? STR.southFair.title : card?.title;
  if (title === undefined) return null;
  return (
    <Sheet kind="strip" seed={56} class="block paper business south-fair" part={market ? 'south-fair' : 'district-activities'} attrs={{ role: 'region', 'aria-label': title }}>
      <div data-part="city-activities">
        <div class="business-head">
          <strong class="business-title">{title}</strong>
          <PanelClose inline part={market ? 'south-fair-close' : 'district-activities-close'} onClose={actions.closeDistrictActivities} />
        </div>
        <nav class="business-tabs activity-tabs" aria-label={TEXT.tabs}>
          {view.tabs.map((item) => <button type="button" class="business-action" key={item.district} data-part={`district-activity-tab-${item.district}`}
            aria-pressed={district === item.district} onClick={() => actions.openDistrictActivities(item.district)}>{item.name}</button>)}
        </nav>
        {market ? <SouthFairContent view={south} waiting={view.waiting} /> : card === undefined ? null : <ActivityContent card={card} waiting={view.waiting} />}
      </div>
    </Sheet>
  );
}
