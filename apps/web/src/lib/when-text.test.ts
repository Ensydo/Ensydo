import { describe, expect, it } from 'vitest';
import { readWhen } from './when-text';

const now = new Date('2026-10-29T10:00'); // a Thursday

describe('readWhen', () => {
  it('reads a start with its time', () => {
    expect(readWhen('fri 3pm', now, 'en')).toEqual({
      start: { date: '2026-10-30', time: '15:00' },
      evening: false,
      repeat: null,
      deadline: null,
      someday: false,
    });
    expect(readWhen('  morgen   9 uhr ', now, 'de')?.start).toEqual({
      date: '2026-10-30',
      time: '09:00',
    });
  });

  it('reads the evening, a repeat and a deadline in braces', () => {
    expect(readWhen('tonight', now, 'en')).toMatchObject({
      start: { date: '2026-10-29', time: null },
      evening: true,
    });
    expect(readWhen('every monday', now, 'en')).toMatchObject({
      start: { date: '2026-11-02', time: null },
      repeat: { freq: 'weekly', interval: 1, days: [1] },
    });
    expect(readWhen('jeden Montag', now, 'de')?.repeat).toMatchObject({ freq: 'weekly' });
    expect(readWhen('tomorrow {next fri 5pm}', now, 'en')).toMatchObject({
      start: { date: '2026-10-30', time: null },
      deadline: { date: '2026-11-06', time: '17:00' },
    });
    // A deadline alone leaves the start as it is.
    expect(readWhen('{fri}', now, 'en')).toMatchObject({
      start: null,
      deadline: { date: '2026-10-30', time: null },
    });
  });

  it('reads someday from three letters on, in both languages', () => {
    expect(readWhen('some', now, 'en')?.someday).toBe(true);
    expect(readWhen('Irgendw', now, 'de')?.someday).toBe(true);
    expect(readWhen('so', now, 'en')).toBeNull();
  });

  it('sets nothing for text that is not all date', () => {
    expect(readWhen('', now, 'en')).toBeNull();
    expect(readWhen('asdf', now, 'en')).toBeNull();
    expect(readWhen('fri 3pm please', now, 'en')).toBeNull();
  });
});
