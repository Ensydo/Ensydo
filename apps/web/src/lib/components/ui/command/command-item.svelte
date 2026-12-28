<script lang="ts">
  import { Command as CommandPrimitive } from 'bits-ui';
  import CheckIcon from '@lucide/svelte/icons/check';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    children,
    variant,
    ...restProps
  }: CommandPrimitive.ItemProps & {
    /** `more`: "Show 12 more" under a group; `chip`: one of a few in a line (tags), its `chip-more` */
    variant?: 'more' | 'chip' | 'chip-more';
  } = $props();

  const CHIP =
    'data-selected:bg-accent data-selected:ring-ring/40 data-selected:ring-2 h-control-sm min-h-control-sm rounded-pill! px-3 py-0 text-meta';
</script>

<CommandPrimitive.Item
  bind:ref
  data-slot="command-item"
  class={cn(
    "data-selected:bg-muted data-selected:text-foreground data-selected:*:[svg]:text-foreground relative flex min-h-control cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none in-data-[slot=dialog-content]:rounded-lg! [&_svg:not([class*='size-'])]:size-4 group/command-item [&_svg]:pointer-events-none [&_svg]:shrink-0",
    'data-disabled:pointer-events-none data-disabled:opacity-50',
    variant?.startsWith('chip') && CHIP,
    variant === 'chip' ? 'bg-muted gap-1.5' : variant && 'text-muted-foreground',
    className,
  )}
  {...restProps}
>
  {@render children?.()}
  <CheckIcon
    class="ml-auto hidden group-data-[checked=true]/command-item:block"
  />
</CommandPrimitive.Item>
