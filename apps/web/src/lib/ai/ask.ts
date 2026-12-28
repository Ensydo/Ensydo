/**
 * Ask (plan RDDu4kBq, cNWkU9Bm): a question about the person's tasks, answered by their model
 * with text, the tasks it's about, and tasks it suggests making (added only once confirmed).
 * This file builds the request from the tasks (a few hundred at most: the ones the question finds
 * first, then what's due, then the rest of the recent ones) and reads the answer back. Tasks go
 * as short refs (`t1`, `l1`): fewer tokens, and a ref the model makes up matches nothing.
 */
import type { Due } from '@ensydo/kernel';
import type { ChatRequest, ChatTurn } from './client';
import type { Proposed } from './changes';

/** A task as Ask sees it (from the view's Task, by ask-context) */
export interface AskTask {
  id: string;
  title: string;
  /** Its list's ID */
  list: string;
  note?: boolean;
  /** YYYY-MM-DD[ HH:MM] */
  start?: string;
  deadline?: string;
  priority?: number;
  tags?: string[];
  /** Its description, for the tasks the question found (cut to BODY_CHARS) */
  body?: string;
  /** Checklist lines, for the same */
  checklist?: string[];
  /** When it was completed (YYYY-MM-DD) */
  done?: string;
}

export interface AskList {
  id: string;
  name: string;
  /** Other people's names, when it's shared ([]: not known yet): the consent sheet names these lists */
  sharedWith?: string[];
}

/** One exchange of the conversation so far (the answer as text: what the model said) */
export interface AskExchange {
  question: string;
  answer: string;
}

/** A task the model suggests making */
export interface MadeTask {
  title: string;
  /** The list's ID (one of the lists sent), else the Inbox */
  list: string | null;
  /** YYYY-MM-DD */
  date: string | null;
  note: string | null;
}

/** The answer as the app uses it */
export interface AskAnswer {
  text: string;
  /** The tasks it's about, by ID, that exist */
  tasks: string[];
  make: MadeTask[];
  /** Changes it proposes to tasks that exist (changes.ts previews them) */
  change: Proposed[];
}

/** The most tasks sent */
export const MAX_TASKS = 300;
/** Descriptions and checklists go only for the first this many (the question's own) */
const DETAILED = 20;
const BODY_CHARS = 600;
/** Proposed changes read from one answer, at most (changes.ts shows MAX_CHANGES tasks) */
const MAX_PROPOSED = 200;
const TITLE_CHARS = 200;

/** The answer's JSON schema: strict for both APIs (every property required, no others) */
export const ANSWER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['answer', 'tasks', 'make', 'change'],
  properties: {
    answer: {
      type: 'string',
      description:
        'The answer, short, in plain text (no Markdown), in the language of the question',
    },
    tasks: {
      type: 'array',
      description: 'Refs (t1, t2, …) of the tasks the answer is about, most relevant first',
      items: { type: 'string' },
    },
    make: {
      type: 'array',
      description:
        'Tasks to suggest making, only when the person asks for tasks to be made or planned; else empty',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'list', 'date', 'note'],
        properties: {
          title: { type: 'string' },
          list: {
            type: ['string', 'null'],
            description: 'Ref (l1, l2, …) of the list it goes in, or null for the Inbox',
          },
          date: { type: ['string', 'null'], description: 'Start date YYYY-MM-DD, or null' },
          note: { type: ['string', 'null'], description: 'A short description, or null' },
        },
      },
    },
    change: {
      type: 'array',
      description:
        'Changes to existing tasks, only when the person asks to change, move, reschedule, tag or complete tasks; else empty. One entry per task; null or [] leaves a field as it is',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'task',
          'title',
          'start',
          'deadline',
          'priority',
          'addTags',
          'removeTags',
          'list',
          'done',
        ],
        properties: {
          task: { type: 'string', description: 'Ref of the task (t1, t2, …)' },
          title: { type: ['string', 'null'], description: 'A new title, or null' },
          start: {
            type: ['string', 'null'],
            description:
              'New start date YYYY-MM-DD (or YYYY-MM-DD HH:MM), "none" to clear, or null',
          },
          deadline: {
            type: ['string', 'null'],
            description: 'New deadline YYYY-MM-DD (or YYYY-MM-DD HH:MM), "none" to clear, or null',
          },
          priority: { type: ['string', 'null'], enum: ['none', 'low', 'medium', 'high', null] },
          addTags: { type: 'array', items: { type: 'string' }, description: 'Tags to add, no #' },
          removeTags: { type: 'array', items: { type: 'string' } },
          list: {
            type: ['string', 'null'],
            description: 'Ref (l1, …) of a list to move it to, or null',
          },
          done: { type: ['boolean', 'null'], description: 'true to check it off, else null' },
        },
      },
    },
  },
} as const;

interface RawAnswer {
  answer?: unknown;
  tasks?: unknown;
  make?: unknown;
  change?: unknown;
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** What a request needs besides the question */
export interface AskInput {
  question: string;
  history: AskExchange[];
  /** Best first (ask-context.ts orders them); at most MAX_TASKS are sent */
  tasks: AskTask[];
  lists: AskList[];
  /** Today, YYYY-MM-DD, and the weekday's name */
  today: string;
  weekday: string;
  /** The app's language, for the answer when the question doesn't say */
  language: string;
}

/** The refs a request used, to read the answer back */
export interface AskRefs {
  tasks: Map<string, string>;
  lists: Map<string, string>;
}

/** The request for `input`, and the refs it used */
export function askRequest(input: AskInput): { request: ChatRequest; refs: AskRefs } {
  const refs: AskRefs = { tasks: new Map(), lists: new Map() };
  const listRef = new Map<string, string>();
  input.lists.forEach((l, i) => {
    listRef.set(l.id, `l${i + 1}`);
    refs.lists.set(`l${i + 1}`, l.id);
  });
  const lists = input.lists
    .map((l) => {
      const people = l.sharedWith?.length ? ` with ${l.sharedWith.join(', ')}` : '';
      const shared = l.sharedWith ? ` (shared${people})` : '';
      return `${listRef.get(l.id)}: ${oneLine(cut(l.name, TITLE_CHARS))}${shared}`;
    })
    .join('\n');
  const tasks = input.tasks
    .slice(0, MAX_TASKS)
    .map((t, i) => {
      const ref = `t${i + 1}`;
      refs.tasks.set(ref, t.id);
      const parts = [`${ref}: ${oneLine(cut(t.title, TITLE_CHARS)) || '(untitled)'}`];
      parts.push(`list ${listRef.get(t.list) ?? '?'}`);
      if (t.note) parts.push('note');
      if (t.done) parts.push(`done ${t.done}`);
      if (t.start) parts.push(`starts ${t.start}`);
      if (t.deadline) parts.push(`deadline ${t.deadline}`);
      if (t.priority) parts.push(`priority ${['', 'low', 'medium', 'high'][t.priority]}`);
      if (t.tags?.length) parts.push(`tags ${t.tags.map((x) => `#${x}`).join(' ')}`);
      let line = parts.join(' · ');
      if (i < DETAILED && t.body?.trim())
        line += `\n  description: ${oneLine(cut(t.body, BODY_CHARS))}`;
      if (i < DETAILED && t.checklist?.length)
        line += `\n  checklist: ${t.checklist.map((c) => oneLine(cut(c, TITLE_CHARS))).join('; ')}`;
      return line;
    })
    .join('\n');
  const system = [
    'You help a person with their tasks in Ensydo, a task manager.',
    'Answer from their tasks and lists below; say so when they don’t hold the answer.',
    'Refer to tasks by their ref in "tasks"; don’t write refs in the answer text.',
    'Suggest tasks in "make" only when asked to make, plan or break something down.',
    'Propose changes in "change" only when asked to change existing tasks (dates, titles, priority, tags, list, done); the person confirms them. Never more than 50. You can’t delete tasks.',
    `Answer in the language of the question (the app is in ${input.language}).`,
    `Today is ${input.weekday}, ${input.today}.`,
    '',
    'Lists:',
    lists || '(none)',
    '',
    `Tasks (${input.tasks.length > MAX_TASKS ? `the ${MAX_TASKS} most relevant` : 'all'}):`,
    tasks || '(none)',
  ].join('\n');
  const messages: ChatTurn[] = input.history.flatMap((h): ChatTurn[] => [
    { role: 'user', content: h.question },
    { role: 'assistant', content: h.answer },
  ]);
  messages.push({ role: 'user', content: input.question });
  return { request: { system, messages, schema: ANSWER_SCHEMA }, refs };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DUE = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?$/;
const PRIORITY: Record<string, number> = { none: 0, low: 1, medium: 2, high: 3 };

/** A date the model gave: a Due, null for "none", undefined when it's absent or malformed */
function dueOf(v: unknown): Due | null | undefined {
  if (v === 'none') return null;
  if (typeof v !== 'string') return undefined;
  const d = DUE.exec(v.trim());
  if (!d || Number.isNaN(Date.parse(d[1]!))) return undefined;
  return { date: d[1]!, time: d[2] ?? null };
}

const tagsOf = (v: unknown): string[] =>
  Array.isArray(v)
    ? [
        ...new Set(
          v.flatMap((x) =>
            typeof x === 'string' && x.replace(/^#/, '').trim() ? [x.replace(/^#/, '').trim()] : [],
          ),
        ),
      ]
    : [];

/** The changes the model proposed, by task ID: unknown refs and malformed fields dropped */
function readChanges(raw: unknown, refs: AskRefs): Proposed[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_PROPOSED).flatMap((x): Proposed[] => {
    const c = (x ?? {}) as Record<string, unknown>;
    const id = typeof c.task === 'string' ? refs.tasks.get(c.task) : undefined;
    if (!id) return [];
    const p: Proposed = { id };
    if (typeof c.title === 'string' && oneLine(c.title)) p.title = cut(oneLine(c.title), 500);
    const start = dueOf(c.start);
    if (start !== undefined) p.start = start;
    const deadline = dueOf(c.deadline);
    if (deadline !== undefined) p.deadline = deadline;
    if (typeof c.priority === 'string' && c.priority in PRIORITY)
      p.priority = PRIORITY[c.priority]!;
    const add = tagsOf(c.addTags);
    if (add.length) p.addTags = add;
    const remove = tagsOf(c.removeTags);
    if (remove.length) p.removeTags = remove;
    if (typeof c.list === 'string' && refs.lists.has(c.list)) p.list = refs.lists.get(c.list)!;
    if (c.done === true) p.done = true;
    return Object.keys(p).length > 1 ? [p] : [];
  });
}

/** The model's JSON as the app uses it: unknown refs and malformed parts dropped */
export function readAnswer(raw: unknown, refs: AskRefs): AskAnswer {
  const r = (raw ?? {}) as RawAnswer;
  const text = typeof r.answer === 'string' ? r.answer.trim() : '';
  const tasks = Array.isArray(r.tasks)
    ? [
        ...new Set(
          r.tasks.flatMap((ref) =>
            typeof ref === 'string' && refs.tasks.has(ref) ? [refs.tasks.get(ref)!] : [],
          ),
        ),
      ]
    : [];
  const make = Array.isArray(r.make)
    ? r.make.flatMap((x): MadeTask[] => {
        const m = (x ?? {}) as Record<string, unknown>;
        const title = typeof m.title === 'string' ? oneLine(m.title) : '';
        if (!title) return [];
        const list = typeof m.list === 'string' ? (refs.lists.get(m.list) ?? null) : null;
        const date = typeof m.date === 'string' && DATE.test(m.date) ? m.date : null;
        const note = typeof m.note === 'string' && m.note.trim() ? m.note.trim() : null;
        return [{ title: cut(title, 500), list, date, note }];
      })
    : [];
  return { text, tasks, make, change: readChanges(r.change, refs) };
}
