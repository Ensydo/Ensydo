<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /** The × inside a small chip that's only a label, after its name: takes it away */
  let {
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { children?: Snippet } = $props();
</script>

<button
  type="button"
  class={cn(
    'text-muted-foreground hover:text-foreground hover:bg-background flex size-4 shrink-0 items-center justify-center rounded-full',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
