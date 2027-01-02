<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { cn, type WithElementRef } from '#lib/utils.js';

  /**
   * A checklist line's text as it's read, its links in it: where its `ChecklistField` (`covered`
   * meanwhile) stands when it's written in, in the same type. Room is left beside the last word, so
   * a line that's only a link has a place to press that isn't the link
   */
  let {
    ref = $bindable(null),
    done = false,
    class: className,
    children,
    ...rest
  }: WithElementRef<HTMLAttributes<HTMLSpanElement>> & { done?: boolean; children?: Snippet } = $props();
</script>

<span
  bind:this={ref}
  class={cn(
    'min-w-0 flex-1 cursor-text py-[0.5625rem] pe-6 text-row leading-[1.2] font-normal wrap-anywhere md:py-2 md:text-check',
    done ? 'text-muted-foreground' : 'text-foreground',
    className,
  )}
  {...rest}>{@render children?.()}</span
>
