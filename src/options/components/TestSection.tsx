import React, { useState, useRef, useEffect } from 'react';
import type { Schedule, Verdict, VerdictSource, TestCriteriaRequest, TestCriteriaResponse, NoulDecision } from '../../types';
import { MessageType } from '../../types';
import { parseVideoId } from '../../youtube';
import { Icon, IconName } from './Icon';

interface Props {
  schedules: Schedule[];
  locked: boolean;
  lockReason: string;
}

interface TestResult {
  verdict: Verdict;
  reason?: string;
  nouls?: NoulDecision;
  source: VerdictSource;
  error?: string;
  warning?: string;
  viaFallback?: boolean;
  elapsed: number;
  title: string;
  channel: string;
}

function noulSummary(n: NoulDecision): string {
  const parts: string[] = [];
  if (n.matchesBlock !== undefined) parts.push(`P(matches block) ${n.matchesBlock.toFixed(2)}`);
  if (n.matchesAllow !== undefined) parts.push(`P(matches allow) ${n.matchesAllow.toFixed(2)}`);
  return parts.join(' · ');
}

export function TestSection({ schedules, locked, lockReason }: Props) {
  const [result, setResult] = useState<TestResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedScheduleId, setSelectedScheduleId] = useState(
    schedules[0]?.id || '',
  );
  const [url, setUrl] = useState('');

  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (locked) {
      setResult(null);
      setError(null);
      setLoading(false);
    }
  }, [locked]);

  const currentSelectedId =
    schedules.length > 0 &&
    schedules.some((s) => s.id === selectedScheduleId)
      ? selectedScheduleId
      : schedules[0]?.id || '';
  const selectedSchedule = schedules.find((s) => s.id === currentSelectedId);
  const trimmedUrl = url.trim();
  const videoId = trimmedUrl ? parseVideoId(trimmedUrl) : null;
  const testDisabled = locked || loading || !selectedSchedule || !videoId;

  let testDisabledTitle: string | undefined;
  if (!locked && !loading) {
    if (!selectedSchedule) {
      testDisabledTitle = 'Select a schedule to enable testing.';
    } else if (!videoId) {
      testDisabledTitle = trimmedUrl
        ? 'Enter a valid YouTube video URL.'
        : 'Enter a YouTube video URL.';
    }
  }

  const handleTest = async () => {
    if (locked || loading || !selectedSchedule || !videoId) return;
    const requestId = ++requestIdRef.current;

    setResult(null);
    setError(null);
    setLoading(true);
    const now = Date.now();
    try {
      const res = await chrome.runtime.sendMessage<TestCriteriaRequest, TestCriteriaResponse>({
        type: MessageType.TestCriteria,
        schedule: selectedSchedule,
        videoId,
      });
      if (lockedRef.current || requestId !== requestIdRef.current) return;
      const elapsed = Date.now() - now;
      setResult({
        verdict: res.verdict,
        reason: res.reason,
        nouls: res.nouls,
        source: res.source,
        error: res.error,
        warning: res.warning,
        viaFallback: res.viaFallback,
        elapsed,
        title: res.title ?? '',
        channel: res.channel ?? '',
      });
    } catch (e) {
      if (!lockedRef.current && requestId === requestIdRef.current) {
        setError('Error: ' + (e instanceof Error ? e.message : String(e)));
      }
    } finally {
      if (!lockedRef.current && requestId === requestIdRef.current) setLoading(false);
    }
  };

  return (
    <>
      {locked && (
        <div className="lock-note" role="status">
          <Icon name={IconName.Lock} size={14} />
          <span>{lockReason || 'Add and save the required provider API key to enable Preview.'}</span>
        </div>
      )}

      <div className="form-group">
        <label htmlFor="test-schedule">Schedule</label>
        <select
          id="test-schedule"
          value={currentSelectedId}
          disabled={locked}
          onChange={(e) => setSelectedScheduleId(e.target.value)}
        >
          {schedules.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name || '(unnamed)'}
            </option>
          ))}
        </select>
      </div>

      <div className="form-group">
        <label htmlFor="test-url">Video URL</label>
        <input
          type="text"
          id="test-url"
          value={url}
          placeholder="https://www.youtube.com/watch?v=…"
          disabled={locked}
          onChange={(e) => setUrl(e.target.value)}
        />
      </div>

      <div className="section-actions">
        <button
          type="button"
          className="primary"
          id="test-run"
          onClick={handleTest}
          disabled={testDisabled}
          title={testDisabledTitle}
        >
          Test
        </button>
      </div>

      {loading && (
        <div id="test-result" className="pending">
          Testing…
        </div>
      )}

      {error && (
        <div id="test-result" className="error">
          {error}
        </div>
      )}

      {result && !error && (
        <div id="test-result" className={result.verdict}>
          <strong>{result.verdict.toUpperCase()}</strong> —{' '}
          {result.nouls ? noulSummary(result.nouls) : result.reason ?? ''}
          <br />
          <span className="test-meta">
            source: {result.source}
            {result.viaFallback ? ' (via backup)' : ''} · {result.elapsed}ms ·{' '}
            {result.title} / {result.channel}
          </span>
          {result.warning && (
            <br />
          )}
          {result.warning && (
            <span className="test-warning">{result.warning}</span>
          )}
          {result.error && (
            <br />
          )}
          {result.error && (
            <span className="test-error">{result.error}</span>
          )}
        </div>
      )}
    </>
  );
}
