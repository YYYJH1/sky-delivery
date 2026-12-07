// 山城谷地四角的中转站：左下角的「新建中转站」价签、选址时每个候选位置上的价签、每座中转站的小卡（充电位的占用，排队，今天补电的次数，当日建的退回）。
// 价格和能不能买都由核心的 quoteCommand 给出，这里只排版：每一行写什么，不能买或不能退时写什么原因。
// 纯函数，不改状态，不碰 DOM。界面每秒最多算十次，所以保持便宜。
import { STR, fmt, stationNumeral } from '../content/strings.zh.ts';
import { chargingAt, quoteCommand, transferStationAt, transferStationCount, transferVisitsToday } from '../core/index.ts';
import type { Command, SimState } from '../core/index.ts';
import { failureContext, failureText } from './reasons.ts';
import { tagFromQuote } from './tags.ts';
import type { TagState } from './tags.ts';

/** 选址时一个空着的候选位置：下标（规则 spots 里的序号），在世界里的位置。 */
export interface TransferSpotOption {
  readonly spot: number;
  readonly x: number;
  readonly y: number;
}

/** 「新建中转站」：价签的状态，选址时每个空位置一个价签，已建几座最多几座。 */
export interface TransferBuildView {
  readonly tag: TagState;
  /** 能进入选址：站数没到上限，并且还有空着的候选位置。 */
  readonly canEnter: boolean;
  readonly spots: readonly TransferSpotOption[];
  readonly count: number;
  readonly limit: number;
}

/**
 * 当日建的中转站可以退：命令和退回的钱取自核心。有飞机在用，或者有飞机在送远途订单、送完要来补电时现在退不了：
 * 这一行变淡，原因写在下面，点了也只是提示原因。
 */
export interface TransferRefund {
  readonly command: Command;
  readonly amount: number;
  readonly text: string;
  readonly dim: boolean;
  /** 现在退不了的原因，能退时为 null。 */
  readonly reason: string | null;
}

/** 一座中转站的小卡。 */
export interface TransferStationCard {
  /** 中转站的编号，状态里 transfer.stations 的下标。 */
  readonly id: number;
  /** 站号，从 1 起，退回的站的编号不回收。 */
  readonly number: number;
  /** 建在第几个候选位置，沙盒里直接给坐标的站没有。 */
  readonly spot: number | null;
  readonly title: string;
  /** 现在几架在补电，充电位一共几个。 */
  readonly charging: number;
  readonly slots: number;
  /** 在旁边排队的飞机数。 */
  readonly queue: number;
  /** 今天接到的补电次数。 */
  readonly visits: number;
  readonly refund: TransferRefund | null;
}

export interface TransferView {
  readonly build: TransferBuildView;
  readonly stations: readonly TransferStationCard[];
}

/** 退回时核心可能给的两个「现在退不了」的原因：小卡上仍然列出退回，只是变淡，并写原因。 */
const WAIT_REASONS: readonly string[] = ['transferBusy', 'transferNeeded'];

/** 这座站的退回一项：能退，或者现在退不了但当天建的（写原因），不是当天建的不列。 */
function refundOf(state: SimState, id: number): TransferRefund | null {
  const command: Command = { type: 'refundTransferStation', station: id };
  const quote = quoteCommand(state, command);
  if (quote.kind !== 'refund') return null;
  const text = fmt(STR.hud.transfer.refund, { refund: quote.price });
  if (quote.ok) return { command, amount: quote.price, text, dim: false, reason: null };
  const code = quote.reason;
  if (code === null || !WAIT_REASONS.includes(code)) return null;
  return { command, amount: quote.price, text, dim: true, reason: failureText(code, failureContext(state, command, code)) };
}

/**
 * 这座城市里中转站的全部界面数据。城市没有玩家能建的中转站，或者中转站所在的片区还没开通时没有。
 * 不看价签有没有开放：价签开放之前整排价签不出现，由部件按 tagsShown 决定。
 */
export function transferView(state: SimState): TransferView | null {
  const campaign = state.campaign;
  const transfer = state.transfer;
  const rules = transfer?.rules;
  if (campaign === null || transfer === undefined || rules === undefined || campaign.districts[rules.district]?.open !== true) return null;
  const spots: TransferSpotOption[] = [];
  rules.spots.forEach((at, spot) => {
    if (transferStationAt(transfer, spot) < 0) spots.push({ spot, x: at.x, y: at.y });
  });
  const count = transferStationCount(transfer);
  // 价签参照第一个空着的位置，没有空位置时参照第一个位置。站数到了上限时，价签的原因写站数已达上限，不写「该位置已有中转站」
  const probe: Command = { type: 'buildTransferStation', spot: spots[0]?.spot ?? 0 };
  const quoted = tagFromQuote(quoteCommand(state, probe), campaign.money);
  const tag: TagState = count >= rules.maxStations && quoted.reason === 'transferSpotTaken' ? { ...quoted, reason: 'transferStationLimit' } : quoted;
  const stations: TransferStationCard[] = [];
  transfer.stations.forEach((station, id) => {
    if (station.removed === true) return;
    stations.push({
      id,
      number: id + 1,
      spot: station.spot ?? null,
      title: fmt(STR.hud.transfer.title, { station: stationNumeral(id + 1) }),
      charging: chargingAt(state, id),
      slots: station.slots,
      queue: station.queue.length,
      visits: transferVisitsToday(state, id),
      refund: refundOf(state, id),
    });
  });
  return {
    build: { tag, canEnter: count < rules.maxStations && spots.length > 0, spots, count, limit: rules.maxStations },
    stations,
  };
}
