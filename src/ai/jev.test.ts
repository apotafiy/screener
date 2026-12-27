import { afterEach, describe, expect, it, vi } from 'vitest';
import { DESCRIPTION_MAX_CHARS } from '../youtube';
import { PresetId, ProviderKind } from '../types';
import type { ProviderConfig, Schedule, VideoMetadata } from '../types';
import { buildQuestions, buildState, jev, TAGS_MAX_CHARS, toDecision } from './jev';
import type { NoulAnswer } from './jev';

const cfg: ProviderConfig = {
  kind: ProviderKind.Jev,
  presetId: PresetId.TypeSafe,
  baseUrl: 'https://api.typesafe.ai/v1/systemone',
  model: 'jev-latest',
  timeoutMs: 5000,
};

function sched(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: 's1',
    name: 'Test',
    enabled: true,
    days: [1],
    startMinutes: 480,
    endMinutes: 1020,
    allowCriteria: 'coding tutorials',
    blockCriteria: 'gaming',
    allowKeywords: [],
    blockKeywords: [],
    ...overrides,
  };
}

const meta: VideoMetadata = { title: 'Test Title', channel: 'TestChannel' };

function noul(v: number): NoulAnswer {
  return { type: 'noul', noul: v };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('buildState', () => {
  it('includes base context and optional cleaned fields', () => {
    expect(buildState(meta)).toEqual({ title: 'Test Title', channel: 'TestChannel' });
    expect(buildState({ ...meta, description: '  desc  ' })).toEqual({
      title: 'Test Title',
      channel: 'TestChannel',
      description: 'desc',
    });
    expect(buildState({ ...meta, description: '   ' })).not.toHaveProperty('description');
    expect(buildState({
      ...meta,
      tags: ['Minecraft', 'Gameplay'],
      category: 'Gaming',
    })).toEqual({
      title: 'Test Title',
      channel: 'TestChannel',
      tags: 'minecraft, gameplay',
      category: 'Gaming',
    });
    expect(buildState({ ...meta, tags: [], category: '   ' })).toEqual({
      title: 'Test Title',
      channel: 'TestChannel',
    });
  });

  it.each<[string, VideoMetadata, string | undefined]>([
    ['lowercases, trims, and de-duplicates tags', { ...meta, tags: ['Minecraft', 'minecraft', ' Gameplay '] }, 'minecraft, gameplay'],
    ['drops tags already present in title, channel, or description', { title: 'Minecraft Hardcore', channel: 'GamerDude', description: 'Survival tips', tags: ['minecraft', 'gamerdude', 'survival', 'gameplay'] }, 'gameplay'],
    ['does not treat a tag as present inside a longer word', { title: 'Code review', channel: '', tags: ['cod'] }, 'cod'],
    ['matches accented tags across unicode normalization forms', { title: 'Cafe\u0301', channel: '', tags: ['café'] }, undefined],
  ])('tags: %s', (_label, videoMeta, expectedTags) => {
    const state = buildState(videoMeta);
    if (expectedTags === undefined) expect(state).not.toHaveProperty('tags');
    else expect(state.tags).toBe(expectedTags);
  });

  it('keeps or drops punctuation tags based on whole-tag presence', () => {
    expect(buildState({ title: 'C programming', channel: '', tags: ['c++'] }).tags).toBe('c++');
    expect(buildState({ title: 'Learn C++ today', channel: '', tags: ['c++'] })).not.toHaveProperty('tags');
  });

  it('caps tag characters without splitting or dropping later fitting tags', () => {
    const whole = ['a', 'b', 'c', 'd', 'e', 'f'].map((c) => c.repeat(100));
    const fullTag = 'a'.repeat(TAGS_MAX_CHARS);
    const oversized = 'x'.repeat(TAGS_MAX_CHARS + 1);

    expect(buildState({ ...meta, tags: whole }).tags).toBe(whole.slice(0, 4).join(', '));
    expect(buildState({ ...meta, tags: [fullTag, 'b'] }).tags).toBe(fullTag);
    expect(buildState({ ...meta, tags: [oversized, 'short'] }).tags).toBe('short');
    expect(buildState({ ...meta, tags: [oversized] })).not.toHaveProperty('tags');
  });

  it('keeps at most 15 tags', () => {
    const tags = Array.from({ length: 20 }, (_, i) => `tag${i}`);
    expect(buildState({ ...meta, tags }).tags).toBe(tags.slice(0, 15).join(', '));
  });

  it.each<[string, string, string]>([
    ['cleans links and blank lines', '  Summary https://example.com/x  \n\n\nLinks www.example.com/y\nSecond line  ', 'Summary\nLinks\nSecond line'],
    ['cleans before applying the cap', `${'https://example.com/x '.repeat(100)}MEANINGFUL`, 'MEANINGFUL'],
  ])('description: %s', (_label, description, expected) => {
    expect(buildState({ ...meta, description }).description).toBe(expected);
  });

  it('caps the description at send time', () => {
    const state = buildState({ ...meta, description: 'd'.repeat(DESCRIPTION_MAX_CHARS + 500) });
    expect(state.description).toHaveLength(DESCRIPTION_MAX_CHARS);
  });
});

describe('buildQuestions', () => {
  it('builds noul questions with criteria in instructions', () => {
    const questions = buildQuestions(sched());
    expect(Object.keys(questions).sort()).toEqual(['matches_allow', 'matches_block']);
    expect(questions.matches_block).toEqual({
      type: 'noul',
      instructions: expect.stringContaining('BLOCK criteria'),
    });
    expect(questions.matches_block!.instructions).toContain('gaming');
    expect(questions.matches_allow).toEqual({
      type: 'noul',
      instructions: expect.stringContaining('ALLOW criteria'),
    });
    expect(questions.matches_allow!.instructions).toContain('coding tutorials');
  });

  it('omits questions for empty criteria', () => {
    expect(Object.keys(buildQuestions(sched({ allowCriteria: '' })))).toEqual(['matches_block']);
    expect(Object.keys(buildQuestions(sched({ blockCriteria: '' })))).toEqual(['matches_allow']);
    expect(buildQuestions(sched({ allowCriteria: '', blockCriteria: '' }))).toEqual({});
  });
});

describe('toDecision', () => {
  it('maps only present criteria into decision fields', () => {
    const answers = { matches_block: noul(0.98), matches_allow: noul(0.2) };
    expect(toDecision(sched(), answers)).toEqual({ matchesBlock: 0.98, matchesAllow: 0.2 });
    expect(toDecision(sched({ allowCriteria: '' }), { matches_block: noul(0.1) })).toEqual({
      matchesBlock: 0.1,
    });
    expect(toDecision(sched({ blockCriteria: '' }), { matches_allow: noul(0.9) })).toEqual({
      matchesAllow: 0.9,
    });
    expect(toDecision(sched({ allowCriteria: '', blockCriteria: '' }), {})).toEqual({});
  });

  it.each<[string, Record<string, NoulAnswer>, string]>([
    ['missing block answer', { matches_allow: noul(1) }, 'missing or invalid answer for "matches_block"'],
    ['non-noul answer', { matches_block: { type: 'choice' } as unknown as NoulAnswer, matches_allow: noul(1) }, 'missing or invalid answer for "matches_block"'],
    ['out-of-range noul', { matches_block: { type: 'noul', noul: 2 }, matches_allow: noul(1) }, 'invalid noul value for "matches_block"'],
    ['string noul', { matches_block: { type: 'noul', noul: '0.9' } as unknown as NoulAnswer, matches_allow: noul(1) }, 'invalid noul value for "matches_block"'],
  ])('throws on %s', (_label, answers, message) => {
    expect(() => toDecision(sched(), answers)).toThrow(message);
  });
});

describe('jev adapter', () => {
  it('posts state and questions and maps answers', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          model: 'jev-1.13.0',
          answers: { matches_block: { type: 'noul', noul: 0.98 }, matches_allow: { type: 'noul', noul: 0.2 } },
          usage: { input_tokens: 50 },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await jev.call(cfg, 'key', sched(), meta, new AbortController().signal);
    expect(result).toEqual({ matchesBlock: 0.98, matchesAllow: 0.2 });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.typesafe.ai/v1/systemone');
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer key');
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.model).toBe('jev-latest');
    expect(body.questions.matches_block.type).toBe('noul');
    expect(body.state.title).toBe('Test Title');
  });

  it('returns an empty decision without a network call when criteria are empty', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
    const result = await jev.call(
      cfg,
      'key',
      sched({ allowCriteria: '', blockCriteria: '' }),
      meta,
      new AbortController().signal,
    );
    expect(result).toEqual({});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each<[string, Response, string]>([
    ['non-ok response', new Response('bad', { status: 401 }), 'Jev error 401: bad'],
    ['missing answers', new Response(JSON.stringify({}), { status: 200 }), 'no answers'],
  ])('throws on %s', async (_label, response, message) => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => response));
    await expect(
      jev.call(cfg, 'key', sched(), meta, new AbortController().signal),
    ).rejects.toThrow(message);
  });
});
