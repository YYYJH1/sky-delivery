import { CHALLENGES, MEAL_RUSH_SHOP_IDS, challengeDeliveryHotspots } from '../app/index.ts';
import type { ChallengeId, ChallengeView } from '../app/index.ts';
import type { CityId } from '../content/cities_v1.ts';
import { DEFAULT_NAMESPACE } from '../save/index.ts';
import type { CareerSlot, KeyValueStore } from '../save/index.ts';
import { originalCareerCompleted } from './boot.ts';
import { careerFromSearch, careerUrl, cityFromSearch, cityUrl } from './cities.ts';

export interface ChallengeRecord {
  readonly stretch: boolean;
  readonly rates: readonly [number, number];
  readonly onTime: number;
  readonly previousVersion?: true;
}

export type ChallengeRecords = Partial<Record<ChallengeId, ChallengeRecord>>;
export const challengeIds = CHALLENGES.map(({ id }) => id);
export const challengeMapCards = CHALLENGES.map((stage) => ({
  id: stage.id, city: stage.city, stationRoofs: stage.stationRoofs, focusDistricts: stage.focusDistricts,
  deliveryHotspots: challengeDeliveryHotspots(stage),
  airspace: stage.id === 'plaza-relay' ? stage.airspace : undefined,
}));
export const mealShopIds = MEAL_RUSH_SHOP_IDS;

/** 网址保留原来的城市与经营档。挑战地图仍由关卡定义决定。 */
export function challengeUrl(
  href: string,
  id: ChallengeId | null,
  origin: CityId = cityFromSearch(new URL(href).search),
  slot: CareerSlot | undefined = careerFromSearch(new URL(href).search),
): URL {
  const url = slot === undefined ? cityUrl(href, origin) : careerUrl(href, origin, slot);
  if (id !== null) url.searchParams.set('challenge', id);
  else url.searchParams.delete('challenge');
  return url;
}

/** 核对是否已完成原城，读回早期存档后仍保留挑战入口。 */
export async function canEnterChallenge(store: KeyValueStore, namespace?: string): Promise<boolean> {
  return originalCareerCompleted(store, namespace);
}

export function challengeUnlocked(records: ChallengeRecords, id: ChallengeId): boolean {
  const index = challengeIds.indexOf(id);
  return index >= 0 && challengeIds.slice(0, index).every((earlier) => records[earlier] !== undefined);
}

function recordKey(id: ChallengeId, version: number, namespace = DEFAULT_NAMESPACE): string {
  return `${namespace}challenge.${id}.v${version}`;
}

function isRate(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100;
}

async function readChallengeRecord(store: KeyValueStore, key: string, id: ChallengeId): Promise<ChallengeRecord | null> {
  try {
    const raw = await store.get(key);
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
  const records = await Promise.all(CHALLENGES.map(async ({ id, version }) => {
    for (let revision: number = version; revision >= 1; revision -= 1) {
      const record = await readChallengeRecord(store, recordKey(id, revision, namespace), id);
      if (record !== null) return revision === version ? record : { ...record, previousVersion: true as const };
    }
    return null;
  }));
  const out: ChallengeRecords = {};
  CHALLENGES.forEach(({ id }, i) => {
    const record = records[i];
    if (record != null) out[id] = record;
  });
  return out;
}

/** 同一题面内，先比进阶目标，再比两项目标合计的准时单量。 */
export async function saveChallengeRecord(store: KeyValueStore, view: ChallengeView, namespace?: string): Promise<void> {
  if (!view.passed) return;
  const first = view.goals[0]?.result;
  const second = view.goals[1]?.result;
  if (first == null || second == null) return;
  const { version } = CHALLENGES.find(({ id }) => id === view.id)!;
  const key = recordKey(view.id, version, namespace);
  const previous = await readChallengeRecord(store, key, view.id);
  const stretch = view.stretch === true;
  const onTime = first.onTime + second.onTime;
  if (previous !== null && (previous.stretch !== stretch ? previous.stretch : previous.onTime >= onTime)) return;
  const a = Math.floor(100 * first.onTime / first.n);
  const b = Math.floor(100 * second.onTime / second.n);
  const record = view.id === 'double-peak' ? { stretch, noon: a, evening: b, onTime } : { stretch, rates: [a, b], onTime };
  await store.set(key, JSON.stringify(record));
}
