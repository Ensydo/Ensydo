import { addDays, localDate } from './dates';

/** What the calendar view shows at once: desktop has day, week and month; phones schedule (an
 * agenda), day, three days and month */
export type CalendarRange = 'day' | '3day' | '4day' | 'week' | 'month';
/** Phones' ranges (calendar-range.svelte.ts) */
export type PhoneRange = 'schedule' | 'day' | '3day' | 'week' | 'month';

/**
 * A task with a time but no duration is a point, not a block: its chip keeps this many minutes
 * free below it in the layout, so chips close in time sit side by side. It's never printed or
 * drawn as its length (b8gk8pjh: "Buy milk at 5pm" takes no 30 min).
 */
export const POINT_ROOM = 30;
/** Moves and resizes snap to this many minutes */
export const SNAP = 15;
const DAY_MIN = 24 * 60;

/** Day of the week of a local date (0 = Sunday) */
const weekday = (date: string) => new Date(`${date}T12:00`).getDay();

/** The first day of the week `date` is in */
export function weekStart(date: string, startsOn: 0 | 1): string {
  return addDays(date, -((weekday(date) - startsOn + 7) % 7));
}

/**
 * The days a range shows around `anchor`: the day, its week, or the weeks covering its month
 * (whole weeks, so the grid has 4 to 6 rows).
 */
export function rangeDays(anchor: string, range: CalendarRange, startsOn: 0 | 1): string[] {
  if (range === 'day') return [anchor];
  if (range === '3day') return [anchor, addDays(anchor, 1), addDays(anchor, 2)];
  if (range === '4day') return [0, 1, 2, 3].map((i) => addDays(anchor, i));
  if (range === 'week') {
    const first = weekStart(anchor, startsOn);
    return Array.from({ length: 7 }, (_, i) => addDays(first, i));
  }
  const monthFirst = `${anchor.slice(0, 7)}-01`;
  const first = weekStart(monthFirst, startsOn);
  const days: string[] = [];
  for (let d = first; days.length < 42; d = addDays(d, 1)) {
    if (days.length % 7 === 0 && days.length && d.slice(0, 7) !== anchor.slice(0, 7)) break;
    days.push(d);
  }
  return days;
}

/** The anchor one range earlier or later */
export function shiftAnchor(anchor: string, range: CalendarRange, by: -1 | 1): string {
  if (range === 'day') return addDays(anchor, by);
  if (range === '3day') return addDays(anchor, 3 * by);
  if (range === '4day') return addDays(anchor, 4 * by);
  if (range === 'week') return addDays(anchor, 7 * by);
  const [y, m] = anchor.split('-').map(Number) as [number, number];
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

/** A block in a day's column: minutes from midnight, end exclusive */
export interface Block {
  key: string;
  start: number;
  end: number;
  /** Minutes it takes in the layout when that's more than its length (a point's chip) */
  room?: number;
}

/** Where a block goes: its column among the blocks it overlaps, and how many there are */
export interface Placed<T extends Block> {
  block: T;
  column: number;
  columns: number;
}

/**
 * Lays out a day's blocks side by side where they overlap: each group of blocks that overlap
 * one another (directly or through others) shares the width; a block takes the first column
 * free at its start. Blocks shorter than `minLength` (or their `room`) count as that long, as
 * they're drawn so.
 */
export function placeBlocks<T extends Block>(blocks: T[], minLength = SNAP): Placed<T>[] {
  const sorted = [...blocks].sort(
    (a, b) => a.start - b.start || b.end - a.end || a.key.localeCompare(b.key),
  );
  const out: Placed<T>[] = [];
  let group: Placed<T>[] = [];
  let groupEnd = -1;
  let columnEnds: number[] = [];
  const close = () => {
    for (const p of group) p.columns = columnEnds.length;
    group = [];
    columnEnds = [];
  };
  for (const block of sorted) {
    const end = Math.max(block.end, block.start + (block.room ?? minLength));
    if (block.start >= groupEnd) close();
    let column = columnEnds.findIndex((e) => e <= block.start);
    if (column < 0) column = columnEnds.push(end) - 1;
    else columnEnds[column] = end;
    const placed = { block, column, columns: 1 };
    group.push(placed);
    out.push(placed);
    groupEnd = Math.max(groupEnd, end);
  }
  close();
  return out;
}

/** Minutes from a y offset in a day column `hourHeight` px per hour, snapped and kept in the day */
export function minuteAt(y: number, hourHeight: number, snap = SNAP): number {
  const raw = (y / hourHeight) * 60;
  return Math.min(DAY_MIN - snap, Math.max(0, Math.round(raw / snap) * snap));
}

/** "HH:MM" for minutes from midnight */
export const hhmm = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/** Minutes from midnight for "HH:MM" */
export const minutesOf = (time: string) => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

/**
 * A timed task's place in its day: from its time for its duration, cut at midnight. Without a
 * duration it's a point: no length (it books no time), with POINT_ROOM for its chip.
 */
export function taskBlock(
  time: string,
  duration: number | null,
): { start: number; end: number; point: boolean; room?: number } {
  const start = minutesOf(time);
  if (!duration) return { start, end: start, point: true, room: POINT_ROOM };
  return { start, end: Math.min(DAY_MIN, start + duration), point: false };
}

/**
 * Minutes from midnight of `day` for an instant, clamped to the day. By the wall clock, as tasks
 * and the hour lines are: on a DST day the skipped hour stays empty and the repeated one is drawn
 * twice over the same hour (not the 23 or 25 hours scaled to the grid's 24, which moved every
 * event of the day: 10:00 at 9:23).
 */
export function minutesInDay(ms: number, day: string): number {
  const at = new Date(ms);
  const date = localDate(at);
  if (date !== day) return date < day ? 0 : DAY_MIN;
  return at.getHours() * 60 + at.getMinutes();
}

/** Something that covers whole days, `from` up to `to` (local dates, `to` exclusive) */
export interface Span {
  key: string;
  from: string;
  to: string;
}

/** A span's bar in a row of days: its first and last column (0-based, inclusive) and its line */
export interface SpanBar<T extends Span> {
  span: T;
  start: number;
  end: number;
  line: number;
  /** It began before the row's first day / goes on after its last */
  cutStart: boolean;
  cutEnd: boolean;
}

/**
 * Lays out spans over a row of consecutive days (a week, or a day): one bar per span across the
 * days it covers, each on the first line free for all of them, longer ones first, so a
 * multi-day event is one bar and never a chip repeated on every day.
 */
export function spanBars<T extends Span>(spans: T[], days: string[]): SpanBar<T>[] {
  if (!days.length) return [];
  const first = days[0]!;
  const after = addDays(days.at(-1)!, 1);
  const col = (d: string) => days.indexOf(d);
  const inRow = spans
    .filter((s) => s.from < after && s.to > first)
    .map((s) => {
      const start = s.from <= first ? 0 : col(s.from);
      const end = s.to >= after ? days.length - 1 : col(addDays(s.to, -1));
      return { span: s, start, end, cutStart: s.from < first, cutEnd: s.to > after };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end || a.span.key.localeCompare(b.span.key));
  const lines: number[] = [];
  return inRow.map((b) => {
    let line = lines.findIndex((end) => end < b.start);
    if (line < 0) line = lines.push(b.end) - 1;
    else lines[line] = b.end;
    return { ...b, line };
  });
}

/** Minutes of the day covered by any of the blocks (overlaps count once) */
export function bookedMinutes(blocks: { start: number; end: number }[]): number {
  let total = 0;
  let upTo = 0;
  for (const b of [...blocks].sort((x, y) => x.start - y.start)) {
    const start = Math.max(b.start, upTo);
    if (b.end > start) total += b.end - start;
    upTo = Math.max(upTo, b.end);
  }
  return total;
}

/**
 * The free stretches between `from` and `to` (minutes) that no block covers and that are at
 * least `min` long: what Plan mode marks as time to fill.
 */
export function freeGaps(
  blocks: { start: number; end: number }[],
  from: number,
  to: number,
  min = 45,
): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let at = from;
  for (const b of [...blocks].sort((x, y) => x.start - y.start)) {
    if (b.end <= at) continue;
    if (b.start >= to) break;
    if (b.start - at >= min) out.push({ start: at, end: b.start });
    at = Math.max(at, b.end);
  }
  if (to - at >= min) out.push({ start: at, end: to });
  return out;
}
