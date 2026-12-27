// Screener search UI — replaces YouTube's result cards with a custom list.
//
// The result list is fetched as JSON from the page-origin Innertube search
// endpoint, so this module does not watch YouTube's per-card rendering
// lifecycle. Channels and playlists are display-only; media items appear only
// after the shared screening pipeline approves them.
//
// View, card, and menu DOM lives in ./search-cards.ts; shared element creation
// is in ./dom.ts. This module owns state, loading, screening, actions, and
// lifecycle.
//
// Layout:
//   1. Page detection and messaging (with timeouts)
//   2. Mounting and native-result hiding (transactional; fail open)
//   3. Action implementations (run-guarded, message-based)
//   4. Data loading, screening, and auto-load
//   5. Lifecycle (navigation, polling, teardown)
//
// If YouTube changes its DOM or JSON shapes, the UI prefers restoring the
// native results (or offering "Show YouTube results") over leaving the column
// hidden with no replacement.
import type {
  ExtensionStatusRequest,
  DownloadVideoRequest,
  DownloadVideoResponse,
  ExtensionStatusResponse,
  QueueVideoRequest,
  QueueVideoResponse,
  ReportVideoRequest,
  ReportVideoResponse,
  SendFeedbackRequest,
  SendFeedbackResponse,
  ShareVideoRequest,
  ShareVideoResponse,
  ScreenVideoRequest,
  ScreenVideoResponse,
} from '../types';
import { EvaluationSource, MessageType, Verdict } from '../types';
import type {
  SearchChannel,
  SearchPage,
  SearchPlaylist,
  SearchShort,
  SearchVideo,
} from '../search';
import { fetchSearchPage, searchItemKey } from '../search';
import { SaveToWatchLaterResult, saveToWatchLater } from '../actions';
import { fetchReportEndpoint } from '../report';
import { el } from './dom';
import {
  buildView,
  channelCard,
  closeMenu,
  mediaCard,
  playlistCard,
  type SearchViewActions,
  type ScreenableItem,
  type SearchViewElements,
} from './search-cards';
import searchCss from '../../public/search-ui.css?raw';

const SEARCH_UI_HOST_ID = 'screener-search-results';
/** How often schedule status is rechecked while on results. */
const SCHEDULE_POLL_MS = 30_000;
/** Maximum concurrent ScreenVideo requests from this UI. */
const MAX_IN_FLIGHT_SCREENS = 6;
/** Minimum gap between automatic page loads. */
const AUTO_LOAD_COOLDOWN_MS = 900;
/** Extra scroll distance below the viewport that triggers auto-load. */
const AUTO_LOAD_MARGIN_PX = 600;
/** Defensive only for the extremely rare case where the service worker hangs; normal replies are immediate. */
const STATUS_CHECK_TIMEOUT_MS = 1_500;
/** Auto-load stops after this many pages per search term; manual Load more still works. */
const AUTO_LOAD_MAX_PAGES = 5;

/** Mutable state for one mounted search term; discarded on teardown. */
interface SearchRunState {
  searchTerm: string;
  videos: SearchVideo[];
  shorts: SearchShort[];
  seenItemKeys: Set<string>;
  cardElements: Map<string, HTMLElement>;
  screeningQueue: ScreenableItem[];
  inFlightScreenings: number;
  screeningTotal: number;
  screeningCompleted: number;
  blockedCount: number;
  continuationToken?: string;
  isLoadingPage: boolean;
  hasLoadedFirstPage: boolean;
  hasFailed: boolean;
  hasLoadMoreError: boolean;
  isAutoLoadPaused: boolean;
  consecutiveEmptyPages: number;
  loadedPageCount: number;
  isDestroyed: boolean;
}

let searchHostElement: HTMLElement | null = null;
let searchViewElements: SearchViewElements | null = null;
/** Active search-term run state, or null when unmounted. */
let searchRunState: SearchRunState | null = null;
/** Native result containers hidden by us, mapped to the display value to restore. */
const hiddenNativeNodes = new Map<HTMLElement, string>();
let scheduleActive = false;
/** Timestamp of the last status request, used for short caching. */
let statusCheckedAt = 0;
/** Search term for which the user chose native results instead. */
let suppressedSearchTerm: string | null = null;
let syncScheduled = false;
let syncRunning = false;
/** Whether another sync was requested while one was running. */
let syncAgain = false;
let autoLoadObserver: IntersectionObserver | null = null;
let lastAutoLoadAt = 0;
let noticeHideTimer: number | null = null;
let autoLoadCheckTimer: number | null = null;

// ---------------------------------------------------------------------------
// Page detection and messaging
// ---------------------------------------------------------------------------

/** Returns the current search term, or null when not on a results page. */
function currentSearchTerm(): string | null {
  if (!location.pathname.startsWith('/results')) return null;
  // Desktop content only; m.youtube.com uses a different element tree.
  if (location.hostname.startsWith('m.')) return null;
  const searchTerm = new URLSearchParams(location.search).get('search_query')?.trim();
  return searchTerm ? searchTerm : null;
}

/**
 * Sends a message and treats a missing, failed, or timed-out worker as null.
 * Timeouts are defensive only for the extremely rare case where the worker is
 * hung or never replies; normal replies are effectively immediate.
 */
function sendMessage<M, R>(message: M, timeoutMs = 3_000): Promise<R | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: R | null): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);

    try {
      chrome.runtime
        .sendMessage<M, R>(message)
        .then((response) => finish(response ?? null), () => finish(null));
    } catch {
      finish(null);
    }
  });
}

/**
 * Reports whether any schedule is active. Results are cached briefly because
 * the body observer asks on every mutation. A status failure fails open to
 * native results instead of keeping a stale "active" answer.
 */
async function hasActiveSchedule(): Promise<boolean> {
  if (Date.now() - statusCheckedAt < SCHEDULE_POLL_MS) return scheduleActive;

  const response = await sendMessage<ExtensionStatusRequest, ExtensionStatusResponse>(
    { type: MessageType.ExtensionStatus },
    STATUS_CHECK_TIMEOUT_MS,
  );
  statusCheckedAt = Date.now();
  scheduleActive =
    response !== null && Array.isArray(response.schedules) && response.schedules.length > 0;
  return scheduleActive;
}

// ---------------------------------------------------------------------------
// Mounting
// ---------------------------------------------------------------------------

/** Finds the primary column that holds the native results. */
function findPrimary(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>('ytd-two-column-search-results-renderer #primary') ??
    document.querySelector<HTMLElement>('ytd-search #primary') ??
    document.querySelector<HTMLElement>('ytd-search ytd-section-list-renderer')?.parentElement ??
    null
  );
}

/** Hides one native container, remembering only the first previous display. */
function hideNode(target: HTMLElement): void {
  if (!hiddenNativeNodes.has(target)) {
    // Restoring an inherited "none" would leave the native list invisible.
    hiddenNativeNodes.set(target, target.style.display === 'none' ? '' : target.style.display);
  }
  target.style.display = 'none';
}

/** Restores every native container we have hidden. */
function restoreNativeResults(): void {
  for (const [element, display] of hiddenNativeNodes) {
    if (element.isConnected) element.style.display = display;
  }
  hiddenNativeNodes.clear();
}

/** Hides the native result cards while leaving the filter bar in place. */
function hideNativeResults(primary: HTMLElement): HTMLElement | null {
  const contents = primary.querySelector<HTMLElement>('ytd-section-list-renderer > #contents');
  if (!contents) return null;
  hideNode(contents);
  return contents;
}

/**
 * Keeps the native cards hidden after YouTube replaces or adds a result list.
 * Re-querying the current primary also catches a second list mounted next to
 * the old one. Returns false when no hide target exists.
 */
function ensureNativeHidden(): boolean {
  const primary = findPrimary();
  if (!primary) return false;

  let found = false;
  for (const target of primary.querySelectorAll<HTMLElement>(
    'ytd-section-list-renderer > #contents',
  )) {
    hideNode(target);
    found = true;
  }

  for (const element of [...hiddenNativeNodes.keys()]) {
    if (!element.isConnected) hiddenNativeNodes.delete(element);
  }
  return found;
}

/** Builds the shadow-root view, hides native results, and starts loading. */
function mount(searchTerm: string): void {
  const primary = findPrimary();
  if (!primary) {
    scheduleUiSync(500);
    return;
  }

  // A previous content-script instance can leave a host behind on reload.
  document.getElementById(SEARCH_UI_HOST_ID)?.remove();

  // Build everything before hiding the native list, so a DOM failure cannot
  // leave YouTube's results hidden with no replacement UI.
  const newHostElement = document.createElement('div');
  newHostElement.id = SEARCH_UI_HOST_ID;
  const shadow = newHostElement.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = searchCss;
  const root = el('div', { class: 'sr-root' });
  shadow.append(style, root);
  const newViewElements = buildView(root, searchViewActions);

  if (!hideNativeResults(primary)) {
    scheduleUiSync(500);
    return;
  }

  try {
    primary.append(newHostElement);
    searchHostElement = newHostElement;
    searchViewElements = newViewElements;
    searchRunState = createSearchRunState(searchTerm);

    autoLoadObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) maybeAutoLoad();
      },
      { rootMargin: `${AUTO_LOAD_MARGIN_PX}px 0px` },
    );
    autoLoadObserver.observe(searchViewElements.autoLoadSentinel);

    updateView();
    void loadFirstPage();
  } catch (error) {
    // Roll back so a partial mount never strands native results hidden.
    console.error('Screener: failed to mount search UI', error);
    newHostElement.remove();
    autoLoadObserver?.disconnect();
    autoLoadObserver = null;
    searchHostElement = null;
    searchViewElements = null;
    searchRunState = null;
    restoreNativeResults();
    scheduleUiSync(1000);
  }
}

/** Creates fresh mutable state for one mounted search term. */
function createSearchRunState(searchTerm: string): SearchRunState {
  return {
    searchTerm,
    videos: [],
    shorts: [],
    seenItemKeys: new Set(),
    cardElements: new Map(),
    screeningQueue: [],
    inFlightScreenings: 0,
    screeningTotal: 0,
    screeningCompleted: 0,
    blockedCount: 0,
    isLoadingPage: true,
    hasLoadedFirstPage: false,
    hasFailed: false,
    hasLoadMoreError: false,
    isAutoLoadPaused: false,
    consecutiveEmptyPages: 0,
    loadedPageCount: 0,
    isDestroyed: false,
  };
}

/** Removes the custom UI and restores every hidden native result container. */
function teardown(): void {
  if (!searchRunState && !searchHostElement && hiddenNativeNodes.size === 0) return;

  closeMenu();

  if (autoLoadObserver) {
    autoLoadObserver.disconnect();
    autoLoadObserver = null;
  }
  if (noticeHideTimer !== null) {
    window.clearTimeout(noticeHideTimer);
    noticeHideTimer = null;
  }
  if (autoLoadCheckTimer !== null) {
    window.clearTimeout(autoLoadCheckTimer);
    autoLoadCheckTimer = null;
  }

  if (searchRunState) {
    searchRunState.isDestroyed = true;
    searchRunState = null;
  }
  searchViewElements = null;

  if (searchHostElement) {
    searchHostElement.remove();
    searchHostElement = null;
  }

  restoreNativeResults();
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** Shows a short viewport-fixed status toast. */
function showNotice(text: string): void {
  if (!searchViewElements) return;
  searchViewElements.noticeToast.hidden = false;
  // Clear first so repeating the same message is announced again.
  searchViewElements.noticeToast.textContent = '';
  void searchViewElements.noticeToast.offsetWidth;
  searchViewElements.noticeToast.textContent = text;
  if (noticeHideTimer !== null) window.clearTimeout(noticeHideTimer);
  noticeHideTimer = window.setTimeout(() => {
    if (searchViewElements) searchViewElements.noticeToast.hidden = true;
    noticeHideTimer = null;
  }, 4000);
}

/** Opens YouTube's add-to-queue command for an approved card. */
async function addToQueue(item: ScreenableItem): Promise<void> {
  if (!item.queueCommand) return;

  const active = searchRunState;
  const response = await sendMessage<QueueVideoRequest, QueueVideoResponse>({
    type: MessageType.QueueVideo,
    videoId: item.videoId,
    command: item.queueCommand,
  });
  if (searchRunState !== active) return;

  if (response?.ok) {
    showNotice('Sent to queue.');
  } else {
    console.warn('Screener: add to queue failed', response?.reason ?? 'no-response');
    showNotice('Could not add to queue.');
  }
}

/** Sends the card's download endpoint to the page action runner. */
async function downloadVideo(video: SearchVideo): Promise<void> {
  if (!video.downloadEndpoint) return;

  const active = searchRunState;
  const response = await sendMessage<DownloadVideoRequest, DownloadVideoResponse>({
    type: MessageType.DownloadVideo,
    videoId: video.videoId,
    endpoint: video.downloadEndpoint,
  });
  if (searchRunState !== active) return;

  if (response?.ok) {
    showNotice('Download requested.');
  } else {
    console.warn('Screener: download action failed', response?.reason ?? 'no-response');
    showNotice('Could not start the download.');
  }
}

/** Opens YouTube's feedback flow for a Short. */
async function sendFeedback(item: SearchShort): Promise<void> {
  if (!item.feedbackCommand) return;

  const active = searchRunState;
  const response = await sendMessage<SendFeedbackRequest, SendFeedbackResponse>({
    type: MessageType.SendFeedback,
    videoId: item.videoId,
    command: item.feedbackCommand,
  });
  if (searchRunState !== active) return;

  if (response?.ok) {
    showNotice('Feedback opened.');
  } else {
    console.warn('Screener: feedback action failed', response?.reason ?? 'no-response');
    showNotice('Could not open feedback.');
  }
}

/** Opens YouTube's native share panel for a video. */
async function openSharePanel(video: SearchVideo): Promise<void> {
  if (!video.shareEndpoint) return;

  const active = searchRunState;
  showNotice('Opening share…');

  const response = await sendMessage<ShareVideoRequest, ShareVideoResponse>({
    type: MessageType.ShareVideo,
    videoId: video.videoId,
    endpoint: video.shareEndpoint,
  });
  if (searchRunState !== active) return;

  if (response?.ok) {
    showNotice('Share panel opened.');
  } else {
    console.warn('Screener: share action failed', response?.reason ?? 'no-response');
    showNotice('Could not open the share panel.');
  }
}

/** Fetches the video's report panel endpoint and opens it in the page. */
async function openReportPanel(item: ScreenableItem): Promise<void> {
  const active = searchRunState;
  showNotice('Opening report…');

  const endpoint = await fetchReportEndpoint(item.videoId);
  if (searchRunState !== active) return;
  if (!endpoint) {
    showNotice('Could not open the report form.');
    return;
  }

  const response = await sendMessage<ReportVideoRequest, ReportVideoResponse>({
    type: MessageType.ReportVideo,
    videoId: item.videoId,
    endpoint,
  });
  if (searchRunState !== active) return;

  if (response?.ok) {
    showNotice('Report form opened.');
  } else {
    console.warn('Screener: report action failed', response?.reason ?? 'no-response');
    showNotice('Could not open the report form.');
  }
}

/** Adds an item to Watch Later and reports the result. */
async function saveItemToWatchLater(item: SearchVideo): Promise<void> {
  const active = searchRunState;
  const result = await saveToWatchLater(item.videoId);
  if (searchRunState !== active) return;

  if (result === SaveToWatchLaterResult.Saved) showNotice('Saved to Watch Later.');
  else if (result === SaveToWatchLaterResult.SignedOut) {
    showNotice('Sign in to save to Watch Later.');
  } else showNotice('Could not save to Watch Later.');
}

/** Async menu/footer actions shared with the view module. */
const searchViewActions: SearchViewActions = {
  loadMoreResults: () => {
    void loadMorePage();
  },
  addToQueue,
  downloadVideo,
  saveToWatchLater: saveItemToWatchLater,
  openSharePanel,
  openReportPanel,
  sendFeedback,
  showNotice,
};

/**
 * Inserts an approved card in result order, so items revealed by out-of-order
 * verdicts still land in the position YouTube returned them.
 */
function insertCard(item: ScreenableItem, card: HTMLElement): void {
  if (!searchRunState || !searchViewElements) return;

  if (item.kind === 'video') {
    const index = searchRunState.videos.indexOf(item);
    searchViewElements.videosCategory.cardListElement.insertBefore(card, firstRendered(searchRunState.videos, index));
  } else {
    const index = searchRunState.shorts.indexOf(item);
    searchViewElements.shortsCategory.cardListElement.insertBefore(card, firstRendered(searchRunState.shorts, index));
  }

  searchRunState.cardElements.set(searchItemKey(item), card);
}

/** Returns the first rendered card after `index`, or null to append. */
function firstRendered(items: readonly ScreenableItem[], index: number): HTMLElement | null {
  if (!searchRunState) return null;

  for (let i = index + 1; i < items.length; i++) {
    const next = items[i];
    if (!next) continue;
    const element = searchRunState.cardElements.get(searchItemKey(next));
    if (element?.isConnected) return element;
  }
  return null;
}

/** Builds and inserts a card once its screening verdict is visible. */
function renderMediaCard(item: ScreenableItem): void {
  if (!searchRunState) return;
  insertCard(item, mediaCard(item, searchViewActions));
}

/** Renders a channel card immediately (channels are unfiltered). */
function renderChannel(channel: SearchChannel): void {
  if (!searchRunState || !searchViewElements) return;
  const card = channelCard(channel);
  searchViewElements.channelsCategory.cardListElement.append(card);
  searchRunState.cardElements.set(searchItemKey(channel), card);
}

/** Renders a playlist card immediately (playlists are unfiltered). */
function renderPlaylist(playlist: SearchPlaylist): void {
  if (!searchRunState || !searchViewElements) return;
  const card = playlistCard(playlist);
  searchViewElements.playlistsCategory.cardListElement.append(card);
  searchRunState.cardElements.set(searchItemKey(playlist), card);
}

/** Recomputes section visibility, status text, busy flags, and footer state. */
function updateView(): void {
  if (!searchRunState || !searchViewElements) return;

  const mediaCards = searchViewElements.videosCategory.cardListElement.childElementCount + searchViewElements.shortsCategory.cardListElement.childElementCount;
  const screening = searchRunState.screeningCompleted < searchRunState.screeningTotal;
  const busy = searchRunState.isLoadingPage || screening;

  searchViewElements.videosCategory.categoryElement.hidden = searchViewElements.videosCategory.cardListElement.childElementCount === 0;
  searchViewElements.shortsCategory.categoryElement.hidden = searchViewElements.shortsCategory.cardListElement.childElementCount === 0;
  searchViewElements.playlistsCategory.categoryElement.hidden = searchViewElements.playlistsCategory.cardListElement.childElementCount === 0;
  searchViewElements.channelsCategory.categoryElement.hidden = searchViewElements.channelsCategory.cardListElement.childElementCount === 0;

  // aria-busy goes on the lists, not the root: the live status is a sibling
  // here, but a busy ancestor would defer its announcement.
  searchViewElements.videosCategory.cardListElement.setAttribute('aria-busy', busy ? 'true' : 'false');
  searchViewElements.shortsCategory.cardListElement.setAttribute('aria-busy', busy ? 'true' : 'false');
  searchViewElements.statusMessage.hidden = searchRunState.hasFailed || !busy;
  if (!searchRunState.hasFailed && busy) {
    searchViewElements.statusMessage.textContent = !searchRunState.hasLoadedFirstPage
      ? 'Loading results…'
      : screening
        ? 'Filtering results…'
        : 'Loading more results…';
  }

  searchViewElements.emptyMessage.hidden = !(
    !busy &&
    searchRunState.hasLoadedFirstPage &&
    searchRunState.screeningTotal > 0 &&
    searchRunState.blockedCount > 0 &&
    mediaCards === 0
  );
  if (!searchViewElements.emptyMessage.hidden) {
    searchViewElements.emptyMessage.textContent = 'All loaded videos and Shorts were filtered out.';
  }

  if (mediaCards > 0) {
    searchRunState.isAutoLoadPaused = false;
  } else if (searchRunState.screeningTotal > 0 && searchRunState.screeningCompleted === searchRunState.screeningTotal && searchRunState.blockedCount > 0) {
    // Nothing survived on the loaded pages; keep further auto-loads manual.
    searchRunState.isAutoLoadPaused = true;
  }

  searchViewElements.loadMoreButton.hidden = searchRunState.hasFailed || !searchRunState.continuationToken;
  searchViewElements.loadMoreButton.disabled = searchRunState.isLoadingPage || searchRunState.screeningCompleted < searchRunState.screeningTotal;
  searchViewElements.autoLoadSentinel.hidden = !searchRunState.continuationToken || searchRunState.loadedPageCount >= AUTO_LOAD_MAX_PAGES;

  searchViewElements.loadMoreErrorNote.hidden = !searchRunState.hasLoadMoreError;
  if (searchRunState.hasLoadMoreError) searchViewElements.loadMoreErrorNote.textContent = 'Could not load more results.';
}

// ---------------------------------------------------------------------------
// Data loading and screening
// ---------------------------------------------------------------------------

/** Fetches page 1 and shows fallbacks when it cannot be parsed or fetched. */
async function loadFirstPage(): Promise<void> {
  if (!searchRunState) return;
  const active = searchRunState;

  try {
    const page = await fetchSearchPage(active.searchTerm);
    if (active.isDestroyed) return;
    active.hasLoadedFirstPage = true;

    // An empty page with unknown renderers means YouTube changed its response
    // shape; otherwise the search term genuinely had no results.
    if (page.items.length === 0) {
      active.hasFailed = true;
      showFallbackPanel(
        page.unknownRenderers?.length ? 'Could not read search results.' : 'No results found.',
      );
      return;
    }

    appendSearchPage(page);
  } catch (error) {
    if (active.isDestroyed) return;
    console.warn('Screener: search fetch failed', error);
    active.hasFailed = true;
    showFallbackPanel();
  } finally {
    if (!active.isDestroyed) {
      active.isLoadingPage = false;
      updateView();
      scheduleAutoLoad(500);
    }
  }
}

/** Fetches the next continuation page and appends its items. */
async function loadMorePage(): Promise<void> {
  if (!searchRunState || searchRunState.isLoadingPage || !searchRunState.continuationToken || searchRunState.screeningCompleted < searchRunState.screeningTotal) return;
  const active = searchRunState;

  active.isLoadingPage = true;
  active.hasLoadMoreError = false;
  updateView();

  try {
    const previousToken = active.continuationToken;
    const page = await fetchSearchPage(active.searchTerm, { continuation: active.continuationToken });
    if (active.isDestroyed) return;

    const added = appendSearchPage(page);
    // A repeated token with no new items would otherwise loop forever.
    if (added === 0 && page.continuation === previousToken) active.continuationToken = undefined;
  } catch {
    if (!active.isDestroyed) active.hasLoadMoreError = true;
  } finally {
    if (!active.isDestroyed) {
      active.isLoadingPage = false;
      updateView();
      scheduleAutoLoad(400);
    }
  }
}

/**
 * Adds one page of results: channels and playlists render immediately, media
 * items are queued for screening and only appear once approved.
 */
function appendSearchPage(page: SearchPage): number {
  if (!searchRunState) return 0;

  let added = 0;
  for (const item of page.items) {
    const key = searchItemKey(item);
    if (searchRunState.seenItemKeys.has(key)) continue;
    searchRunState.seenItemKeys.add(key);
    added += 1;

    if (item.kind === 'channel') {
      renderChannel(item);
      continue;
    }
    if (item.kind === 'playlist') {
      renderPlaylist(item);
      continue;
    }

    searchRunState.isAutoLoadPaused = false;
    if (item.kind === 'video') searchRunState.videos.push(item);
    else searchRunState.shorts.push(item);
    searchRunState.screeningQueue.push(item);
    searchRunState.screeningTotal += 1;
  }

  if (added > 0) searchRunState.consecutiveEmptyPages = 0;
  else searchRunState.consecutiveEmptyPages += 1;
  searchRunState.loadedPageCount += 1;

  searchRunState.continuationToken = page.continuation;
  updateView();
  startQueuedScreenings();
  return added;
}

/** Starts queued screenings up to the in-flight limit. */
function startQueuedScreenings(): void {
  if (!searchRunState) return;

  while (!searchRunState.isDestroyed && searchRunState.inFlightScreenings < MAX_IN_FLIGHT_SCREENS) {
    const item = searchRunState.screeningQueue.shift();
    if (!item) break;
    searchRunState.inFlightScreenings += 1;
    screenItem(item);
  }
}

/**
 * Screens one item and reveals it only if the pipeline does not return a
 * confident block. Failures and malformed responses fail open, matching the
 * rest of the extension.
 */
function screenItem(item: ScreenableItem): void {
  if (!searchRunState) return;
  const active = searchRunState;

  void (async () => {
    const response = await sendMessage<ScreenVideoRequest, ScreenVideoResponse>(
      {
        type: MessageType.ScreenVideo,
        videoId: item.videoId,
        surface: EvaluationSource.Search,
      },
      30_000,
    );
    if (active.isDestroyed) return;

    try {
      const blocked =
        response?.type === MessageType.ScreenVideoResult &&
        response.judgement.verdict === Verdict.Block &&
        response.judgement.lowConfidence !== true;
      if (blocked) {
        active.blockedCount += 1;
      } else {
        renderMediaCard(item);
      }
    } catch (error) {
      console.warn('Screener: failed to apply screening result', error);
    } finally {
      // Always release the slot so one failure cannot strand the busy state.
      active.inFlightScreenings -= 1;
      active.screeningCompleted += 1;
      updateView();
      startQueuedScreenings();
      if (active.screeningCompleted >= active.screeningTotal) scheduleAutoLoad(300);
    }
  })();
}

// ---------------------------------------------------------------------------
// Auto-loading
// ---------------------------------------------------------------------------

/** Coalesces delayed auto-load checks into one timer. */
function scheduleAutoLoad(delayMs: number): void {
  if (autoLoadCheckTimer !== null) return;
  autoLoadCheckTimer = window.setTimeout(() => {
    autoLoadCheckTimer = null;
    maybeAutoLoad();
  }, delayMs);
}

/**
 * Loads the next page when the sentinel is near the viewport. Guards on all
 * run state so it can be called from the observer and after a page settles.
 */
function maybeAutoLoad(): void {
  if (!searchRunState || !searchViewElements) return;
  if (searchRunState.hasFailed || searchRunState.isLoadingPage || searchRunState.hasLoadMoreError || searchRunState.isAutoLoadPaused) return;
  if (!searchRunState.hasLoadedFirstPage || !searchRunState.continuationToken || searchRunState.consecutiveEmptyPages >= 2) return;
  if (searchRunState.loadedPageCount >= AUTO_LOAD_MAX_PAGES) return;
  // Wait until the current page is judged, so a fast scroll cannot stack
  // screening work across pages.
  if (searchRunState.screeningCompleted < searchRunState.screeningTotal) return;

  const distance = searchViewElements.autoLoadSentinel.getBoundingClientRect().top - window.innerHeight;
  if (distance > AUTO_LOAD_MARGIN_PX) return;

  if (Date.now() - lastAutoLoadAt < AUTO_LOAD_COOLDOWN_MS) {
    scheduleAutoLoad(AUTO_LOAD_COOLDOWN_MS);
    return;
  }

  lastAutoLoadAt = Date.now();
  void loadMorePage();
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

/** Coalesces immediate sync triggers; a positive retryDelayMs is a failure retry delay. */
function scheduleUiSync(retryDelayMs = 0): void {
  if (syncScheduled) return;
  syncScheduled = true;

  const runSync = (): void => {
    syncScheduled = false;
    void syncSearchUi();
  };
  if (retryDelayMs > 0) window.setTimeout(runSync, retryDelayMs);
  else requestAnimationFrame(runSync);
}

/** Reconciles route, schedule, and mount state after navigation, mutation, polling, or retries. */
async function syncSearchUi(): Promise<void> {
  if (syncRunning) {
    // Do not drop triggers that arrive during the status request; run again after.
    syncAgain = true;
    return;
  }
  syncRunning = true;

  try {
    const searchTerm = currentSearchTerm();
    if (!searchTerm) {
      // Leaving the results page ends any fallback choice for that search term.
      suppressedSearchTerm = null;
      teardown();
      return;
    }
    if (suppressedSearchTerm === searchTerm) {
      teardown();
      return;
    }
    // A fallback choice applies only to the search term it was made for.
    suppressedSearchTerm = null;

    if (!(await hasActiveSchedule())) {
      teardown();
      return;
    }

    // Navigation or an explicit fallback choice may have happened during status.
    if (currentSearchTerm() !== searchTerm || suppressedSearchTerm === searchTerm) {
      scheduleUiSync();
      return;
    }

    if (
      searchRunState?.searchTerm === searchTerm &&
      searchHostElement?.isConnected &&
      ensureNativeHidden()
    ) {
      return;
    }

    teardown();
    mount(searchTerm);
  } finally {
    syncRunning = false;
    if (syncAgain) {
      syncAgain = false;
      scheduleUiSync();
    }
  }
}

/** Replaces the list with retry and 'Show YouTube results' actions. */
function showFallbackPanel(messageText = 'Could not load search results.'): void {
  if (!searchRunState || !searchViewElements) return;
  const active = searchRunState;
  const current = searchViewElements;

  const message = el('div', { class: 'sr-inline-note' });
  message.textContent = messageText;

  const retry = el('button', { class: 'sr-load-more-button', type: 'button' });
  retry.textContent = 'Try again';
  retry.addEventListener('click', () => {
    teardown();
    scheduleUiSync();
  });

  const showNative = el('button', { class: 'sr-load-more-button', type: 'button' });
  showNative.textContent = 'Show YouTube results';
  showNative.addEventListener('click', () => {
    suppressedSearchTerm = active.searchTerm;
    teardown();
  });

  current.errorPanel.replaceChildren(message, retry, showNative);
  current.errorPanel.hidden = false;
  current.loadMoreButton.hidden = true;
  current.statusMessage.hidden = true;
}

/** Starts navigation, mutation, polling, and keyboard listeners. */
function start(): void {
  if (!document.body) return;

  document.addEventListener('yt-navigate-finish', () => scheduleUiSync());
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenu(true);
  });
  new MutationObserver(() => {
    if (searchRunState || currentSearchTerm()) scheduleUiSync();
  }).observe(document.body, {
    childList: true,
    subtree: true,
  });
  window.setInterval(scheduleUiSync, SCHEDULE_POLL_MS);
  scheduleUiSync();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
  start();
}
