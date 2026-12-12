// 山城谷地环路上的车库：左下角的「新建车库」价签、选址时每个路口上的价签、每座车库的小卡（买车、退车、退站、派单方式）。
// 价格和能不能买都由核心的 quoteCommand 给出，这里只排版：每一行写什么，不能买时写什么原因。
// 纯函数，不改状态，不碰 DOM。界面每秒最多算十次，所以保持便宜。
import type { CityId } from '../content/cities_v1.ts';
import { STR, fmt, stationNumeral } from '../content/strings.zh.ts';
import { clockText } from './schedule.ts';
import { DAY_STEPS, dayOf, peakRecord, groundDuty, groundStationAt, groundStationCount, quoteCommand, vehiclesOf } from '../core/index.ts';
import type { Command, GroundDispatchMode, GroundVehicle, SimState } from '../core/index.ts';
import { failureContext, failureText } from './reasons.ts';
import { tagFromQuote } from './tags.ts';
import type { TagState } from './tags.ts';

/** 选址时环路上的一个路口：编号，在世界里的位置，现在能不能在这里建站。 */
export interface GroundNodeOption {
  readonly node: number;
  readonly x: number;
  readonly y: number;
  /** 路口上已经有车库，不能再建。 */
  readonly taken: boolean;
}

/** 「新建车库」：价签的状态，选址时每个路口一个价签，已建几座、最多几座。 */
export interface GroundBuildView {
  readonly tag: TagState;
  /** 能进入选址：站数没到上限，并且还有空着的路口。 */
  readonly canEnter: boolean;
  readonly nodes: readonly GroundNodeOption[];
  readonly count: number;
  readonly limit: number;
}

/** 小卡里「买一辆车」一项：价签上的文字，钱不够时变淡，不是钱的原因不能买时写原因，下面一行是车的说明。 */
export interface GroundBuyLine {
  readonly text: string;
  readonly dim: boolean;
  readonly reason: string | null;
  readonly spec: string;
}

/** 当天买的东西可以退：退车或者退站，命令和退回的钱取自核心。 */
export interface GroundRefund {
  readonly what: 'vehicle' | 'station';
  readonly command: Command;
  readonly amount: number;
  readonly text: string;
}

/** 一座车库的小卡。 */
export interface GroundStationCard {
  /** 车库的编号，状态里 ground.stations 的下标。 */
  readonly id: number;
  /** 站号，从 1 起，退回的站的编号不回收。 */
  readonly number: number;
  readonly node: number;
  readonly title: string;
  readonly vehicles: number;
  readonly slots: number;
  readonly buy: GroundBuyLine;
  /** 能退的项，先车后站，和站点小卡里先飞机后站的顺序一致。 */
  readonly refunds: readonly GroundRefund[];
}

/** 派单方式的一个选项：值和名称，名称按城市取（见 groundModeLabels）。 */
export interface GroundModeOption {
  readonly mode: GroundDispatchMode;
  readonly label: string;
}

export interface GroundView {
  readonly shift: { title: string; counts: string; hint: string; previous: string | null } | null;
  readonly build: GroundBuildView;
  readonly stations: readonly GroundStationCard[];
  /** 现在的派单方式。 */
  readonly mode: GroundDispatchMode;
  readonly modes: readonly GroundModeOption[];
}

/**
 * 派单方式两个选项的名称，按城市取。山城的限飞区是夜市，取谷地夜市的词表（限飞时只接夜市内订单），
 * 别的城市取广场地面配送的词表（限飞时只接广场内订单）。两张词表的写法一样，只有限飞区的名称不同。
 */
export function groundModeLabels(city: CityId | undefined): Readonly<Record<GroundDispatchMode, string>> {
  return city === 'mountain' ? STR.challenge.valleyNight.modes : STR.challenge.plazaGround.modes;
}

const MODE_ORDER: readonly GroundDispatchMode[] = ['eta', 'reserveDuringRestriction'];

/** 价签状态里不是钱的原因：钱不够只变淡，不写原因。 */
function nonMoneyReason(state: SimState, command: Command, tag: TagState): string | null {
  if (tag.ok || tag.reason === null || tag.reason === 'notEnoughMoney') return null;
  return failureText(tag.reason, failureContext(state, command, tag.reason));
}

/**
 * 这座城市里车库的全部界面数据。城市没有玩家能建的车库，或者车库所在的片区还没开通时没有。
 * 不看价签有没有开放：价签开放之前整排价签不出现，由部件按 tagsShown 决定。
 */
export function groundView(state: SimState): GroundView | null {
  const campaign = state.campaign;
  const ground = state.ground;
  const rules = ground?.rules;
  if (campaign === null || ground === undefined || rules === undefined || campaign.districts[rules.district]?.open !== true) return null;
  const money = campaign.money;
  const count = groundStationCount(ground);
  const nodes: GroundNodeOption[] = rules.stationNodes.flatMap((node) => {
    const at = ground.network.nodes[node];
    return at === undefined ? [] : [{ node, x: at.x, y: at.y, taken: groundStationAt(ground, node) >= 0 }];
  });
  const free = nodes.filter((option) => !option.taken);
  // 价签参照第一个空着的路口，没有空路口时参照第一个路口，报「该路口已有车库」
  const probe: Command = { type: 'buildGroundStation', node: (free[0] ?? nodes[0])?.node ?? 0 };
  const tag = tagFromQuote(quoteCommand(state, probe), money);
  const stations: GroundStationCard[] = [];
  ground.stations.forEach((station, id) => {
    if (station.removed === true) return;
    const buyCommand: Command = { type: 'buyVehicle', station: id };
    const buyTag = tagFromQuote(quoteCommand(state, buyCommand), money);
    const refunds: GroundRefund[] = [];
    // 最近买的一辆能退的车，和站点小卡里先退飞机的做法一样
    for (let i = ground.vehicles.length - 1; i >= 0; i--) {
      const vehicle = ground.vehicles[i] as GroundVehicle;
      if (vehicle.removed === true || vehicle.home !== id) continue;
      const command: Command = { type: 'refundVehicle', vehicle: vehicle.id };
      const quote = quoteCommand(state, command);
      if (quote.ok) {
        refunds.push({ what: 'vehicle', command, amount: quote.price, text: fmt(STR.hud.ground.refundVehicle, { refund: quote.price }) });
        break;
      }
    }
    const stationRefund: Command = { type: 'refundGroundStation', station: id };
    const quote = quoteCommand(state, stationRefund);
    if (quote.ok) refunds.push({ what: 'station', command: stationRefund, amount: quote.price, text: fmt(STR.hud.ground.refundStation, { refund: quote.price }) });
    stations.push({
      id,
      number: id + 1,
      node: station.node,
      title: fmt(STR.hud.ground.title, { station: stationNumeral(id + 1) }),
      vehicles: vehiclesOf(ground, id),
      slots: rules.vehicleSlots,
      buy: {
        text: fmt(STR.hud.ground.buyVehicle, { price: buyTag.price }),
        dim: buyTag.dim,
        reason: nonMoneyReason(state, buyCommand, buyTag),
        spec: fmt(STR.hud.ground.vehicleSpec, { capacity: rules.vehicleCapacity }),
      },
      refunds,
    });
  });
  const labels = groundModeLabels(state.config.city);
  const duty = groundDuty(state);
  const text = STR.staff.nightShift;
  const last = duty ? peakRecord(state, dayOf(state.step) - 1, 'evening')?.nightReview : undefined;
  const rate = ({ onTime, total }: { onTime: number; total: number }) => total ? `${onTime}/${total}` : STR.operatingWeek.empty;
  return {
    shift: duty && {
      title: fmt(text.shift, { start: clockText(duty.start % DAY_STEPS), end: clockText(duty.end % DAY_STEPS) }),
      counts: fmt(text.counts, { idle: duty.idle, total: duty.total, waiting: duty.waiting }),
      previous: last ? fmt(text.previous, { market: rate(last.market), outside: rate(last.outside) }) : null,
      hint: !duty.active ? text.early : duty.mode === 'eta' ? text.shared : text.reserved,
    },
    build: { tag, canEnter: count < rules.maxStations && free.length > 0, nodes: free, count, limit: rules.maxStations },
    stations,
    mode: ground.mode,
    modes: MODE_ORDER.map((mode) => ({ mode, label: labels[mode] })),
  };
}
