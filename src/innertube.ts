// Shared values for page-origin Innertube calls from the content script.
//
// The unauthenticated WEB client accepts any plausible version string, and the
// page origin means cookies are sent automatically. Verified against the live
// search endpoint on 2026-12-13; bump it if YouTube starts rejecting requests.
export const INNERTUBE_CLIENT_VERSION = '2.20261210.10.00';

/** Shape of the client context object required by Innertube. */
export interface InnertubeContext {
  client: {
    clientName: 'WEB';
    clientVersion: string;
    hl: string;
    gl: string;
  };
}

/** Builds the WEB client context sent to YouTube endpoints. */
export function innertubeContext(): InnertubeContext {
  return {
    client: {
      clientName: 'WEB',
      clientVersion: INNERTUBE_CLIENT_VERSION,
      hl: 'en',
      gl: 'US',
    },
  };
}

/** The page origin in a content script; a fixed origin in tests. */
export function innertubeOrigin(): string {
  return typeof location === 'undefined' ? 'https://www.youtube.com' : location.origin;
}

// Search responses carry a visitor id; authenticated write endpoints prefer it
// in X-Goog-Visitor-Id. Cache the most recent one per content-script instance.
let visitorData: string | undefined;

/** Stores the latest visitor id from a search response. */
export function setVisitorData(value: string | undefined): void {
  visitorData = value;
}

/** Returns the cached visitor id, if any. */
export function getVisitorData(): string | undefined {
  return visitorData;
}
