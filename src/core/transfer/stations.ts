// 充电站：给状态加上充电站，数站和充电位，飞机到站时排队或开始充电，空出充电位时放行排队的飞机。
// 飞机充电时的飞行和充电在 systems/drones.ts 的状态机里，路线的选择在 transfer/plan.ts。
import { DAY_STEPS, DroneState } from '../constants.ts';
import type { Drone, SimState } from '../types.ts';
import type { TransferRules, TransferSpot, TransferState, TransferStation } from './types.ts';

/** 沙盒和测试里直接给的充电站：位置和充电位数。 */
export interface TransferSpec {
  stations: readonly { x: number; y: number; slots?: number }[];
  /** 玩家建站的规则。不给时玩家不能增减充电站。 */
  rules?: TransferRules;
}

/** 缺省的充电位数。 */
export const DEFAULT_TRANSFER_SLOTS = 2;

function checkedSpot(spot: TransferSpot): TransferSpot {
  if (!Number.isFinite(spot.x) || !Number.isFinite(spot.y)) throw new RangeError('a transfer spot needs finite coordinates');
  return { x: spot.x, y: spot.y };
}

/** 检查并复制一份建站规则：价格不小于 0，充电位和站数上限不小于 1，候选位置不少于 1 处。 */
export function checkedTransferRules(rules: TransferRules): TransferRules {
  if (!Number.isInteger(rules.district) || rules.district < 0) throw new RangeError('the transfer district must be a non-negative integer');
  if (!Number.isInteger(rules.price) || rules.price < 0) throw new RangeError('the transfer price must be a non-negative integer');
  if (!Number.isInteger(rules.slots) || rules.slots < 1) throw new RangeError('a transfer station needs at least one charging slot');
  if (!Number.isInteger(rules.maxStations) || rules.maxStations < 1) throw new RangeError('at least one transfer station must be allowed');
  if (rules.spots.length === 0) throw new RangeError('at least one transfer spot is needed');
  return { district: rules.district, spots: rules.spots.map(checkedSpot), price: rules.price, slots: rules.slots, maxStations: rules.maxStations };
}

/**
 * 给一个状态加上充电站。加上之后状态里才有 transfer 字段。没有加过的状态不带这个字段，哈希和存档里都没有它。
 * 加过但是一座站也没有（没有建过）时，状态的行为和没有加过相同，哈希也相同。
 */
export function attachTransfers(state: SimState, spec: TransferSpec): TransferState {
  if (state.transfer !== undefined) throw new Error('the state already has transfer stations');
  const stations: TransferStation[] = spec.stations.map((s, id) => {
    const slots = s.slots ?? DEFAULT_TRANSFER_SLOTS;
    if (!Number.isInteger(slots) || slots < 1) throw new RangeError('a transfer station needs at least one charging slot');
    checkedSpot(s);
    return { id, x: s.x, y: s.y, slots, queue: [] };
  });
  const transfer: TransferState = { stations, ...(spec.rules === undefined ? {} : { rules: checkedTransferRules(spec.rules) }) };
  state.transfer = transfer;
  return transfer;
}

/** 没有退回的充电站数。 */
export function transferStationCount(transfer: TransferState): number {
  let n = 0;
  for (const s of transfer.stations) if (s.removed !== true) n++;
  return n;
}

/** 候选位置 spot 上的充电站的编号，没有为 -1。 */
export function transferStationAt(transfer: TransferState, spot: number): number {
  return transfer.stations.findIndex((s) => s.removed !== true && s.spot === spot);
}

/** 这座充电站正在充电的飞机数。 */
export function chargingAt(state: SimState, station: number): number {
  let n = 0;
  for (const d of state.drones) if (!d.removed && d.state === DroneState.Charge && d.transfer === station) n++;
  return n;
}

/** 正在飞往、在旁边排队、正在这座充电站充电的飞机数。退回充电站之前要没有。 */
export function transferUsers(state: SimState, station: number): number {
  let n = 0;
  for (const d of state.drones) if (!d.removed && d.transfer === station) n++;
  return n;
}

/** 这座充电站今天接到的充电次数：飞机飞到一次算一次。没有记录，或者记录是前一天的，就是 0。 */
export function transferVisitsToday(state: SimState, station: number): number {
  const visits = state.transfer?.stations[station]?.visits;
  return visits !== undefined && visits.day === Math.floor(state.step / DAY_STEPS) ? visits.count : 0;
}

/**
 * 空出来的充电位放给排队的飞机，先到先办。每步在飞机阶段的开头做一次，所以这一步里腾出来的位置，下一步才轮到排队的飞机。
 */
export function grantTransferSlots(state: SimState): void {
  const transfer = state.transfer;
  if (transfer === undefined) return;
  for (const t of transfer.stations) {
    if (t.removed === true || t.queue.length === 0) continue;
    let free = t.slots - chargingAt(state, t.id);
    while (free > 0 && t.queue.length > 0) {
      const d = state.drones[t.queue.shift() as number] as Drone;
      d.state = DroneState.Charge;
      free -= 1;
    }
  }
}

/**
 * 飞机飞到了充电站：有空着的充电位并且没有人在排队，就占一个开始充电，否则在旁边落地，排到队尾。落地之后不耗电。
 * t 是到达的时刻（本步结束时即下一步）。
 */
export function arriveAtTransfer(state: SimState, d: Drone, t: number): void {
  const transfer = state.transfer as TransferState;
  const station = transfer.stations[d.transfer as number] as TransferStation;
  const day = Math.floor(state.step / DAY_STEPS);
  if (station.visits === undefined || station.visits.day !== day) station.visits = { day, count: 1 };
  else station.visits.count += 1;
  if (station.queue.length === 0 && chargingAt(state, station.id) < station.slots) {
    d.state = DroneState.Charge;
    return;
  }
  d.state = DroneState.TransferQueue;
  d.queuedAt = t;
  station.queue.push(d.id);
}
