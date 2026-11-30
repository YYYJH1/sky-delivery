import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { WATER_TOWN_MAP } from '../content/cities_v1.ts';
import type { CityId } from '../content/cities_v1.ts';
import { EAST_STATION_MAP } from '../content/map_v1.ts';
import { STR, fmt } from '../content/strings.zh.ts';
import { challengeIds, challengeUnlocked } from './challenge-mode.ts';
import { PanelClose, Sheet } from './sheets.tsx';
import { actions, challengeAvailable, challengeRecords, cityTravel, uiData } from './state.ts';

const COPY = STR.mapPicker;
const MAPS = { original: EAST_STATION_MAP, waterTown: WATER_TOWN_MAP };
const CITY_IDS = ['original', 'waterTown'] as const;
const PREVIEW_ASPECT = 2.2;

function MapPreview({ city }: { city: CityId }) {
  const map = MAPS[city];
  const percent = (value: number, limit: number) => `${value * 100 / limit}%`;
  return (
    <div class={city === 'waterTown' ? 'map-album-preview compact-river' : 'map-album-preview'} aria-hidden="true">
      {map.districts.map(({ id, x0, y0, x1, y1 }) => (
        <span key={id} class={`map-preview-block ${id}`} style={{
          left: percent(x0, map.width), top: percent(y0, map.height),
          width: percent(x1 - x0, map.width), height: percent(y1 - y0, map.height),
        }} />
      ))}
      {map.river.slice(0, -1).map(({ x, y }, index) => {
        const next = map.river[index + 1]!;
        const dx = (next.x - x) / map.width;
        const dy = (next.y - y) / map.height / PREVIEW_ASPECT;
        return <span key={index} class="map-preview-river" style={{
          left: percent(x, map.width), top: percent(y, map.height),
          width: `calc(${Math.hypot(dx, dy) * 100}% + 2px)`, transform: `translateY(-50%) rotate(${Math.atan2(dy, dx)}rad)`,
        }} />;
      })}
      {map.roofs.map(({ x, y }, index) => <span key={index} class="map-preview-roof" style={{ left: percent(x, map.width), top: percent(y, map.height) }} />)}
    </div>
  );
}

function CityCards() {
  const { current, waterTownReached, progress } = cityTravel.value;
  const data = uiData.value;
  return (
    <div class="map-album-grid" data-part="map-cities">
      {CITY_IDS.map((city) => {
        const active = city === current;
        const unlocked = city === 'original' || active || waterTownReached || data?.ending != null;
        const day = active ? data?.day : progress?.[city]?.day;
        const reading = !active && unlocked && progress === undefined;
        const status = active ? COPY.active : !unlocked ? COPY.locked : reading ? COPY.reading : day === undefined ? COPY.newCity : COPY.saved;
        return (
          <article key={city} class="map-album-card" data-part={`map-city-${city}`} aria-current={active ? 'true' : undefined}>
            <MapPreview city={city} />
            <div class="map-album-card-body">
              <div class="map-album-card-heading">
                <strong>{STR.city[city]}</strong>
                <span data-part={`map-city-status-${city}`}>{status}</span>
              </div>
              <p class="map-album-brief">{COPY.cities[city]}</p>
              {day !== undefined ? <p class="map-album-day" data-part={`map-city-day-${city}`}>{fmt(COPY.day, { day })}</p> : null}
              {active ? null : !unlocked ? (
                <div class="map-album-unlock" data-part={`map-city-locked-${city}`}>{COPY.unlock}</div>
              ) : reading ? null : (
                <button type="button" class="business-action map-album-action" data-part="menu-switch-city" onClick={() => actions.switchCity(city)}>
                  {day === undefined ? COPY.start : COPY.resume}
                </button>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function ChallengeCards() {
  const records = challengeRecords.value;
  const available = challengeAvailable.value;
  return (
    <div data-part="map-challenges">
      {available ? null : <p class="map-album-unlock map-album-tab-note">{COPY.unlock}</p>}
      <div class="map-album-grid">
        {challengeIds.map((id, index) => {
          const unlocked = available && challengeUnlocked(records, id);
          const record = records[id];
          const part = index === 0 ? 'menu-challenge' : `menu-challenge-${id}`;
          return (
            <article key={id} class="map-album-card">
              <div class="map-album-card-body">
                <div class="map-album-card-heading">
                  <strong>{STR.challenge.stages[id].title}</strong>
                  <span>{STR.city[id === 'water-market' ? 'waterTown' : 'original']}</span>
                </div>
                <p class="map-album-brief">{COPY.scenarios[id]}</p>
                {record === undefined ? null : <p class="map-album-day" data-part={`${part}-best`}>
                  {id === 'double-peak' ? fmt(STR.challenge.best, { noon: record.rates[0], evening: record.rates[1] })
                    : fmt(STR.challenge.bestRates, { first: record.rates[0], second: record.rates[1] })}
                </p>}
                {available && !unlocked ? <p class="map-album-unlock">{STR.challenge.locked}</p> : null}
                <button type="button" class="business-action map-album-action" data-part={part} disabled={!unlocked} onClick={() => actions.openChallenge(id)}>
                  {unlocked ? record === undefined ? COPY.startChallenge : COPY.replayChallenge : COPY.locked}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

export function MapPicker() {
  const [tab, setTab] = useState<'cities' | 'challenges'>('cities');
  const firstTab = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => firstTab.current?.focus(), []);
  return (
    <div class="menu-corner map-picker-corner">
      <Sheet kind="strip" seed={76} class="block paper menu map-picker" part="map-picker" attrs={{ role: 'region', 'aria-label': COPY.title }}>
        <div class="panel-heading menu-heading">
          <strong>{COPY.title}</strong>
          <PanelClose part="map-picker-close" onClose={actions.closeMapPicker} inline />
        </div>
        <div class="map-album-content">
          <div class="business-tabs map-album-tabs" role="group" aria-label={COPY.title}>
            <button type="button" class="business-action" data-part="map-tab-cities" ref={firstTab} aria-pressed={tab === 'cities'} onClick={() => setTab('cities')}>{COPY.citiesTab}</button>
            <button type="button" class="business-action" data-part="map-tab-challenges" aria-pressed={tab === 'challenges'} onClick={() => setTab('challenges')}>{STR.challenge.menu}</button>
          </div>
          {tab === 'cities' ? <CityCards /> : <ChallengeCards />}
        </div>
      </Sheet>
    </div>
  );
}
