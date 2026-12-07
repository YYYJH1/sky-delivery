// 日结二选一：每天日结时出两张奖励卡，玩家挑一张，到第二天午高峰开始时生效，效果管到这一天结束。
// 午高峰开始之前可以改选，到了午高峰还没挑就按第一张算，所以开着不管的局也照样拿到奖励。四种卡：
// loan 借用无人机：多出几架，停在有空停机位的站，当天结束时收回，在途的送完手上的单、落地之后收走
// price 午高峰加价：午高峰下单的订单金额乘 DAILY_REWARD_V1.priceFactor
// speed 飞行加速：飞行速度乘 DAILY_REWARD_V1.speedFactor
// handover 交接加速：起飞、降落、取餐、送达的用时乘 DAILY_REWARD_V1.handoverFactor
// 出哪两张只由局面和种子、日期决定：出不了的卡不出（借用卡要有空停机位，机队也不能太小），其余的卡用由种子和日期派生的随机数抽，
// 不消耗也不改动状态里的任何一条随机数流（订单、派单、业务），所以出卡不改变订单序列。
// 效果的读数在 daily-reward-effects.ts，下单、飞行、起降动作和派单每步都要问。
// 没有开通这项内容的状态（campaign.dailyReward 缺省）整个都不起作用，逐步结果与没有这项内容时完全相同。
import { DAILY_REWARD_KINDS, DAILY_REWARD_V1 } from '../../content/daily_reward_v1.ts';
import type { DailyRewardKind } from '../../content/daily_reward_v1.ts';
import { DAY_STEPS, DroneState, NOON_WINDOW } from '../constants.ts';
import { fleetBatteryCapacity } from '../equipment.ts';
import { droneBayUnits } from '../fleet-kinds.ts';
import { createRng, nextInt } from '../rng.ts';
import { removeLoaned } from '../systems/drones.ts';
import { dayOf } from '../systems/schedule.ts';
import { bayCount, inboundTo } from '../systems/stations.ts';
import type { CampaignState, DailyReward, PeakRecord, SimState, Station } from '../types.ts';

/** 开通这项内容：新开的经营档调用，读入旧档时的存档迁移写下同样的初始值（save/migrate.ts）。已经开通的不动。沙盒模式没有这项内容。 */
export function enableDailyRewards(state: SimState): void {
  const campaign = state.campaign;
  if (campaign === null || campaign.dailyReward !== undefined) return;
  campaign.dailyReward = { day: -1, cards: [], choice: null, locked: true, lent: 0 };
}

/** 自己的机队：没有退回、不是借来的飞机。 */
function ownFleet(state: SimState): number {
  let n = 0;
  for (const d of state.drones) if (!d.removed && d.loan === undefined) n += 1;
  return n;
}

/**
 * 一种卡现在出不出得了。借用卡要全城的停机位比无人机多出至少 loanCount 个（和买无人机的命令是同一条规矩，借来的飞机也算在无人机总数里），
 * 并且自己的机队不少于 loanMinFleet 架。具体停在哪座站，午高峰开始时再按当时的空位定。其余的卡总是出得了。
 */
export function rewardAvailable(state: SimState, kind: DailyRewardKind): boolean {
  if (state.campaign === null) return false;
  if (kind !== 'loan') return true;
  return bayCount(state) - droneBayUnits(state) >= DAILY_REWARD_V1.loanCount && ownFleet(state) >= DAILY_REWARD_V1.loanMinFleet;
}

/**
 * 日结时出卡：现在出得了的卡里，用由种子和日期派生的随机数抽两张，按抽出的先后排。出得了的不到两张就有几张出几张。
 * day 是刚做完日结的那一天。还没到内容表里的起始日，或者没有开通这项内容时什么也不做。
 * 卡管第二天（day + 1），玩家可以在第二天午高峰开始之前挑选和改选。
 */
export function offerDailyReward(state: SimState, day: number): void {
  const campaign = state.campaign;
  if (campaign === null || campaign.dailyReward === undefined || day < DAILY_REWARD_V1.firstDay) return;
  const eligible = DAILY_REWARD_KINDS.filter((kind) => rewardAvailable(state, kind));
  const rng = createRng(state.config.seed ^ Math.imul(day + 1, 770081));
  const cards: DailyRewardKind[] = [];
  while (cards.length < 2 && eligible.length > 0) {
    cards.push(eligible.splice(nextInt(rng, eligible.length), 1)[0] as DailyRewardKind);
  }
  campaign.dailyReward = { day: day + 1, cards, choice: null, locked: false, lent: 0 };
}

/** 一座站现在有没有空着的停机位：占用数加预约降落数小于停机位数。 */
function hasRoom(state: SimState, station: Station): boolean {
  return !station.removed && station.occupied + inboundTo(state, station.id) < station.bays;
}

/**
 * 借来的无人机停在哪座站：有空停机位的站里，昨天每架无人机放行起飞的架次最多的站，也就是最忙的站，相同取编号小的。
 * 借来的飞机也算在站的无人机里，所以第二架会去下一个最忙的站，除非这座站仍然最忙。没有昨天的记录时都是 0，取编号最小的。
 */
function loanStation(state: SimState, yesterday: readonly PeakRecord[]): Station | null {
  let best: Station | null = null;
  let bestLoad = -1;
  for (const station of state.stations) {
    if (!hasRoom(state, station)) continue;
    let sorties = 0;
    for (const record of yesterday) sorties += record.stations.find((r) => r.station === station.id)?.sorties ?? 0;
    let drones = 0;
    for (const d of state.drones) if (!d.removed && d.home === station.id) drones += 1;
    const load = sorties / Math.max(1, drones);
    if (load > bestLoad) {
      best = station;
      bestLoad = load;
    }
  }
  return best;
}

/** 借来最多 count 架无人机，停满电，返回借到几架。借来的飞机不进购买记录里能退的部分（日期记 -1，和开局自带的一样）。 */
function lendDrones(state: SimState, count: number): number {
  const campaign = state.campaign as CampaignState;
  const yesterday = campaign.peaks.filter((p) => p.day === dayOf(state.step) - 1);
  let lent = 0;
  for (let i = 0; i < count; i++) {
    // 全城的无人机总数不能超过停机位总数，和买无人机的命令是同一条规矩
    if (droneBayUnits(state) >= bayCount(state)) break;
    const station = loanStation(state, yesterday);
    if (station === null) break;
    state.drones.push({
      id: state.drones.length,
      x: station.x,
      y: station.y,
      battery: fleetBatteryCapacity(state),
      home: station.id,
      state: DroneState.Dock,
      station: station.id,
      route: [],
      onboard: [],
      load: 0,
      tx: 0,
      ty: 0,
      tEnd: 0,
      returning: false,
      target: -1,
      queuedAt: 0,
      stranded: false,
      departed: -1,
      removed: false,
      reserve: undefined,
      transfer: undefined,
      farTrip: undefined,
      loan: 'active',
    });
    campaign.drones.push({ day: -1, paid: 0 });
    station.occupied += 1;
    lent += 1;
  }
  return lent;
}

/**
 * 午高峰开始时让这一天的奖励生效：还没挑就按第一张算，并把选择写进状态。选择从这一刻起不能再改。
 * 借用卡在这一刻借来无人机。每步都问一遍也行：没有开通、已经生效、不是这一天的奖励，都什么也不做。
 */
export function lockDailyReward(state: SimState): void {
  const reward = state.campaign?.dailyReward;
  if (reward === undefined || reward.locked || reward.day !== dayOf(state.step)) return;
  if (state.step % DAY_STEPS < NOON_WINDOW.start) return;
  reward.locked = true;
  if (reward.cards.length === 0) return;
  reward.choice ??= 0;
  if (reward.cards[reward.choice] === 'loan') reward.lent = lendDrones(state, DAILY_REWARD_V1.loanCount);
}

/**
 * 一天结束时收回借来的无人机。停在停机位上没有任务的当场收走，其余的标为收回中：不再接新单，
 * 送完手上的单，飞回站、落地之后收走（systems/drones.ts），所以不丢单。日结之前调用。
 */
export function retireLoans(state: SimState): void {
  for (const d of state.drones) {
    if (d.removed || d.loan !== 'active') continue;
    d.loan = 'retiring';
    if (d.state === DroneState.Dock && d.route.length === 0) removeLoaned(state, d);
  }
}

/** 玩家现在能不能改选：有卡、没生效、是这一天的卡。 */
export function canChooseReward(state: SimState): boolean {
  const reward = state.campaign?.dailyReward;
  return reward !== undefined && !reward.locked && reward.day === dayOf(state.step) && reward.cards.length > 0;
}

/** 玩家选第 card 张卡。返回选没选上：没有这组卡、已经生效（午高峰开始之后）、不是这一天的卡、没有这张卡，都选不上。 */
export function chooseRewardCard(state: SimState, card: number): boolean {
  const reward = state.campaign?.dailyReward;
  if (reward === undefined || !canChooseReward(state)) return false;
  if (!Number.isInteger(card) || card < 0 || card >= reward.cards.length) return false;
  reward.choice = card;
  return true;
}

/** 这一天的奖励里，现在算作选中的是第几张：已经选了就是选的那张，没选就是第一张（午高峰开始时按它算）。没有卡为 null。 */
export function selectedRewardIndex(reward: DailyReward): number | null {
  if (reward.cards.length === 0) return null;
  return reward.choice ?? 0;
}

/**
 * 效果记录里不购买的副本也会日结、出卡，局面不同时（买了停机位、起降口，空位和机队就不同）出的卡会和主状态不一样。
 * 副本里的卡和选择改成与主状态相同，对照才只差那一笔购买。奖励已经生效之后不再改：借来的无人机仍按副本自己的空位借。
 */
export function mirrorDailyReward(copy: SimState, main: SimState): void {
  const mine = main.campaign?.dailyReward;
  const theirs = copy.campaign?.dailyReward;
  if (mine === undefined || theirs === undefined || theirs.locked) return;
  theirs.day = mine.day;
  theirs.cards = [...mine.cards];
  theirs.choice = mine.choice;
}
