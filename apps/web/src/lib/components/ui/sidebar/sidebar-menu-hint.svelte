<script lang="ts">
  import { cn } from '#lib/utils.js';
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  /** In place of a menu's rows while it has none: what goes there; a press makes the first one */
  let {
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { children?: Snippet } = $props();
</script>

<button
  type="button"
  class={cn(
    'text-muted-foreground hover:text-foreground bg-fill-quiet focus-ring w-full rounded-control px-3 py-3 text-center text-xs',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
