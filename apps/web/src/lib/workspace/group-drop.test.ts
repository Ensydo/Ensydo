import { dayChanges } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { EVENING, OVERDUE, groupSlots, withEmptyGroups } from '../arrange';
import type { Task } from '../tasks';
import { adoptChanges, changeChips, groupChanges } from './group-drop';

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
const due = (date: string, time: string | null = null) => ({ date, time });

describe('dayChanges', () => {
  it('sets the start date and keeps its time', () => {
    const t = task('a', { start: due('2026-10-29', '09:00') });
    expect(dayChanges(t, '2026-10-31')).toEqual({
      start: due('2026-10-31', '09:00'),
      snoozedUntil: null,
    });
  });
  it('moves a lone deadline', () => {
    const t = task('a', { deadline: due('2026-10-29', '17:00') });
    expect(dayChanges(t, '2026-10-30')).toEqual({ deadline: due('2026-10-30', '17:00') });
  });
  it('moves a deadline that would come before the new day', () => {
    const t = task('a', { start: due('2026-10-29'), deadline: due('2026-10-30') });
    expect(dayChanges(t, '2026-11-02')).toMatchObject({
      start: due('2026-11-02'),
      deadline: due('2026-11-02'),
    });
  });
  it('takes every date away for "No date"', () => {
    const t = task('a', { start: due('2026-10-29'), deadline: due('2026-10-30') });
    expect(dayChanges(t, null)).toEqual({ start: null, deadline: null, snoozedUntil: null });
    expect(dayChanges(task('b'), null)).toEqual({});
  });
});

describe('groupChanges', () => {
  it('sets the day, priority or tag of the group', () => {
    const t = task('a', { tags: ['work', 'x'] });
    expect(groupChanges(t, 'none', '2026-10-30', 'due', today).changes.start).toEqual(
      due('2026-10-30'),
    );
    expect(groupChanges(t, 'p0', 'p3', 'priority', today).changes).toEqual({ priority: 3 });
    expect(groupChanges(t, '#work', '#home', 'tag', today, 'Home').changes).toEqual({
      tags: ['Home', 'x'],
    });
    expect(groupChanges(t, '#work', 'no-tag', 'tag', today).changes).toEqual({ tags: ['x'] });
  });
  it('keeps a later date in Later, else next week', () => {
    expect(
      groupChanges(task('a', { start: due('2026-12-01') }), 'none', 'later', 'due', today).changes,
    ).toEqual({});
    expect(groupChanges(task('a'), 'none', 'later', 'due', today).changes.start).toEqual(
      due('2026-11-04'),
    );
  });
  it('moves to another list in a list group', () => {
    expect(groupChanges(task('a'), 'a', 'b', 'list', today)).toMatchObject({ toList: 'b' });
  });
  it('puts it into and out of This Evening', () => {
    expect(groupChanges(task('a'), 'a', EVENING, 'list', today).changes).toEqual({
      evening: true,
      start: due(today),
      snoozedUntil: null,
    });
    const ev = task('a', { evening: true, start: due(today) });
    expect(groupChanges(ev, EVENING, 'a', 'list', today).changes).toEqual({ evening: false });
  });
  it('makes an overdue task today when dragged out of Overdue', () => {
    const t = task('a', { start: due('2026-10-20') });
    expect(groupChanges(t, OVERDUE, 'a', 'list', today).changes.start).toEqual(due(today));
  });
  it('changes nothing within its group', () => {
    expect(groupChanges(task('a'), 'p0', 'p0', 'priority', today).changes).toEqual({});
  });
});

describe('adoptChanges', () => {
  const byDue = { group: 'none', sort: 'due', dir: 'asc' } as const;
  it("takes the neighbour's date, never one in the past", () => {
    const t = task('a', { start: due('2026-11-05') });
    expect(
      adoptChanges(t, {}, task('n', { start: due('2026-10-30') }), byDue, today, 'all'),
    ).toMatchObject({ changes: { start: due('2026-10-30') } });
    expect(
      adoptChanges(t, {}, task('n', { deadline: due('2026-10-01') }), byDue, today, 'all').changes,
    ).toMatchObject({ start: due(today) });
  });
  it("takes the neighbour's priority", () => {
    const cfg = { group: 'none', sort: 'priority', dir: 'asc' } as const;
    expect(
      adoptChanges(task('a'), {}, task('n', { priority: 2 }), cfg, today, 'all').changes,
    ).toEqual({ priority: 2 });
  });
  it('takes nothing that would move it out of its group', () => {
    const cfg = { group: 'due', sort: 'priority', dir: 'asc' } as const;
    // Grouped by date, sorted by priority: a priority never changes the group, so it's taken.
    expect(
      adoptChanges(task('a'), {}, task('n', { priority: 3 }), cfg, today, 'none').changes,
    ).toEqual({ priority: 3 });
    const prio = { group: 'priority', sort: 'due', dir: 'asc' } as const;
    expect(
      adoptChanges(
        task('a', { priority: 1 }),
        {},
        task('n', { priority: 1, start: due('2026-10-30') }),
        prio,
        today,
        'p1',
      ).changes,
    ).toMatchObject({ start: due('2026-10-30') });
  });
  it('takes nothing sorted by title', () => {
    const cfg = { group: 'none', sort: 'title', dir: 'asc' } as const;
    expect(
      adoptChanges(task('a'), {}, task('n', { priority: 3 }), cfg, today, 'all').changes,
    ).toEqual({});
  });
});

describe('empty groups', () => {
  it('puts the empty days in between', () => {
    const slots = groupSlots({ group: 'due', sort: 'due', dir: 'asc' }, { lists: [], today });
    const groups = withEmptyGroups(
      [
        { key: OVERDUE, label: 'Overdue', tasks: [] },
        { key: '2026-10-30', label: 'Fri', tasks: [] },
        { key: 'none', label: 'No date', tasks: [] },
      ],
      slots,
    );
    expect(groups.map((g) => g.key)).toEqual([
      OVERDUE,
      '2026-10-28',
      '2026-10-29',
      '2026-10-30',
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
      '2026-11-03',
      'later',
      'none',
    ]);
    expect(groups.filter((g) => g.empty).length).toBe(7);
  });
});

describe('changeChips', () => {
  const names = { list: (id: string) => `List ${id}`, section: (id: string | null) => id ?? '—' };
  const kinds = (cs: { kind: string; text: string; off?: boolean }[]) =>
    cs.map((c) => `${c.kind}:${c.text}${c.off ? ' off' : ''}`);

  it('shows the new day, the priority, a tag swapped', () => {
    const t = task('a', { start: due('2026-10-29'), tags: ['home', 'x'] });
    const changes = {
      ...dayChanges(t, '2026-10-30'),
      priority: 3,
      tags: ['work', 'x'],
    };
    const out = kinds(changeChips(t, changes, today, names));
    expect(out).toHaveLength(4);
    expect(out[0]).toMatch(/^day:/);
    expect(out.slice(1)).toEqual(['priority:High', 'tag:work', 'tag:home off']);
  });

  it('shows no date, This Evening off, a section and a list', () => {
    const t = task('a', { start: due(today), evening: true });
    const out = kinds(
      changeChips(
        t,
        { start: null, deadline: null, evening: false, section: 's1' },
        today,
        names,
        'b',
      ),
    );
    expect(out).toEqual(['day:No date', 'evening:This Evening off', 'section:s1', 'list:List b']);
  });

  it('shows pinned, and unpinned struck through (bgjdvmPv)', () => {
    const t = task('a');
    expect(kinds(changeChips(t, { pinnedAt: '2026-10-29T12:00:00Z' }, today, names))).toEqual([
      'pin:Pinned',
    ]);
    const pinned = task('b', { pinnedAt: '2026-10-29T12:00:00Z' });
    expect(kinds(changeChips(pinned, { pinnedAt: null, section: 's1' }, today, names))).toEqual([
      'section:s1',
      'pin:Pinned off',
    ]);
    expect(changeChips(pinned, { pinnedAt: '2026-10-29T13:00:00Z' }, today, names)).toEqual([]);
  });

  it('shows a past start moved to today', () => {
    const past = task('b', { start: due('2026-10-20') });
    expect(kinds(changeChips(past, dayChanges(past, today), today, names))).toEqual(['day:Today']);
  });

  it('shows nothing for a new place alone, or a date that stays', () => {
    const t = task('a', { start: due('2026-10-29') });
    expect(changeChips(t, { order: 'b' }, today, names)).toEqual([]);
    expect(changeChips(t, dayChanges(t, '2026-10-29'), today, names)).toEqual([]);
    expect(changeChips(t, {}, today, names, 'a')).toEqual([]);
  });
});
