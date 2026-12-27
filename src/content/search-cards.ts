// DOM view for the custom search results: sections, cards, and the action menu.
// This module knows nothing about fetching or screening; async actions are
// supplied by the controller through SearchViewActions, which keeps the menu
// extensible without growing the controller.
import type {
  SearchChannel,
  SearchPlaylist,
  SearchShort,
  SearchVideo,
} from '../search';
import { el } from './dom';

/** A video or Short: the two media kinds that have a card and menu. */
export type ScreenableItem = SearchVideo | SearchShort;

/** A titled results category: the outer wrapper and the card list inside it. */
interface ResultCategoryElements {
  /** Outer wrapper containing the category heading and its card list. */
  categoryElement: HTMLElement;
  /** Card list nested inside categoryElement. */
  cardListElement: HTMLElement;
}

/** Element references for the mounted results view inside the shadow root. */
export interface SearchViewElements {
  channelsCategory: ResultCategoryElements;
  shortsCategory: ResultCategoryElements;
  videosCategory: ResultCategoryElements;
  playlistsCategory: ResultCategoryElements;
  statusMessage: HTMLElement;
  emptyMessage: HTMLElement;
  errorPanel: HTMLElement;
  noticeToast: HTMLElement;
  loadMoreButton: HTMLButtonElement;
  loadMoreErrorNote: HTMLElement;
  autoLoadSentinel: HTMLElement;
}

/** Controller callbacks used by the menu and the footer. */
export interface SearchViewActions {
  loadMoreResults(): void;
  addToQueue(item: ScreenableItem): Promise<void>;
  downloadVideo(video: SearchVideo): Promise<void>;
  saveToWatchLater(video: SearchVideo): Promise<void>;
  openSharePanel(video: SearchVideo): Promise<void>;
  openReportPanel(item: ScreenableItem): Promise<void>;
  sendFeedback(item: SearchShort): Promise<void>;
  showNotice(text: string): void;
}

/** Currently open three-dot menu plus its outside-click listener. */
interface OpenMenuState {
  menuElement: HTMLElement;
  triggerButton: HTMLButtonElement;
  onOutsideClick: (event: Event) => void;
}

let openMenuState: OpenMenuState | null = null;

/** Creates one titled result category with an initially hidden card list. */
function createCategoryElements(title: string): ResultCategoryElements {
  const category = el('section', { class: 'sr-result-category' });
  const heading = el('h2', { class: 'sr-category-heading' });
  heading.textContent = title;
  const cardList = el('div', { class: 'sr-card-list' });
  category.append(heading, cardList);
  category.hidden = true;
  return { categoryElement: category, cardListElement: cardList };
}

/** Builds the persistent view skeleton inside the shadow root. */
export function buildView(root: HTMLElement, actions: SearchViewActions): SearchViewElements {
  const channels = createCategoryElements('Channels');
  const shorts = createCategoryElements('Shorts');
  const videos = createCategoryElements('Videos');
  const playlists = createCategoryElements('Playlists');

  const status = el('div', { class: 'sr-status-message', role: 'status' });
  const empty = el('div', { class: 'sr-inline-note', role: 'status' });
  const error = el('div', { class: 'sr-error-panel', role: 'alert' });
  const notice = el('div', { class: 'sr-notice-toast', role: 'status' });
  const loadMore = el('button', { class: 'sr-load-more-button', type: 'button' });
  loadMore.textContent = 'Load more';
  const loadMoreNote = el('div', { class: 'sr-inline-note' });
  const sentinel = el('div', { class: 'sr-auto-load-sentinel', 'aria-hidden': 'true' });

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
    videos.categoryElement,
    playlists.categoryElement,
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
    emptyMessage: empty,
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
  const { menuElement, triggerButton, onOutsideClick } = openMenuState;
  menuElement.hidden = true;
  triggerButton.setAttribute('aria-expanded', 'false');
  document.removeEventListener('click', onOutsideClick, true);
  openMenuState = null;
  if (restoreFocus && triggerButton.isConnected) triggerButton.focus();
}

/** Opens a menu, watches outside clicks, and focuses the first item. */
function showMenu(menu: HTMLElement, button: HTMLButtonElement): void {
  closeMenu();
  menu.hidden = false;
  button.setAttribute('aria-expanded', 'true');

  const onOutsideClick = (event: Event): void => {
    const path = event.composedPath();
    if (path.includes(menu) || path.includes(button)) return;
    closeMenu();
  };
  document.addEventListener('click', onOutsideClick, true);
  openMenuState = { menuElement: menu, triggerButton: button, onOutsideClick };

  menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
}

/** Creates a role='menuitem' button with the standard class. */
function menuButton(label: string): HTMLButtonElement {
  const button = el('button', { class: 'sr-menu-item', type: 'button', role: 'menuitem' });
  button.textContent = label;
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
  button.textContent = '\u22ee';

  const menu = el('div', { class: 'sr-menu', role: 'menu' });
  menu.hidden = true;

  const items: HTMLElement[] = [];

  if (item.queueCommand) {
    items.push(
      bindAsyncAction(menuButton('Add to queue'), () => actions.addToQueue(item)),
    );
  } else {
    // Keep the item focusable so the reason is reachable with a keyboard.
    const unavailable = menuButton('Add to queue (not available)');
    unavailable.setAttribute('aria-disabled', 'true');
    unavailable.addEventListener('click', () => {
      closeMenu(true);
      actions.showNotice('Queueing is not available for this item.');
    });
    items.push(unavailable);
  }

  if (item.kind === 'video') {
    items.push(
      bindAsyncAction(menuButton('Save to Watch Later'), () =>
        actions.saveToWatchLater(item),
      ),
    );

    if (item.downloadEndpoint) {
      items.push(bindAsyncAction(menuButton('Download'), () => actions.downloadVideo(item)));
    }

    if (item.shareEndpoint) {
      items.push(bindAsyncAction(menuButton('Share'), () => actions.openSharePanel(item)));
    }
  }

  items.push(bindAsyncAction(menuButton('Report'), () => actions.openReportPanel(item)));

  if (item.kind === 'short' && item.feedbackCommand) {
    items.push(bindAsyncAction(menuButton('Send feedback'), () => actions.sendFeedback(item)));
  }

  menu.append(...items);

  menu.addEventListener('focusout', (event) => {
    const next = event.relatedTarget;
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
  const isShort = item.kind === 'short';
  const card = el('div', { class: 'sr-card' });
  const link = el('a', {
    class: 'sr-card-link',
    href: isShort ? `/shorts/${item.videoId}` : `/watch?v=${item.videoId}`,
  });

  const thumb = thumbFor(item.thumbnailUrl, isShort ? ' sr-thumb--short' : '');
  if (item.kind === 'video' && item.duration) {
    const duration = el('div', { class: 'sr-thumb-badge' });
    duration.textContent = item.duration;
    thumb.append(duration);
  }

  const meta = el('div', { class: 'sr-meta' });
  const title = el('div', { class: 'sr-title' });
  title.textContent = item.title;
  meta.append(title);

  if (item.kind === 'video' && item.channel) {
    const channelRow = el('div', { class: 'sr-channel-row' });
    if (item.channelThumbnailUrl) {
      channelRow.append(
        el('img', { class: 'sr-channel-avatar', src: item.channelThumbnailUrl, alt: '', loading: 'lazy' }),
      );
    }
    const channel = el('span', { class: 'sr-sub' });
    channel.textContent = item.channel;
    channelRow.append(channel);
    meta.append(channelRow);
  }

  const stats = [item.viewCount, item.publishedTime].filter(Boolean).join(' \u00b7 ');
  if (stats) {
    const statsRow = el('div', { class: 'sr-sub' });
    statsRow.textContent = stats;
    meta.append(statsRow);
  }

  link.append(thumb, meta);
  card.append(link, mediaMenu(item, actions));
  return card;
}

/** Builds a display-only channel card. */
export function channelCard(channel: SearchChannel): HTMLElement {
  const link = el('a', { class: 'sr-card', href: `/channel/${channel.channelId}` });
  const thumb = thumbFor(channel.thumbnailUrl, ' sr-thumb--channel');

  const meta = el('div', { class: 'sr-meta' });
  const name = el('div', { class: 'sr-title' });
  name.textContent = channel.name;
  const sub = el('div', { class: 'sr-sub' });
  sub.textContent = 'Channel';
  meta.append(name, sub);

  link.append(thumb, meta);
  return link;
}

/** Builds a display-only playlist card. */
export function playlistCard(playlist: SearchPlaylist): HTMLElement {
  const link = el('a', { class: 'sr-card', href: `/playlist?list=${playlist.playlistId}` });

  const thumb = thumbFor(playlist.thumbnailUrl);
  const overlay = el('div', { class: 'sr-thumb-badge' });
  overlay.textContent = playlist.videoCount ?? 'Playlist';
  thumb.append(overlay);

  const meta = el('div', { class: 'sr-meta' });
  const title = el('div', { class: 'sr-title' });
  title.textContent = playlist.title;
  meta.append(title);

  if (playlist.channel) {
    const channel = el('div', { class: 'sr-sub' });
    channel.textContent = playlist.channel;
    meta.append(channel);
  }
  const sub = el('div', { class: 'sr-sub' });
  sub.textContent = 'Playlist';
  meta.append(sub);

  link.append(thumb, meta);
  return link;
}
