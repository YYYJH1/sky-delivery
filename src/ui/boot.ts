// 打开页面时的读档：有存档就接着玩，没有就开新的经营模式。
// 读到备份和存档全坏了都要告诉玩家。坏档不删，存档模块已经把它隔离成带时间的副本。
// 存档是更新的版本写的、这个版本读不了时，也要告诉玩家，开一局不存档的新游戏：往这一档写入会顶掉更新版本写的存档，所以这一局不自动保存（CityBoot.save 为 null）。
// 读到存档之后结算离开期间的进账：离开的秒数是现在的墙上时间减存档的保存时间，
// 系统时间被调回过去时算成 0，不发放。试玩版里已经结束的一局（demo-end.ts）也不发放。
// 读到存档之后还要把状态里的效果跟踪全部删掉：日结的效果行里「不购买时」的数来自会话层持有的副本，副本不进存档，读档之后不在，
// 留着跟踪，读档之后的日结就有的写效果行、有的不写。页面载入时从存档读入，导入存档之后页面重新载入，都经过这里。
// 打开页面要显示的提示（读到备份、离线收益、删掉的效果跟踪）由 bootNotes 排成一个列表。
// 不碰 DOM 和系统时钟，时间和存储都由调用方传入。
import { awaySecondsSince } from '../app/index.ts';
import type { CityId } from '../content/cities_v1.ts';
import { DEMO } from '../content/edition.ts';
import { STR, fmt } from '../content/strings.ts';
import { FLEET_UPGRADES_V1, createState, dropEffectWatches, enableDailyRewards, isOriginalCity, openEarlyDays, settleAway } from '../core/index.ts';
import type { AwayRecord, SimState } from '../core/index.ts';
import { CAREER_SLOTS, DEFAULT_NAMESPACE, careerSlotOptions, citySlotOptions, decodeSaveCode, lastCareerSlot, loadGame, readCareerEvidence } from '../save/index.ts';
import type { CareerSlot, KeyValueStore, LoadStatus, SlotOptions } from '../save/index.ts';
import { demoFinished } from './demo-end.ts';

export type BootNotice =
  /** 主存档读不出来，换成了备份。savedAt 是备份的保存时间（墙上时间，毫秒）。 */
  | { readonly kind: 'restored'; readonly savedAt: number }
  /** 每一份存档都读不出来，开了新的一局。 */
  | { readonly kind: 'allBad' }
  /** 存档是更新的版本写的，这个版本读不了。开了新的一局，这一局不写存档，存档原样留着。 */
  | { readonly kind: 'newerVersion' };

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
  /** 离开期间的进账，已经加进了 state 的余额。没有进账、是新开局，或者试玩版里这一局已经结束时为 null。读档的状态变了，调用方要让会话记一次改变。 */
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

/**
 * 新的一局经营模式。新开的经营档每天日结出两张奖励卡（日结二选一）。读入版本 8 及以前的旧档时，存档迁移也给经营档开通它（save/migrate.ts）。
 * 原城新开的档按开局前几天的规则走（core/campaign/early-days.ts），读进来的旧档不补。
 */
export function newCampaign(seed: number, city?: CityId): SimState {
  const state = createState({ mode: 'campaign', seed, city });
  state.equipment.starterSpeedFactor = FLEET_UPGRADES_V1.starterSpeedFactor;
  enableDailyRewards(state);
  if (isOriginalCity(city)) openEarlyDays(state);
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
    // 试玩版里已经结束的一局停在最后一次日结，离开期间不进账，不然每打开一次钱就多一些
    const away = options.fromCheckpoint || (DEMO && demoFinished(state)) ? null : settleAway(state, awaySecondsSince(savedAt, wallMs));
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
    notice: status === 'newer-version' ? { kind: 'newerVersion' } : bad ? { kind: 'allBad' } : null,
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
  /** 山城可以进了：水乡有过结局，或者山城已有存档。 */
  readonly mountainReached: boolean;
  readonly harborReached: boolean;
  readonly originalCompleted: boolean;
  /** 元数据读取失败，或存档是更新的版本写的时，禁止自动写入，以保留已有经营档。 */
  readonly save: SlotOptions | null;
}

export interface CityArchive {
  readonly state: SimState;
  readonly savedAt: number;
  readonly recovered: boolean;
}

/**
 * 查看这座城有没有玩家到过的经营档。城市开放与否看它。读法见 readCareerEvidence。
 * 它比读档宽。不能用来读档。预览不结算进账，也不改主档或备份。
 */
export async function readCityProgress(store: KeyValueStore, city: CityId, namespace?: string): Promise<(CityArchive & { slot: CareerSlot }) | null> {
  const last = await lastCareerSlot(store, city, namespace);
  for (const slot of [last, last === 1 ? 2 : 1] as const) {
    const archive = await readCareerEvidence(store, city, slot, namespace);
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

/** 前三城各自保留结局标记。 */
function endingKey(city: 'original' | 'waterTown' | 'mountain', namespace = DEFAULT_NAMESPACE): string {
  return `${namespace}${city === 'original' ? 'original-ending' : city === 'waterTown' ? 'water-town-ending' : 'mountain-ending'}`;
}

/** 回退到早期进度以前，记住玩家已获得的城市入口：原城、水乡、山城的结局分别开放下一座城市。 */
export async function rememberCityEnding(store: KeyValueStore, city: 'original' | 'waterTown' | 'mountain', namespace?: string): Promise<void> {
  await store.set(endingKey(city, namespace), '1');
}

export async function cityEndingRemembered(store: KeyValueStore, city: 'original' | 'waterTown' | 'mountain', namespace?: string): Promise<boolean> {
  try {
    return (await store.get(endingKey(city, namespace))) === '1';
  } catch {
    return false;
  }
}

export function rememberOriginalEnding(store: KeyValueStore, namespace?: string): Promise<void> {
  return rememberCityEnding(store, 'original', namespace);
}

export function originalEndingRemembered(store: KeyValueStore, namespace?: string): Promise<boolean> {
  return cityEndingRemembered(store, 'original', namespace);
}

export async function originalCareerCompleted(store: KeyValueStore, namespace?: string): Promise<boolean> {
  if (await originalEndingRemembered(store, namespace)) return true;
  for (const slot of CAREER_SLOTS) {
    const archive = await readCareerEvidence(store, 'original', slot, namespace).catch(() => null);
    if (archive?.state.campaign?.ending != null) return true;
  }
  return false;
}

/** 水乡有过结局：记过结局，或者水乡任一经营档的存档里有结局。山城据此开放。 */
export async function waterTownCareerCompleted(store: KeyValueStore, namespace?: string): Promise<boolean> {
  return finishedCareer(store, 'waterTown', namespace);
}

async function finishedCareer(store: KeyValueStore, city: 'waterTown' | 'mountain', namespace?: string): Promise<boolean> {
  if (await cityEndingRemembered(store, city, namespace)) return true;
  for (const slot of CAREER_SLOTS) {
    const archive = await readCareerEvidence(store, city, slot, namespace).catch(() => null);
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
    if (booted.status === 'unavailable' || booted.status === 'newer-version') return { city, slot, booted, save: null };

    const other = slot === 1 ? 2 : 1;
    const otherSave = await careerSlotOptions(store, city, other, namespace);
    const alternate = await boot(store, wallMs, { seed, city, save: otherSave });
    if (alternate.savedStep !== null || slot === 2) {
      return { city, slot: other, booted: alternate, save: alternate.status === 'unavailable' || alternate.status === 'newer-version' ? null : otherSave };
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
  // 两局任一局完成山城就开放滨海。已导入的滨海档仍可独立续玩。
  const harborReached = (requested === 'mountain' && candidate.booted.state.campaign?.ending != null)
    || (requested === 'harbor' && candidate.booted.savedStep !== null)
    || await finishedCareer(store, 'mountain', namespace)
    || await readCityArchive(store, 'harbor', namespace) !== null;
  if (requested === 'harbor') {
    if (harborReached) return { ...candidate, waterTownReached: true, mountainReached: true, harborReached, originalCompleted };
    return bootCity(store, wallMs, seed, 'mountain', namespace);
  }
  if (requested === 'mountain') {
    const waterCompleted = await waterTownCareerCompleted(store, namespace);
    if (candidate.booted.savedStep !== null || waterCompleted || harborReached) {
      return { ...candidate, waterTownReached: true, mountainReached: true, harborReached, originalCompleted };
    }
    // 水乡还没有结局，进不了山城：改进水乡，水乡也进不了时进原城
    const fallback = await bootCity(store, wallMs, seed, 'waterTown', namespace, false, slot);
    return { ...fallback, mountainReached: false };
  }
  if (requested === 'waterTown') {
    const mountainReached = harborReached || candidate.booted.state.campaign?.ending != null || await mountainArchiveReached(store, namespace);
    if (candidate.booted.savedStep !== null || originalCompleted || harborReached) return { ...candidate, waterTownReached: true, mountainReached, harborReached, originalCompleted };
    const original = await bootCareer(store, wallMs, seed, 'original', namespace, false);
    return { ...original, waterTownReached: false, mountainReached: false, harborReached, originalCompleted };
  }
  const waterTownReached = harborReached || originalCompleted || await readCityArchive(store, 'waterTown', namespace) !== null;
  const mountainReached = harborReached || await waterTownCareerCompleted(store, namespace) || await mountainArchiveReached(store, namespace);
  return { ...candidate, waterTownReached, mountainReached, harborReached, originalCompleted };
}

/** 山城可以经营：水乡有过结局，或者山城已经有存档。地图册里山城的卡和谷地夜市用同一个条件。 */
export async function mountainCareerReached(store: KeyValueStore, namespace?: string): Promise<boolean> {
  return await waterTownCareerCompleted(store, namespace) || await mountainArchiveReached(store, namespace)
    || await cityEndingRemembered(store, 'mountain', namespace) || await readCityArchive(store, 'harbor', namespace) !== null;
}

/** 山城已经有存档：玩家进过山城。 */
async function mountainArchiveReached(store: KeyValueStore, namespace?: string): Promise<boolean> {
  return await readCityArchive(store, 'mountain', namespace) !== null;
}

function noticeText(notice: BootNotice): string {
  switch (notice.kind) {
    case 'restored':
      return fmt(STR.system.saveCorrupt, { savedAt: formatSavedAt(notice.savedAt) });
    case 'newerVersion':
      return STR.system.saveNewerVersion;
    case 'allBad':
      return STR.system.saveAllBad;
  }
}

/**
 * 打开页面时要显示的提示，每条是完整的一句，按这个顺序：读到备份、存档全坏了或存档来自更新的版本，离开期间的进账，删掉了效果跟踪。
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
  /**
   * code 是导出码读不出来（写法不对、被改过、复制不全）。
   * newer 是导出码本身没问题。存档由更新的版本写成，这个版本读不了。
   * mode 是读出来了。里面的状态不属于经营模式。
   */
  | { readonly ok: false; readonly reason: 'code' | 'newer' | 'mode' };

/**
 * 菜单里粘贴的导出码读成游戏状态。旧版本导出的码照样能读：先迁移再校验，和读存档用同一套。
 * 只读不写。状态原样用于预览，读取并重新载入之后才清除当前会话的效果跟踪。
 */
export async function readImport(code: string): Promise<ImportResult> {
  const parsed = await decodeSaveCode(code);
  if (!parsed.ok) return { ok: false, reason: parsed.reason.code === 'newer-version' ? 'newer' : 'code' };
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
