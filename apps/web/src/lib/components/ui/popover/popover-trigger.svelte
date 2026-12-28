<script lang="ts">
  import { Popover as PopoverPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  /**
   * `icon`: a toolbar's icon button, lit while its panel is open; `icon-sm` in a narrow panel,
   * `icon-sm-on` while what it sets is in force (a filter)
   */
  type Variant = 'icon' | 'icon-sm' | 'icon-sm-on';
  let {
    ref = $bindable(null),
    class: className,
    variant,
    ...restProps
  }: PopoverPrimitive.TriggerProps & { variant?: Variant } = $props();

  const ICON =
    'hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground flex items-center justify-center';
</script>

<PopoverPrimitive.Trigger
  bind:ref
  data-slot="popover-trigger"
  class={cn(
    variant && [
      ICON,
      variant === 'icon' ? 'size-8 rounded-control' : 'size-7 rounded-md',
      variant === 'icon-sm-on' ? 'text-foreground' : 'text-muted-foreground',
    ],
    className,
  )}
  {...restProps}
/>
