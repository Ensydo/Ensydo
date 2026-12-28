<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A small button in a panel of options (View options). `side`: beside a select, as high (a
   * sort's direction); `part`: one of a few in a track, each on or off by itself (what a card
   * shows; for one of a few use Segment). `on` is the look only; the call site says what it
   * means (`aria-pressed`)
   */
  let {
    look,
    on = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { look: 'side' | 'part'; on?: boolean; children?: Snippet } = $props();

  const LOOKS = {
    side: 'bg-fill-quiet hover:bg-accent flex h-9 shrink-0 items-center gap-1.5 rounded-control px-2.5 text-xs',
    part: 'flex h-8 min-w-0 items-center justify-center gap-1.5 rounded-md px-1 text-xs',
  };
</script>

<button
  type="button"
  class={cn(
    LOOKS[look],
    look === 'part' &&
      (on
        ? 'bg-background text-foreground font-medium shadow-sm'
        : 'text-muted-foreground hover:text-foreground'),
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
