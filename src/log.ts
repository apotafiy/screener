import type { EvaluationSource, Judgement, LogEntry, Strictness } from './types';
import { withLock } from './mutex';

const LOG_KEY = 'decisionLog';
const MAX_ENTRIES = 1000;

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
    while (log.length > MAX_ENTRIES) log.shift();
    await chrome.storage.local.set({ [LOG_KEY]: log });
  });
}

export async function clearLog(): Promise<void> {
  await chrome.storage.local.remove(LOG_KEY);
}
