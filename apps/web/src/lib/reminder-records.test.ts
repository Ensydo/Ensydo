import type { ItemFields, LocalRecord } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { sameReminderTimes } from './reminder-records';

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
