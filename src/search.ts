// YouTube search results fetched from the page-origin Innertube endpoint.
//
// The search UI renders these items itself instead of watching YouTube's
// per-card rendering lifecycle. Only direct result modules are parsed:
//   videoRenderer, channelRenderer, gridShelfViewModel -> shortsLockupViewModel,
//   lockupViewModel (playlists only), and their continuation equivalents.
// Shelves, courses, ads, and related searches are ignored; unrecognized
// renderer keys are reported via `unknownRenderers` for drift diagnostics.
import { innertubeContext, innertubeOrigin, setVisitorData } from './innertube';
import { VIDEO_ID_RE, isQueueCommandFor, type QueueCommand } from './queue';
import { getPath, isRecord, nonEmptyString } from './json';
import { isDownloadEndpointFor, type DownloadEndpoint } from './download';
import { isFeedbackCommand, type FeedbackCommand } from './feedback';
import { isShareEndpointFor, type ShareEndpoint } from './share';

/** A regular video result, including metadata and menu actions. */
export interface SearchVideo {
  kind: 'video';
  videoId: string;
  title: string;
  channel: string;
  thumbnailUrl?: string;
  channelThumbnailUrl?: string;
  /** Localized text such as "136,803,224 views". */
  viewCount?: string;
  /** Localized text such as "13 days ago". */
  publishedTime?: string;
  /** Localized duration such as "49:40". */
  duration?: string;
  /** Description snippet shown on native result cards. */
  description?: string;
  /** True when YouTube marks the channel as verified. */
  channelVerified?: boolean;
  /**
   * Exact menu action that queues this video. Contains the playback config the
   * miniplayer needs, so it must not be reconstructed from the video id.
   */
  queueCommand?: QueueCommand;
  /** Exact download action from the menu; absent for non-downloadable items. */
  downloadEndpoint?: DownloadEndpoint;
  /** Exact share serviceEndpoint from the menu; opens YouTube's share panel. */
  shareEndpoint?: ShareEndpoint;
}

/** A channel result; display-only and never screened. */
export interface SearchChannel {
  kind: 'channel';
  channelId: string;
  name: string;
  thumbnailUrl?: string;
  /** Localized handle such as "@coreyms". */
  handle?: string;
  /** Localized subscriber text such as "1.57M subscribers". */
  subscriberCount?: string;
  /** Localized video count text such as "1,234 videos". */
  videoCount?: string;
  /** Description snippet shown on native result cards. */
  description?: string;
  /** True when YouTube marks the channel as verified. */
  channelVerified?: boolean;
}

/** A Shorts result from a grid shelf. */
export interface SearchShort {
  kind: 'short';
  videoId: string;
  title: string;
  thumbnailUrl?: string;
  /** Localized text such as "1.1M views". */
  viewCount?: string;
  /** Localized text such as "2d ago". */
  publishedTime?: string;
  /** Same per-item queue action as videos, found in the Shorts sheet menu. */
  queueCommand?: QueueCommand;
  /** Native feedback action from the Shorts sheet menu. */
  feedbackCommand?: FeedbackCommand;
}

/** A playlist result; display-only and never screened. */
export interface SearchPlaylist {
  kind: 'playlist';
  playlistId: string;
  title: string;
  channel: string;
  /** Localized count such as "44 videos". */
  videoCount?: string;
  thumbnailUrl?: string;
  /** Description shown in the metadata row of the playlist card. */
  description?: string;
  /** True when YouTube marks the playlist channel as verified. */
  channelVerified?: boolean;
}

/** Any renderable search result. */
export type SearchItem = SearchVideo | SearchChannel | SearchShort | SearchPlaylist;

/** One parsed page of results plus its continuation token. */
export interface SearchPage {
  items: SearchItem[];
  continuation?: string;
  /** Renderer/view-model keys we do not recognize; used for fallback copy. */
  unknownRenderers?: string[];
}

/** Error thrown when the search endpoint returns a non-OK status. */
export class SearchFetchError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`YouTube search request failed with status ${status}`);
    this.name = 'SearchFetchError';
    this.status = status;
  }
}

const SEARCH_PATH = '/youtubei/v1/search';
const SEARCH_TIMEOUT_MS = 10_000;
// Modules we know are not direct results; seeing them is not shape drift.
const ignoredModuleKeys = new Set([
  'continuationItemRenderer',
  'shelfRenderer',
  'radioRenderer',
  'horizontalCardListRenderer',
  'lockupViewModel',
  'searchSubMenuRenderer',
  'didYouMeanRenderer',
  'showingResultsForRenderer',
  'backgroundPromoRenderer',
  'messageRenderer',
  'adSlotRenderer',
  'promotedSparklesWebRenderer',
  'searchPyvRenderer',
]);
/** Known result modules are never reported as unknown, even if invalid. */
const handledResultModuleKeys = new Set([
  'videoRenderer',
  'channelRenderer',
  'gridShelfViewModel',
  'shortsLockupViewModel',
]);
/** Renderer keys already reported to the console this page lifetime. */
const warnedUnknownModules = new Set<string>();
/** Matches localized playlist count strings such as "44 videos". */
const PLAYLIST_COUNT_RE = /^\d[\d.,KMB]*\s*videos?$/i;
const METADATA_ROW_BYLINE = 'METADATA_ROW_CONTENT_TYPE_BYLINE';
const METADATA_ROW_DESCRIPTION = 'METADATA_ROW_CONTENT_TYPE_DESCRIPTION';

/** Options for fetching a search page. */
export interface FetchSearchOptions {
  /** Continuation token from a previous page. When set, `query` is ignored. */
  continuation?: string;
  /** Override the page origin; defaults to the current page's origin. */
  pageOrigin?: string;
}

/** Fetches one search page (or the next continuation page) from Innertube. */
export async function fetchSearchPage(
  query: string,
  options: FetchSearchOptions = {},
): Promise<SearchPage> {
  const continuation = options.continuation;
  const isContinuation = typeof continuation === 'string' && continuation !== '';
  if (!isContinuation && query.trim() === '') {
    throw new Error('fetchSearchPage requires a query');
  }

  const url = new URL(SEARCH_PATH, options.pageOrigin ?? innertubeOrigin());
  url.searchParams.set('prettyPrint', 'false');

  const body = isContinuation
    ? { context: innertubeContext(), continuation }
    : { context: innertubeContext(), query };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) throw new SearchFetchError(response.status);

    const data: unknown = await response.json();
    const visitor = getPath(data, ['responseContext', 'visitorData']);
    if (typeof visitor === 'string' && visitor) setVisitorData(visitor);
    return parseSearchResponse(data);
  } finally {
    clearTimeout(timer);
  }
}

/** Stable key shared by the parser and UI for deduping and ordering items. */
export function searchItemKey(item: SearchItem): string {
  if (item.kind === 'channel') return `channel:${item.channelId}`;
  if (item.kind === 'playlist') return `playlist:${item.playlistId}`;
  return `video:${item.videoId}`;
}

/** Keeps only items not seen in this UI run and marks them as seen. */
export function takeUnseenSearchItems(
  items: readonly SearchItem[],
  seen: Set<string>,
): SearchItem[] {
  const unseen: SearchItem[] = [];
  for (const item of items) {
    const key = searchItemKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    unseen.push(item);
  }
  return unseen;
}

/** Parses a page-1 or continuation search response into result items. */
export function parseSearchResponse(data: unknown): SearchPage {
  const items: SearchItem[] = [];
  const indexByKey = new Map<string, number>();
  const unknownModuleKeys = new Set<string>();

  for (const section of resultSections(data)) {
    for (const item of parseSection(section, unknownModuleKeys)) {
      const key = searchItemKey(item);

      const existingIndex = indexByKey.get(key);
      if (existingIndex !== undefined) {
        // The same video can appear inside a Shorts shelf and as a direct
        // result. Prefer the video card: it carries duration, channel, and
        // download data the Shorts lockup does not.
        const existing = items[existingIndex];
        if (existing?.kind === 'short' && item.kind === 'video') {
          items[existingIndex] = item;
        }
        continue;
      }

      indexByKey.set(key, items.length);
      items.push(item);
    }
  }

  const page: SearchPage = { items, continuation: findContinuation(data) };
  if (unknownModuleKeys.size > 0) {
    page.unknownRenderers = [...unknownModuleKeys];
    for (const key of unknownModuleKeys) {
      if (warnedUnknownModules.has(key)) continue;
      warnedUnknownModules.add(key);
      console.warn(`Screener: unrecognized search module "${key}"`);
    }
  }
  return page;
}

/**
 * Returns the top-level result containers: the first page's section list and
 * every continuation page's appended items.
 */
function resultSections(data: unknown): unknown[] {
  const sections: unknown[] = [];

  const primary =
    getPath(data, [
      'contents',
      'twoColumnSearchResultsRenderer',
      'primaryContents',
      'sectionListRenderer',
      'contents',
    ]) ?? getPath(data, ['contents', 'sectionListRenderer', 'contents']);
  if (Array.isArray(primary)) sections.push(...primary);

  const commands = getPath(data, ['onResponseReceivedCommands']);
  if (Array.isArray(commands)) {
    for (const command of commands) {
      const appended =
        getPath(command, ['appendContinuationItemsAction', 'continuationItems']) ??
        getPath(command, ['reloadContinuationItemsCommand', 'continuationItems']);
      if (Array.isArray(appended)) sections.push(...appended);
    }
  }

  return sections;
}

/** Extracts items from one section, ignoring known non-result modules. */
function parseSection(section: unknown, unknownModuleKeys: Set<string>): SearchItem[] {
  const items: SearchItem[] = [];

  const itemSection = getPath(section, ['itemSectionRenderer', 'contents']);
  if (Array.isArray(itemSection)) {
    for (const entry of itemSection) items.push(...parseEntry(entry, unknownModuleKeys));
    return items;
  }

  // Shorts shelves occasionally sit directly in the section list.
  return parseEntry(section, unknownModuleKeys);
}

/** Converts one result entry into items, recording unknown renderer keys. */
function parseEntry(entry: unknown, unknownModuleKeys: Set<string>): SearchItem[] {
  if (!isRecord(entry)) return [];

  const video = parseVideo(entry.videoRenderer);
  if (video) return [video];

  const channel = parseChannel(entry.channelRenderer);
  if (channel) return [channel];

  const playlist = parsePlaylist(entry.lockupViewModel);
  if (playlist) return [playlist];

  if (entry.gridShelfViewModel !== undefined) {
    return parseShortsShelf(entry.gridShelfViewModel, unknownModuleKeys);
  }

  recordUnknownModules(entry, unknownModuleKeys);
  return [];
}

/** Records unknown renderer/view-model keys for drift diagnostics. */
function recordUnknownModules(entry: unknown, unknownModuleKeys: Set<string>): void {
  if (!isRecord(entry)) return;
  for (const key of Object.keys(entry)) {
    if (!/Renderer$|ViewModel$/.test(key)) continue;
    if (ignoredModuleKeys.has(key) || handledResultModuleKeys.has(key)) continue;
    unknownModuleKeys.add(key);
  }
}

/** Parses a videoRenderer and its menu-based actions. */
function parseVideo(renderer: unknown): SearchVideo | null {
  if (!isRecord(renderer)) return null;

  const videoId = nonEmptyString(renderer.videoId);
  if (!videoId || !VIDEO_ID_RE.test(videoId)) return null;

  const thumbnail = extractThumbnailUrl(renderer.thumbnail);
  const channelThumbnail = extractThumbnailUrl(
    getPath(renderer, ['channelThumbnailSupportedRenderers', 'channelThumbnailWithLinkRenderer', 'thumbnail']),
  );
  const viewCount = extractText(renderer.viewCountText);
  const publishedTime = extractText(renderer.publishedTimeText);
  const duration = extractText(renderer.lengthText);
  const queueCommand = findQueueCommand(renderer, videoId);
  const downloadEndpoint = findDownloadEndpoint(renderer, videoId);
  const shareEndpoint = findShareEndpoint(renderer, videoId);
  const description = videoDescription(renderer);
  const channelVerified = hasVerifiedOwnerBadge(renderer.ownerBadges);

  return {
    kind: 'video',
    videoId,
    title: extractText(renderer.title) || 'Untitled video',
    channel:
      extractText(renderer.ownerText) || extractText(renderer.longBylineText) || '',
    ...(thumbnail ? { thumbnailUrl: thumbnail } : {}),
    ...(channelThumbnail ? { channelThumbnailUrl: channelThumbnail } : {}),
    ...(viewCount ? { viewCount } : {}),
    ...(publishedTime ? { publishedTime } : {}),
    ...(duration ? { duration } : {}),
    ...(description ? { description } : {}),
    ...(channelVerified ? { channelVerified: true } : {}),
    ...(queueCommand ? { queueCommand } : {}),
    ...(downloadEndpoint ? { downloadEndpoint } : {}),
    ...(shareEndpoint ? { shareEndpoint } : {}),
  };
}

/** Returns a videoRenderer's menu items when present. */
function videoMenuItems(renderer: Record<string, unknown>): unknown[] | undefined {
  const items = getPath(renderer, ['menu', 'menuRenderer', 'items']);
  return Array.isArray(items) ? items : undefined;
}

/** Finds a validated queue action in a `signalServiceEndpoint` command. */
function findQueueInEndpoint(
  endpoint: unknown,
  videoId: string,
): QueueCommand | undefined {
  const actions = getPath(endpoint, ['signalServiceEndpoint', 'actions']);
  if (!Array.isArray(actions)) return undefined;

  for (const action of actions) {
    if (isQueueCommandFor(action, videoId)) return action;
  }
  return undefined;
}

/** Finds the "Add to queue" action in a videoRenderer's menu. */
function findQueueCommand(
  renderer: Record<string, unknown>,
  videoId: string,
): QueueCommand | undefined {
  const items = videoMenuItems(renderer);
  if (!items) return undefined;

  for (const item of items) {
    const endpoint = getPath(item, ['menuServiceItemRenderer', 'serviceEndpoint']);
    const found = findQueueInEndpoint(endpoint, videoId);
    if (found) return found;
  }
  return undefined;
}

/** Parses a playlist lockup. Courses and other collection types are skipped. */
function parsePlaylist(lockup: unknown): SearchPlaylist | null {
  if (!isRecord(lockup)) return null;
  if (nonEmptyString(lockup.contentType) !== 'LOCKUP_CONTENT_TYPE_PLAYLIST') return null;

  const playlistId = nonEmptyString(lockup.contentId);
  if (!playlistId) return null;

  const title =
    nonEmptyString(getPath(lockup, ['metadata', 'lockupMetadataViewModel', 'title', 'content'])) ??
    'Untitled playlist';
  const thumbnail = urlFromSources(
    getPath(lockup, [
      'contentImage',
      'collectionThumbnailViewModel',
      'primaryThumbnail',
      'thumbnailViewModel',
      'image',
      'sources',
    ]),
  );
  const channel = playlistChannel(lockup);
  const videoCount = playlistVideoCount(lockup);
  const description = playlistDescription(lockup);
  const channelVerified = playlistVerified(lockup);

  return {
    kind: 'playlist',
    playlistId,
    title,
    channel,
    ...(videoCount ? { videoCount } : {}),
    ...(thumbnail ? { thumbnailUrl: thumbnail } : {}),
    ...(description ? { description } : {}),
    ...(channelVerified ? { channelVerified: true } : {}),
  };
}

/** Returns the byline rows, or all non-description rows for legacy layouts. */
function playlistBylineCandidateRows(lockup: Record<string, unknown>): unknown[] {
  const rows = playlistMetadataRows(lockup);
  const bylineRows = rows.filter((row) => playlistRowContentType(row) === METADATA_ROW_BYLINE);
  return bylineRows.length > 0
    ? bylineRows
    : rows.filter((row) => playlistRowContentType(row) !== METADATA_ROW_DESCRIPTION);
}

/** Reads the playlist/channel byline, preferring the typed byline metadata row. */
function playlistChannel(lockup: Record<string, unknown>): string {
  const candidateRows = playlistBylineCandidateRows(lockup);
  for (const row of candidateRows) {
    for (const part of playlistRowParts(row)) {
      const text = playlistPartText(part);
      if (!text) continue;
      if (/^playlist$/i.test(text)) continue;
      if (PLAYLIST_COUNT_RE.test(text)) continue;
      return text;
    }
  }
  return '';
}

/** Reads the localized "44 videos" count from badges or non-description metadata rows. */
function playlistVideoCount(lockup: Record<string, unknown>): string | undefined {
  const badge = playlistBadgeText(lockup);
  if (badge && /video/i.test(badge)) return badge;

  // Some layouts put the count in the metadata rows instead of a badge.
  return playlistMetadataTexts(lockup).find((text) => PLAYLIST_COUNT_RE.test(text));
}

/** Returns a playlist lockup's structured metadata rows. */
function playlistMetadataRows(lockup: Record<string, unknown>): unknown[] {
  const rows = getPath(lockup, [
    'metadata',
    'lockupMetadataViewModel',
    'metadata',
    'contentMetadataViewModel',
    'metadataRows',
  ]);
  return Array.isArray(rows) ? rows : [];
}

/** Reads metadata parts from a row, including extension-nested layouts. */
function playlistRowParts(row: unknown): unknown[] {
  const direct = getPath(row, ['metadataParts']);
  if (Array.isArray(direct)) return direct;
  const nested = getPath(row, ['lockupContentMetadataRowExtension', 'metadataParts']);
  return Array.isArray(nested) ? nested : [];
}

/** Reads the typed content kind of a structured metadata row. */
function playlistRowContentType(row: unknown): string | undefined {
  return nonEmptyString(getPath(row, ['lockupContentMetadataRowExtension', 'contentType']));
}

/** Reads the text content of one playlist metadata part. */
function playlistPartText(part: unknown): string {
  const content = nonEmptyString(getPath(part, ['text', 'content']))?.trim();
  if (content) return content;
  return extractText(getPath(part, ['text']));
}

/** Flattens non-description playlist metadata rows into plain text values. */
function playlistMetadataTexts(lockup: Record<string, unknown>): string[] {
  const texts: string[] = [];
  for (const row of playlistMetadataRows(lockup)) {
    if (playlistRowContentType(row) === METADATA_ROW_DESCRIPTION) continue;
    for (const part of playlistRowParts(row)) {
      const text = playlistPartText(part);
      if (text) texts.push(text);
    }
  }
  return texts;
}

/** Reads the explicit description row of a playlist lockup, if present. */
function playlistDescription(lockup: Record<string, unknown>): string | undefined {
  for (const row of playlistMetadataRows(lockup)) {
    if (playlistRowContentType(row) !== METADATA_ROW_DESCRIPTION) continue;
    const description = playlistRowParts(row)
      .map(playlistPartText)
      .filter(Boolean)
      .join(' ')
      .trim();
    if (description) return description;
  }
  return undefined;
}

/** Detects a verified-check icon on a playlist metadata part. */
function metadataPartVerified(part: unknown): boolean {
  const icon = getPath(part, ['icon']) ?? getPath(part, ['text', 'icon']);
  if (!isRecord(icon)) return false;
  if (isVerifiedLabel(nonEmptyString(icon.accessibilityLabel))) return true;
  if (isVerifiedLabel(nonEmptyString(getPath(icon, ['accessibilityData', 'label'])))) return true;
  return nonEmptyString(icon.name) === 'CHECK_CIRCLE_FILLED';
}

/** True when a playlist's byline/channel metadata part is verified. */
function playlistVerified(lockup: Record<string, unknown>): boolean {
  for (const row of playlistBylineCandidateRows(lockup)) {
    for (const part of playlistRowParts(row)) {
      if (metadataPartVerified(part)) return true;
    }
  }
  return false;
}

/** Reads the first thumbnail badge text (usually the video count). */
function playlistBadgeText(lockup: Record<string, unknown>): string | undefined {
  const overlays = getPath(lockup, [
    'contentImage',
    'collectionThumbnailViewModel',
    'primaryThumbnail',
    'thumbnailViewModel',
    'overlays',
  ]);
  if (!Array.isArray(overlays)) return undefined;

  for (const overlay of overlays) {
    const badges = getPath(overlay, ['thumbnailOverlayBadgeViewModel', 'thumbnailBadges']);
    if (!Array.isArray(badges)) continue;
    for (const badge of badges) {
      const text = nonEmptyString(getPath(badge, ['thumbnailBadgeViewModel', 'text']));
      if (text) return text;
    }
  }
  return undefined;
}

/** Parses a channelRenderer. */
function parseChannel(renderer: unknown): SearchChannel | null {
  if (!isRecord(renderer)) return null;

  const channelId =
    nonEmptyString(renderer.channelId) ??
    nonEmptyString(getPath(renderer, ['navigationEndpoint', 'browseEndpoint', 'browseId']));
  if (!channelId) return null;

  const thumbnail = extractThumbnailUrl(renderer.thumbnail);
  const statsTexts = [
    extractText(renderer.subscriberCountText),
    extractText(renderer.videoCountText),
  ].filter(Boolean);
  const statChunks = splitTextChunks(statsTexts);
  const subscriberCount = statChunks.find((text) => /subscriber/i.test(text));
  const videoCount = statChunks.find(
    (text) => /video/i.test(text) && text !== subscriberCount,
  );
  const handleTexts = splitTextChunks([
    ...statsTexts,
    extractText(renderer.shortBylineText),
    extractText(renderer.longBylineText),
  ]);
  const handle =
    channelHandleFromTexts(handleTexts) ??
    channelHandleFromCanonicalUrl(
      getPath(renderer, ['navigationEndpoint', 'browseEndpoint', 'canonicalBaseUrl']),
    );
  const description = extractText(renderer.descriptionSnippet) || undefined;
  const channelVerified = hasVerifiedOwnerBadge(renderer.ownerBadges);

  return {
    kind: 'channel',
    channelId,
    name: extractText(renderer.title) || 'Unknown channel',
    ...(thumbnail ? { thumbnailUrl: thumbnail } : {}),
    ...(handle ? { handle } : {}),
    ...(subscriberCount ? { subscriberCount } : {}),
    ...(videoCount ? { videoCount } : {}),
    ...(description ? { description } : {}),
    ...(channelVerified ? { channelVerified: true } : {}),
  };
}

/** Splits combined stat/byline strings on YouTube's bullet separators. */
function splitTextChunks(texts: string[]): string[] {
  return texts
    .flatMap((text) => text.split(/[\u00b7\u2022]/))
    .map((chunk) => chunk.trim())
    .filter(Boolean);
}

/** Reads a channel handle from the first text chunk that starts with "@". */
function channelHandleFromTexts(texts: string[]): string | undefined {
  return texts.find((text) => text.startsWith('@'));
}

/** Reads "@handle" from a canonical "/@handle" channel URL. */
function channelHandleFromCanonicalUrl(value: unknown): string | undefined {
  const url = nonEmptyString(value);
  if (!url || !url.startsWith('/@')) return undefined;
  return url.slice(1);
}

/** Parses a Shorts lockup, including stats and sheet-menu actions. */
function parseShort(lockup: unknown): SearchShort | null {
  if (!isRecord(lockup)) return null;

  const reel = getPath(lockup, ['onTap', 'innertubeCommand', 'reelWatchEndpoint']);
  const reelId = nonEmptyString(getPath(reel, ['videoId']));
  const videoId =
    reelId && VIDEO_ID_RE.test(reelId)
      ? reelId
      : shortIdFromEntity(nonEmptyString(lockup.entityId));
  if (!videoId) return null;

  const thumbnail =
    urlFromSources(getPath(lockup, ['thumbnailViewModel', 'image', 'sources'])) ??
    extractThumbnailUrl(getPath(reel, ['thumbnail']));
  const stats = shortStats(lockup);
  const queueCommand = findShortQueueCommand(lockup, videoId);
  const feedbackCommand = findShortFeedbackCommand(lockup);

  return {
    kind: 'short',
    videoId,
    title:
      nonEmptyString(getPath(lockup, ['overlayMetadata', 'primaryText', 'content'])) ??
      shortTitleFromAccessibility(nonEmptyString(lockup.accessibilityText)) ??
      'Short',
    ...(thumbnail ? { thumbnailUrl: thumbnail } : {}),
    ...stats,
    ...(queueCommand ? { queueCommand } : {}),
    ...(feedbackCommand ? { feedbackCommand } : {}),
  };
}

/** Reads the "1.1M views · 2d ago" row from a Shorts lockup. */
function shortStats(lockup: Record<string, unknown>): {
  viewCount?: string;
  publishedTime?: string;
} {
  const parts = getPath(lockup, ['overlayMetadata', 'secondRow', 'metadataParts']);
  if (!Array.isArray(parts)) return {};

  const texts = parts
    .map((part) => nonEmptyString(getPath(part, ['text', 'content'])))
    .filter((text): text is string => !!text);
  // YouTube has used both separators, and may split the stats into parts.
  const chunks = texts
    .join(' \u00b7 ')
    .split(/[\u00b7\u2022]/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  const viewCount = chunks.find((chunk) => /view/i.test(chunk));
  const publishedTime = chunks.find((chunk) => !/view/i.test(chunk));
  return {
    ...(viewCount ? { viewCount } : {}),
    ...(publishedTime ? { publishedTime } : {}),
  };
}

/** Rows in a Short's overflow sheet. */
function shortSheetItems(lockup: Record<string, unknown>): unknown[] {
  const items = getPath(lockup, [
    'menuOnTap',
    'innertubeCommand',
    'showSheetCommand',
    'panelLoadingStrategy',
    'inlineContent',
    'sheetViewModel',
    'content',
    'listViewModel',
    'listItems',
  ]);
  return Array.isArray(items) ? items : [];
}

/** Finds the queue action in a Short's sheet menu. */
function findShortQueueCommand(
  lockup: Record<string, unknown>,
  videoId: string,
): QueueCommand | undefined {
  for (const item of shortSheetItems(lockup)) {
    const command = getPath(item, [
      'listItemViewModel',
      'rendererContext',
      'commandContext',
      'onTap',
      'innertubeCommand',
    ]);
    const found = findQueueInEndpoint(command, videoId);
    if (found) return found;
  }
  return undefined;
}

/** Finds the native "Send feedback" action in a Short's sheet menu. */
function findShortFeedbackCommand(
  lockup: Record<string, unknown>,
): FeedbackCommand | undefined {
  for (const item of shortSheetItems(lockup)) {
    const command = getPath(item, [
      'listItemViewModel',
      'rendererContext',
      'commandContext',
      'onTap',
      'innertubeCommand',
    ]);
    if (isFeedbackCommand(command)) return command;
  }
  return undefined;
}

/** Finds the menu's share serviceEndpoint for a video. */
function findShareEndpoint(
  renderer: Record<string, unknown>,
  videoId: string,
): ShareEndpoint | undefined {
  const items = videoMenuItems(renderer);
  if (!items) return undefined;

  for (const item of items) {
    const endpoint = getPath(item, ['menuServiceItemRenderer', 'serviceEndpoint']);
    if (isShareEndpointFor(endpoint, videoId)) return endpoint;
  }
  return undefined;
}

/** Finds the menu's download action for a video. */
function findDownloadEndpoint(
  renderer: Record<string, unknown>,
  videoId: string,
): DownloadEndpoint | undefined {
  const items = videoMenuItems(renderer);
  if (!items) return undefined;

  for (const item of items) {
    const endpoint = getPath(item, ['menuServiceItemDownloadRenderer', 'serviceEndpoint']);
    if (isDownloadEndpointFor(endpoint, videoId)) return endpoint;
  }
  return undefined;
}

/** Parses every Short in one gridShelfViewModel and reports unknown child shapes. */
function parseShortsShelf(shelf: unknown, unknownModuleKeys: Set<string>): SearchShort[] {
  const contents = getPath(shelf, ['contents']);
  if (!Array.isArray(contents)) return [];

  const shorts: SearchShort[] = [];
  for (const entry of contents) {
    const short = parseShort(getPath(entry, ['shortsLockupViewModel']));
    if (short) shorts.push(short);
    else recordUnknownModules(entry, unknownModuleKeys);
  }
  return shorts;
}

/**
 * Keeps the last `continuationItemRenderer` token. It can sit directly in the
 * section list or as the final entry of an item section, depending on layout.
 */
function findContinuation(data: unknown): string | undefined {
  let token: string | undefined;

  const visit = (node: unknown): void => {
    const candidate = nonEmptyString(
      getPath(node, [
        'continuationItemRenderer',
        'continuationEndpoint',
        'continuationCommand',
        'token',
      ]),
    );
    if (candidate) token = candidate;
  };

  for (const section of resultSections(data)) {
    visit(section);
    const itemSection = getPath(section, ['itemSectionRenderer', 'contents']);
    if (Array.isArray(itemSection)) {
      for (const entry of itemSection) visit(entry);
    }
  }

  return token;
}

/** Extracts the 11-character video id from a Shorts entityId. */
function shortIdFromEntity(entityId: string | undefined): string | undefined {
  if (!entityId) return undefined;
  const candidate = entityId.slice(-11);
  return VIDEO_ID_RE.test(candidate) ? candidate : undefined;
}

/** Strips the stats suffix from "Title, 1.1M views, 2d ago - play Short". */
function shortTitleFromAccessibility(text: string | undefined): string | undefined {
  const title = text
    ?.replace(/,\s*[\d.,]+\s*(?:[KMB]|million|billion|thousand)?\s*views?.*$/i, '')
    .replace(/\s+-\s+play Short$/i, '')
    .trim();
  return title ? title : undefined;
}

/** Reads the description snippet from detailed metadata or the fallback field. */
function videoDescription(renderer: Record<string, unknown>): string | undefined {
  const snippets = renderer.detailedMetadataSnippets;
  if (Array.isArray(snippets)) {
    const detailed = extractText(getPath(snippets[0], ['snippetText']));
    if (detailed) return detailed;
  }
  return extractText(renderer.descriptionSnippet) || undefined;
}

/** True when a badge label/tooltip is the Verified marker. */
function isVerifiedLabel(value: string | undefined): boolean {
  return value !== undefined && value.trim().toLowerCase() === 'verified';
}

/** Detects a verified metadata badge on a video or channel renderer. */
function hasVerifiedOwnerBadge(ownerBadges: unknown): boolean {
  if (!Array.isArray(ownerBadges)) return false;
  for (const badge of ownerBadges) {
    const renderer = getPath(badge, ['metadataBadgeRenderer']);
    if (!isRecord(renderer)) continue;
    if (nonEmptyString(renderer.style) === 'BADGE_STYLE_TYPE_VERIFIED') return true;
    if (isVerifiedLabel(nonEmptyString(renderer.tooltip))) return true;
    if (isVerifiedLabel(nonEmptyString(getPath(renderer, ['accessibilityData', 'label'])))) {
      return true;
    }
    if (isVerifiedLabel(nonEmptyString(renderer.accessibilityLabel))) return true;
  }
  return false;
}

/** Reads `simpleText` or the concatenated `runs` used by search renderers. */
function extractText(value: unknown): string {
  if (!isRecord(value)) return '';

  const simple = nonEmptyString(value.simpleText);
  if (simple) return simple.trim();

  const runs = value.runs;
  if (!Array.isArray(runs)) return '';

  return runs
    .map((run) => (isRecord(run) ? nonEmptyString(run.text) ?? '' : ''))
    .join('')
    .trim();
}

/** Picks the largest thumbnail URL from a thumbnail wrapper. */
function extractThumbnailUrl(value: unknown): string | undefined {
  return urlFromSources(getPath(value, ['thumbnails']));
}

/** Picks the last usable URL from an image-sources array. */
function urlFromSources(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;

  for (let i = value.length - 1; i >= 0; i--) {
    const url = nonEmptyString(getPath(value[i], ['url']));
    if (url) return url.startsWith('//') ? `https:${url}` : url;
  }
  return undefined;
}
