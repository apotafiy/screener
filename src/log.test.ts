import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogEntry } from './types';
import { EvaluationSource, Strictness, Verdict, VerdictSource } from './types';
import { appendLogs, buildLogEntries, clearLog, loadLog } from './log';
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
