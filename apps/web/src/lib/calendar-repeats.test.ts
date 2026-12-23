import { advancePast, type RepeatRule } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { repeatsAhead } from './calendar-repeats';

describe('repeats drawn ahead', () => {
  it('lists the coming occurrences in the range', () => {
    const weekly = { freq: 'weekly' as const, interval: 1 };
    // 2026-10-26 is a Monday.
    expect(repeatsAhead('2026-10-26', weekly, '2026-10-26', '2026-11-24')).toEqual([
      '2026-11-02',
      '2026-11-09',
      '2026-11-16',
      '2026-11-23',
    ]);
    expect(repeatsAhead('2026-10-26', weekly, '2026-11-10', '2026-11-17')).toEqual(['2026-11-16']);
  });

  it('draws a monthly rule on the last day on each month end', () => {
    const last = { freq: 'monthly' as const, interval: 1, day: 31, last: true as const };
    expect(repeatsAhead('2027-12-31', last, '2027-12-31', '2028-05-01')).toEqual([
      '2028-01-31',
      '2028-02-29',
      '2028-03-31',
      '2028-04-30',
    ]);
  });

  it('keeps a month end and Feb 29 as the series does', () => {
    // As stored: the rule names no day while the date is on its own (lXyyRhvb: from Feb
    // 28 on, the ghosts stayed on the 28th).
    const monthly = { freq: 'monthly' as const, interval: 1 };
    expect(repeatsAhead('2027-01-31', monthly, '2027-01-31', '2027-06-01')).toEqual([
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
      '2027-05-31',
    ]);
    // Moved on to Feb 28, the rule keeps the 31st it falls short of.
    expect(repeatsAhead('2027-02-28', { ...monthly, day: 31 }, '2027-02-28', '2027-06-01')).toEqual(
      ['2027-03-31', '2027-04-30', '2027-05-31'],
    );
    const yearly = { freq: 'yearly' as const, interval: 1 };
    expect(repeatsAhead('2028-02-29', yearly, '2028-02-29', '2033-01-01')).toEqual([
      '2029-02-28',
      '2030-02-28',
      '2031-02-28',
      '2032-02-29',
    ]);
    // The ghosts are where completing it on each of its days takes it (completeItem's step).
    let at = { date: '2027-01-31', repeat: monthly as RepeatRule };
    const done: string[] = [];
    for (let i = 0; i < 4; i++) {
      at = advancePast({ date: at.date, time: null }, at.repeat, new Date(`${at.date}T12:00`))!;
      done.push(at.date);
    }
    expect(repeatsAhead('2027-01-31', monthly, '2027-01-01', '2027-06-01')).toEqual(done);
  });

  it('stops at its end and draws none paused or repeating from done', () => {
    const daily = { freq: 'daily' as const, interval: 1 };
    expect(repeatsAhead('2026-10-31', { ...daily, left: 3 }, '2026-10-31', '2026-12-01')).toEqual([
      '2026-11-01',
      '2026-11-02',
    ]);
    expect(
      repeatsAhead('2026-10-31', { ...daily, until: '2026-11-01' }, '2026-10-31', '2026-12-01'),
    ).toEqual(['2026-11-01']);
    expect(
      repeatsAhead('2026-10-31', { ...daily, paused: true }, '2026-10-31', '2026-12-01'),
    ).toEqual([]);
    expect(
      repeatsAhead('2026-10-31', { ...daily, from: 'done' }, '2026-10-31', '2026-12-01'),
    ).toEqual([]);
  });
  it("draws none from a date that isn't one", () => {
    const daily = { freq: 'daily' as const, interval: 1 };
    expect(repeatsAhead('soon', daily, '2026-10-31', '2026-12-01')).toEqual([]);
    expect(repeatsAhead('2026-13-01', daily, '2026-10-31', '2026-12-01')).toEqual([]);
  });
});
