import { describe, expect, it } from 'vitest';
import { autoTagColor, listIcon } from './lists';

describe('list icons', () => {
  it('reads emoji and Lucide icons, else the default ones', () => {
    expect(listIcon({ icon: 'emoji:🎉', inbox: false })).toEqual({ kind: 'emoji', emoji: '🎉' });
    expect(listIcon({ icon: 'lucide:shopping-cart', inbox: false })).toEqual({
      kind: 'lucide',
      name: 'shopping-cart',
    });
    expect(listIcon({ icon: 'lucide:<script>', inbox: false })).toEqual({
      kind: 'lucide',
      name: 'list',
    });
    // A bare Lucide name, as "Personal" areas got in 0.639.0
    expect(listIcon({ icon: 'house', inbox: false })).toEqual({ kind: 'lucide', name: 'house' });
    expect(listIcon({ icon: null, inbox: true })).toEqual({ kind: 'lucide', name: 'inbox' });
    expect(listIcon({ icon: 'emoji:🎉', inbox: true })).toEqual({ kind: 'lucide', name: 'inbox' });
  });
});

describe('autoTagColor', () => {
  it('is stable per name, never gray, and spreads names over the palette', () => {
    expect(autoTagColor('work')).toBe(autoTagColor('work'));
    const names = ['work', 'home', 'errands', 'call', 'read', 'buy', 'idea', 'waiting', 'later'];
    const colors = new Set(names.map(autoTagColor));
    expect(colors.has('gray')).toBe(false);
    expect(colors.size).toBeGreaterThan(3);
  });
});
