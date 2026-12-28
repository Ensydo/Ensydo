<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { cn, type WithElementRef } from '#lib/utils.js';

  /**
   * The text field in a row or well that draws the edge and the focus ring itself (a search with
   * its icon, a new subtask's row): only the text, taking the row's room. `sm` in a small panel,
   * `lg` in a phone's sheet, `row` as tall as the list's rows it adds to.
   */
  type Props = WithElementRef<Omit<HTMLInputAttributes, 'size'>, HTMLInputElement> & {
    size?: 'sm' | 'default' | 'lg' | 'row';
  };
  let {
    // No fallback: with one, Svelte refuses a caller's ref that starts undefined
    ref = $bindable(),
    value = $bindable(),
    size = 'default',
    class: className,
    ...rest
  }: Props = $props();

  const SIZES = { sm: 'text-xs', default: 'text-sm', lg: 'text-base', row: 'h-8 text-sm' };
</script>

<input
  bind:this={ref}
  bind:value
  class={cn(
    'placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent outline-none [&::-webkit-search-cancel-button]:hidden',
    SIZES[size],
    className,
  )}
  {...rest}
/>
