import { describe, expect, it } from 'vitest';
import { presetById, PRESETS, defaultProvider, exampleSchedule, defaultSettings } from './defaults';
import { PresetId, ProviderKind, Strictness } from './types';

describe('defaults', () => {
  it('exposes preset fields and falls back to the first preset for an unknown id', () => {
    expect(presetById(PresetId.OpenRouterJev)).toMatchObject({
      label: 'OpenRouter (Jev decision model)',
      kind: ProviderKind.Jev,
      baseUrl: 'https://openrouter.ai/api/alpha/decisions',
      model: 'typesafe/jev-1.13',
      needsKey: true,
    });
    expect(presetById(PresetId.TypeSafe)).toMatchObject({
      kind: ProviderKind.Jev,
      baseUrl: 'https://api.typesafe.ai/v1/systemone',
      model: 'jev-latest',
    });
    expect(presetById(PresetId.Mock)).toMatchObject({
      kind: ProviderKind.Mock,
      needsKey: false,
    });
    expect(presetById('nonexistent' as PresetId).id).toBe(PRESETS[0]!.id);
  });

  it('returns the OpenRouter Jev provider and medium-strictness settings by default', () => {
    expect(defaultProvider()).toMatchObject({
      presetId: PresetId.OpenRouterJev,
      kind: ProviderKind.Jev,
      timeoutMs: 5000,
    });

    const s = defaultSettings();
    expect(s.version).toBe(1);
    expect(s.strictness).toBe(Strictness.Medium);
    expect(s.schedules).toHaveLength(1);
    expect(s.schedules[0]!.enabled).toBe(false);
  });

  it('builds a disabled Mon-Fri 9-5 example schedule', () => {
    expect(exampleSchedule()).toMatchObject({
      enabled: false,
      days: [1, 2, 3, 4, 5],
      startMinutes: 540,
      endMinutes: 1020,
    });
  });
});
