import { describe, expect, it } from 'vitest';
import { addDays, isOverdue, localDate } from '@ensydo/kernel';

// Run in several zones by vitest.config.ts (EU clocks change on 29 Mar and 25 Oct 2026, US ones
// on 8 Mar and 1 Nov).
describe('dates', () => {
  it('addDays steps calendar days across DST changes, month ends and leap days', () => {
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(addDays('2026-03-30', -2)).toBe('2026-03-28');
    expect(addDays('2026-03-07', 2)).toBe('2026-03-09');
    expect(addDays('2026-10-24', 2)).toBe('2026-10-26');
    expect(addDays('2026-11-02', -2)).toBe('2026-10-31');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-01-31', 30)).toBe('2026-03-02');
  });

  it('localDate is the wall-clock day, also around midnight on a change', () => {
    expect(localDate(new Date(2026, 2, 29, 0, 30))).toBe('2026-03-29');
    expect(localDate(new Date(2026, 9, 25, 23, 59))).toBe('2026-10-25');
    expect(localDate(new Date(2026, 10, 1, 1, 30))).toBe('2026-11-01');
  });

  it('isOverdue compares wall-clock times on the day of a change', () => {
    const due = { date: '2026-10-25', time: '09:00' };
    expect(isOverdue(due, new Date(2026, 9, 25, 8, 59))).toBe(false);
    expect(isOverdue(due, new Date(2026, 9, 25, 9, 1))).toBe(true);
    expect(isOverdue({ date: '2026-03-29', time: null }, new Date(2026, 2, 29, 23))).toBe(false);
  });
});
