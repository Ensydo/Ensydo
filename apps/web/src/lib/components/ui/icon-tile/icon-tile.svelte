<script lang="ts">
  import Pencil from '@lucide/svelte/icons/pencil';
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * An icon on a tile that opens its picker, beside a name; a small `pen` in the corner says it
   * can be changed. `large` in a phone's sheet
   */
  let {
    large = false,
    pen = true,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { large?: boolean; pen?: boolean; children?: Snippet } = $props();
</script>

<button
  type="button"
  class={cn(
    'hover:bg-accent focus-ring relative flex shrink-0 items-center justify-center',
    'bg-muted rounded-surface border',
    large ? 'size-12' : 'size-10',
    className,
  )}
  {...rest}
>
  {@render children?.()}
  {#if pen}<span
      class="bg-background text-muted-foreground absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full border shadow-sm"
      aria-hidden="true"
    >
      <Pencil class="size-2.5" />
    </span>{/if}
</button>
