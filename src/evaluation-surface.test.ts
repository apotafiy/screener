import { describe, expect, it } from 'vitest';
import { EvaluationSource } from './types';
import { parseEvaluationSurface } from './evaluation-surface';

describe('parseEvaluationSurface', () => {
  it.each([
    ['search', EvaluationSource.Search],
    ['watch', EvaluationSource.Watch],
    ['trending', EvaluationSource.Trending],
  ])('accepts %s', (value, expected) => {
    expect(parseEvaluationSurface(value, EvaluationSource.Search)).toBe(expected);
  });

  it.each([undefined, null, '', 'unknown', 42])('falls back for %j', (value) => {
    expect(parseEvaluationSurface(value, EvaluationSource.Watch)).toBe(EvaluationSource.Watch);
  });
});
