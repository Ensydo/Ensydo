import {
  dayProgress,
  daysBetween,
  dueIn,
  isDueOn,
  lastBy,
  MAX_DAY_AMOUNT,
  periodProgress,
  routineDayState,
  turnOf,
  type Credit,
  type Routine,
  type RoutineDayState,
} from '@ensydo/core';
import { colorText } from './colors';
import { weekStartsOn } from './format.svelte';
import type { CheckinChange } from './habits';
import { amountValue, oftenLabel as editorOften, unitLabel } from './routine-editor';
import { intlLocale, m } from './i18n';
import type { Habit } from './tasks';

/**
 * How the three kinds of routine show and log (4hmBGNL8; spec routines-spec.md on GJmdMsRM):
 * Do (a tap adds its step, "12 / 20 pages"), Avoid (a tap logs a slip, "9 days without") and
 * Chore ("Due in 3 days", "Last: Kathi, 25 days ago", whose turn). The model is core's
 * routines.ts; this is its words and what a tap writes.
 */

/** A unit's word for an amount: "pages", "glasses"; the user's own word as typed (the editor's) */
export const unitWord = (unit: string, n: number) => unitLabel(unit, n);

/** An amount in its unit: "12 pages", "30 min", "1 h 30" (the editor's wording) */
export const amountText = (n: number, unit: string) => amountValue(n, unit);

/** An amount of a whole: "12 / 20 pages"; minutes from an hour as time ("45 min / 1 h 30") */
export function ofText(n: number, need: number, unit: string): string {
  if (unit === 'min' && need >= 60) return `${amountValue(n, unit)} / ${amountValue(need, unit)}`;
  return `${n} / ${amountValue(need, unit)}`;
}

/**
 * How often, in words, as the editor says it ("Every day", "On weekdays", "Every 2 weeks", "At
 * most 3 a week"); an Avoid limit in a unit of its own says how much ("At most 30 min a day").
 */
export function oftenLabel(r: Routine): string {
  const o = r.often;
  if (r.kind === 'avoid' && o.type === 'times' && o.count > 0 && r.amount.unit !== 'times') {
    const what = amountValue(o.count * r.amount.target, r.amount.unit);
    const per = {
      day: m.routine_card_per_day,
      week: m.routine_card_per_week,
      month: m.routine_card_per_month,
    }[o.per]();
    return m.routine_card_at_most({ what, per });
  }
  return editorOften(r.kind, o);
}

/**
 * How far it is, beside its name: Do and chores: the day's amount ("12 / 20 pages"), or as
 * before for plain counts ("4/6" today, "2/3" this week, nothing for once a day). Avoid with a
 * limit: the slips against it ("1 / 2"); "Never" shows nothing (its run says it).
 */
export function progressText(h: Habit, today: string): string {
  const r = h.routine;
  const { unit } = r.amount;
  const o = r.often;
  if (r.kind === 'avoid') {
    if (o.type !== 'times' || o.count === 0) return '';
    const p = periodProgress(h.data, today, weekStartsOn())!;
    return unit === 'times' ? `${p.amount}/${p.need}` : ofText(p.amount, p.need, unit);
  }
  const day = dayProgress(h.data, today);
  if (unit !== 'times') return ofText(day.amount, day.need, unit);
  if (o.type === 'times' && o.per !== 'day') {
    const p = periodProgress(h.data, today, weekStartsOn())!;
    return `${p.times}/${p.need}`;
  }
  return day.need > 1 ? `${day.amount}/${day.need}` : '';
}

/** Whether the day's goal is reached (Do, chores); Avoid: never "done" */
export const doneOn = (h: Habit, date: string) =>
  h.routine.kind !== 'avoid' && dayProgress(h.data, date).fraction >= 1;

/**
 * What a tap on the ring writes for a day. Do and chores: one step more, and back to nothing once
 * the goal is reached (as counts started over). Avoid: one step of slips more (asked first, see
 * HabitUi.tap). Never past MAX_DAY_AMOUNT. A chore's tap is done by the user (`for: null`): `for`
 * stays on the day until set again.
 */
export function tapChange(h: Habit, date: string): CheckinChange {
  const r = h.routine;
  const amount = h.data.checkins[date]?.count ?? 0;
  const step = Math.max(1, r.amount.step);
  if (r.kind === 'avoid') return { count: Math.min(MAX_DAY_AMOUNT, amount + step), skipped: false };
  const { need } = dayProgress(h.data, date);
  const count = amount >= need ? 0 : Math.min(MAX_DAY_AMOUNT, amount + step);
  return r.kind === 'chore' ? { count, skipped: false, for: null } : { count, skipped: false };
}

/**
 * A calendar's tap on a plain routine's day (counted in times): not done → done (with the day's
 * whole count) → skipped → nothing; a chore done → nothing (it has no skipped days).
 */
export function cycleDay(h: Habit, date: string): CheckinChange {
  const { need } = dayProgress(h.data, date);
  const c = h.data.checkins[date];
  const done = (c?.count ?? 0) >= need;
  if (h.routine.kind === 'chore') return { count: done ? 0 : need, skipped: false, for: null };
  if (done) return { count: 0, skipped: true };
  if (c?.skipped) return { count: 0, skipped: false };
  return { count: need, skipped: false };
}

/**
 * What a tap on a day of a routine's history does: a plain once-a-day routine cycles
 * (`cycleDay`); counts, amounts and Avoid's slips open the day's Add sheet ('edit').
 */
export function dayTap(h: Habit, date: string): CheckinChange | 'edit' {
  const r = h.routine;
  if (r.kind === 'avoid' || r.amount.unit !== 'times') return 'edit';
  return dayProgress(h.data, date).need > 1 ? 'edit' : cycleDay(h, date);
}

/** Steps the Add sheet offers: the step, twice and four times it (+5 +10 +20), within the day's most */
export function addSteps(step: number): number[] {
  const s = Math.max(1, step);
  return [s, 2 * s, 4 * s].filter((n) => n <= MAX_DAY_AMOUNT);
}

/** "Due in 3 days", "Due today", "2 days overdue" */
export function dueText(days: number): string {
  if (days === 0) return m.routine_card_due_today();
  return days > 0
    ? m.routine_card_due_in({ count: days })
    : m.routine_card_overdue({ count: -days });
}

/**
 * A list's people as user IDs for turns (agents and watchers left out), the user first; undefined while its
 * members aren't fetched yet (then nobody is left out of the turns), and outside lists.
 */
export function listPeople(
  members: readonly { id: string; agentOf?: string | null; role?: string }[],
  me: string | null,
): string[] | undefined {
  const people = members.filter((p) => !p.agentOf);
  if (!people.length) return undefined;
  // Who only watches (6p0xZrPZ) takes no turns.
  const ids = people.filter((p) => p.role !== 'viewer').map((p) => p.id);
  return [me ?? '', ...ids].filter((id, i, all) => id && all.indexOf(id) === i);
}

/**
 * What a tap on a routine's ring does (HabitUi.tap): Avoid asks "Log a slip" first; a chore in a
 * list shared with others asks "Who did it?" when it completes the day on someone else's turn;
 * anything else writes, and a chore completed by the user in a shared list says so in a toast
 * ("Done by you · Change"). `people`: the list's (listPeople).
 */
export type TapPlan =
  { ask: 'slip' } | { ask: 'who'; turn: string } | { write: CheckinChange; toast: boolean };

export function tapPlan(
  h: Habit,
  date: string,
  me: string,
  people: readonly string[] | undefined,
): TapPlan {
  const r = h.routine;
  if (r.kind === 'avoid') return { ask: 'slip' };
  const write = tapChange(h, date);
  const shared = !!h.listId && (people?.length ?? 0) > 1;
  if (r.kind !== 'chore' || !shared) return { write, toast: false };
  const completes = write.count >= dayProgress(h.data, date).need && !doneOn(h, date);
  if (!completes) return { write, toast: false };
  const turn = turnOf(h, people);
  if (turn && turn !== me) return { ask: 'who', turn };
  return { write, toast: true };
}

/** A chore's due line, or null when it has none */
export function choreDue(h: Habit, today: string): { days: number; text: string } | null {
  const days = dueIn(h.data, today);
  return days === null ? null : { days, text: dueText(days) };
}

/** "25 days ago", "yesterday", "today" */
export function daysAgo(date: string, today: string): string {
  return new Intl.RelativeTimeFormat(intlLocale(), { numeric: 'auto' }).format(
    -daysBetween(date, today),
    'day',
  );
}

/** "Last: Kathi, 25 days ago" ("Last: you, …"), or null when nobody did it yet */
export function lastText(
  h: Habit,
  today: string,
  me: string | null,
  nameOf: (id: string) => string,
): string | null {
  const last: Credit | null = lastBy(h);
  if (!last) return null;
  const ago = daysAgo(last.date, today);
  return last.member === me || (!h.listId && last.member === '')
    ? m.routine_card_last_you({ ago })
    : m.routine_card_last({ name: nameOf(last.member), ago });
}

/** Whose turn a chore in a shared list is (Taking turns, Always one person), or null */
export const turnFor = (h: Habit, members: readonly string[] | undefined) =>
  h.listId && h.routine.kind === 'chore' ? turnOf(h, members) : null;

/** "Kathi's turn" / "Your turn"; null while their name isn't known yet (members still loading) */
export function turnText(
  turn: string,
  me: string | null,
  nameOf: (id: string) => string,
): string | null {
  if (turn === me) return m.routine_card_turn_you();
  const name = nameOf(turn);
  return name ? m.routine_card_turn({ name }) : null;
}

/**
 * Whose turn it is once `member` is credited for `date`: the "Who did it?" choices say what
 * happens to the turn.
 */
export function turnAfter(
  h: Habit,
  date: string,
  member: string,
  me: string,
  members: readonly string[] | undefined,
): string | null {
  const own = h.byPerson[me] ?? {};
  const target = Math.max(1, h.routine.amount.target);
  const day = {
    count: Math.max(target, own[date]?.count ?? 0),
    skipped: false,
    ...(member === me ? {} : { for: member }),
  };
  return turnOf({ ...h, byPerson: { ...h.byPerson, [me]: { ...own, [date]: day } } }, members);
}

/** A day of the month or year grid: how it went (core's routineDayState) */
export const dayOf = (h: Habit, date: string, today: string): RoutineDayState =>
  routineDayState(h.data, date, today, weekStartsOn());

/** Avoid's slips: a calm orange, whatever the routine's own colour */
const SLIP = colorText('orange');

/**
 * A day's colours by how it went: done (and Avoid's kept days) full, some done faint, open or
 * missed (and a chore overdue) light grey, not due outlined, before the start or ahead faint,
 * skipped faint with its mark. Avoid's slips orange: faint within the limit, full over it.
 */
export function routineFill(s: RoutineDayState): string {
  switch (s) {
    case 'done':
    case 'kept':
      return 'tint-mark bg-current';
    case 'partial':
      return 'tint-mark bg-current/35';
    case 'slip':
      return `${SLIP} tint-mark bg-current/45`;
    case 'over':
      return `${SLIP} tint-mark bg-current`;
    case 'skipped':
    case 'none':
      return 'bg-muted-foreground/10';
    case 'off':
      return 'ring-border ring-1 ring-inset';
    default:
      return 'bg-muted-foreground/20';
  }
}

/**
 * A part-done day (2 of 3) as a pie of how far it got, in the routine's colour over the empty
 * day's grey: its class over `routineFill`'s and its style. Round days only
 * (week, month, the table); the year's small squares keep the flat part fill.
 */
export function dayPie(h: Habit, date: string, s: RoutineDayState) {
  if (s !== 'partial') return { cls: '', style: undefined };
  const deg = Math.round(Math.min(1, dayProgress(h.data, date).fraction) * 360);
  return {
    cls: 'bg-muted-foreground/20',
    style: `background-image: conic-gradient(currentColor ${deg}deg, transparent 0)`,
  };
}

/**
 * How many whole weeks of the year grid fit in `width` px (HabitHistory: a 10 px square a day and
 * a 3 px gap, and its 1 px padding each side for today's ring)
 */
export const yearWeeksFor = (width: number) => Math.max(1, Math.floor((width - 2 + 3) / 13));

/** Whether a day's number goes on its fill's ink (full fills) */
export const onFill = (s: RoutineDayState) => s === 'done' || s === 'kept' || s === 'over';

/** For screen readers: how a day went */
export function routineStateLabel(h: Habit, date: string, s: RoutineDayState): string {
  switch (s) {
    case 'done':
      return m.habit_state_done();
    case 'partial': {
      const p = dayProgress(h.data, date);
      return m.habit_state_partial({ count: p.amount, target: p.need });
    }
    case 'skipped':
      return m.habit_state_skipped();
    case 'missed':
      return m.habit_state_missed();
    case 'open':
      return m.habit_state_open();
    case 'kept':
      return m.routine_card_kept();
    case 'slip':
      return m.routine_card_slip();
    case 'over':
      return m.routine_card_over();
    case 'overdue':
      return m.routine_card_overdue_state();
    default:
      return m.habit_state_off();
  }
}

/**
 * Whether a chore in a shared list is the user's to do today: Always one person: theirs alone;
 * Taking turns: whoever's turn it is, and once done, whoever it's credited to or who logged it.
 */
function mine(h: Habit, today: string, me: string, members: readonly string[] | undefined) {
  const who = h.routine.who;
  if (!h.listId || h.routine.kind !== 'chore' || !who || who.mode === 'anyone') return true;
  if (who.mode === 'one') return who.person === me;
  if (doneOn(h, today))
    return Object.entries(h.byPerson).some(
      ([by, days]) => days[today] && (by === me || days[today].for === me),
    );
  const turn = turnOf(h, members);
  return !turn || turn === me;
}

/**
 * The routines for Today's strip: those due today (isDueOn: Do on its days or until its period's
 * goal is met, chores from their due date until done; never Avoid), not skipped, a shared chore
 * only for whoever's it is; the ones still to do first, done ones at the end.
 */
export function todayRoutines(
  habits: Habit[],
  today: string,
  me: string | null = null,
  membersOf: (listId: string) => readonly string[] | undefined = () => undefined,
): { habit: Habit; done: boolean }[] {
  const shown = habits.flatMap((habit) => {
    if (!isDueOn(habit.data, today, weekStartsOn())) return [];
    const done = doneOn(habit, today);
    if (!done && habit.data.checkins[today]?.skipped) return [];
    if (me && habit.listId && !mine(habit, today, me, membersOf(habit.listId))) return [];
    return [{ habit, done }];
  });
  return [...shown.filter((x) => !x.done), ...shown.filter((x) => x.done)];
}
