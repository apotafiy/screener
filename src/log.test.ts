import { describe, expect, it, beforeEach, vi } from 'vitest';
import type { LogEntry } from './types';
import { EvaluationSource, Strictness, Verdict, VerdictSource } from './types';
import { appendLogs, buildLogEntries, clearLog, loadLog } from './log';

const store = new Map<string, unknown>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        async get(key: string) {
          return { [key]: store.get(key) };
        },
        async set(obj: Record<string, unknown>) {
          for (const [k, v] of Object.entries(obj)) store.set(k, v);
        },
        async remove(key: string) {
          store.delete(key);
        },
      },
    },
  });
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
    expect(entries.map((e) => e.timestamp)).toEqual([123, 123, 123]);
    expect(entries[0]).toMatchObject({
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
  });

  it('returns no rows for no decisions', () => {
    expect(buildLogEntries({
      timestamp: 1,
      videoId: 'v1',
      title: 'A video',
      surface: EvaluationSource.Watch,
      decisions: [],
    })).toEqual([]);
  });
});

describe('appendLogs', () => {
  it('appends a batch in order', async () => {
    await appendLogs([entry(1), entry(2)]);
    expect((await loadLog()).map((e) => e.videoId)).toEqual(['v1', 'v2']);
  });

  it('keeps existing rows', async () => {
    await appendLogs([entry(1)]);
    await appendLogs([entry(2)]);
    expect((await loadLog()).map((e) => e.videoId)).toEqual(['v1', 'v2']);
  });

  it('does nothing for an empty batch', async () => {
    await appendLogs([]);
    expect(await loadLog()).toEqual([]);
  });

  it('caps at 1000 rows, dropping the oldest', async () => {
    const batch = Array.from({ length: 1001 }, (_, i) => entry(i));
    await appendLogs(batch);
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
