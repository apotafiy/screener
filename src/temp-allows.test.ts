import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addTempAllows, loadTempAllows, saveTempAllows, pruneTempAllows } from './temp-allows';
import type { TempAllow } from './types';
import { stubLocalStorage } from './test-utils';

let storage: ReturnType<typeof stubLocalStorage>;

beforeEach(() => {
  storage = stubLocalStorage();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('loadTempAllows', () => {
  it.each([
    ['nothing stored', undefined],
    ['non-object value', 'nope'],
    ['non-list video entry', { vid1: { scheduleId: 's1', windowEndTs: 123 } }],
  ])('returns an empty map for %s', async (_label, stored) => {
    if (stored !== undefined) storage.store.set('tempAllows', stored);
    await expect(loadTempAllows()).resolves.toEqual({});
  });

  it('keeps valid lists and drops invalid entries', async () => {
    storage.store.set('tempAllows', {
      vid1: [
        { scheduleId: 's1', windowEndTs: 1 },
        { scheduleId: 's2', windowEndTs: 2 },
      ],
      badEntry: [{ scheduleId: 's1' }],
    });
    await expect(loadTempAllows()).resolves.toEqual({
      vid1: [
        { scheduleId: 's1', windowEndTs: 1 },
        { scheduleId: 's2', windowEndTs: 2 },
      ],
    });
  });
});

describe('addTempAllows', () => {
  it('merges open schedules while keeping live entries and dropping stale ones', () => {
    const now = 1_000_000;
    expect(addTempAllows(
      [
        { scheduleId: 'later', windowEndTs: now + 500_000 },
        { scheduleId: 'a', windowEndTs: now + 1 },
        { scheduleId: 'expired', windowEndTs: now - 1 },
      ],
      [
        { scheduleId: 'a', windowEndTs: now + 60_000 },
        { scheduleId: 'b', windowEndTs: now + 120_000 },
      ],
      now,
    )).toEqual([
      { scheduleId: 'later', windowEndTs: now + 500_000 },
      { scheduleId: 'a', windowEndTs: now + 60_000 },
      { scheduleId: 'b', windowEndTs: now + 120_000 },
    ]);
  });
});

describe('pruneTempAllows', () => {
  it('removes expired entries and drops videos with none left', async () => {
    const now = 1_000_000;
    await saveTempAllows({
      gone: [
        { scheduleId: 's1', windowEndTs: now - 1 },
        { scheduleId: 's2', windowEndTs: now },
      ],
      partial: [
        { scheduleId: 's1', windowEndTs: now - 1 },
        { scheduleId: 's2', windowEndTs: now + 1 },
      ],
      active: [{ scheduleId: 's1', windowEndTs: now + 1 }],
    });

    await pruneTempAllows(now);

    await expect(loadTempAllows()).resolves.toEqual({
      partial: [{ scheduleId: 's2', windowEndTs: now + 1 }],
      active: [{ scheduleId: 's1', windowEndTs: now + 1 }],
    });
  });

  it('leaves storage untouched when nothing has expired', async () => {
    const now = 1_000_000;
    const allows: Record<string, TempAllow[]> = {
      a: [{ scheduleId: 's1', windowEndTs: now + 60_000 }],
    };
    await saveTempAllows(allows);
    storage.set.mockClear();

    await pruneTempAllows(now);

    expect(storage.set).not.toHaveBeenCalled();
  });
});
