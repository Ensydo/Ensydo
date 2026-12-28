<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A group's heading as a button, on a `group/filters` row. `fold`: the label itself, which folds
   * the group; `add`: the + at its end, shown while the row is under the pointer or holds the
   * focus (always on touch)
   */
  let {
    look,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { look: 'fold' | 'add'; children?: Snippet } = $props();

  const LOOKS = {
    fold: 'flex h-8 w-full items-center gap-1 rounded-md px-2 text-xs font-medium',
    add: 'absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded-md opacity-0 group-focus-within/filters:opacity-100 group-hover/filters:opacity-100 pointer-coarse:opacity-100',
  };
</script>

<button
  type="button"
  class={cn(
    'text-sidebar-foreground/70 hover:bg-sidebar-hover hover:text-sidebar-accent-foreground focus-ring-inset outline-hidden',
    LOOKS[look],
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
