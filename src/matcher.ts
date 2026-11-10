import type { VideoMetadata } from './types';

export interface MatchResult {
  matched: boolean;
  /** the entry that matched, when matched */
  entry: string;
}

function normalize(s: string): string {
  return s.trim().toLowerCase();
}

/**
 * Trims, lowercases, and de-duplicates keyword entries, preserving first-seen
 * order. Matching is already case-insensitive; this keeps stored lists clean.
 */
export function normalizeKeywords(entries: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of entries) {
    const entry = normalize(raw);
    if (entry === '' || seen.has(entry)) continue;
    seen.add(entry);
    out.push(entry);
  }
  return out;
}

/**
 * Case-insensitive substring matching. An entry prefixed with `channel:`
 * matches against the channel only; otherwise it matches against both
 * title and channel. Returns the first matching entry.
 */
export function matchList(entries: string[], meta: VideoMetadata): MatchResult {
  const title = normalize(meta.title);
  const channel = normalize(meta.channel);

  for (const raw of entries) {
    const entry = raw.trim();
    if (entry === '') continue;
    if (entry.toLowerCase().startsWith('channel:')) {
      const needle = normalize(entry.slice('channel:'.length));
      if (needle !== '' && channel.includes(needle)) {
        return { matched: true, entry: raw };
      }
    } else {
      const needle = normalize(entry);
      if (needle !== '' && (title.includes(needle) || channel.includes(needle))) {
        return { matched: true, entry: raw };
      }
    }
  }
  return { matched: false, entry: '' };
}
