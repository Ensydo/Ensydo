import { describe, expect, it } from 'vitest';
import { arrangeToday, EVENING } from './arrange';
import { eveningCleared, isEvening, splitEvening } from '@ensydo/kernel';
import type { Task } from './tasks';

const today = '2026-10-18';
const t = (id: string, date: string | null, evening = false) =>
  ({
    id,
    evening,
    start: date ? { date, time: null } : null,
    listId: 'a',
    order: id,
    pinnedAt: null,
    priority: 0,
    tags: [],
    title: id,
  }) as unknown as Task;

describe('This Evening', () => {
  it('counts only while the task starts today', () => {
    expect(isEvening(t('a', today, true), today)).toBe(true);
    expect(isEvening(t('a', today), today)).toBe(false);
    expect(isEvening(t('a', '2026-10-17', true), today)).toBe(false);
    expect(isEvening(t('a', null, true), today)).toBe(false);
  });

  it('splits Today into the day and the evening, keeping the order', () => {
    const { day, evening } = splitEvening(
      [t('1', today), t('2', today, true), t('3', '2026-10-01', true), t('4', today, true)],
      today,
    );
    expect(day.map((x) => x.id)).toEqual(['1', '3']);
    expect(evening.map((x) => x.id)).toEqual(['2', '4']);
  });

  it('arranges the evening as a last group, only when there is one', () => {
    const config = { group: 'none', sort: 'manual', dir: 'asc' } as const;
    const ctx = { lists: [], today };
    const groups = arrangeToday([t('1', today), t('2', today, true)], config, ctx);
    expect(groups.map((g) => [g.key, g.tasks.map((x) => x.id)])).toEqual([
      ['all', ['1']],
      [EVENING, ['2']],
    ]);
    expect(arrangeToday([t('1', today)], config, ctx).map((g) => g.key)).toEqual(['all']);
  });

  it('is cleared when the date moves or goes, not when it stays', () => {
    const task = t('a', today, true);
    expect(eveningCleared(task, { start: { date: '2026-10-19' } })).toEqual({ evening: false });
    expect(eveningCleared(task, { start: null })).toEqual({ evening: false });
    expect(eveningCleared(task, { start: { date: today } })).toEqual({});
    expect(eveningCleared(task, { title: 'x' } as never)).toEqual({});
    expect(eveningCleared(task, { start: { date: '2026-10-19' }, evening: true })).toEqual({});
    expect(eveningCleared(t('b', today), { start: { date: '2026-10-19' } })).toEqual({});
  });
});
