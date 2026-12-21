import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RepeatRule } from '@ensydo/kernel';
import {
  endLabel,
  nextDates,
  nextLine,
  repeatSummary,
  repeatUnit,
  toggleDay,
  withDaily,
  withUnit,
} from './repeat-summary';

// 2026-12-03 is a Thursday.
const THU = '2026-12-03';
const weekly: RepeatRule = { freq: 'weekly', interval: 1 };

describe('repeat summary', () => {
  it('says the rule in words', () => {
    expect(repeatSummary(null, THU)).toBe("Doesn't repeat");
    expect(repeatSummary({ freq: 'daily', interval: 1 }, THU)).toBe('Every day');
    expect(repeatSummary({ freq: 'daily', interval: 3 }, THU)).toBe('Every 3 days');
    expect(repeatSummary(weekly, THU)).toBe('Every Thursday');
    expect(repeatSummary({ ...weekly, interval: 2 }, THU)).toBe('Every 2 weeks: Thursday');
    expect(repeatSummary({ ...weekly, interval: 2, days: [4, 1] }, THU)).toBe(
      'Every 2 weeks: Mon, Thu',
    );
    // Sunday last, as the week runs from Monday.
    expect(repeatSummary({ ...weekly, days: [0, 1] }, THU)).toBe('Every week: Mon, Sun');
    expect(repeatSummary(withDaily(null, true), THU)).toBe('Every weekday');
    expect(repeatSummary({ freq: 'monthly', interval: 1 }, THU)).toBe('Every month on day 3');
    expect(repeatSummary({ freq: 'monthly', interval: 2, last: true, day: 31 }, THU)).toBe(
      'Every 2 months on the last day',
    );
    expect(repeatSummary({ freq: 'yearly', interval: 1 }, THU)).toBe('Every year on Dec 3');
    expect(repeatSummary({ ...weekly, paused: true }, THU)).toBe('Every Thursday · paused');
  });

  it('lists the next three dates as completing would move it', () => {
    expect(nextDates(weekly, THU, THU)).toEqual(['2026-12-10', '2026-12-17', '2026-12-24']);
    expect(nextDates({ ...weekly, days: [1, 4] }, THU, THU)).toEqual([
      '2026-12-07',
      '2026-12-10',
      '2026-12-14',
    ]);
    expect(
      nextDates({ freq: 'monthly', interval: 1, last: true, day: 31 }, '2026-12-31', THU),
    ).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
    // An overdue start: the next ones from today on.
    expect(nextDates({ freq: 'daily', interval: 1 }, '2026-11-01', THU)).toEqual([
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ]);
  });

  it('stops where the rule ends', () => {
    expect(nextDates({ ...weekly, left: 2 }, THU, THU)).toEqual(['2026-12-10']);
    expect(nextDates({ ...weekly, until: '2026-12-17' }, THU, THU)).toEqual([
      '2026-12-10',
      '2026-12-17',
    ]);
    expect(nextLine({ ...weekly, left: 1 }, THU, THU)).toBe('No further dates');
  });

  it('says when the next one comes after completion', () => {
    expect(nextLine(weekly, THU, THU)).toBe('Next: Thu, Dec 10 · Thu, Dec 17 · Thu, Dec 24');
    expect(nextLine({ ...weekly, from: 'done' }, THU, THU)).toBe(
      'Next: 1 week after you tick it off',
    );
    expect(nextLine({ freq: 'monthly', interval: 2, from: 'done' }, THU, THU)).toBe(
      'Next: 2 months after you tick it off',
    );
    expect(nextLine({ ...weekly, days: [4, 1], from: 'done' }, THU, THU)).toBe(
      'Next: the next Mon or Thu after you tick it off',
    );
    expect(nextLine({ ...withDaily(null, true), from: 'done' }, THU, THU)).toBe(
      'Next: the next weekday after you tick it off',
    );
  });

  it('picks a unit at every 1, keeping how it counts, ends and pauses', () => {
    const rule: RepeatRule = {
      freq: 'weekly',
      interval: 3,
      days: [1, 4],
      from: 'done',
      until: '2027-01-01',
      paused: true,
    };
    expect(withUnit(rule, 'month')).toEqual({
      freq: 'monthly',
      interval: 1,
      from: 'done',
      until: '2027-01-01',
      paused: true,
    });
    expect(withUnit(rule, 'none')).toBeNull();
    expect(withDaily({ freq: 'daily', interval: 1, left: 4 }, true)).toEqual({
      freq: 'weekly',
      interval: 1,
      days: [1, 2, 3, 4, 5],
      left: 4,
    });
    expect(repeatUnit(withDaily(null, true))).toBe('day');
    expect(repeatUnit({ ...withDaily(null, true), interval: 2 })).toBe('week');
  });

  it("toggles weekdays, keeping one on and the start's own day as no days", () => {
    const two = toggleDay(weekly, 1, THU);
    expect(two).toEqual({ ...weekly, days: [1, 4] });
    expect(toggleDay(two, 1, THU)).toEqual(weekly);
    expect(toggleDay(weekly, 4, THU)).toBe(weekly);
    expect(toggleDay(two, 4, THU)).toEqual({ ...weekly, days: [1] });
  });

  it('names the day of month the rule keeps to', () => {
    expect(repeatSummary({ freq: 'monthly', interval: 1, day: 31 }, '2027-02-28')).toBe(
      'Every month on day 31',
    );
    expect(
      nextDates({ freq: 'monthly', interval: 1, day: 31 }, '2027-02-28', '2027-02-01'),
    ).toEqual(['2027-03-31', '2027-04-30', '2027-05-31']);
  });

  it('has no next date while paused', () => {
    expect(nextLine({ ...weekly, paused: true }, THU, THU)).toBe('No further dates');
  });

  describe('without a start', () => {
    afterEach(() => vi.useRealTimers());
    it("takes today's weekday", () => {
      vi.useFakeTimers({ now: new Date(2026, 11, 3, 12) }); // a Thursday
      expect(repeatSummary(weekly, null)).toBe('Every Thursday');
      expect(toggleDay(weekly, 1, null)).toEqual({ ...weekly, days: [1, 4] });
      expect(toggleDay({ ...weekly, days: [1, 4] }, 1, null)).toEqual(weekly);
    });
  });

  it('says how it ends', () => {
    expect(endLabel(weekly)).toBe('Never');
    expect(endLabel({ ...weekly, left: 1 })).toBe('After 1 time');
    expect(endLabel({ ...weekly, left: 5 })).toBe('After 5 times');
    expect(endLabel({ ...weekly, until: '2026-12-31' })).toBe('On Dec 31');
  });
});
