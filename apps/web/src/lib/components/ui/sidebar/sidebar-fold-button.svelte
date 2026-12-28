<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * The chevron that folds an area's lists, on the area's row. With a mouse it shows while the row
   * is under the pointer, holds the focus or its menu is open; `touch`: always, and bigger. The
   * call site says where in the row it stands
   */
  let {
    touch = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { touch?: boolean; children?: Snippet } = $props();
</script>

<button
  type="button"
  class={cn(
    'text-muted-foreground hover:text-foreground absolute top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-sm',
    touch
      ? 'hover:bg-sidebar-hover size-6 rounded-md'
      : 'opacity-0 transition-opacity group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 group-data-menu-open/menu-item:opacity-100',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
