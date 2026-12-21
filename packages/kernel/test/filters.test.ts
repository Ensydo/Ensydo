import { describe, expect, it } from 'vitest';
import {
  assigneeMatches,
  cyclePick,
  dateMatches,
  formatAssignees,
  hasRules,
  matchesFilter,
  filterTasks,
  parseAssignees,
} from '@ensydo/kernel';
import type { AssigneePick } from '../src/types/filters';
import type { Task, View } from '../src/types/view';

const TODAY = '2026-10-18';
const ctx = { today: TODAY, me: 'u1' };

const task = (extra: Partial<Task> = {}): Task =>
  ({
    id: 't',
    listId: 'l1',
    kind: 'task',
    title: 't',
    completedAt: null,
    start: null,
    deadline: null,
    priority: 0,
    tags: [],
    assignee: null,
    ...extra,
  }) as Task;

describe('dateMatches', () => {
  it('knows the presets', () => {
    expect(dateMatches('2026-10-17', 'overdue', TODAY)).toBe(true);
    expect(dateMatches(TODAY, 'overdue', TODAY)).toBe(false);
    expect(dateMatches(TODAY, 'today', TODAY)).toBe(true);
    expect(dateMatches('2026-10-19', 'tomorrow', TODAY)).toBe(true);
    expect(dateMatches('2026-10-24', 'next7', TODAY)).toBe(true);
    expect(dateMatches('2026-10-25', 'next7', TODAY)).toBe(false);
    expect(dateMatches('2026-10-25', 'later', TODAY)).toBe(true);
    expect(dateMatches(null, 'none', TODAY)).toBe(true);
    expect(dateMatches(TODAY, 'none', TODAY)).toBe(false);
    expect(dateMatches(null, 'any', TODAY)).toBe(false);
    expect(dateMatches(TODAY, 'any', TODAY)).toBe(true);
  });
});

describe('matchesFilter', () => {
  it('empty rules match open tasks only', () => {
    expect(matchesFilter(task(), {}, ctx)).toBe(true);
    expect(matchesFilter(task({ completedAt: 'x' }), {}, ctx)).toBe(false);
    expect(hasRules({})).toBe(false);
  });

  it('status', () => {
    const done = task({ completedAt: 'x' });
    expect(matchesFilter(done, { status: 'done' }, ctx)).toBe(true);
    expect(matchesFilter(task(), { status: 'done' }, ctx)).toBe(false);
    expect(matchesFilter(done, { status: 'all' }, ctx)).toBe(true);
    // Won't do: closed, but not done.
    const wont = task({ completedAt: 'x', cancelled: true });
    expect(matchesFilter(wont, { status: 'done' }, ctx)).toBe(false);
    expect(matchesFilter(wont, { status: 'wontdo' }, ctx)).toBe(true);
    expect(matchesFilter(done, { status: 'wontdo' }, ctx)).toBe(false);
    expect(matchesFilter(wont, {}, ctx)).toBe(false);
    expect(matchesFilter(wont, { status: 'all' }, ctx)).toBe(true);
  });

  it('tags: any by default, every one with tagsAll, parents include children', () => {
    const t = task({ tags: ['work/meeting', 'Urgent'] });
    expect(matchesFilter(t, { tags: ['work'] }, ctx)).toBe(true);
    expect(matchesFilter(t, { tags: ['home', 'urgent'] }, ctx)).toBe(true);
    expect(matchesFilter(t, { tags: ['home', 'urgent'], tagsAll: true }, ctx)).toBe(false);
    expect(matchesFilter(t, { tags: ['work', 'urgent'], tagsAll: true }, ctx)).toBe(true);
    expect(matchesFilter(t, { tags: ['wor'] }, ctx)).toBe(false);
  });

  it('lists and priorities', () => {
    const t = task({ priority: 3 });
    expect(matchesFilter(t, { lists: ['l1', 'l2'] }, ctx)).toBe(true);
    expect(matchesFilter(t, { lists: ['l2'] }, ctx)).toBe(false);
    expect(matchesFilter(t, { priorities: [2, 3] }, ctx)).toBe(true);
    expect(matchesFilter(t, { priorities: [0] }, ctx)).toBe(false);
  });

  it('assignee: me, none, a user', () => {
    expect(matchesFilter(task({ assignee: 'u1' }), { assignees: ['me'] }, ctx)).toBe(true);
    expect(matchesFilter(task({ assignee: 'u2' }), { assignees: ['me'] }, ctx)).toBe(false);
    expect(matchesFilter(task({ assignee: 'u2' }), { assignees: ['u2'] }, ctx)).toBe(true);
    expect(matchesFilter(task(), { assignees: ['none'] }, ctx)).toBe(true);
    expect(matchesFilter(task({ assignee: 'u1' }), { assignees: ['none'] }, ctx)).toBe(false);
    expect(matchesFilter(task({ assignee: 'u1' }), { assignees: ['me'] }, { today: TODAY })).toBe(
      false,
    );
  });

  it('assignee: left out with !', () => {
    // ctx.me is u1.
    expect(matchesFilter(task({ assignee: 'u1' }), { assignees: ['!me'] }, ctx)).toBe(false);
    expect(matchesFilter(task({ assignee: 'u2' }), { assignees: ['!me'] }, ctx)).toBe(true);
    expect(matchesFilter(task(), { assignees: ['!me'] }, ctx)).toBe(true);
    expect(matchesFilter(task(), { assignees: ['!none'] }, ctx)).toBe(false);
    expect(matchesFilter(task({ assignee: 'u2' }), { assignees: ['!none', '!me'] }, ctx)).toBe(
      true,
    );
    // Without a known user, "not me" leaves nobody out.
    expect(matchesFilter(task({ assignee: 'u1' }), { assignees: ['!me'] }, { today: TODAY })).toBe(
      true,
    );
  });

  it('assigneeMatches: taken in, left out, nobody', () => {
    const picks = (o: Record<string, AssigneePick>) => new Map(Object.entries(o));
    expect(assigneeMatches('u1', picks({}))).toBe(true);
    expect(assigneeMatches(null, picks({ none: 'in' }))).toBe(true);
    expect(assigneeMatches('u1', picks({ none: 'in' }))).toBe(false);
    expect(assigneeMatches(null, picks({ none: 'out' }))).toBe(false);
    expect(assigneeMatches('u1', picks({ none: 'out' }))).toBe(true);
    expect(assigneeMatches('u1', picks({ u1: 'out' }))).toBe(false);
    expect(assigneeMatches('u2', picks({ u1: 'out' }))).toBe(true);
    expect(assigneeMatches(null, picks({ u1: 'out' }))).toBe(true);
    // In and out together: one of those taken in, never one left out.
    expect(assigneeMatches('u2', picks({ u2: 'in', u1: 'out' }))).toBe(true);
    expect(assigneeMatches('u3', picks({ u2: 'in', u1: 'out' }))).toBe(false);
    expect(assigneeMatches(null, picks({ u2: 'in', none: 'in' }))).toBe(true);
  });

  it('assignee picks: parse, format, cycle', () => {
    const p = parseAssignees(['me', '!u2', 'none', '!none']);
    expect([...p]).toEqual([
      ['me', 'in'],
      ['u2', 'out'],
      ['none', 'out'],
    ]);
    expect(formatAssignees(p)).toEqual(['me', '!u2', '!none']);
    expect(cyclePick(undefined)).toBe('in');
    expect(cyclePick('in')).toBe('out');
    expect(cyclePick('out')).toBe(undefined);
  });

  it('start date and deadline presets, several are alternatives', () => {
    const t = task({
      start: { date: TODAY, time: null },
      deadline: { date: '2026-10-17', time: null },
    });
    expect(matchesFilter(t, { start: ['today'] }, ctx)).toBe(true);
    expect(matchesFilter(t, { start: ['overdue', 'tomorrow'] }, ctx)).toBe(false);
    expect(matchesFilter(t, { deadline: ['overdue'] }, ctx)).toBe(true);
    expect(matchesFilter(t, { start: ['today'], deadline: ['today'] }, ctx)).toBe(false);
    expect(matchesFilter(task(), { start: ['none'], deadline: ['none'] }, ctx)).toBe(true);
  });

  it('different kinds all have to hold', () => {
    const t = task({ tags: ['work'], priority: 3 });
    const rules = { tags: ['work'], priorities: [3] as (0 | 1 | 2 | 3)[] };
    expect(matchesFilter(t, rules, ctx)).toBe(true);
    expect(matchesFilter(task({ tags: ['work'], priority: 1 }), rules, ctx)).toBe(false);
    expect(matchesFilter(task({ tags: ['home'], priority: 3 }), rules, ctx)).toBe(false);
  });
});

describe('filterTasks', () => {
  it('collects from the lists by status', () => {
    const a = task({ id: 'a', tags: ['work'] });
    const b = task({ id: 'b', tags: ['work'], completedAt: 'x' });
    const view = { lists: [{ open: [a], done: [b] }] } as unknown as View;
    expect(filterTasks(view, { tags: ['work'] }, ctx).map((t) => t.id)).toEqual(['a']);
    expect(filterTasks(view, { tags: ['work'], status: 'done' }, ctx).map((t) => t.id)).toEqual([
      'b',
    ]);
    expect(filterTasks(view, { tags: ['work'], status: 'all' }, ctx).map((t) => t.id)).toEqual([
      'a',
      'b',
    ]);
  });
});
