<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /** The × at a chip's end, over the room the chip leaves free: clears what the chip shows */
  let {
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { children?: Snippet } = $props();
</script>

<button
  type="button"
  class={cn(
    'text-muted-foreground hover:bg-background hover:text-foreground focus-ring absolute top-1/2 right-0.5 -translate-y-1/2 rounded-full p-0.5',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
