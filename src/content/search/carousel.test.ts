import { describe, expect, it } from 'vitest';
import {
  carouselEmptyNotice,
  isCarouselArrowDisabled,
  isCarouselAtEnd,
  isCarouselAtStart,
  isCarouselNextHidden,
  isCarouselPrevHidden,
  videoEmptyNotice,
} from './carousel';

describe('search carousel state', () => {
  it('shows the next arrow while pages or horizontal content remain', () => {
    expect(
      isCarouselNextHidden({
        cardCount: 0,
        hasContinuation: true,
        hasOverflow: false,
        hasFailed: false,
        atEnd: false,
      }),
    ).toBe(true);
    expect(
      isCarouselNextHidden({
        cardCount: 5,
        hasContinuation: true,
        hasOverflow: false,
        hasFailed: false,
        atEnd: true,
      }),
    ).toBe(false);
    expect(
      isCarouselNextHidden({
        cardCount: 5,
        hasContinuation: false,
        hasOverflow: false,
        hasFailed: false,
        atEnd: false,
      }),
    ).toBe(true);
    expect(
      isCarouselNextHidden({
        cardCount: 6,
        hasContinuation: false,
        hasOverflow: true,
        hasFailed: false,
        atEnd: false,
      }),
    ).toBe(false);
    expect(
      isCarouselNextHidden({
        cardCount: 6,
        hasContinuation: false,
        hasOverflow: true,
        hasFailed: false,
        atEnd: true,
      }),
    ).toBe(true);
    expect(
      isCarouselNextHidden({
        cardCount: 6,
        hasContinuation: true,
        hasOverflow: false,
        hasFailed: true,
        atEnd: false,
      }),
    ).toBe(true);
  });

  it('shows the previous arrow only away from the left edge', () => {
    expect(
      isCarouselPrevHidden({ cardCount: 6, hasFailed: false, atStart: true }),
    ).toBe(true);
    expect(
      isCarouselPrevHidden({ cardCount: 6, hasFailed: false, atStart: false }),
    ).toBe(false);
    expect(
      isCarouselPrevHidden({ cardCount: 0, hasFailed: false, atStart: false }),
    ).toBe(true);
    expect(
      isCarouselPrevHidden({ cardCount: 6, hasFailed: true, atStart: false }),
    ).toBe(true);
  });

  it('disables the next arrow while loading or screening', () => {
    expect(isCarouselArrowDisabled({ isLoadingPage: true, screeningPending: false })).toBe(true);
    expect(isCarouselArrowDisabled({ isLoadingPage: false, screeningPending: true })).toBe(true);
    expect(isCarouselArrowDisabled({ isLoadingPage: false, screeningPending: false })).toBe(false);
  });

  it('treats rounded edges as the start and end of the carousel', () => {
    expect(isCarouselAtStart(0)).toBe(true);
    expect(isCarouselAtStart(2)).toBe(true);
    expect(isCarouselAtStart(3)).toBe(false);
    expect(isCarouselAtEnd(0, 1160, 1160)).toBe(true);
    expect(isCarouselAtEnd(1160, 1160, 2320)).toBe(true);
    expect(isCarouselAtEnd(1158, 1160, 2320)).toBe(true);
    expect(isCarouselAtEnd(0, 1160, 2320)).toBe(false);
  });

  it('names the empty category and only promises a retry when another page exists', () => {
    expect(carouselEmptyNotice('shorts', true)).toContain('Shorts');
    expect(carouselEmptyNotice('playlists', true)).toContain('playlists');
    expect(carouselEmptyNotice('shorts', true)).toContain('Use the arrow');
    expect(carouselEmptyNotice('playlists', false)).not.toContain('Use the arrow');
    expect(carouselEmptyNotice('shorts', true, true)).toContain('matched your filter');
    expect(videoEmptyNotice(true, true)).toContain('videos matched your filter');
    expect(videoEmptyNotice(true, true)).toContain('Try loading more');
    expect(videoEmptyNotice(false, true)).not.toContain('Try loading more');
  });
});
