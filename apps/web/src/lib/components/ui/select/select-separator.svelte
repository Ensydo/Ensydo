<script lang="ts">
  import { Separator } from '#lib/components/ui/separator/index.js';
  import { cn } from '#lib/utils.js';
  import type { Separator as SeparatorPrimitive } from 'bits-ui';

  let {
    ref = $bindable(null),
    class: className,
    ...restProps
  }: SeparatorPrimitive.RootProps = $props();
</script>

<Separator
  bind:ref
  data-slot="select-separator"
  class={cn(
    'mx-1 my-1.5 bg-transparent h-0 border-t border-border pointer-events-none first:hidden last:hidden [[role=separator]+&]:hidden',
    className,
  )}
  {...restProps}
/>
