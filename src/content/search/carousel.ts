// Pure carousel state rules shared by the search UI and its unit tests.

/** Whether a carousel's next arrow should be hidden. */
export function isCarouselNextHidden(params: {
  cardCount: number;
  hasContinuation: boolean;
  hasOverflow: boolean;
  hasFailed: boolean;
  atEnd: boolean;
}): boolean {
  if (params.cardCount === 0 || params.hasFailed) return true;
  if (params.hasContinuation) return false;
  return !params.hasOverflow || params.atEnd;
}

/** Whether a carousel's previous arrow should be hidden. */
export function isCarouselPrevHidden(params: {
  cardCount: number;
  hasFailed: boolean;
  atStart: boolean;
}): boolean {
  return params.cardCount === 0 || params.hasFailed || params.atStart;
}

/** Whether a carousel's next arrow should be disabled while work is in flight. */
export function isCarouselArrowDisabled(params: {
  isLoadingPage: boolean;
  screeningPending: boolean;
}): boolean {
  return params.isLoadingPage || params.screeningPending;
}

/** Whether the carousel viewport is already scrolled to its right edge. */
export function isCarouselAtEnd(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number,
): boolean {
  return scrollLeft + clientWidth >= scrollWidth - 2;
}

/** Whether the carousel viewport is already scrolled to its left edge. */
export function isCarouselAtStart(scrollLeft: number): boolean {
  return scrollLeft <= 2;
}

/** Notice shown when a loaded page adds no new items for a Carousel section. */
export function carouselEmptyNotice(
  kind: 'shorts' | 'playlists',
  hasNextPage = true,
  screenedOut = false,
): string {
  const label = kind === 'shorts' ? 'Shorts' : 'playlists';
  const base = screenedOut
    ? `No more ${label} matched your filter.`
    : `No more ${label} found.`;
  return hasNextPage ? `${base} Use the arrow to try again.` : base;
}

/** Notice shown when a Load more page adds no new videos. */
export function videoEmptyNotice(hasNextPage = true, screenedOut = false): string {
  const base = screenedOut
    ? 'No more videos matched your filter.'
    : 'No more videos found.';
  return hasNextPage ? `${base} Try loading more.` : base;
}
