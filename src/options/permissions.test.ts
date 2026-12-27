import { afterEach, describe, expect, it, vi } from 'vitest';
import { deniedPermissionMessage, requestProviderPermissions } from './permissions';
import { PresetId, ProviderKind, Strictness, type Settings } from '../types';

function settings(): Settings {
  return {
    version: 1,
    provider: {
      kind: ProviderKind.Jev,
      presetId: PresetId.TypeSafe,
      baseUrl: 'https://api.typesafe.ai/v1/systemone',
      model: 'jev-latest',
      timeoutMs: 5000,
    },
    strictness: Strictness.Medium,
    schedules: [],
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('requestProviderPermissions', () => {
  it('includes the Chrome error when the permission request fails', async () => {
    const request = vi.fn(async () => {
      throw new Error('This function must be called during a user gesture');
    });
    vi.stubGlobal('chrome', { permissions: { request } });

    await expect(requestProviderPermissions(settings())).resolves.toEqual({
      denied: [],
      error:
        'Could not request permission for primary (https://api.typesafe.ai/*): ' +
        'This function must be called during a user gesture',
    });
  });

  it('returns a denial when the user does not grant access', async () => {
    vi.stubGlobal('chrome', { permissions: { request: vi.fn(async () => false) } });

    const result = await requestProviderPermissions(settings());

    expect(result).toEqual({
      denied: [{ pattern: 'https://api.typesafe.ai/*', label: 'primary' }],
      error: null,
    });
    expect(deniedPermissionMessage(result.denied[0]!)).toContain('was not granted');
  });
});
