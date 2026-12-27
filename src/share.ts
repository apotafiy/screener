// Shared validation for YouTube's share action. Used by the search parser and
// the service worker.

import { isRecord } from './json';
import { isValidVideoId } from './queue';

/** The generic main-world service-request action used to open the share panel. */
export const SHARE_ACTION_NAME = 'yt-service-request';

/** Share serviceEndpoint from a video menu. */
export type ShareEndpoint = Record<string, unknown> & {
  shareEntityServiceEndpoint: Record<string, unknown> & {
    serializedShareEntity?: string;
  };
};

/** True when the serviceEndpoint is a share action for the video. */
export function isShareEndpointFor(value: unknown, videoId: string): value is ShareEndpoint {
  if (!isValidVideoId(videoId) || !isRecord(value)) return false;

  const endpoint = value.shareEntityServiceEndpoint;
  if (!isRecord(endpoint) || typeof endpoint.serializedShareEntity !== 'string') return false;

  // serializedShareEntity is URL-encoded base64 protobuf containing the video
  // id; checking it keeps a mismatched payload from opening the wrong video.
  try {
    const decoded = atob(decodeURIComponent(endpoint.serializedShareEntity));
    return decoded.includes(videoId);
  } catch {
    return false;
  }
}
