export enum ProviderKind {
  Jev = 'jev',
  Mock = 'mock',
}

export enum PresetId {
  OpenRouterJev = 'openrouter-jev',
  TypeSafe = 'typesafe',
  Mock = 'mock',
}

export enum MessageType {
  Check = 'CHECK',
  ScreenVideo = 'SCREEN_VIDEO',
  QueueVideo = 'QUEUE_VIDEO',
  DownloadVideo = 'DOWNLOAD_VIDEO',
  SendFeedback = 'SEND_FEEDBACK',
  ReportVideo = 'REPORT_VIDEO',
  ShareVideo = 'SHARE_VIDEO',
  ScrapeMetadata = 'SCRAPE_METADATA',
  ScrapeDescription = 'SCRAPE_DESCRIPTION',
  PlayerMetadata = 'PLAYER_METADATA',
  TempBypass = 'TEMP_BYPASS',
  Ping = 'PING',
  ExtensionStatus = 'EXTENSION_STATUS',
  TestCriteria = 'TEST_CRITERIA',
  CheckResult = 'CHECK_RESULT',
  ScreenVideoResult = 'SCREEN_VIDEO_RESULT',
  QueueVideoResult = 'QUEUE_VIDEO_RESULT',
  DownloadVideoResult = 'DOWNLOAD_VIDEO_RESULT',
  SendFeedbackResult = 'SEND_FEEDBACK_RESULT',
  ReportVideoResult = 'REPORT_VIDEO_RESULT',
  ShareVideoResult = 'SHARE_VIDEO_RESULT',
  ExtensionStatusResult = 'EXTENSION_STATUS_RESULT',
  ScrapeResult = 'SCRAPE_RESULT',
  DescriptionResult = 'DESCRIPTION_RESULT',
  PlayerMetadataResult = 'PLAYER_METADATA_RESULT',
}

export interface ProviderConfig {
  kind: ProviderKind;
  presetId: PresetId;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

export interface Schedule {
  id: string;
  name: string;
  enabled: boolean;
  /** 0=Sun .. 6=Sat, the day the window STARTS */
  days: number[];
  /** 0..1439, minutes since local midnight */
  startMinutes: number;
  /** end <= start means the window spans midnight into the next day */
  endMinutes: number;
  allowCriteria: string;
  blockCriteria: string;
  allowKeywords: string[];
  blockKeywords: string[];
}

export interface Settings {
  /** Version not used currently but maybe be helpful later */
  version: 1;
  provider: ProviderConfig;
  fallbackProvider?: ProviderConfig;
  /** Whether the block overlay offers the "Watch anyway" bypass. Defaults to true. */
  allowTempBypass?: boolean;
  /** How aggressively to block. Global. Defaults to 'medium'. */
  strictness?: Strictness;
  /** array order = precedence when schedules overlap */
  schedules: Schedule[];
}

export enum Strictness {
  Low = 'low',
  Medium = 'medium',
  High = 'high',
}

export enum Verdict {
  Allow = 'allow',
  Block = 'block',
}

/**
 * A decision model's calibrated answers for the two content-filter questions.
 * A field is present exactly when the matching criteria were non-empty, so
 * presence itself records which questions were asked.
 */
export interface NoulDecision {
  /** Calibrated P(video matches the BLOCK criteria). */
  matchesBlock?: number;
  /** Calibrated P(video clearly matches the ALLOW criteria). */
  matchesAllow?: number;
}

export enum VerdictSource {
  Keyword = 'keyword',
  Ai = 'ai',
  Cache = 'cache',
  Error = 'error',
  Bypass = 'bypass',
  Empty = 'empty',
  Dormant = 'dormant',
}

/** Contexts that can produce a decision. */
export enum EvaluationSource {
  Watch = 'watch',
  Test = 'test',
  Search = 'search',
  Trending = 'trending',
  Subscriptions = 'subscriptions',
}

export interface VideoMetadata {
  title: string;
  channel: string;
  description?: string;
  /** Uploader tags (videoDetails.keywords), the best source of game/brand names. */
  tags?: string[];
  /** YouTube category, e.g. Gaming, Film & Animation. */
  category?: string;
}

export interface Judgement {
  verdict: Verdict;
  reason?: string;
  source: VerdictSource;
  /** Optional because we don't always have a schedule (i.e. dormant verdict) */
  scheduleName?: string;
  scheduleId?: string;
  error?: string;
  warning?: string;
  viaFallback?: boolean;
  /** Set when the backup provider produced this result. */
  primaryError?: string;
  /** Stable id of the schedule window this decision was made under. */
  scheduleInstanceKey?: string;
  /** True when this block is only a close call against the allow criteria. */
  lowConfidence?: boolean;
  nouls?: NoulDecision;
}

/**
 * The selected outcome of one check: the response-relevant projection of a
 * per-schedule Judgement, without audit-only fields.
 */
export interface FinalJudgement {
  verdict: Verdict;
  source: VerdictSource;
  reason?: string;
  scheduleName?: string;
  error?: string;
  warning?: string;
  viaFallback?: boolean;
  /** True when the block is only a close call against the allow criteria. */
  lowConfidence?: boolean;
}

/** Shared shape for service-worker responses carrying a final judgement. */
export interface JudgementResponse<T extends MessageType = MessageType> {
  type: T;
  videoId: string;
  judgement: FinalJudgement;
}

/** Shared shape for page-action responses that report success or failure. */
export interface ActionResultResponse<T extends MessageType = MessageType> {
  type: T;
  ok: boolean;
  reason?: string;
}

export interface CacheEntry {
  videoId: string;
  criteriaHash: string;
  nouls: NoulDecision;
  /**
   * True when the decision was made without a description. Missing values are
   * treated as thin so older session entries remain safe to defer.
   */
  thinMetadata?: boolean;
}

export interface TempAllow {
  scheduleId: string;
  windowEndTs: number;
}

/** Blocked-video counts across local calendar periods. */
export interface BlockedStatsSummary {
  today: number;
  /** Monday-start week, including today. */
  week: number;
  /** Month-to-date. */
  month: number;
  allTime: number;
}

export interface LogEntry {
  timestamp: number;
  videoId: string;
  title: string;
  /** Which surface produced this decision. Missing on older rows. */
  surface?: EvaluationSource;
  /** Which schedule made this decision, when one was involved. */
  scheduleId?: string;
  scheduleName?: string;
  verdict: Verdict;
  reason?: string;
  source: VerdictSource;
  error?: string;
  viaFallback?: boolean;
  /** Strictness setting in effect when this decision was made. */
  strictness?: Strictness;
  /** True when the block was only a close call against the allow criteria. */
  lowConfidence?: boolean;
  nouls?: NoulDecision;
}

export type CheckRequest = { type: MessageType.Check; videoId: string };
export type ScreenVideoRequest = {
  type: MessageType.ScreenVideo;
  videoId: string;
  surface: EvaluationSource;
};
/**
 * Content script -> service worker: run YouTube's own add-to-queue command in
 * the page's main world. The command is the exact `addToPlaylistCommand` action
 * from the search response, including its playback configuration.
 */
export type QueueVideoRequest = {
  type: MessageType.QueueVideo;
  videoId: string;
  command: unknown;
};

/** Result of running the add-to-queue page action. */
export type QueueVideoResponse = ActionResultResponse<MessageType.QueueVideoResult>;

/**
 * Content script -> service worker: run YouTube's own download action for a
 * video. The endpoint is the exact `serviceEndpoint` from the search response.
 */
export type DownloadVideoRequest = {
  type: MessageType.DownloadVideo;
  videoId: string;
  endpoint: unknown;
};

/** Result of running the download page action. */
export type DownloadVideoResponse = ActionResultResponse<MessageType.DownloadVideoResult>;

/**
 * Content script -> service worker: open YouTube's feedback flow for a Short.
 */
export type SendFeedbackRequest = {
  type: MessageType.SendFeedback;
  videoId: string;
  command: unknown;
};

/** Result of opening the feedback flow. */
export type SendFeedbackResponse = ActionResultResponse<MessageType.SendFeedbackResult>;

/**
 * Content script -> service worker: open YouTube's abuse-report panel for a
 * video. The endpoint is fetched on demand from watch data.
 */
export type ReportVideoRequest = {
  type: MessageType.ReportVideo;
  videoId: string;
  endpoint: unknown;
};

/** Result of opening the report panel. */
export type ReportVideoResponse = ActionResultResponse<MessageType.ReportVideoResult>;

/**
 * Content script -> service worker: open YouTube's native share panel for a
 * video using the exact serviceEndpoint from the search response.
 */
export type ShareVideoRequest = {
  type: MessageType.ShareVideo;
  videoId: string;
  endpoint: unknown;
};

/** Result of opening the share panel. */
export type ShareVideoResponse = ActionResultResponse<MessageType.ShareVideoResult>;

export type MetadataRequest = { type: MessageType.ScrapeMetadata };
export type DescriptionRequest = { type: MessageType.ScrapeDescription };
/** Service worker -> content script: fetch player metadata from the page origin. */
export type PlayerMetadataRequest = { type: MessageType.PlayerMetadata; videoId: string };
/** Messages sent from the service worker to a content script. */
export type ContentRequest = MetadataRequest | DescriptionRequest | PlayerMetadataRequest;
export type TempBypassRequest = {
  type: MessageType.TempBypass;
  videoId: string;
  /** True when the overlay offered the bypass for a close-call block. */
  closeCall?: boolean;
};
export type PingRequest = { type: MessageType.Ping };
export type ExtensionStatusRequest = { type: MessageType.ExtensionStatus };
export type TestCriteriaRequest = {
  type: MessageType.TestCriteria;
  schedule: Schedule;
  videoId: string;
};

/** Messages sent from the content script (require sender.tab.id). */
export type TabRequest =
  | CheckRequest
  | ScreenVideoRequest
  | QueueVideoRequest
  | DownloadVideoRequest
  | SendFeedbackRequest
  | ReportVideoRequest
  | ShareVideoRequest
  | TempBypassRequest;

/** Messages sent from extension pages (options/popup). */
export type ExtensionRequest = ExtensionStatusRequest | TestCriteriaRequest;

/** Valid from either context. */
export type AnyRequest = TabRequest | ExtensionRequest | PingRequest;

/** Watch-page check result, including bypass eligibility for the overlay. */
export type CheckResponse = JudgementResponse<MessageType.CheckResult> & {
  /** Whether the block overlay should offer the "Watch anyway" bypass. */
  canBypass?: boolean;
  /** True when the bypass is offered despite the global setting, for a close call. */
  bypassOverride?: boolean;
};

/** Feed-card screening result; carries the full final judgement. */
export type ScreenVideoResponse = JudgementResponse<MessageType.ScreenVideoResult>;


export interface ActiveScheduleStatus {
  id: string;
  name: string;
  /** Epoch ms when this schedule's current window closes. */
  windowEndTs: number;
}

export interface ExtensionStatusResponse {
  type: MessageType.ExtensionStatusResult;
  /** Every schedule active now, in list order. */
  schedules: ActiveScheduleStatus[];
  blockedStats: BlockedStatsSummary;
}

export interface MetadataScrapeResponse {
  type: MessageType.ScrapeResult;
  title: string;
  channel: string;
}

export interface PlayerMetadataResponse {
  type: MessageType.PlayerMetadataResult;
  metadata: VideoMetadata | null;
}

export interface DescriptionScrapeResponse {
  type: MessageType.DescriptionResult;
  description: string;
}

export interface TempBypassResponse {
  ok: boolean;
}

export interface TestCriteriaResponse {
  verdict: Verdict;
  reason?: string;
  nouls?: NoulDecision;
  source: VerdictSource;
  error?: string;
  warning?: string;
  viaFallback?: boolean;
  /** Resolved from the pasted link, for display. */
  title?: string;
  channel?: string;
}

export interface Adapter {
  call(
    config: ProviderConfig,
    apiKey: string,
    schedule: Schedule,
    meta: VideoMetadata,
    signal: AbortSignal,
  ): Promise<NoulDecision>;
}
