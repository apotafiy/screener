import { describe, expect, it } from 'vitest';
import { Strictness, Verdict } from '../types';
import type { NoulDecision } from '../types';
import { isCloseCallBlock, verdictFromNouls } from './decisions';

describe('verdictFromNouls', () => {
  it.each<[string, NoulDecision, Strictness, Verdict]>([
    ['block at cutoff', { matchesBlock: 0.8, matchesAllow: 1 }, Strictness.Medium, Verdict.Block],
    ['allow at cutoff', { matchesBlock: 0.1, matchesAllow: 0.6 }, Strictness.Medium, Verdict.Block],
    ['allow above cutoff with low block', { matchesBlock: 0.1, matchesAllow: 0.9 }, Strictness.Medium, Verdict.Allow],
    ['block-only low', { matchesBlock: 0.1 }, Strictness.Medium, Verdict.Allow],
    ['block-only high', { matchesBlock: 0.8 }, Strictness.Medium, Verdict.Block],
    ['allow-only low', { matchesAllow: 0.2 }, Strictness.Medium, Verdict.Block],
    ['allow-only high', { matchesAllow: 0.9 }, Strictness.Medium, Verdict.Allow],
    ['empty decision', {}, Strictness.Medium, Verdict.Allow],
    ['low strictness shifts cutoffs to allow', { matchesBlock: 0.75, matchesAllow: 0.5 }, Strictness.Low, Verdict.Allow],
    ['medium strictness shifts cutoffs to block', { matchesBlock: 0.75, matchesAllow: 0.5 }, Strictness.Medium, Verdict.Block],
    ['high strictness shifts cutoffs to block', { matchesBlock: 0.75, matchesAllow: 0.5 }, Strictness.High, Verdict.Block],
  ])('%s', (_label, nouls, strictness, expected) => {
    expect(verdictFromNouls(nouls, strictness)).toBe(expected);
  });
});

describe('isCloseCallBlock', () => {
  it.each<[string, NoulDecision, Strictness, boolean]>([
    ['within cutoff band', { matchesBlock: 0.2, matchesAllow: 0.7 }, Strictness.High, true],
    ['at allow cutoff boundary', { matchesBlock: 0.2, matchesAllow: 0.8 }, Strictness.High, true],
    ['below band', { matchesBlock: 0.2, matchesAllow: 0.69 }, Strictness.High, false],
    ['block rule met', { matchesBlock: 0.7, matchesAllow: 0.7 }, Strictness.High, false],
    ['missing block criteria', { matchesAllow: 0.7 }, Strictness.High, true],
    ['allow rule not fired', { matchesBlock: 0.2, matchesAllow: 0.9 }, Strictness.High, false],
    ['missing allow answer', { matchesBlock: 0.2 }, Strictness.High, false],
    ['uses medium strictness cutoff', { matchesBlock: 0.2, matchesAllow: 0.5 }, Strictness.Medium, true],
  ])('%s', (_label, nouls, strictness, expected) => {
    expect(isCloseCallBlock(nouls, strictness)).toBe(expected);
  });
});
