<script lang="ts">
  import { cn, type WithElementRef } from '#lib/utils.js';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    ref = $bindable(null),
    class: className,
    children,
    ...restProps
  }: WithElementRef<HTMLAttributes<HTMLDivElement>> = $props();
</script>

<div
  bind:this={ref}
  data-slot="avatar-group-count"
  class={cn(
    'bg-muted text-muted-foreground size-8 rounded-full text-sm [&>svg]:size-4 relative flex shrink-0 items-center justify-center ring-2 ring-background',
    className,
  )}
  {...restProps}
>
  {@render children?.()}
</div>
