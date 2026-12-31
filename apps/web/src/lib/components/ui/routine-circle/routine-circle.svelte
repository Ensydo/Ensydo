<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A routine's day as a circle: a ring that fills in the colour around it (`text-…` on what it
   * stands in) round its icon; `done`, a filled circle with a tick. The Android app's
   * (RoutineCircles.kt) is the same.
   */
  let {
    fraction,
    done = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & {
    /** How much of the day is done, 0 to 1 */
    fraction: number;
    done?: boolean;
    /** The icon in it */
    children: Snippet;
  } = $props();

  const part = $derived(Math.min(1, Math.max(0, fraction)));
</script>

<button
  type="button"
  class={cn(
    'tint-mark focus-ring relative flex size-12 shrink-0 items-center justify-center rounded-full',
    done ? 'bg-current' : 'hover:bg-current/10',
    className,
  )}
  {...rest}
>
  {#if done}
    <Check class="text-tint-on size-5" strokeWidth={2.5} aria-hidden="true" />
  {:else}
    <svg
      class="absolute inset-0 size-full -rotate-90 fill-none stroke-4"
      viewBox="0 0 48 48"
      aria-hidden="true"
    >
      <circle cx="24" cy="24" r="22" class="stroke-sidebar-accent" />
      <!-- (Kept while empty, so its first part grows too; a round cap would show as a dot.) -->
      <circle
        cx="24"
        cy="24"
        r="22"
        pathLength="100"
        class={cn(
          'stroke-current transition-[stroke-dashoffset,opacity] duration-(--motion-move) ease-(--ease-out)',
          !part && 'opacity-0',
        )}
        stroke-linecap="round"
        stroke-dasharray="100 200"
        stroke-dashoffset={100 * (1 - part)}
      />
    </svg>
    {@render children()}
  {/if}
</button>
