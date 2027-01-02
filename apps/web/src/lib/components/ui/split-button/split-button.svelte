<script lang="ts">
  import { Button, type ButtonProps } from '#lib/components/ui/button/index.js';
  import { cn } from '#lib/utils.js';

  /**
   * Two primary buttons that read as one: `main` does the usual thing in one click, `more` (a
   * chevron, a menu's trigger) holds the rarer ones. Side by side with no gap and no line between;
   * which half the pointer is on shows in its fill alone. Without a `more`, `whole`.
   */
  let {
    part,
    class: className,
    ref = $bindable(null),
    children,
    ...rest
  }: Omit<ButtonProps, 'size' | 'variant'> & { part: 'main' | 'more' | 'whole' } = $props();

  // (Neither half sinks by itself when pressed, as a button alone does.)
  const HALF = 'active:not-aria-[haspopup]:translate-y-0';
  const PARTS = {
    main: `${HALF} rounded-e-none border-e-0 pe-1.5`,
    more: `${HALF} rounded-s-none border-s-0 ps-1 pe-1.5 aria-expanded:bg-primary-hover`,
    whole: '',
  };
</script>

<Button bind:ref size="sm" data-split={part} class={cn(PARTS[part], className)} {...rest}>
  {@render children?.()}
</Button>
