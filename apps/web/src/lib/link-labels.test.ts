import { describe, expect, it } from 'vitest';
import { timeLabel } from './dates';
import {
  DEFAULT_EXPIRY,
  EXPIRIES,
  expiresAt,
  expiryLabel,
  onLabel,
  opensLabel,
  shortDate,
} from './link-labels';

describe("a list's read-only link in the share dialog", () => {
  it('offers 1, 7 and 30 days or never, 30 chosen first', () => {
    expect(EXPIRIES.map(expiryLabel)).toEqual(['In 1 day', 'In 7 days', 'In 30 days', 'Never']);
    expect(DEFAULT_EXPIRY).toBe('30');
    const now = Date.UTC(2026, 10, 14, 12);
    expect(expiresAt('1', now)).toBe('2026-11-15T12:00:00.000Z');
    expect(expiresAt('30', now)).toBe('2026-12-14T12:00:00.000Z');
    expect(expiresAt('never', now)).toBeNull();
  });

  it('says when it expires', () => {
    expect(onLabel({ expiresAt: null })).toBe('View only · never expires');
    expect(onLabel({ expiresAt: new Date(new Date().getFullYear(), 11, 14).toISOString() })).toBe(
      `View only · expires ${shortDate(new Date(new Date().getFullYear(), 11, 14).toISOString())}`,
    );
  });

  it('leaves out the year only for this year', () => {
    const now = new Date(2026, 10, 14);
    expect(shortDate(new Date(2027, 0, 3).toISOString(), now)).toMatch(/2027/);
    expect(shortDate(new Date(2026, 0, 3).toISOString(), now)).not.toMatch(/2026/);
  });

  it('says how often it was opened, and when last', () => {
    const now = new Date(2026, 10, 14, 15, 0);
    expect(opensLabel({ opens: 0, lastOpenedAt: null }, now)).toBe('Not opened yet');
    expect(
      opensLabel({ opens: 4, lastOpenedAt: new Date(2026, 10, 14, 14, 2).toISOString() }, now),
    ).toBe(`Opened 4 times, last today at ${timeLabel('14:02')}`);
    expect(
      opensLabel({ opens: 1, lastOpenedAt: new Date(2026, 10, 13, 9, 5).toISOString() }, now),
    ).toBe(`Opened 1 time, last yesterday at ${timeLabel('09:05')}`);
    expect(
      opensLabel({ opens: 2, lastOpenedAt: new Date(2026, 10, 2, 9, 5).toISOString() }, now),
    ).toBe(
      `Opened 2 times, last ${shortDate(new Date(2026, 10, 2).toISOString(), now)} at ${timeLabel('09:05')}`,
    );
  });
});
