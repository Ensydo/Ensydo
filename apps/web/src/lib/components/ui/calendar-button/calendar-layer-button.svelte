<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A button in a group's heading (`group/head`) of what the calendar shows: `fold` the name
   * itself, `action` and `eye` at its end (`place`: on a phone, in the sidebar, in the menu). A
   * `rest`ing eye shows while the heading is under the pointer or holds the focus. (A component of
   * its own: the sidebar draws these at every start, the calendar's other buttons only it needs)
   */
  let {
    look,
    place = 'menu',
    rest: resting = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & {
    look: 'fold' | 'action' | 'eye';
    place?: 'phone' | 'sidebar' | 'menu';
    rest?: boolean;
    children?: Snippet;
  } = $props();

  const END = 'flex shrink-0 items-center justify-center rounded-md';
  const LOOKS = {
    fold: 'hover:text-foreground flex min-w-0 flex-1 items-center gap-1 self-stretch text-left',
    action: `hover:text-foreground focus-ring ${END} aria-disabled:opacity-50`,
    eye: `text-muted-foreground hover:text-foreground ${END}`,
  };
  const PLACES = {
    phone: 'size-9',
    sidebar: 'hover:bg-sidebar-hover size-6',
    menu: 'hover:bg-accent size-6',
  };
</script>

<button
  type="button"
  class={cn(
    LOOKS[look],
    look !== 'fold' && PLACES[place],
    // With a mouse only while the heading is under the pointer; always on touch
    resting &&
      place !== 'phone' &&
      'pointer-fine:invisible pointer-fine:group-focus-within/head:visible pointer-fine:group-hover/head:visible',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
