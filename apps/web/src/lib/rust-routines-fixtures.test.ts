import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import {
  dayProgress,
  routineOf,
  type HabitAmount,
  type HabitDays,
  type HabitGoal,
  type HabitOften,
  type HabitWho,
  type RoutineKind,
} from '@ensydo/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { formats } from './format.svelte';
import { progressText, todayRoutines } from './routine-view';
import type { Habit } from './tasks';

/**
 * The Rust core's Today (`crates/ensydo-core/src/screens/routines.rs`) picks and orders the day's
 * routines as `todayRoutines` does, over the habits the user takes part in (`ListHabits.svelte`):
 * it checks itself against `routines.fixture.json`, which this test keeps equal to what the web
 * gives.
 *
 * After changing either: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-routines` in `apps/web`,
 * then `pnpm format` (this test compares the file as `JSON.stringify` writes it, so formatting
 * doesn't matter).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/routines.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const TODAY = '2026-10-29'; // a Thursday

type Day = { count: number; skipped?: boolean; for?: string };

/** A habit as the view resolves it: its routine read from its fields, one track or people's */
function habit(
  name: string,
  fields: {
    goal?: HabitGoal;
    kind?: RoutineKind;
    often?: HabitOften;
    amount?: HabitAmount;
    who?: HabitWho;
  },
  checkins: Record<string, Day> = {},
  opts: {
    listId?: string;
    byPerson?: Record<string, Record<string, Day>>;
    takesPart?: boolean;
    startDate?: string;
  } = {},
): Habit {
  const goal = fields.goal ?? { per: 'day', count: 1 };
  const routine = routineOf({ ...fields, goal });
  const byPerson = (opts.byPerson ?? {}) as Record<string, HabitDays>;
  const track: HabitDays = opts.byPerson
    ? Object.values(byPerson).reduce<HabitDays>((all, days) => {
        for (const [d, c] of Object.entries(days))
          all[d] = { count: (all[d]?.count ?? 0) + c.count, skipped: false };
        return all;
      }, {})
    : (checkins as HabitDays);
  return {
    id: name,
    name,
    goal,
    icon: null,
    color: null,
    listId: opts.listId ?? null,
    routine,
    mode: 'together',
    takesPart: opts.takesPart ?? true,
    byPerson,
    data: { goal, routine, startDate: opts.startDate ?? '2026-10-01', checkins: track },
  } as unknown as Habit;
}

const chore = (): HabitOften => ({ type: 'every', n: 1, unit: 'week', from: 'done' });
const weekly = { per: 'week', count: 2 } as const;
const turns = { mode: 'turns', members: ['sam', 'robin'] } as HabitWho;
const shared = { robin: { '2026-10-10': { count: 1 } }, sam: { '2026-10-15': { count: 1 } } };

const habits: Habit[] = [
  habit('done', {}, { [TODAY]: { count: 1 } }),
  habit('open', {}),
  habit('twice', { goal: { per: 'day', count: 2 } }, { [TODAY]: { count: 1 } }),
  habit('mondays', { goal: { per: 'day', count: 1, days: [1] } }),
  habit('skipped', {}, { [TODAY]: { count: 0, skipped: true } }),
  habit('later', {}, {}, { startDate: '2026-11-05' }),
  habit('fresh week', { goal: weekly }),
  habit('met', { goal: weekly }, { '2026-10-26': { count: 1 }, '2026-10-27': { count: 1 } }),
  habit('met today', { goal: weekly }, { '2026-10-26': { count: 1 }, [TODAY]: { count: 1 } }),
  habit('last week', { goal: weekly }, { '2026-10-20': { count: 1 }, '2026-10-21': { count: 1 } }),
  // Met in a week from Sunday, not in one from Monday.
  habit('sunday', { goal: weekly }, { '2026-10-25': { count: 1 }, '2026-10-26': { count: 1 } }),
  habit('avoid', { kind: 'avoid' }),
  habit('chore due', { kind: 'chore', often: chore() }, { '2026-10-20': { count: 1 } }),
  habit('chore not yet', { kind: 'chore', often: chore() }, { '2026-10-25': { count: 1 } }),
  habit(
    'chore done',
    { kind: 'chore', often: chore() },
    { '2026-10-20': { count: 1 }, [TODAY]: { count: 1 } },
  ),
  habit('pages', { amount: { target: 20, unit: 'pages', step: 5 } }, { [TODAY]: { count: 12 } }),
  habit('minutes', { amount: { target: 30, unit: 'min', step: 5 } }, { [TODAY]: { count: 10 } }),
  habit('watched', {}, {}, { takesPart: false }),
  habit(
    'one',
    { kind: 'chore', often: chore(), who: { mode: 'one', person: 'sam' } },
    {},
    { listId: 'l', byPerson: {} },
  ),
  habit(
    'turns',
    { kind: 'chore', often: chore(), who: turns },
    {},
    {
      listId: 'l',
      byPerson: shared,
    },
  ),
  habit(
    'turns done',
    { kind: 'chore', often: chore(), who: turns },
    {},
    {
      listId: 'l',
      byPerson: { ...shared, sam: { ...shared.sam, [TODAY]: { count: 1, for: 'robin' } } },
    },
  ),
];

/** Each user, week start and whether the list's people are known */
const contexts: { me: string | null; week: 'mon' | 'sun'; people: string[] | null }[] = [
  { me: null, week: 'mon', people: null },
  { me: 'robin', week: 'mon', people: ['robin', 'sam'] },
  { me: 'sam', week: 'mon', people: ['sam', 'robin'] },
  { me: 'sam', week: 'mon', people: null },
  { me: 'robin', week: 'sun', people: ['robin', 'sam'] },
];

afterEach(() => {
  formats.week = 'auto';
});

describe('routines.fixture.json', () => {
  it('holds what todayRoutines and progressText give', () => {
    const cases = contexts.map(({ me, week, people }) => {
      formats.week = week;
      const shown = todayRoutines(
        habits.filter((h) => h.takesPart),
        TODAY,
        me,
        () => people ?? undefined,
      );
      return {
        me,
        weekStartsOn: week === 'sun' ? 0 : 1,
        people,
        routines: shown.map(({ habit: h, done }) => ({
          id: h.id,
          done,
          fraction: dayProgress(h.data, TODAY).fraction,
          progress: progressText(h, TODAY),
        })),
      };
    });
    const now = { today: TODAY, habits, cases };
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
