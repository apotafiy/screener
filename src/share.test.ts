import { describe, expect, it } from 'vitest';
import { isShareEndpointFor } from './share';

function endpoint(videoId: string): Record<string, unknown> {
  const serialized = encodeURIComponent(btoa(`\x0a\x0b${videoId}`));
  return {
    clickTrackingParams: 'SHARE_CLICK',
    commandMetadata: {
      webCommandMetadata: { sendPost: true, apiUrl: '/youtubei/v1/share/get_share_panel' },
    },
    shareEntityServiceEndpoint: {
      serializedShareEntity: serialized,
      commands: [{ openPopupAction: {} }],
    },
  };
}

describe('isShareEndpointFor', () => {
  it('accepts a share endpoint whose entity names the video', () => {
    expect(isShareEndpointFor(endpoint('abcdefghijk'), 'abcdefghijk')).toBe(true);
  });

  it('rejects a share endpoint for another video', () => {
    expect(isShareEndpointFor(endpoint('bbbbbbbbbbb'), 'abcdefghijk')).toBe(false);
  });

  it('rejects malformed values', () => {
    expect(isShareEndpointFor(null, 'abcdefghijk')).toBe(false);
    expect(isShareEndpointFor({}, 'abcdefghijk')).toBe(false);
    expect(
      isShareEndpointFor({ shareEntityServiceEndpoint: {} }, 'abcdefghijk'),
    ).toBe(false);
    expect(
      isShareEndpointFor(
        { shareEntityServiceEndpoint: { serializedShareEntity: 'not-valid-base64%%%' } },
        'abcdefghijk',
      ),
    ).toBe(false);
    expect(isShareEndpointFor(endpoint('abcdefghijk'), 'bad')).toBe(false);
  });
});
