<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A day of a phone's month, its items in it. `first` in its week (no line before it), `outside`
   * the month shown, `target`: the new task goes here
   */
  let {
    first = false,
    outside = false,
    target = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & {
    first?: boolean;
    outside?: boolean;
    target?: boolean;
    children?: Snippet;
  } = $props();
</script>

<button
  type="button"
  class={cn(
    'flex min-h-0 min-w-0 flex-col gap-px overflow-hidden px-px text-left',
    !first && 'border-l border-(--cal-line)',
    outside && 'bg-muted/40',
    target && 'bg-selection ring-state ring-2 ring-inset',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
