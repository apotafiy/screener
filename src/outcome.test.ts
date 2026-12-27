import { describe, expect, it } from 'vitest';
import { Strictness, Verdict, VerdictSource, type CacheEntry, type Judgement, type Schedule } from './types';
import {
  fallbackDecisions,
  finalizeJudgement,
  judgementFromCache,
  selectOutcome,
} from './outcome';

function j(overrides: Partial<Judgement> = {}): Judgement {
  return { verdict: Verdict.Allow, source: VerdictSource.Ai, ...overrides };
}

const schedule: Schedule = {
  id: 's1',
  name: 'Test',
  enabled: true,
  days: [1],
  startMinutes: 0,
  endMinutes: 60,
  allowCriteria: '',
  blockCriteria: '',
  allowKeywords: [],
  blockKeywords: [],
};

describe('selectOutcome', () => {
  const cacheAllow = j({ source: VerdictSource.Cache });
  const liveAllow = j({ source: VerdictSource.Ai });
  const firstBlock = j({ verdict: Verdict.Block, source: VerdictSource.Ai });
  const error = j({ source: VerdictSource.Error, error: 'nope' });
  const bypassA = j({ source: VerdictSource.Bypass });
  const bypassB = j({ source: VerdictSource.Bypass });

  it.each<[string, Judgement[], Judgement | null]>([
    ['empty', [], null],
    ['first block among blocks', [firstBlock, j({ verdict: Verdict.Block })], firstBlock],
    ['error over allow', [liveAllow, error], error],
    ['live allow over cache allow', [cacheAllow, liveAllow], liveAllow],
    ['first cache allow when all cached', [cacheAllow, j({ source: VerdictSource.Cache })], cacheAllow],
    ['live allow over bypass', [bypassA, liveAllow], liveAllow],
    ['first bypass when all bypassed', [bypassA, bypassB], bypassA],
  ])('selects %s', (_label, decisions, expected) => {
    expect(selectOutcome(decisions)).toBe(expected);
  });
});

describe('finalizeJudgement', () => {
  it('returns dormant for an empty check and projects only response fields', () => {
    expect(finalizeJudgement([])).toMatchObject({
      verdict: Verdict.Allow,
      source: VerdictSource.Dormant,
    });

    const outcome = finalizeJudgement([
      j({
        nouls: { matchesBlock: 0.9 },
        scheduleInstanceKey: '2026-10-28',
        scheduleId: 's1',
        primaryError: 'timeout',
      }),
    ]);
    expect(outcome).not.toHaveProperty('nouls');
    expect(outcome).not.toHaveProperty('scheduleInstanceKey');
    expect(outcome).not.toHaveProperty('scheduleId');
    expect(outcome).not.toHaveProperty('primaryError');
  });

  it('passes warning and close-call flags through to the outcome', () => {
    const outcome = finalizeJudgement(
      [j({ verdict: Verdict.Block, lowConfidence: true })],
      'backup used',
    );
    expect(outcome.warning).toBe('backup used');
    expect(outcome.lowConfidence).toBe(true);
  });
});

describe('judgementFromCache', () => {
  const entry: CacheEntry = {
    videoId: 'v1',
    criteriaHash: 'h1',
    nouls: { matchesBlock: 0.9 },
  };

  it('projects cache fields and marks viaFallback only when requested', () => {
    const decision = judgementFromCache(entry, schedule, '2026-10-28', Strictness.Medium, false);
    expect(decision).toMatchObject({
      verdict: Verdict.Block,
      source: VerdictSource.Cache,
      scheduleId: 's1',
      scheduleName: 'Test',
      scheduleInstanceKey: '2026-10-28',
      nouls: { matchesBlock: 0.9 },
    });
    expect(decision.viaFallback).toBeUndefined();
    expect(
      judgementFromCache(entry, schedule, '2026-10-28', Strictness.Medium, true).viaFallback,
    ).toBe(true);
  });

  it('flags close-call cache blocks and allows when probabilities pass', () => {
    const closeCall = judgementFromCache(
      { ...entry, nouls: { matchesBlock: 0.2, matchesAllow: 0.7 } },
      schedule,
      '2026-10-28',
      Strictness.High,
      false,
    );
    expect(closeCall.verdict).toBe(Verdict.Block);
    expect(closeCall.lowConfidence).toBe(true);

    const allow = judgementFromCache(
      { ...entry, nouls: { matchesBlock: 0.1 } },
      schedule,
      '2026-10-28',
      Strictness.Medium,
      false,
    );
    expect(allow.verdict).toBe(Verdict.Allow);
  });
});

describe('fallbackDecisions', () => {
  it('keeps only results that used the backup and have an error', () => {
    const used = j({ viaFallback: true, primaryError: 'timeout' });
    const cached = j({ viaFallback: true, source: VerdictSource.Cache });
    const normal = j({});
    expect(fallbackDecisions([used, cached, normal])).toEqual([used]);
  });
});
