import React, { useState } from 'react';
import type { Schedule } from '../../types';
import { CRITERIA_MAX_CHARS } from '../../schema';
import { Icon, IconName } from './Icon';
import { TimeField } from './TimeField';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function lines(s: string): string[] {
  return s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

interface KeywordTextareaProps {
  id: string;
  value: string[];
  placeholder: string;
  onChange: (keywords: string[]) => void;
}

/**
 * Keeps the raw text while editing so Enter and trailing spaces survive, then
 * commits the normalized keyword array on blur.
 */
function KeywordTextarea({ id, value, placeholder, onChange }: KeywordTextareaProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? value.join('\n');

  return (
    <textarea
      id={id}
      rows={2}
      placeholder={placeholder}
      value={text}
      onFocus={() => setDraft(value.join('\n'))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft === null) return;
        onChange(lines(draft));
        setDraft(null);
      }}
    />
  );
}

interface Props {
  schedule: Schedule;
  index: number;
  isFirst: boolean;
  isLast: boolean;
  canEnableSchedules: boolean;
  onUpdate: (index: number, updates: Partial<Schedule>) => void;
  onMoveUp: (index: number) => void;
  onMoveDown: (index: number) => void;
  onDelete: (index: number) => void;
}

export function ScheduleCard({
  schedule,
  index,
  isFirst,
  isLast,
  canEnableSchedules,
  onUpdate,
  onMoveUp,
  onMoveDown,
  onDelete,
}: Props) {
  const scheduleKey = schedule.id || String(index);
  const fieldId = (field: string) => `schedule-${scheduleKey}-${field}`;

  const handleDayToggle = (day: number) => {
    const newDays = schedule.days.includes(day)
      ? schedule.days.filter((d) => d !== day)
      : [...schedule.days, day].sort();
    onUpdate(index, { days: newDays });
  };

  return (
    <div className="schedule-card">
      <div className="sc-header">
        <input
          type="text"
          className="sc-name-input"
          value={schedule.name}
          placeholder="Schedule name"
          aria-label="Schedule name"
          onChange={(e) => onUpdate(index, { name: e.target.value })}
        />
        <button
          className="sc-move"
          disabled={isFirst}
          title="Move up"
          aria-label="Move schedule up"
          type="button"
          onClick={() => onMoveUp(index)}
        >
          <Icon name={IconName.ChevronUp} size={16} />
        </button>
        <button
          className="sc-move"
          disabled={isLast}
          title="Move down"
          aria-label="Move schedule down"
          type="button"
          onClick={() => onMoveDown(index)}
        >
          <Icon name={IconName.ChevronDown} size={16} />
        </button>
        <button
          className="sc-delete small danger"
          type="button"
          onClick={() => onDelete(index)}
        >
          Delete
        </button>
      </div>

      <div className="sc-meta">
        <div className="sc-chk">
          <label className="switch-label">
            <input
              type="checkbox"
              className="switch-input"
              checked={schedule.enabled}
              disabled={!schedule.enabled && !canEnableSchedules}
              onChange={(e) => onUpdate(index, { enabled: e.target.checked })}
            />
            <span className="switch-track" aria-hidden="true"></span>
            <span className="switch-text">Enabled</span>
          </label>
        </div>

        <div className="sc-chk sc-days">
          <label>Days</label>
          <div className="day-toggles" role="group" aria-label="Days">
            {DAY_LABELS.map((lbl, d) => (
              <button
                key={d}
                className={`day-btn ${schedule.days.includes(d) ? 'active' : ''}`}
                type="button"
                aria-label={lbl}
                aria-pressed={schedule.days.includes(d)}
                onClick={() => handleDayToggle(d)}
              >
                {lbl.charAt(0)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="field-row">
        <TimeField
          id={fieldId('start')}
          label="Start"
          value={schedule.startMinutes}
          onChange={(startMinutes) => onUpdate(index, { startMinutes })}
        />
        <TimeField
          id={fieldId('end')}
          label="End"
          value={schedule.endMinutes}
          onChange={(endMinutes) => onUpdate(index, { endMinutes })}
        />
      </div>

      {schedule.endMinutes <= schedule.startMinutes && (
        <div className="midnight-hint">Spans midnight</div>
      )}

      <div className="field-row">
        <div>
          <label htmlFor={fieldId('allow-criteria')}>Allow Criteria</label>
          <textarea
            id={fieldId('allow-criteria')}
            rows={2}
            maxLength={CRITERIA_MAX_CHARS}
            placeholder="e.g. Software engineering, Linux, mathematics…"
            value={schedule.allowCriteria}
            onChange={(e) =>
              onUpdate(index, { allowCriteria: e.target.value })
            }
          />
        </div>
        <div>
          <label htmlFor={fieldId('block-criteria')}>Block Criteria</label>
          <textarea
            id={fieldId('block-criteria')}
            rows={2}
            maxLength={CRITERIA_MAX_CHARS}
            placeholder="e.g. Gaming, vlogs, reaction content…"
            value={schedule.blockCriteria}
            onChange={(e) =>
              onUpdate(index, { blockCriteria: e.target.value })
            }
          />
        </div>
      </div>

      <div className="field-row">
        <div>
          <label htmlFor={fieldId('allow-keywords')}>
            Allow Keywords (one per line)
          </label>
          <KeywordTextarea
            id={fieldId('allow-keywords')}
            value={schedule.allowKeywords}
            placeholder={'linux\nprogramming'}
            onChange={(allowKeywords) =>
              onUpdate(index, { allowKeywords })
            }
          />
        </div>
        <div>
          <label htmlFor={fieldId('block-keywords')}>
            Block Keywords (one per line)
          </label>
          <KeywordTextarea
            id={fieldId('block-keywords')}
            value={schedule.blockKeywords}
            placeholder={'minecraft\nchannel:GamerDude'}
            onChange={(blockKeywords) =>
              onUpdate(index, { blockKeywords })
            }
          />
        </div>
      </div>
    </div>
  );
}
