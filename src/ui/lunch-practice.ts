import { createChallenge } from '../app/index.ts';
import type { MealBatchNumber } from '../app/index.ts';
import { regularStationCount } from '../core/index.ts';
import type { SimState } from '../core/index.ts';

export const LUNCH_PRACTICE = 'lunch-practice';
export const PRACTICE_ORDERS = 3294;
// 这张练习单上的店与收货楼。测试逐单核对，随订单组一起更新。
export const LUNCH_STOPS = [
  { shop: 16, buildings: [24, 20] },
  { shop: 17, buildings: [25, 22] },
] as const;

export function canPracticeLunch(game: SimState): boolean {
  return (game.config.city ?? 'original') === 'original' && game.campaign?.districts[1]?.open === true
    && regularStationCount(game) >= 2;
}

export interface LunchScore {
  readonly batch: MealBatchNumber;
  readonly meals: number;
  readonly ordinary: number;
}

export interface LunchPlan {
  readonly progress?: string | null;
  readonly batch: MealBatchNumber;
  readonly previous: LunchScore | null;
}

/** 只在本页重试时带上上一次实绩。经营存档和正式成绩均不写。 */
function lastScore(input: unknown): LunchScore | null {
  if (!input || typeof input !== 'object') return null;
  const { batch, meals, ordinary } = input as Partial<LunchScore>;
  if (batch !== 1 && batch !== 2 || typeof meals !== 'number' || typeof ordinary !== 'number'
    || !Number.isInteger(meals) || !Number.isInteger(ordinary) || meals < 0 || meals > 24 || ordinary < 0 || ordinary > 97) return null;
  return { batch, meals, ordinary };
}

export function createLunchPractice(last?: unknown) {
  const session = createChallenge('meal-rush', { orders: PRACTICE_ORDERS });
  const previous = lastScore(last);
  let batch: MealBatchNumber = previous?.batch === 1 ? 2 : 1;
  const windows = session.view().mealBatches!;
  return {
    ...session,
    plan: (): LunchPlan => ({ batch, previous }),
    select(choice: MealBatchNumber) {
      if (session.phase() === 'setup') batch = choice;
    },
    step() {
      if (session.phase() === 'running' && session.state.step === windows[batch - 1]!.opensAt) session.prioritizeMealBatch(batch);
      session.step();
    },
    score(): LunchScore | null {
      if (session.phase() !== 'complete') return null;
      const goals = session.view().goals;
      return { batch, meals: goals[0]!.result!.onTime, ordinary: goals[1]!.result!.onTime };
    },
  };
}
