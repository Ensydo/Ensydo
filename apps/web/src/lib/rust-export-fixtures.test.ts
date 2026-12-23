import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { normalize, project, type LocalRecord } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import {
  exportAll,
  exportName,
  exportOneList,
  fileSafe,
  repeatText,
  toCsv,
  toJson,
} from './export';

/**
 * Vectors for the Rust kernel's export (`crates/ensydo-kernel/src/export.rs`,
 * `tests/export.rs`): the web's real `exportOneList` + `toJson`, `toCsv` and `exportName` for
 * each list of these records (open, done, won't do and trashed tasks, notes, quoting, repeats,
 * an empty list, the Inbox), and `fileSafe` and `repeatText` on their own; and `exportAll` of
 * these records with `MORE` (a list in the trash, one made for a routine that's left out, habits
 * with a category, archived or not) as everything's export.
 *
 * After changing any of them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-export` in
 * `apps/web`, then `pnpm format` (this test compares the file's values).
 */
const file = `${cwd()}/../../crates/ensydo-kernel/fixtures/export.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const NOW = Date.parse('2026-12-17T23:30:00.000Z');
const INBOX = 'Eingang';
const t = '00000000100aa';

const record = (id: string, spaceId: string, payload: Record<string, unknown>) => ({
  id,
  spaceId,
  payload: normalize({ schema: 4, t, ...payload } as never) as unknown as Record<string, unknown>,
});
const list = (id: string, fields: Record<string, unknown>) =>
  record(id, id, {
    type: 'list',
    fields: { inbox: false, order: 'a0', deletedAt: null, ...fields },
  });
const item = (id: string, spaceId: string, fields: Record<string, unknown>) =>
  record(id, spaceId, {
    type: 'item',
    fields: {
      kind: 'task',
      title: id,
      body: '',
      completedAt: null,
      order: 'a0',
      deletedAt: null,
      ...fields,
    },
  });

const RECORDS = [
  list('inbox', { name: '', inbox: true, order: 'a' }),
  list('L1', {
    name: 'Work, "main" ✓',
    order: 'a1',
    color: 'red',
    icon: 'lucide:house',
    description: 'The **work** list',
  }),
  list('E', { name: '  Ünïcödé / Liste: *neu*?  ', order: 'a2', layout: 'board' }),
  list('A', { name: 'Home', kind: 'area', order: 'a3' }),
  list('L2', {
    name: 'In <area> | "quoted" 🎉',
    order: 'a4',
    parent: 'A',
    archivedAt: '2026-12-01T00:00:00.000Z',
  }),
  list('L3', {
    name: 'x'.repeat(70) + ' \t\u00a0 tail that goes past eighty characters',
    order: 'a5',
  }),
  record('S1', 'L1', {
    type: 'section',
    fields: { name: 'Phase 1', order: 'a0', deletedAt: null },
  }),
  record('S2', 'L1', { type: 'section', fields: { name: '', order: 'a1', deletedAt: null } }),
  item('T1', 'L1', {
    title: 'Write, report',
    body: 'Line 1\nLine "2"\r\nend',
    section: 'S1',
    due: { date: '2026-10-20', time: '09:30' },
    deadline: { date: '2026-10-25', time: null },
    repeat: { freq: 'weekly', interval: 2, days: [1, 3] },
    reminders: [-30, 0, 1.5],
    deadlineReminders: [-1440],
    priority: 3,
    duration: 45,
    tags: ['a', 'b c'],
    pinnedAt: '2026-12-02T00:00:00.000Z',
    assignee: 'u2',
    checklist: {
      c1: { t, fields: { text: 'one, two', done: '2026-10-02T00:00:00Z', order: 'a0' } },
      c2: { t, fields: { text: 'say "hi"', order: 'a1' } },
      c3: { t, fields: { text: 'gone', order: 'a2', deletedAt: '2026-10-02T00:00:00Z' } },
    },
    attachments: {
      a1: {
        t,
        fields: {
          name: 'x, y.pdf',
          type: 'application/pdf',
          size: 12345,
          key: 'SECRETKEY',
          addedAt: '2026-10-03T00:00:00Z',
        },
      },
      a2: { t, fields: { name: 'photo.png', size: 7, key: 'K2', addedAt: '2026-10-04T00:00:00Z' } },
    },
  }),
  item('T2', 'L1', { title: 'Sub', parent: 'T1', order: 'a1', section: 'S2' }),
  item('T3', 'L1', {
    title: 'Done',
    completedAt: '2026-10-05T00:00:00Z',
    order: 'a2',
    repeat: { freq: 'monthly', interval: 1, day: 31, last: true, from: 'done' },
    priority: 1,
  }),
  item('T4', 'L1', { title: 'Gone', deletedAt: '2026-10-06T00:00:00Z', order: 'a3', priority: 2 }),
  item('T5', 'L1', {
    title: "Won't",
    completedAt: '2026-10-07T00:00:00Z',
    cancelled: true,
    order: 'a2',
    repeat: { freq: 'daily', interval: 3 },
  }),
  item('T6', 'L1', {
    kind: 'note',
    title: 'A note',
    body: '# Heading\n\n- [x] done',
    order: 'a4',
    tags: ['Food'],
  }),
  item('T7', 'L1', {
    title: 'Yearly',
    order: 'a5',
    repeat: { freq: 'yearly', interval: 1, from: 'done', end: { count: 3 } },
    start: { date: '2026-12-24' },
  }),
  record('C1', 'L1', {
    type: 'comment',
    fields: {
      item: 'T1',
      author: 'u1',
      body: 'First, "quoted"',
      createdAt: '2026-10-08T00:00:00Z',
      attachments: {
        f1: {
          t,
          fields: { name: 'notes.txt', size: 3, key: 'K3', addedAt: '2026-10-08T00:00:00Z' },
        },
      },
    },
  }),
  record('C2', 'L1', {
    type: 'comment',
    fields: {
      item: 'T1',
      author: 'u2',
      body: 'Second',
      createdAt: '2026-10-09T00:00:00Z',
      editedAt: '2026-10-10T00:00:00Z',
    },
  }),
  item('T8', 'L2', { title: 'Milk', order: 'b' }),
  item('T9', 'L2', { title: 'Eggs\tand\u0001 more', order: 'a' }),
  item('T10', 'inbox', { title: 'Call ☎ Ana' }),
  item('T11', 'L3', { title: 'Only trashed', deletedAt: '2026-12-01T00:00:00Z' }),
];

/** Added for everything's export (`exportAll`) only */
const MORE = [
  list('LT', { name: 'Binned', order: 'a6', deletedAt: '2026-12-05T00:00:00.000Z' }),
  item('T12', 'LT', { title: 'In a binned list' }),
  list('LR', { name: 'Morning', order: 'a7', forRoutine: true }),
  item('T13', 'LR', { title: 'Stretch' }),
  record('cat1', 'me', { type: 'habitCategory', fields: { name: 'Health', order: 'a0' } }),
  record('H1', 'me', {
    type: 'habit',
    fields: {
      name: 'Walk, "daily"',
      description: 'Out **every** day',
      icon: 'footprints',
      color: 'blue',
      goal: { per: 'day', count: 1 },
      order: 'a0',
      startDate: '2026-12-01',
    },
  }),
  record('H1-prefs', 'me', {
    type: 'habitPrefs',
    fields: { habit: 'H1', reminders: ['08:00'], category: 'cat1' },
  }),
  record('H1-log', 'me', {
    type: 'habitLog',
    fields: {
      habit: 'H1',
      user: 'me',
      year: 2026,
      days: {
        '2026-12-15': { t, fields: { count: 1 } },
        '2026-12-16': { t, fields: { count: 0, skipped: true } },
      },
    },
  }),
  record('H2', 'me', {
    type: 'habit',
    fields: {
      name: 'Old habit',
      goal: { per: 'week', count: 3 },
      order: 'a1',
      startDate: '2026-01-01',
    },
  }),
  record('H2-prefs', 'me', {
    type: 'habitPrefs',
    fields: { habit: 'H2', category: 'nope', archivedAt: '2026-06-01T00:00:00.000Z' },
  }),
];

/** Names `fileSafe` must clean as the web does */
const NAMES = [
  '',
  '   ',
  'a/b:c*?',
  'Report <2026> | "final"',
  'tab\there\nnew\u0000line\u001f',
  '\u00a0\u2003wide\u3000space\ufeff',
  'Grüße & Ünïcödé — ok',
  '🎉 party 🎉',
  'y'.repeat(100),
  'é'.repeat(79) + ' end',
  '\\\\server\\share',
];

/** Rules `repeatText` must word as the web does */
const REPEATS = [
  null,
  { freq: 'daily', interval: 1 },
  { freq: 'weekly', interval: 2, days: [1, 3], from: 'done' },
  { freq: 'weekly', interval: 1, days: [] },
  { freq: 'monthly', interval: 1, day: 31, last: true },
  { freq: 'monthly', interval: 4, last: false },
  { freq: 'yearly', interval: 10, from: 'due' },
];

describe('export.fixture.json', () => {
  const local = (records: typeof RECORDS) =>
    project(
      records.map(
        (r) =>
          ({
            ...r,
            keyId: `${r.spaceId}:1`,
            seq: 1,
            dirty: false,
            rev: 1,
            synced: null,
            pending: null,
          }) as unknown as LocalRecord,
      ),
      { inboxName: () => INBOX },
    );

  it('holds each list and everything exported as the web exports them', () => {
    const view = local(RECORDS);
    const now = new Date(NOW);
    const lists = [...view.lists, ...view.archivedLists, ...view.trashedLists].map((l) => ({
      id: l.id,
      json: toJson(exportOneList(l, now)),
      csv: toCsv(l),
      name: exportName(l.name, now),
    }));
    const all = local([...RECORDS, ...MORE]);
    const everything = toJson(exportAll(all, now));
    const data = JSON.parse(
      JSON.stringify({
        now: NOW,
        inboxName: INBOX,
        records: RECORDS,
        lists,
        names: NAMES.map((name) => ({ name, safe: fileSafe(name) })),
        repeats: REPEATS.map((repeat) => ({ repeat, text: repeatText(repeat as never) })),
        all: { more: MORE, json: everything, name: exportName('ensydo', now) },
      }),
    ) as unknown;
    expect(lists.map((l) => l.id)).toEqual(['inbox', 'L1', 'E', 'A', 'L3', 'L2']);
    const exported = JSON.parse(everything) as {
      lists: { id: string }[];
      habits: { id: string; category: string | null; archivedAt: string | null }[];
    };
    expect(exported.lists.map((l) => l.id)).toEqual(['inbox', 'L1', 'E', 'A', 'L3', 'L2', 'LT']);
    expect(exported.habits.map((h) => [h.id, h.category, !!h.archivedAt])).toEqual([
      ['H1', 'Health', false],
      ['H2', null, true],
    ]);
    if (update) writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.parse(text)).toEqual(data);
  });
});
