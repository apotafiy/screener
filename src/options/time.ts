export enum DayPeriod {
  AM = 'AM',
  PM = 'PM',
}

export interface TimeParts {
  hour12: number;
  minute: number;
  period: DayPeriod;
}

/** Splits minutes since midnight into 12-hour display parts. */
export function toTimeParts(minutes: number): TimeParts {
  const normalized = ((Math.trunc(minutes) % 1440) + 1440) % 1440;
  const hour24 = Math.floor(normalized / 60);
  const minute = normalized % 60;
  const period: DayPeriod = hour24 < 12 ? DayPeriod.AM : DayPeriod.PM;
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return { hour12, minute, period };
}

/** Converts 12-hour display parts back to minutes since midnight. */
export function fromTimeParts(
  hour12: number,
  minute: number,
  period: DayPeriod,
): number {
  const hour = ((Math.trunc(hour12) % 12) + 12) % 12;
  const hour24 = period === DayPeriod.PM ? hour + 12 : hour;
  return hour24 * 60 + minute;
}
