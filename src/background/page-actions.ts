// Page actions that must run in YouTube's main world (queue, download, share,
// feedback, report). The service worker injects a self-contained dispatcher
// with chrome.scripting; each action is validated before it reaches the page.
import type {
  AnyRequest,
  QueueVideoResponse,
  DownloadVideoResponse,
  SendFeedbackResponse,
  ReportVideoResponse,
  ShareVideoResponse,
} from '../types';
import { MessageType } from '../types';
import { QUEUE_ACTION_NAME, isQueueCommandFor, isValidVideoId } from '../queue';
import { DOWNLOAD_ACTION_NAME, isDownloadEndpointFor } from '../download';
import { FEEDBACK_ACTION_NAME, isFeedbackCommand } from '../feedback';
import { REPORT_ACTION_NAME, isReportEndpoint } from '../report';
import { SHARE_ACTION_NAME, isShareEndpointFor } from '../share';

// ---------------------------------------------------------------------------
// page actions (queue, download, share, feedback, report) in the main world
// ---------------------------------------------------------------------------

interface PageDispatchResult {
  ok?: boolean;
  reason?: string;
}

/** Defensive only for the extremely rare case where the tab or executeScript hangs. */
const INJECTION_TIMEOUT_MS = 1500;
const ALLOWED_PAGE_ACTIONS = new Set<string>([
  QUEUE_ACTION_NAME,
  DOWNLOAD_ACTION_NAME,
  FEEDBACK_ACTION_NAME,
  REPORT_ACTION_NAME,
  SHARE_ACTION_NAME,
]);

enum ActionHostMode {
  None = 'none',
  DetachedHost = 'detached-host',
  AppHost = 'app-host',
}

/**
 * Injected into the page's main world by runPageAction. Must stay
 * self-contained: it is serialized, so no imports or closure variables.
 *
 * Host modes:
 * - `queue`: append a detached, listener-less div as a host shim.
 *   YouTube's undocumented yt-add-to-playlist-command handler takes
 *   (command, host) and fires yt-lockup-requested on the host; if a real page
 *   element answers, it can return the currently playing video. A detached div
 *   cannot answer, so the handler falls back to the command's own videoCommand.
 *   This is a hack tied to YouTube's current handler signature.
 * - `service`: prepend ytd-app so the service-request handler receives the
 *   host element it expects.
 * Listener exceptions do not escape dispatchEvent, so a temporary window
 * error listener turns them into a diagnostic result.
 */
function dispatchPageAction(
  actionName: string,
  args: unknown[],
  hostMode: ActionHostMode,
): PageDispatchResult {
  const app = document.querySelector('ytd-app');
  if (!app) return { ok: false, reason: 'no-app' };

  const actionArgs =
    hostMode === ActionHostMode.DetachedHost
      ? // Detached dummy host forces the command's own lockup fallback.
        [args[0], document.createElement('div')]
      : hostMode === ActionHostMode.AppHost
        ? [app, args[0]]
        : args;
  const failures: string[] = [];
  const onError = (event: ErrorEvent): void => {
    failures.push(event.message || 'handler-error');
  };

  window.addEventListener('error', onError);
  try {
    const event = new CustomEvent('yt-action', {
      cancelable: true,
      detail: {
        actionName,
        args: actionArgs,
        returnValue: [],
        optionalAction: true,
      },
    });
    if (!app.dispatchEvent(event)) return { ok: false, reason: 'default-prevented' };
    if (failures.length > 0) return { ok: false, reason: failures[0] };
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  } finally {
    window.removeEventListener('error', onError);
  }
}

/** True when the sender tab URL is an https YouTube page. */
function isYouTubeTabUrl(url: string | undefined): boolean {
  if (!url) return true; // Older callers may not expose tab.url.
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'youtube.com' || parsed.hostname.endsWith('.youtube.com'))
    );
  } catch {
    return false;
  }
}

/** Resolves with null if the injection does not settle in time. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        console.warn('Screener: page action injection rejected', error);
        resolve(null);
      },
    );
  });
}

/** Dispatches one allowlisted YouTube action in the page's main world. */
async function runPageAction(
  tabId: number,
  actionName: string,
  args: unknown[],
  hostMode: ActionHostMode = ActionHostMode.None,
): Promise<PageDispatchResult> {
  if (!ALLOWED_PAGE_ACTIONS.has(actionName)) {
    return { ok: false, reason: 'bad-action' };
  }

  const results = await withTimeout(
    chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: dispatchPageAction,
      args: [actionName, args, hostMode],
    }),
    INJECTION_TIMEOUT_MS,
  );
  if (!results) return { ok: false, reason: 'timeout' };

  const result = results[0]?.result as PageDispatchResult | undefined;
  if (result?.ok) return { ok: true };
  return { ok: false, reason: result?.reason ?? 'no-result' };
}

/** Validates the queue command and runs it in the page. */
async function queueVideoInTab(
  tabId: number,
  videoId: string,
  command: unknown,
): Promise<QueueVideoResponse> {
  if (!isValidVideoId(videoId) || !isQueueCommandFor(command, videoId)) {
    console.warn('Screener: rejected malformed add-to-queue request');
    return { type: MessageType.QueueVideoResult, ok: false, reason: 'bad-command' };
  }

  const result = await runPageAction(tabId, QUEUE_ACTION_NAME, [command], ActionHostMode.DetachedHost);
  if (!result.ok) console.warn('Screener: add-to-queue failed', result.reason);
  return {
    type: MessageType.QueueVideoResult,
    ok: result.ok === true,
    ...(result.reason ? { reason: result.reason } : {}),
  };
}

/** Validates the share endpoint and opens YouTube's share panel. */
async function shareVideoInTab(
  tabId: number,
  videoId: string,
  endpoint: unknown,
): Promise<ShareVideoResponse> {
  if (!isValidVideoId(videoId) || !isShareEndpointFor(endpoint, videoId)) {
    console.warn('Screener: rejected malformed share request');
    return { type: MessageType.ShareVideoResult, ok: false, reason: 'bad-endpoint' };
  }

  const result = await runPageAction(tabId, SHARE_ACTION_NAME, [endpoint], ActionHostMode.AppHost);
  if (!result.ok) console.warn('Screener: share action failed', result.reason);
  return {
    type: MessageType.ShareVideoResult,
    ok: result.ok === true,
    ...(result.reason ? { reason: result.reason } : {}),
  };
}

/** Validates the report endpoint and opens YouTube's report dialog. */
async function reportVideoInTab(
  tabId: number,
  videoId: string,
  endpoint: unknown,
): Promise<ReportVideoResponse> {
  if (!isValidVideoId(videoId) || !isReportEndpoint(endpoint)) {
    console.warn('Screener: rejected malformed report request');
    return { type: MessageType.ReportVideoResult, ok: false, reason: 'bad-endpoint' };
  }

  const result = await runPageAction(tabId, REPORT_ACTION_NAME, [endpoint]);
  if (!result.ok) console.warn('Screener: report action failed', result.reason);
  return {
    type: MessageType.ReportVideoResult,
    ok: result.ok === true,
    ...(result.reason ? { reason: result.reason } : {}),
  };
}

/** Validates the feedback command and opens the feedback flow. */
async function sendFeedbackInTab(
  tabId: number,
  videoId: string,
  command: unknown,
): Promise<SendFeedbackResponse> {
  if (!isValidVideoId(videoId) || !isFeedbackCommand(command)) {
    console.warn('Screener: rejected malformed feedback request');
    return { type: MessageType.SendFeedbackResult, ok: false, reason: 'bad-command' };
  }

  const result = await runPageAction(tabId, FEEDBACK_ACTION_NAME, [command]);
  if (!result.ok) console.warn('Screener: feedback action failed', result.reason);
  return {
    type: MessageType.SendFeedbackResult,
    ok: result.ok === true,
    ...(result.reason ? { reason: result.reason } : {}),
  };
}

/** Validates the download endpoint and triggers the download flow. */
async function downloadVideoInTab(
  tabId: number,
  videoId: string,
  endpoint: unknown,
): Promise<DownloadVideoResponse> {
  if (!isValidVideoId(videoId) || !isDownloadEndpointFor(endpoint, videoId)) {
    console.warn('Screener: rejected malformed download request');
    return { type: MessageType.DownloadVideoResult, ok: false, reason: 'bad-endpoint' };
  }

  const result = await runPageAction(tabId, DOWNLOAD_ACTION_NAME, [endpoint]);
  if (!result.ok) console.warn('Screener: download action failed', result.reason);
  return {
    type: MessageType.DownloadVideoResult,
    ok: result.ok === true,
    ...(result.reason ? { reason: result.reason } : {}),
  };
}


type BasePageActionResponse = { ok: boolean; reason?: string };

/** Applies shared sender/tab checks and serializes one async action response. */
function runTabAction<R extends BasePageActionResponse>(
  sender: chrome.runtime.MessageSender,
  run: (tabId: number) => Promise<R>,
  failure: (reason: string) => R,
  sendResponse: (response: R) => void,
): boolean {
  if (!isYouTubeTabUrl(sender.tab?.url)) {
    sendResponse(failure('wrong-tab'));
    return false;
  }
  const tabId = sender.tab?.id;
  if (tabId === undefined) {
    sendResponse(failure('no-tab'));
    return false;
  }
  run(tabId)
    .then(sendResponse)
    .catch((error: unknown) => {
      sendResponse(failure(error instanceof Error ? error.message : String(error)));
    });
  return true;
}

/**
 * Handles the page-action messages. Returns null when the message belongs
 * to the service worker's other routes (screening, status, etc.).
 */
export function handlePageActionMessage(
  message: AnyRequest,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: BasePageActionResponse) => void,
): boolean | null {
  switch (message.type) {
    case MessageType.QueueVideo:
      return runTabAction(
        sender,
        (tabId) => queueVideoInTab(tabId, message.videoId, message.command),
        (reason) => ({ type: MessageType.QueueVideoResult, ok: false, reason }) as QueueVideoResponse,
        sendResponse,
      );
    case MessageType.DownloadVideo:
      return runTabAction(
        sender,
        (tabId) => downloadVideoInTab(tabId, message.videoId, message.endpoint),
        (reason) =>
          ({ type: MessageType.DownloadVideoResult, ok: false, reason }) as DownloadVideoResponse,
        sendResponse,
      );
    case MessageType.SendFeedback:
      return runTabAction(
        sender,
        (tabId) => sendFeedbackInTab(tabId, message.videoId, message.command),
        (reason) =>
          ({ type: MessageType.SendFeedbackResult, ok: false, reason }) as SendFeedbackResponse,
        sendResponse,
      );
    case MessageType.ShareVideo:
      return runTabAction(
        sender,
        (tabId) => shareVideoInTab(tabId, message.videoId, message.endpoint),
        (reason) => ({ type: MessageType.ShareVideoResult, ok: false, reason }) as ShareVideoResponse,
        sendResponse,
      );
    case MessageType.ReportVideo:
      return runTabAction(
        sender,
        (tabId) => reportVideoInTab(tabId, message.videoId, message.endpoint),
        (reason) =>
          ({ type: MessageType.ReportVideoResult, ok: false, reason }) as ReportVideoResponse,
        sendResponse,
      );
    default:
      return null;
  }
}
