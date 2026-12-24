import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { CITY_IDS, WATER_TOWN_MAP } from '../content/cities_v1.ts';
import type { CityId } from '../content/cities_v1.ts';
import { DEMO } from '../content/edition.ts';
import { EAST_STATION_MAP } from '../content/map_v1.ts';
import { MOUNTAIN_MAP } from '../content/mountain_v1.ts';
import { HARBOR_MAP } from '../content/harbor_v1.ts';
import { STR, fmt } from '../content/strings.ts';
import type { MapDistrictV1, MapPointV1, MapV1 } from '../content/table_types.ts';
import { CoastCard } from './coast-practice.tsx';
import { LUNCH_STOPS } from './lunch-practice.ts';
import { mealShopIds, orderSetScoreText, resolveChallengeCode, stageEntries } from './challenge-mode.ts';
import type { StageEntry } from './challenge-mode.ts';
import type { ChallengeMapGround } from './challenge-plaza-ground.ts';
import { isHarborOpen, isMountainOpen } from './cities.ts';
import { bestScoreText } from './shift-records.ts';
import { PanelClose, Sheet } from './sheets.tsx';
import { actions, challengeAvailable, challengeRecords, cityTravel, firstShiftOpen, lunchOpen, orderSetRecords, uiData } from './state.ts';

const COPY = STR.mapPicker;
const MAPS = { original: EAST_STATION_MAP, waterTown: WATER_TOWN_MAP, mountain: MOUNTAIN_MAP, harbor: HARBOR_MAP };

const PREVIEW_ASPECT = 2.2;
const STAGE_MAP_MARGIN = 130;
type MapArea = Pick<MapDistrictV1, 'x0' | 'x1' | 'y0' | 'y1'>;
const mealShops = Array.from(mealShopIds, (id) => EAST_STATION_MAP.shops[id]!);
/** 地图册列哪几座城市。试玩版只有原城。 */
const CARD_CITIES: readonly CityId[] = DEMO ? ['original'] : CITY_IDS;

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

function MapPreview({ city, focus = [], stationRoofs = [], deliveryHotspots = [], airspace, shops = [], ground, part }: {
  city: CityId;
  focus?: readonly number[];
  stationRoofs?: readonly number[];
  deliveryHotspots?: readonly number[];
  airspace?: MapArea;
  shops?: readonly MapPointV1[];
  /** 地面配送：车能走的环路和广场内收货点，世界坐标。 */
  ground?: ChallengeMapGround;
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
    <div class={`map-album-preview${city === 'waterTown' ? ' compact-river' : city === 'harbor' ? ' harbor-chart' : ''}${focus.length === 0 ? '' : ' map-stage-preview'}`}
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
      {ground === undefined ? null : ground.roads.map(([x0, y0, x1, y1], index) => {
        const dx = (x1 - x0) / width;
        const dy = (y1 - y0) / height / PREVIEW_ASPECT;
        return <span key={`road-${index}`} class="map-preview-road" data-road={index} style={{
          ...position(x0, y0),
          width: `calc(${Math.hypot(dx, dy) * 100}% + 2px)`, transform: `translateY(-50%) rotate(${Math.atan2(dy, dx)}rad)`,
        }} />;
      })}
      {map.roofs.map(({ x, y }, index) => {
        const isStation = focus.length > 0 && stationRoofs.includes(index);
        return <span key={index} class={isStation ? 'map-preview-roof map-preview-station' : 'map-preview-roof'}
          data-roof={isStation ? index : undefined} style={position(x, y)} />;
      })}
      {deliveryHotspots.map((building) => {
        const { x, y } = map.buildings[building]!;
        return <span key={building} class="map-preview-delivery" data-building={building} style={position(x, y)} />;
      })}
      {ground?.drop === undefined ? null : <span class="map-preview-drop" data-ground-drop style={position(ground.drop.x, ground.drop.y)} />}
      {shops.map(({ x, y }) => <span key={`${x}-${y}`} class="map-preview-meal-shop" style={position(x, y)} />)}
      {airspace === undefined ? null : <span class="map-preview-airspace" style={rectangle(airspace)} />}
    </div>
  );
}

/** 山城现在能不能进：山城的卡、谷地夜市的卡和挑战码用这一个判断，水乡的结局出现在会话中途时三处同时开放。 */
export function mountainOpenNow(): boolean {
  const { current, mountainReached } = cityTravel.value;
  return isMountainOpen(current, mountainReached, uiData.value?.ending != null);
}

export function CityCards() {
  const { current, waterTownReached, mountainReached, harborReached, progress } = cityTravel.value;
  const data = uiData.value;
  const ended = data?.ending != null;
  const mountainIsOpen = mountainOpenNow();
  return (
    <div class="map-album-grid" data-part="map-cities">
      {CARD_CITIES.map((city) => {
        const active = city === current;
        // 原城的结局开放水乡，水乡的结局开放山城，进过山城就说明两座城都开放过
        const unlocked = city === 'original' || active
          || (city === 'waterTown' ? waterTownReached || mountainReached || ended && current === 'original' : city === 'harbor' ? isHarborOpen(current, harborReached, ended) : mountainIsOpen);
        const day = active ? data?.day : progress?.[city]?.day;
        const clock = active ? data?.clock : progress?.[city]?.clock;
        const name = progress?.[city]?.name;
        const newer = !active && progress?.[city]?.newer;
        const reading = !active && unlocked && progress === undefined;
        const status = active ? COPY.active : !unlocked ? COPY.locked : reading ? COPY.reading : newer ? STR.savePanel.newer : day === undefined ? COPY.newCity : COPY.saved;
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
                <div class="map-album-unlock" data-part={`map-city-locked-${city}`}>{city === 'mountain' ? COPY.unlockMountain : city === 'harbor' ? COPY.unlockHarbor : COPY.unlock}</div>
              ) : reading ? null : newer ? (
                <button type="button" class="business-action map-album-action" data-part="map-manage-city" onClick={() => actions.manageCity(city)}>
                  {name} · {STR.savePanel.newGame.manage}
                </button>
              ) : (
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

/** 地图册里的一张题面卡：地图预览，题目，最佳成绩，进入的按钮。没开放时按钮写开放的条件。 */
export function StageCard({ entry: { card, record, unlocked, lockedText, part, orderRecords } }: { entry: StageEntry }) {
  const { id, city, airspace, focusDistricts, stationRoofs, deliveryHotspots, shopIds, ground } = card;
  const text = STR.challenge.stages[id];
  // 团餐交接画两家团餐店，双渡口画两岸渡口取件的两家店
  const shops = id === 'meal-rush' ? mealShops : shopIds?.map((shop) => MAPS[city].shops[shop]!);
  return (
    <article class="map-album-card" data-part={`map-stage-${id}`}>
      <MapPreview city={city} focus={focusDistricts} stationRoofs={stationRoofs} deliveryHotspots={deliveryHotspots}
        part={`map-stage-preview-${id}`}
        airspace={airspace} shops={shops} ground={ground} />
      <div class="map-album-card-body">
        <div class="map-album-card-heading">
          <strong>{text.title}</strong>
        </div>
        <p class="map-challenge-area">{text.area}</p>
        <p class="map-album-brief">{text.brief}</p>
        {record === undefined ? null : <p class="map-album-day" data-part={`${part}-best`}>{bestScoreText(id, record)}</p>}
        {orderRecords.length === 0 ? null : <p class="map-album-day" data-part={`${part}-orders`}>{orderSetScoreText(orderRecords[0]!)}</p>}
        <button type="button" class="business-action map-album-action" data-part={part} disabled={!unlocked} onClick={() => actions.openChallenge(id)}>
          {unlocked ? record === undefined ? COPY.startChallenge : COPY.replayChallenge : lockedText}
        </button>
      </div>
    </article>
  );
}

/**
 * 输入挑战码：打开码里的那一关，订单编号带过去。码输错、来自另一个版本，或者这一关还没开放时，在输入框下面写原因。
 */
function CodeEntry() {
  const code = STR.challenge.code;
  const [text, setText] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const submit = (event: Event) => {
    event.preventDefault();
    const entry = resolveChallengeCode(text, challengeRecords.value, firstShiftOpen.value, challengeAvailable.value, mountainOpenNow());
    if (!entry.ok) {
      setMessage(entry.message);
      return;
    }
    setMessage(null);
    actions.openChallenge(entry.id, entry.orders);
  };
  return (
    <form class="map-code-entry" data-part="map-code-entry" onSubmit={submit} noValidate>
      <label class="map-code-label" for="map-code-input">{code.enter}</label>
      <input id="map-code-input" class="map-code-input" data-part="map-code-input" type="text" value={text} maxLength={16}
        placeholder={code.placeholder} autoComplete="off" autoCapitalize="characters" spellcheck={false}
        onInput={(event) => {
          setText(event.currentTarget.value);
          setMessage(null);
        }} />
      <button type="submit" class="business-action" data-part="map-code-open">{code.open}</button>
      {message === null ? null : <p class="map-code-message" role="alert" data-part="map-code-message">{message}</p>}
    </form>
  );
}

/**
 * 老街首班单独放在六关前面：它的开放只看原城有没有日结过，六关按顺序解锁。双渡口单独放在六关后面，只看「渡口下午场」有没有成绩。
 * 广场地面配送接在双渡口后面，也单独一格，只看「广场接驳」有没有成绩。谷地夜市接在最后，也单独一格，只看山城能不能经营。
 * 试玩版只有图例和老街首班那一格：挑战码输入、开放的说明和后面各格都不渲染。
 */
export function ChallengeCards() {
  const available = challengeAvailable.value;
  const { firstShift, sequence, twinFerries, plazaGround, valleyNight } = stageEntries(
    challengeRecords.value, firstShiftOpen.value, available, orderSetRecords.value, mountainOpenNow(),
  );
  return (
    <div data-part="map-challenges">
      {DEMO ? null : <CodeEntry />}
      <p class="map-album-legend map-album-tab-note" data-part="map-challenge-legend">
        <span><i class="map-legend-station" aria-hidden="true" />{COPY.stationLegend}</span>
        <span><i class="map-legend-delivery" aria-hidden="true" />{COPY.deliveryLegend}</span>
        <span><i class="map-legend-meal-shop" aria-hidden="true" />{COPY.mealShopLegend}</span>
      </p>
      <div class="map-album-grid" data-part="map-first-shift">
        <StageCard entry={firstShift} />
        {lunchOpen.value ? (
          <article class="map-album-card" data-part="map-lunch">
            <MapPreview city="original" focus={[1]} stationRoofs={[8, 11]} deliveryHotspots={LUNCH_STOPS.flatMap(b => b.buildings)}
              shops={LUNCH_STOPS.map(b => EAST_STATION_MAP.shops[b.shop]!)} />
            <div class="map-album-card-body">
              <strong>{STR.challenge.lunch.title}</strong>
              <p class="map-album-brief">{STR.challenge.lunch.brief}</p>
              {/* 试玩版没有团餐业务，这一行没有内容。空段落会在卡里多占一份间距 */}
              {DEMO && !uiData.value?.mealProgress ? null : <p class="map-album-brief" data-part="lunch-progress">{uiData.value?.mealProgress}</p>}
              <button type="button" class="business-action map-album-action" data-part="lunch-open" onClick={actions.openLunch}>{STR.challenge.lunch.title}</button>
            </div>
          </article>
        ) : null}
      </div>
      {DEMO ? null : (
        <>
          {available ? null : <p class="map-album-unlock map-album-tab-note map-album-sequence-note">{COPY.unlock}</p>}
          <div class="map-album-grid">
            {sequence.map((entry) => <StageCard key={entry.card.id} entry={entry} />)}
          </div>
          <div class="map-album-grid" data-part="map-twin-ferries">
            <StageCard entry={twinFerries} />
            <CoastCard />
          </div>
          <div class="map-album-grid" data-part="map-plaza-ground">
            <StageCard entry={plazaGround} />
          </div>
          <div class="map-album-grid" data-part="map-valley-night">
            <StageCard entry={valleyNight} />
          </div>
        </>
      )}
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
