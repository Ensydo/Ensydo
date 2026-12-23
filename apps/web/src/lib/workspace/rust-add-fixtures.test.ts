import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The same stand-ins as actions-add.svelte.test.ts: the real ones reach SvelteKit's runtime.
vi.mock('#lib/undo.js', () => ({ undoable: () => {}, deferred: () => {} }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { note: () => {}, warn: () => {} } }));
/** The user's automatic reminder, as each case sets it */
const synced = vi.hoisted(() => ({
  defaultReminder: { current: 0 as number | null },
  linkTitles: { current: false },
}));
vi.mock('#lib/app.svelte.js', () => ({
  app: { tagColors: {}, setTagColors: () => {}, me: null, synced },
}));
vi.mock('#lib/tips.svelte.js', () => ({ tips: {} }));
vi.mock('#lib/report.js', () => ({
  reportError: vi.fn(),
  reportProblem: vi.fn(),
  reportDev: vi.fn(),
}));
vi.mock('#lib/guide.svelte.js', () => ({ guide: { send: () => {} } }));
vi.mock('#lib/chrome-motion.svelte.js', () => ({ chromeChanging: () => {} }));
vi.mock('#lib/nav.svelte.js', async (original) => ({
  ...(await original<typeof import('#lib/nav.svelte.js')>()),
  rememberTask: () => {},
}));
/** What each new task was created with: its list and `createItem`'s values */
const created = vi.hoisted(() => [] as { listId: string; values: Record<string, unknown> }[]);
vi.mock('@ensydo/kernel', async (original) => ({
  ...(await original<typeof import('@ensydo/kernel')>()),
  createItem: (_engine: unknown, listId: string, values: Record<string, unknown>) => {
    created.push({ listId, values });
    return Promise.resolve(`new${created.length}`);
  },
}));
vi.stubGlobal('matchMedia', () => ({ matches: false }));
vi.stubGlobal('document', {
  documentElement: { dataset: {}, style: { getPropertyValue: () => '' } },
  querySelector: () => null,
  querySelectorAll: () => [],
  visibilityState: 'visible',
});
vi.stubGlobal('requestAnimationFrame', () => 0);

import {
  addDays,
  coldCutoff,
  isCold,
  isLater,
  itemPayload,
  localDate,
  parseMarks,
  parseNoteMarks,
  parseQuickAdd,
  PAYLOAD_SCHEMA,
  project,
  type Due,
  type ListName,
  type LocalRecord,
  type View,
  utf8,
} from '@ensydo/kernel';
import { hhmm, minuteAt } from '#lib/calendar-layout.js';
import type { NewTask } from '#lib/new-task.js';
import { TaskActions } from './actions.svelte.js';
import { TaskFilter } from './filter.svelte.js';
import { NOTE_PREFIX } from './views.js';
import type { Workspace } from './workspace.svelte.js';

/**
 * Vectors for the Rust core's quick add commit (crates/ensydo-core `features/add.rs`,
 * `tests/add.rs`): what typed into quick add on a screen becomes as a new task. Runs the web's
 * real `TaskActions.addTask` (its place, the note and Someday rules, the tag, the automatic
 * reminder) on the real quick-add parse; `createItem` is caught and its values made into the
 * payload with core's `itemPayload`. What `NewTaskDraft.svelte` does between the parse and
 * `onadd` lives in a component, so `submitted` below follows its `blank`, `parsed`, `marks`,
 * `goesTo`, `shown` and `submit` for a draft nothing was picked in by hand.
 * The page filter is the real `TaskFilter` with the case's picks (its `forNew`).
 * After changing either: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-add` in `apps/web`, then
 * `pnpm format` (Prettier formats the file; this test compares it as `JSON.stringify` writes it,
 * key order included, as `tests/add.rs` does).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/add.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const ME = id(1);
const T = '00000000100aadev1';
/** Sunday, 11 October 2026, 10:00 in Berlin */
const BERLIN_10AM = 1_791_705_600_000;
/** Monday, 12 October 2026, 04:00 in Berlin; still Sunday evening in New York */
const NIGHT = 1_791_770_400_000;
const DAY = 24 * 3600 * 1000;

const INBOX = id(10);
const WORK = id(11);
const SHOPPING = id(12);
const BOOK = id(13);
const AREA = id(14);
const ROUTINES = id(15);
const SEC_A = id(20);
const SEC_B = id(21);
const ANN = id(2);
const BOB = id(3);

type From =
  | { from: 'today' | 'upcoming' | 'someday' | 'notes' | 'other' }
  | { from: 'tag'; tag: string }
  | { from: 'calendar'; date: string; minute?: number | null; end?: number }
  | { from: 'list'; id: string; place?: { section: string | null } };

interface Case {
  name: string;
  zone: string;
  language: { language: string; dayFirst: boolean };
  now: number;
  /** settings' `defaultReminder`; undefined: no settings record */
  defaultReminder?: number | null;
  from: From;
  notebooks?: string[];
  /** The page filter's picks: its tags and people (`TaskFilter.tags`, `assignees`) */
  filter?: { tags: string[]; assignees: Record<string, 'in' | 'out'> };
  /** What's typed, one add after another */
  adds: { text: string; ignored?: string[]; note?: boolean }[];
}

const record = (rid: string, spaceId: string, payload: Record<string, unknown>): LocalRecord => ({
  id: rid,
  spaceId,
  keyId: `${spaceId}:1`,
  payload: { schema: PAYLOAD_SCHEMA, t: T, ...payload } as LocalRecord['payload'],
  seq: 1,
  dirty: false,
  rev: 1,
  synced: null,
  pending: null,
});

const list = (lid: string, fields: Record<string, unknown>) =>
  record(lid, lid, { type: 'list', fields: { deletedAt: null, ...fields } });
const section = (sid: string, lid: string, name: string, order: string) =>
  record(sid, lid, { type: 'section', fields: { name, order } });
const task = (tid: number, lid: string, order: string, fields: Record<string, unknown> = {}) =>
  record(id(tid), lid, { type: 'item', fields: { title: `t${tid}`, order, ...fields } });

/** Every case's records: lists of each kind, sections, tasks open, done, cold and nested */
function records(now: number): LocalRecord[] {
  const ago = (days: number) => new Date(now - days * DAY).toISOString();
  return [
    list(INBOX, { name: 'Inbox', order: 'a0', inbox: true }),
    list(WORK, { name: 'Work', order: 'a1' }),
    list(SHOPPING, { name: 'Shopping', order: 'a2' }),
    list(BOOK, { name: 'Journal', order: 'a3' }),
    list(AREA, { name: 'Areaname', order: 'a4', kind: 'area' }),
    list(ROUTINES, { name: 'Routines', order: 'a5', forRoutine: true }),
    section(SEC_A, WORK, 'Doing', 'a0'),
    section(SEC_B, WORK, 'Later', 'a1'),
    task(100, INBOX, 'a0'),
    task(101, INBOX, 'a3'),
    // Done a while ago with a later order: not in the view, so not the end (hotOf).
    task(102, INBOX, 'a7', { completedAt: ago(30) }),
    // Done lately: the end counts it.
    task(103, INBOX, 'a4', { completedAt: ago(1) }),
    // A subtask: not the end either.
    task(104, INBOX, 'a9', { parent: id(100) }),
    task(110, WORK, 'a0'),
    task(111, WORK, 'a1', { section: SEC_A }),
    task(112, WORK, 'a5', { section: SEC_A }),
    task(113, WORK, 'Zz', { section: SEC_B }),
    // A section that's gone counts as none.
    task(114, WORK, 'a2', { section: id(99) }),
  ];
}

const BERLIN = { zone: 'Europe/Berlin', language: { language: 'en', dayFirst: true } };
const at = (from: From, adds: Case['adds'], name: string, more: Partial<Case> = {}): Case => ({
  name,
  ...BERLIN,
  now: BERLIN_10AM,
  from,
  adds,
  ...more,
});

const CASES: Case[] = [
  at({ from: 'today' }, [{ text: 'Buy milk' }], 'today-plain'),
  at({ from: 'today' }, [{ text: 'Call mom tomorrow 3pm #home !high' }], 'today-dated'),
  at({ from: 'today' }, [{ text: 'Read this evening' }], 'today-evening'),
  at({ from: 'upcoming' }, [{ text: 'Plan the trip' }], 'upcoming'),
  at({ from: 'someday' }, [{ text: 'Learn the piano' }], 'someday'),
  at({ from: 'someday' }, [{ text: 'Learn the piano friday' }], 'someday-dated'),
  at({ from: 'other' }, [{ text: 'Water plants every monday {fri}' }], 'repeat-deadline'),
  at({ from: 'other' }, [{ text: 'Dentist friday 10am' }], 'reminder-picked', {
    defaultReminder: -15,
  }),
  at({ from: 'other' }, [{ text: 'Dentist friday 10am' }], 'reminder-none', {
    defaultReminder: null,
  }),
  at({ from: 'notes' }, [{ text: 'Ideas for the garden tomorrow' }], 'notes-view'),
  at({ from: 'other' }, [{ text: 'Recipe #food tomorrow', note: true }], 'note-kind'),
  at({ from: 'other' }, [{ text: 'note:  the shopping list #home' }], 'note-prefix'),
  at({ from: 'tag', tag: 'errands' }, [{ text: 'Fix the bike' }], 'tag'),
  at({ from: 'tag', tag: 'errands' }, [{ text: 'Fix the bike #Errands' }], 'tag-typed'),
  at({ from: 'list', id: WORK }, [{ text: 'Write the report' }], 'list-first-section'),
  at(
    { from: 'list', id: WORK, place: { section: null } },
    [{ text: 'Write the report' }],
    'list-no-section',
  ),
  at({ from: 'list', id: WORK, place: { section: SEC_B } }, [{ text: 'Later on' }], 'list-section'),
  at({ from: 'list', id: WORK }, [{ text: 'Eggs ~shopping' }], 'list-named'),
  at({ from: 'today' }, [{ text: 'Eggs ~work tomorrow' }], 'today-named-list'),
  at({ from: 'list', id: AREA }, [{ text: 'Not into an area' }], 'list-area'),
  at(
    { from: 'calendar', date: '2026-11-04', minute: 9 * 60 + 50 },
    [{ text: 'Call the bank' }],
    'calendar-hour',
  ),
  at(
    { from: 'calendar', date: '2026-11-04', minute: 24 * 60 - 2 },
    [{ text: 'Last call' }],
    'calendar-late',
  ),
  at({ from: 'calendar', date: '2026-11-04' }, [{ text: 'Pack' }], 'calendar-day'),
  at(
    { from: 'calendar', date: '2026-11-04', minute: 9 * 60 + 10, end: 10 * 60 + 20 },
    [{ text: 'Workshop' }],
    'calendar-dragged',
  ),
  at(
    { from: 'calendar', date: '2026-11-04', minute: 600 },
    [{ text: 'Pay rent friday' }],
    'calendar-typed-date',
  ),
  at({ from: 'list', id: BOOK }, [{ text: 'Dear diary tomorrow' }], 'notebook', {
    notebooks: [BOOK],
  }),
  at({ from: 'today' }, [{ text: 'A ~journal' }], 'notebook-named', { notebooks: [BOOK] }),
  at({ from: 'today' }, [{ text: 'One' }, { text: 'Two' }, { text: 'Three' }], 'one-after-another'),
  at({ from: 'today' }, [{ text: '   ' }, { text: 'After nothing' }], 'nothing-typed'),
  at({ from: 'today' }, [{ text: '#home !high' }], 'only-marks'),
  at({ from: 'today' }, [{ text: 'Call Bob tomorrow', ignored: ['tomorrow'] }], 'unmarked'),
  at({ from: 'today' }, [{ text: 'Zahnarzt morgen um 10 Uhr #arzt' }], 'german', {
    language: { language: 'de', dayFirst: true },
  }),
  at({ from: 'today' }, [{ text: 'Buy milk #errands' }], 'filter-tags', {
    filter: { tags: ['home', 'Errands'], assignees: {} },
  }),
  at({ from: 'tag', tag: 'errands' }, [{ text: 'Fix the bike' }], 'filter-tag-view', {
    filter: { tags: ['errands', 'bike'], assignees: { [BOB]: 'out' } },
  }),
  at({ from: 'list', id: WORK }, [{ text: 'Write the report' }], 'filter-person', {
    filter: { tags: [], assignees: { [ANN]: 'in', [BOB]: 'out' } },
  }),
  at({ from: 'list', id: WORK }, [{ text: 'Eggs ~shopping' }], 'filter-person-elsewhere', {
    filter: { tags: ['home'], assignees: { [ANN]: 'in' } },
  }),
  at({ from: 'list', id: WORK }, [{ text: 'Write the report' }], 'filter-two-people', {
    filter: { tags: [], assignees: { [ANN]: 'in', [BOB]: 'in' } },
  }),
  at({ from: 'list', id: WORK }, [{ text: 'Write the report' }], 'filter-nobody', {
    filter: { tags: [], assignees: { none: 'in' } },
  }),
  at({ from: 'today' }, [{ text: 'Ideas', note: true }], 'filter-note', {
    filter: { tags: ['home'], assignees: { [ANN]: 'in' } },
  }),
  at({ from: 'today' }, [{ text: 'Late call tomorrow 9pm' }], 'new-york-night', {
    zone: 'America/New_York',
    now: NIGHT,
    language: { language: 'en', dayFirst: false },
  }),
];

/** What `NewTaskDraft.svelte` hands `onadd` for what's typed, nothing picked by hand */
function submitted(view: View, c: Case, input: Case['adds'][number], now: Date): NewTask | null {
  const into = view.lists.filter((l) => l.kind !== 'area' && !l.forRoutine);
  const targets: ListName[] = into.map((l) => ({ id: l.id, name: l.name }));
  const lists = view.lists;
  const firstSection = (lid: string) => lists.find((l) => l.id === lid)?.sections[0]?.id ?? null;
  const reading = { language: c.language.language, dayFirst: c.language.dayFirst };
  const ignored = input.ignored ?? [];
  // MainApp.svelte's QuickAddSheet: `listId` and `defaultDue` (model.defaultStart).
  const listId = c.from.from === 'list' ? c.from.id : (view.inbox?.id ?? '');
  const today = localDate(now);
  const defaultDue: Due | null =
    c.from.from === 'today'
      ? { date: today, time: null }
      : c.from.from === 'upcoming'
        ? { date: addDays(today, 1), time: null }
        : c.from.from === 'calendar'
          ? // CalendarTimeGrid.svelte's phone tap on an hour: `newTask(day, start)`, its half hour.
            {
              date: c.from.date,
              time:
                c.from.minute == null
                  ? null
                  : hhmm(Math.min(24 * 60 - 30, Math.floor((c.from.minute / 60) * 2) * 30)),
            }
          : null;
  // place.svelte.ts `startMaking`: dragged down the hours, `end - start` long (one px a minute).
  const duration =
    c.from.from === 'calendar' && c.from.minute != null && c.from.end != null
      ? (() => {
          const s = Math.min(24 * 60 - 30, Math.floor((c.from.minute / 60) * 2) * 30);
          return Math.max(s + 15, Math.min(24 * 60, minuteAt(c.from.end, 60) + 15)) - s;
        })()
      : null;
  const place = c.from.from === 'list' ? (c.from.place ?? null) : null;
  // blank()
  const target = into.find((l) => l.id === listId) ?? into.find((l) => l.inbox);
  const draftList = target?.id ?? listId;
  const draftSection = place ? place.section : firstSection(draftList);
  const title = input.text;
  const read = (kind: 'task' | 'note') => {
    const noteTitle = kind === 'note' || NOTE_PREFIX.test(title);
    const parsed = noteTitle ? null : parseQuickAdd(title, now, reading, targets, ignored);
    const marks = noteTitle
      ? { ...parseNoteMarks(title, targets, ignored), priority: 0, deadline: null }
      : parseMarks(title, targets, ignored, now, reading);
    return { parsed, marks };
  };
  let kind: 'task' | 'note' = input.note ? 'note' : 'task';
  let { parsed, marks } = read(kind);
  const goesToOf = (m: typeof marks) => (m.rest.trim() && m.listId ? m.listId : draftList);
  // Written into a notebook, it's a note (the draft's $effect).
  if (kind !== 'note' && (c.notebooks ?? []).includes(goesToOf(marks))) {
    kind = 'note';
    ({ parsed, marks } = read(kind));
  }
  const goesTo = goesToOf(marks);
  const goesToSection = goesTo === draftList ? draftSection : firstSection(goesTo);
  const start = kind === 'note' ? null : (parsed?.when ?? defaultDue);
  const repeat = parsed?.repeat ?? null;
  const evening = parsed?.evening ?? false;
  const deadline = marks.rest.trim() ? marks.deadline : null;
  const tags = marks.rest.trim() ? [...new Set([...marks.tags])] : [];
  // submit()
  const text = (parsed?.text || marks.rest.trim() || title).replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return {
    title: text,
    listId: goesTo,
    start,
    reminders: [],
    repeat,
    deadline,
    deadlineReminders: [],
    ...(duration ? { duration } : {}),
    ...(evening && start ? { evening: true } : {}),
    tags,
    priority: marks.priority,
    body: '',
    section: goesToSection,
    assignee: null,
    ...(kind === 'note' ? { kind: 'note' as const } : {}),
  };
}

/** Runs a case through the web's code: what each add made, or null where nothing was added */
async function run(c: Case) {
  const was = env.TZ;
  env.TZ = c.zone;
  try {
    const now = new Date(c.now);
    vi.setSystemTime(now);
    synced.defaultReminder.current = c.defaultReminder === undefined ? 0 : c.defaultReminder;
    const all = records(c.now);
    const cutoff = coldCutoff(c.now);
    const view = project(
      all.filter((r) => !isLater(r) && !isCold(r, cutoff)),
      { inboxName: () => 'Inbox', me: () => ME },
    );
    const current =
      c.from.from === 'list' ? c.from.id : c.from.from === 'tag' ? 'tag' : c.from.from;
    const ws = {
      nav: {
        tag: c.from.from === 'tag' ? c.from.tag : null,
        current,
        list: view.lists.find((l) => l.id === current) ?? null,
        isNotebook: (lid: string | null | undefined) => !!lid && (c.notebooks ?? []).includes(lid),
      },
      filter: { active: false } as { active: boolean } | TaskFilter,
      sel: { selectedId: null },
      data: {
        // (Never read again meanwhile: the view lags behind the adds, as it can.)
        view,
        engine: () => ({ storage: { get: () => Promise.resolve(undefined) } }),
        edit: <R>(fn: () => Promise<R>) => fn(),
      },
    };
    if (c.filter) {
      const filter = new TaskFilter(ws as unknown as Workspace);
      filter.tags = c.filter.tags;
      for (const [who, pick] of Object.entries(c.filter.assignees)) filter.assignees.set(who, pick);
      ws.filter = filter;
    }
    const actions = new TaskActions(ws as unknown as Workspace);
    const out: unknown[] = [];
    for (const input of c.adds) {
      created.length = 0;
      const t = submitted(view, c, input, now);
      if (t) await actions.addTask(t);
      const made = created[0];
      out.push(
        made
          ? {
              listId: made.listId,
              order: made.values.order,
              fields: itemPayload(ME, made.values as never, T).fields,
            }
          : null,
      );
    }
    return out;
  } finally {
    if (was === undefined) delete env.TZ;
    else env.TZ = was;
  }
}

describe('the Rust core’s quick add fixtures', () => {
  // Not Intl: the kernel reads a zone's offsets from Intl.DateTimeFormat, which the fake one
  // answers in the zone the process had when it was made.
  beforeEach(() =>
    vi.useFakeTimers({
      toFake: [
        'Date',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'setImmediate',
        'clearImmediate',
      ],
    }),
  );
  afterEach(() => vi.useRealTimers());

  it('add.fixture.json holds what quick add and addTask make', async () => {
    const cases = [];
    for (const c of CASES) {
      cases.push({
        name: c.name,
        zone: c.zone,
        language: c.language,
        now: c.now,
        defaultReminder: c.defaultReminder === undefined ? 'unset' : c.defaultReminder,
        from: c.from,
        notebooks: c.notebooks ?? [],
        filter: c.filter ?? null,
        adds: c.adds.map((a) => ({ text: a.text, ignored: a.ignored ?? [], note: !!a.note })),
        made: await run(c),
      });
    }
    // Setting TZ moves Date's zone in this process: check it did, or the fixture says nothing.
    const ny = cases.find((c) => c.name === 'new-york-night');
    expect(JSON.stringify(ny?.made)).toContain('2026-10-12');
    // The records each case starts with, by its time (how long ago things were done counts).
    const byTime = Object.fromEntries(
      [...new Set(CASES.map((c) => c.now))].map((t) => [t, records(t)]),
    );
    const now = JSON.parse(JSON.stringify({ me: ME, records: byTime, cases }));
    if (update) writeFileSync(file, utf8(`${JSON.stringify(now, null, 2)}\n`));
    // As strings: the key order counts (tests/add.rs compares it).
    const text = new TextDecoder().decode(readFileSync(file));
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
