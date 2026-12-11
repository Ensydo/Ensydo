import { describe, expect, it } from 'vitest';
import { navBands, navItemAt, type NavLine } from './nav-bands';

const item = (id: string, left = 0, right = 300) => ({ id, left, right });
/** A card: two places side by side, a place, a list, the five tools in a row (60 px each) */
const lines: NavLine[] = [
  {
    top: 600,
    bottom: 656,
    items: [
      item('tasks', 0, 60),
      item('habits', 60, 120),
      item('calendar', 120, 180),
      item('updates', 180, 240),
      item('history', 240, 300),
    ],
  },
  { top: 500, bottom: 544, items: [item('place:inbox')] },
  { top: 544, bottom: 588, items: [item('list:groceries')] },
  { top: 400, bottom: 456, items: [item('place:today', 0, 150), item('place:upcoming', 150, 300)] },
];

describe('navBands', () => {
  it('sorts the lines and meets halfway between neighbours', () => {
    const bands = navBands(lines);
    expect(bands.map((b) => b.items[0]!.id)).toEqual([
      'place:today',
      'place:inbox',
      'list:groceries',
      'tasks',
    ]);
    expect(bands[0]!.top).toBe(376);
    expect(bands[0]!.bottom).toBe(478);
    expect(bands[2]!.bottom).toBe(594);
    expect(bands[3]!.bottom).toBe(662);
  });
});

describe('navItemAt', () => {
  it('takes a single item across the whole screen width', () => {
    expect(navItemAt(lines, 380, 520)).toBe('place:inbox');
    expect(navItemAt(lines, -10, 570)).toBe('list:groceries');
  });
  it('picks a row item by where the finger is across', () => {
    expect(navItemAt(lines, 90, 630)).toBe('habits');
    expect(navItemAt(lines, 299, 630)).toBe('history');
    // Beside the row: the nearest end.
    expect(navItemAt(lines, 360, 630)).toBe('history');
    expect(navItemAt(lines, 270, 420)).toBe('place:upcoming');
    expect(navItemAt(lines, 20, 420)).toBe('place:today');
  });
  it('is nothing above the card or below the last line', () => {
    expect(navItemAt(lines, 100, 300)).toBeNull();
    expect(navItemAt(lines, 100, 700)).toBeNull();
    expect(navItemAt([], 0, 0)).toBeNull();
  });
});
