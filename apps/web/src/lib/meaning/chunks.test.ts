import { describe, expect, it } from 'vitest';
import type { Task } from '../tasks.js';
import { PIECE_WORDS, pieces, taskTexts, textsKey, textsOf } from './chunks.js';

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
const words = (n: number, w = 'word') => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');
const file = (text: string | undefined) => ({ name: 'scan.pdf', text }) as never;

describe('what search by meaning reads of a task (n232y15P)', () => {
  it('reads the title, then the description, checklist and files’ text', () => {
    const t = task({
      title: ' Renew passport ',
      body: 'Take **two photos** and the [old one](https://x.example).',
      checklist: [{ text: 'photos' }, { text: ' ' }, { text: 'form' }] as never,
      attachments: [file('Application form, page 1')],
      comments: [
        {
          id: 'c',
          taskId: 't',
          body: 'comments are not read',
          author: 'a',
          createdAt: '',
          editedAt: null,
          attachments: [file('receipt 40 EUR'), file(undefined)],
        },
      ],
    });
    expect(taskTexts(t)).toEqual([
      'Renew passport',
      'Take two photos and the old one.',
      'photos; form',
      'Application form, page 1 receipt 40 EUR',
    ]);
    expect(taskTexts(task())).toEqual(['Renew passport']);
  });

  it('cuts long texts into pieces of PIECE_WORDS words, a few at most', () => {
    expect(pieces(words(PIECE_WORDS * 2 + 1), 5).map((p) => p.split(' ').length)).toEqual([
      PIECE_WORDS,
      PIECE_WORDS,
      1,
    ]);
    expect(pieces(words(PIECE_WORDS * 9), 5)).toHaveLength(5);
    expect(pieces('  ', 5)).toEqual([]);
    const long = task({
      body: words(PIECE_WORDS * 9),
      checklist: [{ text: words(PIECE_WORDS * 3) }] as never,
    });
    // Title, 5 of the description, 2 of the checklist
    expect(taskTexts(long)).toHaveLength(8);
  });

  it('keys the texts: the same texts the same key, any change another', () => {
    const k = textsKey(['a', 'b']);
    expect(textsKey(['a', 'b'])).toBe(k);
    expect(
      new Set([k, textsKey(['ab']), textsKey(['b', 'a']), textsKey(['a', 'b', ''])]).size,
    ).toBe(4);
  });

  it('keeps a task object’s texts; a changed task is read again', () => {
    const t = task();
    const a = textsOf(t);
    expect(textsOf(t)).toBe(a);
    expect(textsOf({ ...t, title: 'Renew ID card' }).key).not.toBe(a.key);
    expect(textsOf({ ...t }).key).toBe(a.key);
  });
});
