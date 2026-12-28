// DOM view for the custom search results: sections, cards, and the action menu.
// This module knows nothing about fetching or screening; async actions are
// supplied by the controller through SearchViewActions, which keeps the menu
// extensible without growing the controller.
import type {
  SearchChannel,
  SearchPlaylist,
  SearchShort,
  SearchVideo,
} from '../../search';
import { el } from './dom';

/** A video or Short: the two media kinds that have a card and menu. */
export type ScreenableItem = SearchVideo | SearchShort;

/** Carousels that load results from the shared search continuation token. */
export type CarouselKind = 'shorts' | 'playlists';

/** A titled results category: the outer wrapper and the card list inside it. */
interface ResultCategoryElements {
  /** Outer wrapper containing the category heading and its card list. */
  categoryElement: HTMLElement;
  /** Card list nested inside categoryElement. */
  cardListElement: HTMLElement;
}

/** A carousel category adds a horizontally scrollable viewport, arrows, and an outside notice. */
export interface CarouselCategoryElements extends ResultCategoryElements {
  viewportElement: HTMLElement;
  prevButton: HTMLButtonElement;
  nextButton: HTMLButtonElement;
  noticeElement: HTMLElement;
}

/** Element references for the mounted results view inside the shadow root. */
export interface SearchViewElements {
  channelsCategory: ResultCategoryElements;
  shortsCategory: CarouselCategoryElements;
  videosCategory: ResultCategoryElements;
  playlistsCategory: CarouselCategoryElements;
  statusMessage: HTMLElement;
  statusText: HTMLElement;
  emptyMessage: HTMLElement;
  videosNotice: HTMLElement;
  errorPanel: HTMLElement;
  noticeToast: HTMLElement;
  loadMoreButton: HTMLButtonElement;
  loadMoreErrorNote: HTMLElement;
  autoLoadSentinel: HTMLElement;
}

/** Controller callbacks used by the menu, carousels, and the footer. */
export interface SearchViewActions {
  loadMoreResults(): void;
  carouselNext(kind: CarouselKind): void;
  carouselPrev(kind: CarouselKind): void;
  addToQueue(item: ScreenableItem): Promise<void>;
  downloadVideo(video: SearchVideo): Promise<void>;
  saveToWatchLater(video: SearchVideo): Promise<void>;
  openSharePanel(video: SearchVideo): Promise<void>;
  openReportPanel(item: ScreenableItem): Promise<void>;
  sendFeedback(item: SearchShort): Promise<void>;
  showNotice(text: string): void;
}

/** Currently open three-dot menu plus its dismiss listeners. */
interface OpenMenuState {
  menuElement: HTMLElement;
  triggerButton: HTMLButtonElement;
  onOutsideClick: (event: Event) => void;
  onViewportChange: () => void;
}

let openMenuState: OpenMenuState | null = null;

const MORE_VERT_PATH =
  'M12 4a2 2 0 100 4 2 2 0 000-4Zm0 6a2 2 0 100 4 2 2 0 000-4Zm0 6a2 2 0 100 4 2 2 0 000-4Z';
const QUEUE_ICON_PATH =
  'M2 2.864v6.277a.5.5 0 00.748.434L9 6.002 2.748 2.43A.5.5 0 002 2.864ZM21 5h-9a1 1 0 100 2h9a1 1 0 100-2Zm0 6H9a1 1 0 000 2h12a1 1 0 000-2Zm0 6H9a1 1 0 000 2h12a1 1 0 000-2Z';
const CLOCK_ICON_PATH =
  'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z';
const DOWNLOAD_ICON_PATH = 'M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z';
const SHARE_ICON_PATH = 'M14 9V5l7 7-7 7v-4.1c-5 0-8.5 1.6-11 5.1 1-5 4-10 11-11z';
const REPORT_ICON_PATH = 'M14.4 6 14 4H5v17h2v-7h5.6l.4 2h7V6z';
const FEEDBACK_ICON_PATH =
  'M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H5.17L4 17.17V4h16v12z';
const VERIFIED_PATH =
  'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z';
const SHORTS_PATH =
  'M10 14.65v-5.3L15 12l-5 2.65zm7.77-4.33c-.77-.32-1.2-.5-1.2-.5L18 9.06c1.84-.96 2.53-3.23 1.56-5.06s-3.24-2.53-5.07-1.56L6 6.94c-1.29.68-2.07 2.04-2 3.49.07 1.42.93 2.67 2.22 3.25.03.01 1.2.5 1.2.5L6 14.93c-1.83.97-2.53 3.24-1.56 5.07.97 1.83 3.24 2.53 5.07 1.56l8.5-4.5c1.29-.68 2.06-2.04 1.99-3.49-.07-1.42-.94-2.68-2.23-3.25z';
const PLAYLIST_ICON_PATH = 'M4 6h12v2H4V6zm0 4h12v2H4v-2zm0 4h8v2H4v-2zm12-6v8l6-4-6-4z';

/** Creates a decorative Material-style SVG icon. */
function iconSvg(path: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const shape = document.createElementNS(ns, 'path');
  shape.setAttribute('d', path);
  shape.setAttribute('fill', 'currentColor');
  svg.append(shape);
  return svg;
}

/** Creates a symmetric, optically centered carousel chevron. */
function chevronSvg(direction: 'left' | 'right'): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const shape = document.createElementNS(ns, 'path');
  shape.setAttribute(
    'd',
    direction === 'right' ? 'M10.5 6l6 6-6 6' : 'M13.5 6l-6 6 6 6',
  );
  shape.setAttribute('fill', 'none');
  shape.setAttribute('stroke', 'currentColor');
  shape.setAttribute('stroke-width', '2.25');
  shape.setAttribute('stroke-linecap', 'round');
  shape.setAttribute('stroke-linejoin', 'round');
  svg.append(shape);
  return svg;
}

/** Returns the verified check badge next to a channel name. */
function verifiedBadge(): HTMLElement {
  const badge = el('span', {
    class: 'sr-verified',
    role: 'img',
    'aria-label': 'Verified',
    title: 'Verified',
  });
  badge.append(iconSvg(VERIFIED_PATH));
  return badge;
}

/** Creates one titled result category with an initially hidden card list. */
function createCategoryElements(
  title: string,
  listClass: string,
  showHeading = true,
): ResultCategoryElements {
  const category = el('section', { class: 'sr-result-category' });
  const cardList = el('div', { class: `sr-card-list ${listClass}` });
  if (showHeading) {
    const heading = el('h2', { class: 'sr-category-heading' });
    heading.textContent = title;
    category.append(heading, cardList);
  } else {
    const heading = el('h2', { class: 'sr-category-heading sr-visually-hidden' });
    heading.textContent = title;
    category.append(heading, cardList);
  }
  category.hidden = true;
  return { categoryElement: category, cardListElement: cardList };
}

/** Creates a titled horizontal carousel with its next arrow and empty-page notice. */
function createCarouselCategory(
  title: string,
  kind: CarouselKind,
  actions: SearchViewActions,
  showHeading = true,
): CarouselCategoryElements {
  const category = el('section', { class: 'sr-result-category sr-carousel-category' });
  let heading: HTMLElement | null = null;
  if (showHeading) {
    heading = el('h2', { class: 'sr-category-heading' });
    if (kind === 'shorts') {
      const icon = el('span', { class: 'sr-shorts-icon' });
      icon.append(iconSvg(SHORTS_PATH));
      heading.append(icon);
    }
    heading.append(el('span', {}, title));
  } else {
    heading = el('h2', { class: 'sr-category-heading sr-visually-hidden' });
    heading.textContent = title;
  }

  const viewport = el('div', { class: 'sr-carousel-viewport' });
  const track = el('div', { class: 'sr-card-list sr-carousel-track' });
  viewport.append(track);

  const prevButton = el('button', {
    class: 'sr-carousel-prev',
    type: 'button',
    'aria-label': `Previous ${title.toLowerCase()} results`,
  });
  prevButton.append(chevronSvg('left'));
  prevButton.hidden = true;
  prevButton.addEventListener('click', () => actions.carouselPrev(kind));

  const nextButton = el('button', {
    class: 'sr-carousel-next',
    type: 'button',
    'aria-label': `Next ${title.toLowerCase()} results`,
  });
  nextButton.append(chevronSvg('right'));
  nextButton.hidden = true;
  nextButton.addEventListener('click', () => actions.carouselNext(kind));

  const notice = el('div', { class: 'sr-carousel-notice', role: 'status' });
  notice.hidden = true;

  const carousel = el('div', { class: `sr-carousel sr-carousel--${kind}` });
  carousel.append(viewport, prevButton, nextButton);

  if (heading) category.append(heading);
  category.append(carousel, notice);
  category.hidden = true;
  return {
    categoryElement: category,
    cardListElement: track,
    viewportElement: viewport,
    prevButton,
    nextButton,
    noticeElement: notice,
  };
}

/** Builds the persistent view skeleton inside the shadow root. */
export function buildView(root: HTMLElement, actions: SearchViewActions): SearchViewElements {
  const channels = createCategoryElements('Channels', 'sr-channels-list', false);
  const shorts = createCarouselCategory('Shorts', 'shorts', actions);
  const playlists = createCarouselCategory('Playlists', 'playlists', actions, false);
  const videos = createCategoryElements('Videos', 'sr-videos-list', false);

  const status = el('div', { class: 'sr-status-message', role: 'status' });
  const spinner = el('span', { class: 'sr-spinner', 'aria-hidden': 'true' });
  const statusText = el('span', { class: 'sr-visually-hidden' });
  status.append(spinner, statusText);
  const empty = el('div', { class: 'sr-inline-note', role: 'status' });
  const error = el('div', { class: 'sr-error-panel', role: 'alert' });
  const notice = el('div', { class: 'sr-notice-toast', role: 'status' });
  const loadMore = el('button', {
    class: 'sr-load-more-button sr-load-more-main',
    type: 'button',
  });
  loadMore.textContent = 'Load more';
  const loadMoreNote = el('div', { class: 'sr-inline-note', role: 'status' });
  const sentinel = el('div', { class: 'sr-auto-load-sentinel', 'aria-hidden': 'true' });
  const videosNotice = el('div', { class: 'sr-video-empty-notice', role: 'status' });
  videosNotice.hidden = true;
  videos.categoryElement.append(videosNotice);

  empty.hidden = true;
  error.hidden = true;
  notice.hidden = true;
  loadMore.hidden = true;
  loadMoreNote.hidden = true;
  status.hidden = true;

  loadMore.addEventListener('click', () => actions.loadMoreResults());

  root.append(
    channels.categoryElement,
    shorts.categoryElement,
    playlists.categoryElement,
    videos.categoryElement,
    status,
    empty,
    error,
    notice,
    loadMore,
    loadMoreNote,
    sentinel,
  );

  return {
    channelsCategory: channels,
    shortsCategory: shorts,
    videosCategory: videos,
    playlistsCategory: playlists,
    statusMessage: status,
    statusText,
    emptyMessage: empty,
    videosNotice,
    errorPanel: error,
    noticeToast: notice,
    loadMoreButton: loadMore,
    loadMoreErrorNote: loadMoreNote,
    autoLoadSentinel: sentinel,
  };
}

/** Closes the open menu, optionally returning focus to its trigger. */
export function closeMenu(restoreFocus = false): void {
  if (!openMenuState) return;
  const { menuElement, triggerButton, onOutsideClick, onViewportChange } = openMenuState;
  menuElement.hidden = true;
  triggerButton.setAttribute('aria-expanded', 'false');
  document.removeEventListener('click', onOutsideClick, true);
  window.removeEventListener('scroll', onViewportChange, true);
  window.removeEventListener('resize', onViewportChange);
  openMenuState = null;
  if (restoreFocus && triggerButton.isConnected) triggerButton.focus();
}

/** Opens a fixed-position menu below the trigger, flipping up near the viewport edge. */
function showMenu(menu: HTMLElement, button: HTMLButtonElement): void {
  closeMenu();
  menu.hidden = false;
  button.setAttribute('aria-expanded', 'true');

  const triggerRect = button.getBoundingClientRect();
  menu.style.visibility = 'hidden';
  const menuRect = menu.getBoundingClientRect();
  const margin = 8;
  const menuWidth = menuRect.width || 240;
  const menuHeight = menuRect.height || 180;
  const left = Math.max(
    margin,
    Math.min(triggerRect.right - menuWidth, window.innerWidth - menuWidth - margin),
  );
  let top = triggerRect.bottom + 4;
  if (top + menuHeight > window.innerHeight - margin) {
    top = Math.max(margin, triggerRect.top - menuHeight - 4);
  }
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.style.visibility = '';

  const onViewportChange = (): void => closeMenu(false);
  const onOutsideClick = (event: Event): void => {
    const path = event.composedPath();
    if (path.includes(menu) || path.includes(button)) return;
    closeMenu();
  };
  document.addEventListener('click', onOutsideClick, true);
  window.addEventListener('scroll', onViewportChange, { capture: true, passive: true });
  window.addEventListener('resize', onViewportChange);
  openMenuState = { menuElement: menu, triggerButton: button, onOutsideClick, onViewportChange };

  menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
}

/** Creates a role='menuitem' button with a leading YouTube-style icon. */
function menuButton(label: string, iconPath: string): HTMLButtonElement {
  const button = el('button', { class: 'sr-menu-item', type: 'button', role: 'menuitem' });
  const icon = el('span', { class: 'sr-menu-icon' });
  icon.append(iconSvg(iconPath));
  const text = el('span', { class: 'sr-menu-label' }, label);
  button.append(icon, text);
  return button;
}

/** Closes the menu and disables the button while an async action runs. */
function bindAsyncAction(
  button: HTMLButtonElement,
  action: () => Promise<void>,
): HTMLButtonElement {
  button.addEventListener('click', () => {
    closeMenu(true);
    button.disabled = true;
    void action()
      .catch((error: unknown) => console.warn('Screener: menu action failed', error))
      .finally(() => {
        button.disabled = false;
      });
  });
  return button;
}

/** Builds the three-dots menu shared by video and Short cards. */
function mediaMenu(item: ScreenableItem, actions: SearchViewActions): HTMLElement {
  const wrap = el('div', { class: 'sr-card-menu-area' });
  const button = el('button', {
    class: 'sr-menu-button',
    type: 'button',
    'aria-label': `More actions for ${item.title}`,
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
  });
  button.append(iconSvg(MORE_VERT_PATH));

  const menu = el('div', { class: 'sr-menu', role: 'menu' });
  menu.hidden = true;

  const items: HTMLElement[] = [];

  if (item.queueCommand) {
    items.push(
      bindAsyncAction(menuButton('Add to queue', QUEUE_ICON_PATH), () => actions.addToQueue(item)),
    );
  } else {
    // Keep the item focusable so the reason is reachable with a keyboard.
    const unavailable = menuButton('Add to queue (not available)', QUEUE_ICON_PATH);
    unavailable.setAttribute('aria-disabled', 'true');
    unavailable.addEventListener('click', () => {
      closeMenu(true);
      actions.showNotice('Queueing is not available for this item.');
    });
    items.push(unavailable);
  }

  if (item.kind === 'video') {
    items.push(
      bindAsyncAction(menuButton('Save to Watch Later', CLOCK_ICON_PATH), () =>
        actions.saveToWatchLater(item),
      ),
    );

    if (item.downloadEndpoint) {
      items.push(
        bindAsyncAction(menuButton('Download', DOWNLOAD_ICON_PATH), () =>
          actions.downloadVideo(item),
        ),
      );
    }

    if (item.shareEndpoint) {
      items.push(
        bindAsyncAction(menuButton('Share', SHARE_ICON_PATH), () => actions.openSharePanel(item)),
      );
    }
  }

  items.push(
    bindAsyncAction(menuButton('Report', REPORT_ICON_PATH), () => actions.openReportPanel(item)),
  );

  if (item.kind === 'short' && item.feedbackCommand) {
    items.push(
      bindAsyncAction(menuButton('Send feedback', FEEDBACK_ICON_PATH), () =>
        actions.sendFeedback(item),
      ),
    );
  }

  menu.append(...items);

  menu.addEventListener('focusout', (event) => {
    const next = event.relatedTarget;
    // Clicking the trigger must not close then immediately reopen the menu.
    if (next instanceof Node && button.contains(next)) return;
    if (next instanceof Node && menu.contains(next)) return;
    closeMenu(false);
  });

  menu.addEventListener('keydown', (event) => {
    if (
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return;
    }

    const menuItems = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    if (menuItems.length === 0) return;

    const rootNode = menu.getRootNode();
    const active = rootNode instanceof ShadowRoot ? rootNode.activeElement : document.activeElement;
    const index = menuItems.findIndex((menuItem) => menuItem === active);

    let next = 0;
    if (event.key === 'End') next = menuItems.length - 1;
    else if (event.key === 'ArrowUp') next = index <= 0 ? menuItems.length - 1 : index - 1;
    else if (event.key === 'ArrowDown') {
      next = index === -1 || index === menuItems.length - 1 ? 0 : index + 1;
    }

    event.preventDefault();
    menuItems[next]?.focus();
  });

  button.addEventListener('click', () => {
    if (menu.hidden) showMenu(menu, button);
    else closeMenu(true);
  });

  wrap.append(button, menu);
  return wrap;
}

/** Creates a thumbnail wrapper with an optional image. */
function thumbFor(url: string | undefined, extraClass = ''): HTMLElement {
  const thumb = el('div', { class: `sr-thumb${extraClass}` });
  if (url) thumb.append(el('img', { src: url, alt: '', loading: 'lazy' }));
  return thumb;
}

/** Builds a video or Short card with its action menu. */
export function mediaCard(item: ScreenableItem, actions: SearchViewActions): HTMLElement {
  if (item.kind === 'short') return shortCard(item, actions);
  return videoCard(item, actions);
}

/** Builds a desktop YouTube-style video result row. */
function videoCard(video: SearchVideo, actions: SearchViewActions): HTMLElement {
  const card = el('article', { class: 'sr-card sr-video-card' });
  const link = el('a', {
    class: 'sr-card-link sr-video-link',
    href: `/watch?v=${video.videoId}`,
  });

  const thumb = thumbFor(video.thumbnailUrl, ' sr-thumb--video');
  if (video.duration) {
    const duration = el('div', { class: 'sr-thumb-badge sr-duration-badge' });
    duration.textContent = video.duration;
    thumb.append(duration);
  }

  const meta = el('div', { class: 'sr-video-meta' });
  const title = el('h3', { class: 'sr-title sr-video-title' });
  title.textContent = video.title;
  meta.append(title);

  const stats = [video.viewCount, video.publishedTime].filter(Boolean).join(' \u00b7 ');
  if (stats) {
    const statsRow = el('div', { class: 'sr-sub sr-video-stats' });
    statsRow.textContent = stats;
    meta.append(statsRow);
  }

  if (video.channel) {
    const channelRow = el('div', { class: 'sr-channel-row' });
    if (video.channelThumbnailUrl) {
      channelRow.append(
        el('img', {
          class: 'sr-channel-avatar',
          src: video.channelThumbnailUrl,
          alt: '',
          loading: 'lazy',
        }),
      );
    }
    const channel = el('span', { class: 'sr-sub sr-video-channel-name' });
    channel.textContent = video.channel;
    channelRow.append(channel);
    if (video.channelVerified) channelRow.append(verifiedBadge());
    meta.append(channelRow);
  }

  if (video.description) {
    const description = el('div', { class: 'sr-sub sr-video-description' });
    description.textContent = video.description;
    meta.append(description);
  }

  link.append(thumb, meta);
  card.append(link, mediaMenu(video, actions));
  return card;
}

/** Builds a native-style Shorts shelf card with metadata below the thumbnail. */
function shortCard(item: SearchShort, actions: SearchViewActions): HTMLElement {
  const card = el('article', { class: 'sr-card sr-short-card' });
  const href = `/shorts/${item.videoId}`;

  const thumbLink = el('a', {
    class: 'sr-short-thumb-link',
    href,
    'aria-hidden': 'true',
    tabindex: '-1',
  });
  thumbLink.append(thumbFor(item.thumbnailUrl, ' sr-thumb--short'));

  const meta = el('div', { class: 'sr-short-meta' });
  const titleRow = el('div', { class: 'sr-short-title-row' });
  const titleLink = el('a', { class: 'sr-title sr-short-title', href });
  titleLink.textContent = item.title;
  titleRow.append(titleLink, mediaMenu(item, actions));
  meta.append(titleRow);

  const stats = [item.viewCount, item.publishedTime].filter(Boolean).join(' \u00b7 ');
  if (stats) {
    const statsRow = el('div', { class: 'sr-sub sr-short-stats' });
    statsRow.textContent = stats;
    meta.append(statsRow);
  }

  card.append(thumbLink, meta);
  return card;
}

/** Builds a display-only native-style channel card. */
export function channelCard(channel: SearchChannel): HTMLElement {
  const link = el('a', { class: 'sr-card sr-channel-card', href: `/channel/${channel.channelId}` });

  const avatar = thumbFor(channel.thumbnailUrl, ' sr-thumb--channel');

  const meta = el('div', { class: 'sr-channel-meta' });
  const nameRow = el('div', { class: 'sr-channel-name-row' });
  const name = el('span', { class: 'sr-title sr-channel-title' });
  name.textContent = channel.name;
  nameRow.append(name);
  if (channel.channelVerified) nameRow.append(verifiedBadge());
  meta.append(nameRow);

  const metaLine = [channel.handle, channel.subscriberCount, channel.videoCount]
    .filter(Boolean)
    .join(' \u00b7 ');
  if (metaLine) {
    const sub = el('div', { class: 'sr-sub sr-channel-meta-line' });
    sub.textContent = metaLine;
    meta.append(sub);
  }

  if (channel.description) {
    const description = el('div', { class: 'sr-sub sr-channel-description' });
    description.textContent = channel.description;
    meta.append(description);
  }

  link.append(avatar, meta);
  return link;
}

/** Builds a display-only native-style playlist card. */
export function playlistCard(playlist: SearchPlaylist): HTMLElement {
  const link = el('a', {
    class: 'sr-card sr-playlist-card',
    href: `/playlist?list=${playlist.playlistId}`,
  });

  const stack = el('div', { class: 'sr-thumb-stack' });
  const thumb = thumbFor(playlist.thumbnailUrl, ' sr-thumb--playlist');
  const overlay = el('div', { class: 'sr-thumb-badge sr-playlist-badge' });
  const badgeIcon = el('span', { class: 'sr-badge-icon' });
  badgeIcon.append(iconSvg(PLAYLIST_ICON_PATH));
  const badgeText = el('span', {});
  badgeText.textContent = playlist.videoCount ?? 'Playlist';
  overlay.append(badgeIcon, badgeText);
  thumb.append(overlay);
  stack.append(thumb);

  const meta = el('div', { class: 'sr-playlist-meta' });
  const title = el('h3', { class: 'sr-title sr-playlist-title' });
  title.textContent = playlist.title;
  meta.append(title);

  if (playlist.channel || playlist.channelVerified) {
    const byline = el('div', { class: 'sr-sub sr-playlist-byline' });
    if (playlist.channel) {
      const channel = el('span', {});
      channel.textContent = playlist.channel;
      byline.append(channel);
    }
    if (playlist.channelVerified) byline.append(verifiedBadge());
    const label = el('span', { class: 'sr-playlist-label' });
    label.textContent = 'Playlist';
    byline.append(label);
    meta.append(byline);
  } else {
    const label = el('div', { class: 'sr-sub sr-playlist-label' });
    label.textContent = 'Playlist';
    meta.append(label);
  }

  if (playlist.description) {
    const description = el('div', { class: 'sr-sub sr-playlist-description' });
    description.textContent = playlist.description;
    meta.append(description);
  }

  link.append(stack, meta);
  return link;
}
