import { DEMO } from './edition.ts';
import type { DishKind } from './shop_kinds_v1.ts';

interface BusinessLineV1 {
  readonly id: 'groupMeal' | 'afternoonTea' | 'lateNight' | 'breakfast' | 'express' | 'crossDistrict';
  readonly enabled: boolean;
  readonly tick: number;
  readonly duration?: number;
  readonly priceMultiplier: number;
  readonly dishes: readonly DishKind[];
  readonly tiers: readonly { readonly count: number; readonly buildings?: number }[];
}

export const GROUP_MEAL_LINE = 0;
export const AFTERNOON_TEA_LINE = 1;
export const LATE_NIGHT_LINE = 2;
export const BREAKFAST_LINE = 3;
export const EXPRESS_LINE = 4;
export const CROSS_DISTRICT_LINE = 5;
export const LARGE_ORDER_LINE = 6;
export const ORIGINAL_BUSINESS_LINES = 3;
export const GROUP_MEAL_TICK = 500;

/**
 * 六种业务是否安排。试玩版一种都不安排，不排试单，也不出订单。
 * 建第二座站的日子照记（core/campaign/business.ts 的 recordBusinessStation），存档带进完整版后由那里接着排团餐试单。
 */
const OFFERED = !DEMO;

const LATER_LINE_TIERS = [{ count: 8 }, { count: 16 }, { count: 18 }, { count: 40 }, { count: 52 }];

export const BUSINESS_V1 = {
  openDelayDays: 2,
  officeBufferDays: 2,
  candidates: 3,
  trialCount: 6,
  trialNeed: 5,
  afternoonTeaStars: 2,
  lateNightOnTime: 1000,
  lateNightCrossShare: 0.4,
  slots: 2,
  maxSlots: 3,
  standardTiers: 4,
  goodPct: 85,
  badPct: 60,
  streakDays: 2,
  lines: [
    {
      id: 'groupMeal',
      enabled: OFFERED,
      tick: GROUP_MEAL_TICK,
      priceMultiplier: 1,
      dishes: ['riceBowl', 'noodle'],
      tiers: [
        { count: 6, buildings: 1 },
        { count: 12, buildings: 1 },
        { count: 16, buildings: 2 },
        { count: 32, buildings: 2 },
        { count: 48, buildings: 2 },
      ],
    },
    { id: 'afternoonTea', enabled: OFFERED, tick: 1650, duration: 300, priceMultiplier: 1.1, dishes: ['coffee', 'sweetSoup'], tiers: [...LATER_LINE_TIERS] },
    { id: 'lateNight', enabled: OFFERED, tick: 3150, duration: 400, priceMultiplier: 1.3, dishes: ['friedRice', 'grill'], tiers: [...LATER_LINE_TIERS] },
  ] as readonly BusinessLineV1[],
};

export const BUSINESS_LINES: readonly BusinessLineV1[] = [
  ...BUSINESS_V1.lines,
  { id: 'breakfast', enabled: OFFERED, tick: 125, duration: 225, priceMultiplier: 1.0, dishes: ['pancake', 'riceNoodle', 'dumpling'], tiers: [{ count: 8 }, { count: 12 }, { count: 18 }, { count: 26 }] },
  { id: 'express', enabled: OFFERED, tick: 1150, duration: 300, priceMultiplier: 1.55, dishes: [], tiers: [{ count: 6 }, { count: 10 }, { count: 15 }, { count: 21 }] },
  { id: 'crossDistrict', enabled: OFFERED, tick: 2400, duration: 400, priceMultiplier: 1.45, dishes: [], tiers: [{ count: 6 }, { count: 10 }, { count: 16 }, { count: 24 }] },
];

export const BUSINESS_EXPANSION_V1 = {
  specialistPrice: 2800,
  extraSlots: 1,
  expressPromise: 240,
  crossPromise: 420,
  rainSpeed: 0.92,
  rainOrders: 1.15,
  rainPrice: 1.20,
  rainDuration: 650,
  festivalExtraOrders: 2,
  surgeExtraShare: 0.25,
  eventInterval: 3,
  large: { count: 12, tick: 300, amountMultiplier: 2.2, interval: 4, invitationDays: 5 },
};

/**
 * 结局之前的事件。第二个片区开通之后 firstAfterDays 天起，每 interval 天一次，按下雨、店庆、业务突增的顺序轮换，
 * 没有已签的业务时跳过业务突增。三种事件的数值沿用 BUSINESS_EXPANSION_V1。
 */
export const BUSINESS_EVENTS_V1 = {
  firstAfterDays: 3,
  interval: 3,
  /**
   * 事件所在的高峰里下单的订单只计入升星的判断，不计入掉星的判断：去掉这些订单之后，其余订单够数并且达到保星线，这一次日结不记未达到。
   * 规则见 core/campaign/rating.ts 的 protectedRanges。
   */
  protectStars: true,
};
