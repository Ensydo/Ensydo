<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A row to press in a phone's sheet or in-place menu; its press is the only tint. `row`: icon,
   * name, value (the ⋯ sheet's); `lines`: a name over its state; `menu`: a menu's item, taller,
   * its icons muted; `pick`: the same in a list to pick from; `back` and `up`: a page's name with
   * the way back, in a sheet and in an in-place menu. `open`: tinted while what it opens is
   * there; `chosen`: the one that's set (else plain weight, where given)
   */
  type Size = 'row' | 'lines' | 'menu' | 'pick' | 'back' | 'up';
  let {
    size = 'row',
    open = false,
    chosen,
    destructive = false,
    ref = $bindable(),
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & {
    size?: Size;
    open?: boolean;
    chosen?: boolean;
    destructive?: boolean;
    ref?: HTMLButtonElement | null;
    children?: Snippet;
  } = $props();

  const MENU = 'min-h-12 w-full gap-3 px-3 text-row disabled:opacity-50';
  const SIZES: Record<Size, string> = {
    row: 'h-11 w-full gap-2.5 px-2.5 text-row transition-colors duration-(--motion-fade)',
    lines: 'min-h-14 w-full gap-2.5 px-2.5 py-1.5',
    menu: `${MENU} [&_svg]:shrink-0 [&_svg:not([class*=size-])]:size-5`,
    pick: `${MENU} [&_svg:not([class*=size-])]:size-4.5`,
    back: 'h-11 gap-1 ps-1 pe-3 text-base font-semibold',
    up: 'text-muted-foreground min-h-11 w-full gap-2 px-2 text-sm font-medium',
  };
  const isMenu = $derived(size === 'menu' || size === 'pick');
</script>

<button
  bind:this={ref}
  type="button"
  {...rest}
  class={cn(
    'active:bg-accent flex shrink-0 items-center rounded-control text-left',
    SIZES[size],
    size === 'row' && (chosen === false ? 'font-normal' : 'font-medium'),
    chosen && 'text-foreground',
    open && 'bg-accent',
    destructive && 'text-destructive',
    isMenu &&
      (destructive
        ? '[&_svg]:text-destructive'
        : // (A list's icon keeps its colour: ListIcon; so does an icon given one, a priority flag)
          "[&_svg:not([data-list-icon],[class*='text-'])]:text-muted-foreground"),
    className,
  )}
>
  {@render children?.()}
</button>
