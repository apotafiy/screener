import { describe, expect, it } from 'vitest';
import { isDownloadEndpointFor } from './download';

function endpoint(videoId: string): Record<string, unknown> {
  return {
    clickTrackingParams: 'DOWNLOAD_CLICK',
    offlineVideoEndpoint: {
      videoId,
      onAddCommand: { getDownloadActionCommand: { videoId, params: 'CAIQAA%3D%3D' } },
    },
  };
}

describe('isDownloadEndpointFor', () => {
  it('accepts a download endpoint for the video', () => {
    expect(isDownloadEndpointFor(endpoint('abcdefghijk'), 'abcdefghijk')).toBe(true);
  });

  it('rejects an endpoint for another video', () => {
    expect(isDownloadEndpointFor(endpoint('bbbbbbbbbbb'), 'abcdefghijk')).toBe(false);
  });

  it('rejects a nested download command for another video', () => {
    const value = {
      offlineVideoEndpoint: {
        videoId: 'abcdefghijk',
        onAddCommand: { getDownloadActionCommand: { videoId: 'bbbbbbbbbbb' } },
      },
    };
    expect(isDownloadEndpointFor(value, 'abcdefghijk')).toBe(false);
  });

  it('rejects malformed values', () => {
    expect(isDownloadEndpointFor(null, 'abcdefghijk')).toBe(false);
    expect(isDownloadEndpointFor({}, 'abcdefghijk')).toBe(false);
    expect(isDownloadEndpointFor({ offlineVideoEndpoint: null }, 'abcdefghijk')).toBe(false);
    expect(
      isDownloadEndpointFor({ offlineVideoEndpoint: { videoId: 'abcdefghijk' } }, 'bad'),
    ).toBe(false);
  });
});
