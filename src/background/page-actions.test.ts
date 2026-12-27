import { describe, expect, it, vi, afterEach } from 'vitest';
import { MessageType } from '../types';
import type { AnyRequest } from '../types';
import { handlePageActionMessage } from './page-actions';

const VIDEO_ID = 'abcdefghijk';
const SENDER: chrome.runtime.MessageSender = {
  tab: { id: 123, url: 'https://www.youtube.com/results?search_query=x' } as chrome.tabs.Tab,
};
function queueCommand(): Record<string, unknown> {
  return {
    addToPlaylistCommand: {
      listType: 'PLAYLIST_EDIT_LIST_TYPE_QUEUE',
      videoId: VIDEO_ID,
      videoIds: [VIDEO_ID],
      videoCommand: { watchEndpoint: { videoId: VIDEO_ID } },
    },
  };
}

function shareEndpoint(): Record<string, unknown> {
  return {
    shareEntityServiceEndpoint: {
      serializedShareEntity: encodeURIComponent(btoa(`\x0a\x0b${VIDEO_ID}`)),
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubExecuteScript(): ReturnType<typeof vi.fn> {
  const executeScript = vi.fn(async () => [{ result: { ok: true } }]);
  vi.stubGlobal('chrome', { scripting: { executeScript } });
  return executeScript;
}

describe('handlePageActionMessage', () => {
  it('injects a validated queue action and returns ok', async () => {
    const executeScript = stubExecuteScript();
    const sendResponse = vi.fn();
    const message: AnyRequest = {
      type: MessageType.QueueVideo,
      videoId: VIDEO_ID,
      command: queueCommand(),
    };

    expect(handlePageActionMessage(message, SENDER, sendResponse)).toBe(true);
    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({
        type: MessageType.QueueVideoResult,
        ok: true,
      });
    });
    expect(executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 123 }, world: 'MAIN' }),
    );
  });

  it('rejects a non-YouTube sender tab', () => {
    const sendResponse = vi.fn();
    const message: AnyRequest = {
      type: MessageType.QueueVideo,
      videoId: VIDEO_ID,
      command: queueCommand(),
    };

    expect(
      handlePageActionMessage(
        message,
        { tab: { ...(SENDER.tab as chrome.tabs.Tab), url: 'https://example.com/' } },
        sendResponse,
      ),
    ).toBe(false);
    expect(sendResponse).toHaveBeenCalledWith({
      type: MessageType.QueueVideoResult,
      ok: false,
      reason: 'wrong-tab',
    });
  });

  it('rejects a sender without a tab id', () => {
    const sendResponse = vi.fn();
    const message: AnyRequest = {
      type: MessageType.QueueVideo,
      videoId: VIDEO_ID,
      command: queueCommand(),
    };

    expect(handlePageActionMessage(message, { url: SENDER.url }, sendResponse)).toBe(false);
    expect(sendResponse).toHaveBeenCalledWith({
      type: MessageType.QueueVideoResult,
      ok: false,
      reason: 'no-tab',
    });
  });

  it('rejects a malformed command without injecting', async () => {
    const executeScript = stubExecuteScript();
    const sendResponse = vi.fn();
    const message: AnyRequest = {
      type: MessageType.QueueVideo,
      videoId: VIDEO_ID,
      command: { not: 'a queue command' },
    };

    expect(handlePageActionMessage(message, SENDER, sendResponse)).toBe(true);
    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({
        type: MessageType.QueueVideoResult,
        ok: false,
        reason: 'bad-command',
      });
    });
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('dispatches share as a service request with ytd-app host', async () => {
    const executeScript = stubExecuteScript();
    const sendResponse = vi.fn();
    const endpoint = shareEndpoint();
    const message: AnyRequest = {
      type: MessageType.ShareVideo,
      videoId: VIDEO_ID,
      endpoint,
    };

    expect(handlePageActionMessage(message, SENDER, sendResponse)).toBe(true);
    await vi.waitFor(() => {
      expect(sendResponse).toHaveBeenCalledWith({
        type: MessageType.ShareVideoResult,
        ok: true,
      });
    });

    const options = executeScript.mock.calls[0]?.[0] as {
      args: [string, unknown[], string];
    };
    expect(options.args).toEqual(['yt-service-request', [endpoint], 'app-host']);
  });

  it('returns null for non-page-action messages', () => {
    const sendResponse = vi.fn();
    const message: AnyRequest = { type: MessageType.Check, videoId: VIDEO_ID };

    expect(handlePageActionMessage(message, SENDER, sendResponse)).toBeNull();
    expect(sendResponse).not.toHaveBeenCalled();
  });
});
