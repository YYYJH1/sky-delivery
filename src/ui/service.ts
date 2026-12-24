import type { CityId } from '../content/cities_v1.ts';
import { LANDING_PADS_V1 } from '../content/landing_pads_v1.ts';
import { STR, districtName, fmt, starNumeral } from '../content/strings.ts';
import type { DistrictIndex } from '../content/strings.ts';
import { ANNIVERSARIES, DAY_STEPS, SERVICE_TARGETS, milestoneOptions } from '../core/index.ts';
import type { CampaignState, Milestone, MilestoneReward } from '../core/index.ts';

const COPY = STR.service;
/** 奖励按钮下面的一行说明，没有说明的奖励不写。 */
const NOTES: Partial<Record<MilestoneReward, string>> = {
  padSlot: fmt(COPY.rewardNotes.padSlot, { limit: LANDING_PADS_V1.bayLimit }),
  forecastSlot: COPY.rewardNotes.forecastSlot,
  halfPrice: COPY.rewardNotes.halfPrice,
};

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

/** 累计准时到了目标的这么多成以后，累计单数那一行自己就是最近的目标。 */
const NEAR_TARGET = 0.8;

/**
 * 近处能拿到的一项奖励，写在累计单数前面：开局的 300 单离得远，先告诉玩家眼前做到什么有奖励。
 * 依次是已开通片区的三星、四星、全天准时率 95%，片区里挑星级最高的。都到过了，或者累计单数快到了，为 null。
 */
export function nearestReward(campaign: CampaignState, city?: CityId): string | null {
  const { progress } = campaign;
  const target = SERVICE_TARGETS.find((value) => value > progress.onTime);
  if (target !== undefined && progress.onTime >= target * NEAR_TARGET) return null;
  const earned = new Set(progress.milestones.map((item) => item.id));
  for (const star of [3, 4]) {
    const left = campaign.districts
      .map((district, index) => ({ index, open: district.open, now: district.star }))
      .filter(({ index, open }) => open && !earned.has(`district-${index}-${star}`))
      .sort((a, b) => b.now - a.now || a.index - b.index)[0];
    if (left !== undefined) return fmt(COPY.nearest.district, { name: districtName(left.index as DistrictIndex, city), star: starNumeral(star) });
  }
  return earned.has('day-95') ? null : COPY.nearest.fullDay;
}

/** stations 是现在的常规站数（regularStationCount），奖励选项按它列，和领奖命令接受的一致。 */
export function serviceView(campaign: CampaignState, city: CityId | undefined, stations: number) {
  const { progress } = campaign;
  const target = SERVICE_TARGETS.find((value) => value > progress.onTime);
  const received = (item: Milestone) => item.reward !== null;
  return {
    anniversary: cityProgress(campaign.days.length).record,
    score: fmt(COPY.button, { count: progress.onTime }),
    pending: progress.milestones.filter((item) => !received(item)).length,
    nearest: nearestReward(campaign, city),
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
      options: milestoneOptions(progress, item.id, stations).map((reward) => ({
        label: COPY.rewards[reward],
        note: NOTES[reward] ?? null,
        command: { type: 'claimMilestoneReward', milestone: item.id, reward } as const,
      })),
    })),
  };
}

export type ServiceView = ReturnType<typeof serviceView>;
export type ServiceCommand = ServiceView['milestones'][number]['options'][number]['command'];
