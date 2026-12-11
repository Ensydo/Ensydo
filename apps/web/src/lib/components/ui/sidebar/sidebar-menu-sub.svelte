<script lang="ts">
  import { cn, type WithElementRef } from '#lib/utils.js';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    ref = $bindable(null),
    class: className,
    children,
    ...restProps
  }: WithElementRef<HTMLAttributes<HTMLUListElement>> = $props();
</script>

<ul
  bind:this={ref}
  data-slot="sidebar-menu-sub"
  data-sidebar="menu-sub"
  class={cn(
    'border-sidebar-border mx-[round(0.875rem,1px)] translate-x-px gap-[round(0.25rem,1px)] border-l px-[round(0.625rem,1px)] py-[round(0.125rem,1px)] group-data-[collapsible=icon]:hidden flex min-w-0 flex-col',
    'group-data-[collapsible=icon]:hidden',
    className,
  )}
  {...restProps}
>
  {@render children?.()}
</ul>
