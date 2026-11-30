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
  readonly kind: 'conflict' | 'occupied' | 'invalid';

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

/** 地图和存档页预览采用主档和备份的顺序，只读，不隔离坏档，也不结算离线进账。 */
async function inspectProgress(store: KeyValueStore, options: SlotOptions): Promise<{ progress: CareerProgress | null; damaged: boolean }> {
  let damaged = false;
  for (const slot of SLOTS) {
    const raw = await store.get(slotKey(slot, options.namespace));
    if (raw === null) continue;
    const parsed = await parseStoredSave(raw, options);
    if (parsed.ok && parsed.state.campaign !== null && (parsed.state.config.city ?? 'original') === options.expectedCity) {
      return { progress: { state: parsed.state, savedAt: parsed.writtenAt ?? parsed.savedAt, recovered: slot !== 'main' }, damaged };
    }
    damaged = true;
  }
  return { progress: null, damaged };
}

export async function readCareerProgress(store: KeyValueStore, city: CityId, slot: CareerSlot, namespace?: string): Promise<CareerProgress | null> {
  return (await inspectProgress(store, await careerSlotOptions(store, city, slot, namespace))).progress;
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
    const { progress, damaged } = await inspectProgress(store, options);
    return {
      slot, name, damaged,
      occupied: progress !== null || damaged || await hasManualSave(store, options),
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
