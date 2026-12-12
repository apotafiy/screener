import type { CacheEntry, NoulDecision, ProviderConfig, Schedule } from './types';
import { withLock } from './mutex';

/**
 * LRU decision cache backed by chrome.storage.session.
 *
 * Array order encodes recency: oldest entries sit at the front (index 0)
 * and are evicted first when the cap is hit. Every read (cacheGet) or
 * write (cachePut) promotes the touched entry to the end.
 */
const CACHE_KEY = 'verdictCache';
const CACHE_VERSION = 1;
/** Sentinel for a question that was not asked, since probabilities are 0..1. */
const NO_PROBABILITY = -1;
export const MAX_ENTRIES = 15000;

/**
 * Rows are tuples, not objects, because repeated JSON keys dominate the stored
 * size. Positional fields avoid repeating "videoId", "criteriaHash", "nouls",
 * and so on for every entry.
 *
 * Row shape: [videoId, hashIndex, block, allow, rich?].
 * The full criteria hash lives once in CacheStore.hashes; each row stores only
 * its small index. `rich` is optional and only stored when the decision had a
 * description, keeping the common thin feed entry smaller.
 */
type CompactEntry = [
  videoId: string,
  hashIndex: number,
  block: number,
  allow: number,
  rich?: 1,
];

interface CacheStore {
  version: typeof CACHE_VERSION;
  /** Unique criteria hashes; each row references one by index. */
  hashes: string[];
  entries: CompactEntry[];
}

/**
 * A stable hash over the parts of a schedule that affect the verdict.
 * Editing any of these changes the hash and therefore invalidates all
 * prior cached verdicts for that schedule.
 *
 * Hand-rolled (FNV-1a-style) rather than crypto.subtle.digest('SHA-256', ...)
 * deliberately: this only needs to be a short, synchronous, collision-resistant
 * cache key, not a cryptographically secure digest — nothing here needs
 * resistance to adversarial tampering. Web Crypto's digest API is the only
 * built-in hashing primitive on the web platform, but it's async (would force
 * this function and its one call site to become async for no real benefit)
 * and produces a much longer output (64 hex chars for SHA-256 vs. 16 here).
 */
export function criteriaHash(schedule: Schedule, provider?: ProviderConfig): string {
  const parts = [
    schedule.allowCriteria,
    schedule.blockCriteria,
    schedule.allowKeywords.join('\u0000'),
    schedule.blockKeywords.join('\u0000'),
    // Fold the model into the hash so switching providers/models invalidates
    // prior verdicts, which may have come from a model the user disliked.
    provider ? `${provider.kind}|${provider.model}` : '',
  ].join('\u0001');

  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  for (let i = 0; i < parts.length; i++) {
    const c = parts.charCodeAt(i);
    h1 = (h1 ^ c) >>> 0;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (h2 ^ c) >>> 0;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function findIndex(entries: CacheEntry[], videoId: string, hash: string): number {
  return entries.findIndex((e) => e.videoId === videoId && e.criteriaHash === hash);
}

/** Moves the entry for (videoId, hash) to the end (MRU) and returns it, or null. */
export function touchLru(
  entries: CacheEntry[],
  videoId: string,
  hash: string,
): CacheEntry | null {
  const idx = findIndex(entries, videoId, hash);
  if (idx === -1) return null;
  const [entry] = entries.splice(idx, 1);
  entries.push(entry!);
  return entry!;
}

/** Drops from the front (oldest LRU entries) until length <= max. */
export function evictToCap(entries: CacheEntry[], max: number): void {
  while (entries.length > max) entries.shift();
}

function isCacheStore(value: unknown): value is CacheStore {
  if (!value || typeof value !== 'object') return false;
  const store = value as Partial<CacheStore>;
  return store.version === CACHE_VERSION
    && Array.isArray(store.hashes)
    && Array.isArray(store.entries);
}

/** Packs entries into the compact session-storage shape. */
function encodeStore(entries: CacheEntry[]): CacheStore {
  const hashes: string[] = [];
  const hashIndexes = new Map<string, number>();
  const compact: CompactEntry[] = [];

  for (const entry of entries) {
    let hashIndex = hashIndexes.get(entry.criteriaHash);
    if (hashIndex === undefined) {
      hashIndex = hashes.length;
      hashes.push(entry.criteriaHash);
      hashIndexes.set(entry.criteriaHash, hashIndex);
    }

    const row: CompactEntry = [
      entry.videoId,
      hashIndex,
      entry.nouls.matchesBlock ?? NO_PROBABILITY,
      entry.nouls.matchesAllow ?? NO_PROBABILITY,
    ];
    if (entry.thinMetadata === false) row.push(1);
    compact.push(row);
  }

  return { version: CACHE_VERSION, hashes, entries: compact };
}

/** Unpacks the compact shape. Legacy object arrays are still accepted. */
function decodeStore(value: unknown): CacheEntry[] {
  if (Array.isArray(value)) return value as CacheEntry[];
  if (!isCacheStore(value)) return [];

  const entries: CacheEntry[] = [];
  for (const row of value.entries) {
    if (!Array.isArray(row) || row.length < 4) continue;
    const [videoId, hashIndex, block, allow, rich] = row;
    if (
      typeof videoId !== 'string'
      || typeof hashIndex !== 'number'
      || typeof block !== 'number'
      || typeof allow !== 'number'
    ) continue;

    const criteriaHash = value.hashes[hashIndex];
    if (!criteriaHash) continue;

    const nouls: NoulDecision = {};
    if (block !== NO_PROBABILITY) nouls.matchesBlock = block;
    if (allow !== NO_PROBABILITY) nouls.matchesAllow = allow;
    entries.push({ videoId, criteriaHash, nouls, thinMetadata: rich !== 1 });
  }
  return entries;
}

async function load(): Promise<CacheEntry[]> {
  const raw = await chrome.storage.session.get(CACHE_KEY);
  return decodeStore(raw[CACHE_KEY]);
}

async function persist(entries: CacheEntry[]): Promise<void> {
  await chrome.storage.session.set({ [CACHE_KEY]: encodeStore(entries) });
}

export async function cacheGet(videoId: string, hash: string): Promise<CacheEntry | null> {
  return withLock(async () => {
    const entries = await load();
    const entry = touchLru(entries, videoId, hash);
    if (entry) await persist(entries);
    return entry;
  });
}

export interface CacheHit {
  entry: CacheEntry;
  viaFallback: boolean;
}

/**
 * Looks up a cached verdict for the primary hash, then for the fallback hash
 * when it is a different slot. The hit records which config produced it.
 */
export async function findCached(
  videoId: string,
  primaryHash: string,
  fallbackHash?: string,
): Promise<CacheHit | null> {
  return withLock(async () => {
    const entries = await load();
    let entry = touchLru(entries, videoId, primaryHash);
    let viaFallback = false;

    if (!entry && fallbackHash && fallbackHash !== primaryHash) {
      entry = touchLru(entries, videoId, fallbackHash);
      viaFallback = entry !== null;
    }

    if (!entry) return null;
    await persist(entries);
    return { entry, viaFallback };
  });
}

export async function cachePut(
  videoId: string,
  hash: string,
  nouls: NoulDecision,
  thinMetadata = true,
): Promise<void> {
  await withLock(async () => {
    const entries = await load();
    const idx = findIndex(entries, videoId, hash);
    if (idx !== -1) {
      const existing = entries[idx]!;
      // Do not let a thin decision replace a richer one. This can happen when
      // concurrent feed and watch checks race on the same cache key.
      if (existing.thinMetadata === false && thinMetadata) {
        entries.splice(idx, 1);
        entries.push(existing);
        await persist(entries);
        return;
      }
      // Remove the old entry; the new one is pushed at the LRU end.
      entries.splice(idx, 1);
    }

    entries.push({ videoId, criteriaHash: hash, nouls, thinMetadata });
    evictToCap(entries, MAX_ENTRIES);
    await persist(entries);
  });
}
