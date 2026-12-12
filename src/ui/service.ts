import type { CityId } from '../content/cities_v1.ts';
import { STR, districtName, fmt, starNumeral } from '../content/strings.zh.ts';
import type { DistrictIndex } from '../content/strings.zh.ts';
import { ANNIVERSARIES, DAY_STEPS, SERVICE_TARGETS, milestoneOptions } from '../core/index.ts';
import type { CampaignState, Milestone } from '../core/index.ts';

const COPY = STR.service;

/** 只按本局已结算的日子展示。读旧档不用补发奖励或写入标记。 */
export function cityProgress(count: number) {
  const reached = ANNIVERSARIES.findLast(item => item.day <= count);
  const last = reached?.day ?? null;
  const next = ANNIVERSARIES.find(item => item.day > count)?.day ?? null;
  const item = reached && { day: reached.day, name: STR.cityLife.decorations[reached.id] };
  const ticket = item && count === last
    ? [fmt(COPY.anniversary, item), next ? fmt(COPY.nextDate, { day: next }) : COPY.souvenirWhere].join('\n') : null;
  const record = [fmt(COPY.daysOpen, { count }), item && fmt(COPY.latestSouvenir, item),
    next && fmt(COPY.upcoming, { day: next, left: next - count })].filter(Boolean).join('\n');
  return { count, last, next, record, ticket };
}

function milestoneLabel(id: string, city?: CityId): string {
  if (id === 'day-95') return COPY.fullDay;
  const [kind, item, value] = id.split('-');
  if (kind === 'district') {
    return fmt(COPY.district, { name: districtName(Number(item) as DistrictIndex, city), star: starNumeral(Number(value)) });
  }
  if (kind === 'business') return fmt(COPY.business, { name: STR.business.lines[Number(item)] ?? '' });
  return fmt(COPY.onTime, { count: Number(item) });
}

function milestoneDay(item: Milestone): number {
  const recordedAtClose = item.id === 'day-95' || item.id.startsWith('district-');
  return 1 + Math.floor(Math.max(0, item.step - Number(recordedAtClose)) / DAY_STEPS);
}

export function serviceView(campaign: CampaignState, city?: CityId) {
  const { progress } = campaign;
  const target = SERVICE_TARGETS.find((value) => value > progress.onTime);
  const received = (item: Milestone) => item.reward !== null;
  return {
    anniversary: cityProgress(campaign.days.length).record,
    score: fmt(COPY.button, { count: progress.onTime }),
    pending: progress.milestones.filter((item) => !received(item)).length,
    next: target === undefined ? COPY.complete : fmt(COPY.next, { count: progress.onTime, target }),
    discounts: progress.rewards.discounts,
    days: campaign.days.slice(-5).reverse().flatMap((day) => day.resolved === 0 ? [] : [
      fmt(COPY.dayRate, { day: day.day + 1, onTime: day.onTime, total: day.resolved, rate: Math.floor(100 * day.onTime / day.resolved) }),
    ]),
    milestones: [...progress.milestones].reverse().sort((a, b) => Number(received(a)) - Number(received(b))).map((item) => ({
      id: item.id,
      title: milestoneLabel(item.id, city),
      date: fmt(COPY.record, { day: milestoneDay(item) }),
      reward: item.reward === null ? null : COPY.rewards[item.reward],
      options: milestoneOptions(progress, item.id).map((reward) => ({
        label: COPY.rewards[reward],
        command: { type: 'claimMilestoneReward', milestone: item.id, reward } as const,
      })),
    })),
  };
}

export type ServiceView = ReturnType<typeof serviceView>;
export type ServiceCommand = ServiceView['milestones'][number]['options'][number]['command'];
