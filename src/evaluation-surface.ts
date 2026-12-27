import type { EvaluationSource } from './types';
import { EvaluationSource as Source } from './types';

const VALID_SURFACES = new Set<string>(Object.values(Source));

/** Uses a known evaluation surface, or the caller's safe fallback. */
export function parseEvaluationSurface(
  value: unknown,
  fallback: EvaluationSource,
): EvaluationSource {
  return typeof value === 'string' && VALID_SURFACES.has(value)
    ? (value as EvaluationSource)
    : fallback;
}
