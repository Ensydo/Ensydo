import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { monthEnd, withLast, type Due, type RepeatRule } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  DAY_DURATIONS,
  durationLabel,
  nextMonday,
  nextWeekday,
  parseDuration,
} from './dates';
import {
  isWorkdays,
  monthDay,
  repeatUnit,
  ruleDays,
  toggleDay,
  withDaily,
  withUnit,
  type RepeatUnit,
} from './repeat-summary';

/**
 * Vectors for the Rust core's When picker (`crates/ensydo-core/src/features/when.rs` and the
 * task card's `picker`, `tests/when.rs`): the web's real `repeat-summary.ts` helpers,
 * `nextWeekday` and `nextMonday`, and what `DueEditor.svelte` and `RepeatPanel.svelte` hand
 * their `onchange` for each tap, which lives in Svelte and is followed below (`setStart`,
 * `quick`, `setTime`, `setDeadline`, `removeDeadline`, `setSomeday`, `clear`, the repeat page's
 * changes and the month's end, the lengths and the Start time chip's ×, and the draft start
 * brought along), `parseDuration` and `durationLabel`.
 *
 * After changing any of them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-when` in `apps/web`
 * (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/when.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

type Task = {
  start: Due | null;
  deadline: Due | null;
  reminders: number[];
  deadlineReminders: number[];
  repeat: RepeatRule | null;
  someday: boolean;
  evening: boolean;
  duration?: number | null;
};
type Changes = Record<string, unknown>;
type RepeatEdit =
  | { edit: 'unit'; unit: RepeatUnit }
  | { edit: 'daily'; workdays: boolean }
  | { edit: 'day'; day: number }
  | { edit: 'last'; on: boolean }
  | { edit: 'step'; by: number }
  | { edit: 'fromDone'; on: boolean }
  | { edit: 'end'; end: 'never' | 'date' | 'count' }
  | { edit: 'until'; date: string }
  | { edit: 'left'; count: number }
  | { edit: 'paused'; on: boolean };
type Edit =
  | { edit: 'start'; date: string }
  | { edit: 'quick'; date: string; evening: boolean }
  | { edit: 'time'; which: 'start' | 'deadline'; time: string | null }
  | { edit: 'length'; minutes: number | null }
  | { edit: 'lengthTyped'; text: string }
  | { edit: 'clearTime' }
  | { edit: 'deadline'; date: string | null }
  | { edit: 'someday' }
  | { edit: 'clear' }
  | { edit: 'repeat'; change: RepeatEdit };

/** `RepeatPanel.svelte`: the rule a change hands `onchange`, undefined when it sends none. */
function repeatEdit(
  value: RepeatRule | null,
  e: RepeatEdit,
  start: string | null,
  today: string,
): RepeatRule | null | undefined {
  const change = (c: Partial<RepeatRule>) => (value ? { ...value, ...c } : undefined);
  switch (e.edit) {
    case 'unit':
      return withUnit(value, e.unit);
    case 'daily':
      return withDaily(value, e.workdays);
    case 'day':
      return value ? toggleDay(value, e.day, start) : undefined;
    case 'last':
      return value ? withLast(value, e.on) : undefined;
    case 'step': {
      if (!value) return undefined;
      const interval = Math.min(999, Math.max(1, value.interval + e.by));
      return interval !== value.interval ? change({ interval }) : undefined;
    }
    case 'fromDone': {
      if (!value) return undefined;
      const next = { ...value };
      if (e.on) next.from = 'done';
      else delete next.from;
      return next;
    }
    case 'end': {
      const end =
        value?.left !== undefined ? 'count' : value?.until !== undefined ? 'date' : 'never';
      if (!value || e.end === end) return undefined;
      const next = { ...value };
      delete next.until;
      delete next.left;
      if (e.end === 'date') next.until = addDays(start ?? today, 30);
      if (e.end === 'count') next.left = 5;
      return next;
    }
    case 'until':
      return change({ until: e.date });
    case 'left':
      return e.count >= 1 && e.count <= 9999 ? change({ left: e.count }) : undefined;
    case 'paused': {
      if (!value) return undefined;
      const next = { ...value };
      if (e.on) next.paused = true;
      else delete next.paused;
      return next;
    }
  }
}

/** `DueEditor.svelte`: what a tap hands `onchange` (with the draft), undefined for none. */
function changes(task: Task, e: Edit, today: string): Changes | undefined {
  const draft: Due | null = !task.start && !task.someday ? { date: today, time: null } : null;
  const start = task.start ?? draft;
  let c: Changes;
  switch (e.edit) {
    case 'start':
      c = { start: { date: e.date, time: start?.time ?? null }, someday: false, evening: false };
      break;
    case 'quick':
      c = {
        start: { date: e.date, time: start?.time ?? null },
        someday: false,
        evening: e.evening,
      };
      break;
    case 'time': {
      const before = e.which === 'deadline' ? task.deadline : start;
      const kept = e.which === 'deadline' ? task.deadlineReminders : task.reminders;
      const next = { date: before?.date ?? today, time: e.time };
      const one =
        !!next.time !== !!before?.time && kept.length ? [next.time ? 0 : 9 * 60] : undefined;
      c =
        e.which === 'deadline'
          ? { deadline: next, ...(one ? { deadlineReminders: one } : {}) }
          : { start: next, ...(one ? { reminders: one } : {}) };
      break;
    }
    case 'length':
      c = { duration: e.minutes };
      break;
    case 'lengthTyped': {
      const d = parseDuration(e.text);
      if (!d) return undefined;
      c = { duration: d };
      break;
    }
    case 'clearTime':
      // (The chip's `clear`: two changes, one after the other; here one with both.)
      c = {
        ...(start?.time ? changes(task, { edit: 'time', which: 'start', time: null }, today) : {}),
        duration: null,
      };
      break;
    case 'deadline':
      c =
        e.date === null
          ? { deadline: null, deadlineReminders: [] }
          : { deadline: { date: e.date, time: task.deadline?.time ?? null } };
      break;
    case 'someday':
      c = { start: null, reminders: [], repeat: null, someday: true };
      break;
    case 'clear':
      c = {
        start: null,
        reminders: [],
        repeat: null,
        someday: false,
        deadline: null,
        deadlineReminders: [],
      };
      break;
    case 'repeat': {
      const r = repeatEdit(task.repeat, e.change, start?.date ?? null, today);
      if (r === undefined) return undefined;
      const end = r?.last && start ? monthEnd(start.date) : null;
      c = {
        repeat: r,
        ...(end && start && end !== start.date ? { start: { ...start, date: end } } : {}),
      };
      break;
    }
  }
  const needs = ['reminders', 'repeat', 'duration', 'evening'].some((k) => c[k] !== undefined);
  if (!task.start && draft && needs && c.start === undefined && c.someday === undefined)
    c = { start: draft, someday: false, ...c };
  return c;
}

const TODAY = '2026-12-17';
const base: Task = {
  start: null,
  deadline: null,
  reminders: [],
  deadlineReminders: [],
  repeat: null,
  someday: false,
  evening: false,
};
const TASKS: Record<string, Task> = {
  none: base,
  someday: { ...base, someday: true },
  allDay: { ...base, start: { date: '2026-12-20', time: null }, reminders: [540] },
  timed: { ...base, start: { date: '2026-12-17', time: '14:30' }, reminders: [0, -15] },
  lasting: { ...base, start: { date: '2026-12-17', time: '23:30' }, duration: 45 },
  days: { ...base, start: { date: '2026-12-30', time: null }, duration: 3 * 24 * 60 },
  evening: { ...base, start: { date: '2026-12-17', time: null }, evening: true },
  deadline: {
    ...base,
    deadline: { date: '2026-12-22', time: '17:00' },
    deadlineReminders: [-60],
  },
  weekly: {
    ...base,
    start: { date: '2026-12-17', time: null },
    repeat: { freq: 'weekly', interval: 2, days: [1, 4], until: '2027-03-01' },
  },
  workdays: {
    ...base,
    start: { date: '2026-12-18', time: '08:00' },
    repeat: { freq: 'weekly', interval: 1, days: [1, 2, 3, 4, 5], from: 'done' },
  },
  monthly: {
    ...base,
    start: { date: '2026-12-17', time: null },
    repeat: { freq: 'monthly', interval: 1, left: 3, paused: true },
  },
  monthEnd: {
    ...base,
    start: { date: '2027-02-28', time: null },
    repeat: { freq: 'monthly', interval: 1, day: 31, last: true },
  },
  yearly: { ...base, repeat: { freq: 'yearly', interval: 999 } },
};
const EDITS: Edit[] = [
  { edit: 'start', date: '2026-12-24' },
  { edit: 'quick', date: TODAY, evening: true },
  { edit: 'quick', date: '2026-12-21', evening: false },
  { edit: 'time', which: 'start', time: '09:15' },
  { edit: 'time', which: 'start', time: null },
  { edit: 'time', which: 'deadline', time: '23:59' },
  { edit: 'time', which: 'deadline', time: null },
  { edit: 'length', minutes: 45 },
  { edit: 'length', minutes: DAY_DURATIONS[0]! },
  { edit: 'length', minutes: null },
  { edit: 'lengthTyped', text: '1h 15m' },
  { edit: 'lengthTyped', text: 'long' },
  { edit: 'clearTime' },
  { edit: 'deadline', date: '2026-12-31' },
  { edit: 'deadline', date: null },
  { edit: 'someday' },
  { edit: 'clear' },
  ...(['none', 'day', 'week', 'month', 'year'] as const).map((unit): Edit => ({
    edit: 'repeat',
    change: { edit: 'unit', unit },
  })),
  ...[true, false].map((workdays): Edit => ({
    edit: 'repeat',
    change: { edit: 'daily', workdays },
  })),
  ...[0, 1, 3, 4, 6].map((day): Edit => ({ edit: 'repeat', change: { edit: 'day', day } })),
  ...[true, false].map((on): Edit => ({ edit: 'repeat', change: { edit: 'last', on } })),
  ...[1, -1].map((by): Edit => ({ edit: 'repeat', change: { edit: 'step', by } })),
  ...[true, false].map((on): Edit => ({ edit: 'repeat', change: { edit: 'fromDone', on } })),
  ...(['never', 'date', 'count'] as const).map((end): Edit => ({
    edit: 'repeat',
    change: { edit: 'end', end },
  })),
  { edit: 'repeat', change: { edit: 'until', date: '2027-06-30' } },
  ...[0, 7, 10_000].map((count): Edit => ({ edit: 'repeat', change: { edit: 'left', count } })),
  ...[true, false].map((on): Edit => ({ edit: 'repeat', change: { edit: 'paused', on } })),
];

const RULES = Object.values(TASKS)
  .map((t) => t.repeat)
  .filter((r): r is RepeatRule => !!r);
const STARTS = ['2026-12-17', '2027-01-31', '2027-02-28', '2028-02-29', '2026-12-20'];

/** Lengths as typed, readable and not. */
const TYPED = [
  ...['75', ' 75 ', '5', '4', '0', '007', '1:15', '01:05', '0:04', '123:00', '1:5', ':30', '99:99'],
  ...['1h', '1 h', '1h15', '1h 15m', '1h15min', '1 hr 5', '2 hrs', '1 hour 1 minute', '2 Hours'],
  ...['1.5h', '1,5 h', '1.25 std.', '1.h', '.5h', '1.5', '1,5', '1.2.3h', '0.01h', '2 Stunden'],
  ...['1 std.30', '1 std 30 minuten', '1 Stunde', '20 min', '20 mins', '20 m', '20minutes'],
  ...['3 days', '3d', '1 day', '2 Tage', '1 tag', '1.5 days', '366 d', '367 d', '3 days 2h'],
  ...['', ' ', 'h', 'min', 'long', '15 x', '1h 2h', '1h m', '1 h .5', '-5', '1h -5', '1h 5 m 3'],
  ...['527040', '527041', '99999999999999999999999', '9999999999999999h', '1 2', '1m 2', '１５'],
];
const LENGTHS = [
  ...[1, 5, 15, 45, 59, 60, 61, 75, 90, 120, 180, 24 * 60, 25 * 60],
  ...DAY_DURATIONS,
  2 * 24 * 60 + 30,
];

describe('the When picker for the Rust core', () => {
  it('matches the committed vectors', () => {
    const edits = Object.entries(TASKS).flatMap(([name, task]) =>
      EDITS.map((edit) => ({ task: name, edit, changes: changes(task, edit, TODAY) ?? null })),
    );
    const rules = RULES.flatMap((rule) =>
      STARTS.map((start) => ({
        rule,
        start,
        unit: repeatUnit(rule),
        workdays: isWorkdays(rule),
        ruleDays: ruleDays(rule, start),
        monthDay: monthDay(rule, start),
        toggled: [0, 1, 2, 3, 4, 5, 6].map((d) => toggleDay(rule, d, start)),
        units: (['none', 'day', 'week', 'month', 'year'] as const).map((u) => withUnit(rule, u)),
        daily: [withDaily(rule, true), withDaily(rule, false)],
      })),
    );
    const days = Array.from({ length: 14 }, (_, i) => addDays(TODAY, i));
    const weeks = days.map((today) => ({
      today,
      monday: nextMonday(today),
      friday: nextWeekday(5, addDays(today, 1)),
    }));
    const typed = TYPED.map((text) => ({ text, minutes: parseDuration(text) }));
    const lengths = LENGTHS.map((minutes) => ({ minutes, label: durationLabel(minutes) }));
    const now = JSON.parse(
      JSON.stringify({ today: TODAY, tasks: TASKS, edits, rules, weeks, typed, lengths }),
    ) as unknown;
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
