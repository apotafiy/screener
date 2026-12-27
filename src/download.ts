// Shared validation for YouTube's download action. Used by the search parser
// and the service worker.

import { isValidVideoId } from './queue';
import { getPath, isRecord } from './json';

/** Main-world action name for YouTube's download endpoint. */
export const DOWNLOAD_ACTION_NAME = 'yt-offline-video-endpoint';

/** Download serviceEndpoint from a video menu. */
export type DownloadEndpoint = Record<string, unknown> & {
  offlineVideoEndpoint?: { videoId?: string };
};

/** True when the endpoint downloads the given video, including its nested command id. */
export function isDownloadEndpointFor(
  value: unknown,
  videoId: string,
): value is DownloadEndpoint {
  if (!isValidVideoId(videoId) || !isRecord(value)) return false;

  const offline = value.offlineVideoEndpoint;
  if (!isRecord(offline) || offline.videoId !== videoId) return false;

  // The handler also uses onAddCommand.getDownloadActionCommand when it runs;
  // a mismatched id there would download a different video.
  const nested = getPath(offline.onAddCommand, ['getDownloadActionCommand', 'videoId']);
  return nested === undefined || nested === videoId;
}
