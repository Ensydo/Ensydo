<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A heading that opens what it names (a list) or, `quiet`, folds it (a board's Completed
   * column): its icon, its name, its count and a chevron
   */
  let {
    quiet = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { quiet?: boolean; children?: Snippet } = $props();
</script>

<button
  type="button"
  class={cn(
    'hover:text-foreground flex items-center gap-1.5 text-sm font-semibold',
    quiet && 'text-muted-foreground h-7 px-2 pb-1 text-left',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
