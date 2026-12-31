<script lang="ts">
  import { Label as LabelPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    variant = 'default',
    row = false,
    wrap = false,
    ...restProps
  }: LabelPrimitive.RootProps & {
    /** `plain`: beside a switch or checkbox, `quiet` the same in grey */
    variant?: 'default' | 'plain' | 'quiet';
    /** A touch row's size */
    row?: boolean;
    /** A sentence, which may take a second line */
    wrap?: boolean;
  } = $props();
</script>

<LabelPrimitive.Root
  bind:ref
  data-slot="label"
  class={cn(
    'gap-2 text-sm leading-none font-medium group-data-[disabled=true]:opacity-50 peer-disabled:opacity-50 flex items-center select-none group-data-[disabled=true]:pointer-events-none peer-disabled:cursor-not-allowed',
    variant !== 'default' && 'font-normal',
    variant === 'quiet' && 'text-muted-foreground',
    row && 'text-row',
    wrap && 'leading-snug',
    className,
  )}
  {...restProps}
/>
