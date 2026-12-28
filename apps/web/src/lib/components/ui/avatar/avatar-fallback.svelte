<script lang="ts">
  import { Avatar as AvatarPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    neutral = false,
    class: className,
    ...restProps
  }: AvatarPrimitive.FallbackProps & {
    /** Nobody's colour, for a Person instead of letters (else the call site gives the colour) */
    neutral?: boolean;
  } = $props();
</script>

<AvatarPrimitive.Fallback
  bind:ref
  data-slot="avatar-fallback"
  class={cn(
    'rounded-full flex size-full items-center justify-center text-tiny font-semibold',
    neutral ? 'bg-foreground/10 text-foreground' : 'bg-muted text-tint-on-text',
    className,
  )}
  {...restProps}
/>
