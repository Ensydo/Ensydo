<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /** What a swipe lays open behind a row, as high as it: an icon over its word. `main`: in the accent */
  let {
    main = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { main?: boolean; children?: Snippet } = $props();
</script>

<button
  type="button"
  class={cn(
    'focus-ring flex flex-col items-center justify-center gap-0.5 rounded-lg px-3 text-xs font-medium',
    main ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
