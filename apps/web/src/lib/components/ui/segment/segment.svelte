<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /** One choice of a segmented control: kit.css `segment`, on a track with `segmented`; `tall`: 32 px */
  let {
    tall = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { tall?: boolean; children?: Snippet } = $props();
</script>

<button type="button" class={cn('segment', tall && 'h-8', className)} {...rest}>
  {@render children?.()}
</button>
