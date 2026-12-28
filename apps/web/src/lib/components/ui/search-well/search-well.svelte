<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { toolTrack } from '#lib/components/ui/tool-segment/look.js';
  import { cn } from '#lib/utils.js';

  /**
   * The sidebar head's search (RDDu4kBq): a field as tall and coloured as the tool switcher's
   * track under it (in dark redesign.css gives both the same colour), its button (`Field`) taking
   * the room and an icon button (`Action`) at its end.
   */
  let { class: className, children, ...rest }: HTMLAttributes<HTMLDivElement> & { children?: Snippet } =
    $props();
</script>

<div class={cn(toolTrack, 'h-[40px] items-center', className)} data-search-well {...rest}>
  {@render children?.()}
</div>
