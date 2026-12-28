<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A row of a settings card that opens something, the whole row one target. `lg` for two lines or
   * an avatar, `xl` for a stack of them. The line between rows is the list's (`row-rule`).
   */
  let {
    size = 'default',
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { size?: 'default' | 'lg' | 'xl'; children?: Snippet } = $props();

  const SIZES = { default: 'min-h-11', lg: 'min-h-13', xl: 'min-h-14' };
</script>

<button
  type="button"
  class={cn(
    'hover:bg-accent active:bg-accent focus-ring-inset flex w-full items-center gap-3 px-4 py-2.5 text-start disabled:pointer-events-none disabled:opacity-50',
    SIZES[size],
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
