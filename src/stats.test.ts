import { describe, expect, it, beforeEach, vi } from 'vitest';
import {
  loadBlockedSummary,
  recordBlocked,
  summarizeBlocked,
} from './stats';

let store = {} as Record<string, unknown>;
let setCalls = 0;
beforeEach(() => {
  store = {};
  setCalls = 0;
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        async get(key: string) {
          return { [key]: store[key] };
        },
        async set(obj: Record<string, unknown>) {
          setCalls += 1;
          Object.assign(store, obj);
        },
      },
    },
  });
});

const EMPTY = { today: 0, week: 0, month: 0, allTime: 0 };

describe('summarizeBlocked', () => {
  // 2026-11-09 is a Monday; 2026-11-11 is the Wednesday of that week.
  const now = new Date(2026, 10, 11, 12).getTime();
  const daily = {
    '2026-10-31': 1, // previous month
    '2026-11-01': 2, // this month, previous week
    '2026-11-08': 3, // Sunday, previous week
    '2026-11-09': 4, // Monday, this week
    '2026-11-10': 5,
    '2026-11-11': 6, // today
    '2026-12-01': 7, // next month, future
  };

  it('sums today, the Monday-start week, the month, and all time', () => {
    expect(summarizeBlocked(daily, now)).toEqual({
      today: 6,
      week: 15, // Monday through today: 4 + 5 + 6
      month: 20, // 2 + 3 + 4 + 5 + 6, excluding October and December
      allTime: 28,
    });
  });

  it('treats Sunday as the end of the previous week', () => {
    const sunday = new Date(2026, 10, 8, 12).getTime();
    expect(summarizeBlocked({ '2026-11-08': 3, '2026-11-09': 4 }, sunday)).toMatchObject({
      today: 3,
      week: 3,
    });
  });

  it('returns zeros for no data', () => {
    expect(summarizeBlocked({}, now)).toEqual(EMPTY);
  });
});

describe('recordBlocked', () => {
  it('increments today once per call in a single write', async () => {
    const now = new Date(2026, 10, 9, 12).getTime();
    await recordBlocked(now);
    await recordBlocked(now);

    expect(setCalls).toBe(2);
    expect(store['blockedStats']).toEqual({ daily: { '2026-11-09': 2 } });
  });
});

describe('loadBlockedSummary', () => {
  it('reads retained daily counts', async () => {
    store['blockedStats'] = {
      daily: { '2026-11-09': 2, '2026-11-10': 3 },
    };
    const now = new Date(2026, 10, 10, 12).getTime();

    expect(await loadBlockedSummary(now)).toEqual({
      today: 3,
      week: 5,
      month: 5,
      allTime: 5,
    });
  });

  it('falls back to zero for malformed storage', async () => {
    store['blockedStats'] = { daily: 'not a map' };
    expect(await loadBlockedSummary(new Date(2026, 10, 11, 12).getTime())).toEqual(EMPTY);
  });

  it('ignores unusable daily values but keeps valid ones', async () => {
    store['blockedStats'] = {
      daily: {
        '2026-11-10': 2,
        '2026-11-11': 'bad',
        'not-a-date': 9,
        '2026-11-00': 8,
        '2026-02-31': 7,
      },
    };
    const summary = await loadBlockedSummary(new Date(2026, 10, 11, 12).getTime());

    expect(summary.today).toBe(0);
    expect(summary.week).toBe(2);
    expect(summary.allTime).toBe(2);
  });

  it('ignores the legacy stats key', async () => {
    store['stats'] = {
      date: '2026-11-11',
      checked: 10,
      blocked: 9,
      allowed: 1,
      cached: 0,
      errors: 0,
    };
    expect(await loadBlockedSummary(new Date(2026, 10, 11, 12).getTime())).toEqual(EMPTY);
  });
});
