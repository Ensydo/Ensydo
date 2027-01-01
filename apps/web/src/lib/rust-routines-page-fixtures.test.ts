import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import {
  dayProgress,
  areaGroups,
  dueIn,
  habitStats,
  isDueOn,
  lastBy,
  periodProgress,
  routineDayState,
  routineOf,
  routineStats,
  shiftDate,
  weekOf,
  type AreaList,
  type HabitAmount,
  type HabitDays,
  type HabitGoal,
  type HabitOften,
  type HabitWho,
  type RoutineKind,
} from '@ensydo/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { formats } from './format.svelte';
import {
  cardLabel,
  categoryKey,
  groupRoutines,
  listKey,
  NO_CATEGORY,
  ONLY_ME,
  SHARED_WITH_ME,
  WITH_PEOPLE,
  type ListFacts,
  type RoutinesGroupBy,
} from './routine-groups';
import { dayTap, doneOn, progressText, turnFor } from './routine-view';
import type { Habit } from './tasks';

/**
 * Vectors for the Rust core's Routines page and a routine's details
 * (`crates/ensydo-core/src/screens/routines_page.rs`, `tests/screens_routines_page.rs`). Runs
 * the web's real `groupRoutines`, `cardLabel`, `routineStats`, `habitStats`, `progressText`,
 * `dueIn`, `lastBy`, `turnFor`, `periodProgress` and `routineDayState`; what lives in Svelte
 * (`HabitUi`'s switches and filters, `HabitsPage.svelte`'s groups, `headed` and `allHidden`,
 * `HabitCard.svelte`'s `together`, `HabitDetail.svelte`'s `month` and `showSkip`) is followed by
 * `page` and `details` below.
 *
 * After changing any of them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-routines-page` in
 * `apps/web`, then `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/routines-page.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const TODAY = '2026-10-29'; // a Thursday

type Day = { count: number; skipped?: boolean; for?: string };

let order = 0;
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
    category?: string;
    createdBy?: string;
    watching?: boolean;
    archivedAt?: string;
    mode?: 'together' | 'each';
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
    description: '',
    goal,
    icon: null,
    color: null,
    listId: opts.listId ?? null,
    routine,
    mode: opts.mode ?? 'together',
    joined: [],
    takesPart: opts.takesPart ?? true,
    ...(opts.watching ? { watching: true } : {}),
    byPerson,
    reminders: [],
    order: `a${order++}`,
    category: opts.category ?? null,
    archivedAt: opts.archivedAt ?? null,
    createdBy: opts.createdBy ?? null,
    data: { goal, routine, startDate: opts.startDate ?? '2026-09-01', checkins: track },
  } as unknown as Habit;
}

const chore = (n = 1): HabitOften => ({ type: 'every', n, unit: 'week', from: 'done' });
const weekly = { per: 'week', count: 2 } as const;
const monthly: HabitOften = { type: 'times', per: 'month', count: 4 };
const turns = { mode: 'turns', members: ['sam', 'robin'] } as HabitWho;
const shared = { robin: { '2026-10-10': { count: 1 } }, sam: { '2026-10-15': { count: 1 } } };
/** Every other day since the start of September */
const often = Object.fromEntries(
  Array.from({ length: 30 }, (_, i) => [shiftDate('2026-09-01', i * 2), { count: 1 }]),
);

const list = (id: string, name: string, order: string, more: Record<string, unknown> = {}) => ({
  id,
  name,
  order,
  forRoutine: false,
  inbox: false,
  parent: null as string | null,
  kind: 'list',
  archivedAt: null,
  deletedAt: null,
  ...more,
});
/** An area with a list in it, lists of the user's, one made for a routine, one of someone else's */
const lists = [
  list('garden', 'Garden', 'a0', { kind: 'area' }),
  list('home', 'Home', 'a1'),
  list('work', 'Work', 'a2'),
  list('gym', '', 'a3', { forRoutine: true }),
  list('theirs', 'Theirs', 'a0'),
  list('beds', 'Beds', 'a5', { parent: 'garden' }),
  list('inbox', 'Inbox', 'a6', { inbox: true }),
];
const categories = [
  { id: 'health', name: 'Health', order: 'a0', icon: null, color: 'green' },
  { id: 'chores', name: 'Chores', order: 'a1', icon: 'broom', color: null },
  { id: 'empty', name: '', order: 'a2', icon: null, color: null },
];

const habits: Habit[] = [
  habit('done', {}, { ...often, [TODAY]: { count: 1 } }, { category: 'health' }),
  habit('open', {}, often),
  habit('twice', { goal: { per: 'day', count: 2 } }, { [TODAY]: { count: 1 } }),
  habit('mondays', { goal: { per: 'day', count: 1, days: [1] } }, { '2026-10-26': { count: 1 } }),
  habit('skipped', {}, { [TODAY]: { count: 0, skipped: true } }, { category: 'health' }),
  habit('later', {}, {}, { startDate: '2026-11-05' }),
  habit('fresh week', { goal: weekly }),
  habit('met', { goal: weekly }, { '2026-10-26': { count: 1 }, '2026-10-27': { count: 1 } }),
  habit('sunday', { goal: weekly }, { '2026-10-25': { count: 1 }, '2026-10-26': { count: 1 } }),
  habit('month', { often: monthly }, { '2026-10-02': { count: 1 }, '2026-10-20': { count: 2 } }),
  habit('avoid', { kind: 'avoid' }, { '2026-10-03': { count: 1 }, '2026-10-21': { count: 2 } }),
  habit(
    'avoid limit',
    { kind: 'avoid', often: { type: 'times', per: 'week', count: 2 } },
    { '2026-10-27': { count: 1 }, [TODAY]: { count: 2 } },
    { category: 'health' },
  ),
  habit(
    'chore due',
    { kind: 'chore', often: chore() },
    { '2026-10-20': { count: 1 } },
    { category: 'chores' },
  ),
  habit('chore later', { kind: 'chore', often: chore(2) }, { '2026-10-25': { count: 1 } }),
  habit('pages', { amount: { target: 20, unit: 'pages', step: 5 } }, { [TODAY]: { count: 12 } }),
  habit('minutes', { amount: { target: 30, unit: 'min', step: 5 } }, { [TODAY]: { count: 10 } }),
  habit('in home', {}, {}, { listId: 'home', createdBy: 'robin', byPerson: { robin: often } }),
  habit(
    'their home',
    { kind: 'chore', often: chore(), who: turns },
    {},
    { listId: 'home', createdBy: 'sam', byPerson: shared, category: 'chores' },
  ),
  habit(
    'turns done',
    { kind: 'chore', often: chore(), who: turns },
    {},
    {
      listId: 'work',
      createdBy: 'robin',
      byPerson: { ...shared, sam: { ...shared.sam, [TODAY]: { count: 1, for: 'robin' } } },
    },
  ),
  habit(
    'one',
    { kind: 'chore', often: chore(), who: { mode: 'one', person: 'sam' } },
    {},
    { listId: 'work', byPerson: {} },
  ),
  habit(
    'gym',
    {},
    {},
    {
      listId: 'gym',
      createdBy: 'sam',
      byPerson: { sam: { [TODAY]: { count: 1 } }, robin: { '2026-10-28': { count: 1 } } },
    },
  ),
  habit(
    'watched',
    {},
    {},
    { listId: 'theirs', watching: true, takesPart: false, byPerson: { kim: often } },
  ),
  habit('filed', {}, {}, { listId: 'theirs', createdBy: 'kim', category: 'health' }),
  habit('no maker', {}, {}, { listId: 'theirs', byPerson: {} }),
  habit('bed', {}, {}, { listId: 'beds', createdBy: 'robin', category: 'empty', byPerson: {} }),
];
const archived: Habit[] = [
  habit('old', {}, often, { archivedAt: '2026-10-01T00:00:00.000Z', category: 'gone' }),
];

/** Each user, week start and whether the lists' people are known */
const contexts: { me: string | null; week: 'mon' | 'sun'; people: string[] | null }[] = [
  { me: null, week: 'mon', people: null },
  { me: 'robin', week: 'mon', people: ['robin', 'sam'] },
  { me: 'sam', week: 'sun', people: ['sam', 'robin'] },
];

type Look = {
  by?: RoutinesGroupBy;
  hidden?: string[];
  solo?: string[];
  kindsHidden?: string[];
  todayOnly?: boolean;
  notOwned?: string[];
};
const looks: Look[] = [
  {},
  { by: 'list' },
  { notOwned: ['theirs', 'home'] },
  { by: 'list', notOwned: ['theirs'] },
  { hidden: ['cat:health', 'list:work'] },
  { by: 'list', hidden: ['mine', 'cat:'] },
  { solo: ['list:home', 'cat:chores'] },
  { solo: ['kind:chore'], hidden: ['people'] },
  { kindsHidden: ['avoid', 'build'] },
  { todayOnly: true },
  { by: 'list', todayOnly: true, kindsHidden: ['chore'] },
  { hidden: ['mine', 'list:home', 'list:work', 'people'] },
  { solo: ['list:gone'], kindsHidden: ['avoid', 'build', 'chore'] },
];

const KINDS: RoutineKind[] = ['build', 'avoid', 'chore'];
const isPlace = (k: string) => !k.startsWith('cat:') && !k.startsWith('kind:');

/** The page as `HabitUi` and `HabitsPage.svelte` lay it out */
function page(all: Habit[], look: Look, me: string | null, ws: 0 | 1) {
  const by = look.by ?? 'category';
  const hidden = new Set(look.hidden ?? []);
  const solo = new Set(look.solo ?? []);
  const marked = new Set(lists.filter((l) => l.forRoutine).map((l) => l.id));
  const facts: ListFacts = {
    owns: (id) => !(look.notOwned ?? []).includes(id),
    marked: (id) => marked.has(id),
    isMe: (id) => id === me,
  };
  const keyOf = (h: Habit) => listKey(h, facts);
  const catKeyOf = (h: Habit) => `cat:${categoryKey(h, facts)}`;
  const rank = (k: string) => (k === ONLY_ME ? 0 : k === WITH_PEOPLE ? 2 : 1);
  const keys = [...new Set(all.map(keyOf))].sort((a, b) => rank(a) - rank(b));
  const there = new Set(all.map(catKeyOf));
  const catKeys = [...categories.map((c) => `cat:${c.id}`), 'cat:', 'cat:shared'].filter((k) =>
    there.has(k),
  );
  const kinds = KINDS.filter((k) => all.some((h) => h.routine.kind === k));
  const placeSolo = keys.some((k) => solo.has(k));
  const catSolo = catKeys.some((k) => solo.has(k));
  const kindSolo = kinds.some((k) => solo.has(`kind:${k}`));
  const shown = (key: string) =>
    (isPlace(key) ? placeSolo : catSolo) ? solo.has(key) : !hidden.has(key);
  const kindShown = (kind: RoutineKind) =>
    kinds.length <= 1
      ? true
      : kindSolo
        ? solo.has(`kind:${kind}`)
        : !(look.kindsHidden ?? []).includes(kind);
  const passes = (h: Habit) =>
    kindShown(h.routine.kind) &&
    (!look.todayOnly ||
      h.routine.kind === 'avoid' ||
      // isDueOn with the week start given (HabitUi's reads the setting)
      isDueOnWs(h, ws));
  const placed = all.filter(passes).filter((h) => shown(keyOf(h)) && shown(catKeyOf(h)));
  // `sidebarAreas` (lists but those made for a routine, the user's own as `notOwned` says), as
  // `HabitsPage.svelte`'s `areaLists`: no Inbox, none archived
  const areaLists = areaGroups(
    lists.filter((l) => !l.forRoutine) as unknown as AreaList[],
    facts.owns,
  ).flatMap((g) => g.lists);
  const realLists = areaLists.filter((x) => shown(`list:${x.list.id}`)).map((x) => x.list);
  const shownCats = categories.filter((c) => shown(`cat:${c.id}`));
  const ids = groupRoutines(placed, by, {
    categories: shownCats.map((c) => c.id),
    lists: realLists.map((l) => l.id),
    ...facts,
  });
  const groupKeys =
    by === 'category'
      ? [NO_CATEGORY, ...shownCats.map((c) => c.id), SHARED_WITH_ME]
      : [ONLY_ME, ...realLists.map((l) => `list:${l.id}`), WITH_PEOPLE];
  const isCategory = (k: string) => by === 'category' && k !== NO_CATEGORY && k !== SHARED_WITH_ME;
  // (As the page shows them: one without routines only when it's a category.)
  const groups = groupKeys
    .map((key) => ({ key, routines: ids[key] ?? [] }))
    .filter((g) => g.routines.length > 0 || g.key === NO_CATEGORY || isCategory(g.key));
  const headed = groups.some(
    (g) =>
      g.key !== NO_CATEGORY && g.key !== ONLY_ME && (isCategory(g.key) || g.routines.length > 0),
  );
  const allHidden =
    keys.length > 0 && (keys.every((k) => !shown(k)) || (all.length > 0 && !placed.length));
  const sw = (key: string, on: boolean) => ({ key, shown: on, soloed: solo.has(key) });
  const places = keys.map((k) => sw(k, shown(k)));
  const cats = catKeys.map((k) => sw(k, shown(k)));
  const kindSw = kinds.map((k) => sw(`kind:${k}`, kindShown(k)));
  const categoryName = (id: string) => categories.find((c) => c.id === id)?.name || 'Untitled';
  const listName = (id: string) =>
    areaLists.find((x) => x.list.id === id)?.name || lists.find((l) => l.id === id)?.name;
  const labels = Object.fromEntries(
    placed.map((h) => {
      const l = cardLabel(by, h, { ...facts, categoryName });
      return [h.id, l && 'list' in l ? { list: l.list, name: listName(l.list) } : l];
    }),
  );
  return {
    lists: realLists
      .filter((l) => groups.some((g) => g.key === `list:${l.id}`))
      .map((l) => ({ id: l.id, name: listName(l.id) })),
    groups,
    headed,
    allHidden,
    places,
    categories: cats,
    kinds: kindSw,
    hiddenCount: [...places, ...cats, ...kindSw].filter((s) => !s.shown).length,
    labels,
  };
}

/** `isDueOn` at a given week start */
const isDueOnWs = (h: Habit, ws: 0 | 1) => isDueOn(h.data, TODAY, ws);

/** A card's and the details' facts (`HabitCard.svelte`, `HabitDetail.svelte`) */
function facts(h: Habit, me: string | null, ws: 0 | 1, people: string[] | null) {
  const r = h.routine;
  const stats = routineStats(h.data, TODAY, ws);
  const rate =
    r.kind === 'build' && r.often.type === 'times' && r.often.per !== 'month'
      ? habitStats(h.data, TODAY, ws).rate
      : null;
  const period =
    r.kind === 'build' && r.often.type === 'times' && r.often.per !== 'day'
      ? periodProgress(h.data, TODAY, ws)
      : null;
  let done = 0;
  let due = 0;
  let slips = 0;
  for (let d = `${TODAY.slice(0, 8)}01`; d <= TODAY; d = shiftDate(d, 1)) {
    const s = routineDayState(h.data, d, TODAY, ws);
    if (s === 'done') done++;
    if (s === 'done' || s === 'missed' || s === 'overdue' || (s === 'partial' && d !== TODAY))
      due++;
    slips += r.kind === 'avoid' ? (h.data.checkins[d]?.count ?? 0) : 0;
  }
  const day = dayProgress(h.data, TODAY);
  const last = r.kind === 'chore' ? lastBy(h) : null;
  const first = shiftDate(weekOf(TODAY, ws), -7 * 52);
  return {
    id: h.id,
    done: doneOn(h, TODAY),
    fraction: day.fraction,
    progress: progressText(h, TODAY),
    stats: { ...stats, rate },
    dueIn: r.kind === 'chore' ? dueIn(h.data, TODAY) : null,
    last: last
      ? {
          date: last.date,
          member: last.member,
          you: last.member === me || (!h.listId && last.member === ''),
        }
      : null,
    turn: r.kind === 'chore' && h.listId ? turnFor(h, people ?? undefined) : null,
    checkedBy:
      h.listId && h.mode === 'together'
        ? Object.keys(h.byPerson).filter(
            (id) => id !== me && (h.byPerson[id]?.[TODAY]?.count ?? 0) > 0,
          )
        : [],
    week: Array.from({ length: 7 }, (_, i) =>
      routineDayState(h.data, shiftDate(TODAY, i - 6), TODAY, ws),
    ),
    // routine-view.ts dayPie's degrees, on the part-done days
    pies: Array.from({ length: 7 }, (_, i) => {
      const d = shiftDate(TODAY, i - 6);
      return routineDayState(h.data, d, TODAY, ws) === 'partial'
        ? Math.round(Math.min(1, dayProgress(h.data, d).fraction) * 360)
        : null;
    }),
    period: period ? `${period.times}/${period.need}` : null,
    month: { done, due, slips },
    // HabitDetail.svelte: the Skip, "+ Add" and minus buttons (their row needs takesPart)
    canSkip: !!h.takesPart && r.kind === 'build' && day.amount < day.need,
    less: r.kind !== 'avoid' && dayTap(h, TODAY) === 'edit' && !h.watching,
    lessOn: day.amount > 0,
    add: !!h.takesPart && !h.watching && (dayTap(h, TODAY) === 'edit' || r.kind === 'avoid'),
    daysDone: Object.keys(h.data.checkins).filter((d) => doneOn(h, d)).length,
    year: Array.from({ length: 53 * 7 }, (_, i) =>
      routineDayState(h.data, shiftDate(first, i), TODAY, ws),
    ).join(' '),
    // HabitHistory.svelte's month (a card in Month): the month's days, the 1st to its last
    monthDays: thisMonth().map((d) => routineDayState(h.data, d, TODAY, ws)),
  };
}

/** HabitHistory.svelte `monthDays`' days of today's month */
function thisMonth() {
  const first = `${TODAY.slice(0, 7)}-01`;
  const days: string[] = [];
  for (let d = first; d.slice(0, 7) === first.slice(0, 7); d = shiftDate(d, 1)) days.push(d);
  return days;
}

/** HabitHistory.svelte `monthDays`' blanks before the 1st */
function monthPad(ws: 0 | 1) {
  const first = `${TODAY.slice(0, 7)}-01`;
  let pad = 0;
  for (let d = weekOf(first, ws); d < first; d = shiftDate(d, 1)) pad++;
  return pad;
}

afterEach(() => {
  formats.week = 'auto';
});

describe('routines-page.fixture.json', () => {
  it('holds what the Routines page and the details give', () => {
    const cases = contexts.map(({ me, week, people }) => {
      formats.week = week;
      const ws = week === 'sun' ? 0 : 1;
      return {
        me,
        weekStartsOn: ws,
        people,
        monthPad: monthPad(ws),
        pages: looks.map((look) => ({ look, ...page(habits, look, me, ws) })),
        routines: [...habits, ...archived].map((h) => facts(h, me, ws, people)),
      };
    });
    const now = { today: TODAY, lists, categories, habits, archived, cases };
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
