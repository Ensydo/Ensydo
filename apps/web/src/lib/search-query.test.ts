import { describe, expect, it } from 'vitest';
import { queryWords, type Piece } from './search-hits.js';
import {
  lastChange,
  matchOptions,
  passesFilters,
  sameFilter,
  taskHit,
  typedFilter,
  withoutTyped,
} from './search-query.js';
import { searchTasks, type Comment, type Task } from './tasks.js';

const task = (values: Partial<Task> = {}): Task => ({
  id: 't',
  listId: 'home',
  kind: 'task',
  title: 'Renew passport',
  body: '',
  completedAt: null,
  cancelled: false,
  deletedAt: null,
  order: 'a',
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
const comment = (author: string, createdAt: string, body: string): Comment => ({
  id: `${author}-${createdAt}`,
  taskId: 't',
  body,
  author,
  createdAt,
  editedAt: null,
  attachments: [],
});
const show = (pieces: Piece[] | undefined) =>
  pieces?.map((p) => (p.hit ? `[${p.text}]` : p.text)).join('') ?? null;

describe('search filters', () => {
  it('reads the filter being typed at the end of the field', () => {
    expect(typedFilter('passport #tra')).toEqual({ kind: 'tag', rest: 'tra' });
    expect(typedFilter('in:')).toEqual({ kind: 'list', rest: '' });
    expect(typedFilter('IN:Wo')).toEqual({ kind: 'list', rest: 'Wo' });
    expect(typedFilter('@an')).toEqual({ kind: 'person', rest: 'an' });
    expect(typedFilter('x is:d')).toEqual({ kind: 'status', rest: 'd' });
    // Only the last word counts, and only as a prefix.
    expect(typedFilter('#travel passport')).toBeNull();
    expect(typedFilter('mail@home')).toBeNull();
    expect(typedFilter('')).toBeNull();
    expect(withoutTyped('passport #tra')).toBe('passport');
    expect(withoutTyped('#tra')).toBe('');
  });

  it('offers options that have what is typed, those starting with it first', () => {
    const lists = ['Trip to Lisbon', 'Groceries', 'Lisbon ideas'];
    expect(matchOptions(lists, (l) => l, 'lis')).toEqual(['Trip to Lisbon', 'Lisbon ideas']);
    expect(matchOptions(lists, (l) => l, 'ce')).toEqual(['Groceries']);
    expect(matchOptions(lists, (l) => l, '')).toEqual(lists);
    expect(matchOptions(['Zoë'], (l) => l, 'zoe')).toEqual(['Zoë']);
  });

  it('keeps the tasks that pass every filter, any of one kind', () => {
    const t = task({
      tags: ['work/meeting'],
      createdBy: 'me',
      comments: [comment('anna', '2026-11-01T10:00:00Z', 'ok')],
    });
    expect(passesFilters(t, [])).toBe(true);
    expect(passesFilters(t, [{ kind: 'tag', tag: 'work' }])).toBe(true);
    expect(passesFilters(t, [{ kind: 'tag', tag: 'wor' }])).toBe(false);
    expect(passesFilters(t, [{ kind: 'person', userId: 'anna', name: 'Anna' }])).toBe(true);
    expect(passesFilters(t, [{ kind: 'person', userId: 'jonas', name: 'Jonas' }])).toBe(false);
    expect(passesFilters(t, [{ kind: 'list', listId: 'home', name: 'Home' }])).toBe(true);
    expect(
      passesFilters(t, [
        { kind: 'list', listId: 'work', name: 'Work' },
        { kind: 'list', listId: 'home', name: 'Home' },
      ]),
    ).toBe(true);
    expect(
      passesFilters(t, [
        { kind: 'list', listId: 'home', name: 'Home' },
        { kind: 'status', done: true },
      ]),
    ).toBe(false);
    expect(
      passesFilters(task({ completedAt: '2026-11-01' }), [{ kind: 'status', done: true }]),
    ).toBe(true);
    expect(sameFilter({ kind: 'tag', tag: 'a' }, { kind: 'tag', tag: 'a' })).toBe(true);
    expect(sameFilter({ kind: 'tag', tag: 'a' }, { kind: 'status', done: true })).toBe(false);
  });
});

describe('a found task', () => {
  it('shows nothing more when every word is in the title, but counts the rest', () => {
    const t = task({ body: 'Bring the old passport.' });
    const hit = taskHit(t, queryWords('passport'), 'Untitled');
    expect(show(hit.title)).toBe('Renew [passport]');
    expect(hit.context).toBeNull();
    expect(hit.more).toBe(1);
  });

  it('shows a comment, with who and when, over the description', () => {
    const t = task({
      title: 'Call the dentist',
      body: 'The crown came loose.',
      comments: [
        comment('anna', '2026-11-01T10:00:00Z', 'The crown is from **2019**'),
        comment('jonas', '2026-11-02T10:00:00Z', 'Ask about the crown price'),
      ],
    });
    const hit = taskHit(t, queryWords('crown'), 'Untitled');
    // The newest comment, its Markdown read as text.
    expect(hit.context?.source).toEqual({
      kind: 'comment',
      author: 'jonas',
      at: '2026-11-02T10:00:00Z',
    });
    expect(show(hit.context?.text)).toBe('Ask about the [crown] price');
    expect(hit.more).toBe(2);
  });

  it('shows the place with the word the title lacks, the checklist with its state', () => {
    const t = task({
      title: 'Packing list',
      body: 'For the trip.',
      checklist: [{ id: 'c', text: 'Passport and ID card', done: '2026-11-01', order: 'a' }],
    });
    const hit = taskHit(t, queryWords('passport list'), 'Untitled');
    expect(show(hit.title)).toBe('Packing [list]');
    expect(hit.context?.source).toEqual({ kind: 'checklist', done: true });
    expect(show(hit.context?.text)).toBe('[Passport] and ID card');
    expect(hit.more).toBe(0);
  });

  it('shows the text of an attached file, labelled with its name (on a comment too)', () => {
    const file = (name: string, text?: string) => ({
      id: name,
      name,
      type: 'application/pdf',
      size: 1,
      key: '',
      addedAt: '2026-11-08T10:00:00Z',
      ...(text !== undefined ? { text, textV: 1 } : {}),
    });
    const t = task({
      title: 'Papers',
      attachments: [file('old.pdf'), file('scan.pdf', 'Passport\n\nnumber C01X valid until 2031')],
    });
    const hit = taskHit(t, queryWords('c01x'), 'Untitled');
    expect(hit.context?.source).toEqual({ kind: 'file', name: 'scan.pdf' });
    expect(show(hit.context?.text)).toBe('Passport number [C01X] valid until 2031');
    const c = {
      ...comment('anna', '2026-11-01T10:00:00Z', 'Here'),
      attachments: [file('bill.txt', 'Total 42 EUR')],
    };
    const onComment = taskHit(
      task({ title: 'Bills', comments: [c] }),
      queryWords('eur'),
      'Untitled',
    );
    expect(onComment.context?.source).toEqual({ kind: 'file', name: 'bill.txt' });
    // The title's words alone: the file only counts.
    expect(taskHit(t, queryWords('papers'), 'Untitled').context).toBeNull();
  });

  it('falls back to a tag when only a tag has the word', () => {
    const hit = taskHit(task({ title: '', tags: ['travel'] }), queryWords('trav'), 'Untitled');
    expect(show(hit.title)).toBe('Untitled');
    expect(hit.context?.source).toEqual({ kind: 'tag' });
    expect(show(hit.context?.text)).toBe('#[trav]el');
  });

  it('shows a file whose name has the word', () => {
    const file = { name: 'Reisepass-Scan.pdf' } as Task['attachments'][number];
    const hit = taskHit(task({ attachments: [file] }), queryWords('reisepass'), 'Untitled');
    expect(hit.context?.source).toEqual({ kind: 'file', name: 'Reisepass-Scan.pdf' });
    expect(show(hit.context?.text)).toBe('[Reisepass]-Scan.pdf');
  });

  it('marks what core search matched: umlauts either way, a typo once it fell back', () => {
    const t = task({ title: 'Müll rausbringen', body: 'Termin beim Zahnarzt' });
    const umlaut = searchTasks([t], 'muell');
    expect(show(taskHit(t, umlaut.words, 'Untitled').title)).toBe('[Müll] rausbringen');
    const typo = searchTasks([t], 'zahnrazt');
    expect(typo.tasks).toEqual([t]);
    const hit = taskHit(t, typo.words, 'Untitled');
    expect(show(hit.context?.text)).toBe('Termin beim [Zahnarzt]');
  });
});

describe('the last change of a task', () => {
  const at = (iso: string) => Date.parse(iso);
  it('is its newest comment or completion, with who', () => {
    const t = task({
      comments: [comment('anna', '2026-11-01T10:00:00.000Z', 'hi')],
      completedAt: '2026-11-02T10:00:00.000Z',
      completedBy: 'jonas',
    });
    expect(lastChange(t, at('2026-11-02T10:00:00.000Z'))).toEqual({
      what: 'completed',
      who: 'jonas',
      at: '2026-11-02T10:00:00.000Z',
    });
    const c = task({ comments: [comment('anna', '2026-11-01T10:00:00.000Z', 'hi')] });
    expect(lastChange(c, at('2026-11-01T10:00:20.000Z')).what).toBe('commented');
  });

  it('is an edit, without who, when the task changed later', () => {
    const t = task({ comments: [comment('anna', '2026-11-01T10:00:00.000Z', 'hi')] });
    expect(lastChange(t, at('2026-11-03T08:00:00.000Z'))).toEqual({
      what: 'edited',
      who: null,
      at: '2026-11-03T08:00:00.000Z',
    });
    expect(lastChange(task(), at('2026-11-03T08:00:00.000Z')).what).toBe('edited');
  });
});
