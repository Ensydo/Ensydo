import { cn } from './utils.js';

/**
 * The task details' chips: what's set on a task (date, list, priority, tags, assignee) as small
 * grey pills under its content; a tap edits it. Touch screens get bigger ones.
 * `lit`: in the accent's tint, something on it is new (comments).
 */
export const chip = (touch = false, lit = false) =>
  [
    'bg-fill-quiet text-foreground hover:bg-accent hover:text-foreground inline-flex max-w-full min-w-0 shrink-0 items-center gap-1.5 rounded-pill font-normal shadow-none [&_svg]:size-3.5',
    // (Touch: what doesn't fit the card's width, the When chip at a big font size, wraps inside
    // the chip instead of running out of it: sxMMh4jY.)
    touch ? 'h-auto min-h-8 flex-wrap px-3 py-1 text-sm whitespace-normal' : 'h-6 px-2.5 text-xs',
    lit && 'bg-primary/12 text-primary-text hover:bg-primary/18 hover:text-primary-text',
  ]
    .filter(Boolean)
    .join(' ');

/**
 * How a chip that's pressed looks: `plain` has no ground until it's on (the filter bar), `fill`
 * a quiet one (a row of choices), `ring` that and a ring when on (a filter's editor); `set` is
 * the task details' chip; `token` a chosen filter in the header, on while it's there;
 * `tag` a small one in the state's colour when on; `person` someone's face and name (`-off`: taken
 * away again)
 */
export type ChipLook =
  'plain' | 'fill' | 'ring' | 'set' | 'token' | 'tag' | 'person' | 'person-off';

const ON = 'bg-accent text-foreground';
const TOKEN =
  'bg-accent text-foreground hover:bg-accent/70 focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-pill';

/** The classes of the ui component Chip */
export function chipLook(look: ChipLook, touch: boolean, on = false): string {
  if (look === 'token') return cn(TOKEN, touch ? 'h-8 px-3 text-sm' : 'h-6 px-2.5 text-xs');
  if (look === 'set') return cn(chip(touch), 'focus-ring');
  if (look === 'tag')
    return cn(
      'rounded-pill px-2 py-0.5 text-xs',
      on
        ? 'bg-state text-state-foreground'
        : 'bg-fill-quiet text-muted-foreground hover:text-foreground',
    );
  if (look === 'person' || look === 'person-off')
    return cn(
      'flex max-w-full items-center gap-1.5 rounded-pill py-1 ps-1 pe-3 text-sm',
      on ? 'bg-state/5 ring-state ring-mark ring-inset' : 'bg-fill-quiet hover:bg-accent',
      look === 'person-off' && 'text-muted-foreground line-through',
    );
  return cn(
    chip(touch),
    'focus-ring cursor-pointer',
    look === 'plain' && (on ? ON : 'text-muted-foreground bg-transparent'),
    look === 'fill' && ['whitespace-nowrap', on ? ON : 'text-muted-foreground bg-fill-quiet'],
    look === 'ring' && on && `${ON} ring-foreground/25 ring-1`,
  );
}
