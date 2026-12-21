import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import type { RepeatRule } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import {
  placeBlocks,
  rangeDays,
  spanBars,
  taskBlock,
  type Block,
  type Span,
} from './calendar-layout';
import { repeatsAhead } from './calendar-repeats';

/**
 * Vectors for the Rust core's calendar month (`crates/ensydo-core/src/screens/calendar_page.rs`,
 * its tests read them): the days a month's grid shows (`rangeDays`) from either first weekday,
 * the bars spans make in each of its weeks (`spanBars`), and the days a repeating task's ghosts
 * fall on (`repeatsAhead`); and how a day's timed blocks sit side by side (`placeBlocks`, for
 * `calendar_days.rs`).
 *
 * After changing any of them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-calendar-month` in
 * `apps/web`, then `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/calendar-month.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

/** Days of timed blocks: a chain of overlaps, a point's room, short ones, keys in case order */
const DAY_BLOCKS: Block[][] = [
  [
    { key: 'a', start: 540, end: 600 },
    { key: 'b', start: 570, end: 630 },
    { key: 'c', start: 600, end: 660 },
    { key: 'd', ...taskBlock('12:00', null) },
    { key: 'e', start: 740, end: 800 },
  ],
  [
    { key: 'x', start: 0, end: 5 },
    { key: 'y', start: 10, end: 20 },
    { key: 'Z', start: 10, end: 1440 },
    { key: 'z', start: 10, end: 20 },
    { key: 'w', start: 30, end: 40 },
  ],
  [
    { key: 'p', ...taskBlock('09:00', 45) },
    { key: 'q', ...taskBlock('09:00', null) },
    { key: 'r', ...taskBlock('09:20', null) },
    { key: 's', ...taskBlock('09:50', 10) },
    { key: 't', ...taskBlock('23:30', 90) },
  ],
];

const MONTHS = ['2024-02', '2026-02', '2026-03', '2026-08', '2026-12', '2027-01'];

const SPANS: Span[] = [
  { key: 'a', from: '2026-11-28', to: '2026-12-02' },
  { key: 'b', from: '2026-12-01', to: '2026-12-04' },
  { key: 'c', from: '2026-12-02', to: '2026-12-03' },
  { key: 'd', from: '2026-12-03', to: '2026-12-10' },
  { key: 'e', from: '2026-12-05', to: '2026-12-06' },
  { key: 'f', from: '2026-12-14', to: '2026-12-15' },
  { key: 'g', from: '2026-12-14', to: '2026-12-15' },
  { key: 'h', from: '2026-12-20', to: '2027-01-10' },
  { key: 'i', from: '2026-12-24', to: '2026-12-26' },
  { key: 'j', from: '2026-11-01', to: '2026-11-05' },
];

const REPEATS: { date: string; rule: RepeatRule; from: string; to: string }[] = [
  {
    date: '2026-12-01',
    rule: { freq: 'weekly', interval: 1 },
    from: '2026-11-30',
    to: '2027-01-04',
  },
  {
    date: '2026-12-03',
    rule: { freq: 'daily', interval: 2 },
    from: '2026-11-30',
    to: '2027-01-04',
  },
  {
    date: '2026-01-31',
    rule: { freq: 'monthly', interval: 1 },
    from: '2026-01-26',
    to: '2026-12-31',
  },
  {
    date: '2026-12-01',
    rule: { freq: 'weekly', interval: 1, days: [1, 4] },
    from: '2026-12-07',
    to: '2026-12-21',
  },
  {
    date: '2026-12-01',
    rule: { freq: 'daily', interval: 1, from: 'done' },
    from: '2026-11-30',
    to: '2027-01-04',
  },
  {
    date: '2026-12-01',
    rule: { freq: 'daily', interval: 1, left: 3 },
    from: '2026-11-30',
    to: '2027-01-04',
  },
  {
    date: '2026-12-01',
    rule: { freq: 'daily', interval: 1, until: '2026-12-05' },
    from: '2026-11-30',
    to: '2027-01-04',
  },
  {
    date: '2026-12-01',
    rule: { freq: 'daily', interval: 1, paused: true },
    from: '2026-11-30',
    to: '2027-01-04',
  },
  {
    date: '2025-02-28',
    rule: { freq: 'yearly', interval: 1 },
    from: '2026-01-01',
    to: '2029-01-01',
  },
  {
    date: '2026-11-30',
    rule: { freq: 'monthly', interval: 1, last: true, day: 31 },
    from: '2026-11-30',
    to: '2027-06-01',
  },
];

describe('the Rust core: the calendar month', () => {
  it('grids, bars and repeat ghosts match the fixture', () => {
    const grids = MONTHS.flatMap((month) =>
      ([0, 1] as const).map((startsOn) => ({
        month,
        startsOn,
        days: rangeDays(`${month}-15`, 'month', startsOn),
      })),
    );
    const days = rangeDays('2026-12-15', 'month', 1);
    const weeks = Array.from({ length: days.length / 7 }, (_, w) => days.slice(w * 7, w * 7 + 7));
    const bars = weeks.map((week) => ({
      week,
      bars: spanBars(SPANS, week).map((b) => ({
        key: b.span.key,
        start: b.start,
        end: b.end,
        line: b.line,
        cutStart: b.cutStart,
        cutEnd: b.cutEnd,
      })),
    }));
    const repeats = REPEATS.map((r) => ({
      ...r,
      days: repeatsAhead(r.date, r.rule, r.from, r.to),
    }));
    const placed = DAY_BLOCKS.map((blocks) => ({
      blocks: blocks.map((b) => ({ key: b.key, start: b.start, end: b.end, point: !!b.room })),
      placed: placeBlocks(blocks).map((p) => ({
        key: p.block.key,
        column: p.column,
        columns: p.columns,
      })),
    }));
    const now = JSON.parse(
      JSON.stringify({ grids, spans: SPANS, bars, repeats, placed }),
    ) as unknown;
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
