<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { withTaps } from '#lib/habit-taps.svelte.js';
  import Check from '@lucide/svelte/icons/check';
  import { dayProgress } from '@ensydo/kernel';
  import { colorText } from '#lib/lists.js';
  import { tapChange } from '#lib/routine-view.js';
  import type { Habit } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';
  import { RoutineCircle } from '#lib/components/ui/routine-circle/index.js';
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  /**
   * Checks a habit off for today: a circle wherever habits show (a task's box is square, so habits
   * read as "every day" beside them), in the habit's colour (the parent's text colour), with a faint
   * check on hover until it's filled. Checking it bounces it like a task's checkbox (layout.css
   * `done-pop`; a `ring` only fills, as on Android). Count habits fill up with each tap (a pie in the circle) and start over after the
   * goal; the large one (a habit's details) says "3/8" in it, the others show the count beside it.
   * `sm`: about as big as a task's checkbox (rows beside tasks), `md`: a habit's card.
   * Routines (4hmBGNL8): amounts fill it by fraction too ("12 / 20 pages"); Avoid's ring logs a
   * slip (asked first: HabitUi.tap) and fills calm orange with the day's slips. A touch long press
   * opens the day's Add sheet (`onhold`; from Today's circles the details). `ring`: Today's circles,
   * a ring that fills round the routine's icon (`children`; RoutineCircle). What a tap does is the
   * caller's (`ontap`, HabitUi.tap).
   */
  let {
    habit,
    today,
    ontap,
    onhold,
    size = 'md',
    children,
    state: said,
  }: {
    habit: Habit;
    today: string;
    /** A tap; false when it only asked (a slip, who did it): no bounce then */
    ontap: () => boolean | void;
    /** A long press (touch): the day's Add sheet, or the details */
    onhold?: () => void;
    size?: 'sm' | 'md' | 'lg' | 'ring';
    children?: Snippet;
    /** `ring`: how far it is ("1/3"), for a screen reader; the others show it beside them */
    state?: string;
  } = $props();

  /**
   * As tapped, not as stored: a tap shows in its own frame (RB30etuU), and a quick next tap goes
   * on from it, or it repeats the last tap and is lost (XON6IwJ6). Writes take their turn.
   */
  const shown = $derived(withTaps(habit));
  const day = $derived(dayProgress(shown.data, today));
  const avoid = $derived(shown.routine.kind === 'avoid');
  const p = $derived({ count: day.amount, target: day.need });
  const done = $derived(!avoid && day.fraction >= 1);
  const counting = $derived(avoid || day.need > 1 || shown.routine.amount.unit !== 'times');
  /** Avoid's slips: calm orange, whatever the routine's colour */
  const slipped = $derived(avoid && day.amount > 0);
  /** Just checked off: bounces until its animation ends. */
  let popping = $state(false);

  const HOLD_MS = 450;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let start: { x: number; y: number } | null = null;
  /** The long press went off: the click that ends it doesn't tap */
  let held = false;
  const stop = () => {
    clearTimeout(timer);
    start = null;
  };

  /** What the button is and does, in either look */
  const button = $derived({
    role: counting ? undefined : 'checkbox',
    'aria-label': avoid
      ? m.routine_card_slip_log_for({ name: habit.name })
      : counting
        ? m.habit_add_one({ name: habit.name })
        : m.habit_check({ name: habit.name }),
    'aria-checked': counting ? undefined : done,
    'data-testid': 'habit-check',
    'data-done': done || undefined,
    'data-amount': day.amount,
    'data-popping': popping || undefined,
    onclick: (e: MouseEvent) => {
      e.stopPropagation();
      if (held) {
        held = false;
        return;
      }
      const completes = !avoid && tapChange(shown, today).count >= p.target;
      popping = ontap() !== false && completes && size !== 'ring';
    },
    onkeydown: (e: KeyboardEvent) => {
      // Like a checkbox, Space toggles it (the click), not Enter.
      if (!counting && e.key === 'Enter') e.preventDefault();
    },
    onpointerdown: (e: PointerEvent) => {
      held = false;
      if (!onhold || e.pointerType === 'mouse' || e.button !== 0) return;
      start = { x: e.clientX, y: e.clientY };
      timer = setTimeout(() => {
        held = true;
        start = null;
        onhold();
      }, HOLD_MS);
    },
    onpointermove: (e: PointerEvent) => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) stop();
    },
    onpointerup: stop,
    onpointercancel: stop,
    oncontextmenu: (e: MouseEvent) => {
      // The browser's own long press
      if (onhold) e.preventDefault();
    },
    onanimationend: () => (popping = false),
    'aria-description': said || undefined,
  } satisfies HTMLButtonAttributes & Record<`data-${string}` | 'aria-description', unknown>);
</script>

{#if size === 'ring' && children}
  <RoutineCircle
    {...button}
    fraction={day.fraction}
    {done}
    class={slipped ? colorText('orange') : undefined}
    {children}
  />
{:else}
  <!-- A list row's check is a mark sized to the row's text (as ROW_CHECKBOX, lib/checkbox.ts), which
       follows the width; its tap area (after:) is larger. -->
  <!-- eslint-disable ensydo-style/control-sizes -->
  <button
    type="button"
    class={cn(
      'tint-mark focus-ring relative flex shrink-0 items-center justify-center border-current transition-colors',
      // A circle everywhere: habits read as "every day" beside the square boxes of tasks.
      'rounded-full',
      // sm: a list row's, about as big as the task boxes beside it (OopbJ46E): a circle reads
      // smaller than a square of its size, so 2 px wider than ROW_CHECKBOX's box (18 px, phones
      // 21), and centred on the same spot (-mx-px).
      size === 'sm'
        ? 'size-[1.125rem] max-md:size-[1.3125rem] -mx-px border-2 after:absolute after:-inset-2'
        : size === 'md'
          ? 'size-7 border-2 after:absolute after:-inset-2'
          : 'size-14 border-[2.5px]',
      done ? 'bg-current' : 'group/habit hover:bg-current/10',
      slipped && colorText('orange'),
    )}
    style={counting && !done && day.fraction > 0
      ? `background: conic-gradient(color-mix(in oklab, currentColor ${slipped ? 45 : 30}%, transparent) ${day.fraction * 360}deg, transparent 0)`
      : undefined}
    {...button}
  >
    {#if done}
      <Check
        class={cn(
          'text-tint-on',
          size === 'sm' ? 'size-3 max-md:size-3.5' : size === 'md' ? 'size-4.5' : 'size-8',
        )}
        aria-hidden="true"
      />
    {:else if counting && size === 'lg'}
      <span class={cn('text-foreground text-sm font-semibold tabular-nums')}
        >{avoid ? p.count || '' : `${p.count}/${p.target}`}</span
      >
    {:else if slipped && size !== 'sm'}
      <span class="text-foreground text-xs font-semibold tabular-nums">{p.count}</span>
    {:else if !avoid}
      <!-- The ghost of the check it gets, on hover only (always shown, it read as half-checked). -->
      <Check
        class={cn(
          'opacity-0 transition-opacity group-hover/habit:opacity-25',
          size === 'sm' ? 'size-3 max-md:size-3.5' : size === 'md' ? 'size-4.5' : 'size-8',
        )}
        strokeWidth={3}
        aria-hidden="true"
      />
    {/if}
  </button>
  <!-- eslint-enable ensydo-style/control-sizes -->
{/if}
