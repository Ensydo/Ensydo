<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * An empty view in words: the text's first sentence as its heading, the rest as a muted line
   * under it, then what to start with (`children`, its buttons). No picture: words and buttons
   * only. `heading` replaces the first sentence's look (Today's
   * green All done).
   */
  let {
    text,
    heading,
    children,
    class: className,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & {
    text: string;
    heading?: Snippet<[string]>;
    children?: Snippet;
  } = $props();

  // A title has no full stop (only a question keeps its mark): one pattern in every empty view.
  const [first, ...more] = $derived(text.split(/(?<=[.!?]) /));
  const head = $derived(first!.replace(/\.$/, ''));
</script>

<div class={cn('flex flex-col items-center gap-3 pt-20 pb-8 text-center', className)} {...rest}>
  {#if heading}{@render heading(head)}{:else}
    <p class="text-row font-semibold">{head}</p>
  {/if}
  {#if more.length}
    <p class="text-muted-foreground -mt-2 max-w-sm text-sm text-balance">{more.join(' ')}</p>
  {/if}
  {@render children?.()}
</div>
