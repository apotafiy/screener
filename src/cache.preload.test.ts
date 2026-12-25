import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import type { CacheEntry } from './types';

const store = new Map<string, unknown>();
let quotaBytes = 10 * 1024 * 1024;
let getCalls = 0;
let failNextGet = false;
let failNextSet = false;
let failBytesInUse = false;

function seed(entries: CacheEntry[]): void {
  const hashes = [...new Set(entries.map((e) => e.criteriaHash))];
  store.set('verdictCache', {
    version: 1,
    hashes,
    entries: entries.map((e) => {
      const row: unknown[] = [
        e.videoId,
        hashes.indexOf(e.criteriaHash),
        e.nouls.matchesBlock ?? -1,
        e.nouls.matchesAllow ?? -1,
      ];
      if (e.thinMetadata === false) row.push(1);
      return row;
    }),
  });
}

beforeEach(() => {
  store.clear();
  quotaBytes = 10 * 1024 * 1024;
  getCalls = 0;
  failNextGet = false;
  failNextSet = false;
  failBytesInUse = false;
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get QUOTA_BYTES() {
          return quotaBytes;
        },
        async get(key: string) {
          if (failNextGet) {
            failNextGet = false;
            throw new Error('storage unavailable');
          }
          getCalls++;
          return { [key]: store.get(key) };
        },
        async set(obj: Record<string, unknown>) {
          if (failNextSet) {
            failNextSet = false;
            throw new Error('storage unavailable');
          }
          for (const [k, v] of Object.entries(obj)) store.set(k, v);
        },
        async getBytesInUse(key: string) {
          if (failBytesInUse) throw new Error('getBytesInUse unavailable');
          const value = store.get(key);
          return value === undefined ? 0 : key.length + JSON.stringify(value).length;
        },
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A fresh module instance, so each test starts with no in-memory store. */
async function freshCache() {
  vi.resetModules();
  return import('./cache');
}

function entry(videoId: string): CacheEntry {
  return {
    videoId,
    criteriaHash: 'h',
    nouls: { matchesBlock: 0.9 },
    thinMetadata: true,
  };
}

describe('preloadCache', () => {
  it('reads the persisted store once and serves later hits from memory', async () => {
    seed([entry('v1')]);
    const cache = await freshCache();

    await cache.preloadCache();
    getCalls = 0;

    expect((await cache.cacheGet('v1', 'h'))?.nouls.matchesBlock).toBe(0.9);
    expect((await cache.findCached('v1', 'h', 'other'))?.entry.videoId).toBe('v1');
    expect(getCalls).toBe(0);
  });

  it('only reads once when preloaded repeatedly', async () => {
    seed([entry('v1')]);
    const cache = await freshCache();

    await cache.preloadCache();
    await cache.preloadCache();

    expect(getCalls).toBe(1);
  });

  it('writes a put through the preloaded store', async () => {
    seed([entry('v1')]);
    const cache = await freshCache();
    await cache.preloadCache();

    await cache.cachePut('v2', 'h', { matchesBlock: 0.1 }, false);

    const stored = store.get('verdictCache') as { entries: unknown[][] };
    expect(stored.entries.at(-1)?.[0]).toBe('v2');
    expect(stored.entries.at(-1)?.[4]).toBe(1);

    getCalls = 0;
    expect(await cache.cacheGet('v2', 'h')).not.toBeNull();
    expect(getCalls).toBe(0);
  });

  it('trims an oversized stored cache during preload', async () => {
    quotaBytes = 200; // cache budget is 80% of this
    seed(Array.from({ length: 10 }, (_, i) => entry(`v${i}`)));
    const cache = await freshCache();

    await cache.preloadCache();

    const stored = store.get('verdictCache') as { entries: unknown[][] };
    expect(stored.entries.length).toBeLessThan(10);
    expect((await cache.cacheGet('v9', 'h'))?.videoId).toBe('v9');
  });

  it('keeps memory consistent with storage when the shrink write fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    quotaBytes = 200;
    failNextSet = true;
    seed(Array.from({ length: 10 }, (_, i) => entry(`v${i}`)));
    const cache = await freshCache();

    await cache.preloadCache();

    const stored = store.get('verdictCache') as { entries: unknown[][] };
    expect(stored.entries).toHaveLength(10);
    expect((await cache.cacheGet('v0', 'h'))?.videoId).toBe('v0');
    expect((await cache.cacheGet('v9', 'h'))?.videoId).toBe('v9');
  });

  it('trims using the encoded size when getBytesInUse fails', async () => {
    quotaBytes = 200;
    failBytesInUse = true;
    seed(Array.from({ length: 10 }, (_, i) => entry(`v${i}`)));
    const cache = await freshCache();

    await cache.preloadCache();

    const stored = store.get('verdictCache') as { entries: unknown[][] };
    expect(stored.entries.length).toBeLessThan(10);
  });

  it('allows a later read to retry after the preload read fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    seed([entry('v1')]);
    failNextGet = true;
    const cache = await freshCache();

    await cache.preloadCache();
    expect(await cache.cacheGet('v1', 'h')).not.toBeNull();

    // The successful retry warms the hot layer, so later hits skip storage.
    const readsAfterRecovery = getCalls;
    expect(await cache.cacheGet('v1', 'h')).not.toBeNull();
    expect(getCalls).toBe(readsAfterRecovery);
  });
});
