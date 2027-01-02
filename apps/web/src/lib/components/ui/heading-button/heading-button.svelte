<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A heading that opens what it names (a list) or, `quiet`, folds it (a board's Completed
   * column): its icon, its name, its count and a chevron. `section`: as large as the sections'
   * headings beside it (Today's Routines, which opens them all)
   */
  let {
    quiet = false,
    section = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { quiet?: boolean; section?: boolean; children?: Snippet } = $props();
</script>

<button
  type="button"
  class={cn(
    'hover:text-foreground flex items-center',
    section
      ? 'focus-ring text-section title-lg font-title min-w-0 gap-1.5 rounded-md'
      : 'gap-1.5 text-sm font-semibold',
    quiet && 'text-muted-foreground h-7 px-2 pb-1 text-left',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
