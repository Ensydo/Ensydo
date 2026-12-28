<script lang="ts">
  import { Separator as SeparatorPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    size,
    'data-slot': dataSlot = 'separator',
    ...restProps
  }: SeparatorPrimitive.RootProps & {
    /** Between a bar's groups, shorter than the bar: `bar`; `bar-touch` is taller on phones;
     * `island` in the phone's Undo pill */
    size?: 'bar' | 'bar-touch' | 'island';
  } = $props();
</script>

<SeparatorPrimitive.Root
  bind:ref
  data-slot={dataSlot}
  class={cn(
    'shrink-0 bg-border data-horizontal:h-0 data-horizontal:w-full data-horizontal:border-t data-horizontal:border-border data-horizontal:bg-transparent data-vertical:w-px data-vertical:self-stretch',
    size && 'h-5',
    size === 'island' && 'h-6',
    size === 'bar-touch' && 'max-sm:h-7',
    className,
  )}
  {...restProps}
/>
