<script lang="ts">
  import { Separator as SeparatorPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    'data-slot': dataSlot = 'separator',
    ...restProps
  }: SeparatorPrimitive.RootProps = $props();
</script>

<SeparatorPrimitive.Root
  bind:ref
  data-slot={dataSlot}
  class={cn(
    'shrink-0 bg-border data-horizontal:h-0 data-horizontal:w-full data-horizontal:border-t data-horizontal:border-border data-horizontal:bg-transparent data-vertical:w-px data-vertical:self-stretch',
    className,
  )}
  {...restProps}
/>
