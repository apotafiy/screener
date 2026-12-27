import { describe, expect, it } from 'vitest';
import { isFeedbackCommand } from './feedback';

describe('isFeedbackCommand', () => {
  it('accepts a feedback command', () => {
    expect(
      isFeedbackCommand({
        clickTrackingParams: 'x',
        userFeedbackEndpoint: { additionalDatas: [] },
      }),
    ).toBe(true);
  });

  it('rejects malformed values', () => {
    expect(isFeedbackCommand(null)).toBe(false);
    expect(isFeedbackCommand('feedback')).toBe(false);
    expect(isFeedbackCommand({})).toBe(false);
    expect(isFeedbackCommand({ userFeedbackEndpoint: null })).toBe(false);
  });
});
