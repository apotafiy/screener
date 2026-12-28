import React, { useState, useEffect } from 'react';
import type { LogEntry, NoulDecision, Strictness } from '../../types';
import type { LogSummarySurface } from '../../log';
import { loadLog, clearLog, summarizeLog } from '../../log';
import { EvaluationSource, Verdict, VerdictSource } from '../../types';

const SURFACE_LABELS: Record<LogSummarySurface, string> = {
  [EvaluationSource.Watch]: 'Watch Page',
  [EvaluationSource.Search]: 'Search Results',
  [EvaluationSource.Trending]: 'Trending Feed',
  [EvaluationSource.Subscriptions]: 'Subscriptions Feed',
  unknown: 'Unknown',
};

function surfaceLabel(surface?: string): string {
  if (!surface) return '—';
  return SURFACE_LABELS[surface as LogSummarySurface] ?? capitalize(surface);
}

/** Local time from year to seconds; the tooltip keeps the locale form. */
function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

/** Readable percentages; exact decimals stay in the tooltip. */
function noulSummary(n: NoulDecision): string {
  const parts: string[] = [];
  if (n.matchesBlock !== undefined) {
    parts.push(`${Math.round(n.matchesBlock * 100)}% match on block criteria.`);
  }
  if (n.matchesAllow !== undefined) {
    parts.push(`${Math.round(n.matchesAllow * 100)}% match on allow criteria.`);
  }
  return parts.join(' ') || '—';
}

/** Exact probabilities for the details tooltip. */
function noulExact(n: NoulDecision): string {
  const parts: string[] = [];
  if (n.matchesBlock !== undefined) {
    parts.push(`P(matches block) ${n.matchesBlock.toFixed(2)}`);
  }
  if (n.matchesAllow !== undefined) {
    parts.push(`P(matches allow) ${n.matchesAllow.toFixed(2)}`);
  }
  return parts.join(' · ');
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function sourceLabel(source: VerdictSource): string {
  return source === VerdictSource.Ai ? 'AI' : capitalize(source);
}

function strictnessLabel(s?: Strictness): string {
  return s ? capitalize(s) : '—';
}

function entryTitle(e: LogEntry): string {
  const title = e.title?.trim() ?? '';
  return title && title !== e.videoId ? title : 'N/A';
}

function detailsText(e: LogEntry): string {
  if (e.reason) return e.reason;
  if (e.nouls) return noulSummary(e.nouls);
  if (e.error) return e.error;
  return '—';
}

function detailsTitle(e: LogEntry): string | undefined {
  if (e.error) return e.error;
  if (e.nouls) return noulExact(e.nouls);
  return undefined;
}

function formatRate(part: number, whole: number): string {
  if (whole === 0) return '—';
  return `${Math.round((part / whole) * 100)}%`;
}

export function LogSection() {
  const [entries, setEntries] = useState<LogEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void loadLog().then((log) => {
        if (!cancelled) setEntries(log);
      });
    };
    const onChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName === 'local' && changes.decisionLog) refresh();
    };

    refresh();
    chrome.storage.onChanged.addListener(onChange);
    return () => {
      cancelled = true;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);

  const handleClear = async () => {
    await clearLog();
  };

  const summary = summarizeLog(entries);

  return (
    <>
      <div className="section-toolbar">
        <button type="button" className="danger small" onClick={handleClear}>
          Clear
        </button>
      </div>
      {entries.length > 0 ? (
        <div id="log-summary">
          <div className="log-summary-metrics">
            <div
              className="log-summary-metric"
              title="Cache-sourced rows divided by cache-sourced plus AI-sourced rows"
            >
              <span className="log-summary-value">
                {formatRate(summary.cacheHits, summary.modelDecisions)}
              </span>
              <span className="log-summary-label">Cache hit rate</span>
              <span className="log-summary-detail">
                {summary.modelDecisions === 0
                  ? 'No AI decisions'
                  : `${summary.cacheHits} of ${summary.modelDecisions} AI decisions`}
              </span>
            </div>
            <div
              className="log-summary-metric"
              title="Blocked rows divided by all logged decision rows"
            >
              <span className="log-summary-value">
                {formatRate(summary.blocks, summary.total)}
              </span>
              <span className="log-summary-label">Block rate</span>
              <span className="log-summary-detail">
                {summary.blocks} of {summary.total} decision rows
              </span>
            </div>
          </div>
          <div className="log-summary-surfaces">
            <span className="log-summary-heading">Surface mix</span>
            <div className="log-summary-surface-list">
              {summary.surfaces.map(({ surface, count }) => (
                <span key={surface} className="log-summary-surface">
                  {SURFACE_LABELS[surface]} {formatRate(count, summary.total)} ({count})
                </span>
              ))}
            </div>
          </div>
          <p className="log-summary-note">
            Based on {summary.total} logged {summary.total === 1 ? 'row' : 'rows'}.
          </p>
        </div>
      ) : null}
      <div id="log-table">
        {entries.length === 0 ? (
          <p className="log-empty">No decisions yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th className="log-number">#</th>
                <th className="log-time">Time</th>
                <th className="log-title">Title</th>
                <th className="log-id">ID</th>
                <th className="log-schedule">Schedule</th>
                <th className="log-surface">Surface</th>
                <th className="log-strictness" title="Strictness level in effect for this check">
                  Strictness
                </th>
                <th className="log-verdict">Verdict</th>
                <th className="log-source">Source</th>
                <th className="log-details">Details</th>
              </tr>
            </thead>
            <tbody>
              {entries
                .slice()
                .reverse()
                .map((e, i) => (
                  <tr key={`${e.timestamp}-${e.scheduleId ?? e.source}-${i}`}>
                    <td className="log-number">{i + 1}</td>
                    <td
                      className="log-time"
                      title={new Date(e.timestamp).toLocaleString()}
                    >
                      {formatTime(e.timestamp)}
                    </td>
                    <td className="log-title" title={entryTitle(e) || undefined}>
                      {entryTitle(e)}
                    </td>
                    <td className="log-id" title={e.videoId}>
                      {e.videoId}
                    </td>
                    <td className="log-schedule" title={e.scheduleName ?? undefined}>
                      {e.scheduleName ?? '—'}
                    </td>
                    <td className="log-surface" title={e.surface ? surfaceLabel(e.surface) : undefined}>
                      {surfaceLabel(e.surface)}
                    </td>
                    <td className="log-strictness">
                      {strictnessLabel(e.strictness)}
                    </td>
                    <td
                      className={`log-verdict ${e.verdict === Verdict.Block ? 'log-block' : 'log-allow'
                        }`}
                    >
                      <span className="log-badge">{capitalize(e.verdict)}</span>
                    </td>
                    <td
                      className="log-source"
                      title={`${sourceLabel(e.source)}${e.viaFallback ? ' (backup provider used)' : ''}`}
                    >
                      {sourceLabel(e.source)}
                      {e.viaFallback ? '*' : ''}
                    </td>
                    <td
                      className="log-details"
                      title={detailsTitle(e)}
                    >
                      {e.lowConfidence ? (
                        <div>
                          <span
                            className="log-close-call"
                            title="Block was a close call against the allow criteria"
                          >
                            close call
                          </span>
                        </div>
                      ) : null}
                      <div>{detailsText(e)}</div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
