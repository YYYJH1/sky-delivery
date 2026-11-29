import { SHOPS, STR, districtName, fmt, stationNumeral } from '../content/strings.zh.ts';
import type { DistrictIndex } from '../content/strings.zh.ts';
import { DAY_STEPS, DISTRICT_ACTIVITIES, DISTRICT_SOUTH_MARKET, dayOf, districtActivityDonors, districtActivityOffer, districtActivityWaves, mapForCity } from '../core/index.ts';
import type { Command, DistrictActivityDistrict, DistrictActivityMode, SimState } from '../core/index.ts';
import { clockText } from './schedule.ts';

const TEXT = STR.districtActivities;
const EVENTS = [0, 1, 2] as const;

export type DistrictActivityCommand = Extract<Command, { type: 'bookDistrictActivity' }>;

export function districtActivityName(district: DistrictActivityDistrict): string {
  return TEXT[DISTRICT_ACTIVITIES[district].id].title;
}

function waveTimes(district: DistrictActivityDistrict, mode: DistrictActivityMode): string {
  return districtActivityWaves({ district, mode }).map(({ tick }) => clockText(tick)).join(TEXT.timeJoin);
}

function districtActivityCard(state: SimState, district: DistrictActivityDistrict) {
  const config = DISTRICT_ACTIVITIES[district];
  const words = TEXT[config.id];
  const offer = districtActivityOffer(state, district);
  const campaign = state.campaign;
  const booked = campaign?.districtActivity?.district === district ? campaign.districtActivity : undefined;
  const day = dayOf(state.step);
  const ready = offer === null ? null : {
    day: offer.day,
    options: config.modes.map((mode) => {
      const label = fmt(TEXT.timing, { mode: TEXT.modes[mode], times: waveTimes(district, mode) });
      const first = SHOPS[offer.shops[0] ?? -1]?.name;
      const second = SHOPS[offer.shops[1] ?? -1]?.name;
      const detail = mode === 'singleShop' && first !== undefined ? fmt(TEXT.oldBreakfast.one, { shop: first })
        : mode === 'twoShops' && first !== undefined && second !== undefined ? fmt(TEXT.oldBreakfast.two, { first, second }) : null;
      return { mode, label, detail };
    }),
    stations: district !== 2 ? [] : districtActivityDonors(state).flatMap(({ station, drones }) => {
      const roof = campaign?.stations[station]?.roof;
      const home = roof === undefined ? undefined : mapForCity(state.config.city).roofs[roof]?.district as DistrictIndex | undefined;
      if (home === undefined) return [];
      return [{ station, home, count: drones.length, label: fmt(TEXT.station, {
        station: stationNumeral(station + 1), district: districtName(home), fleet: drones.length,
      }) }];
    }).sort((a, b) => Number(b.home === district) - Number(a.home === district)),
  };
  return {
    district,
    title: words.title,
    help: words.help,
    goal: fmt(TEXT.goal, { need: config.required, total: config.count, bonus: config.reward }),
    ready,
    plan: booked?.result === null ? fmt(TEXT.plan, { day: booked.day + 1, mode: TEXT.modes[booked.mode], times: waveTimes(district, booked.mode) }) : null,
    crewPlan: booked?.result === null && booked.crew !== null ? fmt(TEXT.crewPlan, {
      station: stationNumeral(booked.crew.station + 1), count: booked.crew.drones.length,
    }) : null,
    progress: booked?.day === day && booked.result === null ? fmt(TEXT.progress, { sent: booked.orderIds.length, total: config.count }) : null,
    result: booked?.result == null ? null : fmt(TEXT.result, {
      day: booked.day + 1, onTime: booked.result.onTime, total: booked.result.total, bonus: booked.result.bonus,
    }),
    crewResult: booked?.result != null && booked.crew !== null ? fmt(TEXT.crewResult, { onTime: booked.result.crewOnTime }) : null,
  };
}

export function districtActivitiesView(state: SimState) {
  const campaign = state.campaign;
  if (state.config.city === 'waterTown' || campaign?.ending == null) return null;
  const tabs = [...EVENTS, DISTRICT_SOUTH_MARKET as 3].filter((district) => campaign.districts[district]?.open === true)
    .map((district) => ({ district, name: districtName(district) }));
  const booked = campaign.districtActivity;
  const fair = campaign.southMarketFair;
  const waiting = fair?.result === null && (booked?.result !== null || fair.day > booked.day)
    ? fmt(TEXT.waiting, { day: fair.day + 1, name: STR.southFair.title })
    : booked?.result === null ? fmt(TEXT.waiting, { day: booked.day + 1, name: districtActivityName(booked.district) }) : null;
  const marker = booked?.day !== dayOf(state.step) ? null : {
    at: districtActivityWaves(booked).map(({ tick }) => tick / DAY_STEPS),
    label: fmt(TEXT.mark, { name: districtActivityName(booked.district), times: waveTimes(booked.district, booked.mode) }),
  };
  return {
    tabs,
    cards: EVENTS.filter((district) => campaign.districts[district]?.open === true).map((district) => districtActivityCard(state, district)),
    marker,
    waiting,
  };
}

export type DistrictActivitiesView = NonNullable<ReturnType<typeof districtActivitiesView>>;
export type DistrictActivityCard = ReturnType<typeof districtActivityCard>;
