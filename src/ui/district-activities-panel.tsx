import { useState } from 'preact/hooks';
import { STR, fmt } from '../content/strings.zh.ts';
import type { DistrictActivitiesView, DistrictActivityCard } from './district-activities.ts';
import { PanelClose, Sheet } from './sheets.tsx';
import { SouthFairContent } from './south-fair-panel.tsx';
import type { SouthFairView } from './south-fair.ts';
import { actions, activityDistrict } from './state.ts';

const TEXT = STR.districtActivities;
type Ready = NonNullable<DistrictActivityCard['ready']>;

function DedicatedCrew({ ready }: { ready: Ready }) {
  const [station, setStation] = useState(-1);
  const [count, setCount] = useState<1 | 2>(1);
  const fleet = ready.stations.find((candidate) => candidate.station === station)?.count ?? 0;
  const reserved = fleet >= 2 ? count : 1;
  return (
    <form class="week-settings" onSubmit={(event) => {
      event.preventDefault();
      if (fleet === 0) return;
      actions.bookDistrictActivity({ type: 'bookDistrictActivity', district: 2, day: ready.day, mode: 'dedicated', donor: { station, count: reserved } });
    }}>
      <label>{TEXT.modes.dedicated}
        <select data-part="district-activity-station" value={String(station)} onChange={(event) => setStation(Number(event.currentTarget.value))}>
          <option value="-1" disabled>{TEXT.chooseStation}</option>
          {ready.stations.map((candidate) => <option value={String(candidate.station)} key={candidate.station}>{candidate.label}</option>)}
        </select>
      </label>
      <label>{STR.operatingWeek.supportCount}
        <select data-part="district-activity-count" value={String(reserved)} onChange={(event) => setCount(event.currentTarget.value === '2' ? 2 : 1)}>
          <option value="1">{fmt(TEXT.count, { count: 1 })}</option>
          <option value="2" disabled={fleet < 2}>{fmt(TEXT.count, { count: 2 })}</option>
        </select>
      </label>
      <button class="business-action" type="submit" data-part="district-activity-book" disabled={fleet === 0}>{TEXT.reserve}</button>
    </form>
  );
}

function ActivityContent({ card, waiting }: { card: DistrictActivityCard; waiting: string | null }) {
  const { ready } = card;
  return (
    <>
      {card.plan === null ? null : <p data-part="district-activity-status">{card.plan}</p>}
      {card.crewPlan === null ? null : <p>{card.crewPlan}</p>}
      {card.progress === null ? null : <p>{card.progress}</p>}
      {card.result === null ? null : <p data-part="district-activity-result">{card.result}</p>}
      {card.crewResult === null ? null : <p data-part="district-activity-crew-result">{card.crewResult}</p>}
      {ready === null ? card.plan === null ? <p>{waiting ?? TEXT.closed}</p> : null : <>
        <p>{fmt(TEXT.date, { day: ready.day + 1 })}</p>
        <p>{card.help}</p>
        <p>{card.goal}</p>
        <div class="activity-options">
          {ready.options.filter(({ mode }) => mode !== 'dedicated').map(({ mode, label, detail }) => (
            <div class="activity-option" key={mode}>
              <button type="button" class="business-action" data-part={`district-activity-option-${mode}`}
                onClick={() => actions.bookDistrictActivity({ type: 'bookDistrictActivity', district: card.district, day: ready.day, mode })}>{label}</button>
              {detail === null ? null : <small>{detail}</small>}
            </div>
          ))}
        </div>
        {card.district === 2 && ready.stations.length > 0 ? <DedicatedCrew key={ready.day} ready={ready} /> : null}
      </>}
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
