import type { BlockedStatsSummary } from './types';
import { withLock } from './mutex';
import { localDateKey } from './schedule';

const STATS_KEY = 'blockedStats';
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

interface BlockedStatsStore {
  daily: Record<string, number>;
}

function emptyStore(): BlockedStatsStore {
  return { daily: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Rejects well-shaped but impossible keys such as 2026-02-31. */
function isValidDateKey(value: string): boolean {
  if (!DATE_KEY.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return false;
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year
    && date.getMonth() === month - 1
    && date.getDate() === day;
}

/** Keeps only usable daily counts, tolerating older or corrupt storage. */
function readStore(stored: unknown): BlockedStatsStore {
  if (!isRecord(stored)) return emptyStore();
  const daily = stored.daily;
  if (!isRecord(daily)) return emptyStore();

  const counts: Record<string, number> = {};
  for (const [date, value] of Object.entries(daily)) {
    if (isValidDateKey(date) && typeof value === 'number' && Number.isInteger(value) && value >= 0) {
      counts[date] = value;
    }
  }
  return { daily: counts };
}

async function loadStore(): Promise<BlockedStatsStore> {
  const raw = await chrome.storage.local.get(STATS_KEY);
  return readStore(raw[STATS_KEY]);
}

/** Adds one to a local date's count inside an existing lock. */
async function incrementBlocked(day: string): Promise<void> {
  const store = await loadStore();
  store.daily[day] = (store.daily[day] ?? 0) + 1;
  await chrome.storage.local.set({ [STATS_KEY]: store });
}

/** Local date key of the Monday that starts the week containing `now`. */
function weekStartKey(now: number): string {
  const date = new Date(now);
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return localDateKey(monday.getTime());
}

/**
 * Sums daily blocked counts into today, the current Monday-start week, the
 * current month-to-date, and all recorded days.
 */
export function summarizeBlocked(
  daily: Record<string, number>,
  now: number,
): BlockedStatsSummary {
  const today = localDateKey(now);
  const weekStart = weekStartKey(now);
  const monthPrefix = today.slice(0, 7);

  let week = 0;
  let month = 0;
  let allTime = 0;
  for (const [date, count] of Object.entries(daily)) {
    if (!Number.isFinite(count)) continue;
    allTime += count;
    if (date >= weekStart && date <= today) week += count;
    if (date.startsWith(monthPrefix) && date <= today) month += count;
  }

  return { today: daily[today] ?? 0, week, month, allTime };
}

/** Increments today's blocked count once. */
export async function recordBlocked(now = Date.now()): Promise<void> {
  const day = localDateKey(now);
  await withLock(() => incrementBlocked(day));
}

/** Reads the retained daily counts and summarizes them for display. */
export async function loadBlockedSummary(now = Date.now()): Promise<BlockedStatsSummary> {
  const store = await loadStore();
  return summarizeBlocked(store.daily, now);
}
