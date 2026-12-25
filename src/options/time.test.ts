import { describe, expect, it } from 'vitest';
import { DayPeriod, fromTimeParts, toTimeParts } from './time';

describe('time conversion helpers', () => {
  it('maps midnight to 12:00 AM and back to 0 minutes', () => {
    expect(toTimeParts(0)).toEqual({ hour12: 12, minute: 0, period: DayPeriod.AM });
    expect(fromTimeParts(12, 0, DayPeriod.AM)).toBe(0);
  });

  it('maps noon to 12:00 PM and back to 720 minutes', () => {
    expect(toTimeParts(12 * 60)).toEqual({ hour12: 12, minute: 0, period: DayPeriod.PM });
    expect(fromTimeParts(12, 0, DayPeriod.PM)).toBe(12 * 60);
  });

  it('keeps every minute, including 12:xx AM/PM and 11:59 PM', () => {
    expect(toTimeParts(5)).toEqual({ hour12: 12, minute: 5, period: DayPeriod.AM });
    expect(toTimeParts(12 * 60 + 59)).toEqual({
      hour12: 12,
      minute: 59,
      period: DayPeriod.PM,
    });
    expect(toTimeParts(23 * 60 + 59)).toEqual({
      hour12: 11,
      minute: 59,
      period: DayPeriod.PM,
    });
    expect(fromTimeParts(12, 5, DayPeriod.AM)).toBe(5);
    expect(fromTimeParts(12, 59, DayPeriod.PM)).toBe(12 * 60 + 59);
  });

  it('round-trips representative times', () => {
    const samples = [0, 1, 59, 60, 719, 720, 721, 785, 1080, 1439];
    for (const minutes of samples) {
      const { hour12, minute, period } = toTimeParts(minutes);
      expect(fromTimeParts(hour12, minute, period)).toBe(minutes);
    }
  });

  it('round-trips every minute of the day', () => {
    for (let minutes = 0; minutes < 24 * 60; minutes++) {
      const { hour12, minute, period } = toTimeParts(minutes);
      expect(fromTimeParts(hour12, minute, period)).toBe(minutes);
    }
  });
});
