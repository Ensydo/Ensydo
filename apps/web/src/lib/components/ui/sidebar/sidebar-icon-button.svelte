<script lang="ts">
  import { cn } from '#lib/utils.js';
  import type { Snippet } from 'svelte';
  import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';

  /**
   * An icon button in the sidebar's head or foot: `foot` (with a press in Browse, the same on
   * touch: `press`), `head` beside the account, `head-touch` in Browse, `close` the drawer's ×,
   * `island` the way back once the sidebar is folded away.
   * With an `href` it's a link, for a place
   */
  type Size = 'foot' | 'head' | 'head-touch' | 'close' | 'island';
  let {
    size = 'foot',
    press = false,
    href,
    class: className,
    children,
    ...rest
  }: Omit<HTMLButtonAttributes & HTMLAnchorAttributes, 'size' | 'type'> & {
    size?: Size;
    press?: boolean;
    children?: Snippet;
  } = $props();

  const CURRENT =
    'aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground';
  const HOVER = 'hover:bg-sidebar-hover hover:text-sidebar-accent-foreground';
  const SIZES: Record<Size, string> = {
    foot: `hover:bg-sidebar-hover/60 hover:text-sidebar-accent-foreground ${CURRENT} size-8 shrink-0 rounded-md`,
    head: `${HOVER} ${CURRENT} relative size-7 shrink-0 rounded-lg`,
    'head-touch': `${HOVER} relative size-11 shrink-0 rounded-lg`,
    close: 'hover:bg-sidebar-hover mt-1 size-10 rounded-full',
    island: 'bg-popover hover:text-foreground ring-outline size-10 rounded-full shadow-md ring-1',
  };
  const look = $derived(
    cn(
      'text-muted-foreground focus-ring flex items-center justify-center',
      SIZES[size],
      press && 'active:bg-accent',
      className,
    ),
  );
</script>

{#if href}
  <a {href} class={look} {...rest}>{@render children?.()}</a>
{:else}
  <button type="button" class={look} {...rest}>{@render children?.()}</button>
{/if}
