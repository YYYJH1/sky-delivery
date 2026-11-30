// 打开页面时的读档：有存档就接着玩，没有就开新的经营模式。
// 读到备份和存档全坏了都要告诉玩家。坏档不删，存档模块已经把它隔离成带时间的副本。
// 读到存档之后结算离开期间的进账：离开的秒数是现在的墙上时间减存档的保存时间，
// 系统时间被调回过去时算成 0，不发放。
// 读到存档之后还要把状态里的效果跟踪全部删掉：日结的效果行里「不购买时」的数来自会话层持有的副本，副本不进存档，读档之后不在，
// 留着跟踪，读档之后的日结就有的写效果行、有的不写。页面载入时从存档读入，导入存档之后页面重新载入，都经过这里。
// 打开页面要显示的提示（读到备份、离线收益、删掉的效果跟踪）由 bootNotes 排成一个列表。
// 不碰 DOM 和系统时钟，时间和存储都由调用方传入。
import { awaySecondsSince } from '../app/index.ts';
import type { CityId } from '../content/cities_v1.ts';
import { STR, fmt } from '../content/strings.zh.ts';
import { FLEET_UPGRADES_V1, createState, dropEffectWatches, settleAway } from '../core/index.ts';
import type { AwayRecord, SimState } from '../core/index.ts';
import { CAREER_SLOTS, DEFAULT_NAMESPACE, careerSlotOptions, citySlotOptions, decodeSaveCode, lastCareerSlot, loadGame, readCareerProgress } from '../save/index.ts';
import type { CareerSlot, KeyValueStore, LoadStatus, SlotOptions } from '../save/index.ts';

export type BootNotice =
  /** 主存档读不出来，换成了备份。savedAt 是备份的保存时间（墙上时间，毫秒）。 */
  | { readonly kind: 'restored'; readonly savedAt: number }
  /** 每一份存档都读不出来，开了新的一局。 */
  | { readonly kind: 'allBad' };

export interface BootResult {
  readonly state: SimState;
  /** 读到的存档所在的步。新开局为 null，表示还没有存过。 */
  readonly savedStep: number | null;
  readonly savedAt?: number;
  readonly notice: BootNotice | null;
  /** 读档的结果，方便界面和测试看是怎么开的局。 */
  readonly status: LoadStatus;
  /** 读到的存档的内容版本与现在的不同。内容表按现在的版本生效，读档照常，界面不需要提示。新开局为 false。 */
  readonly contentChanged: boolean;
  /** 离开期间的进账，已经加进了 state 的余额。没有进账，或者是新开局时为 null。读档的状态变了，调用方要让会话记一次改变。 */
  readonly away: AwayRecord | null;
  /** 读档时从 state 里删掉的效果跟踪有几条（核心的 dropEffectWatches）。存档里没有跟踪，或者是新开局时为 0。读档的状态变了，调用方要让会话记一次改变。 */
  readonly effectsDropped: number;
}

export interface BootOptions {
  /** 新开局的订单种子。 */
  readonly seed: number;
  readonly city?: CityId;
  /** 读档后的页面切换属于当前会话。 */
  readonly fromCheckpoint?: boolean;
  /** 存档的键前缀等，原样传给存档模块。 */
  readonly save?: SlotOptions;
}

/** 新的一局经营模式。 */
export function newCampaign(seed: number, city?: CityId): SimState {
  const state = createState({ mode: 'campaign', seed, city });
  state.equipment.starterSpeedFactor = FLEET_UPGRADES_V1.starterSpeedFactor;
  return state;
}

/** 一个随机的订单种子，随机数由调用方传入。 */
export function randomSeed(random: () => number): number {
  return Math.floor(random() * 2_147_483_647);
}

export async function boot(store: KeyValueStore, wallMs: number, options: BootOptions): Promise<BootResult> {
  const save = options.save ?? (options.city === undefined ? undefined : citySlotOptions(options.city));
  const loaded = await loadGame(store, wallMs, save);
  const state = loaded.state;
  if ((loaded.status === 'ok' || loaded.status === 'restored') && state !== null && state.campaign !== null) {
    const savedAt = loaded.save?.savedAt ?? wallMs;
    const notice: BootNotice | null = loaded.status === 'restored' ? { kind: 'restored', savedAt } : null;
    // 读到的是备份时，离开的时间从备份的保存时间算起，比实际离开的时间长一点，上限照样管用
    const away = options.fromCheckpoint ? null : settleAway(state, awaySecondsSince(savedAt, wallMs));
    const effectsDropped = dropEffectWatches(state);
    return { state, savedStep: state.step, savedAt: loaded.save?.writtenAt ?? savedAt, notice, status: loaded.status, contentChanged: loaded.save?.contentChanged ?? false, away, effectsDropped };
  }
  // 存档里是别的模式的状态，当作读不出来
  const bad = loaded.status === 'corrupt' || loaded.status === 'ok' || loaded.status === 'restored';
  return emptyBoot(options.seed, options.city, loaded.status, bad);
}

function emptyBoot(seed: number, city: CityId | undefined, status: LoadStatus, bad = false): BootResult {
  return {
    state: newCampaign(seed, city),
    savedStep: null,
    notice: bad ? { kind: 'allBad' } : null,
    status,
    contentChanged: false,
    away: null,
    effectsDropped: 0,
  };
}

export interface CityBoot {
  readonly city: CityId;
  readonly slot: CareerSlot;
  readonly booted: BootResult;
  readonly waterTownReached: boolean;
  readonly originalCompleted: boolean;
  /** 元数据读取失败时禁止自动写入，以保留已有经营档。 */
  readonly save: SlotOptions | null;
}

export interface CityArchive {
  readonly state: SimState;
  readonly savedAt: number;
  readonly recovered: boolean;
}

/** 查看可继续的经营档。预览不结算进账，也不改主档或备份。 */
export async function readCityProgress(store: KeyValueStore, city: CityId, namespace?: string): Promise<(CityArchive & { slot: CareerSlot }) | null> {
  const last = await lastCareerSlot(store, city, namespace);
  for (const slot of [last, last === 1 ? 2 : 1] as const) {
    const archive = await readCareerProgress(store, city, slot, namespace);
    if (archive !== null) return { ...archive, slot };
  }
  return null;
}

export async function readCityArchive(store: KeyValueStore, city: CityId, namespace?: string): Promise<SimState | null> {
  try {
    return (await readCityProgress(store, city, namespace))?.state ?? null;
  } catch {
    return null;
  }
}

function endingKey(namespace = DEFAULT_NAMESPACE): string {
  return `${namespace}original-ending`;
}

/** 回退到早期进度以前，记住玩家已获得的地图与挑战入口。 */
export async function rememberOriginalEnding(store: KeyValueStore, namespace?: string): Promise<void> {
  await store.set(endingKey(namespace), '1');
}

export async function originalEndingRemembered(store: KeyValueStore, namespace?: string): Promise<boolean> {
  try {
    return (await store.get(endingKey(namespace))) === '1';
  } catch {
    return false;
  }
}

export async function originalCareerCompleted(store: KeyValueStore, namespace?: string): Promise<boolean> {
  if (await originalEndingRemembered(store, namespace)) return true;
  for (const slot of CAREER_SLOTS) {
    const archive = await readCareerProgress(store, 'original', slot, namespace).catch(() => null);
    if (archive?.state.campaign?.ending != null) return true;
  }
  return false;
}

async function bootCareer(store: KeyValueStore, wallMs: number, seed: number, city: CityId, namespace: string | undefined,
  fromCheckpoint: boolean, requestedSlot?: CareerSlot): Promise<Pick<CityBoot, 'city' | 'slot' | 'booted' | 'save'>> {
  try {
    const slot = requestedSlot ?? await lastCareerSlot(store, city, namespace);
    const save = await careerSlotOptions(store, city, slot, namespace);
    const booted = await boot(store, wallMs, { seed, city, save, fromCheckpoint });
    if (booted.savedStep !== null) return { city, slot, booted, save };
    if (booted.status === 'unavailable') return { city, slot, booted, save: null };

    const other = slot === 1 ? 2 : 1;
    const otherSave = await careerSlotOptions(store, city, other, namespace);
    const alternate = await boot(store, wallMs, { seed, city, save: otherSave });
    if (alternate.savedStep !== null || slot === 2) {
      return { city, slot: other, booted: alternate, save: alternate.status === 'unavailable' ? null : otherSave };
    }
    return { city, slot, booted, save };
  } catch {
    return { city, slot: requestedSlot ?? 1, booted: emptyBoot(seed, city, 'unavailable'), save: null };
  }
}

export async function bootCity(store: KeyValueStore, wallMs: number, seed: number, requested: CityId, namespace?: string,
  fromCheckpoint = false, slot?: CareerSlot): Promise<CityBoot> {
  const candidate = await bootCareer(store, wallMs, seed, requested, namespace, fromCheckpoint, slot);
  const originalCompleted = (requested === 'original' && candidate.booted.state.campaign?.ending != null)
    || await originalCareerCompleted(store, namespace);
  if (requested === 'waterTown') {
    if (candidate.booted.savedStep !== null || originalCompleted) return { ...candidate, waterTownReached: true, originalCompleted };
    const original = await bootCareer(store, wallMs, seed, 'original', namespace, false);
    return { ...original, waterTownReached: false, originalCompleted };
  }
  const waterTownReached = originalCompleted || await readCityArchive(store, 'waterTown', namespace) !== null;
  return { ...candidate, waterTownReached, originalCompleted };
}

function noticeText(notice: BootNotice): string {
  return notice.kind === 'restored' ? fmt(STR.system.saveCorrupt, { savedAt: formatSavedAt(notice.savedAt) }) : STR.system.saveAllBad;
}

/**
 * 打开页面时要显示的提示，每条是完整的一句，按这个顺序：读到备份或存档全坏了，离开期间的进账，删掉了效果跟踪。
 * 有几条就几条，界面把它们接在一起显示。没有要说的时为空数组。
 */
export function bootNotes(result: BootResult): string[] {
  const notes: string[] = [];
  if (result.notice !== null) notes.push(noticeText(result.notice));
  if (result.away !== null) notes.push(fmt(STR.system.awayIncome, { amount: result.away.amount }));
  if (result.effectsDropped > 0) notes.push(STR.system.effectsDropped);
  return notes;
}

export type ImportResult =
  | { readonly ok: true; readonly state: SimState; readonly savedAt: number }
  /** code 是导出码读不出来（写法不对、被改过、复制不全），mode 是读出来了，但里面不是经营模式的状态。 */
  | { readonly ok: false; readonly reason: 'code' | 'mode' };

/**
 * 菜单里粘贴的导出码读成游戏状态。旧版本导出的码照样能读：先迁移再校验，和读存档用同一套。
 * 只读不写。状态原样用于预览，读取并重新载入之后才清除当前会话的效果跟踪。
 */
export async function readImport(code: string): Promise<ImportResult> {
  const parsed = await decodeSaveCode(code);
  if (!parsed.ok) return { ok: false, reason: 'code' };
  if (parsed.state.campaign === null) return { ok: false, reason: 'mode' };
  return { ok: true, state: parsed.state, savedAt: parsed.writtenAt ?? parsed.savedAt };
}

/** 备份的保存时间，写成本地时间 2027-03-05 09:07。词表里「已换成 {时间} 的备份」的 {时间} 填这个。 */
export function formatSavedAt(ms: number): string {
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return STR.savePanel.unknownTime;
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
