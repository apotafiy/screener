// Shared rules for YouTube's add-to-queue action. Used by the search parser
// and the service worker so both validate the same fields.

/** Action name and list type for YouTube's queue variant. */
export const QUEUE_ACTION_NAME = 'yt-add-to-playlist-command';
export const QUEUE_LIST_TYPE = 'PLAYLIST_EDIT_LIST_TYPE_QUEUE';
export const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** YouTube's per-video add-to-playlist command payload. */
export type AddToPlaylistCommand = Record<string, unknown> & {
  videoId?: string;
  videoIds?: string[];
  listType?: string;
  videoCommand?: unknown;
};

/** Menu action wrapper containing an add-to-playlist command. */
export type QueueCommand = Record<string, unknown> & {
  addToPlaylistCommand: AddToPlaylistCommand;
};

/** True for an 11-character YouTube video id. */
export function isValidVideoId(value: unknown): value is string {
  return typeof value === 'string' && VIDEO_ID_RE.test(value);
}

/** Video id named by the watch endpoint the queue handler will actually use. */
function watchVideoId(videoCommand: unknown): string | undefined {
  if (typeof videoCommand !== 'object' || videoCommand === null) return undefined;
  const watch = (videoCommand as Record<string, unknown>).watchEndpoint;
  if (typeof watch !== 'object' || watch === null) return undefined;
  const videoId = (watch as Record<string, unknown>).videoId;
  return typeof videoId === 'string' ? videoId : undefined;
}

/**
 * True only for the queue variant of add-to-playlist, for the expected video.
 * The playback endpoint is checked too because YouTube's queue fallback plays
 * whatever `videoCommand` names, regardless of `videoIds`.
 */
export function isQueueCommandFor(command: unknown, videoId: string): command is QueueCommand {
  if (!isValidVideoId(videoId)) return false;
  if (typeof command !== 'object' || command === null) return false;

  const add = (command as Record<string, unknown>).addToPlaylistCommand;
  if (typeof add !== 'object' || add === null) return false;

  const value = add as Record<string, unknown>;
  if (value.listType !== QUEUE_LIST_TYPE) return false;

  const single = typeof value.videoId === 'string' ? value.videoId : undefined;
  const ids = Array.isArray(value.videoIds)
    ? value.videoIds.filter((id): id is string => typeof id === 'string')
    : [];
  // When both fields are present they must both agree with the expected video.
  const hasId = single !== undefined || ids.length > 0;
  const singleMatches = single === undefined || single === videoId;
  const idsMatch = ids.length === 0 || ids.includes(videoId);
  if (!hasId || !singleMatches || !idsMatch) return false;

  return watchVideoId(value.videoCommand) === videoId;
}
