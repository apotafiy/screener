import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogEntry } from './types';
import { EvaluationSource, Strictness, Verdict, VerdictSource } from './types';
import { appendLogs, buildLogEntries, clearLog, loadLog, summarizeLog } from './log';
import { stubLocalStorage } from './test-utils';

let storage: ReturnType<typeof stubLocalStorage>;

beforeEach(() => {
  storage = stubLocalStorage();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function entry(i: number): LogEntry {
  return {
    timestamp: i,
    videoId: `v${i}`,
    title: `title ${i}`,
    scheduleId: 's1',
    scheduleName: 'Test',
    verdict: Verdict.Allow,
    source: VerdictSource.Cache,
  };
}

describe('buildLogEntries', () => {
  it('builds one row per decision and carries the surface', () => {
    const entries = buildLogEntries({
      timestamp: 123,
      videoId: 'v1',
      title: 'A video',
      surface: EvaluationSource.Search,
      strictness: Strictness.Medium,
      decisions: [
        {
          verdict: Verdict.Block,
          source: VerdictSource.Ai,
          scheduleId: 's1',
          scheduleName: 'Work hours',
          reason: 'matches block criteria',
          nouls: { matchesBlock: 0.92 },
          lowConfidence: true,
          viaFallback: true,
        },
        {
          verdict: Verdict.Allow,
          source: VerdictSource.Bypass,
          scheduleId: 's2',
          scheduleName: 'Evening',
        },
        {
          verdict: Verdict.Allow,
          source: VerdictSource.Error,
          scheduleId: 's3',
          scheduleName: 'Late',
          error: 'timed out',
        },
      ],
    });

    expect(entries).toHaveLength(3);
    expect(entries[0]).toEqual({
      timestamp: 123,
      videoId: 'v1',
      title: 'A video',
      surface: EvaluationSource.Search,
      scheduleId: 's1',
      scheduleName: 'Work hours',
      verdict: Verdict.Block,
      source: VerdictSource.Ai,
      reason: 'matches block criteria',
      nouls: { matchesBlock: 0.92 },
      lowConfidence: true,
      viaFallback: true,
      strictness: Strictness.Medium,
    });
    expect(entries[1]).toMatchObject({
      surface: EvaluationSource.Search,
      scheduleId: 's2',
      source: VerdictSource.Bypass,
    });
    expect(entries[2]).toMatchObject({
      surface: EvaluationSource.Search,
      scheduleId: 's3',
      source: VerdictSource.Error,
      error: 'timed out',
    });
    expect(buildLogEntries({
      timestamp: 1,
      videoId: 'v1',
      title: 'A video',
      surface: EvaluationSource.Watch,
      decisions: [],
    })).toEqual([]);
  });
});

describe('summarizeLog', () => {
  it('returns empty totals when there are no rows', () => {
    expect(summarizeLog([])).toEqual({
      total: 0,
      blocks: 0,
      cacheHits: 0,
      modelDecisions: 0,
      surfaces: [],
    });
  });

  it('counts per-row block rate, cache/AI decisions, and surface shares in order', () => {
    const entries: LogEntry[] = [
      { ...entry(1), surface: EvaluationSource.Watch, source: VerdictSource.Cache },
      {
        ...entry(2),
        surface: EvaluationSource.Watch,
        source: VerdictSource.Ai,
        verdict: Verdict.Block,
      },
      {
        ...entry(3),
        surface: EvaluationSource.Search,
        source: VerdictSource.Cache,
        verdict: Verdict.Block,
      },
      { ...entry(4), surface: EvaluationSource.Watch, source: VerdictSource.Keyword },
      { ...entry(5), surface: EvaluationSource.Trending, source: VerdictSource.Ai },
      { ...entry(6), surface: undefined, source: VerdictSource.Bypass },
      { ...entry(7), surface: EvaluationSource.Subscriptions, source: VerdictSource.Error },
    ];

    expect(summarizeLog(entries)).toEqual({
      total: 7,
      blocks: 2,
      cacheHits: 2,
      modelDecisions: 4,
      surfaces: [
        { surface: 'watch', count: 3 },
        { surface: 'search', count: 1 },
        { surface: 'trending', count: 1 },
        { surface: 'subscriptions', count: 1 },
        { surface: 'unknown', count: 1 },
      ],
    });
  });

  it('handles logs with no cacheable decisions', () => {
    const entries: LogEntry[] = [
      { ...entry(1), surface: EvaluationSource.Watch, source: VerdictSource.Keyword },
      { ...entry(2), surface: EvaluationSource.Watch, source: VerdictSource.Bypass },
      { ...entry(3), surface: undefined, source: VerdictSource.Error },
    ];

    expect(summarizeLog(entries)).toEqual({
      total: 3,
      blocks: 0,
      cacheHits: 0,
      modelDecisions: 0,
      surfaces: [
        { surface: 'watch', count: 2 },
        { surface: 'unknown', count: 1 },
      ],
    });
  });

  it('groups unsupported surfaces as unknown and handles a single row', () => {
    const entries: LogEntry[] = [
      {
        ...entry(1),
        surface: EvaluationSource.Test,
        source: VerdictSource.Cache,
        verdict: Verdict.Block,
      },
    ];

    expect(summarizeLog(entries)).toEqual({
      total: 1,
      blocks: 1,
      cacheHits: 1,
      modelDecisions: 1,
      surfaces: [{ surface: 'unknown', count: 1 }],
    });
  });
});

describe('appendLogs', () => {
  it('appends batches in order and keeps existing rows', async () => {
    await appendLogs([entry(1), entry(2)]);
    await appendLogs([entry(3)]);
    expect((await loadLog()).map((e) => e.videoId)).toEqual(['v1', 'v2', 'v3']);
  });

  it('does nothing for an empty batch', async () => {
    await appendLogs([]);
    expect(storage.set).not.toHaveBeenCalled();
  });

  it('caps at 1000 rows, dropping the oldest', async () => {
    await appendLogs(Array.from({ length: 1001 }, (_, i) => entry(i)));
    const log = await loadLog();
    expect(log).toHaveLength(1000);
    expect(log[0]!.videoId).toBe('v1');
    expect(log[999]!.videoId).toBe('v1000');
  });
});

describe('clearLog', () => {
  it('removes every row', async () => {
    await appendLogs([entry(1)]);
    await clearLog();
    expect(await loadLog()).toEqual([]);
  });
});
