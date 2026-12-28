import type { EvaluationSource, Judgement, LogEntry, Strictness } from './types';
import { Verdict, VerdictSource } from './types';
import { withLock } from './mutex';

const LOG_KEY = 'decisionLog';
export const MAX_LOG_ENTRIES = 1000;

export interface LogEntryBatch {
  timestamp: number;
  videoId: string;
  title: string;
  surface: EvaluationSource;
  decisions: Judgement[];
  strictness?: Strictness;
}

/** Projects one check's per-schedule judgements into audit rows. */
export function buildLogEntries(batch: LogEntryBatch): LogEntry[] {
  const { timestamp, videoId, title, surface, decisions, strictness } = batch;
  return decisions.map((d) => ({
    timestamp,
    videoId,
    title,
    surface,
    scheduleId: d.scheduleId,
    scheduleName: d.scheduleName,
    verdict: d.verdict,
    reason: d.reason,
    source: d.source,
    error: d.error,
    viaFallback: d.viaFallback,
    strictness,
    lowConfidence: d.lowConfidence,
    nouls: d.nouls,
  }));
}

const UNKNOWN_SURFACE = 'unknown' as const;
const LOG_SURFACE_ORDER = [
  'watch',
  'search',
  'trending',
  'subscriptions',
  UNKNOWN_SURFACE,
] as const;

export type LogSummarySurface = (typeof LOG_SURFACE_ORDER)[number];

export interface LogSummary {
  total: number;
  blocks: number;
  cacheHits: number;
  /** Rows that could come from the cache: cache hits plus fresh AI decisions. */
  modelDecisions: number;
  surfaces: { surface: LogSummarySurface; count: number }[];
}

/** Summarizes the retained decision rows without touching storage. */
export function summarizeLog(entries: LogEntry[]): LogSummary {
  let blocks = 0;
  let cacheHits = 0;
  let modelDecisions = 0;
  const surfaceCounts = new Map<LogSummarySurface, number>();

  for (const entry of entries) {
    if (entry.verdict === Verdict.Block) blocks++;
    if (entry.source === VerdictSource.Cache) {
      cacheHits++;
      modelDecisions++;
    } else if (entry.source === VerdictSource.Ai) {
      modelDecisions++;
    }

    const surface = LOG_SURFACE_ORDER.includes(entry.surface as LogSummarySurface)
      ? (entry.surface as LogSummarySurface)
      : UNKNOWN_SURFACE;
    surfaceCounts.set(surface, (surfaceCounts.get(surface) ?? 0) + 1);
  }

  return {
    total: entries.length,
    blocks,
    cacheHits,
    modelDecisions,
    surfaces: LOG_SURFACE_ORDER
      .map((surface) => ({ surface, count: surfaceCounts.get(surface) ?? 0 }))
      .filter(({ count }) => count > 0),
  };
}

export async function loadLog(): Promise<LogEntry[]> {
  const raw = await chrome.storage.local.get(LOG_KEY);
  const arr = raw[LOG_KEY];
  if (!Array.isArray(arr)) return [];
  return arr as LogEntry[];
}

/**
 * Appends one check's decisions in a single read-modify-write, so a stacked
 * check stays contiguous and does not take the lock once per schedule.
 */
export async function appendLogs(entries: LogEntry[]): Promise<void> {
  if (entries.length === 0) return;
  await withLock(async () => {
    const log = await loadLog();
    log.push(...entries);
    while (log.length > MAX_LOG_ENTRIES) log.shift();
    await chrome.storage.local.set({ [LOG_KEY]: log });
  });
}

export async function clearLog(): Promise<void> {
  await chrome.storage.local.remove(LOG_KEY);
}
