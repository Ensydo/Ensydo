import { describe, expect, it, vi } from 'vitest';
import CalendarCheck from '@lucide/svelte/icons/calendar-check';
import Moon from '@lucide/svelte/icons/moon';
import { EVENING, OVERDUE } from './arrange';
import { groupLook } from './group-look';

vi.mock('./app.svelte', () => ({ app: { tagColor: () => null } }));

const TODAY = '2026-12-02';
const MUTED = 'text-muted-foreground';

describe('a group’s icon (I5wEEUt3)', () => {
  it('Today’s own day has the view’s icon, quiet', () => {
    expect(groupLook(TODAY, 'Today', TODAY, 'today')).toMatchObject({
      icon: CalendarCheck,
      iconClass: MUTED,
    });
  });
  it('a day elsewhere has none, and only its date', () => {
    expect(groupLook(TODAY, 'Today', TODAY, 'upcoming').icon).toBeUndefined();
    const other = groupLook('2026-12-03', 'Tomorrow', TODAY, 'today');
    expect(other.icon).toBeUndefined();
    expect(other.hint).toBeTruthy();
  });
  it('this evening’s is quiet too, Overdue’s stays red', () => {
    expect(groupLook(EVENING, 'This Evening', TODAY, 'today')).toEqual({
      icon: Moon,
      iconClass: MUTED,
    });
    expect(groupLook(OVERDUE, 'Overdue', TODAY, 'today').iconClass).toBe('text-destructive');
  });
});
