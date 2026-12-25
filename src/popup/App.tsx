import { useEffect, useState } from 'react';
import type { ExtensionStatusRequest, ExtensionStatusResponse } from '../types';
import { MessageType } from '../types';
import { minutesUntil } from '../schedule';

function formatRemaining(minutes: number): string {
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${minutes}m`;
}

export function App() {
  const [status, setStatus] = useState<ExtensionStatusResponse | null>(null);
  const [error, setError] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    chrome.runtime.sendMessage<ExtensionStatusRequest, ExtensionStatusResponse>({ type: MessageType.ExtensionStatus })
      .then((s) => setStatus(s))
      .catch(() => setError(true));
  }, []);

  // The response carries each window's end, so the popup can tick locally
  // without waking the service worker every minute.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Drop a row exactly when its window closes, not on the next minute tick.
  useEffect(() => {
    if (!status) return;
    const next = status.schedules
      .map((x) => x.windowEndTs)
      .filter((ts) => ts > Date.now())
      .sort((a, b) => a - b)[0];
    if (next === undefined) return;
    const timer = setTimeout(() => setNow(Date.now()), next - Date.now() + 50);
    return () => clearTimeout(timer);
  }, [status, now]);

  const schedules = (status?.schedules ?? []).filter((x) => x.windowEndTs > now);
  const statusClass = error
    ? 'status-card is-error'
    : schedules.length > 0
      ? 'status-card is-active'
      : 'status-card';

  return (
    <main className="popup">
      <header>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <img src="../screener-logo.png" alt="" />
          </span>
          <h1>Screener</h1>
        </div>
      </header>

      <section className={statusClass}>
        {error ? (
          <>
            <div className="status-head">
              <span className="status-dot" aria-hidden="true" />
              <span className="status-label">Extension error</span>
            </div>
            <p className="status-detail">Check chrome://extensions</p>
          </>
        ) : !status ? (
          <div className="status-head">
            <span className="status-spinner" aria-hidden="true" />
            <span className="status-label">Loading…</span>
          </div>
        ) : schedules.length === 0 ? (
          <div className="status-head">
            <span className="status-dot" aria-hidden="true" />
            <span className="status-label">No active schedule</span>
          </div>
        ) : (
          <>
            <div className="status-head">
              <span className="status-dot" aria-hidden="true" />
              <span className="status-label">
                {schedules.length === 1
                  ? 'Active schedule'
                  : `Active schedules (${schedules.length})`}
              </span>
            </div>
            <ul className="active-schedules">
              {schedules.map((x) => (
                <li key={x.id}>
                  <div className="sched-name" title={x.name}>{x.name || '(unnamed)'}</div>
                  <div className="sched-time">
                    {formatRemaining(minutesUntil(x.windowEndTs, now))}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {status && (
        <div className="blocked-today">
          <span className="stat-val">{status.blockedStats.today}</span>
          <span className="stat-lbl">Videos Blocked Today</span>
        </div>
      )}

      <footer>
        <a
          href="#"
          id="so-options"
          onClick={(e) => {
            e.preventDefault();
            chrome.runtime.openOptionsPage();
          }}
        >
          <span>Settings</span>
          <svg className="chevron" viewBox="0 0 12 12" width="11" height="11" fill="none" aria-hidden="true">
            <path
              d="m4.5 2.5 3.5 3.5-3.5 3.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </a>
      </footer>
    </main>
  );
}
