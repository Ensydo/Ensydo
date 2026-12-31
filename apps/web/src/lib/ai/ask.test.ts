import { describe, expect, it } from 'vitest';
import type { List, Task } from '../tasks';
import { askContext, byWords, sharedLists } from './ask-context';
import { ANSWER_SCHEMA, MAX_TASKS, askRequest, readAnswer, type AskTask } from './ask';
import { readsLikeQuestion } from './question';
import { needsConsent } from './setting';
import { stepsRequest } from './steps';

const NO_STEPS = {
  title: '',
  body: '',
  checklist: [],
  subtasks: [],
  list: '',
  today: '2026-12-03',
  language: 'English',
};

const task = (id: string, values: Partial<Task> = {}): Task => ({
  id,
  listId: 'a',
  kind: 'task',
  title: id,
  body: '',
  completedAt: null,
  cancelled: false,
  deletedAt: null,
  order: id,
  start: null,
  reminders: [],
  deadline: null,
  deadlineReminders: [],
  askEvery: null,
  someday: false,
  duration: null,
  evening: false,
  repeat: null,
  priority: 0,
  tags: [],
  section: null,
  parent: null,
  touched: '',
  checklistMode: false,
  checklist: [],
  pinnedAt: null,
  assignee: null,
  createdBy: null,
  assignedBy: null,
  completedBy: null,
  comments: [],
  readAt: null,
  attachments: [],
  formerIds: [],
  ...values,
});
const list = (id: string, name: string, open: Task[] = [], done: Task[] = []): List => ({
  id,
  name,
  inbox: false,
  forRoutine: false,
  order: id,
  deletedAt: null,
  color: null,
  icon: null,
  tint: null,
  description: '',
  open,
  done,
  trashed: [],
  sections: [],
  layout: 'list',
  archivedAt: null,
  parent: null,
  sharedParent: null,
  kind: 'list',
  view: null,
});

const input = (tasks: AskTask[], extra: Partial<Parameters<typeof askRequest>[0]> = {}) => ({
  question: 'What is due this week?',
  history: [],
  tasks,
  lists: [
    { id: 'a', name: 'Home' },
    { id: 'b', name: 'Family', sharedWith: ['Ana'] },
    { id: 'c', name: 'Club', sharedWith: [] },
  ],
  today: '2026-12-03',
  weekday: 'Thursday',
  language: 'English',
  ...extra,
});

describe('Ask’s request (cNWkU9Bm)', () => {
  it('sends tasks and lists as refs, with what a task has, and the question last', () => {
    const { request, refs } = askRequest(
      input([
        {
          id: 'X1',
          title: 'Buy milk',
          list: 'a',
          start: '2026-12-04',
          priority: 3,
          tags: ['shop'],
          body: 'Oat milk',
          checklist: ['two litres'],
        },
        { id: 'X2', title: 'Call Ana', list: 'b', done: '2026-12-01', note: true },
      ]),
    );
    expect(request.system).toContain(
      't1: Buy milk · list l1 · starts 2026-12-04 · priority high · tags #shop',
    );
    expect(request.system).toContain('description: Oat milk');
    expect(request.system).toContain('checklist: two litres');
    expect(request.system).toContain('t2: Call Ana · list l2 · note · done 2026-12-01');
    expect(request.system).toContain('l2: Family (shared with Ana)');
    expect(request.system).toContain('l3: Club (shared)');
    expect(request.system).toContain('Today is Thursday, 2026-12-03.');
    expect(request.messages).toEqual([{ role: 'user', content: 'What is due this week?' }]);
    expect(refs.tasks.get('t1')).toBe('X1');
    expect(refs.lists.get('l2')).toBe('b');
    // The real IDs stay home
    expect(request.system).not.toContain('X1');
  });

  it('repeats the conversation so far, and sends at most MAX_TASKS, details only for the first', () => {
    const many = Array.from({ length: MAX_TASKS + 5 }, (_, i) => ({
      id: `T${i}`,
      title: `Task ${i}`,
      list: 'a',
      body: `about ${i}`,
    }));
    const { request, refs } = askRequest(
      input(many, { history: [{ question: 'Hi?', answer: 'Hello.' }] }),
    );
    expect(refs.tasks.size).toBe(MAX_TASKS);
    expect(request.system).toContain(`the ${MAX_TASKS} most relevant`);
    expect(request.system).toContain('description: about 0');
    expect(request.system).not.toContain('description: about 25');
    expect(request.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('reads the answer back, dropping refs it never sent and malformed parts', () => {
    const { refs } = askRequest(input([{ id: 'X1', title: 'Buy milk', list: 'a' }]));
    const a = readAnswer(
      {
        answer: ' Milk is due tomorrow. ',
        tasks: ['t1', 't9', 't1', 3],
        make: [
          { title: 'Pack boxes', list: 'l2', date: '2026-12-10', note: 'Kitchen first' },
          { title: 'Book van', list: 'l7', date: 'next week', note: '' },
          { title: '  ', list: null, date: null, note: null },
          'junk',
        ],
      },
      refs,
    );
    expect(a).toEqual({
      text: 'Milk is due tomorrow.',
      tasks: ['X1'],
      make: [
        { title: 'Pack boxes', list: 'b', date: '2026-12-10', note: 'Kitchen first' },
        { title: 'Book van', list: null, date: null, note: null },
      ],
      change: [],
    });
    expect(readAnswer(null, refs)).toEqual({ text: '', tasks: [], make: [], change: [] });
  });

  it('reads proposed changes by task ID: dates, "none", priority, tags, a list, done (a9p7Ewvq)', () => {
    const { refs, request } = askRequest(
      input([
        { id: 'X1', title: 'Buy milk', list: 'a' },
        { id: 'X2', title: 'Call mum', list: 'a' },
      ]),
    );
    expect(request.system).toContain('"change"');
    const none = {
      title: null,
      start: null,
      deadline: null,
      priority: null,
      addTags: [],
      removeTags: [],
      list: null,
      done: null,
    };
    const a = readAnswer(
      {
        answer: 'Moved.',
        tasks: [],
        make: [],
        change: [
          {
            ...none,
            task: 't1',
            title: '  Buy oat milk ',
            start: '2026-12-10 09:30',
            deadline: 'none',
            priority: 'high',
            addTags: ['#shop', 'shop', ' '],
            list: 'l2',
            done: true,
          },
          // Unknown ref, a list it never got, malformed values: dropped
          { ...none, task: 't9', title: 'Ghost' },
          { ...none, task: 't2', start: 'next week', priority: 'urgent', list: 'l9', done: false },
          { ...none, task: 't2', removeTags: ['old'], start: '2026-12-11' },
        ],
      },
      refs,
    );
    expect(a.change).toEqual([
      {
        id: 'X1',
        title: 'Buy oat milk',
        start: { date: '2026-12-10', time: '09:30' },
        deadline: null,
        priority: 3,
        addTags: ['shop'],
        list: 'b',
        done: true,
      },
      { id: 'X2', start: { date: '2026-12-11', time: null }, removeTags: ['old'] },
    ]);
  });

  it('tells a question from search words, from the text alone', () => {
    for (const q of [
      'what is due this week',
      'Was steht diese Woche an?',
      'milk?',
      'Wann ist der Zahnarzt',
      'how many tasks are overdue',
    ])
      expect(readsLikeQuestion(q), q).toBe(true);
    for (const q of ['milk', 'plan the move', 'list groceries now', 'wo', 'is ok', 'Zahnarzt'])
      expect(readsLikeQuestion(q), q).toBe(false);
  });
});

describe('which tasks Ask sends', () => {
  const today = '2026-12-03';
  it('found first, then by date, then by last change, then done in the last two weeks', () => {
    const lists = [
      list(
        'a',
        'Home',
        [
          task('undated-old', { touched: '1' }),
          task('undated-new', { touched: '9' }),
          task('later', { start: { date: '2026-12-20', time: null } }),
          task('soon', { deadline: { date: '2026-12-05', time: '10:00' } }),
          task('found', { touched: '0' }),
        ],
        [
          task('done-recent', { completedAt: '2026-12-01T10:00:00Z' }),
          task('done-old', { completedAt: '2026-11-01T10:00:00Z' }),
        ],
      ),
      list('b', 'Family'),
      list('c', 'Club'),
    ];
    const ctx = askContext(lists, ['found', 'missing'], today, (id) =>
      id === 'b' ? ['Ana'] : id === 'c' ? [] : null,
    );
    expect(ctx.tasks.map((t) => t.id)).toEqual([
      'found',
      'soon',
      'later',
      'undated-new',
      'undated-old',
      'done-recent',
    ]);
    expect(ctx.tasks.find((t) => t.id === 'soon')?.deadline).toBe('2026-12-05 10:00');
    expect(ctx.tasks.find((t) => t.id === 'done-recent')?.done).toBe('2026-12-01');
    // (Club is shared, its people not known yet)
    expect(sharedLists(ctx.lists)).toEqual([
      { id: 'b', name: 'Family', sharedWith: ['Ana'] },
      { id: 'c', name: 'Club', sharedWith: [] },
    ]);
  });

  it('finds tasks by each word of a question, those with more of its words first', () => {
    const ts = [
      task('1', { title: 'Dentist appointment' }),
      task('2', { title: 'Dentist bill for the crown' }),
      task('3', { title: 'Buy milk' }),
    ];
    expect(byWords(ts, 'When is the dentist crown due?')).toEqual(['2', '1']);
    expect(byWords(ts, 'hi?')).toEqual([]);
  });
});

describe('when Ask asks before sending', () => {
  it('the first time, and again when a shared list it didn’t name would go too', () => {
    expect(needsConsent(undefined, [])).toBe(true);
    const given = { at: '2026-12-03T10:00:00Z', shared: ['b'] };
    expect(needsConsent(given, [])).toBe(false);
    expect(needsConsent(given, ['b'])).toBe(false);
    expect(needsConsent(given, ['b', 'c'])).toBe(true);
    // An entry from before the shared lists were kept
    expect(needsConsent('2026-12-01' as never, [])).toBe(true);
  });
});

describe('the answers’ schemas', () => {
  /** Strict mode (OpenAI’s refuses the request otherwise): every property required, no others */
  const loose = (schema: unknown, path = '$'): string[] => {
    if (!schema || typeof schema !== 'object') return [];
    const s = schema as Record<string, unknown>;
    const props = s.type === 'object' ? Object.keys((s.properties ?? {}) as object) : null;
    const here =
      props &&
      (s.additionalProperties !== false ||
        JSON.stringify([...props].sort()) !== JSON.stringify([...(s.required as string[])].sort()))
        ? [path]
        : [];
    return [...here, ...Object.entries(s).flatMap(([k, v]) => loose(v, `${path}.${k}`))];
  };

  it('are strict all the way down (bVpLkmST)', () => {
    expect(loose(ANSWER_SCHEMA)).toEqual([]);
    expect(loose(stepsRequest(NO_STEPS).schema)).toEqual([]);
  });
});
