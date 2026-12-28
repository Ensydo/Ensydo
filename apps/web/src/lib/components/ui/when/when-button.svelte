<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A button of the When sheet (dates, times, reminders, repeat), by what it's for. `tile`: a
   * quick day (Today, Evening), `day`: a deadline's; `chip`: a property under the calendar, `row`
   * the same on a phone and `clear` its ×; `reading`: what was typed, understood; `length`,
   * `pill`: a duration; `time`, `time-tile`: a suggested time; `today`: back to this month;
   * `choice`, `other`, `add`, `remove`: a reminder's; `segment`, `weekday`, `step`, `line`: a
   * repeat's; `back`, `wipe`, `cancel`: the page's own.
   * `size`: `touch` in a phone's sheet, `dense` the same page beside a mouse. `tone`: a deadline's
   * red, `late` once it's over and something else already says so.
   */
  type Look =
    | 'tile'
    | 'day'
    | 'chip'
    | 'row'
    | 'clear'
    | 'reading'
    | 'length'
    | 'pill'
    | 'time'
    | 'time-tile'
    | 'today'
    | 'choice'
    | 'other'
    | 'add'
    | 'remove'
    | 'segment'
    | 'weekday'
    | 'step'
    | 'line'
    | 'back'
    | 'wipe'
    | 'cancel';
  type Tone = 'red' | 'late';
  /** `touch` counts for `dense` too, which only says what's smaller again */
  type Parts = Partial<Record<'touch' | 'dense' | 'on' | 'off' | Tone, string>> & { base: string };
  let {
    look,
    size = 'mouse',
    on = false,
    tone,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & {
    look: Look;
    size?: 'mouse' | 'touch' | 'dense';
    on?: boolean;
    tone?: Tone | undefined;
    children?: Snippet;
  } = $props();

  const PICKED = 'bg-state text-state-foreground';
  const RED = 'bg-destructive hover:bg-destructive text-white';
  const TILE =
    'hover:bg-accent label-cap flex flex-col items-center rounded-control text-xs font-medium';
  const LOOKS: Record<Look, Parts> = {
    tile: {
      base: `${TILE} h-16 justify-start gap-1 pt-2`,
      touch: 'bg-fill-quiet h-14 min-w-0 justify-center px-0.5 pt-0 text-meta',
      dense: 'h-12 gap-0.5 text-xs',
      on: 'bg-accent ring-state/40 ring-1 ring-inset',
    },
    day: {
      base: `${TILE} h-14 min-w-0 justify-center gap-0.5`,
      touch: 'bg-fill-quiet text-meta',
      dense: 'h-12',
      on: RED,
    },
    chip: {
      base: 'hover:bg-accent label-cap flex h-8 min-w-0 items-center gap-1.5 rounded-pill border px-3 text-meta disabled:pointer-events-none disabled:opacity-50 aria-expanded:border-ring [&_svg]:size-3.5 [&_svg]:shrink-0',
      on: 'bg-accent border-transparent',
      red: 'text-destructive bg-destructive-soft',
      late: 'text-foreground bg-destructive-soft',
    },
    row: {
      base: 'bg-fill-quiet hover:bg-accent flex h-12 w-full min-w-0 items-center gap-2.5 rounded-control ps-3.5 pe-3 text-start text-sm disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
      dense: 'h-9 gap-2 ps-2.5 text-meta [&_svg]:size-3.5',
      on: 'pe-9',
    },
    clear: {
      base: 'text-muted-foreground hover:bg-accent grid size-8 place-items-center rounded-full [&_svg]:size-3.5',
      dense: 'size-6 [&_svg]:size-3',
    },
    reading: {
      base: 'bg-accent text-primary-text flex h-14 w-full items-center gap-2.5 rounded-control px-3.5 font-medium [&_svg]:size-4.5',
      dense: 'h-8 text-meta [&_svg]:size-4',
    },
    // (The picked one keeps its fill under the pointer: the hover's grey under its light text was
    // unreadable in dark mode)
    length: {
      base: 'bg-fill-quiet h-10 rounded-control text-sm tabular-nums',
      dense: 'hover:bg-accent h-7 text-meta',
      on: `${PICKED} hover:bg-state`,
    },
    pill: {
      base: 'hover:bg-accent h-8 rounded-pill border px-3 text-meta tabular-nums',
      on: `${PICKED} border-state hover:bg-state`,
    },
    time: {
      base: 'bg-background shrink-0 rounded-pill border px-3 py-1 text-meta tabular-nums',
      touch: 'bg-fill-quiet border-transparent px-3.5 py-1.5 text-sm',
      on: `${PICKED} border-state`,
      off: 'hover:bg-accent',
    },
    'time-tile': {
      base: 'bg-fill-quiet h-7 shrink-0 rounded-control border border-transparent text-meta tabular-nums',
      touch: 'h-10 text-sm',
      on: `${PICKED} border-state`,
      off: 'hover:bg-accent',
    },
    today: {
      base: 'hover:bg-accent text-muted-foreground flex size-8 items-center justify-center rounded-pill transition-opacity',
      touch: 'size-9',
    },
    choice: {
      base: 'bg-fill-quiet hover:bg-accent h-9 rounded-pill px-3.5 text-meta font-medium disabled:pointer-events-none disabled:opacity-50',
      touch: 'h-9.5 text-sm',
      on: `${PICKED} hover:bg-state`,
      red: RED,
    },
    other: {
      base: 'text-primary-text hover:bg-accent inline-flex h-9 items-center gap-1.5 rounded-control px-2 text-meta font-medium',
      touch: 'h-10 text-sm',
      on: 'bg-accent',
    },
    add: {
      base: `${PICKED} h-9 shrink-0 rounded-control px-4 text-meta font-semibold disabled:opacity-40`,
      touch: 'h-10 text-sm',
      red: 'bg-destructive text-white',
    },
    remove: {
      base: 'text-muted-foreground hover:bg-accent hover:text-foreground grid size-8 shrink-0 place-items-center rounded-full',
      touch: 'size-9',
    },
    segment: {
      base: 'flex h-7 min-w-0 flex-1 items-center justify-center rounded-[calc(var(--radius-control)-2px)] px-1 text-meta font-medium whitespace-nowrap transition-colors aria-checked:bg-state aria-checked:text-state-foreground hover:not-aria-checked:bg-accent',
      touch: 'h-9 text-sm',
    },
    weekday: {
      base: 'bg-fill-quiet aspect-square w-full max-w-8 justify-self-center rounded-full text-meta font-medium transition-colors',
      touch: 'max-w-10 text-sm',
      on: PICKED,
      off: 'hover:bg-accent',
    },
    step: {
      base: 'grid size-8 place-items-center rounded-control disabled:opacity-40 [&_svg]:size-4',
      touch: 'size-10',
    },
    line: {
      base: 'flex min-h-11 items-center gap-3 rounded-control px-3 py-1.5 text-start text-meta',
      touch: 'min-h-12 text-row',
    },
    back: {
      base: 'text-muted-foreground flex h-9 items-center gap-1 rounded-control ps-2.5 pe-3 text-sm font-medium [&_svg]:size-4',
    },
    wipe: {
      base: 'text-destructive h-control rounded-control ps-3.5 pe-1 text-sm font-medium disabled:invisible',
      dense: 'ps-3 text-meta',
    },
    cancel: {
      base: 'text-muted-foreground hover:text-foreground h-control rounded-control px-3 text-meta font-medium',
    },
  };
  const parts = $derived(LOOKS[look]);
  // (A plain suggested time keeps the browser-wide outline, as it always had)
  const ring = $derived(look !== 'time' && 'focus-ring');
</script>

<button
  type="button"
  class={cn(
    ring,
    parts.base,
    size !== 'mouse' && parts.touch,
    size === 'dense' && parts.dense,
    on ? parts.on : parts.off,
    tone && parts[tone],
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
