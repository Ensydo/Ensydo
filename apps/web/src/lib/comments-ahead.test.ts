import { describe, expect, it } from 'vitest';
import { unreadBodies } from './comments-ahead';
import type { Task } from './tasks';

type Comment = Task['comments'][number];
const comment = (
  id: string,
  author: string,
  createdAt: string,
  body = `${id}'s text`,
): Comment => ({
  id,
  taskId: 't',
  body,
  author,
  createdAt,
  editedAt: null,
  attachments: [],
});
const task = (id: string, values: Partial<Task> = {}): Task =>
  ({
    id,
    listId: 'a',
    kind: 'task',
    title: id,
    body: '',
    completedAt: null,
    deletedAt: null,
    comments: [],
    readAt: null,
    ...values,
  }) as Task;

describe('unreadBodies', () => {
  it("takes others' comments after what was read, on open tasks, newest first", () => {
    const tasks = [
      task('read up to b', {
        readAt: '2026-11-15T10:00:00Z',
        comments: [
          comment('a', 'agent', '2026-11-15T09:00:00Z'),
          comment('b', 'agent', '2026-11-15T11:00:00Z'),
        ],
      }),
      task('mine', { comments: [comment('c', 'me', '2026-11-15T12:00:00Z')] }),
      task('done', {
        completedAt: '2026-11-15T13:00:00Z',
        comments: [comment('d', 'agent', '2026-11-15T13:00:00Z')],
      }),
      task('deleted', {
        deletedAt: '2026-11-15T13:00:00Z',
        comments: [comment('e', 'agent', '2026-11-15T13:00:00Z')],
      }),
      task('never read', {
        comments: [
          comment('f', 'agent', '2026-11-15T08:00:00Z'),
          comment('g', 'agent', '2026-11-15T14:00:00Z'),
          comment('only files', 'agent', '2026-11-15T15:00:00Z', '  '),
        ],
      }),
    ];
    expect(unreadBodies(tasks, 'me')).toEqual(["g's text", "b's text", "f's text"]);
  });

  it('keeps to the newest `max`', () => {
    const comments = Array.from({ length: 5 }, (_, i) =>
      comment(`c${i}`, 'agent', `2026-11-15T0${i}:00:00Z`),
    );
    expect(unreadBodies([task('t', { comments })], 'me', 2)).toEqual(["c4's text", "c3's text"]);
  });
});
