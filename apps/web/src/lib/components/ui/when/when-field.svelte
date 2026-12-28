<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * What the When sheet takes typed, looking like the buttons beside it: `time`, and a duration
   * as a `length` tile (`dense`: beside a mouse) or a `pill`
   */
  type Look = 'time' | 'length' | 'pill';
  let {
    look,
    dense = false,
    class: className,
    ...rest
  }: HTMLInputAttributes & { look: Look; dense?: boolean } = $props();

  const LOOKS: Record<Look, string> = {
    time: 'bg-fill-quiet h-8 w-full rounded-control px-3 text-meta',
    length: 'bg-fill-quiet h-10 min-w-0 rounded-control px-2 text-center text-sm tabular-nums',
    pill: 'h-8 w-24 rounded-pill border bg-transparent px-3 text-meta tabular-nums',
  };
</script>

<input
  class={cn(
    'focus-ring placeholder:text-muted-foreground',
    LOOKS[look],
    dense && look === 'length' && 'h-7 text-meta',
    className,
  )}
  {...rest}
/>
