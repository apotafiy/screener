import {
  cacheByteBudget,
  getCacheStats,
  MAX_ENTRIES as MAX_CACHE_ENTRIES,
  type CacheStats,
} from '../cache';
import { MAX_LOG_ENTRIES } from '../log';
import { isTempAllow } from '../temp-allows';

const DEFAULT_QUOTA_BYTES = 10 * 1024 * 1024;

const LOCAL_KEYS = [
  'verdictCache',
  'decisionLog',
  'blockedStats',
  'tempAllows',
  'settings',
] as const;
const SESSION_KEYS = ['fallbackNotices'] as const;

type StorageAreaWithQuota = chrome.storage.StorageArea & { QUOTA_BYTES?: number };

export interface StorageCategoryStats {
  bytes: number;
  percent: number;
  entries?: number;
  maxEntries?: number;
  entriesPercent?: number;
  uniqueCriteria?: number;
  richEntries?: number;
  thinEntries?: number;
  budgetBytes?: number;
  budgetPercent?: number;
  grants?: number;
}

export interface StorageStats {
  usedBytes: number;
  quotaBytes: number;
  usedPercent: number;
  categories: Record<string, StorageCategoryStats>;
}

export interface StartupStats {
  storage: {
    local: StorageStats;
    session: StorageStats;
  };
}

export interface StartupStatsInput {
  local: StorageStats;
  session: StorageStats;
  values: {
    decisionLog?: unknown;
    tempAllows?: unknown;
  };
  sessionValues?: {
    fallbackNotices?: unknown;
  };
  cache: CacheStats | null;
  cacheBudgetBytes: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function percent(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return 0;
  return Math.round((part / whole) * 10000) / 100;
}

/** Reads byte usage for an area and breaks it down by the known storage keys. */
async function readStorageAreaStats(
  area: StorageAreaWithQuota,
  keys: readonly string[],
): Promise<StorageStats> {
  const quotaBytes = typeof area.QUOTA_BYTES === 'number' && area.QUOTA_BYTES > 0
    ? area.QUOTA_BYTES
    : DEFAULT_QUOTA_BYTES;
  const usedBytes = await area.getBytesInUse(null);
  const keyBytes = await Promise.all(
    keys.map((key) => area.getBytesInUse(key).catch(() => 0)),
  );

  const categories: Record<string, StorageCategoryStats> = {};
  let knownBytes = 0;
  keys.forEach((key, index) => {
    const bytes = keyBytes[index] ?? 0;
    knownBytes += bytes;
    categories[key] = { bytes, percent: percent(bytes, quotaBytes) };
  });
  const otherBytes = Math.max(0, usedBytes - knownBytes);
  categories.other = { bytes: otherBytes, percent: percent(otherBytes, quotaBytes) };

  return {
    usedBytes,
    quotaBytes,
    usedPercent: percent(usedBytes, quotaBytes),
    categories,
  };
}

/** Builds the printable startup snapshot from raw storage values. */
function cloneCategories(
  categories: Record<string, StorageCategoryStats>,
): Record<string, StorageCategoryStats> {
  return Object.fromEntries(
    Object.entries(categories).map(([key, stats]) => [key, { ...stats }]),
  );
}

function updateCategory(
  categories: Record<string, StorageCategoryStats>,
  key: string,
  patch: Partial<StorageCategoryStats>,
): void {
  if (categories[key]) categories[key] = { ...categories[key], ...patch };
}

export function buildStartupStats(input: StartupStatsInput): StartupStats {
  const { local, session, values, cache } = input;

  const logRows = Array.isArray(values.decisionLog) ? values.decisionLog.length : 0;

  let videos = 0;
  let grants = 0;
  if (isRecord(values.tempAllows)) {
    for (const entry of Object.values(values.tempAllows)) {
      if (!Array.isArray(entry)) continue;
      const validGrants = entry.filter(isTempAllow).length;
      if (validGrants === 0) continue;
      videos++;
      grants += validGrants;
    }
  }

  const fallbackNotices = isRecord(input.sessionValues?.fallbackNotices)
    ? Object.values(input.sessionValues.fallbackNotices).filter(
        (notice) => isRecord(notice) && typeof notice.scheduleInstanceKey === 'string',
      ).length
    : 0;

  const localCategories = cloneCategories(local.categories);
  const cacheStats = cache ?? {
    entries: 0,
    maxEntries: MAX_CACHE_ENTRIES,
    uniqueCriteria: 0,
    richEntries: 0,
    thinEntries: 0,
  };
  const cacheBytes = localCategories.verdictCache?.bytes ?? 0;
  const budgetBytes = input.cacheBudgetBytes;
  updateCategory(localCategories, 'verdictCache', {
    entries: cacheStats.entries,
    maxEntries: cacheStats.maxEntries,
    entriesPercent: percent(cacheStats.entries, cacheStats.maxEntries),
    uniqueCriteria: cacheStats.uniqueCriteria,
    richEntries: cacheStats.richEntries,
    thinEntries: cacheStats.thinEntries,
    budgetBytes,
    budgetPercent: percent(cacheBytes, budgetBytes),
  });
  updateCategory(localCategories, 'decisionLog', {
    entries: logRows,
    maxEntries: MAX_LOG_ENTRIES,
    entriesPercent: percent(logRows, MAX_LOG_ENTRIES),
  });
  updateCategory(localCategories, 'tempAllows', { entries: videos, grants });

  const sessionCategories = cloneCategories(session.categories);
  updateCategory(sessionCategories, 'fallbackNotices', { entries: fallbackNotices });

  return {
    storage: {
      local: { ...local, categories: localCategories },
      session: { ...session, categories: sessionCategories },
    },
  };
}

/** Collects storage and feature utilization stats for the service-worker console. */
export async function collectStartupStats(): Promise<StartupStats> {
  const [local, session, values, sessionValues, cache] = await Promise.all([
    readStorageAreaStats(chrome.storage.local, LOCAL_KEYS),
    readStorageAreaStats(chrome.storage.session, SESSION_KEYS),
    chrome.storage.local.get(['decisionLog', 'tempAllows']),
    chrome.storage.session.get(['fallbackNotices']),
    getCacheStats(),
  ]);
  return buildStartupStats({
    local,
    session,
    values,
    sessionValues,
    cache,
    cacheBudgetBytes: cacheByteBudget(),
  });
}

/** Logs startup diagnostics without ever failing service-worker startup. */
export async function logStartupStats(): Promise<void> {
  try {
    const stats = await collectStartupStats();
    console.info('Screener: startup stats', stats);
  } catch (err) {
    console.warn('Screener: failed to collect startup stats', err);
  }
}
