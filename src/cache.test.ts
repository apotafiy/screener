import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import type { CacheEntry, Schedule } from './types';
import { ProviderKind, PresetId } from './types';

type CacheModule = typeof import('./cache');
let criteriaHash!: CacheModule['criteriaHash'];
let cachePut!: CacheModule['cachePut'];
let cacheGet!: CacheModule['cacheGet'];
let cacheByteBudget!: CacheModule['cacheByteBudget'];
let findCached!: CacheModule['findCached'];
let touchLru!: CacheModule['touchLru'];
let evictToCap!: CacheModule['evictToCap'];
let trimToBudget!: CacheModule['trimToBudget'];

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

const store = new Map<string, unknown>();
let quotaBytes = 10 * 1024 * 1024;
let setCalls = 0;
let setFailures = 0;
let setError: Error | null = null;
let getError: Error | null = null;
let bytesInUseError: Error | null = null;

beforeEach(async () => {
  store.clear();
  quotaBytes = 10 * 1024 * 1024;
  setCalls = 0;
  setFailures = 0;
  setError = null;
  getError = null;
  bytesInUseError = null;
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get QUOTA_BYTES() {
          return quotaBytes;
        },
        async get(key: string) {
          if (getError) throw getError;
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
        async getBytesInUse(key: string) {
          if (bytesInUseError) throw bytesInUseError;
          const value = store.get(key);
          return value === undefined ? 0 : key.length + JSON.stringify(value).length;
        },
      },
    },
  });

  // The cache keeps a module-level hot layer, so each test needs a fresh copy.
  vi.resetModules();
  ({
    criteriaHash,
    cachePut,
    cacheGet,
    cacheByteBudget,
    findCached,
    touchLru,
    evictToCap,
    trimToBudget,
  } = await import('./cache'));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('criteriaHash', () => {
  it('changes when any relevant field changes', () => {
    const base = criteriaHash(sched());
    expect(criteriaHash(sched({ allowCriteria: 'different' }))).not.toBe(base);
    expect(criteriaHash(sched({ blockCriteria: 'different' }))).not.toBe(base);
    expect(criteriaHash(sched({ allowKeywords: ['x'] }))).not.toBe(base);
    expect(criteriaHash(sched({ blockKeywords: ['x'] }))).not.toBe(base);
  });

  it('is stable for identical schedules', () => {
    expect(criteriaHash(sched())).toBe(criteriaHash(sched()));
  });

  it('changes when provider/model changes', () => {
    const base = criteriaHash(sched());
    expect(criteriaHash(sched(), { kind: ProviderKind.Jev, presetId: PresetId.TypeSafe, baseUrl: '', model: 'a', timeoutMs: 1000 })).not.toBe(base);
    expect(
      criteriaHash(sched(), { kind: ProviderKind.Jev, presetId: PresetId.TypeSafe, baseUrl: '', model: 'a', timeoutMs: 1000 }),
    ).not.toBe(
      criteriaHash(sched(), { kind: ProviderKind.Jev, presetId: PresetId.TypeSafe, baseUrl: '', model: 'b', timeoutMs: 1000 }),
    );
  });

  it('returns a 16-character hex string', () => {
    const hash = criteriaHash(sched());
    expect(hash).toHaveLength(16);
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('handles empty schedule fields without error', () => {
    expect(() => criteriaHash(sched({
      allowCriteria: '',
      blockCriteria: '',
      allowKeywords: [],
      blockKeywords: [],
    }))).not.toThrow();
  });

  it('handles undefined name field', () => {
    expect(() => criteriaHash({ ...sched(), name: undefined as unknown as string })).not.toThrow();
  });

  it('same provider with different model yields different hash', () => {
    const base = criteriaHash(sched(), { kind: ProviderKind.Jev, presetId: PresetId.TypeSafe, baseUrl: '', model: 'jev-latest', timeoutMs: 1000 });
    expect(criteriaHash(sched(), { kind: ProviderKind.Jev, presetId: PresetId.TypeSafe, baseUrl: '', model: 'jev-1.13.0', timeoutMs: 1000 })).not.toBe(base);
  });

  it('no provider yields a hash', () => {
    const hash = criteriaHash(sched());
    expect(hash).toHaveLength(16);
  });
});

describe('cacheGet/cachePut', () => {
  it('stores and retrieves nouls', async () => {
    await cachePut('vid1', 'hash1', { matchesBlock: 0.98, matchesAllow: 0.02 });
    const got = await cacheGet('vid1', 'hash1');
    expect(got?.nouls).toEqual({ matchesBlock: 0.98, matchesAllow: 0.02 });
  });

  it('misses on different hash', async () => {
    await cachePut('vid1', 'hash1', { matchesBlock: 0.98 });
    expect(await cacheGet('vid1', 'hash2')).toBeNull();
  });

  it('overwrites on re-put of same key', async () => {
    await cachePut('vid1', 'hash1', { matchesBlock: 0.98 });
    await cachePut('vid1', 'hash1', { matchesBlock: 0.01, matchesAllow: 0.99 });
    const got = await cacheGet('vid1', 'hash1');
    expect(got?.nouls).toEqual({ matchesBlock: 0.01, matchesAllow: 0.99 });
  });

  it('defaults thinMetadata to true', async () => {
    await cachePut('vid1', 'hash1', { matchesBlock: 0.98 });
    const got = await cacheGet('vid1', 'hash1');
    expect(got?.thinMetadata).toBe(true);
  });

  it('round-trips thinMetadata', async () => {
    await cachePut('vid1', 'hash1', { matchesBlock: 0.98 }, true);
    const got = await cacheGet('vid1', 'hash1');
    expect(got?.thinMetadata).toBe(true);
  });

  it('stores rich entries with the optional rich flag', async () => {
    await cachePut('vid1', 'hash1', { matchesBlock: 0.98 }, false);
    const stored = store.get('verdictCache') as { entries: unknown[][] };
    expect(stored.entries[0]).toHaveLength(5);
    expect(stored.entries[0]?.[4]).toBe(1);
  });

  it('stores thin entries without the optional rich flag', async () => {
    await cachePut('vid1', 'hash1', { matchesBlock: 0.98 }, true);
    const stored = store.get('verdictCache') as { entries: unknown[][] };
    expect(stored.entries[0]).toHaveLength(4);
  });

  it('stores compact rows with a hash dictionary and no title', async () => {
    await cachePut('vid1', 'hash1', { matchesBlock: 0.98 }, true);
    const stored = store.get('verdictCache');
    expect(stored).toEqual({
      version: 1,
      hashes: ['hash1'],
      entries: [['vid1', 0, 0.98, -1]],
    });
    expect(JSON.stringify(stored)).not.toContain('title');
  });

  it('replaces a thin entry with a rich one', async () => {
    await cachePut('vid1', 'hash1', { matchesBlock: 0.9 }, true);
    await cachePut('vid1', 'hash1', { matchesBlock: 0.1 }, false);
    const got = await cacheGet('vid1', 'hash1');
    expect(got?.thinMetadata).toBe(false);
    expect(got?.nouls).toEqual({ matchesBlock: 0.1 });
  });

  it('keeps and promotes a rich entry when a thin write arrives', async () => {
    await cachePut('vid1', 'hash1', { matchesBlock: 0.98 }, false);
    await cachePut('vid2', 'hash2', { matchesBlock: 0.5 }, false);
    await cachePut('vid1', 'hash1', { matchesBlock: 0.01 }, true);

    const got = await cacheGet('vid1', 'hash1');
    expect(got?.thinMetadata).toBe(false);
    expect(got?.nouls).toEqual({ matchesBlock: 0.98 });

    const stored = store.get('verdictCache') as { entries: unknown[][] };
    expect(stored.entries.map((e) => e[0])).toEqual(['vid2', 'vid1']);
  });

  it('treats a storage read failure as a cache miss', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    getError = new Error('storage unavailable');
    expect(await cacheGet('vid1', 'hash1')).toBeNull();
    expect(await findCached('vid1', 'hash1', 'fallback')).toBeNull();
  });

  it('still reads when the byte-size check fails', async () => {
    bytesInUseError = new Error('getBytesInUse unavailable');
    await cachePut('vid1', 'hash1', { matchesBlock: 0.98 });
    expect((await cacheGet('vid1', 'hash1'))?.nouls.matchesBlock).toBe(0.98);
  });

  it('does not reject on a non-quota write failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    setError = new Error('storage unavailable');
    await expect(cachePut('vid1', 'hash1', { matchesBlock: 0.98 })).resolves.toBeUndefined();
    expect(store.has('verdictCache')).toBe(false);
    expect(setCalls).toBe(1);
  });

  it('does not persist LRU promotion on a cache hit', async () => {
    await cachePut('vid1', 'hash1', { matchesBlock: 0.98 });
    const callsAfterPut = setCalls;
    expect(await cacheGet('vid1', 'hash1')).not.toBeNull();
    expect(await findCached('vid1', 'hash1', 'fallback')).not.toBeNull();
    expect(setCalls).toBe(callsAfterPut);
  });

  it('trims the oldest entries and retries after a quota rejection', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < 10; i++) {
      await cachePut(`vid${i}`, 'hash1', { matchesBlock: 0.5 });
    }

    setFailures = 1;
    await cachePut('vid10', 'hash1', { matchesBlock: 0.5 });

    const stored = store.get('verdictCache') as { entries: unknown[][] };
    expect(stored.entries.length).toBeLessThan(11);
    expect(stored.entries.at(-1)?.[0]).toBe('vid10');
  });

  it('gives up after bounded quota retries and keeps the previous entries', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < 5; i++) {
      await cachePut(`vid${i}`, 'hash1', { matchesBlock: 0.98 });
    }
    const callsAfterSeed = setCalls;

    setFailures = 99;
    await cachePut('vid5', 'hash1', { matchesBlock: 0.1 });

    // One initial attempt plus MAX_QUOTA_RETRIES (3) retries.
    expect(setCalls - callsAfterSeed).toBe(4);
    expect((await cacheGet('vid0', 'hash1'))?.nouls.matchesBlock).toBe(0.98);
    expect(await cacheGet('vid5', 'hash1')).toBeNull();
  });
});

describe('byte budget', () => {
  const e = (id: string): CacheEntry => ({
    videoId: id,
    criteriaHash: 'h',
    nouls: { matchesBlock: 0.5 },
    thinMetadata: true,
  });

  it('uses 80% of the runtime local quota', () => {
    expect(cacheByteBudget()).toBe(Math.floor(10 * 1024 * 1024 * 0.8));
    quotaBytes = 20 * 1024 * 1024;
    expect(cacheByteBudget()).toBe(Math.floor(20 * 1024 * 1024 * 0.8));
  });

  it('falls back to the Chrome 114 quota when the runtime value is unusable', () => {
    quotaBytes = 0;
    expect(cacheByteBudget()).toBe(Math.floor(10 * 1024 * 1024 * 0.8));
  });

  it('trimToBudget drops oldest entries until the encoded store fits', () => {
    const entries = Array.from({ length: 20 }, (_, i) => e(`v${i}`));
    trimToBudget(entries, 160);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.length).toBeLessThan(20);
    expect(entries.at(-1)?.videoId).toBe('v19');
  });

  it('trimToBudget empties the list when nothing fits', () => {
    const entries = [e('a'), e('b')];
    trimToBudget(entries, 0);
    expect(entries).toEqual([]);
  });
});

describe('findCached', () => {
  it('returns the primary hit first', async () => {
    await cachePut('vid1', 'primary', { matchesBlock: 0.2 });
    const hit = await findCached('vid1', 'primary', 'fallback');
    expect(hit?.viaFallback).toBe(false);
    expect(hit?.entry.criteriaHash).toBe('primary');
  });

  it('falls back when the primary slot misses', async () => {
    await cachePut('vid1', 'fallback', { matchesBlock: 0.2 });
    const hit = await findCached('vid1', 'primary', 'fallback');
    expect(hit?.viaFallback).toBe(true);
    expect(hit?.entry.criteriaHash).toBe('fallback');
  });

  it('returns null when both slots miss', async () => {
    expect(await findCached('vid1', 'primary', 'fallback')).toBeNull();
  });

  it('stays on the primary when both hashes match', async () => {
    await cachePut('vid1', 'same', { matchesBlock: 0.2 });
    const hit = await findCached('vid1', 'same', 'same');
    expect(hit?.viaFallback).toBe(false);
  });
});

describe('LRU helpers', () => {
  const e = (id: string): CacheEntry => ({ videoId: id, criteriaHash: 'h', nouls: { matchesBlock: 0.5 } });

  it('touchLru moves to end and returns entry', () => {
    const entries = [e('a'), e('b'), e('c')];
    const t = touchLru(entries, 'a', 'h');
    expect(t?.videoId).toBe('a');
    expect(entries.map((x) => x.videoId)).toEqual(['b', 'c', 'a']);
  });

  it('touchLru returns null on miss', () => {
    const entries = [e('a')];
    expect(touchLru(entries, 'zzz', 'h')).toBeNull();
  });

  it('evictToCap drops from the front', () => {
    const entries = [e('a'), e('b'), e('c'), e('d'), e('e')];
    evictToCap(entries, 3);
    expect(entries.map((x) => x.videoId)).toEqual(['c', 'd', 'e']);
  });

  it('evictToCap leaves list untouched when under cap', () => {
    const entries = [e('a'), e('b')];
    evictToCap(entries, 5);
    expect(entries.length).toBe(2);
  });
});
