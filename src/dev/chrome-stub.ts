/**
 * Minimal fake for the five chrome.* APIs the options page touches, so the
 * real React app can run on Vite's dev server without the extension.
 *
 * Storage is localStorage-backed, which keeps seeded state across reloads and
 * across CLI invocations (the Playwright profile is persistent). Dev-only:
 * production entries never import this module.
 */
import { MessageType, Verdict, VerdictSource } from '../types';

const PREFIX = 'screener.dev.storage.';
type StorageListener = (
  changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
  areaName: string,
) => void;
const listeners = new Set<StorageListener>();

function normalizeKeys(keys?: string | string[] | null): string[] | null {
  if (keys == null) return null;
  return typeof keys === 'string' ? [keys] : keys;
}

function readAll(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith(PREFIX)) continue;
    try {
      out[key.slice(PREFIX.length)] = JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch {
      // A hand-edited/corrupt entry should not break every storage read.
    }
  }
  return out;
}

async function get(keys?: string | string[] | null): Promise<Record<string, unknown>> {
  const wanted = normalizeKeys(keys);
  const all = readAll();
  if (!wanted) return all;
  const out: Record<string, unknown> = {};
  for (const key of wanted) {
    if (key in all) out[key] = all[key];
  }
  return out;
}

async function set(items: Record<string, unknown>): Promise<void> {
  const before = readAll();
  for (const [key, value] of Object.entries(items)) {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  }
  const changes = Object.fromEntries(
    Object.entries(items).map(([key, value]) => [
      key,
      { oldValue: before[key], newValue: value },
    ]),
  );
  for (const listener of listeners) listener(changes, 'local');
}

async function remove(keys: string | string[]): Promise<void> {
  const before = readAll();
  const removed = normalizeKeys(keys) ?? [];
  for (const key of removed) {
    localStorage.removeItem(PREFIX + key);
  }
  const changes = Object.fromEntries(
    removed.map((key) => [key, { oldValue: before[key] }]),
  );
  for (const listener of listeners) listener(changes, 'local');
}

/** Canned result for the advanced "Preview a decision" panel. */
function previewResponse(videoId: string) {
  return {
    verdict: Verdict.Block,
    reason:
      'Gaming content matches the block criteria "Tech hardware reviews, gaming, vlogs, and reaction content".',
    source: VerdictSource.Ai,
    nouls: { matchesBlock: 0.87, matchesAllow: 0.12 },
    title: 'Building a $500 gaming PC in 2026',
    channel: 'ExampleTech',
    videoId,
  };
}

/** Canned status for the dev popup. */
function statusResponse() {
  return {
    type: MessageType.ExtensionStatusResult,
    schedules: [
      { id: 'work-hours', name: 'Work hours', windowEndTs: Date.now() + 42 * 60_000 },
      { id: 'evening-wind-down', name: 'Evening wind-down', windowEndTs: Date.now() + 96 * 60_000 },
    ],
    blockedStats: { today: 7, week: 18, month: 31, allTime: 94 },
  };
}

// The App checks the message type before trusting the shape.
async function sendMessage(message: { type?: string; videoId?: string }) {
  if (message?.type === MessageType.TestCriteria) {
    return previewResponse(message.videoId ?? '');
  }
  if (message?.type === MessageType.ExtensionStatus) {
    return statusResponse();
  }
  throw new Error(`chrome.runtime.sendMessage stub: unhandled message ${String(message?.type)}`);
}

globalThis.chrome = {
  storage: {
    local: { get, set, remove },
    onChanged: {
      addListener: (listener: StorageListener) => listeners.add(listener),
      removeListener: (listener: StorageListener) => listeners.delete(listener),
    },
  },
  permissions: {
    request: async () => true,
  },
  runtime: {
    sendMessage,
    openOptionsPage: async () => {
      globalThis.location.assign('/dev/options-dev.html');
    },
  },
} as unknown as typeof chrome;
