import { describe, expect, it } from 'vitest';
import { CRITERIA_MAX_CHARS, normalizeKeywordLists, validateSettings } from './schema';
import { defaultSettings } from './defaults';
import type { Settings } from './types';
import { PresetId, ProviderKind, Strictness } from './types';

function errorPaths(input: unknown): string[] {
  return validateSettings(input).errors.map((e) => e.path);
}

type Mutation = (s: Settings) => void;

const invalidCases: Array<[string, Mutation, string]> = [
  ['wrong version', (s) => { Object.assign(s, { version: 2 }); }, 'version'],
  ['non-boolean allowTempBypass', (s) => { Object.assign(s, { allowTempBypass: 'yes' }); }, 'allowTempBypass'],
  ['unknown strictness', (s) => { Object.assign(s, { strictness: 'extreme' }); }, 'strictness'],
  ['timeout too low', (s) => { s.provider.timeoutMs = 999; }, 'provider.timeoutMs'],
  ['timeout too high', (s) => { s.provider.timeoutMs = 120_001; }, 'provider.timeoutMs'],
  ['provider baseUrl differs from its preset', (s) => { s.provider.baseUrl = 'http://example.com/v1/systemone'; }, 'provider.baseUrl'],
  ['provider kind differs from its preset', (s) => { s.provider = { ...s.provider, kind: ProviderKind.Mock, presetId: PresetId.OpenRouterJev }; }, 'provider.kind'],
  ['unknown provider kind', (s) => { s.provider = { ...s.provider, kind: 'bogus' as unknown as ProviderKind }; }, 'provider.kind'],
  ['empty days array', (s) => { s.schedules[0]!.days = []; }, 'schedules[0].days'],
  ['start === end', (s) => { s.schedules[0]!.startMinutes = 540; s.schedules[0]!.endMinutes = 540; }, 'schedules[0].endMinutes'],
  ['bad keyword list type', (s) => { s.schedules[0]!.allowKeywords = [1, 2, 3] as unknown as string[]; }, 'schedules[0].allowKeywords'],
  ['duplicate schedule id', (s) => { s.schedules.push({ ...s.schedules[0]! }); }, 'schedules[1].id'],
  ['invalid fallbackProvider timeout', (s) => { s.fallbackProvider = { ...s.provider, timeoutMs: 999 }; }, 'fallbackProvider.timeoutMs'],
  ['fallback on same provider even with a different model', (s) => { s.fallbackProvider = { ...s.provider, model: 'typesafe/jev-1.13-other' }; }, 'fallbackProvider'],
];

describe('validateSettings', () => {
  it('accepts default settings and every built-in preset', () => {
    const { errors, settings } = validateSettings(defaultSettings());
    expect(errors).toEqual([]);
    expect(settings?.version).toBe(1);

    const s = defaultSettings();
    const providers = [
      { kind: ProviderKind.Jev, presetId: PresetId.OpenRouterJev, baseUrl: 'https://openrouter.ai/api/alpha/decisions', model: 'typesafe/jev-1.13' },
      { kind: ProviderKind.Jev, presetId: PresetId.TypeSafe, baseUrl: 'https://api.typesafe.ai/v1/systemone', model: 'jev-latest' },
      { kind: ProviderKind.Mock, presetId: PresetId.Mock, baseUrl: '', model: 'mock' },
    ];
    for (const provider of providers) {
      s.provider = { ...s.provider, ...provider };
      expect(validateSettings(s).errors, provider.presetId).toEqual([]);
    }
  });

  it('rejects a non-object', () => {
    expect(errorPaths('nope')).toEqual(['']);
    expect(errorPaths(null)).toEqual(['']);
  });

  it.each(invalidCases)('rejects %s', (_name, mutate, path) => {
    const s = defaultSettings();
    mutate(s);
    expect(errorPaths(s)).toContain(path);
  });

  it('reports multiple errors at once', () => {
    const s = { ...defaultSettings(), version: 2 } as unknown as Settings;
    s.schedules[0]!.days = [];
    s.schedules[0]!.blockKeywords = 'nope' as unknown as string[];
    const paths = errorPaths(s);
    expect(paths.filter((p) => p === 'version')).toHaveLength(1);
    expect(paths.filter((p) => p === 'schedules[0].days')).toHaveLength(1);
    expect(paths.filter((p) => p === 'schedules[0].blockKeywords')).toHaveLength(1);
  });

  it('enforces the criteria character limit', () => {
    const s = defaultSettings();
    s.schedules[0]!.allowCriteria = 'a'.repeat(CRITERIA_MAX_CHARS);
    s.schedules[0]!.blockCriteria = 'b'.repeat(CRITERIA_MAX_CHARS);
    expect(validateSettings(s).errors).toEqual([]);

    s.schedules[0]!.allowCriteria += 'a';
    s.schedules[0]!.blockCriteria += 'b';
    expect(errorPaths(s)).toEqual(['schedules[0].allowCriteria', 'schedules[0].blockCriteria']);
  });

  it('enforces keyword list character and entry count limits', () => {
    const s = defaultSettings();
    s.schedules[0]!.allowKeywords = ['a'.repeat(5000), 'b'.repeat(5000)];
    s.schedules[0]!.blockKeywords = Array.from({ length: 500 }, () => 'a');
    expect(validateSettings(s).errors).toEqual([]);

    s.schedules[0]!.allowKeywords = ['a'.repeat(6000), 'b'.repeat(4001)];
    s.schedules[0]!.blockKeywords = ['c'.repeat(10_001)];
    expect(errorPaths(s)).toEqual(['schedules[0].allowKeywords', 'schedules[0].blockKeywords']);

    s.schedules[0]!.allowKeywords = Array.from({ length: 501 }, () => 'a');
    s.schedules[0]!.blockKeywords = [];
    expect(errorPaths(s)).toContain('schedules[0].allowKeywords');
  });

  it('accepts a spanning window (end < start)', () => {
    const s = defaultSettings();
    s.schedules[0]!.startMinutes = 22 * 60;
    s.schedules[0]!.endMinutes = 2 * 60;
    expect(validateSettings(s).errors).toEqual([]);
  });

  it('accepts optional fields when present, omitted, or at any strictness level', () => {
    const withFallback = defaultSettings();
    withFallback.fallbackProvider = {
      kind: ProviderKind.Jev,
      presetId: PresetId.TypeSafe,
      baseUrl: 'https://api.typesafe.ai/v1/systemone',
      model: 'jev-latest',
      timeoutMs: 5000,
    };
    const result = validateSettings(withFallback);
    expect(result.errors).toEqual([]);
    expect(result.settings?.fallbackProvider?.presetId).toBe(PresetId.TypeSafe);

    const s = defaultSettings();
    delete s.allowTempBypass;
    delete s.strictness;
    expect(validateSettings(s).errors).toEqual([]);
    for (const level of [Strictness.Low, Strictness.Medium, Strictness.High]) {
      s.strictness = level;
      expect(validateSettings(s).errors, level).toEqual([]);
    }
  });
});

describe('normalizeKeywordLists', () => {
  it('lowercases and deduplicates keyword lists without touching criteria', () => {
    const s = defaultSettings();
    s.schedules[0]!.allowCriteria = 'keep me';
    s.schedules[0]!.allowKeywords = [' Linux ', 'linux', 'Gaming', 'gamING'];
    const out = normalizeKeywordLists(s);
    expect(out.schedules[0]!.allowKeywords).toEqual(['linux', 'gaming']);
    expect(out.schedules[0]!.allowCriteria).toBe('keep me');
  });
});
