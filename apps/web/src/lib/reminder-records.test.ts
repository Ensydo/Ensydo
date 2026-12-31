import { reminderTimeline, type ItemFields, type LocalRecord } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { sameReminderTimes, withReminders } from './reminder-records';

const task = (id: string, fields: Partial<ItemFields> = {}, spaceId = 'list') =>
  ({
    id,
    spaceId,
    payload: {
      type: 'item',
      t: '1',
      fields: { title: id, body: '', start: { date: '2026-12-01', time: null }, ...fields },
    },
  }) as unknown as LocalRecord;

describe('sameReminderTimes', () => {
  const a = task('a');
  const b = task('b');
  it('holds for the same records, and for a title or description written anew', () => {
    expect(sameReminderTimes([a, b], [a, b])).toBe(true);
    expect(sameReminderTimes([a, b], [a, task('b', { body: 'More', title: 'B' })])).toBe(true);
    expect(sameReminderTimes([], [])).toBe(true);
  });
  it('not for anything else of a task, nor for others or fewer of them', () => {
    const changes: Partial<ItemFields>[] = [
      { start: { date: '2026-12-02', time: null } },
      { start: { date: '2026-12-01', time: '09:00' } },
      { reminders: [0] },
      { snoozedUntil: '2026-12-03T09:00:00Z' },
      { completedAt: '2026-12-01T09:00:00Z' },
    ] as Partial<ItemFields>[];
    for (const c of changes) {
      expect(sameReminderTimes([a, b], [a, task('b', c)]), JSON.stringify(c)).toBe(false);
      expect(sameReminderTimes([a, task('b', c)], [a, b]), JSON.stringify(c)).toBe(false);
    }
    expect(sameReminderTimes([a, b], [a])).toBe(false);
    expect(sameReminderTimes([a, b], [b, a])).toBe(false);
    expect(sameReminderTimes([a], [task('a', {}, 'other')])).toBe(false);
  });
  it('not for a changed record of another kind (a habit’s log, a reminder seen)', () => {
    const seen = (at: string) =>
      ({
        id: 's',
        spaceId: 'me',
        payload: { type: 'reminderSeen', fields: { at } },
      }) as unknown as LocalRecord;
    expect(sameReminderTimes([seen('1')], [seen('1')])).toBe(false);
  });
});

describe('withReminders', () => {
  it('leaves out dated tasks without a reminder, and no reminder of the timeline (kqIAHkga)', () => {
    const start = { date: '2026-12-01', time: '09:00' };
    const records = [
      task('plain'),
      task('emptied', { start, reminders: [], deadlineReminders: [], snoozedUntil: null }),
      task('starts', { start, reminders: [0] }),
      task('due', { start: null, deadline: start, deadlineReminders: [0] }),
      task('snoozed', { snoozedUntil: '2026-12-01T12:00:00Z' }),
      { id: 's', spaceId: 'me', payload: { type: 'reminderSeen', fields: {} } },
      { id: 'unread', spaceId: 'list', payload: null },
    ] as unknown as LocalRecord[];
    const kept = withReminders(records);
    expect(kept.map((r) => r.id)).toEqual(['starts', 'due', 'snoozed', 's', 'unread']);
    const now = Date.parse('2026-12-01T10:00:00Z');
    const rows = (r: LocalRecord[]) => reminderTimeline(r, now - 2e8, now + 2e8, now);
    expect(new Set(rows(kept).map((e) => e.id))).toEqual(new Set(['starts', 'due', 'snoozed']));
    expect(rows(kept)).toEqual(rows(records));
    // None in a list this user may only look at (TZUZD20X).
    const seen = new Set(['list']);
    expect(reminderTimeline(kept, now - 2e8, now + 2e8, now, undefined, seen)).toEqual([]);
  });
});
