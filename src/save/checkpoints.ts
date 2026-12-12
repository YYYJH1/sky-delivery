// 手动档和读档前的恢复点。每份独立写入，沿用经营存档的校验、迁移和压缩。
import type { SimState } from '../core/index.ts';
import { utf8Length } from './bytes.ts';
import { MAX_INFLATED_BYTES, encodeSaveText, parseStoredSave } from './code.ts';
import { MAX_SAVE_CHARS, serializeSave } from './format.ts';
import { DEFAULT_NAMESPACE } from './slots.ts';
import type { SlotOptions } from './slots.ts';
import type { KeyValueStore } from './store.ts';
import { isRecord } from './validate.ts';

export const CHECKPOINT_SLOTS = [1, 2, 3] as const;
export const CHECKPOINT_NAME_LIMIT = 24;
export type CheckpointSlot = (typeof CHECKPOINT_SLOTS)[number];
export type CheckpointKey = CheckpointSlot | 'undo';

/**
 * 没有可读内容的几种情况。empty 是空档。corrupt 是有存档但校验不通过。
 * newer 是存档由更新的版本写成。它不算损坏。这个版本读不了也不能往里写。
 */
type UnavailableCheckpoint = { key: CheckpointKey; token: null; status: 'empty' } | { key: CheckpointKey; token: string; status: 'corrupt' | 'newer' };
export interface ReadyCheckpoint {
  key: CheckpointKey;
  /** 界面操作依据的原记录，用于核对期间是否有其他写入。 */
  token: string;
  status: 'ready';
  /** 空字符串表示使用界面的默认名称。 */
  name: string;
  step: number;
  savedAt: number;
}
export type CheckpointSummary = UnavailableCheckpoint | ReadyCheckpoint;
export type CheckpointRead = UnavailableCheckpoint | (ReadyCheckpoint & { state: SimState });

export interface WriteCheckpointOptions {
  name?: string;
  savedAt: number;
  /** 新建要读到空档。替换要读到玩家确认时看到的记录。 */
  expectedToken: string | null;
}

export class CheckpointError extends Error {
  readonly kind: 'conflict' | 'invalid-state' | 'corrupt' | 'newer';

  constructor(kind: CheckpointError['kind'], message: string) {
    super(message);
    this.name = 'CheckpointError';
    this.kind = kind;
  }
}

const CHECKPOINT_FORMAT = 'sky-delivery-checkpoint-1';
// 存档文本放在 JSON 字符串中，转义最多增加一倍长度。
const MAX_RECORD_CHARS = MAX_SAVE_CHARS * 2 + 512;
// 界面显示日期所支持的毫秒值上限。
const MAX_WALL_MS = 8_640_000_000_000_000;

interface StoredCheckpoint {
  format: typeof CHECKPOINT_FORMAT;
  name: string;
  save: string;
}

function checkpointKey(key: CheckpointKey, options: SlotOptions): string {
  return `${options.namespace ?? DEFAULT_NAMESPACE}checkpoint.${key}`;
}

function boundedName(name: string): string {
  return Array.from(name.replace(/\s+/g, ' ').trim()).slice(0, CHECKPOINT_NAME_LIMIT).join('').trimEnd();
}

function readRecord(token: string): StoredCheckpoint | null {
  if (token.length > MAX_RECORD_CHARS) return null;
  let record: unknown;
  try {
    record = JSON.parse(token);
  } catch {
    return null;
  }
  if (!isRecord(record) || record.format !== CHECKPOINT_FORMAT || typeof record.name !== 'string' ||
      record.name.length > CHECKPOINT_NAME_LIMIT * 2 || boundedName(record.name) !== record.name || typeof record.save !== 'string') return null;
  return { format: CHECKPOINT_FORMAT, name: record.name, save: record.save };
}

function matchesCity(state: SimState, options: SlotOptions): boolean {
  return state.campaign !== null && (state.config.city ?? 'original') === (options.expectedCity ?? 'original');
}

function validTime(at: number): boolean {
  return Number.isSafeInteger(at) && at >= 0 && at <= MAX_WALL_MS;
}

function ready(key: CheckpointKey, token: string, name: string, step: number, savedAt: number): ReadyCheckpoint {
  return { key, token, status: 'ready', name, step, savedAt };
}

async function readEntry(key: CheckpointKey, token: string | null, options: SlotOptions): Promise<CheckpointRead> {
  if (token === null) return { key, token, status: 'empty' };
  const record = readRecord(token);
  if (record !== null) {
    const parsed = await parseStoredSave(record.save, options);
    if (parsed.ok && matchesCity(parsed.state, options) && validTime(parsed.savedAt)) {
      return { ...ready(key, token, record.name, parsed.state.step, parsed.savedAt), state: parsed.state };
    }
    if (!parsed.ok && parsed.reason.code === 'newer-version') return { key, token, status: 'newer' };
  }
  return { key, token, status: 'corrupt' };
}

export async function readCheckpoint(store: KeyValueStore, key: CheckpointKey, options: SlotOptions = {}): Promise<CheckpointRead> {
  return readEntry(key, await store.get(checkpointKey(key, options)), options);
}

// 缓存的摘要不保留解压后的游戏状态。原文或校验条件变动时重新检查。
const summaryCache = new WeakMap<KeyValueStore, Map<string, CheckpointSummary>>();

async function readSummary(store: KeyValueStore, key: CheckpointKey, options: SlotOptions): Promise<CheckpointSummary> {
  const storageKey = checkpointKey(key, options);
  const token = await store.get(storageKey);
  const defaultValidation = options.stateCheck === undefined && options.migrations === undefined && options.allowNonFinite === undefined &&
    options.currentVersion === undefined && options.maxInflatedBytes === undefined && options.contentVersion === undefined;
  const cacheKey = `${storageKey}/${options.expectedCity ?? 'original'}`;
  const cached = defaultValidation ? summaryCache.get(store)?.get(cacheKey) : undefined;
  if (cached !== undefined && cached.token === token) return cached;
  const entry = await readEntry(key, token, options);
  const summary = entry.status === 'ready' ? ready(key, entry.token, entry.name, entry.step, entry.savedAt) : entry;
  if (defaultValidation) {
    const cache = summaryCache.get(store) ?? new Map<string, CheckpointSummary>();
    cache.set(cacheKey, summary);
    summaryCache.set(store, cache);
  }
  return summary;
}

export async function listCheckpoints(store: KeyValueStore, options: SlotOptions = {}): Promise<CheckpointSummary[]> {
  const summaries: CheckpointSummary[] = [];
  for (const key of [...CHECKPOINT_SLOTS, 'undo'] as const) {
    summaries.push(await readSummary(store, key, options));
  }
  return summaries;
}

// 核对和写入在同一个存储连接上依次执行，防止同时确认的两个操作互相覆盖。
const writes = new WeakMap<KeyValueStore, Promise<void>>();

function update<T>(store: KeyValueStore, task: () => Promise<T>): Promise<T> {
  const operation = (writes.get(store) ?? Promise.resolve()).then(task);
  writes.set(store, operation.then(() => undefined, () => undefined));
  return operation;
}

export async function writeCheckpoint(
  store: KeyValueStore,
  key: CheckpointKey,
  state: SimState,
  { name = '', savedAt, expectedToken }: WriteCheckpointOptions,
  options: SlotOptions = {},
): Promise<ReadyCheckpoint> {
  if (!matchesCity(state, options) || !validTime(savedAt)) throw new CheckpointError('invalid-state', 'the checkpoint city, mode or date is invalid');
  // 先序列化，等待压缩或写入期间继续经营也不会改变留档内容。
  const serialized = serializeSave(state, savedAt, options);
  if (!serialized.ok) throw new CheckpointError('invalid-state', serialized.reason.message);
  if (serialized.text.length > MAX_SAVE_CHARS) throw new CheckpointError('invalid-state', 'the checkpoint is too large');
  const step = state.step;
  const storedName = boundedName(name);
  const storageKey = checkpointKey(key, options);
  return update(store, async () => {
    let save = serialized.text;
    if (options.compress !== false && utf8Length(save) <= (options.maxInflatedBytes ?? MAX_INFLATED_BYTES)) {
      try {
        save = await encodeSaveText(save);
      } catch {
        // 没有压缩支持时保存原文，和自动档一致。
      }
    }
    const token = JSON.stringify({ format: CHECKPOINT_FORMAT, name: storedName, save } satisfies StoredCheckpoint);
    if (await store.get(storageKey) !== expectedToken) throw new CheckpointError('conflict', 'the checkpoint changed before writing');
    await store.set(storageKey, token);
    return ready(key, token, storedName, step, savedAt);
  });
}

export function renameCheckpoint(store: KeyValueStore, key: CheckpointSlot, name: string, expectedToken: string, options: SlotOptions = {}): Promise<ReadyCheckpoint> {
  return update(store, async () => {
    const previous = await readSummary(store, key, options);
    if (previous.token !== expectedToken) throw new CheckpointError('conflict', 'the checkpoint changed before renaming');
    if (previous.status === 'newer') throw new CheckpointError('newer', 'the checkpoint was written by a newer version');
    const record = readRecord(expectedToken);
    if (record === null || previous.status !== 'ready') throw new CheckpointError('corrupt', 'the checkpoint could not be read');
    const storedName = boundedName(name);
    const storageKey = checkpointKey(key, options);
    if (await store.get(storageKey) !== expectedToken) throw new CheckpointError('conflict', 'the checkpoint changed before renaming');
    const token = JSON.stringify({ ...record, name: storedName });
    await store.set(storageKey, token);
    return ready(key, token, storedName, previous.step, previous.savedAt);
  });
}

/** 回退一次尚未完成的读档操作。保留读档失败前已有的恢复点，也不覆盖更新的写入。 */
export function rollbackCheckpoint(store: KeyValueStore, key: CheckpointKey, writtenToken: string, previousToken: string | null, options: SlotOptions = {}): Promise<void> {
  return update(store, async () => {
    const storageKey = checkpointKey(key, options);
    if (await store.get(storageKey) !== writtenToken) throw new CheckpointError('conflict', 'the checkpoint changed before rollback');
    if (previousToken === null) await store.remove(storageKey);
    else await store.set(storageKey, previousToken);
  });
}
