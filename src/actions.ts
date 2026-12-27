import {
  INNERTUBE_CLIENT_VERSION,
  getVisitorData,
  innertubeContext,
  innertubeOrigin,
} from './innertube';
import { isRecord } from './json';

/** Playlist id YouTube uses for Watch Later. */
export const WATCH_LATER_PLAYLIST_ID = 'WL';

/** Outcome of a Watch Later request. */
export enum SaveToWatchLaterResult {
  Saved = 'saved',
  SignedOut = 'signed-out',
  Failed = 'failed',
}

const EDIT_PLAYLIST_PATH = '/youtubei/v1/browse/edit_playlist';
const REQUEST_TIMEOUT_MS = 10_000;

/** Reads one cookie value by name, returning undefined outside a page. */
function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const prefix = `${name}=`;
  const match = document.cookie.split('; ').find((part) => part.startsWith(prefix));
  if (!match) return undefined;
  try {
    return decodeURIComponent(match.slice(prefix.length));
  } catch {
    return match.slice(prefix.length);
  }
}

/** Hex-encodes the SHA-1 digest of a string, or undefined without WebCrypto. */
async function sha1Hex(input: string): Promise<string | undefined> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return undefined;
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Authenticated write endpoints need the same SAPISIDHASH header the page
 * sends. Without it YouTube returns a sign-in popup even for signed-in users.
 */
async function authHeaders(origin: string): Promise<Record<string, string>> {
  const sapisid = readCookie('SAPISID') ?? readCookie('__Secure-3PAPISID');
  if (!sapisid) return {};

  const timestamp = Math.floor(Date.now() / 1000);
  const hash = await sha1Hex(`${timestamp} ${sapisid} ${origin}`);
  if (!hash) return {};

  return {
    Authorization: `SAPISIDHASH ${timestamp}_${hash}`,
    'X-Goog-AuthUser': '0',
    'X-Origin': origin,
  };
}

/**
 * Adds a video to the account's Watch Later playlist through the page-origin
 * Innertube endpoint. Signed-out requests return HTTP 200 with a sign-in
 * popup, which is reported separately from a real failure.
 */
export async function saveToWatchLater(
  videoId: string,
  origin: string = innertubeOrigin(),
): Promise<SaveToWatchLaterResult> {
  const url = new URL(EDIT_PLAYLIST_PATH, origin);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const visitor = getVisitorData();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Youtube-Client-Name': '1',
      'X-Youtube-Client-Version': INNERTUBE_CLIENT_VERSION,
      ...(await authHeaders(origin)),
    };
    if (visitor) headers['X-Goog-Visitor-Id'] = visitor;

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        context: innertubeContext(),
        playlistId: WATCH_LATER_PLAYLIST_ID,
        actions: [{ action: 'ACTION_ADD_VIDEO', addedVideoId: videoId }],
      }),
      signal: controller.signal,
    });

    if (response.status === 401 || response.status === 403) return SaveToWatchLaterResult.SignedOut;
    if (!response.ok) return SaveToWatchLaterResult.Failed;

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      return SaveToWatchLaterResult.Failed;
    }

    const signals = isRecord(data)
      ? JSON.stringify([data.actions ?? '', data.error ?? ''])
      : '';
    if (signals.includes('ServiceLogin')) return SaveToWatchLaterResult.SignedOut;

    if (isRecord(data) && data.status === 'STATUS_FAILED') return SaveToWatchLaterResult.Failed;

    // A 200 without an explicit failure signal is treated as success.
    return SaveToWatchLaterResult.Saved;
  } catch {
    return SaveToWatchLaterResult.Failed;
  } finally {
    clearTimeout(timer);
  }
}
