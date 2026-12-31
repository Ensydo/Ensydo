import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import {
  cycleDay,
  dayProgress,
  dayTap,
  routineDayState,
  routineOf,
  routineStats,
  shiftDate,
  tapChange,
  tapPlan,
  turnAfter,
  type HabitAmount,
  type HabitDays,
  type HabitGoal,
  type HabitOften,
  type HabitWho,
  type RoutineKind,
} from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import type { CheckinChange } from './habits';
import { addSteps } from './routine-view';
import type { Habit } from './tasks';

/**
 * Vectors for what a tap on a routine writes (`crates/ensydo-kernel/src/routine_taps.rs`,
 * the core's `tests/routine_taps.rs`): `tapChange`, `cycleDay`, `dayTap`, `tapPlan` and
 * `turnAfter` as the web calls them, and its `addSteps`; what lives in Svelte is followed below: `RoutineAsk.svelte`'s slip note, `HabitDetail.svelte`'s minus and Skip
 * today, `RoutineAmount.svelte`'s Skip this day, `HabitTable.svelte`'s tap on a day.
 *
 * After changing any of them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-routine-taps` in
 * `apps/web`, then `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/routine-taps.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const TODAY = '2026-10-29'; // a Thursday
const WEEK_STARTS_ON = 1;

type Day = { count: number; skipped?: boolean; for?: string };

/** A habit as the view resolves it, as `rust-routines-page-fixtures.test.ts` makes them */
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
  opts: { listId?: string; byPerson?: Record<string, Record<string, Day>> } = {},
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
    listId: opts.listId ?? null,
    routine,
    mode: 'together',
    takesPart: true,
    byPerson,
    data: { goal, routine, startDate: '2026-09-01', checkins: track },
  } as unknown as Habit;
}

const chore = (n = 1): HabitOften => ({ type: 'every', n, unit: 'week', from: 'done' });
const pages: HabitAmount = { target: 20, unit: 'pages', step: 5 };
const thrice = { goal: { per: 'day', count: 3 } as const };
const limit: HabitOften = { type: 'times', per: 'day', count: 2 };
const turns = { mode: 'turns', members: ['me', 'sam', 'robin'] } as HabitWho;
const anyone = { mode: 'anyone' } as HabitWho;
/** Every day of the week before today */
const week = Object.fromEntries(
  Array.from({ length: 7 }, (_, i) => [shiftDate(TODAY, -7 + i), { count: 1 }]),
);
const yesterday = shiftDate(TODAY, -1);

const habits = [
  habit('plain', {}),
  habit('plain-done', {}, { [TODAY]: { count: 1 } }),
  habit('plain-skipped', {}, { [TODAY]: { count: 0, skipped: true } }),
  habit('thrice', thrice, { [TODAY]: { count: 1 } }),
  habit('thrice-full', thrice, { [TODAY]: { count: 3 } }),
  habit('pages', { amount: pages }, { [TODAY]: { count: 15 } }),
  habit('pages-full', { amount: pages }, { [TODAY]: { count: 20 }, [yesterday]: { count: 5 } }),
  habit('avoid', { kind: 'avoid', often: limit }, { ...week, [TODAY]: { count: 1 } }),
  habit('avoid-never', { kind: 'avoid' }, week),
  habit('chore', { kind: 'chore', often: chore() }, { '2026-10-20': { count: 1 } }),
  habit(
    'chore-turns',
    { kind: 'chore', often: chore(), who: turns },
    {},
    { listId: 'home', byPerson: { me: { '2026-10-10': { count: 1 } } } },
  ),
  habit(
    'chore-mine',
    { kind: 'chore', often: chore(), who: turns },
    {},
    {
      listId: 'home',
      byPerson: { sam: { '2026-10-12': { count: 1 } }, robin: { '2026-10-14': { count: 1 } } },
    },
  ),
  habit(
    'chore-anyone',
    { kind: 'chore', often: chore(), who: anyone },
    {},
    { listId: 'home', byPerson: { sam: { '2026-10-01': { count: 1, for: 'me' } } } },
  ),
];
const people: (string[] | undefined)[] = [undefined, ['me'], ['me', 'sam', 'robin']];
const dates = [TODAY, yesterday, '2026-10-01'];

/** `HabitDetail.svelte`: the minus (one step less, the skip kept) and Skip today */
function detail(h: Habit, date: string) {
  const day = h.data.checkins[date];
  const count = day?.count ?? 0;
  const step = Math.max(1, h.routine.amount.step);
  return {
    less: { count: Math.max(0, count - step), skipped: !!day?.skipped },
    skip: { count, skipped: !day?.skipped },
    // `RoutineAmount.svelte`'s Skip this day
    skipDay: { count: 0, skipped: !day?.skipped },
  };
}

/** `RoutineAsk.svelte`'s slip note: the run a slip ends, or null */
function slipEnds(h: Habit, date: string): number | null {
  const change = tapChange(h, date);
  const after = {
    ...h.data,
    checkins: { ...h.data.checkins, [date]: { count: change.count, skipped: false } },
  };
  const run = routineStats(h.data, TODAY, WEEK_STARTS_ON).streak ?? 0;
  const breaks = routineDayState(after, date, TODAY, WEEK_STARTS_ON) === 'over';
  return breaks && run > 0 ? run : null;
}

/** `HabitTable.svelte`'s tap on a day that writes (not Avoid's, not a chore's today) */
const tableChange = (h: Habit, date: string): CheckinChange =>
  dayTap(h, date) === 'edit' ? tapChange(h, date) : cycleDay(h, date);

function cases() {
  return habits.flatMap((h) =>
    dates.map((date) => ({
      habit: h,
      date,
      tapChange: tapChange(h, date),
      cycleDay: cycleDay(h, date),
      dayTap: dayTap(h, date),
      table: tableChange(h, date),
      need: dayProgress(h.data, date).need,
      steps: addSteps(h.routine.amount.step),
      slipEnds: h.routine.kind === 'avoid' ? slipEnds(h, date) : null,
      ...detail(h, date),
      plans: people.map((p) => {
        const plan = tapPlan(h, date, 'me', p);
        return {
          people: p ?? null,
          plan,
          next: 'ask' in plan && plan.ask === 'who' ? turnAfter(h, date, plan.turn, 'me', p) : null,
        };
      }),
    })),
  );
}

describe('the Rust core’s routine taps', () => {
  it('match the web’s', () => {
    const out = JSON.stringify({ today: TODAY, weekStartsOn: WEEK_STARTS_ON, cases: cases() });
    if (update) writeFileSync(file, out);
    expect(JSON.stringify(JSON.parse(readFileSync(file, 'utf8')))).toBe(out);
  });
});
