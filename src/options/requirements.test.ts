import { describe, expect, it } from 'vitest';
import type { ProviderConfig, Schedule, Settings } from '../types';
import { isSaveBlocked, missingRequiredKeys } from './requirements';
import { ProviderKind, PresetId } from '../types';

function provider(kind: ProviderConfig['kind']): ProviderConfig {
  return {
    kind,
    presetId: kind === ProviderKind.Mock ? PresetId.Mock : PresetId.OpenRouterJev,
    baseUrl: kind === ProviderKind.Mock ? '' : 'https://openrouter.ai/api/alpha/decisions',
    model: kind === ProviderKind.Mock ? 'mock' : 'typesafe/jev-1.13',
    timeoutMs: 5000,
  };
}

function schedule(enabled: boolean): Schedule {
  return {
    id: 'schedule-1',
    name: 'Test schedule',
    enabled,
    days: [1, 2, 3, 4, 5],
    startMinutes: 9 * 60,
    endMinutes: 17 * 60,
    allowCriteria: '',
    blockCriteria: '',
    allowKeywords: [],
    blockKeywords: [],
  };
}

function settings(
  primaryKind: ProviderConfig['kind'],
  fallbackKind?: ProviderConfig['kind'],
  enabled = true,
): Settings {
  return {
    version: 1,
    provider: provider(primaryKind),
    fallbackProvider: fallbackKind ? provider(fallbackKind) : undefined,
    schedules: [schedule(enabled)],
  };
}

describe('missingRequiredKeys', () => {
  it('exempts mock providers, including a mock fallback', () => {
    expect(missingRequiredKeys(settings(ProviderKind.Mock, ProviderKind.Mock), '', '')).toEqual([]);
  });

  it('requires a key for a real primary provider with a blank key', () => {
    expect(missingRequiredKeys(settings(ProviderKind.Jev), '', '')).toEqual([
      { provider: 'primary', label: 'Primary API key' },
    ]);
    expect(missingRequiredKeys(settings(ProviderKind.Jev), 'sk-test', '')).toEqual([]);
  });

  it('requires a key for a real fallback provider with a blank key', () => {
    expect(missingRequiredKeys(settings(ProviderKind.Jev, ProviderKind.Jev), 'sk-primary', '')).toEqual([
      { provider: 'backup', label: 'Backup API key' },
    ]);
    expect(missingRequiredKeys(settings(ProviderKind.Jev, ProviderKind.Jev), 'sk-primary', 'sk-backup')).toEqual([]);
  });

  it('still requires the fallback key when the primary is mock', () => {
    expect(missingRequiredKeys(settings(ProviderKind.Mock, ProviderKind.Jev), '', '')).toEqual([
      { provider: 'backup', label: 'Backup API key' },
    ]);
    expect(missingRequiredKeys(settings(ProviderKind.Mock, ProviderKind.Jev), '', 'sk-backup')).toEqual([]);
  });

  it('treats whitespace-only keys as blank and accepts padded keys', () => {
    expect(missingRequiredKeys(settings(ProviderKind.Jev, ProviderKind.Jev), '   ', '\t\n')).toEqual([
      { provider: 'primary', label: 'Primary API key' },
      { provider: 'backup', label: 'Backup API key' },
    ]);
    expect(missingRequiredKeys(settings(ProviderKind.Jev, ProviderKind.Jev), '  sk-primary  ', ' sk-backup ')).toEqual([]);
  });
});

describe('isSaveBlocked', () => {
  it('blocks only when a real provider key is missing and a schedule is enabled', () => {
    expect(isSaveBlocked(settings(ProviderKind.Jev, undefined, true), '', '')).toBe(true);
    expect(isSaveBlocked(settings(ProviderKind.Jev, undefined, false), '', '')).toBe(false);
    expect(isSaveBlocked(settings(ProviderKind.Jev, undefined, true), 'sk-test', '')).toBe(false);
  });

  it('allows saving a mock provider with an enabled schedule', () => {
    expect(isSaveBlocked(settings(ProviderKind.Mock, undefined, true), '', '')).toBe(false);
  });

  it('blocks for a missing whitespace-only fallback key with an enabled schedule', () => {
    expect(isSaveBlocked(settings(ProviderKind.Mock, ProviderKind.Jev, true), '', '   ')).toBe(true);
    expect(isSaveBlocked(settings(ProviderKind.Mock, ProviderKind.Jev, false), '', '   ')).toBe(false);
  });
});
