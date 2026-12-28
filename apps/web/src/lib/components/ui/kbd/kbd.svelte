<script lang="ts">
  import { cn, type WithElementRef } from '#lib/utils.js';
  import type { HTMLAttributes } from 'svelte/elements';

  /**
   * `quiet`: smaller and fainter, in a grey add row; `on-primary`: in a primary button;
   * `segment`: smaller, in a choice of a segmented control */
  const LOOKS = {
    default: 'bg-muted text-muted-foreground h-5 min-w-5',
    quiet: 'bg-fill-quiet text-subtle-foreground h-4.5 min-w-4.5',
    'on-primary': 'bg-primary-foreground/15 text-primary-foreground h-5 min-w-5',
    segment: 'bg-muted text-muted-foreground h-4 min-w-4 text-tiny',
  };

  let {
    ref = $bindable(null),
    class: className,
    variant = 'default',
    children,
    ...restProps
  }: WithElementRef<HTMLAttributes<HTMLElement>> & { variant?: keyof typeof LOOKS } = $props();
</script>

<kbd
  bind:this={ref}
  data-slot="kbd"
  class={cn(
    "pointer-events-none inline-flex w-fit items-center justify-center gap-1 rounded-sm px-1 font-sans text-xs leading-none font-medium select-none supports-[text-box:trim-both_cap_alphabetic]:[text-box:trim-both_cap_alphabetic] [&_svg:not([class*='size-'])]:size-3",
    LOOKS[variant],
    '[[data-slot=tooltip-content]_&]:bg-background/20 [[data-slot=tooltip-content]_&]:text-background dark:[[data-slot=tooltip-content]_&]:bg-background/10',
    className,
  )}
  {...restProps}
>
  {@render children?.()}
</kbd>
