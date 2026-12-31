<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { TransitionConfig } from 'svelte/transition';
  import { cn } from '#lib/utils.js';
  import { ROW_CHECK_LINE } from '#lib/checkbox.js';
  import { ROW_TITLE } from '#lib/task-title.js';
  import { SPOT_GAP } from '#lib/mobile-nav/add-spots.js';
  import type { dropRoom } from '#lib/drop-room.svelte.js';

  /** One landing spot of the outline: lit, it's where letting go adds */
  type GhostSpot = {
    key: string;
    label: string;
    on: boolean;
    testid: string;
    /** Its share of the width (a CSS length), else it takes what's left */
    basis?: string;
  };

  /**
   * Where a task dragged into the list would go (dropRoom): an item still to be written, laid out
   * like a task row (TaskRow), between the rows that parted for it. It glides with the room as that
   * moves. One or more landing spots side by side (phones' +: New task and New note, t7gbqbHx; a
   * file dragged onto the app: its new task, kRyyv2ka). Among Today's routine circles it's one of
   * them: a circle with the word under it.
   */
  let {
    room,
    spots,
    mark,
    ghostOut: handOver,
    testid,
    ...rest
  }: {
    room: ReturnType<typeof dropRoom>;
    spots: readonly GhostSpot[];
    /** A spot's mark, as a list row has it (a checkbox, a note's mark, …) */
    mark: Snippet<[string]>;
    /** How it goes (phones' +: let go into the list, it hands over to the new card) */
    ghostOut?: (node: Element) => TransitionConfig;
    testid: string;
    [data: `data-${string}`]: unknown;
  } = $props();
  const ghostIn = (node: Element) => room.ghostIn(node);
  const ghostOut = (node: Element) => handOver?.(node) ?? ghostIn(node);
</script>

{#if room.line}
  <div
    class={cn(
      'group pointer-events-none fixed z-(--z-dock) flex -translate-y-1/2',
      room.ghost.round ? 'rounded-full' : room.ghost.card ? 'rounded-control' : 'rounded-surface',
    )}
    style:gap="{SPOT_GAP}px"
    bind:this={room.ghostEl}
    style:top="{room.line.top}px"
    style:left="{room.line.left}px"
    style:width="{room.line.width}px"
    style:height="{room.ghost.height}px"
    data-testid={testid}
    data-probe="add-ghost"
    data-round={room.ghost.round || undefined}
    {...rest}
    in:ghostIn
    out:ghostOut
  >
    {#each spots as spot (spot.key)}
      <div
        class={cn(
          'flex min-w-0 rounded-inherit transition-colors duration-(--motion-fade)',
          room.ghost.round
            ? 'relative items-center justify-center'
            : 'items-start gap-[0.6875rem] md:gap-2.5 px-2 pt-(--task-row-pt) pb-(--task-row-pb) [--line:var(--row-line)]',
          spot.on
            ? 'bg-selection text-foreground ring-state/40 ring-mark ring-inset group-data-landing:flex-1'
            : 'bg-fill-quiet text-muted-foreground group-data-landing:hidden',
          !spot.basis && 'flex-1',
        )}
        style:flex-basis={spot.basis ?? null}
        style:flex-shrink={spot.basis ? '0' : null}
        data-zone={spot.key}
        data-on={spot.on || undefined}
        data-testid={spot.testid}
      >
        <span
          class={room.ghost.round ? 'flex' : ROW_CHECK_LINE}
          style="opacity: var(--ghost-content, 1)"
        >
          {@render mark(spot.key)}
        </span>
        <span
          class={room.ghost.round
            ? 'text-muted-foreground absolute top-full pt-1 text-xs whitespace-nowrap'
            : cn('min-w-0 flex-1 truncate py-1', ROW_TITLE)}
          style="opacity: var(--ghost-content, 1)">{spot.label}</span
        >
      </div>
    {/each}
  </div>
{/if}
