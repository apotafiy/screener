import type { CacheEntry, NoulDecision, ProviderConfig, Schedule } from './types';
import { withLock } from './mutex';

/**
 * LRU decision cache backed by chrome.storage.local.
 *
 * Array order encodes recency: oldest entries sit at the front (index 0)
 * and are evicted first when the cap is hit. `preloadCache` loads the store
 * once per service-worker lifetime; reads then promote in memory, and only
 * writes persist. A storage failure is treated as a miss so it can never
 * break a check.
 */
const CACHE_KEY = 'verdictCache';
const CACHE_VERSION = 1;
/** Sentinel for a question that was not asked, since probabilities are 0..1. */
const NO_PROBABILITY = -1;
export const MAX_ENTRIES = 100000;

/** storage.local quota on Chrome 114+, which the manifest requires. */
const DEFAULT_QUOTA_BYTES = 10 * 1024 * 1024;
/**
 * The quota also covers settings, API keys, the decision log, stats, and temp
 * allows, so the cache must leave them room.
 */
const CACHE_QUOTA_SHARE = 0.8;
/** Fraction of the oldest entries dropped per trimming step. */
const QUOTA_TRIM_FRACTION = 0.25;
const MAX_QUOTA_RETRIES = 3;

const encoder = new TextEncoder();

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
 * Byte budget for the cache. storage.local has a 10 MB quota on Chrome 114+;
 * use most of it while leaving room for the other keys.
 */
export function cacheByteBudget(): number {
  const quota = chrome.storage.local.QUOTA_BYTES;
  const total = typeof quota === 'number' && quota > 0 ? quota : DEFAULT_QUOTA_BYTES;
  return Math.floor(total * CACHE_QUOTA_SHARE);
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

/** Packs entries into the compact storage shape. */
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

/** Unpacks the compact shape. */
function decodeStore(value: unknown): CacheEntry[] {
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

/** Uses the same key-plus-value accounting as storage.getBytesInUse. */
function storeBytesInUse(store: CacheStore): number {
  return encoder.encode(CACHE_KEY + JSON.stringify(store)).length;
}

/** Drops the oldest quarter of entries, at least one. */
function dropOldest(entries: CacheEntry[]): void {
  entries.splice(0, Math.max(1, Math.ceil(entries.length * QUOTA_TRIM_FRACTION)));
}

/** Drops the oldest entries until the encoded store fits the byte budget. */
export function trimToBudget(entries: CacheEntry[], budgetBytes: number): void {
  while (entries.length > 0 && storeBytesInUse(encodeStore(entries)) > budgetBytes) {
    dropOldest(entries);
  }
}

function isQuotaError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  // Chrome reports "QUOTA_BYTES quota exceeded".
  return /quota/i.test(message);
}

/**
 * Trims `entries` in place to the cap and byte budget, then writes them to
 * storage. On a quota rejection it drops the oldest entries and retries a
 * bounded number of times. Throws if the write still cannot succeed.
 */
async function writeEntriesToStorage(entries: CacheEntry[]): Promise<void> {
  evictToCap(entries, MAX_ENTRIES);
  trimToBudget(entries, cacheByteBudget());

  for (let attempt = 0; ; attempt++) {
    try {
      await chrome.storage.local.set({ [CACHE_KEY]: encodeStore(entries) });
      return;
    } catch (err) {
      if (!isQuotaError(err) || entries.length === 0 || attempt >= MAX_QUOTA_RETRIES) {
        throw err;
      }
      dropOldest(entries);
      console.warn(
        `Screener: verdict cache hit the storage quota; trimmed to ${entries.length} entries`,
      );
    }
  }
}

/**
 * Reads and decodes the persisted entries, shrinking an over-cap or
 * over-budget store before returning it.
 */
async function readEntriesFromStorage(): Promise<CacheEntry[]> {
  const raw = await chrome.storage.local.get(CACHE_KEY);
  const entries = decodeStore(raw[CACHE_KEY]);

  let bytesInUse: number;
  try {
    bytesInUse = await chrome.storage.local.getBytesInUse(CACHE_KEY);
  } catch {
    // Fall back to the encoded size so an oversized store is still trimmed.
    bytesInUse = storeBytesInUse(encodeStore(entries));
  }

  if (bytesInUse <= cacheByteBudget() && entries.length <= MAX_ENTRIES) return entries;

  // Trim a copy so a failed write cannot make memory smaller than storage.
  try {
    const trimmed = entries.slice();
    await writeEntriesToStorage(trimmed);
    return trimmed;
  } catch (err) {
    console.warn('Screener: could not shrink the oversized verdict cache', err);
    return entries;
  }
}

let memory: CacheEntry[] | null = null;
let loadPromise: Promise<CacheEntry[]> | null = null;

/**
 * Returns the hot entries, sharing one storage read between a concurrent
 * preload and any cache operation that arrives before it finishes.
 */
async function loadEntries(): Promise<CacheEntry[]> {
  if (memory) return memory;
  if (!loadPromise) {
    loadPromise = readEntriesFromStorage().then(
      (entries) => {
        memory = entries;
        loadPromise = null;
        return entries;
      },
      (err) => {
        loadPromise = null;
        throw err;
      },
    );
  }
  return loadPromise;
}

/**
 * Loads the cache once per service-worker lifetime so cache hits do not
 * re-read and re-parse the persisted store. Safe to call repeatedly.
 */
export async function preloadCache(): Promise<void> {
  try {
    await loadEntries();
  } catch (err) {
    console.warn('Screener: could not load the verdict cache', err);
  }
}

/** Reads entries without letting a storage failure escape. */
async function getEntriesOrNull(): Promise<CacheEntry[] | null> {
  try {
    return await loadEntries();
  } catch (err) {
    console.warn('Screener: could not read the verdict cache', err);
    return null;
  }
}

export interface CacheStats {
  entries: number;
  maxEntries: number;
  uniqueCriteria: number;
  richEntries: number;
  thinEntries: number;
}

/** Summarizes the loaded cache without another storage read. */
export async function getCacheStats(): Promise<CacheStats | null> {
  const entries = await getEntriesOrNull();
  if (!entries) return null;

  const criteria = new Set<string>();
  let richEntries = 0;
  for (const entry of entries) {
    criteria.add(entry.criteriaHash);
    if (entry.thinMetadata === false) richEntries++;
  }
  return {
    entries: entries.length,
    maxEntries: MAX_ENTRIES,
    uniqueCriteria: criteria.size,
    richEntries,
    thinEntries: entries.length - richEntries,
  };
}

/** Returns a cached entry and promotes it in memory; null on miss or failure. */
export async function cacheGet(videoId: string, hash: string): Promise<CacheEntry | null> {
  return withLock(async () => {
    const entries = await getEntriesOrNull();
    return entries ? touchLru(entries, videoId, hash) : null;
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
    const entries = await getEntriesOrNull();
    if (!entries) return null;

    let entry = touchLru(entries, videoId, primaryHash);
    let viaFallback = false;

    if (!entry && fallbackHash && fallbackHash !== primaryHash) {
      entry = touchLru(entries, videoId, fallbackHash);
      viaFallback = entry !== null;
    }

    return entry ? { entry, viaFallback } : null;
  });
}

/** Returns a copy of `entries` with the verdict stored at the LRU end. */
function withPutEntry(
  entries: CacheEntry[],
  videoId: string,
  hash: string,
  nouls: NoulDecision,
  thinMetadata: boolean,
): CacheEntry[] {
  const next = entries.slice();
  const idx = findIndex(next, videoId, hash);
  if (idx !== -1) {
    const existing = next[idx]!;
    // Do not let a thin decision replace a richer one. This can happen when
    // concurrent feed and watch checks race on the same cache key.
    if (existing.thinMetadata === false && thinMetadata) {
      next.splice(idx, 1);
      next.push(existing);
      return next;
    }
    next.splice(idx, 1);
  }
  next.push({ videoId, criteriaHash: hash, nouls, thinMetadata });
  return next;
}

/** Stores a verdict. Best effort: storage failures are logged, not thrown. */
export async function cachePut(
  videoId: string,
  hash: string,
  nouls: NoulDecision,
  thinMetadata = true,
): Promise<void> {
  await withLock(async () => {
    try {
      const entries = await loadEntries();
      const next = withPutEntry(entries, videoId, hash, nouls, thinMetadata);
      await writeEntriesToStorage(next);
      memory = next;
    } catch (err) {
      console.warn('Screener: could not write the verdict cache', err);
    }
  });
}
