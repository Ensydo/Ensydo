<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /** One choice of a segmented control: kit.css `segment`, on a track with `segmented` */
  let {
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { children?: Snippet } = $props();
</script>

<button type="button" class={cn('segment', className)} {...rest}>
  {@render children?.()}
</button>
