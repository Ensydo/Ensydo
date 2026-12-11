import {
  MAX_DAY_AMOUNT,
  routineOf,
  type HabitAmount,
  type HabitDays,
  type HabitGoal,
  type HabitOften,
  type HabitWho,
  type RoutineKind,
} from '@ensydo/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formats } from './format.svelte';
import {
  addSteps,
  amountText,
  choreDue,
  cycleDay,
  dayOf,
  dayTap,
  dayPie,
  daysAgo,
  doneOn,
  dueText,
  lastText,
  listPeople,
  ofText,
  oftenLabel,
  onFill,
  progressText,
  routineFill,
  routineStateLabel,
  tapChange,
  tapPlan,
  todayRoutines,
  turnAfter,
  turnFor,
  turnText,
  unitWord,
  yearWeeksFor,
} from './routine-view';
import type { Habit } from './tasks';

const TODAY = '2026-10-29'; // a Thursday

type Day = { count: number; skipped?: boolean; for?: string };

/** A habit as the view resolves it: its routine read from its fields, one track (`''`) or people's */
function habit(
  fields: {
    goal?: HabitGoal;
    kind?: RoutineKind;
    often?: HabitOften;
    amount?: HabitAmount;
    who?: HabitWho;
  },
  checkins: Record<string, Day> = {},
  opts: { name?: string; listId?: string; byPerson?: Record<string, Record<string, Day>> } = {},
): Habit {
  const goal = fields.goal ?? { per: 'day', count: 1 };
  const routine = routineOf({ ...fields, goal });
  const byPerson = (opts.byPerson ?? { '': checkins }) as Record<string, HabitDays>;
  const track: HabitDays = opts.byPerson
    ? Object.values(byPerson).reduce<HabitDays>((all, days) => {
        for (const [d, c] of Object.entries(days))
          all[d] = { count: (all[d]?.count ?? 0) + c.count, skipped: false };
        return all;
      }, {})
    : (checkins as HabitDays);
  const name = opts.name ?? 'Run';
  return {
    id: name,
    name,
    goal,
    icon: null,
    color: null,
    listId: opts.listId ?? null,
    routine,
    mode: 'together',
    byPerson,
    data: { goal, routine, startDate: '2026-10-01', checkins: track },
  } as unknown as Habit;
}

const pages = { target: 20, unit: 'pages', step: 5 };
const chore = (n = 1, unit: 'day' | 'week' = 'week'): HabitOften => ({
  type: 'every',
  n,
  unit,
  from: 'done',
});

beforeEach(() => {
  formats.week = 'mon';
});
afterEach(() => {
  formats.week = 'auto';
});

describe('amounts in words', () => {
  it('names units, counting them, and keeps the user’s own word', () => {
    expect(unitWord('pages', 1)).toBe('page');
    expect(unitWord('pages', 20)).toBe('pages');
    expect(unitWord('glasses', 2)).toBe('glasses');
    expect(unitWord('times', 1)).toBe('time');
    expect(unitWord('km', 5)).toBe('km');
    expect(unitWord('push-ups', 5)).toBe('push-ups');
  });

  it('shows minutes from an hour on as time', () => {
    expect(amountText(45, 'min')).toBe('45 min');
    expect(amountText(90, 'min')).toBe('1 h 30');
    expect(amountText(120, 'min')).toBe('2 h');
    expect(ofText(12, 20, 'pages')).toBe('12 / 20 pages');
    expect(ofText(45, 90, 'min')).toBe('45 min / 1 h 30');
    expect(ofText(10, 30, 'min')).toBe('10 / 30 min');
  });
});

describe('oftenLabel', () => {
  it('says how often a Do routine is, old goals as before', () => {
    expect(oftenLabel(habit({ goal: { per: 'day', count: 1 } }).routine)).toBe('Every day');
    expect(oftenLabel(habit({ goal: { per: 'week', count: 3 } }).routine)).toBe('3 times a week');
    expect(oftenLabel(habit({ often: { type: 'times', per: 'month', count: 2 } }).routine)).toBe(
      '2 times a month',
    );
    expect(
      oftenLabel(habit({ often: { type: 'every', n: 3, unit: 'day', from: 'done' } }).routine),
    ).toBe('Every few days');
    // As the editor says it
    expect(
      oftenLabel(habit({ often: { type: 'every', n: 10, unit: 'day', from: 'done' } }).routine),
    ).toContain('Every 10 days');
  });

  it('says a chore’s interval and an Avoid routine’s limit', () => {
    expect(oftenLabel(habit({ kind: 'chore', often: chore(2) }).routine)).toBe('Every 2 weeks');
    const avoid = (often: HabitOften, amount?: HabitAmount) =>
      oftenLabel(habit({ kind: 'avoid', often, amount }).routine);
    expect(avoid({ type: 'times', per: 'day', count: 0 })).toBe('Never');
    expect(avoid({ type: 'times', per: 'day', count: 1 })).toBe('At most once a day');
    expect(avoid({ type: 'times', per: 'week', count: 3 })).toBe('At most 3 a week');
    expect(
      avoid({ type: 'times', per: 'day', count: 1 }, { target: 30, unit: 'min', step: 5 }),
    ).toBe('At most 30 min a day');
  });
});

describe('progressText', () => {
  it('shows counts as before: today’s of a day, the week’s of a week, nothing once a day', () => {
    expect(
      progressText(habit({ goal: { per: 'day', count: 4 } }, { [TODAY]: { count: 1 } }), TODAY),
    ).toBe('1/4');
    expect(
      progressText(
        habit({ goal: { per: 'week', count: 2 } }, { '2026-10-27': { count: 1 } }),
        TODAY,
      ),
    ).toBe('1/2');
    expect(progressText(habit({}), TODAY)).toBe('');
  });

  it('shows an amount in its unit', () => {
    expect(progressText(habit({ amount: pages }, { [TODAY]: { count: 12 } }), TODAY)).toBe(
      '12 / 20 pages',
    );
  });

  it('shows Avoid’s slips against its limit, and nothing for Never', () => {
    const limit = { type: 'times', per: 'day', count: 2 } as const;
    expect(
      progressText(habit({ kind: 'avoid', often: limit }, { [TODAY]: { count: 1 } }), TODAY),
    ).toBe('1/2');
    const never = { type: 'times', per: 'day', count: 0 } as const;
    expect(
      progressText(habit({ kind: 'avoid', often: never }, { [TODAY]: { count: 1 } }), TODAY),
    ).toBe('');
  });
});

describe('tapChange', () => {
  it('toggles a once-a-day habit and counts a count habit up, starting over after the goal', () => {
    const h = habit({});
    expect(tapChange(h, TODAY)).toEqual({ count: 1, skipped: false });
    expect(tapChange(habit({}, { [TODAY]: { count: 1 } }), TODAY)).toEqual({
      count: 0,
      skipped: false,
    });
    const two = { goal: { per: 'day', count: 2 } } as const;
    expect(tapChange(habit(two, { [TODAY]: { count: 1 } }), TODAY).count).toBe(2);
    expect(tapChange(habit(two, { [TODAY]: { count: 2 } }), TODAY).count).toBe(0);
  });

  it('un-skips a skipped day by counting it', () => {
    const h = habit({}, { [TODAY]: { count: 0, skipped: true } });
    expect(tapChange(h, TODAY)).toEqual({ count: 1, skipped: false });
  });

  it('adds an amount’s step and starts over once it’s all there', () => {
    expect(tapChange(habit({ amount: pages }), TODAY).count).toBe(5);
    expect(tapChange(habit({ amount: pages }, { [TODAY]: { count: 15 } }), TODAY).count).toBe(20);
    expect(tapChange(habit({ amount: pages }, { [TODAY]: { count: 20 } }), TODAY).count).toBe(0);
  });

  it('never goes past what a day holds', () => {
    const water = { target: 2000, unit: 'ml', step: 250 };
    expect(tapChange(habit({ amount: water }, { [TODAY]: { count: 1750 } }), TODAY).count).toBe(
      2000,
    );
    const big = { target: MAX_DAY_AMOUNT, unit: 'ml', step: 250 };
    expect(
      tapChange(habit({ amount: big }, { [TODAY]: { count: MAX_DAY_AMOUNT - 100 } }), TODAY).count,
    ).toBe(MAX_DAY_AMOUNT);
    const slips = { kind: 'avoid', amount: { target: 1, unit: 'times', step: 1 } } as const;
    expect(tapChange(habit(slips, { [TODAY]: { count: MAX_DAY_AMOUNT } }), TODAY).count).toBe(
      MAX_DAY_AMOUNT,
    );
  });

  it('adds a slip for Avoid (never takes one back) and a chore is done by the user', () => {
    const avoid = habit({ kind: 'avoid' }, { [TODAY]: { count: 1 } });
    expect(tapChange(avoid, TODAY)).toEqual({ count: 2, skipped: false });
    expect(tapChange(habit({ kind: 'chore', often: chore() }), TODAY)).toEqual({
      count: 1,
      skipped: false,
      for: null,
    });
  });
});

describe('cycleDay and dayTap', () => {
  it('cycles a plain day not done → done → skipped → nothing', () => {
    expect(cycleDay(habit({}), TODAY)).toEqual({ count: 1, skipped: false });
    expect(cycleDay(habit({}, { [TODAY]: { count: 1 } }), TODAY)).toEqual({
      count: 0,
      skipped: true,
    });
    expect(cycleDay(habit({}, { [TODAY]: { count: 0, skipped: true } }), TODAY)).toEqual({
      count: 0,
      skipped: false,
    });
    expect(dayTap(habit({}), TODAY)).toEqual({ count: 1, skipped: false });
  });

  it('marks a count habit’s day done whole; its history edits it', () => {
    const thrice = { goal: { per: 'day', count: 3 } } as const;
    expect(cycleDay(habit(thrice, { [TODAY]: { count: 1 } }), TODAY)).toEqual({
      count: 3,
      skipped: false,
    });
    expect(dayTap(habit(thrice), TODAY)).toBe('edit');
  });

  it('opens amounts and Avoid’s slips; a chore’s day is done or not', () => {
    expect(dayTap(habit({ amount: pages }), TODAY)).toBe('edit');
    expect(dayTap(habit({ kind: 'avoid' }), TODAY)).toBe('edit');
    const c = habit({ kind: 'chore', often: chore() }, { [TODAY]: { count: 1 } });
    expect(dayTap(c, TODAY)).toEqual({ count: 0, skipped: false, for: null });
  });

  it('offers steps of 1, 2 and 4 times the step, within a day', () => {
    expect(addSteps(5)).toEqual([5, 10, 20]);
    expect(addSteps(0)).toEqual([1, 2, 4]);
    expect(addSteps(30000)).toEqual([30000, 60000]);
  });
});

describe('chores', () => {
  it('says when it’s due, from the last time it was done', () => {
    expect(dueText(0)).toBe('Due today');
    expect(dueText(3)).toBe('Due in 3 days');
    expect(dueText(-2)).toBe('2 days overdue');
    expect(dueText(-1)).toBe('1 day overdue');
    const done4DaysAgo = habit({ kind: 'chore', often: chore() }, { '2026-10-25': { count: 1 } });
    expect(choreDue(done4DaysAgo, TODAY)).toEqual({ days: 3, text: 'Due in 3 days' });
    const done9DaysAgo = habit({ kind: 'chore', often: chore() }, { '2026-10-20': { count: 1 } });
    expect(choreDue(done9DaysAgo, TODAY)?.text).toBe('2 days overdue');
    expect(choreDue(habit({}), TODAY)).toBeNull();
  });

  it('says who did it last, credited to whom it was for', () => {
    const names = (id: string) => ({ kathi: 'Kathi', chris: 'Christoph' })[id] ?? id;
    const h = habit(
      { kind: 'chore', often: chore(1, 'day') },
      {},
      {
        listId: 'l',
        byPerson: {
          chris: { '2026-10-04': { count: 1, for: 'kathi' } },
          kathi: { '2026-10-01': { count: 1 } },
        },
      },
    );
    expect(lastText(h, TODAY, 'chris', names)).toBe('Last: Kathi, 25 days ago');
    const mine = habit(
      { kind: 'chore', often: chore() },
      {},
      { listId: 'l', byPerson: { chris: { [TODAY]: { count: 1 } } } },
    );
    expect(lastText(mine, TODAY, 'chris', names)).toBe('Last: you, today');
    expect(lastText(habit({ kind: 'chore', often: chore() }), TODAY, 'chris', names)).toBeNull();
    expect(daysAgo('2026-10-28', TODAY)).toBe('yesterday');
  });

  it('says whose turn it is, and what a check-in does to it', () => {
    const names = (id: string) => ({ kathi: 'Kathi', chris: 'Christoph' })[id] ?? id;
    const who: HabitWho = { mode: 'turns', members: ['kathi', 'chris'] };
    // Christoph did it last: Kathi's turn.
    const h = habit(
      { kind: 'chore', often: chore(), who },
      {},
      {
        listId: 'l',
        byPerson: { chris: { '2026-10-25': { count: 1 } }, kathi: { '2026-10-18': { count: 1 } } },
      },
    );
    const people = ['chris', 'kathi'];
    expect(turnFor(h, people)).toBe('kathi');
    expect(turnText('kathi', 'chris', names)).toBe("Kathi's turn");
    expect(turnText('chris', 'chris', names)).toBe('Your turn');
    // Members not loaded yet: no name to say
    expect(turnText('kathi', 'chris', () => '')).toBeNull();
    // Ticked off for her: the next turn is Christoph's. He did it for her: it stays hers.
    expect(turnAfter(h, TODAY, 'kathi', 'chris', people)).toBe('chris');
    expect(turnAfter(h, TODAY, 'chris', 'chris', people)).toBe('kathi');
    expect(turnFor(habit({ kind: 'chore', often: chore(), who }), people)).toBeNull();
  });
});

describe('day states', () => {
  it('fills done and kept days, slips orange, and names every state', () => {
    expect(routineFill('done')).toContain('bg-current');
    expect(routineFill('kept')).toBe(routineFill('done'));
    expect(routineFill('slip')).toContain('tint-h-');
    expect(routineFill('over')).toContain('tint-h-');
    expect(routineFill('slip')).not.toBe(routineFill('over'));
    expect(routineFill('partial')).toContain('bg-current/35');
    expect(routineFill('skipped')).toBe(routineFill('none'));
    expect(routineFill('off')).toContain('ring-1');
    expect(routineFill('missed')).toBe(routineFill('open'));
    expect(routineFill('overdue')).toBe(routineFill('missed'));
    expect(onFill('kept') && onFill('over') && !onFill('slip')).toBe(true);
    const h = habit({ goal: { per: 'day', count: 4 } }, { [TODAY]: { count: 1 } });
    expect(routineStateLabel(h, TODAY, 'partial')).toBe('1 of 4');
    expect(routineStateLabel(h, TODAY, 'done')).toBe('done');
    expect(routineStateLabel(h, TODAY, 'skipped')).toBe('skipped');
    expect(routineStateLabel(h, TODAY, 'missed')).toBe('not done');
    expect(routineStateLabel(h, TODAY, 'open')).toBe('not done yet');
    expect(routineStateLabel(h, TODAY, 'off')).toBe('not due');
    expect(routineStateLabel(h, TODAY, 'kept')).toBe('kept');
    expect(routineStateLabel(h, TODAY, 'slip')).toBe('slip');
    expect(routineStateLabel(h, TODAY, 'over')).toBe('over the limit');
    expect(routineStateLabel(h, TODAY, 'overdue')).toBe('overdue');
  });

  it('reads Avoid’s days: kept without a slip, over its limit with one', () => {
    const never = { type: 'times', per: 'day', count: 0 } as const;
    const h = habit({ kind: 'avoid', often: never }, { '2026-10-27': { count: 1 } });
    expect(dayOf(h, '2026-10-26', TODAY)).toBe('kept');
    const once = habit({ kind: 'avoid' }, { '2026-10-27': { count: 1 } });
    expect(dayOf(once, '2026-10-27', TODAY)).toBe('slip');
    expect(dayOf(h, '2026-10-27', TODAY)).toBe('over');
    expect(doneOn(h, '2026-10-26')).toBe(false);
  });
});

describe('todayRoutines', () => {
  it('shows the routines due today, the ones to do first and done ones last', () => {
    const done = habit({}, { [TODAY]: { count: 1 } }, { name: 'done' });
    const open = habit({}, {}, { name: 'open' });
    const partial = habit(
      { goal: { per: 'day', count: 2 } },
      { [TODAY]: { count: 1 } },
      { name: 'p' },
    );
    expect(todayRoutines([done, open, partial], TODAY)).toEqual([
      { habit: open, done: false },
      { habit: partial, done: false },
      { habit: done, done: true },
    ]);
  });

  it('leaves out routines not due today and skipped ones', () => {
    const mondays = habit({ goal: { per: 'day', count: 1, days: [1] } }, {}, { name: 'mondays' });
    const skipped = habit({}, { [TODAY]: { count: 0, skipped: true } }, { name: 'skipped' });
    const later = habit({}, {}, { name: 'later' });
    later.data.startDate = '2026-11-05';
    expect(todayRoutines([mondays, skipped, later], TODAY)).toEqual([]);
  });

  it('shows a weekly goal until the week’s goal is met, and on a day it was done', () => {
    const goal = { per: 'week', count: 2 } as const;
    const fresh = habit({ goal }, {}, { name: 'fresh' });
    const met = habit(
      { goal },
      { '2026-10-26': { count: 1 }, '2026-10-27': { count: 1 } },
      { name: 'met' },
    );
    const metToday = habit(
      { goal },
      { '2026-10-26': { count: 1 }, [TODAY]: { count: 1 } },
      { name: 'today' },
    );
    const lastWeek = habit(
      { goal },
      { '2026-10-20': { count: 1 }, '2026-10-21': { count: 1 } },
      { name: 'lastWeek' },
    );
    expect(todayRoutines([fresh, met, metToday, lastWeek], TODAY)).toEqual([
      { habit: fresh, done: false },
      { habit: lastWeek, done: false },
      { habit: metToday, done: true },
    ]);
  });

  it('never shows Avoid; a chore from its due date until done, and on the day it’s done', () => {
    const avoid = habit({ kind: 'avoid' }, {}, { name: 'avoid' });
    const due = habit(
      { kind: 'chore', often: chore() },
      { '2026-10-20': { count: 1 } },
      { name: 'due' },
    );
    const notYet = habit(
      { kind: 'chore', often: chore() },
      { '2026-10-25': { count: 1 } },
      { name: 'notYet' },
    );
    const doneToday = habit(
      { kind: 'chore', often: chore() },
      { '2026-10-20': { count: 1 }, [TODAY]: { count: 1 } },
      { name: 'doneToday' },
    );
    expect(todayRoutines([avoid, due, notYet, doneToday], TODAY)).toEqual([
      { habit: due, done: false },
      { habit: doneToday, done: true },
    ]);
  });

  it('shows a shared chore to whoever’s it is', () => {
    const people = () => ['chris', 'kathi'];
    const one = habit(
      { kind: 'chore', often: chore(), who: { mode: 'one', person: 'kathi' } },
      {},
      { name: 'one', listId: 'l', byPerson: {} },
    );
    // Christoph did it longest ago: his turn.
    const turns = habit(
      {
        kind: 'chore',
        often: chore(),
        who: { mode: 'turns', members: ['kathi', 'chris'] } as HabitWho,
      },
      {},
      {
        name: 'turns',
        listId: 'l',
        byPerson: { chris: { '2026-10-10': { count: 1 } }, kathi: { '2026-10-15': { count: 1 } } },
      },
    );
    expect(todayRoutines([one, turns], TODAY, 'chris', people).map((x) => x.habit.id)).toEqual([
      'turns',
    ]);
    expect(todayRoutines([one, turns], TODAY, 'kathi', people).map((x) => x.habit.id)).toEqual([
      'one',
    ]);
  });
});

describe('tapPlan', () => {
  const who = { mode: 'turns', members: ['kathi', 'chris'] } as HabitWho;
  const people = ['chris', 'kathi'];
  const shared = (byPerson: Record<string, Record<string, Day>>, w: HabitWho = who) =>
    habit({ kind: 'chore', often: chore(), who: w }, {}, { listId: 'l', byPerson });

  it('asks before a slip, and writes a Do routine’s tap', () => {
    expect(tapPlan(habit({ kind: 'avoid' }), TODAY, 'chris', undefined)).toEqual({ ask: 'slip' });
    expect(tapPlan(habit({}), TODAY, 'chris', undefined)).toEqual({
      write: { count: 1, skipped: false },
      toast: false,
    });
  });

  it('asks who did a chore on someone else’s turn, says "Done by you" on the user’s own', () => {
    // Christoph did it last: Kathi's turn.
    const hers = shared({ chris: { '2026-10-25': { count: 1 } } });
    expect(tapPlan(hers, TODAY, 'chris', people)).toEqual({ ask: 'who', turn: 'kathi' });
    expect(tapPlan(hers, TODAY, 'kathi', people)).toEqual({
      write: { count: 1, skipped: false, for: null },
      toast: true,
    });
    // Always one person: someone else's, so asked too; Anyone: never asked.
    const one = shared({}, { mode: 'one', person: 'kathi' });
    expect(tapPlan(one, TODAY, 'chris', people)).toEqual({ ask: 'who', turn: 'kathi' });
    const anyone = shared({}, { mode: 'anyone' });
    expect(tapPlan(anyone, TODAY, 'chris', people)).toMatchObject({ toast: true });
  });

  it('writes without asking outside shared lists, once done, and while members load', () => {
    const own = habit({ kind: 'chore', often: chore(), who }, {});
    expect(tapPlan(own, TODAY, 'chris', undefined)).toMatchObject({ toast: false });
    // Done today by Kathi: the tap takes the user's own share back, nothing asked.
    const done = shared({ kathi: { [TODAY]: { count: 1 } } });
    expect(tapPlan(done, TODAY, 'chris', people)).toEqual({
      write: { count: 0, skipped: false, for: null },
      toast: false,
    });
    // Members not fetched yet: only the user is known, so nobody else's turn to ask about.
    const hers = shared({ chris: { '2026-10-25': { count: 1 } } });
    expect(tapPlan(hers, TODAY, 'chris', ['chris'])).toMatchObject({ toast: false });
  });

  it('lists a list’s people without agents, the user first, none while loading', () => {
    expect(listPeople([], 'chris')).toBeUndefined();
    expect(
      listPeople(
        [{ id: 'kathi' }, { id: 'bot', agentOf: 'kathi' }, { id: 'chris', agentOf: null }],
        'chris',
      ),
    ).toEqual(['chris', 'kathi']);
    // Who only watches takes no turns (6p0xZrPZ); with only them, the user alone.
    expect(listPeople([{ id: 'kathi' }, { id: 'jonas', role: 'viewer' }], 'chris')).toEqual([
      'chris',
      'kathi',
    ]);
    expect(listPeople([{ id: 'jonas', role: 'viewer' }], 'chris')).toEqual(['chris']);
  });
});

describe('part done as a pie (the user, 2026-11-27)', () => {
  it('fills a partial day by its share done, and leaves the other days to their fill', () => {
    const h = habit({ goal: { per: 'day', count: 3 } }, { [TODAY]: { count: 2 } });
    expect(dayPie(h, TODAY, 'partial').style).toContain('conic-gradient(currentColor 240deg');
    expect(dayPie(h, TODAY, 'done')).toEqual({ cls: '', style: undefined });
    const over = habit({ goal: { per: 'day', count: 2 } }, { [TODAY]: { count: 5 } });
    expect(dayPie(over, TODAY, 'partial').style).toContain('360deg');
  });
});

describe('yearWeeksFor', () => {
  it('fits whole weeks of 10 px squares and 3 px gaps, at least one', () => {
    // 53 weeks: 53 × 10 + 52 × 3 = 686, plus the 1 px padding each side
    expect(yearWeeksFor(688)).toBe(53);
    expect(yearWeeksFor(687)).toBe(52);
    expect(yearWeeksFor(0)).toBe(1);
  });
});
