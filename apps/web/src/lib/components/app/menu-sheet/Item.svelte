<script lang="ts">
  import { TouchRow } from '#lib/components/ui/touch-row/index.js';
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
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

<TouchRow
  size="menu"
  destructive={variant === 'destructive'}
  role="menuitem"
  {...rest}
  class={className as string}
  onclick={() => {
    const e = new Event('select', { cancelable: true });
    onSelect?.(e);
    if (!e.defaultPrevented) menu?.close();
  }}
>
  {@render children?.()}
</TouchRow>
