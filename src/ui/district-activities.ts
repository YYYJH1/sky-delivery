import { SHOPS, STR, districtName, fmt, stationNumeral } from '../content/strings.zh.ts';
import type { DistrictIndex } from '../content/strings.zh.ts';
import { DAY_STEPS, DISTRICT_ACTIVITIES, GRADUATION, graduationOffer, graduationSplit, isGraduation, DISTRICT_CAMPUS, DISTRICT_EAST_STATION, DISTRICT_SOUTH_MARKET, dayOf, districtActivityDonors, districtActivityOffer, districtActivityRecords, districtActivityWaves, isOriginalCity, mapForCity } from '../core/index.ts';
import type { Command, DistrictActivityDistrict, DistrictActivityMode, DistrictActivityRecord, SimState } from '../core/index.ts';
import { eastTrainAdvice, trainOrdinaryLine } from './train-advice.ts';
import { clockText, STEPS_PER_MINUTE } from './schedule.ts';
import { eastTrainFeedback } from './staff.ts';

const TEXT = STR.districtActivities;
const EVENTS = [0, 1, DISTRICT_CAMPUS, DISTRICT_EAST_STATION] as const;
/** 活动纸条里每个片区列出最近几场。 */
const RECENT_LIMIT = 3;

export type { EastTrain } from '../core/index.ts';
export type DistrictActivityCommand = Extract<Command, { type: 'bookDistrictActivity' }>;

export function districtActivityName(district: DistrictActivityDistrict, mode?: DistrictActivityMode): string {
  return isGraduation(mode) ? TEXT.graduation.title : TEXT[DISTRICT_ACTIVITIES[district].id].title;
}

export function graduationResults(record: DistrictActivityRecord): string | null {
  const [a, b] = record.batches;
  if (!graduationSplit(record.mode) || !a || !b) return null;
  const westFirst = record.mode === 'gradWest';
  return fmt(TEXT.graduation.batches, { west: westFirst ? a.onTime : b.onTime, east: westFirst ? b.onTime : a.onTime });
}

function graduationCard(state: SimState) {
  const offer = graduationOffer(state);
  if (!offer) return null;
  const words = TEXT.graduation;
  const shop = SHOPS[offer.shops[0]!]?.name;
  if (!shop) return null;
  const noon = state.campaign?.peaks.findLast(peak => peak.peak === 'noon')?.districts.find(row => row.district === DISTRICT_CAMPUS);
  const fleet = fmt(words.fleet, { count: offer.fleet });
  const options = GRADUATION.modes.filter(mode => offer.split || !graduationSplit(mode)).map(mode => ({
    mode,
    label: fmt(TEXT.timing, { mode: mode === 'gradTogether' ? words.together : mode === 'gradWest' ? words.west : words.east,
      times: waveTimes(DISTRICT_CAMPUS, mode) }),
  }));
  return {
    brief: fmt(words.brief, { shop }), options,
    load: noon?.n ? [fleet, fmt(words.noon, { done: noon.onTime, total: noon.n })].join(' · ') : fleet,
    warning: noon?.met === false ? words.busy : null,
    hint: offer.split ? fmt(words.hint, { time: clockText(GRADUATION.splitTick) }) : words.solo,
  };
}

function waveTimes(district: DistrictActivityDistrict, mode: DistrictActivityMode): string {
  return districtActivityWaves({ district, mode }).map(({ tick }) => clockText(tick)).join(TEXT.timeJoin);
}

/** 分批出餐和列车接驳分列两批的成绩。晚高峰和东站普通单等到有记录时再显示。 */
function recentRow(record: DistrictActivityRecord) {
  const total = record.onTime + record.late + record.cancelled;
  const mode = record.crew?.train ? STR.eastStation.windows[record.crew.train] : TEXT.modes[record.mode];
  const head = { day: record.day + 1, mode, onTime: record.onTime, total };
  const [early, late] = record.batches;
  const train = record.district === DISTRICT_EAST_STATION;
  return {
    day: record.day,
    first: record.crew === null ? fmt(TEXT.recentLine, head) : fmt(TEXT.recentCrewLine, {
      ...head, station: stationNumeral(record.crew.station + 1), count: record.crew.count,
    }),
    second: record.peakPct === null ? fmt(TEXT.recentOutcome, { late: record.late, cancelled: record.cancelled }) : fmt(TEXT.recentOutcomePeak, {
      late: record.late, cancelled: record.cancelled, district: districtName(record.peakDistrict as DistrictIndex), rate: record.peakPct,
    }),
    ordinary: trainOrdinaryLine(record),
    south: record.southEvening && fmt(STR.operatingWeek.southDetail, { ...record.southEvening }),
    batches: isGraduation(record.mode) ? graduationResults(record) : (!train && record.mode !== 'split') || record.batches.length !== 2 || early === undefined || late === undefined ? null
      : fmt(train ? TEXT.trains : STR.staff.status.packerSplitResult, {
      firstOnTime: early.onTime, firstTotal: early.total, secondOnTime: late.onTime, secondTotal: late.total,
    }),
  };
}

function districtActivityCard(state: SimState, district: DistrictActivityDistrict) {
  const config = DISTRICT_ACTIVITIES[district];
  const words = TEXT[config.id];
  const offer = districtActivityOffer(state, district);
  const campaign = state.campaign;
  const booked = campaign?.districtActivity?.district === district ? campaign.districtActivity : undefined;
  const day = dayOf(state.step);
  const train = district === DISTRICT_EAST_STATION;
  const crewMode: 'trainStaged' | 'dedicated' | null = train ? 'trainStaged' : district === DISTRICT_CAMPUS ? 'dedicated' : null;
  const nextTrain = train && booked?.result === null && booked.day === day
    ? districtActivityWaves(booked).find(({ tick }) => tick >= state.step % DAY_STEPS) : undefined;
  const crew = booked?.result === null ? booked.crew : null;
  const plan = crew && { station: stationNumeral(crew.station + 1), count: crew.drones.length };
  const ready = offer === null ? null : {
    day: offer.day,
    trainAdvice: train ? eastTrainAdvice(state) : null,
    graduation: district === DISTRICT_CAMPUS ? graduationCard(state) : null,
    options: config.modes.filter(mode => !isGraduation(mode)).map((mode) => {
      const label = train ? TEXT.modes[mode] : fmt(TEXT.timing, { mode: TEXT.modes[mode], times: waveTimes(district, mode) });
      const first = SHOPS[offer.shops[0] ?? -1]?.name;
      const second = SHOPS[offer.shops[1] ?? -1]?.name;
      const detail = mode === 'singleShop' && first !== undefined ? fmt(TEXT.oldBreakfast.one, { shop: first })
        : mode === 'twoShops' && first !== undefined && second !== undefined ? fmt(TEXT.oldBreakfast.two, { first, second }) : null;
      return { mode, label, detail };
    }),
    stations: crewMode === null ? [] : districtActivityDonors(state, district).flatMap(({ station, drones }) => {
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
    title: ready?.graduation ? TEXT.graduation.choices : booked?.result === null ? districtActivityName(district, booked.mode) : words.title,
    nextDorm: booked?.result === null && booked.day === day && graduationSplit(booked.mode) && booked.orderIds.length === config.count / 2
      ? fmt(TEXT.graduation.next, { time: clockText(GRADUATION.splitTick), side: booked.mode === 'gradEast' ? TEXT.graduation.westSide : TEXT.graduation.eastSide }) : null,
    help: train ? fmt(words.help, { minutes: DISTRICT_ACTIVITIES[DISTRICT_EAST_STATION].crewLead / STEPS_PER_MINUTE }) : words.help,
    /** 东站两班车都结算之后的反馈句，和孟川说的同一句，只在当天有，写在纸条最上面。 */
    feedback: train ? eastTrainFeedback(state) : null,
    timetable: train ? fmt(STR.eastStation.trainTimetable, {
      times: waveTimes(district, 'trainShared'), count: districtActivityWaves({ district, mode: 'trainShared' })[0]!.count,
    }) : null,
    nextTrain: nextTrain === undefined ? null : fmt(STR.eastStation.nextTrain, { time: clockText(nextTrain.tick), count: nextTrain.count }),
    goal: fmt(TEXT.goal, { need: config.required, total: config.count, bonus: config.reward }),
    ready,
    crewMode,
    plan: booked?.result === null ? fmt(TEXT.plan, { day: booked.day + 1, mode: TEXT.modes[booked.mode], times: waveTimes(district, booked.mode) }) : null,
    crewPlan: !plan ? null : train
      ? fmt(STR.eastStation.crewPlan, { ...plan, which: STR.eastStation.windows[crew?.train ?? 'both'] })
      : fmt(TEXT.crewPlan, plan),
    progress: booked?.day === day && booked.result === null ? fmt(TEXT.progress, { sent: booked.orderIds.length, total: config.count }) : null,
    result: booked?.result == null ? null : fmt(isGraduation(booked.mode) ? TEXT.graduation.result : TEXT.result, {
      day: booked.day + 1, onTime: booked.result.onTime, total: booked.result.total, bonus: booked.result.bonus,
    }),
    crewResult: booked?.result != null && booked.crew !== null ? fmt(train ? STR.eastStation.crewResult : TEXT.crewResult, { onTime: booked.result.crewOnTime }) : null,
    /** 这个片区最近几场已结算的活动，新的在前。 */
    recent: {
      title: TEXT.recent,
      empty: TEXT.noRecent,
      rows: districtActivityRecords(state).filter((record) => record.district === district).slice(-RECENT_LIMIT).reverse().map(recentRow),
    },
  };
}

export function districtActivitiesView(state: SimState) {
  const campaign = state.campaign;
  if (!isOriginalCity(state.config.city) || campaign?.ending == null) return null;
  const tabs = [0, 1, DISTRICT_CAMPUS, DISTRICT_SOUTH_MARKET, DISTRICT_EAST_STATION].filter((district) => campaign.districts[district]?.open === true)
    .map((district) => ({ district, name: districtName(district as DistrictIndex) }));
  const booked = campaign.districtActivity;
  const fair = campaign.southMarketFair;
  const waiting = fair?.result === null && (booked?.result !== null || fair.day > booked.day)
    ? fmt(TEXT.waiting, { day: fair.day + 1, name: fair.weekend?.mode === 'festival' ? STR.southFair.festival.title : fair.weekend ? STR.southFair.weekend.title : STR.southFair.title })
    : booked?.result === null ? fmt(TEXT.waiting, { day: booked.day + 1, name: districtActivityName(booked.district, booked.mode) }) : null;
  const marker = booked?.day !== dayOf(state.step) ? null : {
    at: districtActivityWaves(booked).map(({ tick }) => tick / DAY_STEPS),
    label: fmt(TEXT.mark, { name: districtActivityName(booked.district, booked.mode), times: waveTimes(booked.district, booked.mode) }),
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
