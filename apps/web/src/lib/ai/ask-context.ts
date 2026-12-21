/**
 * Which tasks Ask sends with a question, best first (ask.ts sends up to MAX_TASKS): the ones the
 * question finds (by its words and by meaning), then open tasks by when they're due, then the
 * rest of the open ones by their last change, then those done in the last two weeks ("what did I
 * finish?"). Habits, events, trashed and archived lists stay home.
 */
import { searchTasks, type List, type Task } from '@ensydo/kernel';
import type { AskList, AskTask } from './ask';

/** Done tasks go along for this many days */
const DONE_DAYS = 14;

const dueText = (d: { date: string; time: string | null } | null) =>
  d ? (d.time ? `${d.date} ${d.time}` : d.date) : undefined;

function askTask(t: Task): AskTask {
  return {
    id: t.id,
    title: t.title,
    list: t.listId,
    ...(t.kind === 'note' ? { note: true } : {}),
    ...(t.start ? { start: dueText(t.start) } : {}),
    ...(t.deadline ? { deadline: dueText(t.deadline) } : {}),
    ...(t.priority ? { priority: t.priority } : {}),
    ...(t.tags.length ? { tags: t.tags } : {}),
    ...(t.body ? { body: t.body } : {}),
    ...(t.checklist.length ? { checklist: t.checklist.map((c) => c.text) } : {}),
    ...(t.completedAt ? { done: t.completedAt.slice(0, 10) } : {}),
  };
}

/** The earliest of its start and deadline, for ordering ('~' sorts after any date) */
const when = (t: Task) =>
  [t.start?.date, t.deadline?.date].filter((d): d is string => !!d).sort()[0] ?? '~';

export function askContext(
  lists: List[],
  /** The tasks the question finds, best first (search's words, then by meaning) */
  found: string[],
  today: string,
  sharedWith: (listId: string) => string[],
): { tasks: AskTask[]; lists: AskList[] } {
  const open = lists.flatMap((l) => l.open);
  const since = new Date(`${today}T00:00:00Z`);
  since.setUTCDate(since.getUTCDate() - DONE_DAYS);
  const doneSince = since.toISOString().slice(0, 10);
  const done = lists
    .flatMap((l) => l.done)
    .filter((t) => (t.completedAt ?? '') >= doneSince)
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  const byId = new Map([...open, ...done].map((t) => [t.id, t]));
  const seen = new Set<string>();
  const ordered: Task[] = [];
  const take = (t: Task | undefined) => {
    if (!t || seen.has(t.id)) return;
    seen.add(t.id);
    ordered.push(t);
  };
  for (const id of found) take(byId.get(id));
  const dated = open.filter((t) => when(t) !== '~').sort((a, b) => when(a).localeCompare(when(b)));
  for (const t of dated) take(t);
  for (const t of [...open].sort((a, b) => b.touched.localeCompare(a.touched))) take(t);
  for (const t of done) take(t);
  return {
    tasks: ordered.map(askTask),
    lists: lists.map((l) => {
      const others = sharedWith(l.id);
      return { id: l.id, name: l.name, ...(others.length ? { sharedWith: others } : {}) };
    }),
  };
}

/** The shared lists among those sent, with their people: the consent sheet names them */
export const sharedLists = (lists: AskList[]): AskList[] =>
  lists.filter((l) => l.sharedWith?.length);

/**
 * The tasks a question's words find, most words first: search needs every word, a question has
 * many, so each word of four letters or more is searched on its own (at most 50 tasks each).
 */
export function byWords(tasks: Task[], question: string): string[] {
  const count = new Map<string, number>();
  const words = new Set(question.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
  for (const w of words)
    for (const t of searchTasks(tasks, w).tasks.slice(0, 50))
      count.set(t.id, (count.get(t.id) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
