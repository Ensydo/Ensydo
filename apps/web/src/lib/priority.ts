/* eslint-disable ensydo-style/tokens -- a colour palette (data) */
import { m } from './i18n';

/**
 * Priorities, highest first, with their colour: a checkbox's line takes it (no fill), so priority reads at a glance in a long list (full class names,
 * so Tailwind finds them); a note's mark (NoteMark) its lines and outline in it. `held`: the same
 * colour kept under a menu item's highlight, which turns its icons the ink's (TaskMenuBody's flags).
 */
export const PRIORITIES = [
  {
    value: 3,
    label: () => m.priority_high(),
    text: 'text-red-500',
    held: 'text-red-500!',
    border: 'inset-ring-red-500',
    fill: '',
    note: 'text-red-500 fill-transparent',
  },
  {
    value: 2,
    label: () => m.priority_medium(),
    text: 'text-amber-500',
    held: 'text-amber-500!',
    border: 'inset-ring-amber-500',
    fill: '',
    note: 'text-amber-500 fill-transparent',
  },
  {
    value: 1,
    label: () => m.priority_low(),
    text: 'text-blue-500',
    held: 'text-blue-500!',
    border: 'inset-ring-blue-500',
    fill: '',
    note: 'text-blue-500 fill-transparent',
  },
  {
    value: 0,
    label: () => m.priority_none(),
    text: 'text-muted-foreground',
    held: 'text-muted-foreground!',
    border: '',
    fill: '',
    note: '',
  },
] as const;

export const priority = (value: number) =>
  PRIORITIES.find((p) => p.value === value) ?? PRIORITIES[3];
