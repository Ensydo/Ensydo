<script lang="ts">
  import { Calendar as CalendarPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    size,
    ...restProps
  }: CalendarPrimitive.HeadCellProps & {
    /** Low and small, in the When sheet (`lg`: on a phone) */
    size?: 'sm' | 'lg';
  } = $props();
</script>

<CalendarPrimitive.HeadCell
  bind:ref
  class={cn(
    'w-(--cell-size) rounded-md text-meta font-normal text-muted-foreground',
    size && 'flex h-6 w-auto items-center justify-center text-micro',
    size === 'lg' && 'text-xs',
    className,
  )}
  {...restProps}
/>
