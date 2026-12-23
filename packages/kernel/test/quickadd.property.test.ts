/**
 * Quick add's reading of what's typed, against random input (u6vvre0Z): titles made of words that
 * are often dates or marks ("fri", "3pm", "{24.12.}", "#tag", "~Wo", "bis", "every"), in any order
 * and language, on any day. The examples are in quickadd.test.ts; these are the rules every input
 * keeps. Runs: fuzz.ts (CI a fixed few, the nightly thousands).
 */
import fc from 'fast-check';
import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { fuzz } from '../../test-support/src/fuzz';
import { dateSpans, parseQuickAdd, parseWhenText } from '@ensydo/kernel';
import type { ListName, Reading } from '../src/types/quickadd';
import { DueSchema, RepeatSchema } from '@ensydo/kernel';
import type { Due } from '../src/types/schema';

/** Words people type in a task's line, many of them read as dates or marks */
const WORDS = [
  // Titles
  'call',
  'mom',
  'Black',
  'Friday',
  'deals',
  'Sunday',
  'newsletter',
  'Issue',
  '#123',
  'März',
  'Steuer',
  'invoice',
  'a',
  'the',
  'and',
  'x',
  'Größe',
  'café',
  '😀',
  'v2.0',
  '-',
  '–',
  ',',
  '.',
  // Days and times
  'today',
  'tomorrow',
  'yesterday',
  'tonight',
  'mon',
  'fri',
  'friday',
  'next',
  'week',
  'month',
  'monday',
  'noon',
  'midnight',
  'morning',
  'evening',
  '3pm',
  '10am',
  '9',
  '12:30',
  '23:59',
  'at',
  'on',
  'in',
  '2',
  '3',
  'days',
  'weeks',
  'hours',
  'by',
  'until',
  'from',
  'to',
  'this',
  'end',
  'of',
  '24.12.',
  '31.12.',
  '24.12.-31.12.',
  '10/12',
  '2026-11-27',
  '1st',
  'march',
  'december',
  '2027',
  // German
  'heute',
  'morgen',
  'übermorgen',
  'Abend',
  'Freitag',
  'fr',
  'nächste',
  'Woche',
  'um',
  '20',
  'Uhr',
  'bis',
  'ab',
  'in',
  'Tagen',
  'jeden',
  'Montag',
  'Monat',
  // Repeats
  'every',
  'daily',
  'weekly',
  'monthly',
  'yearly',
  'weekday',
  'last',
  'day',
  'other',
  'täglich',
  // Marks
  '#tag',
  '#a/b',
  '#über',
  '!high',
  '!1',
  '!3',
  '!hoch',
  '!nope',
  '~Wo',
  '~Shop',
  '~',
  '{fri}',
  '{next friday}',
  '{24.12.}',
  '{',
  '}',
  '{}',
];

const LISTS: ListName[] = [
  { id: 'l-work', name: 'Work' },
  { id: 'l-shop', name: 'Shopping' },
  { id: 'l-wohn', name: 'Wohnung' },
];

/** What's typed: words from WORDS and anything at all, with odd spacing */
const typed = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.array(fc.constantFrom(...WORDS), { maxLength: 9 }).map((w) => w.join(' ')),
  },
  {
    weight: 2,
    arbitrary: fc
      .array(fc.oneof(fc.constantFrom(...WORDS), fc.constantFrom(' ', '  ', '\t', '\n', '')), {
        maxLength: 14,
      })
      .map((w) => w.join('')),
  },
  { weight: 1, arbitrary: fc.string({ maxLength: 40, unit: 'grapheme' }) },
);

/** Any moment between 2000 and 2100 (to the minute), as the device's clock */
const moment = fc
  .integer({ min: Date.UTC(2000, 0, 1) / 60_000, max: Date.UTC(2100, 0, 1) / 60_000 })
  .map((m) => new Date(m * 60_000));

const reading: fc.Arbitrary<Reading> = fc.record({
  language: fc.constantFrom('en', 'de'),
  dayFirst: fc.boolean(),
  silent: fc.boolean(),
});

/** A day that exists: "2026-02-30" doesn't */
const realDay = (date: string) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
};

const validDue = (due: Due | null) => {
  if (due === null) return;
  expect(v.is(DueSchema, due), JSON.stringify(due)).toBe(true);
  expect(due.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(realDay(due.date), due.date).toBe(true);
  if (due.time !== null && due.time !== undefined)
    expect(due.time).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
};

describe('quick add, any input', () => {
  it('reads every input into a well-formed result', () => {
    fc.assert(
      fc.property(typed, moment, reading, (input, now, r) => {
        const q = parseQuickAdd(input, now, r, LISTS);
        // The title is one line, trimmed, and empty only when nothing was typed.
        expect(q.text).toBe(q.text.replace(/\s+/g, ' ').trim());
        expect(q.text === '').toBe(input.trim() === '');
        // Quick add takes words out of the title, it never makes any up (it may capitalise the
        // first: "On Friday call mom" is "Call mom").
        // A "{…}" deadline taken out can leave the words around it side by side ("call{fri}!").
        const typed = input.toLowerCase();
        // Only one is the deadline: a second one stays in the title ("{{next friday}{fri}" is
        // "{{fri}").
        const braces = /\{[^{}\n]*\}/g;
        const sources = [
          typed,
          typed.replace(braces, ''),
          ...[...typed.matchAll(braces)].map(
            (m) => typed.slice(0, m.index) + typed.slice(m.index + m[0].length),
          ),
        ];
        for (const word of q.text.toLowerCase().split(' ').filter(Boolean))
          expect(
            sources.some((s) => s.includes(word)),
            word,
          ).toBe(true);
        validDue(q.when);
        validDue(q.deadline);
        if (q.repeat) expect(v.is(RepeatSchema, q.repeat), JSON.stringify(q.repeat)).toBe(true);
        // A repeat or the evening needs a day to start on.
        if (q.repeat || q.evening) expect(q.when).not.toBeNull();
        if (q.match !== null) expect(q.when ?? q.repeat).not.toBeNull();
        expect([0, 1, 2, 3]).toContain(q.priority);
        for (const tag of q.tags) {
          expect(tag).not.toBe('');
          expect(input.toLowerCase()).toContain(`#${tag.toLowerCase()}`);
        }
        expect(new Set(q.tags).size).toBe(q.tags.length);
        expect([null, ...LISTS.map((l) => l.id)]).toContain(q.listId);
      }),
      fuzz(),
    );
  });

  it('takes one deadline in braces out and leaves the next one in the title', () => {
    const q = parseQuickAdd(
      '{{next friday}{fri}',
      new Date('2000-01-01T00:00:00Z'),
      { language: 'en', dayFirst: false, silent: false },
      LISTS,
    );
    expect(q.text).toBe('{{fri}');
    expect(q.deadline).toEqual({ date: '2000-01-07', time: null });
  });

  it('marks parts of what was typed, in order and apart', () => {
    fc.assert(
      fc.property(typed, moment, reading, (input, now, r) => {
        const spans = dateSpans(input, now, r, LISTS);
        let end = 0;
        for (const [s, e] of spans) {
          expect(s, JSON.stringify(spans)).toBeGreaterThanOrEqual(end);
          expect(e).toBeGreaterThan(s);
          end = e;
        }
        expect(end).toBeLessThanOrEqual(input.length);
      }),
      fuzz(),
    );
  });

  it("reads the When field's text as a date or not at all", () => {
    fc.assert(
      fc.property(typed, moment, reading, (input, now, r) => {
        const w = parseWhenText(input, now, r);
        if (w === null) return;
        expect(w.when !== null || w.repeat !== null || w.deadline !== null || w.evening).toBe(true);
        validDue(w.when);
        validDue(w.deadline);
      }),
      fuzz(),
    );
  });
});
