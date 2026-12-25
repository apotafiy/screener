import React from 'react';
import { DayPeriod, fromTimeParts, toTimeParts } from '../time';

const HOURS = Array.from({ length: 12 }, (_, index) => index + 1);
const MINUTES = Array.from({ length: 60 }, (_, index) => index);
const PERIODS: DayPeriod[] = [DayPeriod.AM, DayPeriod.PM];

interface Props {
  id: string;
  label: string;
  value: number;
  onChange: (minutes: number) => void;
}

export function TimeField({ id, label, value, onChange }: Props) {
  const { hour12, minute, period } = toTimeParts(value);
  const minuteId = `${id}-minute`;
  const periodId = `${id}-period`;

  return (
    <div className="time-field">
      <label htmlFor={id}>{label}</label>
      <div className="time-control">
        <select
          id={id}
          className="time-hour"
          value={hour12}
          onChange={(e) =>
            onChange(fromTimeParts(Number(e.target.value), minute, period))
          }
        >
          {HOURS.map((hour) => (
            <option key={hour} value={hour}>
              {hour}
            </option>
          ))}
        </select>
        <span className="time-colon" aria-hidden="true">
          :
        </span>
        <select
          id={minuteId}
          className="time-minute"
          aria-label={`${label} minutes`}
          value={minute}
          onChange={(e) =>
            onChange(fromTimeParts(hour12, Number(e.target.value), period))
          }
        >
          {MINUTES.map((m) => (
            <option key={m} value={m}>
              {String(m).padStart(2, '0')}
            </option>
          ))}
        </select>
        <div
          id={periodId}
          className="time-period"
          role="group"
          aria-label={`${label} AM/PM`}
        >
          {PERIODS.map((option) => (
            <button
              key={option}
              type="button"
              className={`time-period-btn ${period === option ? 'active' : ''}`}
              aria-pressed={period === option}
              aria-label={`${label} ${option}`}
              onClick={() => onChange(fromTimeParts(hour12, minute, option))}
            >
              {option}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
