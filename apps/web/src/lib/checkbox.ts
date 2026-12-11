/**
 * Task and checklist checkboxes: an open one a thin outline, no fill (priority colours the line,
 * see priority.ts), a done one filled grey: what's finished stays quiet, the accent is for what's
 * open (Task Look Workbench, /dev/list-look). The line
 * is an inset ring of 1.5 px, not a border: a border's width snaps to whole device pixels (1.5 px
 * drew as 1 at 100 % and 125 %), a ring's doesn't. Its hit area (the box's ::after) stays as it
 * was with the 2 px border: from inside a border it reached 2 px less far, and wider it covered the
 * title's first pixels (clicks there ticked the box). Its corners 32 % of its size (about 5 px on
 * a 16 px box), so every box has one shape: with a fixed radius a row's box read rounder than the
 * bigger ones in an open task on phones (20 px, checklist 19). Full class names, so Tailwind finds
 * them.
 */
export const TASK_CHECKBOX = [
  'rounded-[32%] border-0 inset-ring-[1.5px] inset-ring-foreground/30 bg-transparent dark:bg-transparent [&_svg]:size-3',
  'after:-inset-x-[10px] after:-inset-y-[6px]',
  'data-checked:inset-ring-transparent data-checked:bg-muted-foreground/55 dark:data-checked:bg-muted-foreground/55 data-checked:text-background',
].join(' ');

/** A note's mark (NoteMark), drawn in the unchecked box's colours: its outline and lines in the
 * box's line colour, no fill */
export const NOTE_MARK = 'text-foreground/30 fill-transparent';

/**
 * A row's checkbox on its title's first line: centred on the capitals, not the line box (centred
 * on the line it sat on the x-height, a pixel low next to the title, 2JQpCDgf)
 */
/** A list row's box on phones: 19 px, its hit area 39 × 35 (was 16 and 36 × 28); desktops keep TASK_CHECKBOX's. After TASK_CHECKBOX in `cn`. */
export const ROW_CHECKBOX =
  'max-md:size-[1.1875rem] max-md:[&_svg]:size-3.5 max-md:after:-inset-y-[8px]';
/** A note's mark in a list row: as big as ROW_CHECKBOX's box */
export const ROW_NOTE_MARK = 'max-md:size-[1.1875rem]';

export const ROW_CHECK_LINE =
  'flex h-(--line) shrink-0 -translate-y-[0.5px] items-center md:-translate-y-px';

/** A won't-do task's title: struck through, faintly (the text is muted as a done one's) */
export const WONTDO_TITLE = 'line-through decoration-muted-foreground/60';
