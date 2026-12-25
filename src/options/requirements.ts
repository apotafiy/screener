import type { Settings } from '../types';
import { ProviderKind } from '../types';

export enum MissingKeyProvider {
  Primary = 'primary',
  Backup = 'backup',
}

export interface MissingKeyIssue {
  provider: MissingKeyProvider;
  label: string;
}

type ProviderSettings = Pick<Settings, 'provider' | 'fallbackProvider'>;
type GatingSettings = ProviderSettings & Pick<Settings, 'schedules'>;

/**
 * Returns one issue for each configured real provider whose API key is blank.
 * Mock providers never require a key, including a mock primary with a real
 * fallback (the fallback key is still required).
 */
export function missingRequiredKeys(
  settings: ProviderSettings,
  primaryKey: string,
  fallbackKey: string,
): MissingKeyIssue[] {
  const issues: MissingKeyIssue[] = [];

  if (settings.provider.kind !== ProviderKind.Mock && primaryKey.trim() === '') {
    issues.push({ provider: MissingKeyProvider.Primary, label: 'Primary API key' });
  }

  const fallback = settings.fallbackProvider;
  if (fallback && fallback.kind !== ProviderKind.Mock && fallbackKey.trim() === '') {
    issues.push({ provider: MissingKeyProvider.Backup, label: 'Backup API key' });
  }

  return issues;
}

/** Saving may proceed when all schedules are disabled, even with missing keys. */
export function isSaveBlocked(
  settings: GatingSettings,
  primaryKey: string,
  fallbackKey: string,
): boolean {
  const hasEnabledSchedule = settings.schedules.some((schedule) => schedule.enabled);
  return hasEnabledSchedule && missingRequiredKeys(settings, primaryKey, fallbackKey).length > 0;
}
