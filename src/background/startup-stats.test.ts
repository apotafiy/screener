import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildStartupStats,
  collectStartupStats,
  logStartupStats,
  type StorageStats,
} from './startup-stats';

function storageArea(initial: Record<string, unknown>, quota = 10000) {
  const data = new Map<string, unknown>(Object.entries(initial));
  const bytesOf = (key: string, value: unknown) =>
    new TextEncoder().encode(key + JSON.stringify(value)).length;

  return {
    QUOTA_BYTES: quota,
    async get(keys?: string | string[] | null) {
      if (keys == null) return Object.fromEntries(data);
      const wanted = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const key of wanted) {
        if (data.has(key)) out[key] = data.get(key);
      }
      return out;
    },
    async getBytesInUse(keys?: string | string[] | null) {
      if (keys == null) {
        let total = 0;
        for (const [key, value] of data) total += bytesOf(key, value);
        return total;
      }
      const wanted = Array.isArray(keys) ? keys : [keys];
      let total = 0;
      for (const key of wanted) {
        if (data.has(key)) total += bytesOf(key, data.get(key));
      }
      return total;
    },
    bytesOf,
  };
}

function storageStats(overrides: Partial<StorageStats> = {}): StorageStats {
  return {
    usedBytes: 1200,
    quotaBytes: 10000,
    usedPercent: 12,
    categories: {
      verdictCache: { bytes: 800, percent: 8 },
      decisionLog: { bytes: 200, percent: 2 },
      blockedStats: { bytes: 100, percent: 1 },
      tempAllows: { bytes: 50, percent: 0.5 },
      settings: { bytes: 40, percent: 0.4 },
      other: { bytes: 10, percent: 0.1 },
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubGlobal('chrome', { storage: { local: { QUOTA_BYTES: 10000 } } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('buildStartupStats', () => {
  it('summarizes storage categories, cache use, and feature counts', () => {
    const stats = buildStartupStats({
      local: storageStats(),
      session: storageStats({
        usedBytes: 100,
        usedPercent: 1,
        categories: {
          fallbackNotices: { bytes: 100, percent: 1 },
          other: { bytes: 0, percent: 0 },
        },
      }),
      sessionValues: {
        fallbackNotices: {
          s1: { scheduleInstanceKey: '2026-01-01' },
          s2: { scheduleInstanceKey: '2026-01-02' },
        },
      },
      cache: {
        entries: 10,
        maxEntries: 100000,
        uniqueCriteria: 2,
        richEntries: 3,
        thinEntries: 7,
      },
      cacheBudgetBytes: 8000,
      values: {
        decisionLog: [{}, {}, {}, {}, {}],
        tempAllows: {
          v1: [{ scheduleId: 's1', windowEndTs: 1 }],
          v2: [{ scheduleId: 's1', windowEndTs: 1 }, { scheduleId: 's2', windowEndTs: 2 }],
          v3: [],
        },
      },
    });

    expect(stats).toEqual({
      storage: {
        local: storageStats({
          categories: {
            verdictCache: {
              bytes: 800,
              percent: 8,
              entries: 10,
              maxEntries: 100000,
              entriesPercent: 0.01,
              uniqueCriteria: 2,
              richEntries: 3,
              thinEntries: 7,
              budgetBytes: 8000,
              budgetPercent: 10,
            },
            decisionLog: {
              bytes: 200,
              percent: 2,
              entries: 5,
              maxEntries: 1000,
              entriesPercent: 0.5,
            },
            blockedStats: { bytes: 100, percent: 1 },
            tempAllows: { bytes: 50, percent: 0.5, entries: 2, grants: 3 },
            settings: { bytes: 40, percent: 0.4 },
            other: { bytes: 10, percent: 0.1 },
          },
        }),
        session: storageStats({
          usedBytes: 100,
          usedPercent: 1,
          categories: {
            fallbackNotices: { bytes: 100, percent: 1, entries: 2 },
            other: { bytes: 0, percent: 0 },
          },
        }),
      },
    });
  });

  it('tolerates missing or malformed stored values', () => {
    const stats = buildStartupStats({
      local: storageStats(),
      session: storageStats({
        categories: {
          fallbackNotices: { bytes: 100, percent: 1 },
          other: { bytes: 0, percent: 0 },
        },
      }),
      cache: null,
      cacheBudgetBytes: 8000,
      sessionValues: {
        fallbackNotices: {
          s1: {},
          s2: { scheduleInstanceKey: '2026-01-01' },
        },
      },
      values: {
        decisionLog: 'not an array',
        tempAllows: { v1: [{}, null] },
      },
    });

    expect(stats.storage.local.categories.verdictCache).toMatchObject({
      entries: 0,
      maxEntries: 100000,
      entriesPercent: 0,
      uniqueCriteria: 0,
      richEntries: 0,
      thinEntries: 0,
      budgetBytes: 8000,
    });
    expect(stats.storage.local.categories.decisionLog).toMatchObject({
      entries: 0,
      maxEntries: 1000,
      entriesPercent: 0,
    });
    expect(stats.storage.local.categories.tempAllows).toMatchObject({
      entries: 0,
      grants: 0,
    });
    expect(stats.storage.session.categories.fallbackNotices).toMatchObject({ entries: 1 });
    expect(stats.storage.local.categories.blockedStats?.entries).toBeUndefined();
    expect(stats.storage.local.categories.settings?.entries).toBeUndefined();
    expect(stats.storage.local.categories.other?.entries).toBeUndefined();
  });
});

describe('collectStartupStats', () => {
  it('collects readable stats without logging secret values', async () => {
    const apiKey = 'super-secret-key';
    const fallbackApiKey = 'super-secret-fallback';
    const local = storageArea({
      apiKey,
      fallbackApiKey,
      decisionLog: [{}, {}],
      tempAllows: { v1: [{ scheduleId: 's1', windowEndTs: 1 }] },
      verdictCache: {
        version: 1,
        hashes: ['h1', 'h2'],
        entries: [
          ['v1', 0, 0.1, 0.9],
          ['v2', 1, -1, 0.5, 1],
        ],
      },
    });
    const session = storageArea({
      fallbackNotices: { s1: { scheduleId: 's1', scheduleInstanceKey: '2026-01-01' } },
    });
    vi.stubGlobal('chrome', { storage: { local, session } });
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});

    await logStartupStats();

    expect(info).toHaveBeenCalledTimes(1);
    const [label, stats] = info.mock.calls[0]!;
    expect(label).toBe('Screener: startup stats');
    expect(stats).toMatchObject({
      storage: {
        local: {
          categories: {
            verdictCache: {
              entries: 2,
              maxEntries: 100000,
              uniqueCriteria: 2,
              richEntries: 1,
              thinEntries: 1,
            },
            decisionLog: { entries: 2, maxEntries: 1000 },
            tempAllows: { entries: 1, grants: 1 },
          },
        },
        session: {
          categories: { fallbackNotices: { entries: 1 } },
        },
      },
    });
    const storage = (stats as {
      storage: { local: StorageStats; session: StorageStats };
    }).storage;
    expect(storage.local.categories.apiKey).toBeUndefined();
    expect(storage.local.categories.fallbackApiKey).toBeUndefined();
    expect(storage.local.categories.other?.bytes).toBe(
      local.bytesOf('apiKey', apiKey) + local.bytesOf('fallbackApiKey', fallbackApiKey),
    );
    expect(storage.local.categories.blockedStats?.entries).toBeUndefined();
    expect(storage.local.categories.settings?.entries).toBeUndefined();
    expect(storage.local.categories.other?.entries).toBeUndefined();
    expect(storage.session.categories.other?.entries).toBeUndefined();
    expect(JSON.stringify(stats)).not.toContain(apiKey);
    expect(JSON.stringify(stats)).not.toContain(fallbackApiKey);
  });

  it('can collect directly without throwing', async () => {
    const local = storageArea({});
    const session = storageArea({});
    vi.stubGlobal('chrome', { storage: { local, session } });

    await expect(collectStartupStats()).resolves.toMatchObject({
      storage: {
        local: {
          categories: {
            decisionLog: { entries: 0, maxEntries: 1000, entriesPercent: 0 },
            tempAllows: { entries: 0, grants: 0 },
          },
        },
        session: {
          categories: { fallbackNotices: { entries: 0 } },
        },
      },
    });
  });
});
