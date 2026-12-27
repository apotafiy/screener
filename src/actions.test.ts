import { describe, expect, it, vi, afterEach } from 'vitest';
import { SaveToWatchLaterResult, WATCH_LATER_PLAYLIST_ID, saveToWatchLater } from './actions';
import { setVisitorData } from './innertube';

afterEach(() => {
  vi.unstubAllGlobals();
  setVisitorData(undefined);
});

function stubFetch(data: unknown, status = 200): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(data), { status }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('saveToWatchLater', () => {
  it('posts a Watch Later playlist edit for the video', async () => {
    const fetchMock = stubFetch({ status: 'STATUS_SUCCEEDED' });

    const result = await saveToWatchLater('abcdefghijk', 'https://www.youtube.com');

    expect(result).toBe(SaveToWatchLaterResult.Saved);
    const [input, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    const url = input instanceof URL ? input : new URL(String(input));
    expect(url.origin).toBe('https://www.youtube.com');
    expect(url.pathname).toBe('/youtubei/v1/browse/edit_playlist');

    const body = JSON.parse(String(init.body)) as {
      playlistId: string;
      actions: Array<{ action: string; addedVideoId: string }>;
      context: { client: { clientName: string } };
    };
    expect(body.playlistId).toBe(WATCH_LATER_PLAYLIST_ID);
    expect(body.actions).toEqual([
      { action: 'ACTION_ADD_VIDEO', addedVideoId: 'abcdefghijk' },
    ]);
    expect(body.context.client.clientName).toBe('WEB');
  });

  it('reports signed-out when the response asks the user to sign in', async () => {
    stubFetch({
      status: 'STATUS_FAILED',
      actions: [
        {
          openPopupAction: {
            popup: {
              modalWithTitleAndButtonRenderer: {
                button: {
                  buttonRenderer: {
                    navigationEndpoint: {
                      commandMetadata: {
                        webCommandMetadata: {
                          url: 'https://accounts.google.com/ServiceLogin?continue=1',
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      ],
    });

    await expect(saveToWatchLater('abcdefghijk', 'https://www.youtube.com')).resolves.toBe(
      SaveToWatchLaterResult.SignedOut,
    );
  });

  it('sends SAPISIDHASH auth headers when the cookie is present', async () => {
    vi.stubGlobal('document', { cookie: 'SAPISID=secret-value; other=1' });
    setVisitorData('VISITOR');
    const fetchMock = stubFetch({ status: 'STATUS_SUCCEEDED' });

    await saveToWatchLater('abcdefghijk', 'https://www.youtube.com');

    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toMatch(/^SAPISIDHASH \d+_[0-9a-f]{40}$/);
    expect(headers['X-Goog-AuthUser']).toBe('0');
    expect(headers['X-Youtube-Client-Name']).toBe('1');
    expect(headers['X-Youtube-Client-Version']).toBeTruthy();
    expect(headers['X-Goog-Visitor-Id']).toBe('VISITOR');
  });

  it('treats a 200 without a failure signal as saved', async () => {
    stubFetch({});

    await expect(saveToWatchLater('abcdefghijk', 'https://www.youtube.com')).resolves.toBe(
      SaveToWatchLaterResult.Saved,
    );
  });

  it('detects the sign-in popup even without a status field', async () => {
    stubFetch({
      actions: [{ url: 'https://accounts.google.com/ServiceLogin?continue=1' }],
    });

    await expect(saveToWatchLater('abcdefghijk', 'https://www.youtube.com')).resolves.toBe(
      SaveToWatchLaterResult.SignedOut,
    );
  });

  it('reports signed-out for an unauthorized response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('no', { status: 401 })),
    );

    await expect(saveToWatchLater('abcdefghijk', 'https://www.youtube.com')).resolves.toBe(
      SaveToWatchLaterResult.SignedOut,
    );
  });

  it('reports a failure for an unexpected status', async () => {
    stubFetch({ status: 'STATUS_FAILED' }, 200);

    await expect(saveToWatchLater('abcdefghijk', 'https://www.youtube.com')).resolves.toBe(
      SaveToWatchLaterResult.Failed,
    );
  });

  it('reports a failure for a non-ok response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('boom', { status: 500 })),
    );

    await expect(saveToWatchLater('abcdefghijk', 'https://www.youtube.com')).resolves.toBe(
      SaveToWatchLaterResult.Failed,
    );
  });

  it('reports a failure when the request throws', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );

    await expect(saveToWatchLater('abcdefghijk', 'https://www.youtube.com')).resolves.toBe(
      SaveToWatchLaterResult.Failed,
    );
  });
});

