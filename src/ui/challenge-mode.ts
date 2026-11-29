import { CHALLENGES } from '../app/index.ts';
import type { ChallengeId, ChallengeView } from '../app/index.ts';
import { DEFAULT_NAMESPACE, SLOTS, parseStoredSave, slotKey } from '../save/index.ts';
import type { KeyValueStore } from '../save/index.ts';
import { cityUrl } from './cities.ts';

export interface ChallengeRecord {
  readonly stretch: boolean;
  readonly rates: readonly [number, number];
  readonly onTime: number;
}

export type ChallengeRecords = Partial<Record<ChallengeId, ChallengeRecord>>;
export const challengeIds = CHALLENGES.map(({ id }) => id);

export function challengeUrl(href: string, id: ChallengeId | null): URL {
  const url = cityUrl(href, 'original');
  if (id !== null) url.searchParams.set('challenge', id);
  else url.searchParams.delete('challenge');
  return url;
}

/** 按经营读档的顺序找第一份可用的原城档，只核对是否已经结局。 */
export async function canEnterChallenge(store: KeyValueStore, namespace?: string): Promise<boolean> {
  try {
    for (const slot of SLOTS) {
      const text = await store.get(slotKey(slot, namespace));
      if (text === null) continue;
      const parsed = await parseStoredSave(text);
      if (parsed.ok && (parsed.state.config.city ?? 'original') === 'original') {
        return parsed.state.campaign?.ending != null;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export function challengeUnlocked(records: ChallengeRecords, id: ChallengeId): boolean {
  const index = challengeIds.indexOf(id);
  return index >= 0 && challengeIds.slice(0, index).every((earlier) => records[earlier] !== undefined);
}

function recordKey(id: ChallengeId, namespace = DEFAULT_NAMESPACE): string {
  const stage = CHALLENGES.find((definition) => definition.id === id)!;
  return `${namespace}challenge.${id}.v${stage.version}`;
}

function isRate(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100;
}

async function readChallengeRecord(store: KeyValueStore, id: ChallengeId, namespace?: string): Promise<ChallengeRecord | null> {
  try {
    const raw = await store.get(recordKey(id, namespace));
    if (raw === null) return null;
    const record = JSON.parse(raw) as (Partial<ChallengeRecord> & { noon?: number; evening?: number }) | null;
    if (record === null || typeof record.stretch !== 'boolean' || typeof record.onTime !== 'number'
        || !Number.isInteger(record.onTime) || record.onTime < 0) return null;
    const rates = id === 'double-peak' ? [record.noon, record.evening] : record.rates;
    if (!Array.isArray(rates) || rates.length !== 2 || !isRate(rates[0]) || !isRate(rates[1])) return null;
    return { stretch: record.stretch, rates: [rates[0], rates[1]], onTime: record.onTime };
  } catch {
    return null;
  }
}

export async function readChallengeRecords(store: KeyValueStore, namespace?: string): Promise<ChallengeRecords> {
  const records = await Promise.all(CHALLENGES.map(({ id }) => readChallengeRecord(store, id, namespace)));
  const out: ChallengeRecords = {};
  CHALLENGES.forEach(({ id }, i) => {
    const record = records[i];
    if (record != null) out[id] = record;
  });
  return out;
}

/** 先比是否完成进阶目标，同档再比两项目标合计的准时单量。 */
export async function saveChallengeRecord(store: KeyValueStore, view: ChallengeView, namespace?: string): Promise<void> {
  if (!view.passed) return;
  const first = view.goals[0]?.result;
  const second = view.goals[1]?.result;
  if (first == null || second == null) return;
  const previous = await readChallengeRecord(store, view.id, namespace);
  const stretch = view.stretch === true;
  const onTime = first.onTime + second.onTime;
  if (previous !== null && (previous.stretch !== stretch ? previous.stretch : previous.onTime >= onTime)) return;
  const a = Math.floor(100 * first.onTime / first.n);
  const b = Math.floor(100 * second.onTime / second.n);
  const record = view.id === 'double-peak' ? { stretch, noon: a, evening: b, onTime } : { stretch, rates: [a, b], onTime };
  await store.set(recordKey(view.id, namespace), JSON.stringify(record));
}
