<script lang="ts">
  import { cn, type WithElementRef } from '#lib/utils.js';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    ref = $bindable(null),
    quiet = false,
    class: className,
    children,
    ...restProps
  }: WithElementRef<HTMLAttributes<HTMLElement>> & {
    /** Grey, in regular type: a count or a key that only informs */
    quiet?: boolean;
  } = $props();
</script>

<div
  bind:this={ref}
  data-slot="sidebar-menu-badge"
  data-sidebar="menu-badge"
  class={cn(
    'text-sidebar-foreground peer-data-active/menu-button:text-sidebar-accent-foreground pointer-events-none absolute right-1 flex h-5 min-w-5 rounded-md px-1 text-xs font-medium top-1/2 -translate-y-1/2 flex items-center justify-center leading-none tabular-nums select-none group-data-[collapsible=icon]:hidden',
    quiet && 'text-muted-foreground font-normal',
    className,
  )}
  {...restProps}
>
  {@render children?.()}
</div>
