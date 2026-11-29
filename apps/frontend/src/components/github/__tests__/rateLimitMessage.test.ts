import { describe, expect, it } from 'vitest';
import { rateLimitMessage } from '../format';

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

describe('rateLimitMessage', () => {
  it('turns the reset time into a local clock', () => {
    const iso = '2026-11-29T10:42:00Z';
    expect(rateLimitMessage(`api error 403: rate limit exceeded; resets at ${iso}`)).toBe(
      `GitHub's hourly request limit is used up. Try again after ${hhmm(Date.parse(iso))}.`,
    );
  });

  it('adds retry-after seconds to now', () => {
    const now = Date.parse('2026-11-29T10:00:00Z');
    expect(rateLimitMessage('api error 429: rate limit exceeded; retry after 60s', now)).toBe(
      `GitHub asked Arc to slow down for a moment. Try again after ${hhmm(now + 60_000)}.`,
    );
  });

  it('ignores other errors', () => {
    expect(rateLimitMessage('api error 422: Validation failed')).toBeNull();
    expect(rateLimitMessage('rate limit exceeded; resets at nonsense')).toBeNull();
  });
});
