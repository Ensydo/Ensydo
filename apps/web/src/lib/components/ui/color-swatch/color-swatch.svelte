<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A colour to pick, round: its ground is the call site's (a colour's class, a gradient);
   * `outline`: no colour of its own, only an edge
   */
  let {
    outline = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { outline?: boolean; children?: Snippet } = $props();
</script>

<button
  type="button"
  class={cn(
    'focus-ring flex size-7 items-center justify-center rounded-full',
    outline && 'border',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
