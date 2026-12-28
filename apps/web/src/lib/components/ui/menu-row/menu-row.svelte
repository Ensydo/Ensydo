<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn, menuRow } from '#lib/utils.js';

  /**
   * A row to press in a sheet or popover. `large`: in a phone's sheet; `chosen`: the one that's
   * set; `action`: does something instead of being a choice (Add a time)
   */
  let {
    class: className,
    large = false,
    chosen = false,
    action = false,
    children,
    ...rest
  }: HTMLButtonAttributes & {
    large?: boolean;
    chosen?: boolean;
    action?: boolean;
    children?: Snippet;
  } = $props();
</script>

<button
  type="button"
  class={cn(menuRow(large), chosen && 'font-medium', action && 'text-primary-text', className)}
  {...rest}
>
  {@render children?.()}
</button>
