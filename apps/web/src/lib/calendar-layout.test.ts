import { describe, expect, it } from 'vitest';
import {
  bookedMinutes,
  freeGaps,
  minuteAt,
  minutesInDay,
  placeBlocks,
  POINT_ROOM,
  rangeDays,
  shiftAnchor,
  spanBars,
  taskBlock,
  weekStart,
} from './calendar-layout';
import { addDays } from './dates';

/** Runs `fn` with the process in time zone `zone` (Node takes a changed TZ at once) */
function inZone(zone: string, fn: () => void) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    fn();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

describe('calendar layout', () => {
  it('finds the days of a day, a week and a month', () => {
    // 2026-10-17 is a Saturday.
    expect(weekStart('2026-10-17', 1)).toBe('2026-10-12');
    expect(weekStart('2026-10-17', 0)).toBe('2026-10-11');
    expect(weekStart('2026-10-12', 1)).toBe('2026-10-12');
    expect(rangeDays('2026-10-17', 'day', 1)).toEqual(['2026-10-17']);
    expect(rangeDays('2026-10-17', 'week', 1)).toEqual([
      '2026-10-12',
      '2026-10-13',
      '2026-10-14',
      '2026-10-15',
      '2026-10-16',
      '2026-10-17',
      '2026-10-18',
    ]);
    const october = rangeDays('2026-10-17', 'month', 1);
    expect(october[0]).toBe('2026-09-28');
    expect(october.at(-1)).toBe('2026-11-01');
    expect(october).toHaveLength(35);
    // February 2027 starts on a Monday and has 4 weeks exactly.
    expect(rangeDays('2027-02-10', 'month', 1)).toHaveLength(28);
    // Weeks from Sunday: August 2026 needs 6 rows.
    expect(rangeDays('2026-08-05', 'month', 0)).toHaveLength(42);
  });

  it('moves by a day, a week or a month', () => {
    expect(shiftAnchor('2026-10-17', 'day', 1)).toBe('2026-10-18');
    expect(shiftAnchor('2026-10-17', 'week', -1)).toBe('2026-10-10');
    expect(shiftAnchor('2026-10-31', 'month', 1)).toBe('2026-11-01');
    expect(shiftAnchor('2026-01-15', 'month', -1)).toBe('2025-12-01');
  });

  it('puts overlapping blocks side by side, and others full width', () => {
    const placed = placeBlocks([
      { key: 'a', start: 540, end: 600 },
      { key: 'b', start: 570, end: 630 },
      { key: 'c', start: 600, end: 660 },
      { key: 'd', start: 720, end: 780 },
    ]);
    const by = Object.fromEntries(placed.map((p) => [p.block.key, [p.column, p.columns]]));
    // a and b overlap; c starts when a ends, so it takes a's column; all three share 2 columns.
    expect(by).toEqual({ a: [0, 2], b: [1, 2], c: [0, 2], d: [0, 1] });
    // A zero-length block counts as SNAP long.
    const zero = placeBlocks([
      { key: 'x', start: 600, end: 600 },
      { key: 'y', start: 605, end: 620 },
    ]);
    expect(zero.map((p) => p.columns)).toEqual([2, 2]);
  });

  it('snaps positions to 15 minutes within the day', () => {
    expect(minuteAt(0, 48)).toBe(0);
    expect(minuteAt(48 * 9 + 10, 48)).toBe(9 * 60 + 15);
    expect(minuteAt(-20, 48)).toBe(0);
    expect(minuteAt(48 * 30, 48)).toBe(24 * 60 - 15);
  });

  it('makes blocks for tasks and instants', () => {
    expect(taskBlock('09:30', 45)).toEqual({ start: 570, end: 615, point: false });
    expect(taskBlock('23:30', 120)).toEqual({ start: 1410, end: 1440, point: false });
    const day = '2026-10-17';
    expect(minutesInDay(new Date(`${day}T10:15`).getTime(), day)).toBe(615);
    expect(minutesInDay(new Date('2026-10-16T22:00').getTime(), day)).toBe(0);
    expect(minutesInDay(new Date('2026-10-18T01:00').getTime(), day)).toBe(1440);
  });

  it('places instants by the wall clock on the days the clocks change, as tasks are', () => {
    // A 23- or 25-hour day was scaled onto the grid's 24 hours: a 10:00 meeting drawn at 9:23
    // in Berlin on 2026-03-29, beside a 10:00 task at 10:00 (lXyyRhvb, 11#1 and 06#7).
    const cases: [zone: string, day: string, instant: string, minutes: number][] = [
      // Spring: 2:00 to 2:59 never happens, 3:00 comes right after 1:59.
      ['Europe/Berlin', '2026-03-29', '2026-03-29T08:00Z', 600],
      ['Europe/Berlin', '2026-03-29', '2026-03-29T16:00Z', 1080],
      ['Europe/Berlin', '2026-03-29', '2026-03-29T00:30Z', 90],
      ['Europe/Berlin', '2026-03-29', '2026-03-29T01:00Z', 180],
      // Autumn: 2:00 to 2:59 twice, both on the same row.
      ['Europe/Berlin', '2026-10-25', '2026-10-25T09:00Z', 600],
      ['Europe/Berlin', '2026-10-25', '2026-10-25T17:00Z', 1080],
      ['Europe/Berlin', '2026-10-25', '2026-10-25T00:30Z', 150],
      ['Europe/Berlin', '2026-10-25', '2026-10-25T01:30Z', 150],
      ['America/New_York', '2026-03-08', '2026-03-08T14:00Z', 600],
      ['America/New_York', '2026-03-08', '2026-03-08T07:00Z', 180],
      ['America/New_York', '2026-11-01', '2026-11-01T15:00Z', 600],
      ['America/New_York', '2026-11-01', '2026-11-01T05:30Z', 90],
      ['America/New_York', '2026-11-01', '2026-11-01T06:30Z', 90],
    ];
    for (const [zone, day, instant, minutes] of cases)
      inZone(zone, () => {
        const ms = Date.parse(instant);
        expect(minutesInDay(ms, day), `${instant} in ${zone}`).toBe(minutes);
        // Where a task at that wall time is drawn.
        const time = new Date(ms).toTimeString().slice(0, 5);
        expect(taskBlock(time, 30).start, `${instant} in ${zone}`).toBe(minutes);
        // The day's own midnights are its ends, the days around it are clamped.
        expect(minutesInDay(new Date(`${day}T00:00`).getTime(), day)).toBe(0);
        expect(minutesInDay(new Date(`${day}T00:00`).getTime() - 60_000, day)).toBe(0);
        expect(minutesInDay(new Date(`${addDays(day, 1)}T00:00`).getTime(), day)).toBe(1440);
      });
  });

  it('makes a task with a time but no duration a point, with room for its chip', () => {
    // "Buy milk at 5pm": no invented 30 min (b8gk8pjh).
    const milk = taskBlock('17:00', null);
    expect(milk).toEqual({ start: 1020, end: 1020, point: true, room: POINT_ROOM });
    // It books no time, and Plan mode's free time runs up to it and on after it.
    expect(bookedMinutes([milk])).toBe(0);
    expect(bookedMinutes([milk, taskBlock('17:00', 30)])).toBe(30);
    expect(freeGaps([milk], 16 * 60, 19 * 60)).toEqual([
      { start: 960, end: 1020 },
      { start: 1020, end: 1140 },
    ]);
    // Two chips a quarter apart sit side by side (their room overlaps), one half an hour later
    // takes the first column again, and a block after the room has the width to itself.
    const at = (key: string, time: string, duration: number | null = null) => ({
      key,
      ...taskBlock(time, duration),
    });
    const by = (blocks: ReturnType<typeof at>[]) =>
      Object.fromEntries(placeBlocks(blocks).map((p) => [p.block.key, [p.column, p.columns]]));
    expect(by([at('a', '17:00'), at('b', '17:15'), at('c', '17:30')])).toEqual({
      a: [0, 2],
      b: [1, 2],
      c: [0, 2],
    });
    expect(by([at('a', '17:00'), at('d', '17:30', 60)])).toEqual({ a: [0, 1], d: [0, 1] });
    // A block that a chip starts inside of shares its width.
    expect(by([at('d', '16:30', 60), at('a', '17:00')])).toEqual({ d: [0, 2], a: [1, 2] });
  });

  it('shows three days from the anchor and moves by three', () => {
    expect(rangeDays('2026-10-31', '3day', 1)).toEqual(['2026-10-31', '2026-11-01', '2026-11-02']);
    expect(shiftAnchor('2026-10-31', '3day', 1)).toBe('2026-11-03');
    expect(shiftAnchor('2026-10-31', '3day', -1)).toBe('2026-10-28');
  });

  it("draws a multi-day span as one bar, cut at the row's edges, on the first free line", () => {
    const week = rangeDays('2026-10-28', 'week', 1); // Mon 26 Oct to Sun 1 Nov
    const bars = spanBars(
      [
        { key: 'break', from: '2026-10-26', to: '2026-10-31' }, // Mon–Fri
        { key: 'holiday', from: '2026-10-31', to: '2026-11-01' }, // Sat
        { key: 'trip', from: '2026-10-29', to: '2026-11-04' }, // Thu, into next week
        { key: 'before', from: '2026-10-20', to: '2026-10-27' }, // ends Mon
        { key: 'gone', from: '2026-10-01', to: '2026-10-26' }, // ends before the week
      ],
      week,
    );
    const by = Object.fromEntries(bars.map((b) => [b.span.key, b]));
    expect(bars).toHaveLength(4);
    expect(by.break).toMatchObject({ start: 0, end: 4, cutStart: false, cutEnd: false });
    expect(by.before).toMatchObject({ start: 0, end: 0, cutStart: true });
    expect(by.trip).toMatchObject({ start: 3, end: 6, cutEnd: true });
    expect(by.holiday).toMatchObject({ start: 5, end: 5 });
    // The break and the earlier one share Monday: two lines; the trip overlaps the break.
    expect(new Set([by.break!.line, by.before!.line]).size).toBe(2);
    expect(by.trip!.line).not.toBe(by.break!.line);
    expect(by.holiday!.line).not.toBe(by.trip!.line);
  });

  it('counts booked minutes once where blocks overlap', () => {
    expect(bookedMinutes([])).toBe(0);
    expect(
      bookedMinutes([
        { start: 600, end: 660 },
        { start: 630, end: 690 },
        { start: 720, end: 750 },
      ]),
    ).toBe(120);
  });

  it('finds free stretches of at least 45 minutes between blocks', () => {
    const blocks = [
      { start: 9 * 60 + 30, end: 9 * 60 + 45 },
      { start: 10 * 60, end: 11 * 60 },
      { start: 10 * 60 + 30, end: 12 * 60 },
      { start: 20 * 60, end: 23 * 60 },
    ];
    expect(freeGaps(blocks, 8 * 60, 21 * 60)).toEqual([
      { start: 8 * 60, end: 9 * 60 + 30 },
      { start: 12 * 60, end: 20 * 60 },
    ]);
    expect(freeGaps([], 600, 630)).toEqual([]);
    expect(freeGaps([{ start: 0, end: 1440 }], 480, 1260)).toEqual([]);
  });
});
