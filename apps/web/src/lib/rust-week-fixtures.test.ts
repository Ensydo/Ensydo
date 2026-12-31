import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { formatHlc, PAYLOAD_SCHEMA, project, type LocalRecord } from '@ensydo/kernel';
import { weekBack } from './week';

/**
 * Vectors for the Rust core's Your week (`crates/ensydo-core/src/screens/week.rs`,
 * `tests/screens_week.rs`): what the web's `weekBack` makes of the same records.
 *
 * After changing it: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-week` in `apps/web`, then
 * `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/week.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const ME = 'u1';
const TODAY = '2026-12-31';
const NOW = Date.parse(`${TODAY}T12:00:00Z`);
const day = (n: number) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const due = (n: number) => ({ date: day(n), time: null });
/** Noon UTC, `n` days from today: the same date in every zone the tests run in */
const done = (n: number, by: string | null = ME) => ({
  completedAt: `${day(n)}T12:00:00.000Z`,
  ...(by ? { completedBy: by } : {}),
});

let seq = 0;
const record = (id: string, spaceId: string, fields: Record<string, unknown>, type = 'item') => ({
  id,
  spaceId,
  payload: {
    schema: PAYLOAD_SCHEMA,
    t: formatHlc({ wall: NOW - 86_400_000 + 60_000 * ++seq, counter: 0, device: 'dev1' }),
    type,
    fields,
  },
});
const list = (id: string, order: string, fields: Record<string, unknown> = {}) =>
  record(id, id, { name: id, order, deletedAt: null, ...fields }, 'list');
const task = (id: string, l: string, fields: Record<string, unknown>) =>
  record(id, l, { kind: 'task', title: id, order: `a${seq}`, ...fields });

const RECORDS = [
  list('home', 'a0'),
  list('work', 'a1'),
  list('looked', 'a2'),
  list('gone', 'a3', { archivedAt: '2026-12-01T00:00:00.000Z' }),
  // Done: today, the first of the seven days, and the day before it (not in the week)
  task('d0', 'home', done(0)),
  task('d1', 'work', done(0, null)),
  task('d6', 'home', done(-6)),
  task('d7', 'home', done(-7)),
  // Given up, someone else's, in an archived list: not what the user got done
  task('dropped', 'home', { ...done(-1), cancelled: true }),
  task('theirs', 'work', done(-1, 'u2')),
  task('archived', 'gone', done(-1)),
  // One the user ticked off in a list they may only look at now still was theirs
  task('looked-done', 'looked', done(-2)),
  // Waiting: a day short of a week, a week, just under and at two weeks, and at two months
  task('w6', 'home', { start: due(-6) }),
  task('w7', 'home', { start: due(-7) }),
  task('w13', 'work', { deadline: due(-13) }),
  task('w14', 'work', { start: due(-20), deadline: due(-14) }),
  task('w59', 'home', { deadline: due(-59) }),
  task('w60', 'home', { start: due(-60), assignee: ME }),
  // The same day: the more important first, then by ID
  task('w7b', 'work', { start: due(-7), priority: 3 }),
  task('w7a', 'work', { start: due(-7) }),
  // A start ahead with a missed deadline waits since the deadline
  task('w9', 'work', { start: due(3), deadline: due(-9) }),
  // Not the user's to move, or put off on purpose
  task('someday', 'home', { start: due(-30), someday: true }),
  task('note', 'home', { kind: 'note', start: due(-30) }),
  task('for-u2', 'work', { start: due(-30), assignee: 'u2' }),
  task('left', 'home', { start: due(-8), assignee: 'u3' }),
  task('looked-open', 'looked', { start: due(-30) }),
  task('archived-open', 'gone', { start: due(-30) }),
  task('trashed', 'home', { start: due(-30), deletedAt: '2026-12-20T00:00:00.000Z' }),
  task('undated', 'home', {}),
];

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});

describe('week.fixture.json', () => {
  it('holds what the web says of the week', () => {
    const view = project(
      RECORDS.map(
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
      { me: () => ME },
    );
    // u3 left `home`: their task there is nobody's.
    const people = { home: [ME], work: [ME, 'u2'], looked: [ME, 'u2'] };
    const week = (records: typeof view, all: boolean) => {
      const w = weekBack(records, {
        today: TODAY,
        me: ME,
        all,
        watched: (l) => l.id === 'looked',
        assigneeOf: (t) =>
          t.assignee && people[t.listId as keyof typeof people].includes(t.assignee)
            ? t.assignee
            : null,
      });
      return {
        ...w,
        waiting: w.waiting.map(({ task: t, ...rest }) => ({ id: t.id, ...rest })),
      };
    };
    const few = week(view, false);
    const all = week(view, true);
    expect(few.done).toBe(4);
    expect(few.waiting.map((w) => w.id)).toEqual(['w60', 'w59', 'w14', 'w13', 'w9']);
    expect(few.waitingCount).toBe(all.waiting.length);
    const now = { today: TODAY, me: ME, people, records: RECORDS, few, all };
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
