import type {
  CheckResponse,
  AnyRequest,
  ExtensionStatusResponse,
  FinalJudgement,
  Judgement,
  ProviderConfig,
  Schedule,
  Settings,
  VideoMetadata,
  TestCriteriaResponse,
  MetadataRequest,
  DescriptionRequest,
  PlayerMetadataRequest,
  MetadataScrapeResponse,
  DescriptionScrapeResponse,
  PlayerMetadataResponse,
  ScreenVideoResponse,
  NoulDecision,
} from '../types';
import { EvaluationSource, MessageType, Strictness, Verdict, VerdictSource } from '../types';
import { Semaphore } from '../semaphore';
import { loadSettings, loadApiKey, loadFallbackApiKey } from '../storage';
import {
  findActiveSchedules,
  localDateKey,
  scheduleInstanceKey,
  unbypassedSchedules,
} from '../schedule';
import { matchList } from '../matcher';
import { criteriaHash, cacheGet, cachePut, findCached, preloadCache, type CacheHit } from '../cache';
import { presetById } from '../defaults';
import { judge } from '../ai/judge';
import { isCloseCallBlock, verdictFromNouls } from '../ai/decisions';
import {
  fallbackDecisions,
  finalizeJudgement,
  judgementFromCache,
  judgementResponse,
} from '../outcome';
import { fetchMetadataFromWatchPage, prepareDescription } from '../youtube';
import { loadBlockedSummary, recordBlocked } from '../stats';
import { addTempAllows, loadTempAllows, saveTempAllows, pruneTempAllows } from '../temp-allows';
import { withLock } from '../mutex';
import { handlePageActionMessage } from './page-actions';
import { recordScreeningAudit, shouldCountSearchBlock } from './screening-audit';
import { logStartupStats } from './startup-stats';
import { parseEvaluationSurface } from '../evaluation-surface';

const FALLBACK_NOTICE_KEY = 'fallbackNotices';
const BADGE_ALARM = 'badge-tick';

// Warm the persistent verdict cache while the worker handles its first event,
// so cache hits do not pay for reading and parsing it. Then publish diagnostics.
void preloadCache().then(logStartupStats);

enum MetadataSource {
  Player = 'player',
  Watch = 'watch',
  Dom = 'DOM',
  None = 'none',
}

const SCREENING_METADATA_CONCURRENCY = 4;
const SCREENING_AI_CONCURRENCY = 3;

const screeningMetadataLimiter = new Semaphore(SCREENING_METADATA_CONCURRENCY);
const screeningAiLimiter = new Semaphore(SCREENING_AI_CONCURRENCY);

// ---------------------------------------------------------------------------
// temp allows (earned bypasses, scoped to a schedule window)
// ---------------------------------------------------------------------------

interface FallbackNotice {
  scheduleId: string;
  /** Local start date of the schedule window instance. */
  scheduleInstanceKey: string;
}

/** Loads per-schedule fallback-warning notices. */
async function loadFallbackNotices(): Promise<Record<string, FallbackNotice>> {
  const raw = await chrome.storage.session.get(FALLBACK_NOTICE_KEY);
  const v = raw[FALLBACK_NOTICE_KEY];
  return typeof v === 'object' && v !== null ? (v as Record<string, FallbackNotice>) : {};
}

/** Persists fallback-warning notices for the current schedule instances. */
async function saveFallbackNotices(notices: Record<string, FallbackNotice>): Promise<void> {
  await chrome.storage.session.set({ [FALLBACK_NOTICE_KEY]: notices });
}

/** Returns true once per schedule instance for the fallback toast. */
async function shouldShowFallbackToast(
  scheduleId: string,
  scheduleInstanceKey: string,
): Promise<boolean> {
  return withLock(async () => {
    const notices = await loadFallbackNotices();
    const existing = notices[scheduleId];
    if (existing && existing.scheduleInstanceKey === scheduleInstanceKey) return false;
    notices[scheduleId] = { scheduleId, scheduleInstanceKey };
    await saveFallbackNotices(notices);
    return true;
  });
}

/** Drops fallback notices older than the prior day. */
async function pruneFallbackNotices(now: number): Promise<void> {
  await withLock(async () => {
    const notices = await loadFallbackNotices();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    // Keep yesterday too: a window spanning midnight still belongs to it.
    const cutoff = localDateKey(yesterday.getTime());
    let changed = false;
    for (const [id, n] of Object.entries(notices)) {
      if (typeof n.scheduleInstanceKey !== 'string' || n.scheduleInstanceKey < cutoff) {
        delete notices[id];
        changed = true;
      }
    }
    if (changed) await saveFallbackNotices(notices);
  });
}

// ---------------------------------------------------------------------------
// metadata resolution
// ---------------------------------------------------------------------------

/** Scrapes title and channel from the open tab as a last resort. */
async function scrapeTitleChannelFromTab(tabId: number): Promise<VideoMetadata | null> {
  try {
    const res = await chrome.tabs.sendMessage<MetadataRequest, MetadataScrapeResponse>(tabId, { type: MessageType.ScrapeMetadata });
    if (res && typeof res.title === 'string' && typeof res.channel === 'string') {
      return { title: res.title, channel: res.channel };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Asks the content script for Innertube player metadata. The service worker
 * cannot make this POST itself: browsers add `Origin: chrome-extension://<id>`
 * to cross-origin POSTs, and YouTube rejects that origin with 403. A content
 * script fetch runs with the YouTube page origin, which the endpoint accepts.
 * If no content script is available or it returns nothing, evaluate() falls
 * back to the watch page, then to the DOM.
 */
async function requestPlayerMetadataFromTab(
  tabId: number,
  videoId: string,
): Promise<VideoMetadata | null> {
  try {
    const res = await chrome.tabs.sendMessage<PlayerMetadataRequest, PlayerMetadataResponse>(
      tabId,
      { type: MessageType.PlayerMetadata, videoId },
    );
    const metadata = res?.metadata;
    if (metadata && (metadata.title || metadata.channel)) return metadata;
    return null;
  } catch {
    return null;
  }
}

/** Scrapes the expanded description from the open tab. */
async function scrapeDescriptionFromTab(tabId: number): Promise<string | undefined> {
  try {
    const res = await chrome.tabs.sendMessage<DescriptionRequest, DescriptionScrapeResponse>(tabId, { type: MessageType.ScrapeDescription });
    if (res && typeof res.description === 'string') {
      const description = prepareDescription(res.description);
      if (description) return description;
    }
  } catch {
    // ignore
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// decision pipeline
// ---------------------------------------------------------------------------

interface Evaluation {
  /** One entry per schedule, in evaluation order. Stops at first block/error. */
  decisions: Judgement[];
  metadata: VideoMetadata | null;
}

interface EvaluateOptions {
  source: EvaluationSource;
  /** Search surfaces must not scrape the results page as if it were a video. */
  shouldTabScrape?: boolean;
  metadataLimiter?: Semaphore;
  aiLimiter?: Semaphore;
}

/** Returns the user-facing label for a provider config. */
function providerLabel(config: ProviderConfig): string {
  return presetById(config.presetId).label;
}

/** Formats a video id with its title when available. */
function videoLabel(videoId: string, title?: string): string {
  return title ? `${videoId} "${title}"` : videoId;
}

interface Decision {
  judgement: Judgement;
  nouls?: NoulDecision;
  primaryError?: string;
}

/**
 * Keyword match, empty-criteria allow, or the decision-model call. No cache,
 * log, or toast — side effects live with the callers.
 */
async function decide(
  schedule: Schedule,
  meta: VideoMetadata,
  settings: Settings,
  aiLimiter?: Semaphore,
): Promise<Decision> {
  const scheduleRef = { scheduleName: schedule.name, scheduleId: schedule.id };

  const block = matchList(schedule.blockKeywords, meta);
  if (block.matched) {
    return {
      judgement: {
        verdict: Verdict.Block,
        reason: `matches blocked keyword: ${block.entry}`,
        source: VerdictSource.Keyword,
        ...scheduleRef,
      },
    };
  }

  const allow = matchList(schedule.allowKeywords, meta);
  if (allow.matched) {
    return {
      judgement: {
        verdict: Verdict.Allow,
        reason: `matches allowed keyword: ${allow.entry}`,
        source: VerdictSource.Keyword,
        ...scheduleRef,
      },
    };
  }

  if (!schedule.allowCriteria.trim() && !schedule.blockCriteria.trim()) {
    return { judgement: { verdict: Verdict.Allow, source: VerdictSource.Empty, ...scheduleRef } };
  }

  const apiKey = await loadApiKey();
  const fallbackKey = settings.fallbackProvider ? await loadFallbackApiKey() : '';
  /** Runs the judge call behind the optional search-screening limiter. */
  const runJudge = () => judge(
    settings.provider, apiKey,
    settings.fallbackProvider, fallbackKey,
    schedule, meta,
  );
  const result = aiLimiter ? await aiLimiter.run(runJudge) : await runJudge();

  if (!result.decision) {
    return {
      judgement: {
        verdict: Verdict.Allow,
        source: VerdictSource.Error,
        error: result.error ?? 'AI call failed',
        ...scheduleRef,
      },
    };
  }

  const strictness = settings.strictness ?? Strictness.Medium;
  const verdict = verdictFromNouls(result.decision, strictness);
  const judgement: Judgement = {
    verdict,
    source: VerdictSource.Ai,
    viaFallback: result.usedFallback,
    ...scheduleRef,
    ...(verdict === Verdict.Block && isCloseCallBlock(result.decision, strictness)
      ? { lowConfidence: true }
      : {}),
  };
  return {
    nouls: result.decision,
    primaryError: result.primaryError,
    judgement,
  };
}

/** Evaluates all active schedules for one video, stopping at the first block/error. */
async function evaluate(
  videoId: string,
  tabId: number,
  settings: Settings,
  options: EvaluateOptions,
): Promise<Evaluation> {
  const source = options.source;
  let logSubject = videoId;
  /** Emits a consistently prefixed evaluation log. */
  const log = (event: string, detail?: string): void => {
    if (detail) console.info(`Screener: [${source}] ${logSubject} ${event}`, detail);
    else console.info(`Screener: [${source}] ${logSubject} ${event}`);
  };

  const now = Date.now();
  const active = findActiveSchedules(settings.schedules, now);
  const strictness = settings.strictness ?? Strictness.Medium;

  log('evaluating');
  if (active.length === 0) {
    log('no active schedules');
    return { decisions: [], metadata: null };
  }
  log(`active schedules: ${active.map(({ schedule }) => schedule.name).join(', ')}`);

  // A schedule with a live earned bypass is skipped; the rest still apply.
  const allows = await loadTempAllows();
  const pending = unbypassedSchedules(active, allows[videoId] ?? [], now);
  const pendingIds = new Set(pending.map(({ schedule }) => schedule.id));
  const decisions: Judgement[] = [];

  let metadata: VideoMetadata | null = null;
  let metadataSource: MetadataSource = MetadataSource.None;
  /** Snapshots the current evaluation state. */
  const buildResult = (): Evaluation => ({ decisions, metadata });

  // The metadata path is shared by live checks and search screening. Search
  // surfaces disable the open-tab scrape because the tab is a results page, not
  // a video page; a failed fetch there should fail open instead of using the
  // wrong page's title/channel.
  const loadMetadata = async (): Promise<VideoMetadata | null> => {
    let loaded = await requestPlayerMetadataFromTab(tabId, videoId);
    if (loaded) {
      metadataSource = MetadataSource.Player;
    } else {
      console.warn(`Screener: player metadata unavailable for ${videoId}; using watch page`);
      loaded = await fetchMetadataFromWatchPage(videoId);
      if (loaded) metadataSource = MetadataSource.Watch;
    }

    if (!loaded?.title && !loaded?.channel) {
      if (options.shouldTabScrape === false) {
        console.warn(`Screener: search metadata unavailable for ${videoId}`);
        return null;
      }
      console.warn(`Screener: watch page metadata unavailable for ${videoId}; scraping the open tab`);
      loaded = await scrapeTitleChannelFromTab(tabId);
      if (loaded) metadataSource = MetadataSource.Dom;
    }
    if (!loaded) return null;

    // Description fallback from the open tab when the fetched metadata had none.
    if (!loaded.description && options.shouldTabScrape !== false) {
      const description = await scrapeDescriptionFromTab(tabId);
      if (description) {
        console.info(`Screener: filled missing description for ${videoId} from the open tab`);
        loaded.description = description;
      }
    }
    return loaded;
  };

  // Every active schedule must allow. Stop on the first block or error. Each
  // schedule appends one decision so the log records bypasses and cache hits,
  // not just the final verdict.
  for (const { schedule } of active) {
    const instanceKey = scheduleInstanceKey(schedule, now);
    if (!pendingIds.has(schedule.id)) {
      log(`schedule "${schedule.name}" bypass`);
      decisions.push({
        verdict: Verdict.Allow,
        source: VerdictSource.Bypass,
        scheduleName: schedule.name,
        scheduleId: schedule.id,
        scheduleInstanceKey: instanceKey,
      });
      continue;
    }

    const primaryHash = criteriaHash(schedule, settings.provider);
    const fallbackProvider = settings.fallbackProvider;
    const fallbackHash = fallbackProvider ? criteriaHash(schedule, fallbackProvider) : undefined;

    // cache — primary slot first, then the fallback slot when it differs.
    const hit = await findCached(videoId, primaryHash, fallbackHash);
    // Watch checks can fill a missing description from the open tab. A search
    // check cannot, so do not let a thin search entry skip a richer watch check.
    const canAddDescription = options.shouldTabScrape !== false;
    const deferredHit = hit && canAddDescription && hit.entry.thinMetadata !== false
      ? hit
      : null;

    /** Applies a cache hit to this schedule and records its audit context. */
    const applyCacheHit = (cacheHit: CacheHit): Judgement => {
      const judgement = judgementFromCache(
        cacheHit.entry,
        schedule,
        instanceKey,
        strictness,
        cacheHit.viaFallback,
      );
      decisions.push(judgement);
      log(`schedule "${schedule.name}" -> ${judgement.verdict} (cache)`);
      return judgement;
    };

    // A thin primary entry must not shadow a richer fallback entry. The thin
    // primary stays available to search checks, which cannot add a description.
    if (deferredHit && !deferredHit.viaFallback && fallbackHash && fallbackHash !== primaryHash) {
      const fallbackHit = await cacheGet(videoId, fallbackHash);
      if (fallbackHit && fallbackHit.thinMetadata === false) {
        const judgement = applyCacheHit({ entry: fallbackHit, viaFallback: true });
        if (judgement.verdict === Verdict.Block) return buildResult();
        continue;
      }
    }

    if (hit && !deferredHit) {
      const judgement = applyCacheHit(hit);
      if (judgement.verdict === Verdict.Block) return buildResult();
      continue;
    }

    if (!metadata) {
      const loaded = options.metadataLimiter
        ? await options.metadataLimiter.run(loadMetadata)
        : await loadMetadata();
      if (!loaded) {
        if (deferredHit) {
          log(`metadata unavailable; using thin cache entry for "${schedule.name}"`);
          const judgement = applyCacheHit(deferredHit);
          if (judgement.verdict === Verdict.Block) return buildResult();
          continue;
        }
        log('metadata unavailable');
        console.error(`Screener: could not read metadata for ${videoId}`);
        decisions.push({
          verdict: Verdict.Allow,
          source: VerdictSource.Error,
          error: 'Could not read video metadata.',
          scheduleName: schedule.name,
          scheduleId: schedule.id,
          scheduleInstanceKey: instanceKey,
        });
        return buildResult();
      }
      metadata = loaded;
      logSubject = videoLabel(videoId, loaded.title);
      log(`metadata from ${metadataSource}`);
    }

    if (deferredHit && !metadata.description) {
      // The watch page could not add a description either, so the thin entry
      // is still the best evidence available.
      const judgement = applyCacheHit(deferredHit);
      if (judgement.verdict === Verdict.Block) return buildResult();
      continue;
    }
    if (deferredHit) {
      log(`schedule "${schedule.name}" has a thin cache entry; re-evaluating with description`);
    }

    const decision = await decide(schedule, metadata, settings, options.aiLimiter);
    const detail = decision.judgement.lowConfidence
      ? `${decision.judgement.reason ?? ''} (close call)`.trim()
      : decision.judgement.reason ?? decision.judgement.error;
    log(
      `schedule "${schedule.name}" -> ${decision.judgement.verdict} (${decision.judgement.source})`,
      detail,
    );

    if (!decision.nouls) {
      if (decision.judgement.source === VerdictSource.Error) {
        if (deferredHit) {
          // Better to use the last known verdict than to fail open when the
          // provider is unavailable; the console still records the failure.
          log(`AI failed; using thin cache entry for "${schedule.name}"`);
          const judgement = applyCacheHit(deferredHit);
          if (judgement.verdict === Verdict.Block) return buildResult();
          continue;
        }
        console.error('Screener: AI call failed', decision.judgement.error);
        const detail = settings.fallbackProvider
          ? `the ${providerLabel(settings.provider)} API (primary) and the ${providerLabel(settings.fallbackProvider)} API (backup)`
          : `the ${providerLabel(settings.provider)} API`;
        decisions.push({
          ...decision.judgement,
          error: `There was an error calling ${detail}. Full details have been logged in the extension's service worker console (chrome://extensions → Screener → service worker).`,
          scheduleInstanceKey: instanceKey,
        });
        return buildResult();
      }
      decisions.push({ ...decision.judgement, scheduleInstanceKey: instanceKey });
      if (decision.judgement.verdict === Verdict.Block) return buildResult();
      continue;
    }

    const cacheHash = decision.judgement.viaFallback && fallbackHash ? fallbackHash : primaryHash;
    await cachePut(videoId, cacheHash, decision.nouls, !metadata.description);
    decisions.push({
      ...decision.judgement,
      nouls: decision.nouls,
      primaryError: decision.primaryError,
      scheduleInstanceKey: instanceKey,
    });
    if (decision.judgement.verdict === Verdict.Block) return buildResult();
  }

  return buildResult();
}

/** Increments the daily blocked counter once for a completed block. */
async function recordBlockedDecision(final: FinalJudgement): Promise<void> {
  if (final.verdict === Verdict.Block) await recordBlocked();
}

// ---------------------------------------------------------------------------
// badge
// ---------------------------------------------------------------------------

const ICON_PATHS = {
  16: 'icons/icon16.png',
  32: 'icons/icon32.png',
  48: 'icons/icon48.png',
  128: 'icons/icon128.png',
};
const ACTIVE_ICON_PATHS = {
  16: 'icons/icon-active16.png',
  32: 'icons/icon-active32.png',
  48: 'icons/icon-active48.png',
  128: 'icons/icon-active128.png',
};

/** Swaps the toolbar icon to show whether any schedule is active. */
async function updateBadge(): Promise<void> {
  const settings = await loadSettings();
  const active = findActiveSchedules(settings.schedules, Date.now());
  await chrome.action.setIcon({ path: active.length > 0 ? ACTIVE_ICON_PATHS : ICON_PATHS });
}

// ---------------------------------------------------------------------------
// message handling
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message: AnyRequest, sender, sendResponse) => {
  // Route on message type. sender.tab cannot distinguish content-script from
  // extension-page messages, since an options_page opens in a real tab.
  const pageAction = handlePageActionMessage(message, sender, sendResponse);
  if (pageAction !== null) return pageAction;
  if (message.type === MessageType.Check) {
    const tabId = sender.tab?.id;
    if (tabId === undefined) return false;
    handleWatchCheck(message.videoId, tabId)
      .then(sendResponse)
      .catch((e) => sendResponse(failOpenResponse(message.videoId, e)));
    return true;
  }
  if (message.type === MessageType.ScreenVideo) {
    const tabId = sender.tab?.id;
    if (tabId === undefined) return false;
    const surface = parseEvaluationSurface(message.surface, EvaluationSource.Search);
    handleSearchScreening(message.videoId, tabId, surface)
      .then(sendResponse)
      .catch((e) => {
        console.error('Screener: unexpected search screening failure', e);
        sendResponse(
          judgementResponse(MessageType.ScreenVideoResult, message.videoId, {
            verdict: Verdict.Allow,
            source: VerdictSource.Error,
          }),
        );
      });
    return true;
  }
  if (message.type === MessageType.TempBypass) {
    handleTempBypass(message.videoId, message.closeCall === true)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message.type === MessageType.ExtensionStatus) {
    handleExtensionStatus().then(sendResponse);
    return true;
  }
  if (message.type === MessageType.TestCriteria) {
    handleTestCriteria(message.schedule, message.videoId)
      .then(sendResponse)
      .catch((e) =>
        sendResponse({
          verdict: Verdict.Allow,
          source: VerdictSource.Error,
          error: e instanceof Error ? e.message : String(e),
        }),
      );
    return true;
  }
  if (message.type === MessageType.Ping) { // TODO is this used or needed?
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

/** Builds a fail-open response for an unexpected check error. */
function failOpenResponse(videoId: string, e: unknown): CheckResponse {
  return judgementResponse(MessageType.CheckResult, videoId, {
    verdict: Verdict.Allow,
    source: VerdictSource.Error,
    error: e instanceof Error ? e.message : String(e),
  });
}

/**
 * Builds one warning from every schedule that used the backup, not only the
 * schedule whose verdict won. Notices still show once per schedule window.
 */
async function collectFallbackWarning(
  decisions: Judgement[],
  primaryLabel: string,
): Promise<string | undefined> {
  const used = fallbackDecisions(decisions);
  if (used.length === 0) return undefined;

  const names = new Set<string>();
  for (const d of used) {
    console.warn('Screener: primary provider failed, used backup', d.primaryError);
    if (!d.scheduleId || !d.scheduleInstanceKey) continue;
    if (await shouldShowFallbackToast(d.scheduleId, d.scheduleInstanceKey)) {
      names.add(d.scheduleName ?? 'a schedule');
    }
  }
  if (names.size === 0) return undefined;
  return `${primaryLabel} API failed, used backup provider for ${[...names].join(', ')}. Details logged in the extension's service worker console.`;
}

/** Handles a watch-page check and records its outcome. */
async function handleWatchCheck(videoId: string, tabId: number): Promise<CheckResponse> {
  let decisions: Judgement[] = [];
  let meta: VideoMetadata | null = null;
  let primaryLabel: string | undefined;
  let tempBypassEnabled = false;
  let strictness: Strictness | undefined;

  try {
    const settings = await loadSettings();
    tempBypassEnabled = settings.allowTempBypass !== false;
    strictness = settings.strictness ?? Strictness.Medium;
    primaryLabel = providerLabel(settings.provider);
    const result = await evaluate(videoId, tabId, settings, { source: EvaluationSource.Watch });
    decisions = result.decisions;
    meta = result.metadata;
  } catch (e) {
    // Unexpected failure (e.g. storage error) must still fail open.
    console.error('Screener: unexpected error during check', e);
    decisions = [{
      verdict: Verdict.Allow,
      source: VerdictSource.Error,
      error: 'An unexpected error occurred. Full details have been logged in the extension\'s service worker console (chrome://extensions → Screener → service worker).',
    }];
  }

  let warning: string | undefined;
  if (primaryLabel) {
    try {
      warning = await collectFallbackWarning(decisions, primaryLabel);
    } catch (e) {
      console.warn('Screener: failed to build fallback warning', e);
    }
  }
  const final = finalizeJudgement(decisions, warning);
  console.info(
    `Screener: [${EvaluationSource.Watch}] ${videoLabel(videoId, meta?.title)} final=${final.verdict} (${final.source})`,
  );
  // A close-call block keeps the bypass even when the global setting is off;
  // otherwise the setting is authoritative. The content script sends this
  // flag back with the bypass request.
  const bypassOverride =
    !tempBypassEnabled && final.verdict === Verdict.Block && final.lowConfidence === true;
  const canBypass = tempBypassEnabled || bypassOverride;

  // Bookkeeping must never prevent the response from being sent.
  try {
    await recordScreeningAudit({
      videoId,
      surface: EvaluationSource.Watch,
      final,
      decisions,
      metadata: meta,
      strictness,
    });
  } catch (e) {
    console.warn('Screener: failed to record decision log', e);
  }
  try {
    await recordBlockedDecision(final);
  } catch (e) {
    console.warn('Screener: failed to record blocked stat', e);
  }

  return {
    ...judgementResponse(MessageType.CheckResult, videoId, final),
    canBypass,
    ...(bypassOverride ? { bypassOverride: true } : {}),
  };
}

/** Screens one search card and records its outcome. */
async function handleSearchScreening(
  videoId: string,
  tabId: number,
  surface: EvaluationSource,
): Promise<ScreenVideoResponse> {
  try {
    const settings = await loadSettings();
    const strictness = settings.strictness ?? Strictness.Medium;
    const result = await evaluate(videoId, tabId, settings, {
      source: surface,
      shouldTabScrape: false,
      metadataLimiter: screeningMetadataLimiter,
      aiLimiter: screeningAiLimiter,
    });
    const final = finalizeJudgement(result.decisions);
    console.info(
      `Screener: [${surface}] ${videoLabel(videoId, result.metadata?.title)} final=${final.verdict} (${final.source})`,
    );
    try {
      await recordScreeningAudit({
        videoId,
        surface,
        final,
        decisions: result.decisions,
        metadata: result.metadata,
        strictness,
      });
    } catch (e) {
      console.warn('Screener: failed to record decision log', e);
    }
    try {
      if (shouldCountSearchBlock(final)) await recordBlocked();
    } catch (e) {
      console.warn('Screener: failed to record blocked stat', e);
    }
    return judgementResponse(MessageType.ScreenVideoResult, videoId, final);
  } catch (e) {
    console.error(`Screener: [${surface}] ${videoId} screening failed`, e);
    try {
      const error = e instanceof Error ? e.message : String(e);
      await recordScreeningAudit({
        videoId,
        surface,
        final: { verdict: Verdict.Allow, source: VerdictSource.Error },
        decisions: [{ verdict: Verdict.Allow, source: VerdictSource.Error, error }],
        metadata: null,
      });
    } catch (logError) {
      console.warn('Screener: failed to record decision log', logError);
    }
    return {
      type: MessageType.ScreenVideoResult,
      videoId,
      judgement: { verdict: Verdict.Allow, source: VerdictSource.Error },
    };
  }
}

/** Builds the popup status response. */
async function handleExtensionStatus(): Promise<ExtensionStatusResponse> {
  try {
    const settings = await loadSettings();
    const now = Date.now();
    const active = findActiveSchedules(settings.schedules, now);
    const blockedStats = await loadBlockedSummary();
    return {
      type: MessageType.ExtensionStatusResult,
      schedules: active.map(({ schedule, windowEndTs }) => ({
        id: schedule.id,
        name: schedule.name,
        windowEndTs,
      })),
      blockedStats,
    };
  } catch {
    return {
      type: MessageType.ExtensionStatusResult,
      schedules: [],
      blockedStats: { today: 0, week: 0, month: 0, allTime: 0 },
    };
  }
}

/** Evaluates a pasted link against one schedule without logging it. */
async function handleTestCriteria(
  schedule: Schedule,
  videoId: string,
): Promise<TestCriteriaResponse> {
  console.info(`Screener: [${EvaluationSource.Test}] ${videoId} evaluate schedule "${schedule.name}"`);
  const meta = await fetchMetadataFromWatchPage(videoId);
  if (!meta) {
    console.warn(`Screener: [${EvaluationSource.Test}] ${videoId} metadata unavailable`);
    return {
      verdict: Verdict.Allow,
      source: VerdictSource.Error,
      error: 'Could not fetch video metadata for that link.',
    };
  }
  const decision = await decide(schedule, meta, await loadSettings());
  const j = decision.judgement;
  console.info(
    `Screener: [${EvaluationSource.Test}] ${videoLabel(videoId, meta.title)} final=${j.verdict} (${j.source})`,
  );
  return {
    verdict: j.verdict,
    reason: j.source === VerdictSource.Empty ? 'no criteria configured' : j.reason,
    nouls: decision.nouls,
    source: j.source,
    error: j.error,
    warning: j.viaFallback && decision.primaryError
      ? `Primary provider failed (${decision.primaryError}). Used backup provider.`
      : undefined,
    viaFallback: j.viaFallback,
    title: meta.title,
    channel: meta.channel,
  };
}

/** Grants a temporary allow for all schedules active at request time. */
async function handleTempBypass(videoId: string, closeCall: boolean): Promise<void> {
  await withLock(async () => {
    const settings = await loadSettings();
    if (settings.allowTempBypass === false && !closeCall) return;
    const now = Date.now();
    const active = findActiveSchedules(settings.schedules, now);
    if (active.length === 0) return;
    const allows = await loadTempAllows();
    // One wait covers every schedule open right now, each until its own end.
    allows[videoId] = addTempAllows(
      allows[videoId] ?? [],
      active.map(({ schedule, windowEndTs }) => ({ scheduleId: schedule.id, windowEndTs })),
      now,
    );
    await saveTempAllows(allows);
  });
}

// ---------------------------------------------------------------------------
// alarms + lifecycle
// ---------------------------------------------------------------------------

const BADGE_REFRESH_MS = 5_000;

// Alarms are capped at 30 seconds, so keep a short timer for 5-second updates
// while the worker is awake and let the alarm wake it back up if suspended.
chrome.alarms.create(BADGE_ALARM, { periodInMinutes: 0.5 });
setInterval(() => {
  void updateBadge();
}, BADGE_REFRESH_MS);

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === BADGE_ALARM) {
    await updateBadge();
    await pruneTempAllows(Date.now());
    await pruneFallbackNotices(Date.now());
  }
});

chrome.runtime.onInstalled.addListener(async () => {
  await updateBadge();
});

chrome.runtime.onStartup.addListener(async () => {
  await updateBadge();
});

void updateBadge();
