import { describe, expect, it } from 'vitest';
import type { List, Task } from '../tasks';
import { quickCurrent, quickDate, quickGroups } from './quick-edit';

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

const today = '2026-10-28';

describe('Quick edit', () => {
  it('knows the days its When options set', () => {
    expect(quickDate('today', today)).toBe(today);
    expect(quickDate('tomorrow', today)).toBe('2026-10-29');
    expect(quickDate('week', today)).toBe('2026-11-02'); // the coming Monday
    expect(quickDate('nodate', today)).toBeNull();
    expect(quickDate('p3', today)).toBeUndefined();
  });
  it('greys what the task already has', () => {
    const t = task('a', { priority: 2, start: { date: today, time: null }, section: 's1' });
    expect(quickCurrent(t, 'today', today)).toBe(true);
    expect(quickCurrent(t, 'tomorrow', today)).toBe(false);
    expect(quickCurrent(t, 'p2', today)).toBe(true);
    expect(quickCurrent(t, 's:s1', today)).toBe(true);
    expect(quickCurrent(t, 's:', today)).toBe(false);
    expect(quickCurrent(t, 'l:a', today)).toBe(true);
    expect(quickCurrent(t, 'done', today)).toBe(false);
  });
  it('offers sections in a list with sections, else the lists', () => {
    const lists = [
      { id: 'a', name: 'Work', sections: [{ id: 's1', name: 'Doing' }] },
      { id: 'b', name: 'Home', sections: [] },
    ] as unknown as List[];
    expect(quickGroups(task('x'), lists)[2]!.options.map((o) => o.id)).toEqual(['s:', 's:s1']);
    expect(quickGroups(task('y', { listId: 'b' }), lists)[2]!.options.map((o) => o.id)).toEqual([
      'l:a',
      'l:b',
    ]);
  });
});
