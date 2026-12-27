import { describe, expect, it } from 'vitest';
import { DayPeriod, fromTimeParts, toTimeParts } from './time';

describe('time conversion helpers', () => {
  it('maps boundary times between minutes and 12-hour parts', () => {
    const toCases: Array<[number, { hour12: number; minute: number; period: DayPeriod }]> = [
      [0, { hour12: 12, minute: 0, period: DayPeriod.AM }],
      [12 * 60, { hour12: 12, minute: 0, period: DayPeriod.PM }],
      [5, { hour12: 12, minute: 5, period: DayPeriod.AM }],
      [12 * 60 + 59, { hour12: 12, minute: 59, period: DayPeriod.PM }],
      [23 * 60 + 59, { hour12: 11, minute: 59, period: DayPeriod.PM }],
    ];
    for (const [minutes, expected] of toCases) {
      expect(toTimeParts(minutes), String(minutes)).toEqual(expected);
    }

    const fromCases: Array<[number, number, DayPeriod, number]> = [
      [12, 0, DayPeriod.AM, 0],
      [12, 0, DayPeriod.PM, 12 * 60],
      [12, 5, DayPeriod.AM, 5],
      [12, 59, DayPeriod.PM, 12 * 60 + 59],
      [11, 59, DayPeriod.PM, 23 * 60 + 59],
    ];
    for (const [hour12, minute, period, expected] of fromCases) {
      expect(fromTimeParts(hour12, minute, period), `${hour12}:${minute} ${period}`).toBe(expected);
    }
  });

  it('round-trips every minute of the day', () => {
    for (let minutes = 0; minutes < 24 * 60; minutes++) {
      const { hour12, minute, period } = toTimeParts(minutes);
      expect(fromTimeParts(hour12, minute, period), `minute ${minutes}`).toBe(minutes);
    }
  });
});
