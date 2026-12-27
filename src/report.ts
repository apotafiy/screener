// YouTube's abuse-report panel is only exposed in watch-page data, so it is
// fetched on demand for a search card and then opened in the page's main world.

import { innertubeContext, innertubeOrigin } from './innertube';
import { isRecord } from './json';

/** Main-world action name for showEngagementPanelEndpoint. */
export const REPORT_ACTION_NAME = 'yt-show-engagement-panel-endpoint';

/** Engagement panel identifier tag for YouTube's abuse-report form. */
const REPORT_TAG = 'PAabuse_report';
const NEXT_PATH = '/youtubei/v1/next';
const REQUEST_TIMEOUT_MS = 10_000;

/** Report-panel endpoint found in watch-page data. */
export type ReportEndpoint = Record<string, unknown> & {
  showEngagementPanelEndpoint: Record<string, unknown>;
};

/** True for the abuse-report engagement panel endpoint. */
export function isReportEndpoint(value: unknown): value is ReportEndpoint {
  if (!isRecord(value) || !isRecord(value.showEngagementPanelEndpoint)) return false;
  const identifier = value.showEngagementPanelEndpoint.identifier;
  return isRecord(identifier) && identifier.tag === REPORT_TAG;
}

/** Finds the first abuse-report endpoint anywhere in a watch response. */
export function findReportEndpoint(data: unknown): ReportEndpoint | null {
  const stack: unknown[] = [data];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      stack.push(...node);
      continue;
    }
    if (typeof node !== 'object' || node === null) continue;
    if (isReportEndpoint(node)) return node;
    stack.push(...Object.values(node as Record<string, unknown>));
  }
  return null;
}

/** Fetches watch data for the video and returns its report panel command. */
export async function fetchReportEndpoint(
  videoId: string,
  origin: string = innertubeOrigin(),
): Promise<ReportEndpoint | null> {
  const url = new URL(NEXT_PATH, origin);
  url.searchParams.set('prettyPrint', 'false');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ context: innertubeContext(), videoId }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return findReportEndpoint(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
