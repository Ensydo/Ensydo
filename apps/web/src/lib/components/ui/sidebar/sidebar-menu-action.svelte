<script lang="ts">
  import { cn, type WithElementRef } from '#lib/utils.js';
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  let {
    ref = $bindable(null),
    class: className,
    showOnHover = false,
    children,
    child,
    ...restProps
  }: WithElementRef<HTMLButtonAttributes> & {
    child?: Snippet<[{ props: Record<string, unknown> }]>;
    /** Only while the row is under the pointer, holds the focus or the action's menu is open */
    showOnHover?: boolean;
  } = $props();

  const mergedProps = $derived({
    class: cn(
      'text-sidebar-foreground focus-ring-inset hover:bg-sidebar-hover hover:text-sidebar-accent-foreground absolute top-1/2 right-1 size-6 -translate-y-1/2 rounded-md p-0 [&>svg]:size-4 flex items-center justify-center outline-hidden group-data-[collapsible=icon]:hidden after:absolute after:-inset-2 md:after:hidden [&>svg]:shrink-0',
      showOnHover &&
        'opacity-0 group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100 data-[state=open]:bg-sidebar-accent data-[state=open]:opacity-100',
      className,
    ),
    'data-slot': 'sidebar-menu-action',
    'data-sidebar': 'menu-action',
    ...restProps,
  });
</script>

{#if child}
  {@render child({ props: mergedProps })}
{:else}
  <button bind:this={ref} {...mergedProps}>
    {@render children?.()}
  </button>
{/if}
