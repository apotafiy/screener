import { describe, expect, it } from 'vitest';
import type { Schedule } from './types';
import {
  findActiveSchedules,
  isActive,
  scheduleInstanceKey,
  unbypassedSchedules,
  windowEndTs,
  minutesUntil,
} from './schedule';

function sched(overrides: Partial<Schedule>): Schedule {
  return {
    id: 's1',
    name: 'Test',
    enabled: true,
    days: [1, 2, 3, 4, 5], // Mon-Fri
    startMinutes: 9 * 60,
    endMinutes: 17 * 60,
    allowCriteria: '',
    blockCriteria: '',
    allowKeywords: [],
    blockKeywords: [],
    ...overrides,
  };
}

// local-time epoch helper: build a Date in local time whose getDay() === day.
// Jan 7 2024 is a Sunday, so day d => Jan 7 + d.
function at(day: number, hour: number, minute: number): number {
  const d = new Date(2024, 0, 7 + day, hour, minute, 0, 0);
  return d.getTime();
}

describe('isActive', () => {
  it('is active within a normal window with an exclusive end', () => {
    const s = sched({});
    expect(isActive(s, 1, 9 * 60)).toBe(true); // Mon 09:00
    expect(isActive(s, 1, 16 * 60 + 59)).toBe(true); // Mon 16:59
    expect(isActive(s, 1, 17 * 60)).toBe(false); // Mon 17:00 (end exclusive)
    expect(isActive(s, 1, 8 * 60 + 59)).toBe(false); // Mon 08:59
  });

  it('is inactive on non-listed days', () => {
    const s = sched({});
    expect(isActive(s, 0, 12 * 60)).toBe(false); // Sunday
    expect(isActive(s, 6, 12 * 60)).toBe(false); // Saturday
  });

  it('handles a spanning window in both halves', () => {
    const s = sched({ days: [5], startMinutes: 22 * 60, endMinutes: 2 * 60 }); // Fri 22:00 -> Sat 02:00
    // pre-midnight half on Friday
    expect(isActive(s, 5, 22 * 60)).toBe(true);
    expect(isActive(s, 5, 23 * 60 + 59)).toBe(true);
    // post-midnight half on Saturday (prevDay = Friday)
    expect(isActive(s, 6, 0 * 60)).toBe(true);
    expect(isActive(s, 6, 1 * 60 + 59)).toBe(true);
    expect(isActive(s, 6, 2 * 60)).toBe(false); // end exclusive
    // not active earlier Friday
    expect(isActive(s, 5, 21 * 60 + 59)).toBe(false);
    // not active Thursday night (day 4)
    expect(isActive(s, 4, 23 * 60)).toBe(false);
  });
});

describe('findActiveSchedules', () => {
  it('returns every active schedule in list order', () => {
    const a = sched({ id: 'a', days: [1], startMinutes: 9 * 60, endMinutes: 12 * 60 });
    const b = sched({ id: 'b', days: [1], startMinutes: 10 * 60, endMinutes: 11 * 60 });
    const c = sched({ id: 'c', days: [1], startMinutes: 12 * 60, endMinutes: 13 * 60 });
    const active = findActiveSchedules([a, b, c], at(1, 10, 30));
    expect(active.map((w) => w.schedule.id)).toEqual(['a', 'b']);
  });

  it('skips disabled and inactive schedules, including when none are active', () => {
    const disabled = sched({ id: 'off', enabled: false });
    const later = sched({ id: 'later', days: [1], startMinutes: 18 * 60, endMinutes: 19 * 60 });
    const on = sched({ id: 'on', days: [1], startMinutes: 9 * 60, endMinutes: 17 * 60 });
    expect(findActiveSchedules([disabled, later, on], at(1, 10, 0)).map((w) => w.schedule.id))
      .toEqual(['on']);
    expect(findActiveSchedules([disabled], at(1, 10, 0))).toEqual([]);
    expect(findActiveSchedules([sched({})], at(0, 12, 0))).toEqual([]);
  });
});

describe('scheduleInstanceKey', () => {
  it('uses the local start date for normal, pre-midnight, and post-midnight windows', () => {
    const normal = sched({ days: [1], startMinutes: 9 * 60, endMinutes: 17 * 60 });
    const spanning = sched({ days: [5], startMinutes: 22 * 60, endMinutes: 2 * 60 });
    const cases: Array<[string, Schedule, number, string]> = [
      ['normal window', normal, at(1, 10, 0), '2024-01-08'],
      ['pre-midnight half', spanning, at(5, 23, 0), '2024-01-12'],
      ['post-midnight half', spanning, at(6, 1, 0), '2024-01-12'],
    ];
    for (const [label, s, ts, expected] of cases) {
      expect(scheduleInstanceKey(s, ts), label).toBe(expected);
    }

    const shiftedStart = sched({ days: [1], startMinutes: 8 * 60, endMinutes: 17 * 60 });
    expect(scheduleInstanceKey(shiftedStart, at(1, 10, 0))).toBe(
      scheduleInstanceKey(normal, at(1, 10, 0)),
    );
  });
});

describe('unbypassedSchedules', () => {
  it('drops live bypasses and ignores expired or unrelated ones', () => {
    const now = 1_000_000;
    const a = { schedule: sched({ id: 'a' }), windowEndTs: now + 60_000 };
    const b = { schedule: sched({ id: 'b' }), windowEndTs: now + 60_000 };
    const c = { schedule: sched({ id: 'c' }), windowEndTs: now + 60_000 };
    const bypasses = [
      { scheduleId: 'a', windowEndTs: now + 1 }, // live: drops a
      { scheduleId: 'b', windowEndTs: now }, // expired: keeps b
      { scheduleId: 'other', windowEndTs: now + 1 }, // unrelated: ignored
    ];
    const remaining = unbypassedSchedules([a, b, c], bypasses, now);
    expect(remaining.map((w) => w.schedule.id)).toEqual(['b', 'c']);
  });
});

describe('windowEndTs', () => {
  it('computes the window end for normal, pre-midnight, and post-midnight windows', () => {
    const normal = sched({});
    const spanning = sched({ days: [5], startMinutes: 22 * 60, endMinutes: 2 * 60 });
    const cases: Array<[string, number, number]> = [
      ['normal', windowEndTs(normal, at(1, 10, 0)), at(1, 17, 0)],
      ['pre-midnight half', windowEndTs(spanning, at(5, 23, 0)), at(6, 2, 0)],
      ['post-midnight half', windowEndTs(spanning, at(6, 1, 0)), at(6, 2, 0)],
    ];
    for (const [label, actual, expected] of cases) {
      expect(actual, label).toBe(expected);
    }
  });
});

describe('minutesUntil', () => {
  it('computes ceiling minutes remaining', () => {
    expect(minutesUntil(at(1, 17, 0), at(1, 16, 0))).toBe(60);
    expect(minutesUntil(at(1, 16, 1), at(1, 16, 0))).toBe(1);
    expect(minutesUntil(at(1, 16, 0), at(1, 16, 0))).toBe(0);
  });
});
