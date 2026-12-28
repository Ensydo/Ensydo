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
