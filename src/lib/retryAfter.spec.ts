import { describe, it, expect } from 'vitest';
import { parseRetryAfterMs } from './retryAfter.js';

const NOW = Date.parse('2026-10-23T12:00:00Z');

describe('parseRetryAfterMs', () => {
  it('reads delta-seconds', () => {
    expect(parseRetryAfterMs('120', NOW)).toBe(120_000);
  });

  it('reads an HTTP date relative to now', () => {
    expect(parseRetryAfterMs('Fri, 23 Oct 2026 12:01:30 GMT', NOW)).toBe(90_000);
  });

  it('is undefined when absent or unparseable', () => {
    expect(parseRetryAfterMs(undefined, NOW)).toBeUndefined();
    expect(parseRetryAfterMs(null, NOW)).toBeUndefined();
    expect(parseRetryAfterMs('  ', NOW)).toBeUndefined();
    expect(parseRetryAfterMs('soon', NOW)).toBeUndefined();
  });
});
