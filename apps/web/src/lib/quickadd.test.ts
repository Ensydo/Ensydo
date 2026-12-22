import { describe, expect, it } from 'vitest';
import { parseQuickAdd, reading } from './quickadd';

describe('how the app reads dates', () => {
  it('takes the day first everywhere but where the month comes first', () => {
    expect(reading('en', 'en-US').dayFirst).toBe(false);
    expect(reading('en', 'en').dayFirst).toBe(false);
    expect(reading('en', 'en-GB').dayFirst).toBe(true);
    expect(reading('en', 'en-AU').dayFirst).toBe(true);
    expect(reading('de', 'de').dayFirst).toBe(true);
    expect(reading('de', 'de-AT').dayFirst).toBe(true);
  });

  it('reads a slashed date in the region’s order', () => {
    // Sunday, 15 November 2026
    const now = new Date(2026, 10, 15, 10, 0);
    expect(parseQuickAdd('dentist 10/12', now, reading('en', 'en-US')).when?.date).toBe(
      '2027-10-12',
    );
    expect(parseQuickAdd('dentist 10/12', now, reading('en', 'en-GB')).when?.date).toBe(
      '2026-12-10',
    );
  });
});
