import { describe, expect, it, vi, afterEach } from 'vitest';
import { loadSettings } from './storage';
import { defaultSettings } from './defaults';

function stubStored(value: unknown): void {
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: vi.fn(async () => (value === undefined ? {} : { settings: value })),
        set: vi.fn(async () => {}),
      },
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('loadSettings', () => {
  it('returns defaults when nothing is stored', async () => {
    stubStored(undefined);
    expect(await loadSettings()).toEqual(defaultSettings());
  });

  it('returns stored settings that validate', async () => {
    const stored = defaultSettings();
    stored.schedules[0]!.allowCriteria = 'custom criteria';
    stubStored(stored);
    expect((await loadSettings()).schedules[0]!.allowCriteria).toBe('custom criteria');
  });

  it('falls back to defaults for stored settings that no longer validate', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stored = defaultSettings();
    stored.schedules[0]!.allowCriteria = 'a'.repeat(4000);
    stubStored(stored);
    expect(await loadSettings()).toEqual(defaultSettings());
  });

  it('falls back to defaults for other invalid settings', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubStored({ ...defaultSettings(), version: 2 });
    expect(await loadSettings()).toEqual(defaultSettings());
  });
});
