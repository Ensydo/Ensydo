<script lang="ts">
  import { Popover as PopoverPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  /**
   * `icon`: a toolbar's icon button, lit while its panel is open; `icon-sm` in a narrow panel,
   * `icon-sm-on` while what it sets is in force (a filter); `heading`: a page's title that opens a
   * panel; `ring`: a small round mark, with a bigger target than it looks
   */
  type Variant = 'icon' | 'icon-sm' | 'icon-sm-on' | 'heading' | 'ring';
  let {
    ref = $bindable(null),
    class: className,
    variant,
    ...restProps
  }: PopoverPrimitive.TriggerProps & { variant?: Variant } = $props();

  const ICON =
    'hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground flex items-center justify-center';
  const SMALL = `${ICON} size-7 rounded-md`;
  const LOOKS: Record<Variant, string> = {
    icon: `${ICON} size-8 rounded-control text-muted-foreground`,
    'icon-sm': `${SMALL} text-muted-foreground`,
    'icon-sm-on': `${SMALL} text-foreground`,
    heading: 'hover:bg-accent flex items-center gap-1 rounded-control px-1.5 py-0.5',
    ring: 'hover:bg-accent relative flex size-5 shrink-0 items-center justify-center rounded-full after:absolute after:-inset-1',
  };
</script>

<PopoverPrimitive.Trigger
  bind:ref
  data-slot="popover-trigger"
  class={cn(variant && LOOKS[variant], className)}
  {...restProps}
/>
