/**
 * The search palette's filters and what a found task shows (SearchDialog). Filters are chips in
 * the field: a tag (`#`), a list (`in:`), a person (`@`) or a status (`is:`). Typing one of those
 * prefixes offers what can follow it; choosing one turns it into a chip. The rest of the field is
 * words, found by `search` (tasks.ts) and marked by search-hits.ts.
 */
import { countMatches, countMatchesIn, foldedForSearch } from '@ensydo/kernel';
import { hasAny, highlight, plainMarkdown, queryWords, snippet, type Piece } from './search-hits';
import type { SearchWord, Task } from './tasks';

export type Filter =
  | { kind: 'tag'; tag: string }
  | { kind: 'list'; listId: string; name: string }
  | { kind: 'person'; userId: string; name: string }
  | { kind: 'status'; done: boolean };

export type FilterKind = Filter['kind'];

/** What each kind is typed as, in the order the filter menu and `?` show them */
export const FILTER_PREFIXES: [FilterKind, string][] = [
  ['tag', '#'],
  ['list', 'in:'],
  ['person', '@'],
  ['status', 'is:'],
];

/** Same filter (two chips for one thing are one too many) */
export function sameFilter(a: Filter, b: Filter): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'tag':
      return a.tag === (b as typeof a).tag;
    case 'list':
      return a.listId === (b as typeof a).listId;
    case 'person':
      return a.userId === (b as typeof a).userId;
    case 'status':
      return a.done === (b as typeof a).done;
  }
}

/** The people a task involves: who made, completed or is assigned it, and who commented */
export function peopleOf(task: Task): Set<string> {
  const ids = new Set<string>();
  for (const id of [task.createdBy, task.completedBy, task.assignee]) if (id) ids.add(id);
  for (const c of task.comments) ids.add(c.author);
  return ids;
}

/** Whether a task passes every filter (filters of one kind: any of them) */
export function passesFilters(task: Task, filters: Filter[]): boolean {
  const byKind = new Map<FilterKind, Filter[]>();
  for (const f of filters) byKind.set(f.kind, [...(byKind.get(f.kind) ?? []), f]);
  for (const fs of byKind.values()) {
    const ok = fs.some((f) => {
      switch (f.kind) {
        case 'tag':
          // A tag takes its subtags along: #work finds work/meeting too.
          return task.tags.some((t) => t === f.tag || t.startsWith(`${f.tag}/`));
        case 'list':
          return task.listId === f.listId;
        case 'person':
          return peopleOf(task).has(f.userId);
        case 'status':
          return !!task.completedAt === f.done;
      }
    });
    if (!ok) return false;
  }
  return true;
}

/** The filter being typed at the end of the field: its kind and what follows the prefix */
export function typedFilter(text: string): { kind: FilterKind; rest: string } | null {
  const last = text.split(/\s+/).at(-1) ?? '';
  for (const [kind, prefix] of FILTER_PREFIXES) {
    if (last.toLowerCase().startsWith(prefix)) return { kind, rest: last.slice(prefix.length) };
  }
  return null;
}

/** The field without the filter being typed at its end */
export const withoutTyped = (text: string) => text.replace(/\S*$/, '').trimEnd();

/** Options for what follows a prefix: names that start with (or contain) what's typed */
export function matchOptions<T>(options: T[], name: (o: T) => string, typed: string): T[] {
  const words = queryWords(typed);
  if (!words.length) return options;
  const has = options.filter((o) => words.every((w) => hasAny(name(o), [w])));
  const starts = (o: T) => queryWords(name(o)).some((w) => w.plain.startsWith(words[0]!.plain));
  return [...has.filter(starts), ...has.filter((o) => !starts(o))];
}

/** Where a word was found in a task, besides its title */
export type HitSource =
  | { kind: 'body' }
  | { kind: 'checklist'; done: boolean }
  | { kind: 'comment'; author: string; at: string }
  /** The text of an attached file (on the task or a comment), labelled with its name */
  | { kind: 'file'; name: string }
  | { kind: 'tag' };

export type TaskHit = {
  title: Piece[];
  /** The most telling place the words are in, when not all in the title: a comment says who */
  context: { source: HitSource; text: Piece[] } | null;
  /** How many more times the words appear in the task, besides the title and the context */
  more: number;
};

/** "+N" stops counting here: past it the number says nothing more (X5I8Y5Dw) */
const MOST = 99;
const count = (text: string, words: SearchWord[]) =>
  countMatchesIn(foldedForSearch(text), words, MOST);

/**
 * What a found task shows: its title with the words marked, one line of context when a word
 * isn't in the title (a comment first: it says who wrote it and when), and how many more
 * matches it has.
 */
export function taskHit(task: Task, words: SearchWord[], untitled: string): TaskHit {
  const titleText = task.title || untitled;
  const title = highlight(titleText, words);
  // Counted over the task's folded text search keeps (core `countMatches`), capped: highlighting
  // every comment and file just to count was most of a long row's time (X5I8Y5Dw).
  const total = countMatches(task, words, MOST);
  const missing = words.filter((w) => !hasAny(titleText, [w]));
  // Every word in the title: that says enough; the rest only counts.
  if (!missing.length) return { title, context: null, more: total };
  const places = [
    { source: { kind: 'body' } as HitSource, text: plainMarkdown(task.body) },
    ...task.checklist.map((i) => ({
      source: { kind: 'checklist', done: !!i.done } as HitSource,
      text: i.text,
    })),
    // Newest comment first: the latest word on it is the likeliest to matter.
    ...[...task.comments].reverse().map((c) => ({
      source: { kind: 'comment', author: c.author, at: c.createdAt } as HitSource,
      text: plainMarkdown(c.body),
    })),
    // A file's name, and the text read from it, labelled with its name
    ...[task, ...task.comments].flatMap((x) =>
      x.attachments.flatMap((a) =>
        [a.name, (a.text ?? '').replace(/\s+/g, ' ')].map((text) => ({
          source: { kind: 'file', name: a.name } as HitSource,
          text,
        })),
      ),
    ),
    ...task.tags.map((t) => ({ source: { kind: 'tag' } as HitSource, text: `#${t}` })),
  ];
  // The place to show has a word the title lacks: a comment if one does, else the first.
  const useful = places.filter((p) => p.text && hasAny(p.text, missing));
  const best =
    useful.find((p) => p.source.kind === 'comment') ??
    useful.find((p) => p.source.kind !== 'tag') ??
    useful[0];
  if (!best) return { title, context: null, more: total };
  return {
    title,
    context: { source: best.source, text: snippet(best.text, words, 18, 90) ?? [] },
    more: Math.max(0, total - count(best.text, words)),
  };
}

/**
 * What happened to a task last, for the recent tasks: its newest comment, its completion, or
 * just a change (then without a who).
 */
export function lastChange(
  task: Task,
  touchedAt: number,
): { what: 'commented' | 'completed' | 'edited'; who: string | null; at: string } {
  const comment = task.comments.at(-1);
  const touched = new Date(touchedAt).toISOString();
  const latest = [
    comment && { what: 'commented' as const, who: comment.author, at: comment.createdAt },
    task.completedAt && { what: 'completed' as const, who: task.completedBy, at: task.completedAt },
  ]
    .filter((x) => !!x)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  // A later edit than either: that's the last change, but we don't know whose.
  if (!latest || touchedAt - Date.parse(latest.at) > 60_000) {
    return { what: 'edited', who: null, at: touched };
  }
  return latest;
}
