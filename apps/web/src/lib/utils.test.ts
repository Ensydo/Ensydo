import { expect, test } from 'vitest';
import { cn } from './utils.js';

test('our token names merge like Tailwind’s own (77iSbruv)', () => {
  // The later padding wins, whichever of the two is ours
  expect(cn('pb-4', 'pb-safe-bottom')).toBe('pb-safe-bottom');
  expect(cn('pb-safe-or-4', 'pb-0')).toBe('pb-0');
  expect(cn('p-4', 'pb-safe-5')).toBe('p-4 pb-safe-5');
  expect(cn('ps-4 pe-4', 'ps-view-start pe-view-bar-end-room')).toBe(
    'ps-view-start pe-view-bar-end-room',
  );
  expect(cn('max-sm:pb-2', 'max-sm:pb-nav-room')).toBe('max-sm:pb-nav-room');
  expect(cn('rounded-md', 'rounded-inherit')).toBe('rounded-inherit');
});

test('a named measure replaces the size it is for, and a width is no colour', () => {
  expect(cn('max-h-(--anchor)', 'max-h-menu')).toBe('max-h-menu');
  expect(cn('size-4 rounded-check', 'size-tick rounded-tick')).toBe('size-tick rounded-tick');
  expect(cn('text-xs text-foreground', 'text-initials')).toBe('text-foreground text-initials');
  expect(cn('leading-4', 'leading-event')).toBe('leading-event');
  expect(cn('border border-mark', 'border-current')).toBe('border-mark border-current');
  expect(cn('ring-2 ring-mark', 'ring-warning')).toBe('ring-mark ring-warning');
});
