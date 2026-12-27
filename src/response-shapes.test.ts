import { describe, expect, it } from 'vitest';
import { MessageType, Verdict, VerdictSource } from './types';
import { judgementResponse } from './outcome';

describe('judgementResponse', () => {
  it('wraps the final judgement with its type and video id', () => {
    const judgement = {
      verdict: Verdict.Block,
      source: VerdictSource.Ai,
      lowConfidence: true,
    };

    expect(
      judgementResponse(MessageType.CheckResult, 'abcdefghijk', judgement),
    ).toEqual({
      type: MessageType.CheckResult,
      videoId: 'abcdefghijk',
      judgement,
    });
  });
});
