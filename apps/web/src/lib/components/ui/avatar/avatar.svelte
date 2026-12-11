<script lang="ts">
  import { Avatar as AvatarPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    loadingStatus = $bindable('loading'),
    size = 'default',
    class: className,
    ...restProps
  }: AvatarPrimitive.RootProps & {
    size?: 'default' | 'sm' | 'lg';
  } = $props();
</script>

<AvatarPrimitive.Root
  bind:ref
  bind:loadingStatus
  data-slot="avatar"
  data-size={size}
  class={cn(
    // The ring without a blend mode (shadcn's darken/lighten): Chromium gives every blended
    // element a composited layer of its own and what follows it another; History's avatar per row
    // made ~130, and Brave on a Mac left most undrawn (1QTuqm3e). Dark: the border is white at 9%,
    // which lightens exactly as it now just lies over. Light: darkening by the near-white border
    // was a faint grey edge on pale fills and next to nothing on saturated ones; black at 6% is
    // within 13/255 of it on both.
    'size-8 rounded-full after:rounded-full data-[size=lg]:size-10 data-[size=sm]:size-6 group/avatar relative flex shrink-0 select-none after:absolute after:inset-0 after:border after:border-black/6 dark:after:border-border',
    className,
  )}
  {...restProps}
/>
