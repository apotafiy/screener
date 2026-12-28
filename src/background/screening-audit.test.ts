import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EvaluationSource, Strictness, Verdict, VerdictSource } from '../types';
import type { FinalJudgement, Judgement } from '../types';
import { loadLog } from '../log';
import { stubLocalStorage } from '../test-utils';
import { recordScreeningAudit, shouldCountSearchBlock } from './screening-audit';

let storage: ReturnType<typeof stubLocalStorage>;

beforeEach(() => {
  storage = stubLocalStorage();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const blockedDecision: Judgement = {
  verdict: Verdict.Block,
  source: VerdictSource.Ai,
  scheduleId: 's1',
  scheduleName: 'Work hours',
  reason: 'matches block criteria',
  nouls: { matchesBlock: 0.92 },
};

const blockedFinal: FinalJudgement = {
  verdict: Verdict.Block,
  source: VerdictSource.Ai,
};

describe('recordScreeningAudit', () => {
  it('logs search-card decisions with the surface and schedule data', async () => {
    const record = {
      videoId: 'v1',
      surface: EvaluationSource.Search,
      final: blockedFinal,
      decisions: [blockedDecision],
      metadata: { title: 'Mining video', channel: 'SomeChannel' },
      strictness: Strictness.High,
      now: 123,
      searchQuery: 'secret search query',
      pageUrl: 'https://www.youtube.com/results?search_query=secret',
    };

    await recordScreeningAudit(record);

    const rows = await loadLog();
    expect(rows).toEqual([{
      timestamp: 123,
      videoId: 'v1',
      title: 'Mining video',
      surface: EvaluationSource.Search,
      scheduleId: 's1',
      scheduleName: 'Work hours',
      verdict: Verdict.Block,
      source: VerdictSource.Ai,
      reason: 'matches block criteria',
      strictness: Strictness.High,
      nouls: { matchesBlock: 0.92 },
    }]);
    const rowKeys = Object.keys(rows[0]!);
    expect(rowKeys).not.toContain('searchQuery');
    expect(rowKeys).not.toContain('pageUrl');
    const persisted = JSON.stringify(storage.store.get('decisionLog'));
    expect(persisted).not.toContain('secret search query');
    expect(persisted).not.toContain('search_query');
  });

  it('leaves the title blank when metadata is unavailable', async () => {
    await recordScreeningAudit({
      videoId: 'v1',
      surface: EvaluationSource.Watch,
      final: blockedFinal,
      decisions: [blockedDecision],
      metadata: null,
    });

    expect((await loadLog())[0]?.title).toBe('');
  });

  it('skips dormant search runs', async () => {
    await recordScreeningAudit({
      videoId: 'v1',
      surface: EvaluationSource.Search,
      final: { verdict: Verdict.Allow, source: VerdictSource.Dormant },
      decisions: [],
      metadata: null,
    });

    expect(await loadLog()).toEqual([]);
  });
});

describe('shouldCountSearchBlock', () => {
  it('counts confident blocks only', () => {
    expect(shouldCountSearchBlock(blockedFinal)).toBe(true);
    expect(shouldCountSearchBlock({ ...blockedFinal, lowConfidence: true })).toBe(false);
    expect(shouldCountSearchBlock({ verdict: Verdict.Allow, source: VerdictSource.Ai })).toBe(false);
    expect(shouldCountSearchBlock({ verdict: Verdict.Allow, source: VerdictSource.Error })).toBe(false);
  });
});
