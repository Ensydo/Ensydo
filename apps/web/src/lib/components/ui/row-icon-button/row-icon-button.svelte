<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A small icon button at a row's or card's end; bigger with `touch`. `menu`: in a menu's row
   * (`on`: tinted while it does something, `ink`: only in the text's colour); `show`: in a row
   * that shows or hides (`on`: in the accent; `faint`: quiet until the pointer is on the row,
   * `group/show`); `close`: a floating card's round ×
   */
  let {
    look,
    touch = false,
    on = false,
    ink = false,
    faint = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & {
    look: 'menu' | 'show' | 'close';
    touch?: boolean;
    on?: boolean;
    ink?: boolean;
    faint?: boolean;
    children?: Snippet;
  } = $props();

  const LOOKS = {
    menu: 'focus-ring shrink-0 rounded-md hover:bg-accent',
    show: 'focus-ring shrink-0 rounded-md hover:bg-sidebar-hover',
    close: 'rounded-full transition-colors hover:bg-accent',
  };
  // (In `show` and `close` an icon with a size of its own keeps it)
  const SIZES = {
    menu: ['size-7 [&_svg]:size-4', 'size-10 [&_svg]:size-5'],
    show: [
      "size-6 [&_svg:not([class*='size-'])]:size-3.5",
      "size-9 [&_svg:not([class*='size-'])]:size-4.5",
    ],
    close: ['size-7', 'size-10'],
  };
</script>

<button
  type="button"
  class={cn(
    'text-muted-foreground hover:text-foreground flex items-center justify-center',
    LOOKS[look],
    SIZES[look][touch ? 1 : 0],
    look === 'menu' && on && 'bg-accent text-foreground',
    ink && 'text-foreground',
    look === 'show' &&
      on &&
      'text-primary-text hover:text-primary-text bg-primary/12 hover:bg-primary/12',
    faint && 'transition-[opacity,background-color,color]',
    faint && !on && 'opacity-50',
    faint &&
      !on &&
      !touch &&
      'pointer-fine:opacity-0 pointer-fine:group-hover/show:opacity-100 group-focus-within/show:opacity-100',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
