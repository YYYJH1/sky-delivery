import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { WATER_TOWN_MAP } from '../content/cities_v1.ts';
import type { CityId } from '../content/cities_v1.ts';
import { EAST_STATION_MAP } from '../content/map_v1.ts';
import { STR, fmt } from '../content/strings.zh.ts';
import type { MapDistrictV1, MapPointV1, MapV1 } from '../content/table_types.ts';
import { challengeMapCards, challengeUnlocked, mealShopIds } from './challenge-mode.ts';
import { PanelClose, Sheet } from './sheets.tsx';
import { actions, challengeAvailable, challengeRecords, cityTravel, uiData } from './state.ts';

const COPY = STR.mapPicker;
const MAPS = { original: EAST_STATION_MAP, waterTown: WATER_TOWN_MAP };
const CITY_IDS = ['original', 'waterTown'] as const;
const PREVIEW_ASPECT = 2.2;
const STAGE_MAP_MARGIN = 130;
type MapArea = Pick<MapDistrictV1, 'x0' | 'x1' | 'y0' | 'y1'>;
const mealShops = Array.from(mealShopIds, (id) => EAST_STATION_MAP.shops[id]!);

function previewArea(map: MapV1, focus: readonly number[]): MapArea {
  const included = map.districts.filter((_, index) => focus.includes(index));
  if (included.length === 0) return { x0: 0, y0: 0, x1: map.width, y1: map.height };
  return {
    x0: Math.max(0, Math.min(...included.map(({ x0 }) => x0)) - STAGE_MAP_MARGIN),
    x1: Math.min(map.width, Math.max(...included.map(({ x1 }) => x1)) + STAGE_MAP_MARGIN),
    y0: Math.max(0, Math.min(...included.map(({ y0 }) => y0)) - STAGE_MAP_MARGIN),
    y1: Math.min(map.height, Math.max(...included.map(({ y1 }) => y1)) + STAGE_MAP_MARGIN),
  };
}

function MapPreview({ city, focus = [], stationRoofs = [], deliveryHotspots = [], airspace, shops = [], part }: {
  city: CityId;
  focus?: readonly number[];
  stationRoofs?: readonly number[];
  deliveryHotspots?: readonly number[];
  airspace?: MapArea;
  shops?: readonly MapPointV1[];
  part?: string;
}) {
  const map = MAPS[city];
  const frame = previewArea(map, focus);
  const width = frame.x1 - frame.x0;
  const height = frame.y1 - frame.y0;
  const percent = (value: number, limit: number) => `${value * 100 / limit}%`;
  const position = (x: number, y: number) => ({ left: percent(x - frame.x0, width), top: percent(y - frame.y0, height) });
  const rectangle = ({ x0, x1, y0, y1 }: MapArea) => ({ ...position(x0, y0), width: percent(x1 - x0, width), height: percent(y1 - y0, height) });
  return (
    <div class={`map-album-preview${city === 'waterTown' ? ' compact-river' : ''}${focus.length === 0 ? '' : ' map-stage-preview'}`}
      aria-hidden="true" data-part={part}>
      {map.districts.map((district, index) => (
        <span key={district.id} class={`map-preview-block ${district.id}${focus.includes(index) ? ' preview-focus' : ''}`} style={rectangle(district)} />
      ))}
      {map.river.slice(0, -1).map(({ x, y }, index) => {
        const next = map.river[index + 1]!;
        const dx = (next.x - x) / width;
        const dy = (next.y - y) / height / PREVIEW_ASPECT;
        return <span key={index} class="map-preview-river" style={{
          ...position(x, y),
          width: `calc(${Math.hypot(dx, dy) * 100}% + 2px)`, transform: `translateY(-50%) rotate(${Math.atan2(dy, dx)}rad)`,
        }} />;
      })}
      {map.roofs.map(({ x, y, opening }, index) => {
        const isStation = focus.length > 0 && (opening || stationRoofs.includes(index));
        return <span key={index} class={isStation ? 'map-preview-roof map-preview-station' : 'map-preview-roof'}
          data-roof={isStation ? index : undefined} style={position(x, y)} />;
      })}
      {deliveryHotspots.map((building) => {
        const { x, y } = map.buildings[building]!;
        return <span key={building} class="map-preview-delivery" data-building={building} style={position(x, y)} />;
      })}
      {shops.map(({ x, y }) => <span key={`${x}-${y}`} class="map-preview-meal-shop" style={position(x, y)} />)}
      {airspace === undefined ? null : <span class="map-preview-airspace" style={rectangle(airspace)} />}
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
        const clock = active ? data?.clock : progress?.[city]?.clock;
        const name = progress?.[city]?.name;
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
              {day !== undefined ? <p class="map-album-day" data-part={`map-city-day-${city}`}>{name ? `${name} · ` : ''}{fmt(COPY.day, { day })} {clock}</p> : null}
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
      <p class="map-album-legend map-album-tab-note" data-part="map-challenge-legend">
        <span><i class="map-legend-station" aria-hidden="true" />{COPY.stationLegend}</span>
        <span><i class="map-legend-delivery" aria-hidden="true" />{COPY.deliveryLegend}</span>
        <span><i class="map-legend-meal-shop" aria-hidden="true" />{COPY.mealShopLegend}</span>
      </p>
      <div class="map-album-grid">
        {challengeMapCards.map(({ id, city, airspace, focusDistricts, stationRoofs, deliveryHotspots }, index) => {
          const text = STR.challenge.stages[id];
          const unlocked = available && challengeUnlocked(records, id);
          const record = records[id];
          const part = index === 0 ? 'menu-challenge' : `menu-challenge-${id}`;
          return (
            <article key={id} class="map-album-card" data-part={`map-stage-${id}`}>
              <MapPreview city={city} focus={focusDistricts} stationRoofs={stationRoofs} deliveryHotspots={deliveryHotspots}
                part={`map-stage-preview-${id}`}
                airspace={airspace} shops={id === 'meal-rush' ? mealShops : undefined} />
              <div class="map-album-card-body">
                <div class="map-album-card-heading">
                  <strong>{text.title}</strong>
                </div>
                <p class="map-challenge-area">{text.area}</p>
                <p class="map-album-brief">{text.brief}</p>
                {record === undefined ? null : <p class="map-album-day" data-part={`${part}-best`}>
                  {record.previousVersion ? fmt(STR.challenge.previousBest, { first: record.rates[0], second: record.rates[1] })
                    : id === 'double-peak' ? fmt(STR.challenge.best, { noon: record.rates[0], evening: record.rates[1] })
                    : fmt(STR.challenge.bestRates, { first: record.rates[0], second: record.rates[1] })}
                </p>}
                <button type="button" class="business-action map-album-action" data-part={part} disabled={!unlocked} onClick={() => actions.openChallenge(id)}>
                  {unlocked ? record === undefined ? COPY.startChallenge : COPY.replayChallenge : available ? STR.challenge.locked : COPY.locked}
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
