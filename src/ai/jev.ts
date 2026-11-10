import type { Adapter, NoulDecision, Schedule, VideoMetadata } from '../types';
import { prepareDescription } from '../youtube';

interface NoulQuestion {
  type: 'noul';
  instructions: string;
}

export interface NoulAnswer {
  type: 'noul';
  noul?: number;
}

interface DecideResponse {
  answers?: Record<string, NoulAnswer>;
}

/** Maximum tag characters sent to the decision model. */
export const TAGS_MAX_CHARS = 500;

/** Maximum number of tags sent to the decision model. */
export const TAGS_MAX_COUNT = 15;

function isWordChar(ch: string): boolean {
  return ch !== '' && /[\p{L}\p{N}]/u.test(ch);
}

/** True when `tag` appears as a whole phrase in `haystack` (both normalized). */
function appearsIn(haystack: string, tag: string): boolean {
  for (let i = haystack.indexOf(tag); i !== -1; i = haystack.indexOf(tag, i + 1)) {
    if (!isWordChar(haystack[i - 1] ?? '') && !isWordChar(haystack[i + tag.length] ?? '')) {
      return true;
    }
  }
  return false;
}

function normalizeText(text: string): string {
  return text.normalize('NFC').toLowerCase();
}

/**
 * Selects tags the rest of the context does not already contain. Tags are
 * lowercased and de-duplicated, tags repeated in `context` are dropped, and
 * the result is capped by both count and characters without splitting a tag.
 */
function fitTags(tags: string[], context: string, maxChars: number, maxCount: number): string {
  const haystack = normalizeText(context);
  let joined = '';
  let count = 0;
  for (const tag of new Set(tags.map((t) => normalizeText(t).trim()))) {
    if (tag === '') continue;
    if (count >= maxCount) break;
    if (appearsIn(haystack, tag)) continue;
    const next = joined ? `${joined}, ${tag}` : tag;
    if (next.length > maxChars) continue;
    joined = next;
    count++;
  }
  return joined;
}

/**
 * Builds the Jev `state`: only the video context the decision needs. The
 * criteria live in the question instructions so each question is
 * self-contained, matching the rule ordering.
 */
export function buildState(meta: VideoMetadata): Record<string, string> {
  // Clean and cap here too: metadata can arrive from a stale content script
  // built against an older limit, or without extraction-time cleanup.
  const description = meta.description ? prepareDescription(meta.description) : '';
  const state: Record<string, string> = { title: meta.title, channel: meta.channel };
  if (description) {
    state.description = description;
  }
  if (meta.tags && meta.tags.length > 0) {
    const tags = fitTags(
      meta.tags,
      [meta.title, meta.channel, description].join('\n'),
      TAGS_MAX_CHARS,
      TAGS_MAX_COUNT,
    );
    if (tags) state.tags = tags;
  }
  if (meta.category && meta.category.trim() !== '') {
    state.category = meta.category.trim();
  }
  return state;
}

/**
 * Maps the allow/block rules onto `noul` questions. The verdict rules are
 * applied in code (see decisions.verdictFromNouls), not by the model.
 */
export function buildQuestions(schedule: Schedule): Record<string, NoulQuestion> {
  const questions: Record<string, NoulQuestion> = {};
  const block = schedule.blockCriteria.trim();
  if (block) {
    questions.matches_block = {
      type: 'noul',
      instructions: `Does the video match the following BLOCK criteria? "${block}"`,
    };
  }
  const allow = schedule.allowCriteria.trim();
  if (allow) {
    questions.matches_allow = {
      type: 'noul',
      instructions: `Does the video clearly match the following ALLOW criteria? "${allow}"`,
    };
  }
  return questions;
}

function readNoul(answers: Record<string, NoulAnswer>, key: string): number {
  const a = answers[key];
  if (!a || a.type !== 'noul') { // TODO why would there ever be case where this isn't noul?!?!
    throw new Error(`Jev error: missing or invalid answer for "${key}"`);
  }
  const n = a.noul;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1) {
    throw new Error(`Jev error: invalid noul value for "${key}"`);
  }
  return n;
}

/**
 * Maps the answers back into a NoulDecision, keyed by the same questions.
 * Missing answers throw so the caller treats the request as a failure and
 * retries / falls back, rather than guessing.
 */
export function toDecision(schedule: Schedule, answers: Record<string, NoulAnswer>): NoulDecision {
  const decision: NoulDecision = {};
  if (schedule.blockCriteria.trim()) decision.matchesBlock = readNoul(answers, 'matches_block');
  if (schedule.allowCriteria.trim()) decision.matchesAllow = readNoul(answers, 'matches_allow');
  return decision;
}

/**
 * Jev (TypeSafe) decision-model adapter. Sends a single request carrying the
 * typed questions above and maps the calibrated answers back into a
 * NoulDecision. Jev returns no free text.
 *
 * `config.baseUrl` is the full endpoint URL (e.g.
 * https://api.typesafe.ai/v1/systemone or
 * https://openrouter.ai/api/alpha/decisions) — presets fill it in.
 */
export const jev: Adapter = {
  async call(config, apiKey, schedule, meta, signal) {
    const questions = buildQuestions(schedule);
    if (Object.keys(questions).length === 0) {
      return {};
    }

    const res = await fetch(config.baseUrl, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey.trim() ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: config.model,
        state: buildState(meta),
        questions,
      }),
    });
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 300);
      throw new Error(`Jev error ${res.status}: ${body}`);
    }

    const json = (await res.json()) as DecideResponse;
    if (!json.answers) {
      throw new Error('Jev error: response has no answers');
    }
    return toDecision(schedule, json.answers);
  },
};
