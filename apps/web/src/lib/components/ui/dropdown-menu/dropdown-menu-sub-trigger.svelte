<script lang="ts">
  import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
  import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    inset,
    arrow = true,
    children,
    ...restProps
  }: DropdownMenuPrimitive.SubTriggerProps & {
    inset?: boolean;
    /** The › at its end (off for a trigger shaped as a tile or a card) */
    arrow?: boolean;
  } = $props();
</script>

<DropdownMenuPrimitive.SubTrigger
  bind:ref
  data-slot="dropdown-menu-sub-trigger"
  data-inset={inset}
  class={cn(
    "focus:bg-accent focus:text-accent-foreground data-open:bg-accent data-open:text-accent-foreground not-data-[variant=destructive]:focus:[&_*]:text-accent-foreground gap-2 rounded-md px-2 py-1.5 text-sm min-h-control pointer-coarse:text-row data-inset:pl-9 [&_svg:not([class*='size-'])]:size-4 flex cursor-pointer items-center outline-hidden select-none [&_svg]:pointer-events-none [&_svg]:shrink-0",
    className,
  )}
  {...restProps}
>
  {@render children?.()}
  {#if arrow}<ChevronRightIcon class="cn-rtl-flip ml-auto" />{/if}
</DropdownMenuPrimitive.SubTrigger>
