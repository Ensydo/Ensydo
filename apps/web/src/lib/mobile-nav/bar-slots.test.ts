import { describe, expect, it } from 'vitest';
import { placesOf, SLOT_COUNT, withSlot } from './bar-slots.svelte.js';

describe('bar slots (eL4NR16K: four places)', () => {
  it('opens Inbox · Today · Search · Routines by default', () => {
    expect(SLOT_COUNT).toBe(4);
    expect(placesOf(['inbox', 'today'])).toEqual(['inbox', 'today', 'search', 'habits']);
  });

  it('gives a bar stored with three places Routines as its fourth', () => {
    expect(placesOf(['today', 'calendar', 'search'])).toEqual([
      'today',
      'calendar',
      'search',
      'habits',
    ]);
  });

  it('gives the fourth another default when Routines is in the bar already', () => {
    expect(placesOf(['habits', 'calendar', 'search'])).toEqual([
      'habits',
      'calendar',
      'search',
      'inbox',
    ]);
  });

  it('picks for the fourth place, swapping with the place that held it', () => {
    expect(withSlot(['inbox', 'today'], 3, 'today')).toEqual([
      'inbox',
      'habits',
      'search',
      'today',
    ]);
  });
});
