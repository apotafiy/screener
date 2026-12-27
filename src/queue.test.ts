import { describe, expect, it } from 'vitest';
import { QUEUE_LIST_TYPE, isQueueCommandFor, isValidVideoId } from './queue';

function command(
  addOverrides: Record<string, unknown> = {},
  videoId = 'abcdefghijk',
): Record<string, unknown> {
  return {
    clickTrackingParams: 'QUEUE_CLICK',
    addToPlaylistCommand: {
      openMiniplayer: true,
      videoId,
      videoIds: [videoId],
      listType: QUEUE_LIST_TYPE,
      videoCommand: { watchEndpoint: { videoId } },
      ...addOverrides,
    },
  };
}

describe('isValidVideoId', () => {
  it('accepts 11-character YouTube ids', () => {
    expect(isValidVideoId('abcdefghijk')).toBe(true);
    expect(isValidVideoId('_-abcdefgh1')).toBe(true);
  });

  it('rejects other values', () => {
    expect(isValidVideoId('')).toBe(false);
    expect(isValidVideoId('short')).toBe(false);
    expect(isValidVideoId(123)).toBe(false);
    expect(isValidVideoId(undefined)).toBe(false);
  });
});

describe('isQueueCommandFor', () => {
  it('accepts a well-formed queue command for the video', () => {
    expect(isQueueCommandFor(command(), 'abcdefghijk')).toBe(true);
  });

  it('accepts an id match through videoIds only', () => {
    expect(
      isQueueCommandFor(command({ videoId: undefined }, 'abcdefghijk'), 'abcdefghijk'),
    ).toBe(true);
  });

  it('rejects a non-queue list type', () => {
    expect(
      isQueueCommandFor(
        command({ listType: 'PLAYLIST_EDIT_LIST_TYPE_WATCH_LATER' }),
        'abcdefghijk',
      ),
    ).toBe(false);
  });

  it('rejects when videoId and videoIds disagree', () => {
    expect(
      isQueueCommandFor(
        command({ videoId: 'bbbbbbbbbbb', videoIds: ['abcdefghijk'] }),
        'abcdefghijk',
      ),
    ).toBe(false);
  });

  it('rejects a command for a different video', () => {
    expect(isQueueCommandFor(command({}, 'bbbbbbbbbbb'), 'abcdefghijk')).toBe(false);
  });

  it('rejects when the playback endpoint names a different video', () => {
    expect(
      isQueueCommandFor(
        command({ videoCommand: { watchEndpoint: { videoId: 'bbbbbbbbbbb' } } }),
        'abcdefghijk',
      ),
    ).toBe(false);
  });

  it('rejects a command without playback data', () => {
    expect(isQueueCommandFor(command({ videoCommand: undefined }), 'abcdefghijk')).toBe(false);
  });

  it('rejects malformed input', () => {
    expect(isQueueCommandFor(null, 'abcdefghijk')).toBe(false);
    expect(isQueueCommandFor('add', 'abcdefghijk')).toBe(false);
    expect(isQueueCommandFor({ addToPlaylistCommand: {} }, 'abcdefghijk')).toBe(false);
    expect(isQueueCommandFor(command(), 'not-an-id')).toBe(false);
  });
});
