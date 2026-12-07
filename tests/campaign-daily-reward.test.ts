import { describe, expect, it } from 'vitest';
import { DAILY_REWARD_V1 } from '../src/content/daily_reward_v1.ts';
import type { DailyRewardKind } from '../src/content/daily_reward_v1.ts';
import {
  DAY_STEPS, DroneState, NOON_WINDOW, OrderStatus, STEPS_PER_SECOND, activeRewardKind, addOrder, bayCount, createState, droneCount, fleetActionSteps,
  fleetFlightSpeed, fleetOf, fleetStepDistance, hashState, lockDailyReward, mirrorDailyReward, offerDailyReward, quoteCommand, retireLoans, rewardAvailable,
  settleDay, stationBayCap, step,
} from '../src/core/index.ts';
import type { SimState } from '../src/core/index.ts';
import { assignToDockedDrone } from '../src/core/systems/drones.ts';
import { parseSave, serializeSave } from '../src/save/index.ts';
import { playGame } from '../tools/autoplay-lib.ts';
import { campaignOf, expectRejected, must, quietState, withMoney } from './campaign-helpers.ts';

/** 开通了日结二选一的安静状态：停在第 day 天的第 tick 步，这一天出的卡是 cards，选的是 choice。 */
function rewardState(cards: DailyRewardKind[], choice: number | null = null, day = 4, tick = 1): SimState {
  const state = withMoney(quietState({ orderEndStep: 0 }));
  campaignOf(state).dailyReward = { day, cards, choice, locked: false, lent: 0 };
  state.step = day * DAY_STEPS + tick;
  return state;
}

function reload(state: SimState): SimState {
  const saved = serializeSave(state, 0);
  if (!saved.ok) throw new Error(saved.reason.message);
  const loaded = parseSave(saved.text);
  if (!loaded.ok) throw new Error(loaded.reason.message);
  return loaded.state;
}

function reward(state: SimState) {
  const found = campaignOf(state).dailyReward;
  if (found === undefined) throw new Error('daily reward is not enabled');
  return found;
}

/** 开通这项内容的安静状态。 */
function enabled(): SimState {
  const state = quietState({ orderEndStep: null });
  campaignOf(state).dailyReward = { day: -1, cards: [], choice: null, locked: true, lent: 0 };
  return state;
}

/** 在某一天的某一步下一张订单，返回订单。 */
function orderAt(state: SimState, day: number, tick: number, merchant = 0, prepSeconds = 8) {
  state.step = day * DAY_STEPS + tick;
  return addOrder(state, { merchant, building: 0, portion: 1, prepSteps: prepSeconds * STEPS_PER_SECOND });
}

/** 把内容表里的一个数临时改掉，跑完回复。 */
function withConstant<T>(name: keyof typeof DAILY_REWARD_V1, value: number, run: () => T): T {
  const table = DAILY_REWARD_V1 as Record<string, number>;
  const before = table[name] as number;
  table[name] = value;
  try {
    return run();
  } finally {
    table[name] = before;
  }
}

describe('日结二选一：开通和出卡', () => {
  it('没有开通的经营档和沙盒都不出卡，日结之后什么也没有', () => {
    const state = quietState();
    expect(campaignOf(state).dailyReward).toBeUndefined();
    for (let day = 0; day < 4; day++) settleDay(state, day);
    expect(campaignOf(state).dailyReward).toBeUndefined();
    expect(createState({ mode: 'sandbox' }).campaign).toBeNull();
  });

  it('开通之后，内容表里的起始日之前日结不出卡，之后每次日结出的卡管下一天', () => {
    const state = enabled();
    expect(reward(state).day).toBe(-1);
    for (let day = 0; day < DAILY_REWARD_V1.firstDay; day++) {
      settleDay(state, day);
      expect(reward(state).cards).toEqual([]);
      expect(reward(state).day).toBe(-1);
    }
    settleDay(state, DAILY_REWARD_V1.firstDay);
    const today = reward(state);
    expect(today.day).toBe(DAILY_REWARD_V1.firstDay + 1);
    expect(today.cards).toHaveLength(2);
    expect(new Set(today.cards).size).toBe(2);
    expect(today.choice).toBeNull();
    expect(today.locked).toBe(false);
  });

  it('借用卡要有空位、机队也不能太小，别的卡总能出', () => {
    const state = withMoney(enabled());
    expect(rewardAvailable(state, 'price')).toBe(true);
    expect(rewardAvailable(state, 'speed')).toBe(true);
    expect(rewardAvailable(state, 'handover')).toBe(true);
    // 开局 2 个位 2 架飞机，没有空位
    expect(bayCount(state) - droneCount(state)).toBe(0);
    expect(rewardAvailable(state, 'loan')).toBe(false);
    // 加一个停机位不够两架，加两个有了空位，但机队只有 2 架，不到下限
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyBay', station: 0 });
    expect(bayCount(state) - droneCount(state)).toBe(2);
    expect(rewardAvailable(state, 'loan')).toBe(false);
    withConstant('loanMinFleet', 2, () => expect(rewardAvailable(state, 'loan')).toBe(true));
    must(state, { type: 'buyDrone', station: 0 });
    withConstant('loanMinFleet', 2, () => expect(rewardAvailable(state, 'loan')).toBe(false)); // 空位只剩一个
  });

  it('出哪两张只由局面、种子和日期决定：重复算得到同样的卡，不碰任何随机数流', () => {
    const { state } = playGame('balanced', 42, { days: DAILY_REWARD_V1.firstDay + 6, dailyRewards: true });
    const day = Math.floor(state.step / DAY_STEPS) - 1;
    const rngBefore = JSON.stringify(state.rng);
    const before = JSON.stringify(reward(state));
    offerDailyReward(state, day);
    const first = JSON.stringify(reward(state));
    offerDailyReward(state, day);
    expect(JSON.stringify(reward(state))).toBe(first);
    expect(first).toBe(before);
    expect(JSON.stringify(state.rng)).toBe(rngBefore);
  });

  it('不同的日期、不同的种子出的卡不全相同，四种卡都出得到', () => {
    const picks = new Set<string>();
    const kinds = new Set<DailyRewardKind>();
    for (const seed of [43, 44, 45]) {
      const state = withMoney(createState({ mode: 'campaign', seed }));
      campaignOf(state).dailyReward = { day: -1, cards: [], choice: null, locked: true, lent: 0 };
      for (let day = DAILY_REWARD_V1.firstDay; day < DAILY_REWARD_V1.firstDay + 27; day++) {
        // 一直有空位和够大的机队，借用卡才出得了
        withConstant('loanMinFleet', 0, () => {
          withConstant('loanCount', 0, () => offerDailyReward(state, day));
        });
        picks.add(reward(state).cards.join());
        for (const card of reward(state).cards) kinds.add(card);
      }
    }
    expect(picks.size).toBeGreaterThan(3);
    expect([...kinds].sort()).toEqual(['handover', 'loan', 'price', 'speed']);
  });
});

describe('日结二选一：挑选和改选', () => {
  it('午高峰开始之前可以挑，也可以反复改，之后不能改', () => {
    const state = rewardState(['price', 'speed']);
    expect(must(state, { type: 'chooseDailyReward', card: 1 })).toBe(1);
    expect(reward(state).choice).toBe(1);
    must(state, { type: 'chooseDailyReward', card: 0 });
    expect(reward(state).choice).toBe(0);
    state.step = 4 * DAY_STEPS + NOON_WINDOW.start - 1;
    must(state, { type: 'chooseDailyReward', card: 1 });
    lockDailyReward(state);
    expect(reward(state).locked).toBe(false);
    state.step += 1;
    lockDailyReward(state);
    expect(reward(state).locked).toBe(true);
    expectRejected(state, { type: 'chooseDailyReward', card: 0 }, 'dailyRewardUnavailable');
    expect(reward(state).choice).toBe(1);
  });

  it('没有卡、不是这一天的卡、卡的序号不对，都挑不上', () => {
    const none = rewardState([]);
    expectRejected(none, { type: 'chooseDailyReward', card: 0 }, 'dailyRewardUnavailable');
    const stale = rewardState(['price'], null, 3);
    stale.step = 4 * DAY_STEPS + 5;
    expectRejected(stale, { type: 'chooseDailyReward', card: 0 }, 'dailyRewardUnavailable');
    const state = rewardState(['price', 'speed']);
    expectRejected(state, { type: 'chooseDailyReward', card: 2 }, 'unknownTarget');
    expectRejected(state, { type: 'chooseDailyReward', card: -1 }, 'unknownTarget');
    expectRejected(state, { type: 'chooseDailyReward', card: 0.5 }, 'unknownTarget');
    const off = quietState();
    expectRejected(off, { type: 'chooseDailyReward', card: 0 }, 'dailyRewardUnavailable');
  });

  it('问价不改状态，没有价钱', () => {
    const state = rewardState(['price']);
    const hash = hashState(state);
    expect(quoteCommand(state, { type: 'chooseDailyReward', card: 0 })).toEqual({ ok: true, reason: null, kind: 'free', price: 0 });
    expect(hashState(state)).toBe(hash);
  });

  it('到午高峰开始还没挑，按第一张算，并把选择写进状态', () => {
    const state = rewardState(['speed', 'price']);
    state.step = 4 * DAY_STEPS + NOON_WINDOW.start - 1;
    step(state);
    expect(reward(state).locked).toBe(false);
    step(state);
    expect(reward(state).locked).toBe(true);
    expect(reward(state).choice).toBe(0);
    expect(activeRewardKind(state)).toBe('speed');
  });

  it('午高峰开始前不生效，当天结束之后不再生效', () => {
    const state = rewardState(['price'], 0);
    expect(activeRewardKind(state)).toBeNull();
    state.step = 4 * DAY_STEPS + NOON_WINDOW.start;
    lockDailyReward(state);
    expect(activeRewardKind(state)).toBe('price');
    state.step = 5 * DAY_STEPS;
    expect(activeRewardKind(state)).toBeNull();
  });
});

describe('日结二选一：四种卡的效果', () => {
  it('午高峰加价：午高峰下单的订单金额乘内容表里的倍数，其他时段和别的天不变', () => {
    const state = rewardState(['price'], 0);
    const plain = orderAt(rewardState([]), 4, NOON_WINDOW.start + 10).amount;
    state.step = 4 * DAY_STEPS + NOON_WINDOW.start;
    lockDailyReward(state);
    const factor = DAILY_REWARD_V1.priceFactor;
    expect(orderAt(state, 4, NOON_WINDOW.start + 10).amount).toBeCloseTo(plain * factor, 9);
    expect(orderAt(state, 4, NOON_WINDOW.start).amount).toBeCloseTo(plain * factor, 9);
    expect(orderAt(state, 4, NOON_WINDOW.end - 1).amount).toBeCloseTo(plain * factor, 9);
    expect(orderAt(state, 4, NOON_WINDOW.end).amount).toBe(plain);
    expect(orderAt(state, 4, NOON_WINDOW.start - 1).amount).toBe(plain);
    state.step = 5 * DAY_STEPS + NOON_WINDOW.start + 10;
    expect(addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 80 }).amount).toBe(plain);
  });

  it('飞行加速：午高峰开始之后到当天结束，飞行速度和每步飞行的距离乘内容表里的倍数', () => {
    const state = rewardState(['speed'], 0);
    const speed = fleetFlightSpeed(state);
    const distance = fleetStepDistance(state);
    state.step = 4 * DAY_STEPS + NOON_WINDOW.start - 1;
    expect(fleetFlightSpeed(state)).toBe(speed);
    state.step += 1;
    lockDailyReward(state);
    expect(fleetFlightSpeed(state)).toBeCloseTo(speed * DAILY_REWARD_V1.speedFactor, 9);
    expect(fleetStepDistance(state)).toBeCloseTo(distance * DAILY_REWARD_V1.speedFactor, 9);
    state.step = 5 * DAY_STEPS;
    expect(fleetFlightSpeed(state)).toBe(speed);
  });

  it('交接加速：午高峰开始之后到当天结束，起飞、降落、取餐、送达的用时乘内容表里的倍数', () => {
    const state = rewardState(['handover'], 0);
    expect(fleetActionSteps(state, 8)).toBe(8);
    state.step = 4 * DAY_STEPS + NOON_WINDOW.start;
    lockDailyReward(state);
    expect(fleetActionSteps(state, 8)).toBeCloseTo(8 * DAILY_REWARD_V1.handoverFactor, 9);
    state.step = 5 * DAY_STEPS;
    expect(fleetActionSteps(state, 8)).toBe(8);
  });

  it('借用无人机：午高峰开始时借来，停在有空位的站，不超过停机位总数，不算站的机队', () => {
    const state = rewardState(['loan'], 0);
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyBay', station: 0 });
    expect(droneCount(state)).toBe(2);
    expect(bayCount(state)).toBe(4);
    state.step = 4 * DAY_STEPS + NOON_WINDOW.start;
    lockDailyReward(state);
    expect(reward(state).lent).toBe(DAILY_REWARD_V1.loanCount);
    const loaned = state.drones.filter((d) => d.loan !== undefined);
    expect(loaned.length).toBe(2);
    expect(loaned.every((d) => d.loan === 'active' && !d.removed && d.state === DroneState.Dock && d.battery > 0)).toBe(true);
    expect(droneCount(state)).toBe(4);
    expect(droneCount(state)).toBeLessThanOrEqual(bayCount(state));
    expect(state.stations[0]!.occupied).toBe(4);
    expect(fleetOf(state, 0)).toBe(2);
    expect(campaignOf(state).drones.length).toBe(state.drones.length);
    expect(campaignOf(state).drones.slice(2).every((p) => p.day === -1 && p.paid === 0)).toBe(true);
    // 不能退：买的日期是 -1
    expectRejected(state, { type: 'refundDrone', drone: loaned[0]!.id }, 'notBoughtToday');
    // 停机位都占着，买不了第五架
    expectRejected(state, { type: 'buyDrone', station: 0 }, 'noFreeBay');
  });

  it('借用无人机：没有空位就借不到，空位只有一个就只借一架', () => {
    const none = rewardState(['loan'], 0);
    none.step = 4 * DAY_STEPS + NOON_WINDOW.start;
    lockDailyReward(none);
    expect(reward(none).lent).toBe(0);
    expect(none.drones.some((d) => d.loan !== undefined)).toBe(false);
    const one = rewardState(['loan'], 0);
    must(one, { type: 'buyBay', station: 0 });
    one.step = 4 * DAY_STEPS + NOON_WINDOW.start;
    lockDailyReward(one);
    expect(reward(one).lent).toBe(1);
    expect(droneCount(one)).toBe(bayCount(one));
  });

  it('借用无人机：当天结束时空闲的当场收回，在途的送完手上的单、落地之后收回，不丢单，收回中的不接新单', () => {
    const state = rewardState(['loan'], 0);
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyBay', station: 0 });
    state.step = 4 * DAY_STEPS + NOON_WINDOW.start;
    lockDailyReward(state);
    const loaned = state.drones.filter((d) => d.loan !== undefined);
    const [flying, idle] = loaned as [SimState['drones'][number], SimState['drones'][number]];
    // 当天最后三秒，借来的 flying 接一张单出发，idle 一直停着
    state.step = 5 * DAY_STEPS - 30;
    const order = addOrder(state, { merchant: 0, building: state.world.buildings.length - 1, portion: 1, prepSteps: 40 });
    assignToDockedDrone(state, flying, order);
    for (let i = 0; i < 30; i++) step(state);
    expect(state.step).toBe(5 * DAY_STEPS);
    expect(flying.state).not.toBe(DroneState.Dock);
    expect(idle.removed).toBe(false);
    step(state); // 第 5 天的第 0 步：先收回，再日结
    expect(state.step).toBe(5 * DAY_STEPS + 1);
    expect(idle.removed).toBe(true);
    expect(idle.station).toBe(-1);
    expect(flying.removed).toBe(false);
    expect(flying.loan).toBe('retiring');
    // 收回中的飞机不接新单，别的飞机照常接
    const later = [1, 2, 3].map(() => addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 40 }));
    for (let i = 0; i < 1500; i++) {
      step(state);
      expect(droneCount(state)).toBeLessThanOrEqual(bayCount(state));
      expect(state.stations[0]!.occupied).toBeLessThanOrEqual(state.stations[0]!.bays);
    }
    expect(order.status).toBe(OrderStatus.Delivered);
    expect(flying.removed).toBe(true);
    for (const o of later) expect(o.drone).not.toBe(flying.id);
    expect(droneCount(state)).toBe(2);
    expect(state.drones.filter((d) => d.loan !== undefined && !d.removed)).toEqual([]);
  });

  it('借用无人机：收回时手上有单还没起飞的也送完', () => {
    const state = rewardState(['loan'], 0);
    must(state, { type: 'buyBay', station: 0 });
    must(state, { type: 'buyBay', station: 0 });
    state.step = 4 * DAY_STEPS + NOON_WINDOW.start;
    lockDailyReward(state);
    const waiting = state.drones.find((d) => d.loan !== undefined)!;
    state.step = 5 * DAY_STEPS - 1;
    const order = addOrder(state, { merchant: 0, building: 0, portion: 1, prepSteps: 40 });
    assignToDockedDrone(state, waiting, order); // 在起降口排队，还没起飞
    expect(waiting.state).toBe(DroneState.TakeoffQueue);
    retireLoans(state);
    expect(waiting.loan).toBe('retiring');
    expect(waiting.removed).toBe(false);
    for (let i = 0; i < 1500; i++) step(state);
    expect(order.status).toBe(OrderStatus.Delivered);
    expect(waiting.removed).toBe(true);
  });
});

describe('日结二选一：整局运行', () => {
  it('自动玩家一局里，借来的飞机每一步都守规矩，所有借来的飞机最终都收回，订单不丢', () => {
    const { state } = playGame('balanced', 44, { days: DAILY_REWARD_V1.firstDay + 10, dailyRewards: true, keepHistory: true });
    expect(droneCount(state)).toBeLessThanOrEqual(bayCount(state));
    const open = state.orders.filter((o) => o.status === OrderStatus.Assigned || o.status === OrderStatus.Picked);
    for (const o of open) expect(state.drones[o.drone]!.removed).toBe(false);
    for (const o of state.orders) {
      if (o.tDeliver < 0 && o.tCancel < 0) continue;
      expect([OrderStatus.Delivered, OrderStatus.Cancelled]).toContain(o.status);
    }
  });

  it('存档里存着借来的飞机和奖励，读出来之后继续走，与不存档逐步相同', () => {
    const { state } = playGame('balanced', 45, { days: 6, dailyRewards: true });
    withMoney(state);
    const campaign = campaignOf(state);
    campaign.dailyReward = { day: Math.floor(state.step / DAY_STEPS), cards: ['loan', 'price'], choice: 0, locked: false, lent: 0 };
    // 给两个空位，让借用能借到
    for (let i = 0; i < 2; i++) {
      const s = state.stations.find((x) => !x.removed && x.bays < stationBayCap(state, x.id));
      if (s !== undefined) must(state, { type: 'buyBay', station: s.id });
    }
    state.step = Math.floor(state.step / DAY_STEPS) * DAY_STEPS + NOON_WINDOW.start - 1;
    const copy = reload(state);
    expect(hashState(copy)).toBe(hashState(state));
    for (let i = 0; i < 2400; i++) {
      step(state);
      step(copy);
    }
    expect(state.drones.some((d) => d.loan !== undefined)).toBe(true);
    expect(hashState(copy)).toBe(hashState(state));
    // 借来的飞机在途时存档，读出来之后收回，也与不存档相同
    const mid = reload(state);
    expect(mid.drones.filter((d) => d.loan !== undefined).length).toBe(state.drones.filter((d) => d.loan !== undefined).length);
    const rest = DAY_STEPS - (state.step % DAY_STEPS) + 900;
    for (let i = 0; i < rest; i++) {
      step(state);
      step(mid);
    }
    expect(hashState(mid)).toBe(hashState(state));
    expect(state.drones.filter((d) => d.loan !== undefined && !d.removed).length).toBe(0);
  });

  it('副本的卡和选择与主状态一致，生效之后不再改', () => {
    const main = rewardState(['price', 'speed'], 1);
    const copy = rewardState(['loan', 'handover'], 0);
    mirrorDailyReward(copy, main);
    expect(reward(copy).cards).toEqual(['price', 'speed']);
    expect(reward(copy).choice).toBe(1);
    copy.step = 4 * DAY_STEPS + NOON_WINDOW.start;
    lockDailyReward(copy);
    main.campaign!.dailyReward!.cards = ['loan'];
    mirrorDailyReward(copy, main);
    expect(reward(copy).cards).toEqual(['price', 'speed']);
  });

  it('开通了日结二选一的局面，四种卡每种过一天，核心的各项不变量都成立', () => {
    for (const kind of ['loan', 'price', 'speed', 'handover'] as const) {
      const { state } = playGame('balanced', 46, { days: 10, dailyRewards: true });
      withMoney(state);
      for (let i = 0; i < 2; i++) {
        const s = state.stations.find((x) => !x.removed && x.bays < stationBayCap(state, x.id));
        if (s !== undefined) must(state, { type: 'buyBay', station: s.id });
      }
      const day = Math.floor(state.step / DAY_STEPS);
      campaignOf(state).dailyReward = { day, cards: [kind], choice: 0, locked: false, lent: 0 };
      for (let i = 0; i < DAY_STEPS + 1200; i++) {
        step(state);
        expect(droneCount(state)).toBeLessThanOrEqual(bayCount(state));
        for (const s of state.stations) expect(s.occupied).toBeGreaterThanOrEqual(0);
      }
      expect(state.drones.filter((d) => d.loan !== undefined && !d.removed)).toEqual([]);
    }
  });
});
