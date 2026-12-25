import React, { useEffect, useState } from 'react';
import type { BlockedStatsSummary } from '../../types';
import { loadBlockedSummary } from '../../stats';

const EMPTY: BlockedStatsSummary = { today: 0, week: 0, month: 0, allTime: 0 };

export function StatsSection() {
  const [stats, setStats] = useState<BlockedStatsSummary>(EMPTY);

  useEffect(() => {
    let cancelled = false;
    const reload = () => {
      void loadBlockedSummary()
        .then((summary) => {
          if (!cancelled) setStats(summary);
        })
        .catch(() => {
          if (!cancelled) setStats(EMPTY);
        });
    };
    const onChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName === 'local' && changes.blockedStats) reload();
    };

    reload();
    chrome.storage.onChanged.addListener(onChange);
    return () => {
      cancelled = true;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);

  return (
    <div className="blocked-stats">
      <div className="stat-card">
        <span className="stat-val">{stats.today}</span>
        <span className="stat-lbl">Blocked today</span>
      </div>
      <div className="stat-card" title="Since Monday">
        <span className="stat-val">{stats.week}</span>
        <span className="stat-lbl">Blocked this week (Mon)</span>
      </div>
      <div className="stat-card">
        <span className="stat-val">{stats.month}</span>
        <span className="stat-lbl">Blocked this month</span>
      </div>
      <div className="stat-card">
        <span className="stat-val">{stats.allTime}</span>
        <span className="stat-lbl">Blocked all time</span>
      </div>
    </div>
  );
}
