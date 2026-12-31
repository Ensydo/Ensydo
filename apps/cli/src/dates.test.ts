import { describe, expect, it } from 'vitest';
import { cliLocale, parseAskEvery, parseDue, parseRepeat } from './cli';

// Sunday, 11 October 2026, 10:00 local time
const now = new Date(2026, 9, 11, 10, 0);
const due = (text: string, locale: 'en' | 'de' = 'en') => parseDue(text, now, '--start', locale);

describe('cliLocale', () => {
  it('is English unless ENSYDO_LANG, else LANG, starts with de', () => {
    expect(cliLocale({})).toBe('en');
    expect(cliLocale({ LANG: 'en_US.UTF-8' })).toBe('en');
    expect(cliLocale({ LANG: 'de_DE.UTF-8' })).toBe('de');
    expect(cliLocale({ LANG: 'de' })).toBe('de');
    expect(cliLocale({ LANG: 'de_DE.UTF-8', ENSYDO_LANG: 'en' })).toBe('en');
    expect(cliLocale({ LANG: 'en_US', ENSYDO_LANG: 'de' })).toBe('de');
    expect(cliLocale({ LANG: 'deu' })).toBe('en');
  });
});

describe('--start, --due and --deadline', () => {
  it('reads the exact forms as before', () => {
    expect(due('2026-10-30')).toEqual({ date: '2026-10-30', time: null });
    expect(due(' 2026-10-30 9:05 ')).toEqual({ date: '2026-10-30', time: '09:05' });
    expect(due('2026-10-30T09:05')).toEqual({ date: '2026-10-30', time: '09:05' });
    expect(due('2028-02-29')).toEqual({ date: '2028-02-29', time: null });
    expect(due('today')).toEqual({ date: '2026-10-11', time: null });
    expect(due('Tomorrow')).toEqual({ date: '2026-10-12', time: null });
    expect(due('tomorrow 08:30')).toEqual({ date: '2026-10-12', time: '08:30' });
    expect(due('none')).toBeNull();
    expect(due('')).toBeNull();
  });

  it('still refuses dates and times that do not exist', () => {
    expect(() => due('2026-02-29')).toThrow('Not a date: 2026-02-29');
    expect(() => due('2026-02-31')).toThrow(/Not a date/);
    expect(() => due('2026-13-01')).toThrow(/Not a date/);
    expect(() => due('2026-10-30 24:00')).toThrow('Not a time: 24:00');
    expect(() => due('2026-10-30 12:60')).toThrow(/Not a time/);
    expect(() => parseDue('soon', now, '--deadline')).toThrow(/^--deadline is/);
    expect(() => due('+3')).toThrow(/--start is/);
  });

  it("reads what the app's date field reads", () => {
    expect(due('tomorrow 5pm')).toEqual({ date: '2026-10-12', time: '17:00' });
    expect(due('today 9am')).toEqual({ date: '2026-10-11', time: '09:00' });
    expect(due('next friday')).toEqual({ date: '2026-10-16', time: null });
    expect(due('Fri 15:00')).toEqual({ date: '2026-10-16', time: '15:00' });
    expect(due('in 3 days')).toEqual({ date: '2026-10-14', time: null });
    expect(due('dec 24')).toEqual({ date: '2026-12-24', time: null });
    expect(due('2026-10-30 5pm')).toEqual({ date: '2026-10-30', time: '17:00' });
  });

  it('reads German and English, whatever the language', () => {
    expect(due('morgen 9 Uhr', 'de')).toEqual({ date: '2026-10-12', time: '09:00' });
    expect(due('nächsten Freitag', 'de')).toEqual({ date: '2026-10-16', time: null });
    expect(due('31.12.', 'de')).toEqual({ date: '2026-12-31', time: null });
    expect(due('tomorrow 5pm', 'de')).toEqual({ date: '2026-10-12', time: '17:00' });
    expect(due('morgen 9 Uhr')).toEqual({ date: '2026-10-12', time: '09:00' });
    expect(due('31.12.')).toEqual({ date: '2026-12-31', time: null });
  });

  it("takes only a date: not words around it, a repeat, a deadline mark or 'tonight'", () => {
    expect(() => due('friday please')).toThrow(/--start is/);
    expect(() => due('every monday')).toThrow(/repeats, which is --repeat's/);
    expect(() => due('tomorrow {fri}')).toThrow(/--start is/);
    expect(() => due('tonight')).toThrow(/--start is/);
  });
});

describe('--repeat', () => {
  it('reads the exact forms as before', () => {
    expect(parseRepeat('daily')).toEqual({ freq: 'daily', interval: 1 });
    expect(parseRepeat('Weekly')).toEqual({ freq: 'weekly', interval: 1 });
    expect(parseRepeat('monthly')).toEqual({ freq: 'monthly', interval: 1 });
    expect(parseRepeat('yearly')).toEqual({ freq: 'yearly', interval: 1 });
    expect(parseRepeat('every 2 weeks')).toEqual({ freq: 'weekly', interval: 2 });
    expect(parseRepeat('Every 1 month')).toEqual({ freq: 'monthly', interval: 1 });
    expect(parseRepeat('every 10 days')).toEqual({ freq: 'daily', interval: 10 });
    expect(parseRepeat('none')).toBeNull();
    const last = { freq: 'monthly', interval: 1, day: 31, last: true };
    expect(parseRepeat('monthly on the last day')).toEqual(last);
    expect(parseRepeat('Last day of month')).toEqual(last);
    expect(parseRepeat('every 3 months on the last day')).toEqual({ ...last, interval: 3 });
    expect(() => parseRepeat('weekly on the last day')).toThrow(/monthly/);
    expect(parseRepeat('fortnightly')).toEqual({ freq: 'weekly', interval: 2 });
    expect(() => parseRepeat('every 1st workday')).toThrow(/--repeat/);
  });

  it("reads what the app's repeats read", () => {
    expect(parseRepeat('every weekday')).toEqual({
      freq: 'weekly',
      interval: 1,
      days: [1, 2, 3, 4, 5],
    });
    expect(parseRepeat('every mon, thu')).toEqual({ freq: 'weekly', interval: 1, days: [1, 4] });
    expect(parseRepeat('every monday')).toEqual({ freq: 'weekly', interval: 1, days: [1] });
    expect(parseRepeat('every day')).toEqual({ freq: 'daily', interval: 1 });
  });

  it('reads German when asked to', () => {
    expect(parseRepeat('jeden Montag', 'de')).toEqual({ freq: 'weekly', interval: 1, days: [1] });
    expect(parseRepeat('alle 2 Wochen', 'de')).toEqual({ freq: 'weekly', interval: 2 });
    expect(parseRepeat('jeden Werktag', 'de')).toEqual({
      freq: 'weekly',
      interval: 1,
      days: [1, 2, 3, 4, 5],
    });
    expect(parseRepeat('every weekday', 'de')).toMatchObject({ days: [1, 2, 3, 4, 5] });
  });

  it("takes only a rule: not a time, a date that isn't one, or other words", () => {
    expect(() => parseRepeat('every monday 10am')).toThrow(/--repeat/);
    expect(() => parseRepeat('tomorrow')).toThrow(/--repeat/);
    expect(() => parseRepeat('every day please')).toThrow(/--repeat/);
  });
});

describe('--ask-every (BgjFBfdv)', () => {
  it('takes what the apps offer, and none', () => {
    expect(['10', ' 60 ', 'None'].map(parseAskEvery)).toEqual([10, 60, null]);
    for (const no of ['1', '20', '', 'often'])
      expect(() => parseAskEvery(no)).toThrow('--ask-every');
  });
});
