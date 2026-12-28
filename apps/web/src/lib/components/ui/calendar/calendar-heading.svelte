<script lang="ts">
  import { Calendar as CalendarPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    size,
    ...restProps
  }: CalendarPrimitive.HeadingProps & {
    /** Flush left over the When sheet's days (`lg`: on a phone) */
    size?: 'sm' | 'lg';
  } = $props();
</script>

<CalendarPrimitive.Heading
  bind:ref
  class={cn(
    'px-(--cell-size) text-sm font-medium',
    size && 'px-0 ps-1 font-semibold tabular-nums',
    size === 'lg' && 'text-base',
    className,
  )}
  {...restProps}
/>
