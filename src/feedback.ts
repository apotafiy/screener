// Shared validation for YouTube's feedback action used by Shorts menus.

/** Main-world action name for YouTube's feedback endpoint. */
export const FEEDBACK_ACTION_NAME = 'yt-user-feedback-endpoint';

/** Shorts sheet action that opens YouTube's feedback flow. */
export type FeedbackCommand = Record<string, unknown> & {
  userFeedbackEndpoint: Record<string, unknown>;
};

/** True for a feedback command carrying userFeedbackEndpoint. */
export function isFeedbackCommand(value: unknown): value is FeedbackCommand {
  if (typeof value !== 'object' || value === null) return false;
  const endpoint = (value as Record<string, unknown>).userFeedbackEndpoint;
  return typeof endpoint === 'object' && endpoint !== null && !Array.isArray(endpoint);
}
