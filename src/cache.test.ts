import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import type { ProviderConfig, Schedule } from './types';
import { PresetId, ProviderKind } from './types';

type CacheModule = typeof import('./cache');
let cache: CacheModule;

const store = new Map<string, unknown>();
let quotaBytes = 10 * 1024 * 1024;
let getCalls = 0;
let setCalls = 0;
let failNextGet = false;
let getError: Error | null = null;
let setFailures = 0;
let setError: Error | null = null;
let bytesInUseError: Error | null = null;

async function freshCache(): Promise<CacheModule> {
  // The cache keeps a module-level hot layer, so each instance needs a fresh module.
  vi.resetModules();
  return import('./cache');
}

beforeEach(async () => {
  store.clear();
  quotaBytes = 10 * 1024 * 1024;
  getCalls = 0;
  setCalls = 0;
  failNextGet = false;
  getError = null;
  setFailures = 0;
  setError = null;
  bytesInUseError = null;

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
          if (getError) throw getError;
          getCalls++;
          return { [key]: store.get(key) };
        },
        async set(obj: Record<string, unknown>) {
          setCalls++;
          if (setError) throw setError;
          if (setFailures > 0) {
            setFailures--;
            throw new Error('QUOTA_BYTES quota exceeded');
          }
          for (const [k, v] of Object.entries(obj)) store.set(k, v);
        },
        async remove(key: string) {
          store.delete(key);
        },
        async getBytesInUse(key: string) {
          if (bytesInUseError) throw bytesInUseError;
          const value = store.get(key);
          return value === undefined ? 0 : key.length + JSON.stringify(value).length;
        },
      },
    },
  });

  cache = await freshCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function sched(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: 's1',
    name: 'Test',
    enabled: true,
    days: [1],
    startMinutes: 0,
    endMinutes: 60,
    allowCriteria: 'allow stuff',
    blockCriteria: 'block stuff',
    allowKeywords: ['a'],
    blockKeywords: ['b'],
    ...overrides,
  };
}

function provider(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    kind: ProviderKind.Jev,
    presetId: PresetId.TypeSafe,
    baseUrl: '',
    model: 'a',
    timeoutMs: 1000,
    ...overrides,
  };
}

/** Seeds entries through the public API so serialization is exercised. */
async function seedEntries(ids: string[]): Promise<void> {
  for (const id of ids) {
    await cache.cachePut(id, 'h', { matchesBlock: 0.9 });
  }
}

describe('criteriaHash', () => {
  it('changes when criteria or provider kind/model changes', () => {
    const base = cache.criteriaHash(sched());
    const withProvider = cache.criteriaHash(sched(), provider());
    expect(withProvider).not.toBe(base);
    expect(cache.criteriaHash(sched({ allowCriteria: 'different' }))).not.toBe(base);
    expect(cache.criteriaHash(sched({ blockCriteria: 'different' }))).not.toBe(base);
    expect(cache.criteriaHash(sched({ allowKeywords: ['x'] }))).not.toBe(base);
    expect(cache.criteriaHash(sched({ blockKeywords: ['x'] }))).not.toBe(base);
    expect(cache.criteriaHash(sched(), provider({ kind: ProviderKind.Mock }))).not.toBe(withProvider);
    expect(cache.criteriaHash(sched(), provider({ model: 'b' }))).not.toBe(withProvider);
  });

  it('ignores irrelevant schedule metadata and object key order', () => {
    const reordered: Schedule = {
      blockKeywords: ['b'],
      blockCriteria: 'block stuff',
      allowKeywords: ['a'],
      allowCriteria: 'allow stuff',
      endMinutes: 120,
      startMinutes: 10,
      days: [2, 3],
      enabled: false,
      name: 'Renamed',
      id: 's2',
    };
    expect(cache.criteriaHash(reordered)).toBe(cache.criteriaHash(sched()));
  });

  it('is stable for identical inputs and differs for changed criteria', () => {
    const first = cache.criteriaHash(sched(), provider());
    expect(cache.criteriaHash(sched(), provider())).toBe(first);
    expect(cache.criteriaHash(sched({ blockCriteria: 'other' }), provider())).not.toBe(first);
  });
});

describe('cachePut/cacheGet', () => {
  it('stores, overwrites, and misses on a different hash', async () => {
    await cache.cachePut('vid1', 'hash1', { matchesBlock: 0.98, matchesAllow: 0.02 });
    expect((await cache.cacheGet('vid1', 'hash1'))?.nouls).toEqual({ matchesBlock: 0.98, matchesAllow: 0.02 });
    expect(await cache.cacheGet('vid1', 'hash2')).toBeNull();

    await cache.cachePut('vid1', 'hash1', { matchesBlock: 0.01, matchesAllow: 0.99 });
    expect((await cache.cacheGet('vid1', 'hash1'))?.nouls).toEqual({ matchesBlock: 0.01, matchesAllow: 0.99 });
  });

  it.each([
    ['default', undefined, true],
    ['thin', true, true],
    ['rich', false, false],
  ] as const)('round-trips thinMetadata (%s)', async (_label, flag, expected) => {
    if (flag === undefined) {
      await cache.cachePut('vid1', 'hash1', { matchesBlock: 0.98 });
    } else {
      await cache.cachePut('vid1', 'hash1', { matchesBlock: 0.98 }, flag);
    }
    expect((await cache.cacheGet('vid1', 'hash1'))?.thinMetadata).toBe(expected);
  });

  it('stores compact rows with a hash dictionary and optional rich flag', async () => {
    await cache.cachePut('vid1', 'hash1', { matchesBlock: 0.98 }, true);
    await cache.cachePut('vid2', 'hash2', { matchesAllow: 0.5 }, false);
    expect(store.get('verdictCache')).toEqual({
      version: 1,
      hashes: ['hash1', 'hash2'],
      entries: [
        ['vid1', 0, 0.98, -1],
        ['vid2', 1, -1, 0.5, 1],
      ],
    });
  });

  it('replaces thin entries with rich ones and keeps rich entries when thin writes arrive', async () => {
    await cache.cachePut('vid0', 'hash0', { matchesBlock: 0.9 }, true);
    await cache.cachePut('vid0', 'hash0', { matchesBlock: 0.1 }, false);
    const replaced = await cache.cacheGet('vid0', 'hash0');
    expect(replaced?.thinMetadata).toBe(false);
    expect(replaced?.nouls).toEqual({ matchesBlock: 0.1 });

    await cache.cachePut('vid1', 'hash1', { matchesBlock: 0.98 }, false);
    await cache.cachePut('vid2', 'hash2', { matchesBlock: 0.5 }, false);
    await cache.cachePut('vid1', 'hash1', { matchesBlock: 0.01 }, true);
    const kept = await cache.cacheGet('vid1', 'hash1');
    expect(kept?.thinMetadata).toBe(false);
    expect(kept?.nouls).toEqual({ matchesBlock: 0.98 });

    const stored = store.get('verdictCache') as { entries: unknown[][] };
    expect(stored.entries.map((row) => row[0])).toEqual(['vid0', 'vid2', 'vid1']);
  });

  it('treats a storage read failure as a cache miss', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    getError = new Error('storage unavailable');
    expect(await cache.cacheGet('vid1', 'hash1')).toBeNull();
    expect(await cache.findCached('vid1', 'hash1', 'fallback')).toBeNull();
  });

  it('does not reject or persist on a non-quota write failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    setError = new Error('storage unavailable');
    await expect(cache.cachePut('vid1', 'hash1', { matchesBlock: 0.98 })).resolves.toBeUndefined();
    expect(store.has('verdictCache')).toBe(false);
    expect(setCalls).toBe(1);
  });

  it('trims the oldest entries and retries after a quota rejection', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedEntries(Array.from({ length: 10 }, (_, i) => `vid${i}`));
    setFailures = 1;
    await cache.cachePut('vid10', 'h', { matchesBlock: 0.5 });

    const stored = store.get('verdictCache') as { entries: unknown[][] };
    expect(stored.entries.length).toBeLessThan(11);
    expect(stored.entries.at(-1)?.[0]).toBe('vid10');
  });

  it('gives up after bounded quota retries and keeps previous entries', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedEntries(Array.from({ length: 5 }, (_, i) => `vid${i}`));
    const callsBefore = setCalls;

    setFailures = 99;
    await cache.cachePut('vid5', 'h', { matchesBlock: 0.1 });

    expect(setCalls - callsBefore).toBe(4);
    expect((await cache.cacheGet('vid0', 'h'))?.nouls.matchesBlock).toBe(0.9);
    expect(await cache.cacheGet('vid5', 'h')).toBeNull();
  });

  it('promotes hits and drops the oldest entry when trimming to budget', async () => {
    await seedEntries(['v0', 'v1', 'v2']);
    const size = 'verdictCache'.length + JSON.stringify(store.get('verdictCache')).length;
    quotaBytes = Math.ceil(size / 0.8);

    const writesBefore = setCalls;
    expect(await cache.cacheGet('v0', 'h')).not.toBeNull();
    expect(setCalls).toBe(writesBefore);

    await cache.cachePut('v3', 'h', { matchesBlock: 0.9 });

    cache = await freshCache();
    expect((store.get('verdictCache') as { entries: unknown[] }).entries.length).toBeLessThan(4);
    expect(await cache.cacheGet('v0', 'h')).not.toBeNull();
    expect(await cache.cacheGet('v3', 'h')).not.toBeNull();
  });
});

describe('cacheByteBudget', () => {
  it('uses 80% of the runtime quota and falls back when unusable', () => {
    expect(cache.cacheByteBudget()).toBe(Math.floor(10 * 1024 * 1024 * 0.8));
    quotaBytes = 20 * 1024 * 1024;
    expect(cache.cacheByteBudget()).toBe(Math.floor(20 * 1024 * 1024 * 0.8));
    quotaBytes = 0;
    expect(cache.cacheByteBudget()).toBe(Math.floor(10 * 1024 * 1024 * 0.8));
  });
});

describe('preloadCache', () => {
  it('reads storage once and serves cacheGet and findCached hits from memory', async () => {
    await seedEntries(['v1']);
    cache = await freshCache();
    getCalls = 0;

    await cache.preloadCache();
    await cache.preloadCache();
    expect(getCalls).toBe(1);

    const writesAfterPreload = setCalls;
    expect((await cache.cacheGet('v1', 'h'))?.nouls.matchesBlock).toBe(0.9);
    expect((await cache.findCached('v1', 'h', 'other'))?.entry.videoId).toBe('v1');
    expect(getCalls).toBe(1);
    expect(setCalls).toBe(writesAfterPreload);
  });

  it('persists writes from a preloaded store and preserves rich metadata', async () => {
    await seedEntries(['v1']);
    cache = await freshCache();
    await cache.preloadCache();

    await cache.cachePut('v2', 'h', { matchesBlock: 0.1 }, false);
    cache = await freshCache();

    expect(await cache.cacheGet('v2', 'h')).toMatchObject({
      thinMetadata: false,
      nouls: { matchesBlock: 0.1 },
    });
    expect((await cache.cacheGet('v1', 'h'))?.nouls.matchesBlock).toBe(0.9);
  });

  it.each([
    ['stored bytes in use', false],
    ['encoded size when getBytesInUse fails', true],
  ] as const)('trims an oversized store during preload using %s', async (_label, failBytesInUse) => {
    await seedEntries(Array.from({ length: 10 }, (_, i) => `v${i}`));
    quotaBytes = 200;
    if (failBytesInUse) bytesInUseError = new Error('getBytesInUse unavailable');
    cache = await freshCache();

    await cache.preloadCache();

    const stored = store.get('verdictCache') as { entries: unknown[] };
    expect(stored.entries.length).toBeLessThan(10);
    expect((await cache.cacheGet('v9', 'h'))?.videoId).toBe('v9');
  });

  it('keeps memory aligned with storage when the shrink write fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedEntries(Array.from({ length: 10 }, (_, i) => `v${i}`));
    quotaBytes = 200;
    setError = new Error('storage unavailable');
    cache = await freshCache();

    await cache.preloadCache();

    const stored = store.get('verdictCache') as { entries: unknown[] };
    expect(stored.entries).toHaveLength(10);
    expect((await cache.cacheGet('v0', 'h'))?.videoId).toBe('v0');
    expect((await cache.cacheGet('v9', 'h'))?.videoId).toBe('v9');
  });

  it('retries on a later read after a failed preload read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await seedEntries(['v1']);
    cache = await freshCache();
    failNextGet = true;

    await cache.preloadCache();
    getCalls = 0;

    expect((await cache.cacheGet('v1', 'h'))?.nouls.matchesBlock).toBe(0.9);
    expect(getCalls).toBe(1);
    expect((await cache.cacheGet('v1', 'h'))?.nouls.matchesBlock).toBe(0.9);
    expect(getCalls).toBe(1);
  });

  it('ignores malformed persisted rows', async () => {
    store.set('verdictCache', {
      version: 1,
      hashes: ['h'],
      entries: [
        ['ok', 0, 0.9, -1],
        ['short', 0, 0.9],
        ['badHash', 9, 0.9, -1],
        [42, 0, 0.9, -1],
      ],
    });
    cache = await freshCache();

    await cache.preloadCache();
    expect((await cache.cacheGet('ok', 'h'))?.nouls.matchesBlock).toBe(0.9);
    for (const id of ['short', 'badHash', '42']) {
      expect(await cache.cacheGet(id, 'h')).toBeNull();
    }
  });
});

describe('findCached', () => {
  it('prefers the primary hash, falls back, and returns null when both miss', async () => {
    expect(await cache.findCached('vid1', 'primary', 'fallback')).toBeNull();

    await cache.cachePut('vid1', 'fallback', { matchesBlock: 0.2 });
    const fallback = await cache.findCached('vid1', 'primary', 'fallback');
    expect(fallback?.viaFallback).toBe(true);
    expect(fallback?.entry.criteriaHash).toBe('fallback');

    await cache.cachePut('vid1', 'primary', { matchesBlock: 0.2 });
    const primary = await cache.findCached('vid1', 'primary', 'fallback');
    expect(primary?.viaFallback).toBe(false);
    expect(primary?.entry.criteriaHash).toBe('primary');

    await cache.cachePut('vid2', 'same', { matchesBlock: 0.2 });
    const same = await cache.findCached('vid2', 'same', 'same');
    expect(same?.viaFallback).toBe(false);
  });
});
