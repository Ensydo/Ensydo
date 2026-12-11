<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Minus from '@lucide/svelte/icons/minus';
  import type { Snippet } from 'svelte';
  import { cn } from '#lib/utils.js';

  /**
   * A row in a `SheetMenu`: big enough for a thumb, with a check when it's the current one (or a
   * minus, struck through, when it's `left` out of a filter).
   */
  let {
    onclick,
    checked = false,
    left = false,
    destructive = false,
    disabled = false,
    class: className = '',
    testid,
    icon,
    trail,
    children,
  }: {
    onclick: () => void;
    checked?: boolean;
    left?: boolean;
    destructive?: boolean;
    disabled?: boolean;
    class?: string;
    testid?: string;
    icon?: Snippet;
    /** At the end instead of the check (e.g. how many of the selected tasks have a tag) */
    trail?: string;
    children: Snippet;
  } = $props();
</script>

<button
  type="button"
  class={cn(
    'active:bg-accent flex min-h-12 w-full shrink-0 items-center gap-3 rounded-control px-3 text-left text-row disabled:opacity-50 [&_svg:not([class*=size-])]:size-4.5',
    destructive
      ? 'text-destructive [&_svg]:text-destructive'
      : // (A list's icon keeps its colour: ListIcon; so does an icon given one, e.g. a priority flag.)
        "[&_svg:not([data-list-icon],[class*='text-'])]:text-muted-foreground",
    className,
  )}
  aria-pressed={checked ? true : left ? 'mixed' : undefined}
  data-pick={checked ? 'in' : left ? 'out' : undefined}
  {disabled}
  data-testid={testid}
  {onclick}
>
  {@render icon?.()}
  <span class={cn('min-w-0 flex-1 truncate', left && 'text-muted-foreground line-through')}
    >{@render children()}</span
  >
  {#if trail}<span class="text-muted-foreground text-sm tabular-nums" data-testid="menu-trail"
      >{trail}</span
    >{:else if checked}<Check class="text-foreground! size-5" />{:else if left}<Minus
      class="text-foreground! size-5"
    />{/if}
</button>
