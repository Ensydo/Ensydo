<script lang="ts">
  import { TouchRow } from '#lib/components/ui/touch-row/index.js';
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

<TouchRow
  size="pick"
  {destructive}
  class={className}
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
</TouchRow>
