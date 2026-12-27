import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PresetId, ProviderKind } from '../types';
import type { ProviderConfig, Schedule } from '../types';
import { mock } from './mock';

const cfg: ProviderConfig = {
  kind: ProviderKind.Mock,
  presetId: PresetId.Mock,
  baseUrl: '',
  model: 'mock',
  timeoutMs: 12000,
};

const schedule: Schedule = {
  id: 's1',
  name: 'Test',
  enabled: true,
  days: [1],
  startMinutes: 480,
  endMinutes: 1020,
  allowCriteria: 'coding tutorials',
  blockCriteria: 'gaming',
  allowKeywords: [],
  blockKeywords: [],
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('mock adapter', () => {
  it.each([
    ['blocking title', 'BLOCKME video', {}, { matchesBlock: 0.99, matchesAllow: 0.01 }],
    ['mixed-case blocking title', 'BlockMe video', {}, { matchesBlock: 0.99, matchesAllow: 0.01 }],
    ['normal title', 'normal video', {}, { matchesBlock: 0.01, matchesAllow: 0.99 }],
    ['empty allow criteria', 'normal', { allowCriteria: '' }, { matchesBlock: 0.01 }],
    ['empty block criteria', 'BLOCKME', { blockCriteria: '' }, { matchesAllow: 0.01 }],
    ['both criteria empty', 'normal', { allowCriteria: '', blockCriteria: '' }, {}],
  ])('derives nouls for %s', async (_label, title, overrides, expected) => {
    const pending = mock.call(
      cfg,
      '',
      { ...schedule, ...overrides },
      { title, channel: 'x' },
      new AbortController().signal,
    );
    await vi.runAllTimersAsync();
    expect(await pending).toEqual(expected);
  });
});
