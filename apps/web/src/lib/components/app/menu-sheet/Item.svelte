<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';
  import { menuSheet } from './context.js';

  /**
   * A dropdown item in a menu shown as a sheet: a row big enough for a thumb (as `SheetMenuItem`).
   * As bits-ui's, `onSelect` can keep the menu open with `preventDefault()`.
   */
  let {
    onSelect,
    variant = 'default',
    class: className = '',
    children,
    ...rest
  }: Omit<HTMLButtonAttributes, 'class'> & {
    onSelect?: (e: Event) => void;
    variant?: 'default' | 'destructive';
    class?: unknown;
    children?: Snippet;
  } = $props();

  const menu = menuSheet();
</script>

<button
  type="button"
  role="menuitem"
  {...rest}
  class={cn(
    'active:bg-accent flex min-h-12 w-full shrink-0 items-center gap-3 rounded-control px-3 text-left text-row disabled:opacity-50 [&_svg]:shrink-0 [&_svg:not([class*=size-])]:size-5',
    variant === 'destructive'
      ? 'text-destructive [&_svg]:text-destructive'
      : "[&_svg:not([data-list-icon],[class*='text-'])]:text-muted-foreground",
    className as string,
  )}
  onclick={() => {
    const e = new Event('select', { cancelable: true });
    onSelect?.(e);
    if (!e.defaultPrevented) menu?.close();
  }}
>
  {@render children?.()}
</button>
