import { compareDue, localDate } from './dates';
import { cmpText, orderBetween, ordersBetween } from './order';
import {
  countHits,
  find,
  folded,
  has,
  hasAll,
  hits,
  queryWords,
  startsWord,
  typoWorthy,
  withTypos,
  type Folded,
  type Word,
} from './match';
import { Picks } from './picks';
import type { Due } from './schema';
import type { List, Section, Task, View } from './view';
import { currentTime } from './host';

/**
 * What the clients show of the projected data: Today, Upcoming, search, tags, a list's order.
 * Pure functions of the view, shared by the web app and the CLI so both show the same tasks.
 */

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Comments by others that this user hasn't read yet. */
export const unreadComments = (task: Task, me: string | undefined) =>
  task.comments.filter((c) => c.author !== me && (!task.readAt || c.createdAt > task.readAt));

/** The section a task shows in: its own, or none when it has none or its section is gone. */
export const sectionKey = (t: Pick<Task, 'section'>, known: ReadonlySet<string>): string | null =>
  t.section && known.has(t.section) ? t.section : null;

/**
 * A subtask in another section than its parent (3sjHeZGe, option D): it shows there as a row of
 * its own, its parent named on it ("↰ <parent>"), instead of under its parent. Only while both
 * are open: a completed one shows under its parent, and so do the open subtasks of a completed
 * task (in Completed, with it).
 */
export function isApart(
  t: Pick<Task, 'section' | 'completedAt'>,
  parent: Pick<Task, 'section' | 'completedAt'> | null | undefined,
  known: ReadonlySet<string>,
): boolean {
  if (!parent || t.completedAt || parent.completedAt) return false;
  return sectionKey(t, known) !== sectionKey(parent, known);
}

/**
 * The subtasks drawn under `parent` in a list grouped by section: those in its section (and the
 * completed ones). The others show in their own sections (`isApart`).
 */
export function subtasksWith<T extends Pick<Task, 'section' | 'completedAt'>>(
  parent: Pick<Task, 'section' | 'completedAt'>,
  kids: readonly T[],
  known: ReadonlySet<string>,
): readonly T[] {
  return kids.some((k) => isApart(k, parent, known))
    ? kids.filter((k) => !isApart(k, parent, known))
    : kids;
}

/**
 * Where a task's open subtasks in other sections are, for the line under it ("1 in Doing · 1 in
 * Review"): by section, in the list's order, those with one or more; empty when all are with it.
 */
export function subtasksAway(
  parent: Pick<Task, 'section' | 'completedAt'>,
  kids: readonly Pick<Task, 'section' | 'completedAt'>[],
  sections: readonly Section[],
): { section: Section | null; count: number }[] {
  const known = new Set(sections.map((s) => s.id));
  const counts = new Map<string | null, number>();
  for (const k of kids)
    if (isApart(k, parent, known)) {
      const key = sectionKey(k, known);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  if (!counts.size) return [];
  return [null, ...sections].flatMap((s) => {
    const count = counts.get(s?.id ?? null);
    return count ? [{ section: s, count }] : [];
  });
}

/**
 * A list's open tasks grouped by section: those without one (or whose section is gone) first.
 * Top-level tasks, and subtasks in another section than their parent (`isApart`); the others
 * show under their parent.
 */
export function sectionGroups(list: List): { section: Section | null; tasks: Task[] }[] {
  const known = new Set(list.sections.map((s) => s.id));
  const key = (t: Task) => sectionKey(t, known);
  const open = new Map(list.open.map((t) => [t.id, t]));
  const top = list.open.filter((t) => !t.parent || isApart(t, open.get(t.parent), known));
  return [
    { section: null, tasks: top.filter((t) => key(t) === null) },
    ...list.sections.map((section) => ({
      section,
      tasks: top.filter((t) => key(t) === section.id),
    })),
  ];
}

/**
 * Where a new task goes: after the last top-level task of the list's section `section` (null:
 * those without one), done ones too, so tasks added one after another keep the order they were
 * typed in (ZxXsCbuv).
 */
export function orderAtEnd(list: List, section: string | null = null): string {
  const known = new Set(list.sections.map((s) => s.id));
  const key = (t: Task) => (t.section && known.has(t.section) ? t.section : null);
  const want = section && known.has(section) ? section : null;
  let last: string | null = null;
  for (const t of [...list.open, ...list.done])
    if (!t.parent && key(t) === want && (last === null || t.order > last)) last = t.order;
  return orderBetween(last, null);
}

/** Whole days until something deleted at `deletedAt` is purged. */
export function daysLeft(deletedAt: string, trashDays: number, now = currentTime()): number {
  const ms = Date.parse(deletedAt) + trashDays * 24 * 3600 * 1000 - now;
  return Math.max(0, Math.ceil(ms / (24 * 3600 * 1000)));
}

/** Share of a list's top-level tasks (not notes) that are done, 0..1; an empty list is 0. */
export function listProgress(list: Pick<List, 'open' | 'done'>): number {
  const isTask = (t: Task) => t.kind === 'task' && !t.parent;
  const done = list.done.filter(isTask).length;
  const total = done + list.open.filter(isTask).length;
  return total ? done / total : 0;
}

/**
 * The date that matters for sorting and grouping by date: a deadline, or the start date (a
 * started task counts as today), whichever comes first.
 */
export function whenOf(t: Task, today = localDate()): Due | null {
  const start = t.start && t.start.date < today ? { date: today, time: null } : t.start;
  if (!start) return t.deadline;
  if (!t.deadline) return start;
  return compareDue(t.deadline, start) < 0 ? t.deadline : start;
}

/** A deadline that's passed: the only date shown red (a start date that's passed reads amber). */
export const missedDeadline = (t: Task, today = localDate()) =>
  !!t.deadline && !t.completedAt && t.deadline.date < today;

/**
 * Overdue in Today: open and started on an earlier day, or past its deadline. A missed deadline
 * reads red, a start date that's passed amber (still a plan, not a promise broken).
 */
export const overdueTask = (t: Task, today = localDate()) =>
  !t.completedAt && ((!!t.start && t.start.date < today) || missedDeadline(t, today));

/** The date a task has been overdue since: its start or its deadline, whichever came first. */
export const overdueSince = (t: Task): Due | null =>
  t.start && t.deadline
    ? compareDue(t.start, t.deadline) <= 0
      ? t.start
      : t.deadline
    : (t.start ?? t.deadline);

const byDue = (today: string) => (a: Task, b: Task) =>
  compareDue(whenOf(a, today), whenOf(b, today)) ||
  compareDue(a.start, b.start) ||
  b.priority - a.priority ||
  cmpText(a.order, b.order);

/** Tags as they're compared: "#Work" and "work" are the same tag. */
export function tagKey(tag: string): string {
  let key = tagKeys.get(tag);
  if (key === undefined) {
    key = tag.normalize('NFC').toLowerCase();
    if (tagKeys.size >= 10_000) tagKeys.clear();
    tagKeys.set(tag, key);
  }
  return key;
}
/** Keys by spelling: the same few tags come up again and again */
const tagKeys = new Map<string, string>();

/**
 * Every tag on a task that isn't in the trash, with the number of open tasks carrying it, by
 * name. The spelling shown is the first one found.
 */
export function allTags(view: View): { tag: string; open: number }[] {
  const tags = new Map<string, { tag: string; open: number }>();
  for (const l of view.lists)
    for (const part of [l.open, l.done])
      for (const [key, e] of tallyOf(part)) {
        const had = tags.get(key);
        if (had) had.open += e.open;
        else tags.set(key, { tag: e.tag, open: e.open });
      }
  const out = [...tags.values()].sort((a, b) => a.tag.localeCompare(b.tag));
  // The same as last time: the same array, so what's worked out from it needn't be again.
  const last = lastTags;
  if (
    out.length === last.length &&
    out.every((e, i) => e.tag === last[i]!.tag && e.open === last[i]!.open)
  )
    return last;
  return (lastTags = out);
}

/** The last tags `allTags` returned (not to be changed) */
let lastTags: { tag: string; open: number }[] = [];

/**
 * The tags on some tasks by key, each with its first spelling and the open tasks carrying it:
 * worked out once per array. The view keeps a list's arrays until its tasks change (and an edit
 * changes only the open or only the completed ones), so after a change only those are counted.
 */
function tallyOf(tasks: readonly Task[]): Map<string, { tag: string; open: number }> {
  let out = tallies.get(tasks);
  if (out) return out;
  out = new Map();
  for (const t of tasks)
    for (const tag of t.tags) {
      const key = tagKey(tag);
      let e = out.get(key);
      if (!e) out.set(key, (e = { tag, open: 0 }));
      if (!t.completedAt) e.open++;
    }
  tallies.set(tasks, out);
  return out;
}
const tallies = new WeakMap<readonly Task[], Map<string, { tag: string; open: number }>>();

/**
 * Open tasks with a tag or a tag inside it ("work" includes "work/meeting"), by due date (tasks
 * without one last), then priority.
 */
export function taggedTasks(view: View, tag: string, today = localDate()): Task[] {
  return tagged.pick(view, `${today}\n${tagKey(tag)}`, (t) => taggedWithin(t, tag), {
    order: byDue(today),
  });
}
const tagged = new Picks();

/** The task has the tag or a tag inside it ("work" includes "work/meeting"): in the tag's view. */
export function taggedWithin(t: Task, tag: string): boolean {
  const key = tagKey(tag);
  return t.tags.some((x) => {
    const k = tagKey(x);
    return k === key || k.startsWith(`${key}/`);
  });
}

/**
 * Open tasks assigned to a user, by due date. `member` says whether they're in a task's list (an
 * assignee who isn't, left on a task moved out of a shared list, doesn't count).
 */
export function assignedTasks(
  view: View,
  userId: string,
  member: (listId: string, userId: string) => boolean = () => true,
  today = localDate(),
): Task[] {
  return assigned.pick(
    view,
    `${today}\n${userId}`,
    (t) => t.assignee === userId && member(t.listId, userId),
    { order: byDue(today), listKey: (l) => String(member(l.id, userId)) },
  );
}
const assigned = new Picks();

/** Adds a tag unless the task has it already (in any spelling). */
export function withTag(tags: string[], tag: string): string[] {
  return tags.some((t) => tagKey(t) === tagKey(tag)) ? tags : [...tags, tag];
}

/** In Today: started (start date today or earlier), or the deadline is today or past. */
export const inToday = (t: Task, today = localDate()) =>
  (!!t.start && t.start.date <= today) || (!!t.deadline && t.deadline.date <= today);

/** Open tasks for today (see inToday), by date. */
export function todayTasks(view: View, today = localDate()): Task[] {
  return todays.pick(view, today, (t) => inToday(t, today), { order: byDue(today) });
}
const todays = new Picks();

/** Open tasks not in Today yet that start or have a deadline later, by date. */
export function upcomingTasks(view: View, today = localDate()): Task[] {
  return upcoming.pick(view, today, (t) => inUpcoming(t, today), { order: byDue(today) });
}
const upcoming = new Picks();

/** In Upcoming: not in Today yet, and starts or has a deadline later. */
export const inUpcoming = (t: Task, today = localDate()) =>
  !inToday(t, today) &&
  ((!!t.start && t.start.date > today) || (!!t.deadline && t.deadline.date > today));

/** Open tasks that can be done now: started or without a start date, and not put off to Someday. */
export function anytimeTasks(view: View, today = localDate()): Task[] {
  return anytime.pick(view, today, (t) => !t.someday && (!t.start || t.start.date <= today));
}
const anytime = new Picks();

/**
 * Every open note of every list, the most recently changed first (`touched`; ties by ID): the
 * Notes view (1Gbh2nbZ). Notes in archived lists stay out, as their
 * tasks do from the other views.
 */
export function noteTasks(view: View): Task[] {
  return notes.pick(view, '', (t) => t.kind === 'note', {
    order: (a, b) => cmpText(b.touched, a.touched) || (a.id < b.id ? -1 : 1),
  });
}
const notes = new Picks();

/** In Someday: put off, without a start date that's come. */
export const inSomeday = (t: Task, today = localDate()) =>
  t.someday && !(t.start && t.start.date <= today);

/** Open tasks put off to Someday (without a start date that's come). */
export function somedayTasks(view: View, today = localDate()): Task[] {
  return someday.pick(view, today, (t) => inSomeday(t, today));
}
const someday = new Picks();

/**
 * The completed tasks of every list that `keep` takes, newest first: what a view of tasks
 * (Upcoming, Someday, a tag, …) shows under its Completed filter, as a list does (oA7g6iFw).
 */
export function doneTasks(
  view: View,
  keep: (t: Task) => boolean = () => true,
  /**
   * Names what `keep` depends on (the view, the day): with one, a list's completed tasks are
   * looked at again only when they changed, and the same ones come back as the same array (Picks).
   */
  key?: string,
  picks = done,
): Task[] {
  if (key === undefined)
    return view.lists
      .flatMap((l) => l.done)
      .filter(keep)
      .sort(newestDone);
  return picks.pick(view, key, keep, { from: 'done', order: newestDone });
}
const newestDone = (a: Task, b: Task) => cmp(b.completedAt ?? '', a.completedAt ?? '');
const done = new Picks();

/**
 * Today's completed tasks, newest first: those of Today's (started or due by today) completed
 * today. One done on an earlier day was that day's, not today's (oA7g6iFw).
 */
export function todayDone(view: View, today = localDate()): Task[] {
  return doneTasks(
    view,
    (t) => inToday(t, today) && !!t.completedAt && localDate(new Date(t.completedAt)) === today,
    today,
    doneToday,
  );
}
const doneToday = new Picks();

/** Every open task, grouped by list in the sidebar's order (lists without open tasks left out). */
export function allGroups(view: View): { list: List; tasks: Task[] }[] {
  return view.lists.filter((l) => l.open.length).map((list) => ({ list, tasks: list.open }));
}

/**
 * Completed tasks of every list (not archived), newest first, grouped by the day completed; the
 * won't-do ones instead with `cancelled`.
 */
export function completedGroups(view: View, cancelled = false): { day: string; tasks: Task[] }[] {
  const done = view.lists
    .flatMap((l) => l.done)
    .filter((t) => t.cancelled === cancelled)
    .sort((a, b) => cmp(b.completedAt ?? '', a.completedAt ?? ''));
  const groups = new Map<string, Task[]>();
  for (const t of done) {
    const day = localDate(new Date(t.completedAt!));
    groups.set(day, [...(groups.get(day) ?? []), t]);
  }
  return [...groups].map(([day, tasks]) => ({ day, tasks }));
}

/**
 * Tasks of every list (open ones and recently done), most recently changed first; of the same
 * time, in their lists' order. The first `limit` picked in one pass: sorting all of them took
 * 7–14 ms of every read of a 10k-task account at 4× CPU (the phone's Go to card, JSixEdrs). Each
 * list's own first `limit` is kept until its tasks change, so after an edit only that list is
 * walked again: walking all of them took 5–8 ms of every open, close and check off at 20,000 tasks
 * (the Go to card is kept built, hcelZL42).
 */
export function recentTasks(view: View, limit = 8): Task[] {
  const top: Task[] = [];
  if (limit <= 0) return top;
  // The same lists (a new array whenever a list's tasks change): the same tasks, without a walk
  // over every list on each call (a list switch at many lists, mTrFyq8z).
  const had = recentViews.get(view.lists);
  if (had && had.limit === limit) return [...had.top];
  // (Each part's first `limit`, in the order sorting all would give them: put in as they come,
  // the whole view's are what sorting all would give too, ties in list order.)
  for (const l of view.lists)
    for (const part of [l.open, l.done]) pickRecent(top, recentOf(part, limit), limit);
  recentViews.set(view.lists, { limit, top: [...top] });
  return top;
}

/** `recentTasks`' last answer for a view's lists */
const recentViews = new WeakMap<readonly List[], { limit: number; top: Task[] }>();

/** A part's (a list's open or done tasks) most recently changed, kept while the part is the same array */
const recentParts = new WeakMap<readonly Task[], { limit: number; top: Task[] }>();
function recentOf(part: readonly Task[], limit: number): readonly Task[] {
  if (part.length <= limit) return part;
  const had = recentParts.get(part);
  if (had && had.limit >= limit) return had.top.slice(0, limit);
  const top: Task[] = [];
  pickRecent(top, part, limit);
  recentParts.set(part, { limit, top });
  return top;
}

/** Puts `tasks` into `top` (the most recently changed first, at most `limit`), after those of the same time */
function pickRecent(top: Task[], tasks: readonly Task[], limit: number) {
  for (const t of tasks) {
    if (top.length >= limit && cmp(t.touched, top[top.length - 1]!.touched) <= 0) continue;
    let i = top.length;
    while (i > 0 && cmp(t.touched, top[i - 1]!.touched) > 0) i--;
    top.splice(i, 0, t);
    if (top.length > limit) top.pop();
  }
}

/** Lists (any, e.g. the archived too) whose name has every word of the query (match.ts). */
export function searchLists<T extends { name: string }>(lists: T[], query: string): T[] {
  const words = queryWords(query);
  return words.length ? lists.filter((l) => hasAll(l.name, words)) : [];
}

/** The tags to show for a query: those whose name has what's typed (with or without its #). */
export function searchTags<T extends { tag: string }>(tags: T[], query: string): T[] {
  const words = queryWords(query.replace(/#/g, ' '));
  return words.length ? tags.filter((t) => hasAll(t.tag, words)) : tags;
}

/**
 * What search looks in, folded both ways (match.ts), one field after another: title, tags,
 * description with checklist and files (names and text), comments. Kept per task object: the view makes a
 * new one when anything of the task changes (its comments too), and folding is most of the time
 * a search takes (at 100k tasks ~300 ms per keystroke, ~15 ms with these).
 */
interface SearchText extends Folded {
  /** Where the title, tags and description parts end in `plain`, and in `umlauts` */
  ends: [number, number, number];
  umlautEnds: [number, number, number] | null;
}
const searchTexts = new WeakMap<Searchable, SearchText>();

/**
 * What search reads of a task: core's `Task` and the CLI's own (apps/cli view.ts) both have it.
 * Ties go to the recently changed (`touched`, HLC) or, done ones, recently completed.
 */
export interface Searchable {
  title: string;
  body: string;
  tags: string[];
  completedAt: string | null;
  touched?: string;
  checklist: { text: string }[];
  /** Files: their names, and their text where read (lIxlBTvj) */
  attachments: { name: string; text?: string }[];
  comments: { body: string; attachments?: { name: string; text?: string }[] }[];
}

/** The parts of a task search looks in, best first: title, tags, description, comments */
export function searchFields(t: Searchable): [string, string, string, string] {
  return [
    t.title,
    t.tags.map((x) => `#${x}`).join(' '),
    [
      t.body,
      ...t.checklist.map((i) => i.text),
      // Files on the task and its comments: names, and the text read from them (lIxlBTvj)
      ...[t, ...t.comments].flatMap((x) =>
        (x.attachments ?? []).flatMap((a) => (a.text ? [a.name, a.text] : [a.name])),
      ),
    ].join('\n'),
    t.comments.map((c) => c.body).join('\n'),
  ];
}

function joined(parts: string[]): { text: string; ends: [number, number, number] } {
  const ends: number[] = [];
  let at = 0;
  for (const p of parts.slice(0, 3)) ends.push((at += p.length + 1));
  return { text: parts.join('\n'), ends: ends as [number, number, number] };
}

function searchText(t: Searchable): SearchText {
  let s = searchTexts.get(t);
  if (!s) {
    // Each field folded once, and again with umlauts only where it has any (`folded`): folding
    // is the cost of a first search (X5I8Y5Dw: it was three times per field).
    const fields = searchFields(t).map(folded);
    const plain = joined(fields.map((f) => f.plain));
    const umlauts = fields.some((f) => f.umlauts !== null)
      ? joined(fields.map((f) => f.umlauts ?? f.plain))
      : null;
    s = {
      plain: plain.text,
      ends: plain.ends,
      umlauts: umlauts?.text ?? null,
      umlautEnds: umlauts?.ends ?? null,
    };
    searchTexts.set(t, s);
  }
  return s;
}

/**
 * Gets a task ready for search ahead of time (folds its text, kept while the task object is the
 * same), so the first letter typed needn't fold every task (X5I8Y5Dw). Cheap once done: the app
 * calls it for every task in idle moments.
 */
export function prepareSearch(t: Searchable): void {
  searchText(t);
}

/**
 * About how many places outside its title the words are in a task (comments, description,
 * checklist, files, tags), at most `cap` (match.ts `countHits`): the found task's "+N".
 */
export function countMatches(t: Searchable, words: Word[], cap = 99): number {
  const s = searchText(t);
  return countHits(s, words, cap, s.ends[0], s.umlautEnds?.[0] ?? 0);
}

/**
 * How well a task matches: per word its best place, a word start above a hit inside a word, then
 * title > tags > description (checklist, files) > comments.
 */
/** A hit's worth: a word start 4, then 3 in the title down to 0 in a comment */
function points(text: string, ends: [number, number, number], at: number): number {
  const field = at < ends[0] ? 0 : at < ends[1] ? 1 : at < ends[2] ? 2 : 3;
  return (startsWord(text, at) ? 4 : 0) + 3 - field;
}

function score(s: SearchText, words: Word[]): number {
  let total = 0;
  for (const w of words) {
    let best = 0;
    // The plain text as typed has almost every hit: its first few places (title first).
    const { plain, ends } = s;
    let n = 0;
    for (let at = find(plain, w.plain, w.start); at !== -1 && n < 4 && best < 7; n++) {
      best = Math.max(best, points(plain, ends, at));
      at = find(plain, w.plain, w.start, at + 1);
    }
    if (best < 7 && (s.umlauts !== null || w.umlauts !== w.plain || w.typo)) {
      for (const h of hits(s, w, 16)) {
        const p = h.inUmlauts ? points(s.umlauts!, s.umlautEnds!, h.at) : points(plain, ends, h.at);
        if (p > best) best = p;
        if (best === 7) break;
      }
    }
    total += best;
  }
  return total;
}

/**
 * Tasks whose title, description, checklist, file names, tags or comments contain every word of
 * the query (match.ts: any case and accents, ß, umlauts as ae/oe/ue; a typo per long word when
 * nothing matches without), open ones first, best matches first (`score`), then the recently
 * changed, then in the given order. With the words as used, typos allowed or not, for marking
 * them (apps/web search-hits.ts). Runs on the decrypted local data: the server can't search.
 */
export function searchTasks<T extends Searchable>(
  tasks: T[],
  query: string,
): { tasks: T[]; words: Word[] } {
  let words = queryWords(query);
  if (words.length === 0) return { tasks: [], words };
  const matching = (ws: Word[]) =>
    tasks.filter((t) => {
      const s = searchText(t);
      return ws.every((w) => has(s, w));
    });
  let found = matching(words);
  if (found.length === 0 && typoWorthy(words)) {
    words = withTypos(words);
    found = matching(words);
  }
  // Done after open, then by score: one number. Then the recently changed, then as given.
  const sorted = found
    .map((t, i) => ({
      t,
      i,
      key: (t.completedAt ? 1000 : 0) - score(searchText(t), words),
      // Done ones by when they were done (as the Completed section shows them), open by last change
      recent: t.completedAt ?? t.touched ?? '',
    }))
    .sort((a, b) => a.key - b.key || cmp(b.recent, a.recent) || a.i - b.i)
    .map((x) => x.t);
  return { tasks: sorted, words };
}

/** `searchTasks` over a view's lists, open and done */
export function search(view: View, query: string): Task[] {
  return searchTasks(
    view.lists.flatMap((l) => [...l.open, ...l.done]),
    query,
  ).tasks;
}

/**
 * New order keys after moving task `id` to position `to` among `tasks` (in display order); `id`
 * may come from elsewhere (another section). Usually one key between the new neighbours; if they
 * tie (two devices added tasks at the same spot), every task gets a fresh key.
 */
export function reorder(
  tasks: readonly { id: string; order: string }[],
  id: string,
  to: number,
): { id: string; order: string }[] {
  const from = tasks.findIndex((t) => t.id === id);
  if (from === to) return [];
  const rest = tasks.filter((t) => t.id !== id);
  const before = rest[to - 1]?.order ?? null;
  const after = rest[to]?.order ?? null;
  if (before === null || after === null || before < after) {
    return [{ id, order: orderBetween(before, after) }];
  }
  const ids = rest.map((t) => t.id);
  ids.splice(to, 0, id);
  const keys = ordersBetween(null, null, ids.length);
  return ids.map((id, i) => ({ id, order: keys[i]! }));
}

/** Priorities by value (0 none … 3 high), as the CLI and quick add's marks ("!high") spell them. */
export const PRIORITY_NAMES = ['none', 'low', 'medium', 'high'] as const;

/** Pinned tasks, in the order they were pinned. */
export function pinnedTasks<T extends Pick<Task, 'id' | 'pinnedAt'>>(tasks: T[]): T[] {
  return tasks
    .filter((t) => t.pinnedAt)
    .sort((a, b) => cmpText(a.pinnedAt, b.pinnedAt) || cmpText(a.id, b.id));
}

type RowTask = Pick<Task, 'id' | 'order' | 'pinnedAt' | 'section' | 'parent' | 'completedAt'>;

/** A row of a list as the app shows it by default (see `listRows`). */
export interface ListRow<T> {
  /** The section's ID; null for the pinned tasks and those without a section */
  section: string | null;
  pinned: boolean;
  /** 0 for a top-level task, 1 for its subtasks, and so on */
  depth: number;
  task: T;
  /** A subtask shown in its own section, away from its parent (`isApart`): the parent's ID */
  apart?: string;
}

/**
 * A list's tasks (any subset of them) in the app's default layout, grouped by section in manual
 * order: pinned tasks first in the order they were pinned, then those without a section (or
 * whose section is gone), then each section's. Subtasks follow their parent, open ones first,
 * each by order; one whose parent isn't among `tasks` is shown at the top level, and an open one
 * in another section than its open parent in its own section, with `apart` (`isApart`).
 */
export function listRows<T extends RowTask>(
  sections: readonly Pick<Section, 'id'>[],
  tasks: T[],
): ListRow<T>[] {
  const known = new Set(sections.map((s) => s.id));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const parentOf = (t: T) => (t.parent && byId.has(t.parent) ? t.parent : null);
  const sectionOf = (t: T) => sectionKey(t, known);
  const byOrder = (a: T, b: T) =>
    Number(!!a.completedAt) - Number(!!b.completedAt) ||
    cmpText(a.order, b.order) ||
    cmpText(a.id, b.id);
  // In another section than its parent: a row of its own there (3sjHeZGe).
  const apart = (t: T) => {
    const p = parentOf(t);
    return !!p && isApart(t, byId.get(p), known);
  };
  const top = tasks.filter((t) => !parentOf(t) || apart(t));
  const out: ListRow<T>[] = [];
  const emit = (t: T, section: string | null, pinned: boolean, depth: number) => {
    out.push({
      section,
      pinned,
      depth,
      task: t,
      ...(depth === 0 && apart(t) ? { apart: t.parent! } : {}),
    });
    for (const k of tasks.filter((x) => parentOf(x) === t.id && !apart(x)).sort(byOrder))
      emit(k, section, pinned, depth + 1);
  };
  for (const t of pinnedTasks(top)) emit(t, null, true, 0);
  const unpinned = top.filter((t) => !t.pinnedAt);
  for (const section of [null, ...sections.map((s) => s.id)])
    for (const t of unpinned.filter((x) => sectionOf(x) === section).sort(byOrder))
      emit(t, section, false, 0);
  return out;
}
