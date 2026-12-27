import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  parseVideoId,
  parsePlayerResponse,
  fetchMetadataFromPlayer,
  fetchMetadataFromWatchPage,
  prepareDescription,
  DESCRIPTION_MAX_CHARS,
} from './youtube';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function json(obj: unknown): Response {
  return new Response(JSON.stringify(obj), { status: 200 });
}

const baseVideoDetails = {
  videoId: 'abc',
  title: 'My Game Video',
  author: 'SomeChannel',
  keywords: ['Minecraft', 'Gameplay', 123, '  '],
  shortDescription: 'Playing Minecraft today };var not the end',
};

function playerResponse(details: Record<string, unknown> = {}, category = 'Gaming') {
  return {
    videoDetails: { ...baseVideoDetails, ...details },
    microformat: { playerMicroformatRenderer: { category } },
  };
}

function playerHtml(details: Record<string, unknown> = {}, category = 'Gaming'): string {
  return `<html><script>var ytInitialPlayerResponse = ${JSON.stringify(playerResponse(details, category))};var meta = 1;</script></html>`;
}

function playerJson(details: Record<string, unknown> = {}): Response {
  return json(playerResponse(details));
}

describe('parsePlayerResponse', () => {
  it('extracts title, channel, tags, category, and description', () => {
    const data = parsePlayerResponse(playerHtml());
    expect(data).not.toBeNull();
    expect(data!.videoId).toBe('abc');
    expect(data!.title).toBe('My Game Video');
    expect(data!.channel).toBe('SomeChannel');
    expect(data!.tags).toEqual(['Minecraft', 'Gameplay']);
    expect(data!.category).toBe('Gaming');
    expect(data!.description).toBe('Playing Minecraft today };var not the end');
  });

  it('returns null when the marker is missing or the JSON is malformed', () => {
    expect(parsePlayerResponse('<html>nothing here</html>')).toBeNull();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(parsePlayerResponse('<script>var ytInitialPlayerResponse = {oops};</script>')).toBeNull();
  });

  it('omits empty tags and missing category', () => {
    const html = playerHtml(
      { title: 'T', author: 'C', keywords: [1, null], shortDescription: '' },
      '',
    );
    const data = parsePlayerResponse(html);
    expect(data!.tags).toBeUndefined();
    expect(data!.category).toBeUndefined();
  });

  it('warns when a field has an unexpected type', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const html = playerHtml({
      title: 123,
      author: 'C',
      keywords: 'not-an-array',
      shortDescription: 'd',
    });
    const data = parsePlayerResponse(html);
    expect(data!.title).toBeUndefined();
    expect(data!.tags).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('fetchMetadataFromPlayer', () => {
  const origin = 'https://www.youtube.com';

  it('uses the page origin and sends a POST for the video', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes('/youtubei/v1/player')) {
        return playerJson({ shortDescription: 'https://example.com/a\nPlaying Minecraft' });
      }
      throw new Error('unexpected ' + url);
    });
    vi.stubGlobal('fetch', fetchMock);

    const meta = await fetchMetadataFromPlayer('abc', 'https://m.youtube.com');
    expect(meta).not.toBeNull();
    expect(meta!.title).toBe('My Game Video');
    expect(meta!.channel).toBe('SomeChannel');
    expect(meta!.tags).toEqual(['Minecraft', 'Gameplay']);
    expect(meta!.category).toBe('Gaming');
    expect(meta!.description).toBe('Playing Minecraft');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://m.youtube.com/youtubei/v1/player');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toMatchObject({ videoId: 'abc' });
  });

  it('ignores a player response for a different video', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => playerJson({ videoId: 'other' })));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await fetchMetadataFromPlayer('abc', origin)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('returns null when the player response has no videoDetails or the endpoint fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => json({ playabilityStatus: { status: 'ERROR' } })));
    expect(await fetchMetadataFromPlayer('abc', origin)).toBeNull();

    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    expect(await fetchMetadataFromPlayer('abc', origin)).toBeNull();
  });

  it('keeps a partial player result instead of discarding it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({
      videoDetails: { title: 'Only Title', keywords: ['Minecraft'] },
    })));
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const meta = await fetchMetadataFromPlayer('abc', origin);
    expect(meta).toEqual({
      title: 'Only Title',
      channel: '',
      tags: ['Minecraft'],
    });
    expect(debug).toHaveBeenCalledTimes(1);
  });
});

describe('fetchMetadataFromWatchPage', () => {
  it('uses the watch page with cookies for full metadata', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes('/watch')) return new Response(playerHtml(), { status: 200 });
      throw new Error('unexpected ' + url);
    });
    vi.stubGlobal('fetch', fetchMock);

    const meta = await fetchMetadataFromWatchPage('abc');
    expect(meta).not.toBeNull();
    expect(meta!.title).toBe('My Game Video');
    expect(meta!.channel).toBe('SomeChannel');
    expect(meta!.tags).toEqual(['Minecraft', 'Gameplay']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe('https://www.youtube.com/watch?v=abc');
    expect(fetchMock.mock.calls[0]![1]?.credentials).toBe('include');
  });

  it('accepts a watch page without a videoId', async () => {
    const html = playerHtml({ videoId: undefined, title: 'T', author: 'C' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(html, { status: 200 })));
    vi.spyOn(console, 'debug').mockImplementation(() => {});

    const meta = await fetchMetadataFromWatchPage('abc');
    expect(meta?.title).toBe('T');
    expect(meta?.channel).toBe('C');
  });

  it('returns null and warns when the watch page has no player response or fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>consent</html>', { status: 200 })));
    expect(await fetchMetadataFromWatchPage('abc')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);

    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    expect(await fetchMetadataFromWatchPage('abc')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('ignores a watch page for a different video', async () => {
    const html = playerHtml({ videoId: 'other' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(html, { status: 200 })));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await fetchMetadataFromWatchPage('abc')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('prepareDescription', () => {
  it('caps the description', () => {
    expect(prepareDescription('x'.repeat(DESCRIPTION_MAX_CHARS + 500))).toHaveLength(DESCRIPTION_MAX_CHARS);
  });

  it('strips urls and blank lines from the description', () => {
    const description =
      '  Summary https://example.com/x  \n\n\nLinks www.example.com/y\nSecond line\n(Bit.ly/abc)\n(youtu.be/abc)\n---  ';
    expect(prepareDescription(description)).toBe('Summary\nLinks\nSecond line');
  });

  it('keeps text glued to a url', () => {
    expect(prepareDescription('https://example.com/fooをご覧ください')).toBe('をご覧ください');
  });

  it('cleans before applying the description cap', () => {
    const links = 'https://example.com/x '.repeat(100);
    expect(prepareDescription(`${links}MEANINGFUL`)).toBe('MEANINGFUL');
  });
});

describe('parseVideoId', () => {
  const cases: Array<[input: string, expected: string | null]> = [
    ['', null],
    ['not a url', null],
    ['http://google.com', null],
    ['abc', null],
    ['dQw4w9WgXcQx', null],
    ['dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['12345678901', '12345678901'],
    ['abcdefghij_', 'abcdefghij_'],
    ['ABCdefGHI-J', 'ABCdefGHI-J'],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtube.com/watch?v=abc&t=10', 'abc'],
    ['https://www.youtube.com/shorts/abc123def01', 'abc123def01'],
    ['https://www.youtube.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/live/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?t=10', 'dQw4w9WgXcQ'],
    ['https://music.youtube.com/watch?v=abc123', 'abc123'],
  ];

  it.each(cases)('parseVideoId(%j) -> %j', (input, expected) => {
    expect(parseVideoId(input)).toBe(expected);
  });
});
