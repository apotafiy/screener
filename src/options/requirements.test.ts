import { describe, expect, it } from 'vitest';
import { isSaveBlocked, MissingKeyProvider, missingRequiredKeys } from './requirements';
import { ProviderKind, PresetId, type ProviderConfig, type Schedule, type Settings } from '../types';

const PRIMARY_ISSUE = { provider: MissingKeyProvider.Primary, label: 'Primary API key' };
const BACKUP_ISSUE = { provider: MissingKeyProvider.Backup, label: 'Backup API key' };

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
  it.each([
    ['mock primary and mock fallback', settings(ProviderKind.Mock, ProviderKind.Mock), '', '', []],
    ['real primary missing', settings(ProviderKind.Jev), '', '', [PRIMARY_ISSUE]],
    ['real primary provided', settings(ProviderKind.Jev), 'sk-test', '', []],
    ['real fallback missing', settings(ProviderKind.Jev, ProviderKind.Jev), 'sk-primary', '', [BACKUP_ISSUE]],
    ['real fallback provided', settings(ProviderKind.Jev, ProviderKind.Jev), 'sk-primary', 'sk-backup', []],
    ['mock primary still requires fallback key', settings(ProviderKind.Mock, ProviderKind.Jev), '', '', [BACKUP_ISSUE]],
    ['real primary with mock fallback', settings(ProviderKind.Jev, ProviderKind.Mock), 'sk-primary', '', []],
    ['whitespace keys are blank', settings(ProviderKind.Jev, ProviderKind.Jev), '   ', '\t\n', [PRIMARY_ISSUE, BACKUP_ISSUE]],
    ['padded keys are accepted', settings(ProviderKind.Jev, ProviderKind.Jev), '  sk-primary  ', ' sk-backup ', []],
  ])('handles %s', (_label, s, primaryKey, fallbackKey, expected) => {
    expect(missingRequiredKeys(s, primaryKey, fallbackKey)).toEqual(expected);
  });
});

describe('isSaveBlocked', () => {
  const mixedSchedules = settings(ProviderKind.Jev, undefined, false);
  mixedSchedules.schedules.push(schedule(true));

  it.each([
    ['missing primary key with enabled schedule', settings(ProviderKind.Jev), '', '', true],
    ['missing primary key with disabled schedule', settings(ProviderKind.Jev, undefined, false), '', '', false],
    ['missing primary key with one enabled schedule', mixedSchedules, '', '', true],
    ['missing key but primary key provided', settings(ProviderKind.Jev), 'sk-test', '', false],
    ['mock primary without key', settings(ProviderKind.Mock), '', '', false],
    ['whitespace fallback key with enabled schedule', settings(ProviderKind.Mock, ProviderKind.Jev), '', '   ', true],
    ['whitespace fallback key with disabled schedule', settings(ProviderKind.Mock, ProviderKind.Jev, false), '', '   ', false],
  ])('handles %s', (_label, s, primaryKey, fallbackKey, expected) => {
    expect(isSaveBlocked(s, primaryKey, fallbackKey)).toBe(expected);
  });
});
