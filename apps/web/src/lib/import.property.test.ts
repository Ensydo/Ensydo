/**
 * The importers against random files (u6vvre0Z): what another app exported, written the way the
 * format says (quoted CSV fields, escaped and folded iCalendar lines, JSON), comes back with
 * every task's title and notes as they were; pasted text of any shape makes well-formed tasks;
 * and a file that isn't one is refused with the importer's own error, never a crash. The examples
 * are in ticktick.test.ts, vtodo.test.ts, google-tasks.test.ts and pasted.test.ts.
 * Runs: @ensydo/test-support/fuzz.
 */
import { fuzz } from '@ensydo/test-support/fuzz';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { NotGoogleTasksError, parseGoogleTasks } from './google-tasks';
import { parsePasted } from './pasted';
import { parseCsv, parseTickTick } from './ticktick';
import { NoTasksError, NotICalendarError, parseVtodo } from './vtodo';

/** Text people put in a task, and what formats escape: quotes, commas, semicolons, breaks */
const PIECES = [
  'milk',
  'Call mom',
  'Größe',
  '😀',
  'a,b',
  'x;y',
  '"quoted"',
  "it's",
  '\\',
  '\\n',
  '\t',
  ' ',
  '  ',
  '\n',
  '\r\n',
  ',',
  ';',
  ':',
  '"',
  '#tag',
  'https://a.b/c?d=e&f',
  '<b>',
  '=1+1',
  'ä'.repeat(40),
];
const piece = fc.constantFrom(...PIECES);
const anyText = fc.oneof(
  fc.array(piece, { maxLength: 8 }).map((p) => p.join('')),
  fc.string({ maxLength: 60, unit: 'grapheme' }),
);
/** A title: something left after trimming (the importers trim, and skip empty ones) */
const title = anyText.map((t) => t.trim()).filter((t) => t !== '');

describe('CSV (TickTick backups)', () => {
  /** RFC 4180: every field quoted, quotes doubled */
  const csv = (rows: string[][]) =>
    rows.map((r) => r.map((f) => `"${f.replace(/"/g, '""')}"`).join(',')).join('\r\n');

  it('reads every field back as it was written', () => {
    const rows = fc.array(fc.array(anyText, { minLength: 2, maxLength: 5 }), { maxLength: 6 });
    fc.assert(
      fc.property(rows, (r) => {
        expect(parseCsv(csv(r))).toEqual(r);
      }),
      fuzz(),
    );
  });

  it("reads a backup's tasks with their titles and lists", () => {
    const HEADER = ['Folder Name', 'List Name', 'Title', 'Content', 'Status', 'taskId'];
    const task = fc.record({ list: title, title, content: anyText });
    fc.assert(
      fc.property(fc.array(task, { minLength: 1, maxLength: 6 }), (tasks) => {
        const text = csv([
          ['Date: 2026-11-27'],
          HEADER,
          ...tasks.map((t, i) => ['', t.list, t.title, t.content, '0', `id${i}`]),
        ]);
        const lists = parseTickTick(text);
        const read = lists.flatMap((l) => l.tasks.map((t) => ({ list: l.name, title: t.title })));
        expect(
          read.toSorted((a, b) =>
            `${a.title}\u0000${a.list}`.localeCompare(`${b.title}\u0000${b.list}`),
          ),
        ).toEqual(
          tasks
            .map((t) => ({ list: t.list, title: t.title }))
            .toSorted((a, b) =>
              `${a.title}\u0000${a.list}`.localeCompare(`${b.title}\u0000${b.list}`),
            ),
        );
      }),
      fuzz(),
    );
  });
});

describe('iCalendar (.ics)', () => {
  /** TEXT values escaped (RFC 5545 3.3.11) */
  const escaped = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  /** Lines folded at 75 octets, never inside a character (3.1) */
  const folded = (line: string) => {
    const out: string[] = [];
    let cur = '';
    let bytes = 0;
    for (const c of line) {
      const n = new TextEncoder().encode(c).length;
      if (bytes + n > (out.length ? 74 : 75)) {
        out.push(cur);
        cur = '';
        bytes = 0;
      }
      cur += c;
      bytes += n;
    }
    out.push(cur);
    return out.join('\r\n ');
  };
  const ics = (todos: { summary: string; description: string }[]) =>
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//fuzz//EN',
      ...todos.flatMap((t, i) => [
        'BEGIN:VTODO',
        `UID:t${i}`,
        folded(`SUMMARY:${escaped(t.summary)}`),
        ...(t.description ? [folded(`DESCRIPTION:${escaped(t.description)}`)] : []),
        'END:VTODO',
      ]),
      'END:VCALENDAR',
    ].join('\r\n');

  it('reads every task back with its title and notes', () => {
    const todo = fc.record({ summary: title, description: anyText });
    fc.assert(
      fc.property(fc.array(todo, { minLength: 1, maxLength: 5 }), (todos) => {
        const list = parseVtodo(ics(todos));
        // (A line break in it comes back as \n, whatever it was.)
        expect(list.tasks.map((t) => t.title)).toEqual(
          todos.map((t) => t.summary.replace(/\r\n/g, '\n')),
        );
        for (const [i, t] of list.tasks.entries()) {
          const notes = todos[i]!.description.replace(/\r\n/g, '\n').trim();
          expect(t.body).toBe(notes === t.title ? '' : notes);
        }
      }),
      fuzz(),
    );
  });

  it("refuses what isn't a calendar with its own error", () => {
    fc.assert(
      fc.property(anyText, (text) => {
        try {
          parseVtodo(text);
        } catch (e) {
          expect(e instanceof NotICalendarError || e instanceof NoTasksError, String(e)).toBe(true);
        }
      }),
      fuzz(),
    );
  });
});

describe('Google Tasks (Tasks.json)', () => {
  const task = fc.record(
    {
      id: fc.uuid(),
      title,
      notes: anyText,
      status: fc.constantFrom('needsAction', 'completed'),
      position: fc.integer({ min: 0, max: 99999 }).map((n) => String(n).padStart(20, '0')),
    },
    { requiredKeys: ['id', 'title'] },
  );
  const file = fc.array(fc.record({ title: anyText, items: fc.array(task, { maxLength: 5 }) }), {
    minLength: 1,
    maxLength: 3,
  });

  it('reads every task back with its title and notes', () => {
    fc.assert(
      fc.property(file, (lists) => {
        const read = parseGoogleTasks(JSON.stringify({ kind: 'tasks#taskLists', items: lists }));
        expect(read).toHaveLength(lists.length);
        for (const [i, l] of lists.entries()) {
          const got = read[i]!.tasks;
          expect(got.map((t) => t.title).toSorted()).toEqual(
            l.items.map((t) => t.title).toSorted(),
          );
          for (const t of l.items) {
            const mine = got.find((g) => g.key === t.id)!;
            expect(mine.body).toBe(t.notes?.trim() ?? '');
            expect(mine.completedAt !== null).toBe(t.status === 'completed');
          }
        }
      }),
      fuzz(),
    );
  });

  it("refuses what isn't an export with its own error", () => {
    const json = fc.oneof(
      fc.json(),
      // The right kind with anything at all in it
      fc.jsonValue().map((items) => JSON.stringify({ kind: 'tasks#taskLists', items })),
      fc
        .array(fc.jsonValue(), { maxLength: 3 })
        .map((items) => JSON.stringify({ kind: 'tasks#taskLists', items: [{ items }] })),
    );
    fc.assert(
      fc.property(json, (text) => {
        try {
          parseGoogleTasks(text);
        } catch (e) {
          expect(e instanceof NotGoogleTasksError, String(e)).toBe(true);
        }
      }),
      fuzz(),
    );
  });
});

describe('pasted text', () => {
  const LINE = [
    '',
    '   ',
    '# Trip',
    '## Before',
    '###### deep',
    '- milk',
    '* eggs',
    '+ x',
    '1. one',
    '2) two',
    '- [ ] open',
    '- [x] done',
    '[X] done too',
    '☐ box',
    '✅ ticked',
    '  - nested',
    '\t- tabbed',
    '    four in',
    '---',
    '***',
    '> quoted',
    '>> - [ ] deeper',
    '- ',
    '•',
    'Call mom tomorrow 3pm',
    'Taxes #home !high {fri}',
    'plain words',
  ];
  const text = fc
    .array(fc.oneof(fc.constantFrom(...LINE), anyText), { maxLength: 12 })
    .map((l) => l.join('\n'));

  it('makes a task of each line with something in it, nested under one above it', () => {
    fc.assert(
      fc.property(text, (t) => {
        const p = parsePasted(t, new Date(2026, 10, 27, 10, 0), 'en');
        const lines = t.split(/\r\n?|\n/).filter((l) => l.trim()).length;
        expect(p.tasks.length).toBeLessThanOrEqual(lines);
        const keys = new Set<string>();
        for (const task of p.tasks) {
          expect(task.title, JSON.stringify(t)).not.toBe('');
          expect(task.title).not.toMatch(/\n/);
          expect(task.title).toBe(task.title.trim());
          // A subtask's parent is a task above it.
          if (task.parentKey !== null) expect(keys).toContain(task.parentKey);
          keys.add(task.key);
          if (task.section !== null) expect(p.sections).toContain(task.section);
        }
      }),
      fuzz(),
    );
  });
});
