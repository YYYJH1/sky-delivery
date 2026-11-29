import type { CityId } from '../content/cities_v1.ts';
import { STR, districtName, fmt, starNumeral } from '../content/strings.zh.ts';
import type { DistrictIndex } from '../content/strings.zh.ts';
import { DAY_STEPS, SERVICE_TARGETS, milestoneOptions } from '../core/index.ts';
import type { CampaignState, Milestone } from '../core/index.ts';

const COPY = STR.service;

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
