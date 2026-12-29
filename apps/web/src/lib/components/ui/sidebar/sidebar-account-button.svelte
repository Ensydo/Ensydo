<script lang="ts">
  import { cn } from '#lib/utils.js';
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  /** Whose account it is, in the sidebar's head: tinted while its menu is open */
  let {
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { children?: Snippet } = $props();
</script>

<button
  type="button"
  class={cn(
    'hover:bg-sidebar-hover focus-ring data-[state=open]:bg-sidebar-accent flex h-[36px] min-w-0 items-center gap-2 rounded-lg ps-0.5 pe-1.5',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
