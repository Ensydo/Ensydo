<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Rows3 from '@lucide/svelte/icons/rows-3';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import { MOTION, reducedMotion } from '#lib/motion.svelte.js';
  import { fadeFollow } from '#lib/mobile-nav/fade-follow.js';
  import { feedback, type Entry } from '#lib/feedback.svelte.js';
  import { m } from '#lib/i18n.js';
  import { colorText } from '#lib/lists.js';
  import type { List } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';
  import ListIcon from './ListIcon.svelte';
  import TimeLeft from './TimeLeft.svelte';

  /**
   * Phones: Undo and notes on a card of their own right above the nav bar, as far over it as +
   * (--plus-lift), on the islands' material (ScOtX8Qb;
   * before, a shelf inside the pill cut almost every message off).
   * - Something with Undo: a compact card at the bar's left end, as tall as + and level with it: Undo
   *   first, an arrow with a ring running down its time, concentric with the card's round end; then
   *   the entry's word (`short`, else its message) with a muted line under it where the word leaves
   *   something out (`line`, or `detail`); where a moved task went, if not in sight, Follow at its
   *   right end: that list's icon and a ›, in its colour (its name only for screen readers). It
   *   grows with its words up to + (which floats above the pill's right end, eL4NR16K).
   * - A note: a card from the pill's left end to +, its words on up to two lines, its one action
   *   as a word button.
   * Sizes follow the bar's (--plus-size, +'s). A finger on it holds its time. With
   * a note's action beside Undo (a subtask moved to another section: Make it a task) it takes the
   * note's width, so the word keeps its room. A move to another section of the list on screen:
   * Follow shows a section's mark, and the section's name is the line.
   */
  let {
    entry,
    follow = null,
    section = false,
    hidden = false,
    onfollow,
  }: {
    entry: Entry | null;
    /** The list a moved task went to, when it's not the one on screen */
    follow?: { list: List; name: string } | null;
    /** `follow` is a section of the list on screen (`name` is the section's) */
    section?: boolean;
    /** A menu's card is over the bar */
    hidden?: boolean;
    onfollow: () => void;
  } = $props();

  /** What it shows: the entry, kept while it goes */
  let last = $state<Entry | null>(null);
  $effect.pre(() => {
    if (entry) last = entry;
  });

  /** It pops in a little smaller from its corner and fades; going, the same way back */
  const pop = {
    preset: {
      away: { ...REST, opacity: 0, sx: 0.92, sy: 0.92 },
      get inMs() {
        return reducedMotion() ? 0 : MOTION.pop;
      },
      get outMs() {
        return reducedMotion() ? 0 : MOTION.popOut;
      },
      curve: CURVES.out,
      outCurve: CURVES.out,
    },
    reduced: false,
  };
  const hold = (on: boolean) => feedback.hold('touch', on);
  /** The button's size: the ring around it follows it */
  let undoSize = $state(0);
</script>

{#if entry && last}
  {@const e = last}
  {@const wide = !e.undo || !!e.action}
  {@const line = e.line ?? (e.undo && section && follow?.name ? follow.name : null)}
  <!-- (Its box takes the 12 px gap over the bar too: what makes room for it above the list's
       last row, lib/glass.ts, measures it so.) -->
  <!-- svelte-ignore a11y_no_static_element_interactions (a finger on it only holds its time) -->
  <div
    data-reduce-to-fades
    class={cn(
      'undo-card-box pointer-events-none absolute bottom-full left-0 z-10 flex',
      wide ? 'undo-card-wide origin-bottom' : 'origin-bottom-left',
      hidden && 'opacity-0',
    )}
    inert={hidden || undefined}
    use:fadeFollow={hidden}
    in:motionIn={pop}
    out:motionOut={pop}
    onpointerdown={(ev) => ev.pointerType !== 'mouse' && hold(true)}
    onpointerup={() => hold(false)}
    onpointercancel={() => hold(false)}
    onpointerleave={() => hold(false)}
    data-feedback
    data-testid="undo-dock"
    data-entry={e.id}
  >
    <div
      class={cn(
        'undo-card island-surface flex min-w-0 items-center',
        e.undo ? 'undo-card-undo' : 'undo-card-note',
        wide && 'flex-1',
        e.undo && (follow || e.action) && 'undo-card-end',
        !hidden && 'pointer-events-auto',
      )}
    >
      {#key e.id}
        {#if e.undo}
          <button
            type="button"
            class="undo-card-button relative flex shrink-0 items-center justify-center rounded-full"
            aria-label={m.action_undo()}
            onclick={() => feedback.undo(e.id)}
            bind:clientWidth={undoSize}
            data-testid="undo"
          >
            <span class="text-foreground pointer-events-none absolute inset-0">
              <TimeLeft
                shape="ring"
                size={undoSize || 44}
                duration={e.duration}
                elapsed={feedback.elapsed(e)}
                held={feedback.holds.size > 0}
              />
            </span>
            <Undo2 class="size-5" />
          </button>
          <span
            class={cn('flex min-w-0 flex-col', wide && 'flex-1')}
            in:motionIn={{ preset: preset('fade') }}
          >
            {#if e.short}
              <!-- (The word shows; the whole sentence is what's read out) -->
              <span class="sr-only">{e.message}</span>
              <span class="truncate text-row leading-tight font-semibold" aria-hidden="true"
                >{e.short}</span
              >
            {:else}
              <span class="truncate text-row leading-tight font-semibold">{e.message}</span>
            {/if}
            {#if line}
              <span
                class="text-muted-foreground truncate text-meta leading-snug font-medium"
                aria-hidden="true">{line}</span
              >
            {:else if e.detail}
              <span
                class="text-muted-foreground truncate text-meta leading-snug font-medium"
                data-testid="undo-detail">{e.detail}</span
              >
            {/if}
          </span>
        {:else}
          <Check class="text-muted-foreground ms-1.5 size-4.5 shrink-0" />
          <span class="flex min-w-0 flex-1 flex-col" in:motionIn={{ preset: preset('fade') }}>
            <span class="line-clamp-2 text-row leading-tight font-semibold">{e.message}</span>
            {#if e.detail}
              <span
                class="text-muted-foreground line-clamp-2 text-meta font-medium"
                data-testid="undo-detail">{e.detail}</span
              >
            {/if}
          </span>
        {/if}
        {#if e.action}
          <button
            type="button"
            class="undo-card-word text-primary-text flex min-w-0 shrink items-center rounded-full text-row font-semibold"
            onclick={() => feedback.act(e.id)}
            data-testid="feedback-action"><span class="truncate">{e.action.label}</span></button
          >
        {/if}
        {#if e.undo && follow}
          <button
            type="button"
            class={cn(
              'undo-card-follow flex shrink-0 items-center gap-1 rounded-full bg-current/14',
              follow.list.color ? colorText(follow.list.color) : 'text-primary-text',
            )}
            aria-label={m.undo_show_in({ list: follow.name || m.untitled() })}
            onclick={onfollow}
            data-testid="undo-show"
          >
            {#if section}
              <Rows3 class="size-5 shrink-0" />
            {:else}
              <ListIcon list={follow.list} class="size-5 shrink-0" />
            {/if}
            <ChevronRight class="size-4.5 shrink-0 opacity-70" />
          </button>
        {/if}
      {/key}
    </div>
  </div>
{/if}

<style>
  /* The bar's measures (MobileNav): --plus-size +'s, which floats --plus-lift above the pill's
     right end (eL4NR16K), --plus-gap the room between things. The card is as tall as + and level
     with it (UZpXrSHT; before, the pill's height, taller than +). An 8 px rim; the buttons inside
     are round and concentric with the card's ends. The card stays left of +, and of the list's
     scroll button (JumpMenu: 40 px, left of +) while that shows. */
  .undo-card-box {
    --card-h: var(--plus-size, 60px);
    --rim: 8px;
    --clear: calc(var(--plus-size, 60px) + var(--plus-gap, 12px));
    padding-bottom: var(--plus-lift, 13px);
  }
  :global(html[data-islands][data-glass-phone][data-jump-shown]) .undo-card-box {
    --clear: calc(var(--plus-size, 60px) + 40px + 2 * var(--plus-gap, 12px));
  }
  .undo-card-box:not(.undo-card-wide) {
    max-width: calc(100% - var(--clear));
  }
  .undo-card-wide {
    right: var(--clear);
  }
  /* (Tasks picked: the batch bar hides +, the card may reach the pill's right end; the scroll
     button's rule above still wins while that shows) */
  :global(nav[data-batch-bar]) .undo-card-box {
    --clear: 0px;
  }
  .undo-card {
    border-radius: calc(var(--card-h) / 2);
    padding: var(--rim);
  }
  /* +'s height, two lines of words too (20 + 18 px fit in the button's 44); with large fonts
     the words make it taller rather than spill out */
  .undo-card-undo {
    min-height: var(--card-h);
    gap: 12px;
    padding-right: calc(var(--rim) + 12px);
  }
  .undo-card-undo.undo-card-end {
    padding-right: var(--rim);
  }
  .undo-card-note {
    min-height: var(--card-h);
    gap: 10px;
    padding-left: calc(var(--rim) + 6px);
    padding-right: var(--rim);
  }
  .undo-card-note > :global(:last-child:not(button)) {
    padding-right: 12px;
  }
  .undo-card-button,
  .undo-card-follow,
  .undo-card-word {
    height: calc(var(--card-h) - 2 * var(--rim));
  }
  .undo-card-button {
    width: calc(var(--card-h) - 2 * var(--rim));
    background: color-mix(in oklab, var(--foreground) 5%, var(--island-bg, var(--popover)));
  }
  :global(.dark) .undo-card-button {
    background: color-mix(in oklab, var(--foreground) 10%, var(--island-bg, var(--popover)));
  }
  .undo-card-follow {
    padding: 0 10px 0 14px;
  }
  .undo-card-word {
    padding: 0 14px;
  }
</style>
