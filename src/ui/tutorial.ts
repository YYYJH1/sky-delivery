import { STR } from '../content/strings.ts';
import { DAY_STEPS } from '../core/index.ts';
import type { SimState } from '../core/index.ts';
import { freeBayStation, tipText, visibleTips } from './tips.ts';
import type { TipView } from './tips.ts';

export const TUTORIAL_BASICS = ['firstOrder', 'autoDispatchOn', 'firstRedOrder', 'clock'] as const;

const CORE_TOPICS = [
  'firstOrder', 'autoDispatchOn', 'firstRedOrder', 'canAddBay', 'gateBusy', 'openOffice', 'boardReady', 'dataClerk',
] as const;
const CONTEXTUAL_TOPICS = ['buildPad', 'business', 'procurement', 'dispatchPlan', 'operatingWeek', 'activities', 'maps', 'saves', 'valleyGround', 'transferStation', 'cargoDrone', 'nightMarket'] as const;
const TOPICS = [...CORE_TOPICS, ...CONTEXTUAL_TOPICS, 'clock', 'waterTown', 'mountain', 'harbor'] as const;

export type TutorialTopicId = typeof TOPICS[number];

const GUIDE_ORDER: readonly TutorialTopicId[] = [
  'firstOrder', 'autoDispatchOn', 'clock', 'firstRedOrder', 'waterTown', 'mountain', 'harbor', 'canAddBay', 'gateBusy', 'openOffice',
  'valleyGround', 'transferStation', 'cargoDrone', 'nightMarket',
  'buildPad', 'business', 'procurement', 'activities', 'operatingWeek', 'maps', 'saves', 'boardReady', 'dispatchPlan', 'dataClerk',
];

export interface TutorialProgress {
  readonly enabled: boolean;
  readonly completed: readonly TutorialTopicId[];
}

export interface TutorialView {
  readonly enabled: boolean;
  readonly coach: { readonly id: TutorialTopicId; readonly text: string; readonly station?: number } | null;
  readonly notice: TipView | null;
  readonly topics: readonly { readonly id: TutorialTopicId; readonly status: 'ready' | 'done' | 'locked' }[];
  /** 原城新开的局：资金够买第一架无人机时购买就开放，「为本站购买无人机」的开放条件照这个写。 */
  readonly buyOnceAffordable: boolean;
}

export function isTutorialTopic(value: unknown): value is TutorialTopicId {
  return typeof value === 'string' && (TOPICS as readonly string[]).includes(value);
}

export function parseTutorialProgress(value: unknown): TutorialProgress | null {
  if (value === null || typeof value !== 'object') return null;
  const candidate = value as Partial<TutorialProgress>;
  if (typeof candidate.enabled !== 'boolean' || !Array.isArray(candidate.completed)) return null;
  return { enabled: candidate.enabled, completed: [...new Set(candidate.completed.filter(isTutorialTopic))] };
}

export function completeTutorialTopic(progress: TutorialProgress, id: TutorialTopicId): TutorialProgress {
  if (progress.completed.includes(id)) return progress;
  return { ...progress, completed: [...progress.completed, id] };
}

/** A migrated old career resumes without replaying hints from completed days. */
export function seedTutorialProgress(
  state: SimState, saved: TutorialProgress | null, sharedBasics: readonly TutorialTopicId[], existingSave: boolean,
): TutorialProgress {
  const campaign = state.campaign;
  let result = saved ?? { enabled: true, completed: [] };
  for (const id of TUTORIAL_BASICS) {
    if (sharedBasics.includes(id)) result = completeTutorialTopic(result, id);
  }
  if (campaign === null) return result;

  const dayStart = state.step - state.step % DAY_STEPS;
  for (const tip of campaign.tips) {
    if (!isTutorialTopic(tip.id)) continue;
    const historical = saved === null && existingSave && tip.step < dayStart && tip.id !== 'openOffice';
    if (tip.read || historical) result = completeTutorialTopic(result, tip.id);
  }
  if (existingSave && saved === null && campaign.opening.done) {
    result = completeTutorialTopic(completeTutorialTopic(result, 'firstOrder'), 'autoDispatchOn');
    if (campaign.peaks.length > 0) result = completeTutorialTopic(result, 'clock');
  }
  if (campaign.districts[1]?.open === true) result = completeTutorialTopic(result, 'openOffice');
  if ((state.config.city === 'waterTown' || state.config.city === 'harbor') && saved === null && existingSave && (dayStart > 0 || campaign.districts[1]?.open === true)) {
    result = completeTutorialTopic(result, state.config.city);
  }
  // 山城的旧档：已经玩过的局不再提示进城的那一条
  if (state.config.city === 'mountain' && saved === null && existingSave && (dayStart > 0 || campaign.districts[1]?.open === true)) {
    result = completeTutorialTopic(result, 'mountain');
  }
  return result;
}

function clockReady(state: SimState): boolean {
  const campaign = state.campaign;
  if (campaign?.opening.done !== true) return false;
  if (campaign.peaks.length > 0) return true;
  const opening = campaign.opening.orders;
  return state.orders.some((order) => order.tAssign >= 0 && !opening.includes(order.id));
}

/** 插队的便签等到有这么多订单在排才出现。只有两张时，往往玩家还没点，前一张已经派走，点下去没有变化。 */
const REORDER_QUEUE = 3;

/** 插队的便签现在要不要显示：排到三张时出现，出现以后排着两张也留着，只剩一张就收起。shown 是它这时候显示着没有。 */
export function reorderTipOn(state: SimState, shown: boolean): boolean {
  const waiting = state.pending.length;
  return waiting >= REORDER_QUEUE || (shown && waiting >= 2);
}

/** reorderTip 是插队的便签现在要不要显示（reorderTipOn）。 */
export function createTutorialView(
  state: SimState,
  progress: TutorialProgress,
  focusedTopic: TutorialTopicId | null = null,
  available: readonly TutorialTopicId[] = [],
  reorderTip: boolean = reorderTipOn(state, false),
): TutorialView {
  const city = state.config.city;
  const completed = new Set(progress.completed);
  const tagged = new Set<TutorialTopicId>(available);
  tagged.add('maps');
  tagged.add('saves');
  if (city === 'waterTown' || city === 'harbor') tagged.add(city);
  if (city === 'mountain') tagged.add('mountain');
  if (clockReady(state)) tagged.add('clock');
  for (const tip of state.campaign?.tips ?? []) {
    if (isTutorialTopic(tip.id)) tagged.add(tip.id);
  }

  const notes = visibleTips(state);
  const businessNotes = notes.filter((tip) => tip.business !== undefined || !isTutorialTopic(tip.id));
  const firstNotice = businessNotes[0];
  // 打开其他功能时先说明当前面板。业务通知留在队列里，回到地图或业务面板再继续显示。
  const panelLesson = progress.enabled && focusedTopic !== null && tagged.has(focusedTopic) && !completed.has(focusedTopic) &&
    (focusedTopic !== 'business' || firstNotice === undefined) ? focusedTopic : null;
  const notice = firstNotice === undefined || panelLesson !== null ? null : {
    id: firstNotice.id,
    text: tipText(firstNotice, city),
    step: firstNotice.step,
    queued: businessNotes.length - 1,
  };

  let coach: TutorialView['coach'] = null;
  if (progress.enabled && notice === null) {
    const firstTip = notes.find((tip) => {
      if (!isTutorialTopic(tip.id) || completed.has(tip.id)) return false;
      if (tip.id === 'firstOrder') return state.campaign?.opening.done === false;
      if (tip.id === 'openOffice') return state.campaign?.districts[1]?.open === false;
      if (tip.id === 'firstRedOrder' && !reorderTip) return false;
      return state.step - tip.step < DAY_STEPS;
    });
    if (panelLesson !== null) {
      coach = { id: panelLesson, text: STR.tutorial.topics[panelLesson].body };
    } else if (firstTip !== undefined && isTutorialTopic(firstTip.id)) {
      coach = { id: firstTip.id, text: tipText(firstTip, city, freeBayStation(state)), ...(firstTip.station === null ? {} : { station: firstTip.station }) };
    } else if (tagged.has('waterTown') && !completed.has('waterTown')) {
      coach = { id: 'waterTown', text: STR.tutorial.topics.waterTown.body };
    } else if (tagged.has('harbor') && !completed.has('harbor')) {
      coach = { id: 'harbor', text: STR.tutorial.topics.harbor.body };
    } else if (tagged.has('mountain') && !completed.has('mountain')) {
      coach = { id: 'mountain', text: STR.tutorial.topics.mountain.body };
    } else if (tagged.has('clock') && !completed.has('clock')) {
      coach = { id: 'clock', text: STR.tutorial.topics.clock.body };
    }
  }

  const topics = GUIDE_ORDER.filter((id) => {
    if (id === 'waterTown' || id === 'harbor') return city === id;
    if (id === 'mountain') return city === 'mountain';
    return !(CONTEXTUAL_TOPICS as readonly string[]).includes(id) || tagged.has(id) || completed.has(id);
  }).map((id) => ({ id, status: completed.has(id) ? 'done' : tagged.has(id) ? 'ready' : 'locked' } as const));

  return { enabled: progress.enabled, coach, notice, topics, buyOnceAffordable: state.campaign?.earlyDays !== undefined };
}
