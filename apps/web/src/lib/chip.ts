/**
 * The task details' chips: what's set on a task (date, list, priority, tags, assignee) as small
 * grey pills under its content; a tap edits it. Touch screens get bigger ones.
 */
export const chip = (touch = false) =>
  [
    'bg-fill-quiet text-foreground hover:bg-accent hover:text-foreground inline-flex max-w-full min-w-0 shrink-0 items-center gap-1.5 rounded-pill font-normal shadow-none [&_svg]:size-3.5',
    // (Touch: what doesn't fit the card's width, the When chip at a big font size, wraps inside
    // the chip instead of running out of it: sxMMh4jY.)
    touch ? 'h-auto min-h-8 flex-wrap px-3 py-1 text-sm whitespace-normal' : 'h-6 px-2.5 text-xs',
  ].join(' ');
