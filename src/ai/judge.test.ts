import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderKind, PresetId } from '../types';
import type { ProviderConfig, Schedule, VideoMetadata } from '../types';
import { judge } from './judge';
import type { JudgeResult } from './judge';

const primaryCfg: ProviderConfig = {
  kind: ProviderKind.Jev,
  presetId: PresetId.TypeSafe,
  baseUrl: 'https://primary.example.com/v1/systemone',
  model: 'primary-model',
  timeoutMs: 5000,
};

const fallbackCfg: ProviderConfig = {
  kind: ProviderKind.Jev,
  presetId: PresetId.TypeSafe,
  baseUrl: 'https://fallback.example.com/v1/systemone',
  model: 'fallback-model',
  timeoutMs: 5000,
};

const schedule: Schedule = {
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
};

const meta: VideoMetadata = { title: 'Test Title', channel: 'TestChannel' };

function okResponse(blockNoul = 0.1, allowNoul = 0.9) {
  return new Response(
    JSON.stringify({
      answers: {
        matches_block: { type: 'noul', noul: blockNoul },
        matches_allow: { type: 'noul', noul: allowNoul },
      },
    }),
    { status: 200 },
  );
}

function errorResponse(status: number) {
  return new Response('rate limited', { status });
}

async function runJudge(
  primary: ProviderConfig,
  apiKey: string,
  fallback?: ProviderConfig,
  fallbackKey = '',
): Promise<JudgeResult> {
  const pending = judge(primary, apiKey, fallback, fallbackKey, schedule, meta);
  await vi.runAllTimersAsync();
  return pending;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('judge', () => {
  it('returns primary nouls on first success without calling fallback', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (!url.includes('primary')) throw new Error('fallback should not be called');
      return okResponse(0.9, 0.1);
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await runJudge(primaryCfg, 'key', fallbackCfg, 'fk');
    expect(result.decision).toEqual({ matchesBlock: 0.9, matchesAllow: 0.1 });
    expect(result.usedFallback).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toContain('primary');
  });

  it('retries primary on failure then succeeds', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls++;
      if (calls === 1) throw new Error('timeout');
      return okResponse();
    }));

    const result = await runJudge(primaryCfg, 'key');
    expect(result.decision?.matchesAllow).toBe(0.9);
    expect(calls).toBe(2);
  });

  it('returns an error after all retries with no fallback configured', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('network down');
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await runJudge(primaryCfg, 'key');
    expect(result.decision).toBeNull();
    expect(result.error).toBe('network down');
    expect(result.usedFallback).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('retries primary before falling back and succeeds', async () => {
    let primaryAttempts = 0;
    let fallbackCalls = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('primary')) {
        primaryAttempts++;
        throw new Error('primary down');
      }
      if (url.includes('fallback')) {
        fallbackCalls++;
        return okResponse();
      }
      throw new Error('unexpected');
    }));

    const result = await runJudge(primaryCfg, 'pk', fallbackCfg, 'fk');
    expect(primaryAttempts).toBe(3);
    expect(fallbackCalls).toBe(1);
    expect(result.usedFallback).toBe(true);
    expect(result.primaryError).toContain('primary down');
    expect(result.decision?.matchesAllow).toBe(0.9);
  });

  it('returns a combined error when both providers fail', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('primary')) throw new Error('primary down');
      if (url.includes('fallback')) return errorResponse(429);
      throw new Error('unexpected');
    }));

    const result = await runJudge(primaryCfg, 'pk', fallbackCfg, 'fk');
    expect(result.decision).toBeNull();
    expect(result.error).toContain('primary: primary down');
    expect(result.error).toContain('backup:');
    expect(result.usedFallback).toBe(true);
  });
});
