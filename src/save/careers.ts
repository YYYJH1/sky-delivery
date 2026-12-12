// 每座城的两个经营档。旧版的主档、备份及手动档仍归第一份经营档。
import type { CityId, SimState } from '../core/index.ts';
import { CHECKPOINT_NAME_LIMIT, CHECKPOINT_SLOTS } from './checkpoints.ts';
import { parseStoredSave } from './code.ts';
import { DEFAULT_NAMESPACE, SLOTS, citySlotOptions, saveGame, slotKey } from './slots.ts';
import type { SlotOptions } from './slots.ts';
import { StoreError } from './store.ts';
import type { KeyValueStore } from './store.ts';
import { isRecord } from './validate.ts';

export const CAREER_SLOTS = [1, 2] as const;
export type CareerSlot = (typeof CAREER_SLOTS)[number];

export interface CareerSummary {
  readonly slot: CareerSlot;
  /** 界面为未命名的档位显示本地化的默认名称。 */
  readonly name: string;
  readonly occupied: boolean;
  readonly damaged: boolean;
  /** 读档会得到 newer-version。这一档的存档由更新的版本写成。这个版本既读不了也不能往里写，所以没有进度可看。 */
  readonly newer: boolean;
  readonly step: number | null;
  readonly savedAt: number | null;
}

export interface CareerCatalog {
  readonly last: CareerSlot;
  /** 改名与新开局均核对玩家看到的这份档位记录。 */
  readonly token: string | null;
  readonly slots: readonly CareerSummary[];
}

export interface CareerProgress {
  readonly state: SimState;
  readonly savedAt: number;
  readonly recovered: boolean;
}

export interface StartCareerOptions {
  readonly savedAt: number;
  readonly expectedToken: string | null;
  readonly replace?: boolean;
  readonly name?: string;
}

export class CareerError extends Error {
  readonly kind: 'conflict' | 'occupied' | 'invalid' | 'newer';

  constructor(kind: CareerError['kind'], message: string) {
    super(message);
    this.name = 'CareerError';
    this.kind = kind;
  }
}

interface CareerEntry {
  readonly generation: number;
  readonly name: string;
}

interface StoredCatalog {
  readonly last: CareerSlot;
  readonly slots: readonly [CareerEntry, CareerEntry];
}

const EMPTY_ENTRY: CareerEntry = { name: '', generation: 0 };
const EMPTY_CATALOG: StoredCatalog = { last: 1, slots: [EMPTY_ENTRY, EMPTY_ENTRY] };
const MANUAL_KEYS = [...CHECKPOINT_SLOTS, 'undo'].map((key) => `checkpoint.${key}`);

function careerName(name: string): string {
  return Array.from(name.replace(/\s+/g, ' ').trim()).slice(0, CHECKPOINT_NAME_LIMIT).join('').trimEnd();
}

function parseEntry(value: unknown): CareerEntry | null {
  if (!isRecord(value) || typeof value.generation !== 'number' || !Number.isSafeInteger(value.generation) || value.generation < 0 ||
      typeof value.name !== 'string' || value.name.length > CHECKPOINT_NAME_LIMIT * 2 || careerName(value.name) !== value.name) return null;
  return { generation: value.generation, name: value.name };
}

function parseCatalog(raw: string | null): StoredCatalog {
  if (raw === null) return EMPTY_CATALOG;
  try {
    if (raw.length <= 1024) {
      const value: unknown = JSON.parse(raw);
      if (isRecord(value) && (value.last === 1 || value.last === 2) && Array.isArray(value.slots) && value.slots.length === 2) {
        const first = parseEntry(value.slots[0]);
        const second = parseEntry(value.slots[1]);
        if (first !== null && second !== null) return { last: value.last, slots: [first, second] };
      }
    }
  } catch {
    // 破损的目录不能被默认为空档，否则下一次写入会丢失档位指向。
  }
  throw new CareerError('invalid', 'invalid career catalog');
}

function catalogKey(city: CityId, namespace?: string): string {
  return `${citySlotOptions(city, namespace).namespace ?? DEFAULT_NAMESPACE}careers`;
}

function scopedOptions(city: CityId, slot: CareerSlot, generation: number, namespace?: string): SlotOptions {
  const base = citySlotOptions(city, namespace);
  if (slot === 1 && generation === 0) return base;
  const suffix = generation === 0 ? '' : `run-${generation}.`;
  return { ...base, namespace: `${base.namespace ?? DEFAULT_NAMESPACE}career.${slot}.${suffix}` };
}

export async function lastCareerSlot(store: KeyValueStore, city: CityId, namespace?: string): Promise<CareerSlot> {
  return parseCatalog(await store.get(catalogKey(city, namespace))).last;
}

export async function careerSlotOptions(store: KeyValueStore, city: CityId, slot: CareerSlot, namespace?: string): Promise<SlotOptions> {
  const catalog = parseCatalog(await store.get(catalogKey(city, namespace)));
  return scopedOptions(city, slot, catalog.slots[slot - 1]!.generation, namespace);
}

/** 一个经营档的预览结果。 */
export interface CareerInspection {
  readonly progress: CareerProgress | null;
  /** 有存档校验不通过。更新的版本写的存档不算损坏。 */
  readonly damaged: boolean;
  /** 读档会停在更新的版本写的存档上并得到 newer-version。 */
  readonly newer: boolean;
}

/**
 * 地图和存档页的预览，读法与读档（slots.ts 的 readSlots）一致。只读，不隔离坏档，也不结算离线进账。
 * 按主档、备份一到三的顺序读。没有的跳过。校验不通过的记为损坏并试下一份。读到的第一份就是进度。
 * 更新的版本写的存档例外。它不算损坏，也不往下试备份。备份是更早的进度。用它开局时，之后的保存会顶掉更新版本写的主档。
 * 读档停在这里并返回 newer-version。预览同样停下。它不给进度，只标出 newer。
 * beyondNewer 为 true 时越过它继续往备份找。这只用来判断玩家到没到过某处，见 readCareerEvidence。
 */
async function inspectProgress(store: KeyValueStore, options: SlotOptions, beyondNewer = false): Promise<CareerInspection> {
  let damaged = false;
  let newer = false;
  for (const slot of SLOTS) {
    const raw = await store.get(slotKey(slot, options.namespace));
    if (raw === null) continue;
    const parsed = await parseStoredSave(raw, options);
    if (parsed.ok && parsed.state.campaign !== null && (parsed.state.config.city ?? 'original') === options.expectedCity) {
      return { progress: { state: parsed.state, savedAt: parsed.writtenAt ?? parsed.savedAt, recovered: slot !== 'main' }, damaged, newer };
    }
    if (!parsed.ok && parsed.reason.code === 'newer-version') {
      newer = true;
      if (beyondNewer) continue;
      break;
    }
    damaged = true;
  }
  return { progress: null, damaged, newer };
}

/** 一个经营档读档时会得到什么：进度、有没有损坏的存档、是不是停在更新的版本写的存档上。 */
export async function inspectCareer(store: KeyValueStore, city: CityId, slot: CareerSlot, namespace?: string): Promise<CareerInspection> {
  return inspectProgress(store, await careerSlotOptions(store, city, slot, namespace));
}

/** 读档会读到的进度。遇到更新的版本写的存档时返回 null。不往下试备份。 */
export async function readCareerProgress(store: KeyValueStore, city: CityId, slot: CareerSlot, namespace?: string): Promise<CareerProgress | null> {
  return (await inspectCareer(store, city, slot, namespace)).progress;
}

/**
 * 玩家在这个经营档里到过哪里的证据，只用来判断城市和关卡有没有开放。
 * 读法比读档宽。遇到更新的版本写的存档时继续往备份找。备份是更早的进度。到过的地方不会比它更少。
 * 不能用来预览、读档或导出。
 */
export async function readCareerEvidence(store: KeyValueStore, city: CityId, slot: CareerSlot, namespace?: string): Promise<CareerProgress | null> {
  return (await inspectProgress(store, await careerSlotOptions(store, city, slot, namespace), true)).progress;
}

async function hasManualSave(store: KeyValueStore, options: SlotOptions): Promise<boolean> {
  const prefix = options.namespace ?? DEFAULT_NAMESPACE;
  for (const key of MANUAL_KEYS) {
    if (await store.get(`${prefix}${key}`) !== null) return true;
  }
  return false;
}

export async function readCareerCatalog(store: KeyValueStore, city: CityId, namespace?: string): Promise<CareerCatalog> {
  const token = await store.get(catalogKey(city, namespace));
  const catalog = parseCatalog(token);
  const slots = await Promise.all(CAREER_SLOTS.map(async (slot): Promise<CareerSummary> => {
    const { name, generation } = catalog.slots[slot - 1]!;
    const options = scopedOptions(city, slot, generation, namespace);
    const { progress, damaged, newer } = await inspectProgress(store, options);
    return {
      slot, name, damaged, newer,
      occupied: progress !== null || damaged || newer || await hasManualSave(store, options),
      step: progress?.state.step ?? null,
      savedAt: progress?.savedAt ?? null,
    };
  }));
  return { last: catalog.last, token, slots };
}

// 同一个存储连接上的目录操作依次执行。浏览器的运行锁避免两个游戏页面同时经营。
const writes = new WeakMap<KeyValueStore, Promise<void>>();

function update<T>(store: KeyValueStore, task: () => Promise<T>): Promise<T> {
  const operation = (writes.get(store) ?? Promise.resolve()).then(task);
  writes.set(store, operation.then(() => undefined, () => undefined));
  return operation;
}

function withEntry(catalog: StoredCatalog, slot: CareerSlot, entry: CareerEntry): StoredCatalog['slots'] {
  return slot === 1 ? [entry, catalog.slots[1]] : [catalog.slots[0], entry];
}

export function rememberCareer(store: KeyValueStore, city: CityId, slot: CareerSlot, namespace?: string): Promise<void> {
  return update(store, async () => {
    const key = catalogKey(city, namespace);
    const catalog = parseCatalog(await store.get(key));
    if (catalog.last !== slot) await store.set(key, JSON.stringify({ ...catalog, last: slot }));
  });
}

export function renameCareer(store: KeyValueStore, city: CityId, slot: CareerSlot, name: string, expectedToken: string | null, namespace?: string): Promise<void> {
  return update(store, async () => {
    const key = catalogKey(city, namespace);
    const raw = await store.get(key);
    if (raw !== expectedToken) throw new CareerError('conflict', 'career catalog changed before rename');
    const catalog = parseCatalog(raw);
    const entry = { ...catalog.slots[slot - 1]!, name: careerName(name) };
    await store.set(key, JSON.stringify({ ...catalog, slots: withEntry(catalog, slot, entry) }));
  });
}

async function hasCareerData(store: KeyValueStore, options: SlotOptions): Promise<boolean> {
  for (const slot of SLOTS) {
    if (await store.get(slotKey(slot, options.namespace)) !== null) return true;
  }
  return hasManualSave(store, options);
}

/** 仅清理由玩家明确选定替换的档位。目录已切换后，即使清理失败，新档仍可读。 */
async function retireCareer(store: KeyValueStore, options: SlotOptions): Promise<void> {
  const prefix = options.namespace ?? DEFAULT_NAMESPACE;
  for (const key of [...SLOTS, ...MANUAL_KEYS]) {
    await store.remove(`${prefix}${key}`).catch(() => undefined);
  }
}

export function startCareer(
  store: KeyValueStore, city: CityId, slot: CareerSlot, state: SimState,
  { savedAt, expectedToken, replace = false, name = '' }: StartCareerOptions, namespace?: string,
): Promise<void> {
  return update(store, async () => {
    const key = catalogKey(city, namespace);
    const raw = await store.get(key);
    if (raw !== expectedToken) throw new CareerError('conflict', 'career catalog changed before starting');
    const catalog = parseCatalog(raw);
    if (state.campaign === null || (state.config.city ?? 'original') !== city || !Number.isSafeInteger(savedAt) || savedAt < 0) {
      throw new CareerError('invalid', 'invalid starting state or date');
    }
    const previous = catalog.slots[slot - 1]!;
    const old = scopedOptions(city, slot, previous.generation, namespace);
    if (!replace && await hasCareerData(store, old)) throw new CareerError('occupied', 'the career slot is occupied');

    // 先写到未使用的代中，再用单次原子写入切换目录。中断后也不会读到未提交的新档或上一局的备份。
    let generation = previous.generation + 1;
    let next = scopedOptions(city, slot, generation, namespace);
    while (Number.isSafeInteger(generation) && (await store.keys(next.namespace!)).length > 0) {
      generation += 1;
      next = scopedOptions(city, slot, generation, namespace);
    }
    if (!Number.isSafeInteger(generation)) throw new CareerError('invalid', 'no available career generation');

    const outcome = await saveGame(store, state, savedAt, { ...next, writtenAt: savedAt, rotateBackups: false });
    if (!outcome.ok) {
      if (outcome.error === 'invalid-state') throw new CareerError('invalid', outcome.message);
      throw new StoreError(outcome.storeKind ?? 'other', outcome.message);
    }
    const entry: CareerEntry = { generation, name: careerName(name) };
    try {
      if (await store.get(key) !== expectedToken) throw new CareerError('conflict', 'career catalog changed before committing');
      await store.set(key, JSON.stringify({ last: slot, slots: withEntry(catalog, slot, entry) }));
    } catch (error) {
      await store.remove(slotKey('main', next.namespace)).catch(() => undefined);
      throw error;
    }
    if (replace) await retireCareer(store, old);
  });
}
