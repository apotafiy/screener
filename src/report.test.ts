import { describe, expect, it, vi, afterEach } from 'vitest';
import { fetchReportEndpoint, findReportEndpoint, isReportEndpoint } from './report';

afterEach(() => {
  vi.unstubAllGlobals();
});

function endpoint(): Record<string, unknown> {
  return {
    clickTrackingParams: 'REPORT_CLICK',
    showEngagementPanelEndpoint: {
      identifier: { tag: 'PAabuse_report' },
      globalConfiguration: { params: 'opaque-video-params' },
      engagementPanelPresentationConfigs: {
        engagementPanelPopupPresentationConfig: { popupType: 'PANEL_POPUP_TYPE_DIALOG' },
      },
    },
  };
}

describe('isReportEndpoint', () => {
  it('accepts the abuse-report panel endpoint', () => {
    expect(isReportEndpoint(endpoint())).toBe(true);
  });

  it('rejects other panels and malformed values', () => {
    expect(
      isReportEndpoint({
        showEngagementPanelEndpoint: { identifier: { tag: 'PAother_panel' } },
      }),
    ).toBe(false);
    expect(isReportEndpoint(null)).toBe(false);
    expect(isReportEndpoint({})).toBe(false);
  });
});

describe('findReportEndpoint', () => {
  it('finds the endpoint anywhere in a watch response', () => {
    const data = {
      contents: {
        twoColumnWatchNextResults: {
          results: {
            results: {
              contents: [
                {
                  videoPrimaryInfoRenderer: {
                    videoActions: {
                      menuRenderer: {
                        items: [{ menuServiceItemRenderer: { serviceEndpoint: endpoint() } }],
                      },
                    },
                  },
                },
              ],
            },
          },
        },
      },
    };

    expect(findReportEndpoint(data)).toEqual(endpoint());
    expect(findReportEndpoint({ contents: {} })).toBeNull();
  });
});

describe('fetchReportEndpoint', () => {
  it('posts a next request and returns the report endpoint', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            contents: { item: { serviceEndpoint: endpoint() } },
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchReportEndpoint('abcdefghijk', 'https://www.youtube.com');

    expect(result).toEqual(endpoint());
    const [input, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    const url = input instanceof URL ? input : new URL(String(input));
    expect(url.origin).toBe('https://www.youtube.com');
    expect(url.pathname).toBe('/youtubei/v1/next');

    const body = JSON.parse(String(init.body)) as {
      videoId: string;
      context: { client: { clientName: string } };
    };
    expect(body.videoId).toBe('abcdefghijk');
    expect(body.context.client.clientName).toBe('WEB');
  });

  it('returns null for a rejected or malformed response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('no', { status: 500 })),
    );
    await expect(
      fetchReportEndpoint('abcdefghijk', 'https://www.youtube.com'),
    ).resolves.toBeNull();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ contents: {} }), { status: 200 })),
    );
    await expect(
      fetchReportEndpoint('abcdefghijk', 'https://www.youtube.com'),
    ).resolves.toBeNull();
  });
});
