/**
 * Minimal fake for the five chrome.* APIs the options page touches, so the
 * real React app can run on Vite's dev server without the extension.
 *
 * Storage is localStorage-backed, which keeps seeded state across reloads and
 * across CLI invocations (the Playwright profile is persistent). Dev-only:
 * production entries never import this module.
 */
import { MessageType, VerdictSource } from '../types';

const PREFIX = 'screener.dev.storage.';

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
  for (const [key, value] of Object.entries(items)) {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  }
}

async function remove(keys: string | string[]): Promise<void> {
  for (const key of normalizeKeys(keys) ?? []) {
    localStorage.removeItem(PREFIX + key);
  }
}

/** Canned result for the advanced "Preview a decision" panel. */
function previewResponse(videoId: string) {
  return {
    verdict: 'block',
    reason:
      'Gaming content matches the block criteria "Tech hardware reviews, gaming, vlogs, and reaction content".',
    source: VerdictSource.Ai,
    nouls: { matchesBlock: 0.87, matchesAllow: 0.12 },
    title: 'Building a $500 gaming PC in 2026',
    channel: 'ExampleTech',
    videoId,
  };
}

// The App checks the message type before trusting the shape.
async function sendMessage(message: { type?: string; videoId?: string }) {
  if (message?.type === MessageType.TestCriteria) {
    return previewResponse(message.videoId ?? '');
  }
  throw new Error(`chrome.runtime.sendMessage stub: unhandled message ${String(message?.type)}`);
}

globalThis.chrome = {
  storage: {
    local: { get, set, remove },
  },
  permissions: {
    request: async () => true,
  },
  runtime: {
    sendMessage,
  },
} as unknown as typeof chrome;
